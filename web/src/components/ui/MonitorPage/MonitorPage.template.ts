import { escapeHtml } from '../../../services/escape';
import {
    groupOutagesByService, outageInsights, outageTotals, sortOutages, stateOf,
    certOf, type Cert, type AttentionItem, type Check,type FleetTotals, type Outage, type OutageFilter, type RangeLabel, type RowGroup, type ServiceOutages, type ServiceRow, type ServiceState, type StateFilter,
} from '../../../services/monitorPage';
import { barHtml, boxHtml, chartCardHtml, emptyHtml, FACE_NONE, faceHtml, icon, kpiHtml, viewSegHtml, type Level, type T } from '../infra/infra.template';

export type { T };

/**
 * The markup of the status page, as pure functions.
 *
 * A service's name, address and board are written by whoever made the bookmark
 * and go through escapeHtml here and nowhere else. Text the page itself says
 * arrives through `t`, so these can be read and tested without the i18n
 * singleton.
 */

/** How the page formats what depends on the language. */
export interface Fmt {
    num: (n: number) => string;
    /** An availability given as 0..100, with how many decimals the place has room for; "—" when it has no data (< 0). */
    avail: (pct: number, digits?: number) => string;
    /** A response time in milliseconds, in the unit that reads best. */
    ms: (n: number | null) => string;
    /** A length of time in words, in two units ("1 hour and 12 minutes"). */
    span: (sec: number) => string;
    /** The same, in a single unit: "31 minutes", never "30 minutes and 48 seconds". */
    one: (sec: number) => string;
    /** How long ago an instant was, in one unit; '' under a minute. */
    ago: (iso: string) => string;
    /** A moment, in the app's language. */
    date: (iso: string) => string;
    /** A clock time, to the second. */
    clock: (iso: string) => string;
    /** A moment to the minute: when a mute ends, where seconds would only be noise. */
    minute: (iso: string) => string;
}

const e = escapeHtml;

/** A value that is a machine's, not a sentence: addresses stay left-to-right in any language. */
const tech = (v: string, cls = ''): string => `<span class="tech${cls ? ' ' + cls : ''}" dir="ltr">${e(v)}</span>`;

const LEVEL: Record<ServiceState, 'ok' | 'warn' | 'bad' | ''> = { up: 'ok', slow: 'warn', down: 'bad', none: '' };
const STATE_KEYS: Record<ServiceState, string> = { up: 'status.online', slow: 'monitorpage.slow', down: 'monitorpage.down', none: 'monitor.status_unknown' };

export const toneOf = (r: ServiceRow): 'ok' | 'warn' | 'bad' | '' => LEVEL[stateOf(r)];
const dotOf = (r: ServiceRow): string => { const k = toneOf(r); return `<span class="dot${k ? ' dot--' + k : ''}"></span>`; };

/** The state as a coloured dot; its words are what the pointer brings up. */
export function stateDot(tone: 'ok' | 'warn' | 'bad' | '', label: string): string {
    return `<span class="dot state-dot${tone ? ' dot--' + tone : ''}" role="img" tabindex="0" title="${e(label)}" aria-label="${e(label)}"></span>`;
}

/** The reasons the server records when no HTTP answer came back; each has its words. */
const FAILURES: ReadonlySet<string> = new Set(['dns', 'timeout', 'refused', 'unreachable', 'tls', 'blocked']);

/** Why a check failed, in words: the code a person does not read ("502") becomes what it means. */
export function causeText(code: number, t: T, failure = ''): string {
    if (!(code > 0)) {
        // One it has no words for reads as no answer.
        return t(FAILURES.has(failure) ? `monitorpage.cause_${failure}` : 'monitorpage.cause_none');
    }
    if (code === 401 || code === 403) return t('monitorpage.cause_denied');
    if (code === 404 || code === 410) return t('monitorpage.cause_missing');
    if (code === 408 || code === 502 || code === 503 || code === 504) return t('monitorpage.cause_unavailable');
    if (code >= 500) return t('monitorpage.cause_error');
    return t('monitorpage.cause_other');
}

/** "HTTP 502" for a tooltip, where the technical reading belongs; '' when nothing answered. */
export const causeCode = (code: number): string => (code > 0 ? `HTTP ${code}` : '');

/** What the last answer was, in words: it answered, or why it did not. */
export function answerText(up: boolean, code: number, t: T, failure = ''): string {
    if (!up) return causeText(code, t, failure);
    // Up with a reason: only the port answered, and calling that OK hid it.
    return failure ? t('monitorpage.check_port', { cause: causeText(code, t, failure) }) : t('monitorpage.check_ok');
}

/** A length of time for outages: minutes at the least, and a single unit below an hour. */
const minutesUp = (sec: number, fmt: Fmt): string => (sec < 3600 ? fmt.one(sec) : fmt.span(sec));
export const outageSpan = (sec: number, t: T, fmt: Fmt): string => (sec < 60 ? t('monitorpage.under_minute') : minutesUp(sec, fmt));

// ── The header ─────────────────────────────────────────────────────────────

/** "11/14 running · Down: 2 · Slow: 1" — the line beside the page's name. */
export function summaryHtml(tt: FleetTotals, t: T, fmt: Fmt): string {
    const parts = [`<span><i class="dot dot--ok"></i><b>${e(fmt.num(tt.up))}</b>/${e(fmt.num(tt.total))} ${e(t('infra.filter_up').toLowerCase())}</span>`];
    if (tt.down) parts.push(`<span><i class="dot dot--bad"></i>${e(t('monitorpage.down'))}: <b>${e(fmt.num(tt.down))}</b></span>`);
    if (tt.slow) parts.push(`<span><i class="dot dot--warn"></i>${e(t('monitorpage.slow'))}: <b>${e(fmt.num(tt.slow))}</b></span>`);
    return parts.join('');
}

