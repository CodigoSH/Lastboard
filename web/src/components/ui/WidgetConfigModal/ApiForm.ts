import { i18n } from '../../../services/i18n';
import { listWidgetSecrets } from '../../../services/widgetSecrets';
import { SECRET_MASK, secretsSave, type SecretsSave } from '../../../services/secretField';
import { API_PRESETS, getPreset } from '../../../widgets/apiPresets';
import { HEADER_NAME, planApiSecrets } from '../../../widgets/apiSecrets';
import { API_PARTS, ROW_CHOICES, type Mapping } from '../../../widgets/core/apiView';
import type { AppSelect } from '../Select/Select';
import type { SelectOption } from '../Select/Select.template';

/**
 * The API widget's settings: a guided preset (address, key and, for some, one
 * more field) or the advanced form (address, method, headers, view, paths).
 * The form is drawn by apiForm in WidgetConfigModal.forms.template.ts; this
 * fills its choices, switches between the two, and reads it back.
 *
 * Credentials follow the house field (secretField.ts): dots when one is saved,
 * never read back, sent apart from the widget.
 */

export interface ApiFormHooks {
    /** Makes the widget the service's own widget. ask: confirm first, naming it. */
    convert(service: string, ask: boolean, name?: string): void;
}

/** Fills the form's choices and shows the preset's fields or the advanced ones. */
export function initApiForm(root: ShadowRoot, content: any, hooks: ApiFormHooks): void {
    const methodSel = root.getElementById('api-method') as AppSelect | null;
    if (methodSel) methodSel.options = [
        { value: 'GET', label: 'GET' },
        { value: 'POST', label: 'POST' },
    ];
    const viewSel = root.getElementById('api-view') as AppSelect | null;
    if (viewSel) {
        viewSel.options = [
            { value: 'metrics', label: i18n.t('widget.api.view_metrics') || 'Metrics' },
            { value: 'list', label: i18n.t('widget.api.view_list') || 'List' },
        ];
        // The array path, and the figures over it, only mean anything in list view.
        viewSel.addEventListener('change', () => {
            for (const id of ['api-array-group', 'api-figures-group']) {
                const group = root.getElementById(id);
                if (group) group.style.display = viewSel.value === 'list' ? 'flex' : 'none';
            }
            applyShowUI();
        });
    }

    const rowsSel = root.getElementById('api-rows') as AppSelect | null;
    if (rowsSel) rowsSel.options = ROW_CHOICES.map(n => ({ value: String(n), label: i18n.formatNumber(n) }));

    const refreshSel = root.getElementById('api-refresh') as AppSelect | null;
    if (refreshSel) refreshSel.options = [
        { value: '30', label: '30s' },
        { value: '60', label: '1m' },
        { value: '300', label: '5m' },
        { value: '600', label: '10m' },
    ];

    const presetSel = root.getElementById('api-preset') as AppSelect | null;
    if (presetSel) {
        // Advanced first, then presets grouped under category headers.
        const catOrder = ['media', 'network', 'infra', 'files', 'downloads', 'dev'];
        const opts: SelectOption[] = [
            { value: '', label: i18n.t('widget.api.preset_custom') || 'Advanced (custom)' },
        ];
        for (const cat of catOrder) {
            // A service with a widget of its own is no longer offered here: it
            // is added as a Service widget. A widget saved with its preset
            // keeps the entry, so it still opens and can be offered the trade.
            const inCat = API_PRESETS.filter(p => !p.service || p.id === content.preset).filter(p => p.category === cat);
            if (!inCat.length) continue;
            opts.push({ value: '', label: i18n.t('widget.api.cat.' + cat), header: true });
            for (const p of inCat) opts.push({ value: p.id, label: p.name });
        }
        presetSel.options = opts;
        // The list is long enough that scanning it is slower than
        // typing the service name. Same wording as the status page
        // search, which does the same job.
        presetSel.searchable = true;
        presetSel.searchPlaceholder = i18n.t('monitor.search_placeholder');
    }

    // "What to show" offers what this widget can have: a list, or figures; a preset's list comes without figures.
    const applyShowUI = () => {
        const p = getPreset(presetSel?.value || '');
        const list = p ? !!p.build('', false, '').arrayPath : viewSel?.value === 'list';
        const listGroup = root.getElementById('api-show-list-group') as HTMLElement | null;
        const figuresGroup = root.getElementById('api-show-figures-group') as HTMLElement | null;
        if (listGroup) listGroup.hidden = !list;
        if (figuresGroup) figuresGroup.hidden = !!p && list;
    };

    const applyPresetUI = (id: string) => {
        const simple = root.getElementById('api-simple') as HTMLElement | null;
        const advanced = root.getElementById('api-advanced') as HTMLElement | null;
        const p = getPreset(id);
        // Saved with the preset: offered, never done on its own.
        const offer = root.getElementById('api-service-offer') as HTMLElement | null;
        if (offer) {
            offer.hidden = !(p?.service && content.preset === p.id);
            const text = root.getElementById('api-service-offer-text');
            if (text && p) text.textContent = i18n.t('widget.api.convert_offer', { name: p.name });
        }
        if (simple) simple.style.display = p ? 'block' : 'none';
        if (advanced) advanced.style.display = p ? 'none' : 'grid';
        // Only the advanced form needs the two-column layout; the
        // preset form is four fields and looks lost when stretched.
        root.getElementById('modal')?.classList.toggle('dialog--wide', !p);
        if (p) {
            const keyLabel = root.getElementById('api-key-label');
            const keyHint = root.getElementById('api-key-hint');
            const keyGroup = root.getElementById('api-key-group') as HTMLElement | null;
            const baseInput = root.getElementById('api-baseurl') as HTMLInputElement | null;
            if (keyLabel) keyLabel.textContent = i18n.t(p.keyLabelKey);
            if (keyHint) keyHint.textContent = p.keyHintKey ? i18n.t(p.keyHintKey) : '';
            if (keyGroup) keyGroup.style.display = p.needsKey ? 'block' : 'none';
            if (baseInput) baseInput.placeholder = p.urlPlaceholder;

            // Third field: only the presets that address a specific
            // node/entity/page ask for it.
            const extraGroup = root.getElementById('api-extra-group') as HTMLElement | null;
            const extraLabel = root.getElementById('api-extra-label');
            const extraHint = root.getElementById('api-extra-hint');
            const extraInput = root.getElementById('api-extra') as HTMLInputElement | null;
            if (extraGroup) extraGroup.style.display = p.extraLabelKey ? 'block' : 'none';
            if (extraLabel && p.extraLabelKey) extraLabel.textContent = i18n.t(p.extraLabelKey);
            if (extraHint) extraHint.textContent = p.extraHintKey ? i18n.t(p.extraHintKey) : '';
            if (extraInput) extraInput.placeholder = p.extraPlaceholder || '';
        }
    };
    if (presetSel) {
        presetSel.addEventListener('change', (e: any) => { applyPresetUI(e.detail); applyShowUI(); });
        applyPresetUI(presetSel.value || '');
    }
    applyShowUI();
    root.getElementById('api-service-convert')?.addEventListener('click', () => {
        const p = getPreset(content.preset);
        if (p?.service) hooks.convert(p.service, true, p.name);
    });
}

