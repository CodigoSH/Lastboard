import { i18n } from '../../../services/i18n';
import { escapeHtml as esc } from '../../../services/escape';
import { SECRET_MASK, secretChange, secretsPatch, secretsSave, type SecretChange, type SecretsSave } from '../../../services/secretField';
import { listWidgetSecrets } from '../../../services/widgetSecrets';
import { foldText } from '../../../services/foldText';
import { bindRowReorder, DRAG_HANDLE } from '../../../services/rowReorder';
import { serviceLogoHtml } from '../../../services/serviceLogo';
import { serviceChoices, serviceSchemas, shortSpan, testService } from '../../../services/serviceWidgets';
import { FOOT, rowText, stateFor, type Words } from '../../../widgets/service/serviceView.template';
import { FIELD_VIEW, type Choice, type Field, type Picked, type Schema, type ServiceContent, type ServiceReply } from '../../../widgets/service/serviceTypes';
import type { AppSelect } from '../Select/Select';

/**
 * The service widget's settings, drawn from what the chosen service declares:
 * its connection fields on one tab, what it can show on the other. The form
 * does not know AdGuard Home from MySpeed; choosing another service draws the
 * other's fields.
 *
 * Secrets follow the house field (secretField.ts): dots when one is saved,
 * never read back, sent apart from the widget, and only to the address they
 * were typed for.
 */

const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);

/** The tabs' bodies before the services are known; init fills them. */
export function serviceConnectionTemplate(): string {
    return `<div id="svc-connection" class="svc-form"><p class="svc-wait">${t('general.loading')}</p></div>`;
}

export function serviceShowTemplate(): string {
    return '<div id="svc-show" class="svc-form"></div>';
}

/* ------------------------------------------------------------- drawing */

function fieldHtml(f: Field, content: ServiceContent): string {
    const id = `svc-f-${f.key}`;
    const label = `${esc(t(f.label))}${f.optional ? ` <span class="svc-opt">${esc(t('widget.service.optional'))}</span>` : ''}`;
    const hint = f.hint ? `<small>${esc(t(f.hint))}</small>` : '';
    if (f.kind === 'pick') {
        return `<div class="field-group" data-pick="${esc(f.key)}" hidden><label for="${id}">${label}</label>`
            + `<input type="search" id="${id}" placeholder="${esc(t('widget.service.search'))}" autocomplete="off" />`
            + `<div class="docker-containers"></div>${hint}</div>`;
    }
    if (f.kind === 'select') {
        return `<div class="field-group"><label for="${id}">${label}</label>`
            + `<app-select id="${id}" data-field="${esc(f.key)}" value="${esc(content.values?.[f.key] ?? f.default ?? '')}"></app-select>${hint}</div>`;
    }
    const secret = f.kind === 'secret';
    const value = secret ? '' : content.values?.[f.key] ?? '';
    return `<div class="field-group"><label for="${id}">${label}</label>`
        + `<input type="${secret ? 'password' : f.kind === 'number' ? 'number' : 'text'}" id="${id}" value="${esc(value)}"`
        + ` placeholder="${esc(secret ? '' : f.default ?? '')}" spellcheck="false" autocomplete="${secret ? 'new-password' : 'off'}"`
        + ` ${secret ? `data-secret="${esc(f.key)}"` : `data-field="${esc(f.key)}"`} />${hint}</div>`;
}

/** What was made of a list of things, from how it is kept; anything else is nothing chosen. */
export function readPicked(text: string | undefined): Picked {
    try {
        const p = JSON.parse(text || '{}');
        return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
    } catch { return {}; }
}

/** The things of a list in the order they were put in; the ones nobody has placed go after, as they come. */
export function inPickedOrder(choices: Choice[], picked: Picked): Choice[] {
    const place = new Map((picked.order ?? []).map((key, i) => [key, i]));
    return choices.map((c, i) => ({ c, at: place.get(c.value) ?? place.size + i })).sort((a, b) => a.at - b.at).map(x => x.c);
}

/** The words a list says how a thing is with: a number in the reader's language is all it takes. */
const listWords = (): Words => ({ t, num: (v, d) => i18n.formatNumber(v, { maximumFractionDigits: d ?? 0, minimumFractionDigits: d ?? 0 }), clock: () => '', day: () => '', date: () => '', span: shortSpan });