// ── The four indicators ────────────────────────────────────────────────────

/** How monitoring is set up for this account: the fourth indicator is about whether it is recording at all. */
export interface MonitoringSetup {
    mode: string;
    interval_sec: number;
    alerts_enabled: boolean;
    /** The kinds of the channels that are on (ntfy, gotify, webhook, push): alerts go to every one. */
    notify_methods: string[];
    fail_threshold: number;
    /** How many days before a certificate expires the account is warned of it. */
    cert_warn_days?: number;
    retention_days: number;
}

const NOTIFY_NAMES: Record<string, string> = { ntfy: 'ntfy', gotify: 'Gotify', webhook: 'Webhook', push: 'Push' };

type Tone = 'ok' | 'warn' | 'bad' | '';

/** How good an availability is, by the same limits wherever it is coloured. */
const availTone = (pct: number): Level => (pct >= 99 ? 'ok' : pct >= 95 ? 'warn' : 'bad');

export function kpisHtml(tt: FleetTotals, setup: MonitoringSetup | null, sparks: { avail: number[]; response: number[] }, t: T, fmt: Fmt): string {
    const pctUp = tt.total ? (tt.up / tt.total) * 100 : 0;
    const ringLevel: Level = tt.down ? 'bad' : tt.slow ? 'warn' : 'ok';
    const availLevel: Level = tt.avail24 < 0 ? 'ok' : availTone(tt.avail24);
    const chips: { text: string; tone: Tone }[] = [{ text: `● ${t('infra.filter_up')}: ${fmt.num(tt.up)}`, tone: 'ok' }];
    if (tt.down) chips.push({ text: `${t('monitorpage.down')}: ${fmt.num(tt.down)}`, tone: 'bad' });
    if (tt.slow) chips.push({ text: `${t('monitorpage.slow')}: ${fmt.num(tt.slow)}`, tone: 'warn' });
    if (tt.none) chips.push({ text: `${t('monitor.status_unknown')}: ${fmt.num(tt.none)}`, tone: '' });

    const services = kpiHtml({
        label: t('monitor.services'), icon: 'activity', value: fmt.num(tt.up), unit: `/ ${fmt.num(tt.total)}`,
        ring: { percent: pctUp, level: ringLevel, label: `${fmt.num(Math.round(pctUp))}%` }, chips,
    });
    const availability = kpiHtml({
        label: t('monitorpage.kpi_availability'), icon: 'check',
        value: tt.avail24 < 0 ? '—' : fmt.avail(tt.avail24, tt.avail24 >= 99.95 ? 0 : 1).replace(/\s*%$/, ''),
        unit: tt.avail24 < 0 ? undefined : '%',
        bar: tt.avail24 < 0 ? undefined : tt.avail24, barLevel: availLevel, spark: sparks.avail, sparkTone: availLevel,
        sub: [`7 d: ${fmt.avail(tt.avail7)}`, `30 d: ${fmt.avail(tt.avail30)}`],
    });
    const response = kpiHtml({
        label: t('monitor.response'), icon: 'clock', value: tt.latencyNow === null ? '—' : fmt.num(Math.round(tt.latencyNow)), unit: tt.latencyNow === null ? undefined : 'ms',
        spark: sparks.response, sparkTone: tt.slow ? 'warn' : 'ok',
        sub: [`${t('monitor.avg_24h')}: ${fmt.ms(tt.latencyAvg)}`, tt.slowest ? `${t('monitorpage.slowest')}: ${tt.slowest.name} · ${fmt.ms(tt.slowest.latency_ms)}` : ''],
    });
    return `<div class="kpis">${services}${availability}${response}${monitoringKpi(setup, t, fmt)}</div>`;
}

/** The fourth indicator: is anything being recorded, how often, for how long, and who is told. */
export function monitoringKpi(setup: MonitoringSetup | null, t: T, fmt: Fmt): string {
    const label = t('widget.monitor.name');
    if (!setup) return kpiHtml({ label, icon: 'gear', value: '—' });
    // Alerts and their threshold are said only once the person has turned alerts on: until then they are not part of the picture.
    const alertsOn = setup.mode === 'background' && setup.alerts_enabled;
    const method = [...new Set(setup.notify_methods ?? [])].map(m => NOTIFY_NAMES[m] ?? t('monitorpage.on')).join(', ') || t('monitorpage.on');
    const chips: { text: string; tone: Tone }[] = setup.mode === 'background' ? [{ text: `● ${t('monitorpage.on')}`, tone: 'ok' }] : [];
    if (alertsOn) chips.push({ text: t('monitorpage.alerts', { method }), tone: '' });
    const more = { text: t('monitorpage.settings'), act: 'settings' };
    const kpi = setup.mode === 'background'
        ? kpiHtml({
            label, icon: 'gear', value: '24/7', unit: t('monitorpage.every', { time: fmt.span(setup.interval_sec) }),
            sub: [t('monitorpage.kept', { time: fmt.span(setup.retention_days * 86400) }), alertsOn ? `${t('monitorpage.threshold')}: ${fmt.num(setup.fail_threshold)}` : ''], chips, more,
        })
        : kpiHtml({ label, icon: 'gear', value: t('monitorpage.live'), unit: t('monitorpage.no_history'), sub: [t('monitorpage.live_only'), ''], chips, more });
    // The way to the settings is a word at the foot of the card, on its end side, as "see more" is in the others.
    return kpi;
}