/** The fields written one per line: "Label = path | format". */
export function readFields(text: string): Mapping[] {
    const mappings: Mapping[] = [];
    text.split('\n').forEach(line => {
        if (!line.trim()) return;
        const eq = line.indexOf('=');
        if (eq < 0) return;
        const label = line.slice(0, eq).trim();
        let rest = line.slice(eq + 1).trim();
        let format: string | undefined;
        const pipe = rest.lastIndexOf('|');
        if (pipe >= 0) {
            format = rest.slice(pipe + 1).trim().toLowerCase() || undefined;
            rest = rest.slice(0, pipe).trim();
        }
        if (rest) mappings.push({ label, path: rest, format });
    });
    return mappings;
}

/** What to show: only what differs from how a widget is when nobody has said. */
function readShown(root: ShadowRoot, newContent: Record<string, any>): void {
    const box = (part: string) => (root.getElementById(`api-show-${part}`) as HTMLInputElement | null)?.checked;
    const show: Record<string, boolean> = {};
    for (const part of API_PARTS) if (box(part) === false) show[part] = false;
    if (box('history')) show.history = true;
    if (Object.keys(show).length) newContent.show = show; else delete newContent.show;
    const rows = Number((root.getElementById('api-rows') as AppSelect | null)?.value);
    if (rows && rows !== Math.max(...ROW_CHOICES)) newContent.rows = rows; else delete newContent.rows;
}