/** The rows of a list of things: a handle to arrange by, a tick to show, a name to change; a plain one only has the tick. Of a few to choose, only the chosen are ticked. */
export function pickRowsHtml(choices: Choice[], picked: Picked, few = false, plain = false): string {
    const drag = esc(t('widget.drag_to_arrange'));
    return inPickedOrder(choices, picked).map(c => {
        const label = esc(t(c.label));
        const note = [c.note, c.says && rowText(c.says, listWords(), Date.now())].filter(Boolean).join(' · ');
        const ticked = few ? picked.order?.includes(c.value) : !picked.hidden?.includes(c.value);
        return `<div class="docker-container-row${plain ? ' plain' : ''}" data-key="${esc(c.value)}" data-search="${esc(foldText(`${t(c.label)} ${picked.names?.[c.value] ?? ''} ${note}${few ? ` ${c.value}` : ''}`))}">`
            + (plain ? '' : `<span class="row-grip" role="button" tabindex="0" aria-label="${drag}" title="${drag}">${DRAG_HANDLE}</span>`)
            + `<input type="checkbox" class="tick" aria-label="${label}"${ticked ? ' checked' : ''} />`
            + `<input type="text" class="docker-label" title="${label}" value="${esc(picked.names?.[c.value] ?? '')}" placeholder="${label}"${plain ? ' readonly tabindex="-1"' : ''} />`
            + `<span class="px-machine-meta" title="${esc(note)}">${esc(note)}</span></div>`;
    }).join('');
}

/**
 * What to keep of a list, from its rows: what is hidden, what has another name, and the order if it is not
 * the one things come in. What was chosen for the things that are not on the list now (another datastore's) stays.
 */
export function pickedFrom(rows: { key: string; shown: boolean; name: string }[], natural: string[], before: Picked, few = false): string {
    const listed = new Set(natural);
    const away = <V>(all: V[] | undefined, key: (v: V) => string) => (all ?? []).filter(v => !listed.has(key(v)));
    const hidden = few ? [] : [...away(before.hidden, k => k), ...rows.filter(r => !r.shown).map(r => r.key)];
    const names = Object.fromEntries([...away(Object.entries(before.names ?? {}), ([k]) => k), ...rows.filter(r => r.name).map(r => [r.key, r.name] as [string, string])]);
    const moved = rows.some((r, i) => r.key !== natural[i]);
    // Of a few to choose, the order is the ones chosen, moved or not.
    const order = few ? [...rows.filter(r => r.shown).map(r => r.key), ...away(before.order, k => k)] : moved ? [...rows.map(r => r.key), ...away(before.order, k => k)] : away(before.order, k => k);
    const out: Picked = { ...(hidden.length ? { hidden } : {}), ...(Object.keys(names).length ? { names } : {}), ...(order.length ? { order } : {}) };
    return Object.keys(out).length ? JSON.stringify(out) : '';
}

export function connectionHtml(schemas: Schema[], schema: Schema | undefined, content: ServiceContent): string {
    const fields = (schema?.fields ?? []).filter(f => !f.group);
    // The service was chosen in the list of widgets; only one that has none asks for it.
    return (schema ? '' : `<div class="field-group"><label for="svc-service">${esc(t('widget.service.field_service'))}</label>`
        + '<app-select id="svc-service" value=""></app-select></div>')
        + (schema ? `<div class="field-group"><label for="svc-url">${esc(t('widget.service.field_url'))}</label>`
            + `<input type="text" id="svc-url" value="${esc(content.url ?? '')}" placeholder="${esc(schema.url_hint)}" spellcheck="false" autocomplete="off" /></div>`
            + fields.filter(f => !f.ask).map(f => fieldHtml(f, content)).join('')
            + `<div class="svc-test"><app-button variant="ghost" id="svc-test">${esc(t('widget.service.test'))}</app-button>`
            + '<small id="svc-test-result" role="status" aria-live="polite"></small></div>'
            // What only the service can fill comes after asking it.
            + fields.filter(f => f.ask).map(f => fieldHtml(f, content)).join('')
            : (schemas.length ? '' : `<p class="svc-wait">${esc(t('widget.service.none'))}</p>`));
}

/** Which service this is: said over the form, as its card says it. */
export function serviceHeadHtml(schema: Schema | undefined): string {
    return schema ? `<div class="svc-head">${serviceLogoHtml(schema.icon)}<b>${esc(schema.name)}</b></div>` : '';
}