// ── Attention ──────────────────────────────────────────────────────────────

/** How long a service has been down, in words, from when its outage began; '' when that is not known. */
export function downSince(r: ServiceRow, fmt: Fmt, nowMs = Date.now()): string {
    if (!r.down_since) return '';
    const sec = Math.max(0, (nowMs - Date.parse(r.down_since)) / 1000);
    return sec >= 60 ? minutesUp(sec, fmt) : '';
}

/** "Down for 28 minutes · HTTP 502". Under a minute it says so rather than "0 minutes". */
export function downLine(r: ServiceRow, t: T, fmt: Fmt): string {
    const time = downSince(r, fmt);
    return time
        ? t('monitorpage.att_down_sub', { time, cause: causeText(r.status_code, t, r.failure) })
        : `${t('monitorpage.just_now')} · ${causeText(r.status_code, t, r.failure)}`;
}

/** A certificate in words: until when it is valid, when it expires and how long is left, or when it did. */
export function certText(c: Cert, t: T, fmt: Fmt): string {
    if (c.state === 'expired') return t('monitorpage.cert_expired', { date: fmt.date(c.at) });
    if (c.state === 'soon') return t('monitorpage.cert_soon', { date: fmt.date(c.at), days: fmt.num(c.days) });
    return t('monitorpage.cert_valid', { date: fmt.date(c.at) });
}

/** The address of the icon a service wears, by its id: the bookmark's own, or '' for the board's default. */
export type FaceOf = (itemId: number | undefined) => string;

export function attentionHtml(items: AttentionItem[], rows: Map<number, ServiceRow>, t: T, fmt: Fmt, faceOf?: FaceOf, certWarnDays?: number): string {
    if (!items.length) return `<div class="allok">${icon('check', 22)}<span>${e(t('infra.all_ok'))}</span></div>`;
    return `<div class="attn">${items.map(a => {
        if (a.kind === 'off') {
            return `<button type="button" class="attn__row" data-act="settings"><span class="dot dot--warn"></span>
                <span class="attn__t"><b>${e(t('monitorpage.att_off'))}</b><span>${e(t('monitorpage.att_off_hint'))}</span></span>${icon('chevR', 15)}</button>`;
        }
        const r = a.id !== undefined ? rows.get(a.id) : undefined;
        const name = a.name ?? '';
        let title: string, sub: string, tone = '';
        if (a.kind === 'down') {
            title = t('monitorpage.att_down', { name });
            sub = r ? downLine(r, t, fmt) : '';
            tone = 'bad';
        } else if (a.kind === 'cert') {
            const cert = r ? certOf(r, Date.now(), certWarnDays) : null;
            title = `${t('monitorpage.cert')} · ${name}`;
            sub = cert ? certText(cert, t, fmt) : '';
            tone = cert?.state === 'expired' ? 'bad' : 'warn';
        } else if (a.kind === 'slow') {
            title = t('monitorpage.att_slow', { name });
            sub = t('monitorpage.att_slow_sub', { now: fmt.ms(r?.latency_ms ?? null), avg: fmt.ms(r?.avg_ms_24h ?? null) });
            tone = 'warn';
        } else if (a.kind === 'unstable') {
            title = t('monitorpage.att_unstable', { name });
            sub = t('monitorpage.att_unstable_sub', { avail: fmt.avail(r?.uptime_pct ?? -1) });
            tone = 'warn';
        } else {
            title = t('monitorpage.att_none', { name });
            sub = t('monitorpage.att_none_sub');
        }
        // The service wears its own icon, and the colour of how it is doing moves to the row's border.
        const lead = faceOf ? faceHtml(faceOf(a.id)) : `<span class="dot${tone ? ' dot--' + tone : ''}"></span>`;
        return `<button type="button" class="attn__row${faceOf && tone ? ` attn__row--${tone}` : ''}" data-id="${a.id}">${lead}
            <span class="attn__t"><b>${e(title)}</b><span>${e(sub)}</span></span>${icon('chevR', 15)}</button>`;
    }).join('')}</div>`;
}

// ── The overview ───────────────────────────────────────────────────────────

export function rangeSegHtml(act: string, current: RangeLabel, ranges: readonly RangeLabel[]): string {
    return `<span class="seg seg--text" role="group">${ranges.map(r => `<button type="button" data-${act}="${r}" aria-pressed="${r === current}">${e(r)}</button>`).join('')}</span>`;
}

export function chartCardForFleet(chart: string, range: RangeLabel, ranges: readonly RangeLabel[], t: T, loading = false): string {
    return chartCardHtml(t('monitorpage.chart_title'),
        [{ name: t('monitorpage.mean'), color: 'var(--ok)' }, { name: t('monitorpage.slowest'), color: 'var(--warn)' }],
        rangeSegHtml('fleet', range, ranges), chart, t(loading ? 'general.loading' : 'dockerpage.collecting'));
}