/** Writes the form into newContent; gives what the credentials need saved, or null for nothing. */
export function readApiForm(root: ShadowRoot, newContent: Record<string, any>, savedHeaderNames: string[]): SecretsSave | null {
    const val = (id: string) => (root.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)?.value ?? '';
    const presetId = val('api-preset');
    readShown(root, newContent);

    if (presetId) {
        // Guided preset: compose the whole config from base URL + key.
        const preset = getPreset(presetId);
        const base = val('api-baseurl').trim();
        // The key is never in the content: what the box holds is only
        // whether there is one, and the server fills the templates in.
        const hasKey = val('api-key') !== '';
        const extra = val('api-extra').trim();
        if (preset) {
            const cfg = preset.build(base, hasKey, extra);
            newContent.preset = presetId;
            newContent.baseUrl = base;
            delete newContent.apiKey;
            delete newContent.secret_headers;
            newContent.apiExtra = extra;
            newContent.url = cfg.url;
            newContent.method = cfg.method || 'GET';
            newContent.headers = cfg.headers || {};
            newContent.arrayPath = cfg.arrayPath || '';
            // Presets that point at an array are list widgets; state it
            // rather than leaving the widget to infer it.
            newContent.viewMode = cfg.arrayPath ? 'list' : 'metrics';
            newContent.mappings = cfg.mappings || [];
            delete newContent.figures;
            newContent.refreshSec = cfg.refreshSec || 60;
        }
    } else {
        // Advanced (manual). Names stay in the widget; values are secrets.
        newContent.preset = '';
        newContent.url = val('api-url').trim();
        newContent.method = val('api-method') || 'GET';
        delete newContent.headers;
        delete newContent.apiKey;
        newContent.viewMode = val('api-view') === 'list' ? 'list' : 'metrics';
        // Only meaningful in list view; clearing it keeps the saved config
        // honest about what the widget will render.
        newContent.arrayPath = newContent.viewMode === 'list' ? val('api-array').trim() : '';
        newContent.mappings = readFields(val('api-fields'));
        const figures = newContent.viewMode === 'list' ? readFields(val('api-figures')) : [];
        if (figures.length) newContent.figures = figures; else delete newContent.figures;
        newContent.refreshSec = parseInt(val('api-refresh')) || 60;
    }

    const keyBox = root.getElementById('api-key') as HTMLInputElement | null;
    const plan = planApiSecrets({
        preset: !!presetId,
        rows: Array.from(root.querySelectorAll<HTMLElement>('.header-row')).map(row => {
            const name = (row.querySelector('.api-header-name') as HTMLInputElement).value.trim();
            const box = row.querySelector('.api-header-value') as HTMLInputElement;
            // Dots only mean "saved" for the name they were saved under.
            return { name, raw: box.value, saved: box.dataset.saved === '1' && box.dataset.name === name };
        }).filter(r => r.name === '' || HEADER_NAME.test(r.name)),
        keyRaw: keyBox?.value ?? '',
        keySaved: keyBox?.dataset.saved === '1',
        previousHeaderNames: savedHeaderNames,
        hadKey: keyBox?.dataset.saved === '1',
        usesKey: JSON.stringify([newContent.url, newContent.headers]).includes('{{key'),
    });
    if (plan.headerNames.length) newContent.secret_headers = plan.headerNames;
    else delete newContent.secret_headers;
    return secretsSave(plan.patch, plan.keep, newContent.url);
}

export interface ApiSecretsHooks {
    /** Turns Save off while what is saved is not known, and back on. */
    hold(held: boolean): void;
    error(message: string): void;
}

/**
 * Shows which of the widget's credentials are saved, as dots, and lets the first key replace them.
 * The widget cannot be saved until that is known: a preset is rebuilt from what its key box holds, and an
 * empty one would take the key out of what the widget sends.
 */
export function initApiSecrets(root: ShadowRoot, itemId: number, hooks: ApiSecretsHooks): void {
    const key = root.getElementById('api-key') as HTMLInputElement | null;
    if (!key) return;
    root.addEventListener('focusin', (e) => {
        const el = e.target as HTMLInputElement | null;
        if (el?.matches?.('input[data-secret]')) el.select();
    });
    hooks.hold(true);
    // An answer for a form that has been drawn again, another widget's among them, is dropped.
    const stale = () => root.getElementById('api-key') !== key;
    // What was typed while the answer was awaited stays as typed.
    const markSaved = (box: HTMLInputElement) => { box.dataset.saved = '1'; if (!box.value) box.value = SECRET_MASK; };
    listWidgetSecrets(itemId).then(({ names: saved }) => {
        if (stale()) return;
        const has = new Set(saved);
        if (has.has('key')) markSaved(key);
        root.querySelectorAll<HTMLElement>('.header-row').forEach(row => {
            const name = (row.querySelector('.api-header-name') as HTMLInputElement).value.trim();
            const box = row.querySelector('.api-header-value') as HTMLInputElement;
            if (name && has.has(`header.${name.toLowerCase()}`)) { markSaved(box); box.dataset.name = name; }
        });
        hooks.hold(false);
    }).catch(() => {
        if (!stale()) hooks.error(i18n.t('widget.api.secrets_unknown'));
    });
}
