import { i18n } from '../../../services/i18n';
import { listWidgetSecrets } from '../../../services/widgetSecrets';
import { SECRET_MASK, secretsSave, type SecretsSave } from '../../../services/secretField';
import { SERVICE_PRESETS } from '../../../widgets/apiServicePresets';
import { HEADER_NAME, planApiSecrets } from '../../../widgets/apiSecrets';
import { API_PARTS, ROW_CHOICES, type Mapping } from '../../../widgets/core/apiView';
import type { AppSelect } from '../Select/Select';

/**
 * The API widget's settings: address, key, method, headers, view and paths.
 * The form is drawn by apiForm in WidgetConfigModal.forms.template.ts; this
 * fills its choices and reads it back.
 *
 * Credentials follow the house field (secretField.ts): dots when one is saved,
 * never read back, sent apart from the widget.
 */

export interface ApiFormHooks {
    /** Makes the widget the service's own widget, confirming first. */
    convert(service: string, name: string): void;
}

/** Seconds between readings the form offers; a widget saved with another keeps it in the list. */
const REFRESH = [30, 60, 300, 600];

/** Fills the form's choices and offers the trade to a widget that has one. */
export function initApiForm(root: ShadowRoot, content: any, hooks: ApiFormHooks): void {
    const viewSel = root.getElementById('api-view') as AppSelect | null;
    // "What to show" offers what this widget can have: a list, or figures.
    const applyShowUI = () => {
        const list = viewSel?.value === 'list';
        const listGroup = root.getElementById('api-show-list-group') as HTMLElement | null;
        if (listGroup) listGroup.hidden = !list;
    };

    const methodSel = root.getElementById('api-method') as AppSelect | null;
    if (methodSel) methodSel.options = [
        { value: 'GET', label: 'GET' },
        { value: 'POST', label: 'POST' },
    ];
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
    if (refreshSel) {
        const seconds = new Set([...REFRESH, Number(content.refreshSec) || 60]);
        refreshSel.options = [...seconds].sort((x, y) => x - y)
            .map(n => ({ value: String(n), label: i18n.formatDuration(n) }));
    }

    root.getElementById('modal')?.classList.add('dialog--wide');
    applyShowUI();

    const service = SERVICE_PRESETS[content.preset];
    const text = root.getElementById('api-service-offer-text');
    if (service && text) text.textContent = i18n.t('widget.api.convert_offer', { name: service.name });
    root.getElementById('api-service-convert')?.addEventListener('click', () => {
        if (service) hooks.convert(service.service, service.name);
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

const originOf = (address: string): string => {
    try { return new URL(address).origin; } catch { return ''; }
};

/** Writes the form into newContent; gives what the credentials need saved, or null for nothing. */
export function readApiForm(root: ShadowRoot, newContent: Record<string, any>, savedHeaderNames: string[]): SecretsSave | null {
    const val = (id: string) => (root.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)?.value ?? '';
    readShown(root, newContent);

    newContent.url = val('api-url').trim();
    newContent.method = val('api-method') || 'GET';
    newContent.viewMode = val('api-view') === 'list' ? 'list' : 'metrics';
    // Only meaningful in list view; clearing it keeps the saved config
    // honest about what the widget will render.
    newContent.arrayPath = newContent.viewMode === 'list' ? val('api-array').trim() : '';
    newContent.mappings = readFields(val('api-fields'));
    const figures = newContent.viewMode === 'list' ? readFields(val('api-figures')) : [];
    if (figures.length) newContent.figures = figures; else delete newContent.figures;
    newContent.refreshSec = parseInt(val('api-refresh')) || 60;
    delete newContent.apiKey;
    delete newContent.apiExtra;
    // A preset's address is where its "Open" goes, while the request still goes to that server.
    if (originOf(newContent.baseUrl || '') !== originOf(newContent.url)) delete newContent.baseUrl;

    const keyBox = root.getElementById('api-key') as HTMLInputElement | null;
    const plan = planApiSecrets({
        url: newContent.url,
        rows: Array.from(root.querySelectorAll<HTMLElement>('.header-row')).map(row => {
            const name = (row.querySelector('.api-header-name') as HTMLInputElement).value.trim();
            const box = row.querySelector('.api-header-value') as HTMLInputElement;
            // Dots only mean "saved" for the name they were saved under.
            return { name, raw: box.value, saved: box.dataset.saved === '1' && box.dataset.name === name, plain: box.dataset.plain };
        }).filter(r => r.name === '' || HEADER_NAME.test(r.name)),
        keyRaw: keyBox?.value ?? '',
        keySaved: keyBox?.dataset.saved === '1',
        previousHeaderNames: savedHeaderNames,
    });
    if (Object.keys(plan.headers).length) newContent.headers = plan.headers;
    else delete newContent.headers;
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
 * The widget cannot be saved until that is known: an empty box over a saved value would be read as nothing
 * having been saved, and the server would not be told the widget goes on using it.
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