const lowRow = (r: ServiceRow, fmt: Fmt, faceOf?: FaceOf): string => {
    const tone = r.uptime_30d >= 99 ? 'ok' : r.uptime_30d >= 95 ? 'warn' : 'bad';
    return `<button type="button" class="task low" data-id="${r.item_id}"><span class="low__who">${faceOf ? faceHtml(faceOf(r.item_id)) : ''}<span><b>${e(r.name)}</b><small>${e(r.board)}</small></span></span>
        <div class="bar bar--thick" data-l="${tone}"><i style="inline-size:${Math.max(0, Math.min(100, r.uptime_30d)).toFixed(1)}%"></i></div>
        <span class="task__r"><b>${e(fmt.avail(r.uptime_30d, 2))}</b></span></button>`;
};

export function lowestBoxHtml(rows: ServiceRow[], t: T, fmt: Fmt, faceOf?: FaceOf): string {
    const body = rows.length
        ? `<div class="card tasks">${rows.map(r => lowRow(r, fmt, faceOf)).join('')}</div>`
        : `<div class="card"><div class="chart__empty">${e(t('monitor.no_data_yet'))}</div></div>`;
    return boxHtml(t('monitorpage.lowest'), body, '30 d');
}

/**
 * The head of an outage table. A panel's lines are all one service's, so they
 * leave out the service column — and the state one: a line still going says
 * "Down" where its length would be, and one that is over says how long it was.
 */
export function outageHeadHtml(named: boolean, t: T): string {
    return `<div class="tr tr--h" aria-hidden="true"><span></span>${named ? `<span>${e(t('monitorpage.col_service'))}</span>` : ''}<span>${e(t('monitorpage.col_cause'))}</span><span>${e(t('monitorpage.col_when'))}</span><span>${e(t('monitorpage.col_length'))}</span>${named ? `<span>${e(t('dockerpage.state'))}</span>` : ''}</div>`;
}

/**
 * One outage as a row: which service, why, since when, for how long, and whether it still is.
 * "When" reads as how long ago, which is what a person wants at a glance; the exact moment is its tooltip.
 */
export function outageRowHtml(o: Outage, named: boolean, t: T, fmt: Fmt, rows?: Map<number, ServiceRow>, faceOf?: FaceOf): string {
    const ongoing = o.end === null;
    const cause = causeText(o.status_code, t, o.failure);
    const code = causeCode(o.status_code);
    const ago = fmt.ago(o.start);
    const when = ago ? t('monitorpage.ago', { time: ago }) : t('monitorpage.just_now');
    const who = o.name ?? rows?.get(o.item_id ?? -1)?.name ?? '';
    const length = ongoing ? '—' : outageSpan(o.duration_sec, t, fmt);
    const down = `<span class="chip chip--bad">${e(t('monitorpage.ongoing'))}</span>`;
    const state = ongoing ? down : `<span class="ok">${e(t('monitorpage.resolved'))}</span>`;
    // In a list that mixes services the icon says which one; the state is already in the last column.
    const lead = named && faceOf ? faceHtml(faceOf(o.item_id)) : `<span class="dot dot--${ongoing ? 'bad dot--run' : 'ok'}"></span>`;
    return `<button type="button" class="tr${named && faceOf && ongoing ? ' tr--on' : ''}" ${o.item_id ? `data-id="${o.item_id}"` : 'data-noopen="1"'}>${lead}${named ? `<span class="nm" title="${e(who)}">${e(who)}</span>` : ''}<span class="cell" title="${e(code || cause)}">${e(cause)}</span><span class="cell" title="${e(fmt.date(o.start))}">${e(when)}</span>${named
        ? `<span class="cell">${e(length)}</span><span class="cell">${state}</span>`
        : `<span class="cell">${ongoing ? down : e(length)}</span>`}</button>`;
}

/** Outages as a table with its head. `named` adds the service column, for lists that mix several. */
export function outageTableHtml(list: Outage[], named: boolean, t: T, fmt: Fmt, rows?: Map<number, ServiceRow>, faceOf?: FaceOf): string {
    return `<div class="tbl tbl--out${named ? '' : ' tbl--out-p'}">${outageHeadHtml(named, t)}${list.map(o => outageRowHtml(o, named, t, fmt, rows, faceOf)).join('')}</div>`;
}

/** What a service's outages say in a line: since when the last began. */
const lastOf = (g: ServiceOutages, t: T, fmt: Fmt): string => {
    const ago = fmt.ago(g.lastStart);
    return ago ? t('monitorpage.ago', { time: ago }) : t('monitorpage.just_now');
};

/**
 * A service in the outages tab: one card for all its outages, with their number
 * where the eye lands first. Choosing it opens the service's panel on its Outages tab,
 * which is where each of them is listed.
 */
export function outageServiceCardHtml(g: ServiceOutages, face: string, t: T, fmt: Fmt): string {
    return `<button type="button" class="card card--btn unit unit--svcout${g.ongoing ? ' is-bad' : ''}" ${g.id !== undefined ? `data-id="${g.id}" data-open-tab="outages"` : 'data-noopen="1"'}>
        <div class="unit__h">${faceHtml(face)}<span class="unit__n" title="${e(g.name)}">${e(g.name) || '—'}</span><span class="unit__tail">${g.ongoing ? `<span class="chip chip--bad">${e(t('monitorpage.ongoing'))}</span>` : ''}<span class="dot dot--${g.ongoing ? 'bad dot--run' : 'ok'}"></span></span></div>
        <div class="unit__st unit__st--out"><div class="ocount"><b>${e(fmt.num(g.count))}</b><span>${e(t('monitor.incidents'))}</span></div>
            <div class="orow"><span>${e(t('monitorpage.out_downtime'))}</span><b>${e(outageSpan(g.downSec, t, fmt))}</b></div>
            <div class="orow"><span>${e(t('monitorpage.out_last'))}</span><b>${e(lastOf(g, t, fmt))}</b></div></div>
    </button>`;
}