function segHtml(key: string, choices: { value: string; label: string }[], current: string): string {
    return `<div class="svc-seg" role="radiogroup" data-seg="${esc(key)}">`
        + choices.map(c => `<button type="button" role="radio" aria-checked="${c.value === current}" data-value="${esc(c.value)}">${esc(c.label)}</button>`).join('')
        + '</div>';
}

/** Whether an option is on: what the owner chose, or the service's default. */
function shown(content: ServiceContent, key: string, fallback: boolean): boolean {
    const show = content.show ?? {};
    return key in show ? !!show[key] : fallback;
}

export function showHtml(schema: Schema | undefined, content: ServiceContent): string {
    if (!schema) return '';
    // A service with several views says of each choice which it is about: only the chosen one's are asked.
    const views = (schema.fields ?? []).find(f => f.key === FIELD_VIEW);
    const view = content.values?.[FIELD_VIEW] ?? views?.default ?? '';
    const here = (x: { views?: string[] }) => !x.views || x.views.includes(view);
    const options = (schema.options ?? []).filter(here);
    const selects = (schema.fields ?? []).filter(f => f.group && f.kind === 'select' && here(f));
    // What changes the whole view goes before what is in it.
    const groups: string[] = views ? [...new Set([views.group!, ...selects.map(f => f.group!)])] : [];
    for (const g of [...options.map(o => o.group), ...selects.map(f => f.group!)]) if (!groups.includes(g)) groups.push(g);
    const actionOptions = new Set((schema.actions ?? []).map(a => a.option).filter(Boolean));

    const body = groups.map(g => {
        const foot = g === 'widget.service.group_foot';
        const whole = { key: FOOT, label: 'widget.show_foot', default: true };
        const checks = [...(foot ? [whole] : []), ...options.filter(o => o.group === g)].map(o =>
            `<label class="svc-ck${o.key === FOOT ? ' whole' : ''}"><input type="checkbox" class="tick" data-opt="${esc(o.key)}"${shown(content, o.key, o.default) ? ' checked' : ''}>${esc(t(o.label))}</label>`).join('');
        // A choice named like its group is the group's own (a period) and leads it; one with a name of
        // its own (rows per list) follows the boxes it tunes.
        const seg = (f: Field) => segHtml(f.key, (f.choices ?? []).map(c => ({ value: c.value, label: t(c.label) })), content.values?.[f.key] ?? f.default ?? '');
        const own = selects.filter(f => f.group === g && f.label === g).map(f => `<div class="svc-row">${seg(f)}</div>`).join('');
        const tuned = selects.filter(f => f.group === g && f.label !== g).map(f => `<div class="svc-row">${esc(t(f.label))} ${seg(f)}</div>`).join('');
        const forActions = options.some(o => o.group === g && actionOptions.has(o.key));
        return `<fieldset class="svc-grp"><legend>${esc(t(g))}</legend>${own}${checks ? `<div class="svc-checks">${checks}</div>` : ''}${tuned}`
            + `${foot ? `<small class="svc-hint">${esc(t('widget.show_foot_hint'))}</small>` : ''}${forActions ? `<small class="svc-hint">${esc(t('widget.service.actions_hint'))}</small>` : ''}</fieldset>`;
    }).join('');

    const refresh = schema.refresh ?? [];
    const every = Number(content.interval) || schema.refresh_default;
    const interval = refresh.length
        ? `<div class="svc-row">${esc(t('widget.service.refresh'))} ${segHtml('interval', refresh.map(s => ({ value: String(s), label: shortSpan(s) })), String(refresh.includes(every) ? every : schema.refresh_default))}</div>`
        : '';
    return body + interval;
}

/* -------------------------------------------------------------- wiring */

interface FormState {
    schemas: Schema[];
    schema: Schema | undefined;
    saved: Set<string>;
    /** What was chosen, including what is not on the window now: another view's boxes, a list still to come. */
    kept: Pick<ServiceContent, 'values' | 'show'>;
    /** What the service said there is to choose from, by field; null until it has. */
    choices: Record<string, Choice[]> | null;
}

const states = new WeakMap<ShadowRoot, FormState>();

