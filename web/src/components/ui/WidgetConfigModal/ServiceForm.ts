import { i18n } from '../../../services/i18n';
import { escapeHtml as esc } from '../../../services/escape';
import { SECRET_MASK, secretChange, secretsPatch, secretsSave, type SecretChange, type SecretsSave } from '../../../services/secretField';
import { listWidgetSecrets } from '../../../services/widgetSecrets';
import { serviceSchemas, shortSpan, testService } from '../../../services/serviceWidgets';
import { FOOT, stateFor, type Words } from '../../../widgets/service/serviceView.template';
import type { Field, Schema, ServiceContent, ServiceReply } from '../../../widgets/service/serviceTypes';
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

export function connectionHtml(schemas: Schema[], schema: Schema | undefined, content: ServiceContent): string {
    const fields = (schema?.fields ?? []).filter(f => !f.group);
    return `<div class="field-group"><label for="svc-service">${esc(t('widget.service.field_service'))}</label>`
        + `<app-select id="svc-service" value="${esc(schema?.id ?? '')}"></app-select></div>`
        + (schema ? `<div class="field-group"><label for="svc-url">${esc(t('widget.service.field_url'))}</label>`
            + `<input type="text" id="svc-url" value="${esc(content.url ?? '')}" placeholder="${esc(schema.url_hint)}" spellcheck="false" autocomplete="off" /></div>`
            + fields.map(f => fieldHtml(f, content)).join('')
            + `<div class="svc-test"><app-button variant="ghost" id="svc-test">${esc(t('widget.service.test'))}</app-button>`
            + '<small id="svc-test-result" role="status" aria-live="polite"></small></div>'
            : (schemas.length ? '' : `<p class="svc-wait">${esc(t('widget.service.none'))}</p>`));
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
    const options = schema.options ?? [];
    const selects = (schema.fields ?? []).filter(f => f.group && f.kind === 'select');
    const groups: string[] = [];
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

interface FormState { schemas: Schema[]; schema: Schema | undefined; saved: Set<string> }

const states = new WeakMap<ShadowRoot, FormState>();

function draw(root: ShadowRoot, content: ServiceContent) {
    const st = states.get(root);
    const conn = root.getElementById('svc-connection');
    const show = root.getElementById('svc-show');
    if (!st || !conn || !show) return;
    conn.innerHTML = connectionHtml(st.schemas, st.schema, content);
    show.innerHTML = showHtml(st.schema, content);
    const select = root.getElementById('svc-service') as AppSelect | null;
    if (select) {
        select.options = [
            ...(st.schema ? [] : [{ value: '', label: t('widget.service.choose') }]),
            ...st.schemas.map(s => ({ value: s.id, label: s.name })),
        ];
    }
    for (const f of st.schema?.fields ?? []) {
        if (f.kind !== 'select' || f.group) continue;
        const el = root.getElementById(`svc-f-${f.key}`) as AppSelect | null;
        if (el) el.options = (f.choices ?? []).map(c => ({ value: c.value, label: t(c.label) }));
    }
    markSaved(root);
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
    const st: FormState = { schemas: [], schema: undefined, saved: new Set() };
    states.set(root, st);
    // An answer for a form that has been drawn again, another widget's among them, is dropped.
    const stale = () => root.getElementById('svc-connection') !== conn;

    serviceSchemas().then(schemas => {
        if (stale()) return;
        st.schemas = schemas;
        st.schema = schemas.find(s => s.id === content.service) ?? (schemas.length === 1 ? schemas[0] : undefined);
        if (!content.service) proposeTitle(root, '', st.schema?.name ?? '');
        draw(root, content);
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
        if (el?.id !== 'svc-service') return;
        // Another service: the address typed stays; the rest is the other service's.
        const next = readContent(root, content);
        const before = st.schema?.name ?? '';
        st.schema = st.schemas.find(s => s.id === (el as AppSelect).value);
        proposeTitle(root, before, st.schema?.name ?? '');
        draw(root, { ...next, service: st.schema?.id, values: {}, show: {} });
    });
    conn.addEventListener('focusin', e => {
        const el = e.target as HTMLInputElement | null;
        if (el?.matches?.('input[data-secret]')) el.select();
    });
    conn.addEventListener('click', e => {
        if ((e.target as HTMLElement | null)?.closest?.('#svc-test')) void runTest(root, itemId, content);
    });
    root.getElementById('svc-show')?.addEventListener('click', e => {
        const seg = (e.target as HTMLElement | null)?.closest?.('.svc-seg button') as HTMLElement | null;
        if (seg) seg.parentElement!.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b === seg)));
    });
}

async function runTest(root: ShadowRoot, itemId: number, content: ServiceContent) {
    const st = states.get(root);
    const result = root.getElementById('svc-test-result');
    if (!st?.schema || !result) return;
    result.className = '';
    result.textContent = t('general.loading');
    const config = readContent(root, content);
    const secrets: Record<string, string> = {};
    for (const [name, change] of Object.entries(secretChanges(root))) if (change.action === 'set') secrets[name] = change.token;
    let reply: ServiceReply;
    try {
        reply = await testService({ id: itemId, config, secrets });
    } catch {
        reply = { ok: false, error: 'unreachable' };
    }
    if (root.getElementById('svc-test-result') !== result) return;
    if (reply.ok) {
        const note = reply.view?.note;
        result.className = 'svc-ok';
        result.textContent = `✓ ${t('widget.service.test_ok', { service: note ? `${st.schema.name} ${note}` : st.schema.name })}`;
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

/** The widget's content as the form has it now. */
function readContent(root: ShadowRoot, before: ServiceContent): ServiceContent {
    const schema = states.get(root)?.schema;
    const values: Record<string, string> = {};
    root.querySelectorAll<HTMLElement>('#svc-connection [data-field]').forEach(el => {
        const v = String((el as HTMLInputElement).value ?? '').trim();
        if (v) values[el.dataset.field!] = v;
    });
    const show: Record<string, boolean> = {};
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