/** The same, as a table: service, how many, how long without service, the last one, and whether it is down now. */
export function outageServiceTableHtml(groups: ServiceOutages[], t: T, fmt: Fmt): string {
    const head = `<div class="tr tr--h" aria-hidden="true"><span></span><span>${e(t('monitorpage.col_service'))}</span><span>${e(t('monitor.incidents'))}</span><span>${e(t('monitorpage.out_downtime'))}</span><span>${e(t('monitorpage.out_last'))}</span><span>${e(t('dockerpage.state'))}</span></div>`;
    const rows = groups.map(g => `<button type="button" class="tr" ${g.id !== undefined ? `data-id="${g.id}" data-open-tab="outages"` : 'data-noopen="1"'}><span class="dot dot--${g.ongoing ? 'bad dot--run' : 'ok'}"></span><span class="nm" title="${e(g.name)}">${e(g.name)}</span><span class="cell cell--n">${e(fmt.num(g.count))}</span><span class="cell">${e(outageSpan(g.downSec, t, fmt))}</span><span class="cell">${e(lastOf(g, t, fmt))}</span><span class="cell">${g.ongoing ? `<span class="chip chip--bad">${e(t('monitorpage.ongoing'))}</span>` : '—'}</span></button>`).join('');
    return `<div class="tbl tbl--svc">${head}${rows}</div>`;
}

/** The "view all" button under a list that shows only the most relevant lines; nothing when they all fit. */
export function moreHtml(act: string, shown: number, total: number, t: T, fmt: Fmt): string {
    return total > shown
        ? `<button type="button" class="more" data-act="${act}">${e(t('monitorpage.view_all'))}<span class="n">${e(fmt.num(total))}</span></button>`
        : '';
}

/** `loading`: the outages have not arrived yet, which is not the same as there being none. */
export function latestOutagesBoxHtml(list: Outage[], t: T, fmt: Fmt, total: number, loading = false, faceOf?: FaceOf): string {
    if (loading) return boxHtml(t('monitorpage.latest'), `<div class="card"><div class="chart__empty">${e(t('general.loading'))}</div></div>`, '');
    const body = list.length
        ? `${outageTableHtml(list, true, t, fmt, undefined, faceOf)}${moreHtml('all-outages', list.length, total, t, fmt)}`
        : `<div class="card"><div class="chart__empty">${e(t('monitor.no_incidents'))}</div></div>`;
    return boxHtml(t('monitorpage.latest'), body, fmt.num(total));
}

// ── The inventory ──────────────────────────────────────────────────────────

/** One service as the inventory sees it. */
export interface ServiceView {
    row: ServiceRow;
    /** The face's address, already resolved; '' for none. */
    face: string;
    selected: boolean;
    showBoard: boolean;
}

const BEATS = 30;

/** The last `n` checks as bars, oldest first; where the service has fewer, the earlier place is left grey. */
export function beatsHtml(row: ServiceRow, t: T, fmt: Fmt, n = BEATS, cls = 'beats--sm'): string {
    const real = row.heartbeat.slice(-n);
    const pad = '<i class="n"></i>'.repeat(Math.max(0, n - real.length));
    const bars = real.map(b => {
        const down = b.status === 'down';
        const label = `${t(down ? 'monitorpage.cause_none' : 'status.online')} · ${fmt.date(b.at)}`;
        return `<i class="${down ? 'd' : ''}" title="${e(label)}"></i>`;
    }).join('');
    return `<div class="beats ${cls}">${pad}${bars}</div>`;
}

const attrs = (v: ServiceView): string => `data-id="${v.row.item_id}"`;

/** What a muted service says about it, in words: until when, or that it lasts until turned off. */
export const muteText = (r: ServiceRow, t: T, fmt: Fmt): string =>
    r.muted_until ? t('monitorpage.muted_until', { time: fmt.minute(r.muted_until) }) : t('monitorpage.muted');

/** The bell a muted service wears on its card and its row; nothing for one that is not. */
export function muteMark(r: ServiceRow, t: T, fmt: Fmt): string {
    if (!r.muted) return '';
    const text = muteText(r, t, fmt);
    return `<span class="mute-ic" role="img" title="${e(text)}" aria-label="${e(text)}">${icon('bellOff', 13)}</span>`;
}