function draw(root: ShadowRoot, content: ServiceContent) {
    const st = states.get(root);
    const conn = root.getElementById('svc-connection');
    const show = root.getElementById('svc-show');
    if (!st || !conn || !show) return;
    conn.innerHTML = connectionHtml(st.schemas, st.schema, content);
    const head = root.getElementById('svc-head');
    if (head) head.innerHTML = serviceHeadHtml(st.schema);
    show.innerHTML = showHtml(st.schema, content);
    const select = root.getElementById('svc-service') as AppSelect | null;
    if (select) {
        select.options = [
            { value: '', label: t('widget.service.choose') },
            ...st.schemas.map(s => ({ value: s.id, label: s.name })),
        ];
    }
    for (const f of st.schema?.fields ?? []) {
        if (f.kind !== 'select' || f.group) continue;
        const el = root.getElementById(`svc-f-${f.key}`) as AppSelect | null;
        if (el) el.options = (f.choices ?? []).map(c => ({ value: c.value, label: t(c.label) }));
    }
    drawChoices(root);
    markSaved(root);
}

/** Fills the fields only the service can fill, with what it said, or with what was chosen until it does. */
function drawChoices(root: ShadowRoot) {
    const st = states.get(root);
    for (const f of st?.schema?.fields ?? []) {
        if (!f.ask) continue;
        const chosen = st!.kept.values?.[f.key] ?? '';
        const found = st!.choices?.[f.key];
        if (f.kind === 'pick') {
            const group = root.querySelector<HTMLElement>(`[data-pick="${f.key}"]`);
            const list = group?.querySelector<HTMLElement>('.docker-containers');
            if (!group || !list) continue;
            group.hidden = !found?.length;
            list.innerHTML = found ? pickRowsHtml(found, readPicked(chosen), f.few, f.plain) : '';
            bindRowReorder(list, root, { row: '.docker-container-row', handle: '.row-grip' });
            filterPick(group);
            continue;
        }
        const el = root.getElementById(`svc-f-${f.key}`) as AppSelect | null;
        if (!el) continue;
        const all = [...(f.choices ?? []), ...(found ?? [])].map(c => ({ value: c.value, label: t(c.label) }));
        // The one chosen is said even when the service has not answered, or no longer has it.
        if (chosen && !all.some(c => c.value === chosen)) all.push({ value: chosen, label: chosen });
        el.options = all;
        el.value = chosen;
    }
}

/** Leaves on a list what its search box says; the rest is still there when saving. */
function filterPick(group: HTMLElement) {
    const q = foldText(group.querySelector<HTMLInputElement>('input[type="search"]')?.value ?? '').trim();
    group.querySelectorAll<HTMLElement>('.docker-container-row').forEach(row => {
        row.style.display = !q || (row.dataset.search ?? '').includes(q) ? '' : 'none';
    });
}