export function cardHtml(v: ServiceView, t: T, fmt: Fmt): string {
    const r = v.row, st = stateOf(r), down = st === 'down';
    const tail = `${muteMark(r, t, fmt)}${r.uptime_pct >= 0 ? `<span class="chip chip--${down ? 'bad' : availTone(r.uptime_pct)}">${e(fmt.avail(r.uptime_pct))}</span>` : ''}${dotOf(r)}`;
    // Every card has the same three layers: the address, a status block of a fixed height, and the heartbeat at the foot.
    // What the status block holds changes — the response, why it is down, or that nothing was checked — and the heartbeat does not move.
    let status: string, beats = '';
    if (st === 'none') {
        status = `<div class="unit__off">${e(t('monitorpage.no_checks'))}</div>`;
    } else if (down) {
        const line = downLine(r, t, fmt);
        status = `<div class="unit__off" title="${e(line)}">${e(line)}</div>`;
        beats = beatsHtml(r, t, fmt);
    } else {
        // The bar is the response against four times what it usually is: full is "as bad as it gets", not "full".
        const base = r.avg_ms_24h && r.avg_ms_24h > 0 ? r.avg_ms_24h * 4 : Math.max(1, r.latency_ms ?? 1);
        const share = Math.max(4, Math.min(100, ((r.latency_ms ?? 0) / base) * 100));
        status = `<div class="mrow"><span>${e(t('monitor.response'))}</span>${barHtml(st === 'slow' ? Math.max(share, 65) : Math.min(share, 50))}<b>${e(fmt.ms(r.latency_ms))}</b></div>`;
        beats = beatsHtml(r, t, fmt);
    }
    const body = `<div class="unit__st">${status}</div>${beats}`;
    return `<button type="button" class="card card--btn unit${down ? ' is-bad' : ''}${v.selected ? ' is-sel' : ''}" ${attrs(v)}>
        <div class="unit__h">${faceHtml(v.face)}<span class="unit__n">${e(r.name) || '—'}</span><span class="unit__tail">${tail}</span></div>
        <div class="unit__sub">${tech(r.url || '—')}${v.showBoard && r.board ? `<span>· ${e(r.board)}</span>` : ''}</div>
        ${body}
    </button>`;
}

export function rowHtml(v: ServiceView, t: T, fmt: Fmt): string {
    const r = v.row, st = stateOf(r);
    return `<button type="button" class="tr${v.selected ? ' is-sel' : ''}" ${attrs(v)}>
        ${dotOf(r)}<span class="nm">${faceHtml(v.face)} ${e(r.name) || '—'}${muteMark(r, t, fmt)}</span>
        <span class="cell tech" dir="ltr">${e(r.url || '—')}</span><span class="cell">${e(t(STATE_KEYS[st]))}</span>
        <span class="cell">${e(fmt.avail(r.uptime_pct))}</span><span class="cell">${e(fmt.ms(r.latency_ms))}</span>${beatsHtml(r, t, fmt, 24)}
    </button>`;
}

export function listHeadHtml(t: T): string {
    return `<div class="tr tr--h" aria-hidden="true"><span></span><span>${e(t('infra.col_name'))}</span><span>${e(t('sessions.col_address'))}</span><span>${e(t('dockerpage.state'))}</span><span>24 h</span><span>${e(t('monitor.response'))}</span><span>${e(t('monitor.recent_checks'))}</span></div>`;
}

export function inventoryHtml(groups: RowGroup[], view: 'cards' | 'list', viewOf: (r: ServiceRow) => ServiceView, t: T, fmt: Fmt): string {
    return groups.map(g => {
        if (!g.rows.length) return '';
        const views = g.rows.map(viewOf);
        const body = view === 'cards'
            ? `<div class="cards">${views.map(v => cardHtml(v, t, fmt)).join('')}</div>`
            : `<div class="tbl tbl--mon">${listHeadHtml(t)}${views.map(v => rowHtml(v, t, fmt)).join('')}</div>`;
        return g.name
            ? `<section class="group"><div class="group__h"><span class="gpill">${e(g.name)}</span><span class="rule"></span></div>${body}</section>`
            : `<section class="group">${body}</section>`;
    }).join('');
}

export const noMatchHtml = (t: T, filtered: boolean): string => emptyHtml(t(filtered ? 'monitorpage.no_match' : 'monitor.overview_empty'));

/** The state chips of this page's toolbar: running, down, no data. */
export function stateChips(t: T): { id: StateFilter; label: string }[] {
    return [
        { id: 'all', label: t('infra.filter_all') }, { id: 'up', label: t('infra.filter_up') },
        { id: 'down', label: t('monitorpage.down') }, { id: 'none', label: t('monitor.status_unknown') },
    ];
}

// ── The outages tab ────────────────────────────────────────────────────────