/** Asks the service what there is to choose from, with what the window has now. One that does not answer is for "Test" to say. */
async function askChoices(root: ShadowRoot, itemId: number, content: ServiceContent) {
    const st = states.get(root);
    const schema = st?.schema;
    if (!st || !schema?.fields?.some(f => f.ask)) return;
    const config = readContent(root, content);
    if (!config.url) return;
    const reply = await serviceChoices({ id: itemId, config, secrets: typedSecrets(root) }).catch(() => null);
    if (states.get(root) !== st || st.schema !== schema || !reply?.ok || !reply.choices) return;
    // What was chosen while it was asked is not lost.
    keep(root, content);
    st.choices = reply.choices;
    drawChoices(root);
    // The preview is drawn from what the window has.
    root.getElementById('svc-connection')?.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * A widget is named after its service when it is chosen, so its pill says what it reads; a name the
 * person wrote stays, and one they emptied stays empty: an empty title is no pill, as for every widget.
 */
function proposeTitle(root: ShadowRoot, before: string, next: string) {
    const input = root.getElementById('widget-title') as HTMLInputElement | null;
    if (!input || !next) return;
    const now = input.value.trim();
    if (now === '' || now === before) input.value = next;
}

/** Dots in the secret boxes whose secret is saved, unless something was typed meanwhile. */
function markSaved(root: ShadowRoot) {
    const st = states.get(root);
    root.querySelectorAll<HTMLInputElement>('input[data-secret]').forEach(box => {
        if (!st?.saved.has(box.dataset.secret || '')) return;
        box.dataset.saved = '1';
        if (!box.value) box.value = SECRET_MASK;
    });
}

/**
 * Fills the two tabs once the services are known and wires them: choosing a
 * service draws its fields, the segmented choices answer clicks, and "Test"
 * asks the service with what is in the form.
 */
export function initServiceForm(root: ShadowRoot, itemId: number, content: ServiceContent): void {
    const conn = root.getElementById('svc-connection');
    if (!conn) return;
    const st: FormState = { schemas: [], schema: undefined, saved: new Set(), kept: { values: content.values, show: content.show }, choices: null };
    states.set(root, st);
    // An answer for a form that has been drawn again, another widget's among them, is dropped.
    const stale = () => root.getElementById('svc-connection') !== conn;

    serviceSchemas().then(schemas => {
        if (stale()) return;
        st.schemas = schemas;
        st.schema = schemas.find(s => s.id === content.service) ?? (schemas.length === 1 ? schemas[0] : undefined);
        if (!content.service) proposeTitle(root, '', st.schema?.name ?? '');
        draw(root, content);
        if (content.service) void askChoices(root, itemId, content);
    }).catch(() => {
        if (!stale()) conn.innerHTML = `<p class="svc-wait">${esc(t('general.error'))}</p>`;
    });
    listWidgetSecrets(itemId).then(r => {
        if (stale()) return;
        st.saved = new Set(r.names);
        markSaved(root);
    }).catch(() => { });

    conn.addEventListener('change', e => {
        const el = e.target as HTMLElement | null;
        // Another datastore has other machines.
        if (el?.id !== 'svc-service' && st.schema?.fields?.some(f => f.ask && f.kind === 'select' && f.key === el?.dataset.field)) {
            void askChoices(root, itemId, content);
        }
        if (el?.id !== 'svc-service') return;
        // Another service: the address typed stays; the rest is the other service's.
        const next = readContent(root, content);
        const before = st.schema?.name ?? '';
        st.schema = st.schemas.find(s => s.id === (el as AppSelect).value);
        st.kept = {};
        st.choices = null;
        proposeTitle(root, before, st.schema?.name ?? '');
        draw(root, { ...next, service: st.schema?.id, values: {}, show: {} });
    });
    conn.addEventListener('focusin', e => {
        const el = e.target as HTMLInputElement | null;
        if (el?.matches?.('input[data-secret]')) el.select();
    });
    conn.addEventListener('input', e => {
        const group = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-pick]');
        if (group && (e.target as HTMLInputElement).type === 'search') filterPick(group);
    });
    conn.addEventListener('click', e => {
        if ((e.target as HTMLElement | null)?.closest?.('#svc-test')) void runTest(root, itemId, content);
    });
    root.getElementById('svc-show')?.addEventListener('click', e => {
        const seg = (e.target as HTMLElement | null)?.closest?.('.svc-seg button') as HTMLElement | null;
        if (!seg) return;
        seg.parentElement!.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b === seg)));
        if (seg.parentElement!.dataset.seg !== FIELD_VIEW) return;
        // Another view has other choices; the ones of the view that goes are kept.
        const next = keep(root, content);
        root.getElementById('svc-show')!.innerHTML = showHtml(st.schema, next);
        root.querySelector<HTMLElement>(`.svc-seg[data-seg="${FIELD_VIEW}"] [aria-checked="true"]`)?.focus();
    });
}

async function runTest(root: ShadowRoot, itemId: number, content: ServiceContent) {
    const st = states.get(root);
    const result = root.getElementById('svc-test-result');
    if (!st?.schema || !result) return;
    result.className = '';
    result.textContent = t('general.loading');
    const config = readContent(root, content);
    const secrets = typedSecrets(root);
    let reply: ServiceReply;
    try {
        reply = await testService({ id: itemId, config, secrets });
    } catch {
        reply = { ok: false, error: 'unreachable' };
    }
    if (root.getElementById('svc-test-result') !== result) return;
    if (reply.ok) {
        const { note, notice } = reply.view ?? {};
        // It answered, and the tile would say why there is nothing to show.
        result.className = notice ? 'svc-bad' : 'svc-ok';
        result.textContent = notice ? `${t(notice.title)} · ${t(notice.text, { name: notice.name ?? '' })}`
            : `✓ ${t('widget.service.test_ok', { service: note ? `${st.schema.name} ${note}` : st.schema.name })}`;
        void askChoices(root, itemId, content);
    } else {
        const words: Words = { t, num: v => i18n.formatNumber(v), clock: () => '', day: () => '', date: () => '', span: shortSpan };
        const s = stateFor(reply.error || 'unreachable', words, { service: st.schema.name, now: Date.now() });
        result.className = 'svc-bad';
        result.textContent = s.title || s.text;
    }
}