export function outagesTabHtml(list: Outage[], shown: Outage[], range: RangeLabel, ranges: readonly RangeLabel[], filter: OutageFilter, t: T, fmt: Fmt, view: 'cards' | 'list' = 'cards', faceOf: (itemId: number | undefined) => string = () => ''): string {
    const tot = outageTotals(list);
    const ins = outageInsights(list);
    const ago = ins.longest ? fmt.ago(ins.longest.start) : '';
    // Three facts a person can act on: how bad it is, who suffers most, and the worst single one.
    const sum = `<div class="inc-sum">
        <div class="card"><span class="lbl">${e(t('monitor.incidents'))} · ${e(range)}</span><b class="num">${e(fmt.num(tot.count))}</b><small>${e(t('monitorpage.ongoing'))}: ${e(fmt.num(tot.ongoing))} · ${e(t('monitorpage.out_affected'))}: ${e(fmt.num(ins.affected))}</small></div>
        <div class="card"><span class="lbl">${e(t('monitorpage.out_most'))}</span><b class="num" title="${e(ins.most?.name ?? '')}">${e(ins.most?.name || '—')}</b><small>${ins.most ? `${e(t('monitor.incidents'))}: ${e(fmt.num(ins.most.count))} · ${e(t('monitorpage.out_downtime'))}: ${e(outageSpan(ins.most.downSec, t, fmt))}` : '&nbsp;'}</small></div>
        <div class="card"><span class="lbl">${e(t('monitorpage.out_longest'))}</span><b class="num">${e(ins.longest ? outageSpan(ins.longest.sec, t, fmt) : '—')}</b><small>${ins.longest ? `${e(ins.longest.name)}${ins.longest.ongoing ? ` · ${e(t('monitorpage.ongoing'))}` : ago ? ` · ${e(t('monitorpage.ago', { time: ago }))}` : ''}` : '&nbsp;'}</small></div>
    </div>`;
    const chip = (id: OutageFilter, label: string, n: number) =>
        `<button type="button" class="fchip" data-ofilter="${id}" aria-pressed="${filter === id}">${e(label)} <span class="n">${e(fmt.num(n))}</span></button>`;
    const tools = `<div class="tools">${chip('all', t('infra.filter_all'), tot.count)}${chip('ongoing', t('monitorpage.ongoing'), tot.ongoing)}${chip('recovered', t('monitor.ev_recovered'), tot.recovered)}<span class="pspacer"></span>${rangeSegHtml('orange', range, ranges)}${viewSegHtml(view, t)}</div>`;
    const body = shown.length
        ? (view === 'cards'
            ? `<div class="cards">${groupOutagesByService(shown).map(g => outageServiceCardHtml(g, faceOf(g.id), t, fmt)).join('')}</div>`
            : outageServiceTableHtml(groupOutagesByService(shown), t, fmt))
        : emptyHtml(t('monitor.no_incidents'));
    // The cards sit straight on the page, as the services and the containers do, so a row holds as many of them
    // as the others; the table is the one that lives in a box.
    return `${sum}${tools}${view === 'cards' && shown.length ? body : boxHtml(t('monitor.incidents'), body, fmt.num(shown.length))}`;
}

// ── The drawer: one service ────────────────────────────────────────────────

export interface DrawerHeadData {
    row: ServiceRow;
    face: string;
}

export function drawerHeadHtml(d: DrawerHeadData, t: T, fmt: Fmt): string {
    const r = d.row, st = stateOf(r);
    return `<div class="dr__t"><span class="face face--lg">${d.face ? `<img src="${e(d.face)}" alt="">` : FACE_NONE}</span>
            <h2 title="${e(r.name)}">${e(r.name) || '—'}</h2>
            <button type="button" class="ibtn" id="dr-close" aria-label="${e(t('general.close'))}" title="${e(t('general.close'))}">${icon('x', 16)}</button></div>
        <div class="dr__chips">${stateDot(toneOf(r), t(STATE_KEYS[st]))}${r.url ? `<span class="chip">${tech(r.url)}</span>` : ''}${r.board ? `<span class="chip">${e(r.board)}</span>` : ''}${r.muted ? `<span class="chip chip--mute">${icon('bellOff', 12)}${e(muteText(r, t, fmt))}</span>` : ''}</div>`;
}

/** The three windows, the chart, the heartbeat and the facts. */
export interface SummaryData {
    row: ServiceRow;
    /** The chart as drawn for the chosen range, or '' without readings. */
    chart: string;
    range: RangeLabel;
    ranges: readonly RangeLabel[];
    setup: MonitoringSetup | null;
}

/** The panel's certificate fact; nothing for an address that has shown none. */
function certFact(r: ServiceRow, t: T, fmt: Fmt, fact: (k: string, v: string) => string, warnDays?: number): string {
    const cert = certOf(r, Date.now(), warnDays);
    return cert ? fact(t('monitorpage.cert'), e(certText(cert, t, fmt))) : '';
}

export function summaryTabHtml(d: SummaryData, t: T, fmt: Fmt): string {
    const r = d.row;
    const live = (label: string, v: number) => `<div class="card"><span class="lbl">${e(label)}</span><b>${e(fmt.avail(v, 2))}</b>${v < 0 ? '' : `<div class="bar" data-l="${v >= 99 ? 'ok' : v >= 95 ? 'warn' : 'bad'}"><i style="inline-size:${Math.max(0, Math.min(100, v)).toFixed(1)}%"></i></div>`}</div>`;
    const chart = `<div class="card chart"><div class="chart__head"><span class="lbl">${e(t('monitor.response'))}</span>${rangeSegHtml('range', d.range, d.ranges)}</div>
        ${d.chart || `<div class="chart__empty">${e(t('monitor.no_data_yet'))}</div>`}</div>`;
    const fact = (k: string, v: string) => `<div class="fact"><span class="lbl">${e(k)}</span><div>${v}</div></div>`;
    const facts = [
        fact(t('monitorpage.f_last'), r.checked_at ? e(fmt.date(r.checked_at)) : '—'),
        fact(t('monitorpage.col_result'), r.checked_at ? `<span title="${e(causeCode(r.status_code))}">${e(answerText(r.status === 'up', r.status_code, t, r.failure))}</span>` : '—'),
        fact(t('monitor.current'), e(fmt.ms(r.latency_ms))),
        certFact(r, t, fmt, fact, d.setup?.cert_warn_days),
        fact(t('monitor.avg_24h'), e(fmt.ms(r.avg_ms_24h))),
        d.setup ? fact(t('monitorpage.f_interval'), e(t('monitorpage.every', { time: fmt.span(d.setup.interval_sec) }))) : '',
        d.setup?.alerts_enabled && d.setup.mode === 'background' ? fact(t('monitorpage.threshold'), e(fmt.num(d.setup.fail_threshold))) : '',
    ].join('');
    return `<div class="live3">${live('24 h', r.uptime_pct)}${live('7 d', r.uptime_7d)}${live('30 d', r.uptime_30d)}</div>
        ${chart}
        <div><span class="lbl">${e(t('monitor.recent_checks'))}</span><div style="margin-top:8px">${beatsHtml(r, t, fmt, BEATS, 'beats--lg')}</div></div>
        <div class="facts">${facts}</div>`;
}

/** How many lines the side panel shows before it offers the rest in a window of their own. */
export const PANEL_LINES = 6;
/** The side panel's list of one service's outages shows this many before it offers the rest. */
export const OUTAGE_LINES = 15;
/** And its checks, the same number. */
export const CHECK_LINES = 15;

export function outagesPanelHtml(list: Outage[], t: T, fmt: Fmt, all = false): string {
    list = sortOutages(list);
    const shown = all ? list : list.slice(0, OUTAGE_LINES);
    return list.length
        ? `${outageTableHtml(shown.map(o => ({ ...o, item_id: undefined })), false, t, fmt)}${all ? '' : moreHtml('all-panel-outages', shown.length, list.length, t, fmt)}`
        : emptyHtml(t('monitor.no_incidents'));
}

/** `total`: how many checks the range has, when `checks` are only the newest of them. */
export function checksTabHtml(checks: Check[], retentionSec: number, t: T, fmt: Fmt, all = false, total = checks.length): string {
    const every = checks.toReversed();
    const newest = all ? every : every.slice(0, CHECK_LINES);
    const head = `<div class="chk chk--h" aria-hidden="true"><span>${e(t('monitorpage.col_time'))}</span><span>${e(t('monitor.response'))}</span><span>${e(t('monitorpage.col_result'))}</span></div>`;
    const lines = newest.map(c => c.up
        ? `<div class="chk"><span class="dim">${e(fmt.clock(c.checked_at))}</span><span>${e(fmt.ms(c.latency_ms))}</span><span class="dim">${e(answerText(true, c.status_code, t, c.failure))}</span></div>`
        : `<div class="chk"><span class="dim">${e(fmt.clock(c.checked_at))}</span><span class="bad">—</span><span class="bad" title="${e(causeCode(c.status_code))}">${e(answerText(false, c.status_code, t, c.failure))}</span></div>`).join('');
    const note = `<div class="note note--calm">${e(t('monitorpage.checks_note', { time: fmt.span(retentionSec) }))}</div>`;
    return `${all ? '' : note}
        ${newest.length ? `<div class="card tasks">${head}${lines}</div>${all ? '' : moreHtml('all-checks', newest.length, Math.max(total, every.length), t, fmt)}` : emptyHtml(t('monitor.no_data_yet'))}`;
}

/** How the mute's menu is: shut, listing the lengths, or asking for a number of minutes. */
export type MuteMenu = 'closed' | 'open' | 'custom';

/** The lengths a mute is offered for, in minutes; the menu adds a number of the person's own and "until turned on". */
export const MUTE_MINUTES = [1, 5, 10] as const;
/** The longest a mute with an end may be: what the server accepts. */
export const MUTE_MAX_MINUTES = 7 * 24 * 60;

function muteMenuHtml(menu: MuteMenu, t: T, fmt: Fmt): string {
    if (menu === 'closed') return '';
    const item = (attr: string, label: string) => `<button type="button" class="mmenu__i" role="menuitem" ${attr}>${e(label)}</button>`;
    const custom = menu === 'custom'
        ? `<div class="mmenu__c"><input type="number" id="mute-min" min="1" max="${MUTE_MAX_MINUTES}" step="1" inputmode="numeric" placeholder="${e(t('monitorpage.mute_minutes'))}" aria-label="${e(t('monitorpage.mute_minutes'))}">
            <button type="button" class="act act--go" data-act="mute-go">${e(t('monitorpage.mute'))}</button></div>`
        : item('data-mute="custom"', t('monitorpage.mute_custom'));
    return `<div class="mmenu" role="menu">${MUTE_MINUTES.map(m => item(`data-mute="${m}"`, fmt.span(m * 60))).join('')}${custom}<div class="mmenu__sep"></div>${item('data-mute="0"', t('monitorpage.mute_forever'))}</div>`;
}

/**
 * The button that holds back the alerts is always whole, at the start. Open the service and clear its data are icons
 * at the end, and each one widens to show its name while the pointer is over it.
 */
export function drawerFooterHtml(row: ServiceRow, t: T, fmt: Fmt, menu: MuteMenu = 'closed'): string {
    const ico = (attr: string, label: string, ic: 'link' | 'trash', cls = '') =>
        `<button type="button" class="act act--ico${cls}" ${attr} aria-label="${e(label)}">${icon(ic, 16)}<span class="act__t">${e(label)}</span></button>`;
    const lead = row.muted
        ? `<button type="button" class="act act--mute is-on" data-act="unmute">${icon('bell', 15)}<span>${e(t('monitorpage.unmute'))}</span></button>`
        : `<button type="button" class="act act--mute" data-act="mute-menu" aria-haspopup="menu" aria-expanded="${menu !== 'closed'}">${icon('bellOff', 15)}<span>${e(t('monitorpage.mute'))}</span></button>`;
    return `${lead}${row.muted ? '' : muteMenuHtml(menu, t, fmt)}<span class="pspacer"></span>`
        + (row.url ? ico('data-act="visit"', t('monitorpage.open_service'), 'link') : '')
        + ico('data-act="clear"', t('monitor.clear_data'), 'trash', ' act--bad');
}