/* --------------------------------------------------------------- reading */

function secretChanges(root: ShadowRoot): Record<string, SecretChange> {
    const out: Record<string, SecretChange> = {};
    root.querySelectorAll<HTMLInputElement>('input[data-secret]').forEach(box => {
        out[box.dataset.secret!] = secretChange(box.value, box.dataset.saved === '1');
    });
    return out;
}

/** The secrets just typed, to try them. */
function typedSecrets(root: ShadowRoot): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, change] of Object.entries(secretChanges(root))) if (change.action === 'set') out[name] = change.token;
    return out;
}

/** Takes what the window has now, before part of it is drawn again. */
function keep(root: ShadowRoot, before: ServiceContent): ServiceContent {
    const next = readContent(root, before);
    const st = states.get(root);
    if (st) st.kept = { values: next.values, show: next.show };
    return next;
}

/** The widget's content as the form has it now. */
function readContent(root: ShadowRoot, before: ServiceContent): ServiceContent {
    const st = states.get(root);
    const schema = st?.schema;
    // What the window does not draw now is as it was: the choices of the views that are not the one chosen.
    const values: Record<string, string> = {};
    for (const f of schema?.fields ?? []) {
        const was = st?.kept.values?.[f.key];
        const drawn = f.group && f.kind === 'select' ? root.querySelector(`#svc-show .svc-seg[data-seg="${f.key}"]`) : f.kind !== 'pick';
        if (was && !drawn) values[f.key] = was;
    }
    root.querySelectorAll<HTMLElement>('#svc-connection [data-field]').forEach(el => {
        const v = String((el as HTMLInputElement).value ?? '').trim();
        if (v) values[el.dataset.field!] = v;
    });
    for (const f of schema?.fields ?? []) {
        const natural = st?.choices?.[f.key]?.map(c => c.value);
        if (f.kind !== 'pick' || !natural?.length) continue;
        const rows = [...root.querySelectorAll<HTMLElement>(`[data-pick="${f.key}"] .docker-container-row`)].map(row => ({
            key: row.dataset.key!,
            shown: row.querySelector<HTMLInputElement>('.tick')!.checked,
            name: row.querySelector<HTMLInputElement>('.docker-label')!.value.trim(),
        }));
        const text = pickedFrom(rows, natural, readPicked(st!.kept.values?.[f.key]), f.few);
        if (text) values[f.key] = text; else delete values[f.key];
    }
    const options = new Set((schema?.options ?? []).map(o => o.key));
    const show: Record<string, boolean> = Object.fromEntries(Object.entries(st?.kept.show ?? {}).filter(([key]) => options.has(key)));
    root.querySelectorAll<HTMLInputElement>('#svc-show input[data-opt]').forEach(box => { show[box.dataset.opt!] = box.checked; });
    let interval = before.interval;
    root.querySelectorAll<HTMLElement>('#svc-show .svc-seg').forEach(seg => {
        const on = seg.querySelector('[aria-checked="true"]') as HTMLElement | null;
        if (!on) return;
        if (seg.dataset.seg === 'interval') interval = Number(on.dataset.value);
        else values[seg.dataset.seg!] = on.dataset.value!;
    });
    const url = ((root.getElementById('svc-url') as HTMLInputElement | null)?.value ?? before.url ?? '').trim();
    return { ...before, widgetId: 'service', service: schema?.id, url, values, show, interval, icon: schema?.icon };
}

/**
 * Reads the form into the widget's content and says which secrets to save.
 * Null when no service is chosen: there is nothing to save yet.
 */
export function readServiceForm(root: ShadowRoot, before: ServiceContent): { content: ServiceContent; secrets: SecretsSave | null; name: string } | null {
    const st = states.get(root);
    if (!st?.schema) return null;
    const content = readContent(root, before);
    const changes = secretChanges(root);
    const keep = Object.entries(changes).filter(([name, c]) => c.action === 'keep' && st.saved.has(name)).map(([name]) => name);
    return { content, secrets: secretsSave(secretsPatch(changes), keep, content.url ?? ''), name: st.schema.name };
}
