import { escapeHtml } from '../../../services/escape';
import {
    attentionCount, certOf, downIn, downLevel, outageGrid, outageIn, sortOutages, startsByHour, stateOf,
    type AttentionItem, type Cert, type Check, type Down, type FleetTotals, type GridLine, type Outage, type OutageFilter, type RangeLabel, type RowGroup, type ServiceRow, type ServiceState, type Slot, type StateFilter,
} from '../../../services/monitorPage';
import {
    amount, attentionRowsHtml, bareHtml, boxHtml, calmHtml, chartHtml, dotHtml, faceHtml, footHtml, heroHtml, icon, kvHtml, LINE_1, LINE_2, panelButtonHtml, panelHeadHtml,
    sayHtml, segHtml, symbolHtml, techHtml, threeHtml, type AttentionRow, type FigSpec, type Level, type T, type Tone,
} from '../infra/infra.template';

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
    /** A length of time where there is no room for words: "14 h 24 min". */
    short: (sec: number) => string;
    /** A moment as the outages grid writes it: a whole day, a short one, its number, with its weekday, an hour, a time. */
    at: (ms: number, kind: 'long' | 'short' | 'num' | 'week' | 'hour' | 'time') => string;
}

const e = escapeHtml;

const LEVEL: Record<ServiceState, Tone | ''> = { up: 'ok', slow: 'warn', down: 'bad', none: '' };
const STATE_KEYS: Record<ServiceState, string> = { up: 'monitorpage.answers', slow: 'monitorpage.answers_slow', down: 'monitorpage.no_answer', none: 'monitor.status_unknown' };

export const toneOf = (r: ServiceRow): Tone | '' => LEVEL[stateOf(r)];

/** The state as a coloured dot; its words are what the pointer and a screen reader get. */
function stateDot(r: ServiceRow, t: T): string {
    const tone = toneOf(r), label = e(t(STATE_KEYS[stateOf(r)]));
    return `<span class="dot${tone ? ' dot--' + tone : ''}" role="img" title="${label}" aria-label="${label}"></span>`;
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

// ── The state of it all ────────────────────────────────────────────────────

/** How monitoring is set up for this account: the fourth figure is about whether it is recording at all. */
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

/** How good an availability is, by the same limits wherever it is coloured. */
const availTone = (pct: number): Level => (pct >= 99 ? 'ok' : pct >= 95 ? 'warn' : 'bad');

/** The colour of an availability as text: only what is worth a look has one. */
const availClass = (r: ServiceRow): string => (stateOf(r) === 'down' || r.uptime_pct < 95 ? 't-bad' : r.uptime_pct < 99 ? 't-warn' : 'dim');
const availHtml = (r: ServiceRow, fmt: Fmt): string => (r.uptime_pct < 0 ? '' : `<span class="pct ${availClass(r)}">${e(fmt.avail(r.uptime_pct))}</span>`);

/** Whether alerts go out, and by which channels. */
function alertsText(setup: MonitoringSetup, t: T): string {
    if (setup.mode !== 'background' || !setup.alerts_enabled) return t('monitorpage.alerts', { method: t('monitorpage.off') });
    return t('monitorpage.alerts', { method: [...new Set(setup.notify_methods ?? [])].map(m => NOTIFY_NAMES[m] ?? m).join(', ') || t('monitorpage.on') });
}

/** The four figures: who answers, how available they were, how fast they are, and how they are being watched. */
export function figures(tt: FleetTotals, setup: MonitoringSetup | null, response: number[], t: T, fmt: Fmt): FigSpec[] {
    const watched: FigSpec = !setup ? { label: t('monitorpage.checked_every'), value: '—' }
        : setup.mode === 'background'
            ? { label: t('monitorpage.checked_every'), ...amount(fmt.span(setup.interval_sec)), sub: [alertsText(setup, t), t('monitorpage.kept', { time: fmt.span(setup.retention_days * 86400) })] }
            : { label: t('widget.monitor.name'), value: t('monitorpage.live'), sub: [t('monitorpage.live_only'), ''] };
    return [
        {
            label: t('monitorpage.answering'), value: fmt.num(tt.up), unit: t('dockerpage.of_limit', { limit: fmt.num(tt.total) }), bar: tt.total ? (tt.up / tt.total) * 100 : 0, barLevel: 'ok',
            sub: [`${t('monitorpage.down')}: ${fmt.num(tt.down)}`, tt.slow ? `${t('monitorpage.slow')}: ${fmt.num(tt.slow)}` : tt.none ? `${t('monitor.status_unknown')}: ${fmt.num(tt.none)}` : ''],
        },
        {
            label: t('monitorpage.kpi_availability'), ...(tt.avail24 < 0 ? { value: '—' } : amount(fmt.avail(tt.avail24))),
            bar: tt.avail24 < 0 ? undefined : tt.avail24, barLevel: availTone(tt.avail24), sub: [`7 d: ${fmt.avail(tt.avail7)}`, `30 d: ${fmt.avail(tt.avail30)}`],
        },
        {
            label: t('monitorpage.mean_response'), ...amount(fmt.ms(tt.latencyNow)), spark: response,
            sub: tt.slowest ? [`${t('monitorpage.slowest')}: ${tt.slowest.name}`, fmt.ms(tt.slowest.latency_ms)] : undefined,
        },
        watched,
    ];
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

/** What needs a look, worded, in the order it was given. */
export function attentionRows(items: AttentionItem[], rows: Map<number, ServiceRow>, t: T, fmt: Fmt, faceOf: FaceOf, certWarnDays?: number): AttentionRow[] {
    return items.map(a => {
        if (a.kind === 'off') return { face: symbolHtml('gear'), title: t('monitorpage.att_off'), note: t('monitorpage.att_off_hint'), tone: 'warn', attrs: 'data-act="settings"' };
        const r = a.id !== undefined ? rows.get(a.id) : undefined;
        const name = a.name ?? '';
        const row = (title: string, note: string, tone: Tone | ''): AttentionRow => ({ face: faceHtml(faceOf(a.id)), title, note, tone, attrs: `data-id="${a.id}"` });
        if (a.kind === 'down') return row(t('monitorpage.att_down', { name }), r ? downLine(r, t, fmt) : '', 'bad');
        if (a.kind === 'cert') {
            const cert = r ? certOf(r, Date.now(), certWarnDays) : null;
            return row(`${t('monitorpage.cert')} · ${name}`, cert ? certText(cert, t, fmt) : '', cert?.state === 'expired' ? 'bad' : 'warn');
        }
        if (a.kind === 'slow') return row(t('monitorpage.att_slow', { name }), t('monitorpage.att_slow_sub', { now: fmt.ms(r?.latency_ms ?? null), avg: fmt.ms(r?.avg_ms_24h ?? null) }), 'warn');
        if (a.kind === 'unstable') return row(t('monitorpage.att_unstable', { name }), t('monitorpage.att_unstable_sub', { avail: fmt.avail(r?.uptime_pct ?? -1) }), 'warn');
        return row(t('monitorpage.att_none', { name }), t('monitorpage.att_none_sub'), '');
    });
}

// ── The overview ───────────────────────────────────────────────────────────

export const rangeSegHtml = (act: string, current: RangeLabel, ranges: readonly RangeLabel[]): string =>
    segHtml(act, ranges.map(r => ({ id: r, label: r })), current);

export interface OverviewData {
    totals: FleetTotals;
    setup: MonitoringSetup | null;
    attention: AttentionItem[];
    rows: Map<number, ServiceRow>;
    /** The day's mean response, for the small line. */
    response: number[];
    /** Whether the chart of the chosen range can be drawn, or is still on its way. */
    chart: boolean;
    chartLoading: boolean;
    range: RangeLabel;
    ranges: readonly RangeLabel[];
    /** The least available services of the last day. */
    lowest: ServiceRow[];
    /** The newest outages, and how many there are in 30 days; null while they have not arrived, which is not the same as none. */
    outages: { list: Outage[]; total: number } | null;
    /** They could not be read. */
    outagesFailed?: boolean;
    faceOf: FaceOf;
}

/** How it all stands, in a sentence: the worst of what needs a look, or that everything answers. */
function monitorHero(o: OverviewData, notes: AttentionRow[], t: T, fmt: Fmt): string {
    const figs = figures(o.totals, o.setup, o.response, t, fmt);
    const count = attentionCount(o.attention);
    const first = notes[0];
    // A service that has not been checked yet is not a warning, unless none has been.
    if (first && (count || !o.totals.up)) {
        const settings = o.attention[0].kind === 'off';
        return heroHtml({
            icon: 'activity', tone: first.tone || 'warn', title: first.title, note: first.note + (count > 1 ? ` · ${t('infra.filter_warn')}: ${fmt.num(count)}` : ''),
            button: { label: t(settings ? 'monitorpage.settings' : 'monitorpage.view_service'), attrs: first.attrs },
        }, figs);
    }
    const last = [...o.rows.values()].reduce((a, r) => (r.checked_at && r.checked_at > a ? r.checked_at : a), '');
    return heroHtml({ icon: 'activity', tone: 'ok', title: t('monitorpage.hero_ok'), note: `${t('monitorpage.f_last')}: ${last ? agoText(last, t, fmt) : '—'}` }, figs);
}

/** How long ago something was, as a phrase of its own. */
const agoText = (iso: string, t: T, fmt: Fmt): string => {
    const ago = fmt.ago(iso);
    return ago ? t('monitorpage.ago', { time: ago }) : t('monitorpage.just_now');
};

const lowRow = (r: ServiceRow, t: T, fmt: Fmt, faceOf: FaceOf): string =>
    `<button type="button" class="row row--meters" data-id="${r.item_id}">${faceHtml(faceOf(r.item_id))}<span class="row__t"><b>${e(r.name)}</b><span>${e(r.status === 'down' ? causeText(r.status_code, t, r.failure) : `${t('monitor.response')}: ${fmt.ms(r.latency_ms)}`)}</span></span>
        <span class="wide">${beatsHtml(r, t, fmt)}</span><span class="row__r row__pct">${availHtml(r, fmt)}</span></button>`;

const ongoingChip = (t: T): string => `<span class="chip chip--bad">${e(t('monitorpage.ongoing'))}</span>`;

const latestRow = (o: Outage, t: T, fmt: Fmt, faceOf: FaceOf): string =>
    `<button type="button" class="row" data-id="${o.item_id}">${faceHtml(faceOf(o.item_id))}<span class="row__t"><b>${e(o.name ?? '')}</b><span title="${e(fmt.date(o.start))}">${e(causeText(o.status_code, t, o.failure))} · ${e(agoText(o.start, t, fmt))}</span></span>${o.end === null ? ongoingChip(t) : ''}<span class="row__r"><b>${e(outageSpan(o.duration_sec, t, fmt))}</b></span></button>`;

export function overviewHtml(o: OverviewData, t: T, fmt: Fmt): string {
    const notes = attentionRows(o.attention, o.rows, t, fmt, o.faceOf, o.setup?.cert_warn_days);
    const chart = chartHtml('fleet', [{ name: t('monitorpage.mean'), color: LINE_1 }, { name: t('monitorpage.slowest'), color: LINE_2 }],
        rangeSegHtml('fleet', o.range, o.ranges), o.chart, t(o.chartLoading ? 'general.loading' : 'dockerpage.collecting'));
    const alertsOn = o.setup?.mode === 'background' && o.setup.alerts_enabled;
    const foot = o.setup ? footHtml(alertsOn ? `${t('monitorpage.threshold')}: ${fmt.num(o.setup.fail_threshold)}` : alertsText(o.setup, t), t('monitorpage.settings'), 'data-act="settings"') : '';
    const lowest = o.lowest.length ? o.lowest.map(r => lowRow(r, t, fmt, o.faceOf)).join('') : calmHtml(t('monitor.no_data_yet'));
    const latest = o.outagesFailed ? calmHtml(t('monitor.outages_error')) : !o.outages ? calmHtml(t('general.loading')) : o.outages.list.length ? o.outages.list.map(x => latestRow(x, t, fmt, o.faceOf)).join('') : calmHtml(t('monitor.no_incidents'), '', true);
    return `${monitorHero(o, notes, t, fmt)}
        <div class="cols">${boxHtml(t('monitorpage.chart_title'), chart)}${boxHtml(t('dockerpage.attention'), attentionRowsHtml(notes, t), foot)}</div>
        <div class="cols cols--even">${boxHtml(t('monitorpage.lowest'), lowest, footHtml('24 h', t('monitorpage.view_services'), 'data-totab="services"'))}${boxHtml(t('monitorpage.latest'), latest, footHtml(o.outages ? `30 d: ${fmt.num(o.outages.total)}` : '', t('monitorpage.view_outages'), 'data-totab="outages"'))}</div>`;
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
export function beatsHtml(row: ServiceRow, t: T, fmt: Fmt, big = false, n = BEATS): string {
    const real = row.heartbeat.slice(-n);
    const pad = '<i class="n"></i>'.repeat(Math.max(0, n - real.length));
    const bars = real.map(b => {
        const down = b.status === 'down';
        const label = `${t(down ? 'monitorpage.cause_none' : 'status.online')} · ${fmt.date(b.at)}`;
        return `<i class="${down ? 'd' : ''}" title="${e(label)}"></i>`;
    }).join('');
    return `<span class="beats${big ? ' beats--lg' : ''}">${pad}${bars}</span>`;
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
    const line = down ? downLine(r, t, fmt) : '';
    const body = st === 'none' ? `<span class="unit__off">${e(t('monitorpage.no_checks'))}</span>`
        : `${down ? `<span class="unit__off t-bad" title="${e(line)}">${e(line)}</span>` : `<span class="ln ln--2">${e(t('monitor.response'))}<b${st === 'slow' ? ' class="t-warn"' : ''}>${e(fmt.ms(r.latency_ms))}</b></span>`}${beatsHtml(r, t, fmt)}`;
    return `<button type="button" class="unit${down ? ' is-bad' : ''}${v.selected ? ' is-sel' : ''}" ${attrs(v)}><span class="unit__h">${faceHtml(v.face)}<span class="unit__t"><b class="cut" title="${e(r.name)}">${e(r.name) || '—'}</b><small class="cut" title="${e(r.url)}">${techHtml(r.url || '—')}${v.showBoard && r.board ? ` · ${e(r.board)}` : ''}</small></span>${muteMark(r, t, fmt)}${availHtml(r, fmt)}${stateDot(r, t)}</span>
        <span class="unit__b">${body}</span></button>`;
}

export function rowHtml(v: ServiceView, t: T, fmt: Fmt): string {
    const r = v.row, st = stateOf(r);
    return `<button type="button" class="tr${v.selected ? ' is-sel' : ''}" ${attrs(v)}><span class="nm">${stateDot(r, t)}${faceHtml(v.face, 'sm')}<span class="cut">${e(r.name) || '—'}</span>${muteMark(r, t, fmt)}</span>
        <span class="dim" title="${e(r.url)}">${techHtml(r.url || '—')}${v.showBoard && r.board ? ` · ${e(r.board)}` : ''}</span>${availHtml(r, fmt) || '<span class="dim">—</span>'}<span class="${st === 'slow' ? 't-warn' : ''}">${e(fmt.ms(r.latency_ms))}</span>${beatsHtml(r, t, fmt)}</button>`;
}

export function listHeadHtml(t: T): string {
    return `<div class="tr tr--h" aria-hidden="true"><span>${e(t('monitorpage.col_service'))}</span><span>${e(t('sessions.col_address'))}</span><span>24 h</span><span>${e(t('monitor.response'))}</span><span>${e(t('monitorpage.tab_checks'))}</span></div>`;
}

export function inventoryHtml(groups: RowGroup[], view: 'cards' | 'list', viewOf: (r: ServiceRow) => ServiceView, t: T, fmt: Fmt): string {
    return groups.map(g => {
        if (!g.rows.length) return '';
        const views = g.rows.map(viewOf);
        const body = view === 'cards'
            ? `<div class="cards">${views.map(v => cardHtml(v, t, fmt)).join('')}</div>`
            : `<div class="tbl tbl--mon">${listHeadHtml(t)}${views.map(v => rowHtml(v, t, fmt)).join('')}</div>`;
        return `<section class="group">${g.name ? `<div class="group__h"><span class="gpill">${e(g.name)}</span><span class="rule"></span></div>` : ''}${body}</section>`;
    }).join('');
}

export const noMatchHtml = (t: T, filtered: boolean): string =>
    bareHtml(filtered ? calmHtml(t('infra.no_match'), t('infra.no_match_note')) : calmHtml(t('monitor.overview_empty')));

/** The state chips of this page's toolbar: running, down, no data. */
export function stateChips(t: T): { id: StateFilter; label: string }[] {
    return [
        { id: 'all', label: t('infra.filter_all') }, { id: 'up', label: t('monitorpage.answering') },
        { id: 'down', label: t('monitorpage.down') }, { id: 'none', label: t('monitor.status_unknown') },
    ];
}

// ── The outages tab ────────────────────────────────────────────────────────

/** What is chosen in the grid: a service, a column (by the moment it begins), both, or nothing. */
export interface GridPick { id: number | null; at: number | null }

export interface OutagesData {
    /** Those of the range, and those of them the filter lets through. */
    all: Outage[];
    shown: Outage[];
    range: RangeLabel;
    ranges: readonly RangeLabel[];
    filter: OutageFilter;
    slots: Slot[];
    nowMs: number;
    pick: GridPick;
    faceOf: FaceOf;
}

/** A list this long has said what it had to: the rest are in the service's own panel. */
export const GRID_LINES = 100;

const incidentsText = (n: number, t: T, fmt: Fmt): string => `${t('monitor.incidents')}: ${fmt.num(n)}`;
const upper = (s: string): string => `<span class="og__cap">${e(s)}</span>`;

/** The name of a column: the day, or the hour from its beginning to its end. */
const slotName = (s: Slot, hours: boolean, fmt: Fmt, kind: 'long' | 'short' = 'long'): string =>
    (hours ? `${fmt.at(s.from, 'time')} – ${fmt.at(s.to, 'time')}` : fmt.at(s.from, kind));

/** The grid: a line for each service, a cell for each day or hour, redder the longer it was down. */
function gridHtml(o: OutagesData, lines: GridLine[], hours: boolean, t: T, fmt: Fmt): string {
    const names = o.slots.map(s => slotName(s, hours, fmt));
    const { id, at } = o.pick;
    // The arrows move among the cells, so the keyboard stops at one of them and not at every one.
    const stop = `${id ?? ''}|${at ?? o.slots[0]!.from}`;
    const head = o.slots.map((s, i) => {
        const label = hours ? fmt.at(s.from, 'hour') : fmt.at(s.from, o.slots.length > 7 ? 'num' : 'week');
        return `<button type="button" class="og__d" data-ocell="|${s.from}" tabindex="${stop === `|${s.from}` || (at === null && i === 0) ? 0 : -1}" aria-pressed="${id === null && at === s.from}" aria-label="${e(names[i]!)}" title="${e(names[i]!)}"><span>${e(label)}</span></button>`;
    }).join('');
    const body = lines.map(l => {
        const cells = l.cells.map((c: Down, i) => {
            const from = o.slots[i]!.from;
            const said = `${l.name} · ${names[i]} · ${c.n ? `${incidentsText(c.n, t, fmt)} · ${outageSpan(c.sec, t, fmt)}` : t('monitorpage.grid_none')}`;
            return `<button type="button" class="og__c" data-l="${downLevel(c, hours)}" data-ocell="${l.id}|${from}" tabindex="${stop === `${l.id}|${from}` && at !== null ? 0 : -1}" aria-pressed="${id === l.id && at === from}" aria-label="${e(said)}" title="${e(said)}"></button>`;
        }).join('');
        return `<div class="og__r"><button type="button" class="og__n" data-osvc="${l.id}" aria-pressed="${id === l.id && at === null}">${faceHtml(o.faceOf(l.id), 'sm')}<span class="cut" dir="auto" title="${e(l.name)}">${e(l.name) || '—'}</span></button><span class="og__cells">${cells}</span><b class="og__v" title="${e(outageSpan(l.sec, t, fmt))}">${e(fmt.short(l.sec))}</b></div>`;
    }).join('');
    return `<div class="og__grid${hours ? ' og__grid--h' : o.slots.length > 7 ? ' og__grid--m' : ''}" style="--n:${o.slots.length}"><div class="og__r og__r--h"><span></span><span class="og__cells">${head}</span><span class="og__v">${e(t('monitorpage.down_time'))}</span></div>${body}</div>`;
}

/** At what hours of the day the outages began: twenty-four bars. */
function hoursHtml(list: Outage[], t: T, fmt: Fmt): string {
    const n = startsByHour(list), top = Math.max(1, ...n);
    // Any day will do to write an hour the way the language does.
    const hour = (h: number) => fmt.at(new Date(2026, 0, 1, h).getTime(), 'time');
    return `<div class="og__p"><p class="og__h">${e(t('monitorpage.by_hour'))}</p><div class="og__bars">${n.map((c, h) => `<span title="${e(`${hour(h)} · ${incidentsText(c, t, fmt)}`)}"><i${c ? '' : ' class="z"'} style="height:${Math.round((c / top) * 100)}%"></i></span>`).join('')}</div><div class="og__x" aria-hidden="true">${[0, 6, 12, 18, 0].map(h => `<span>${e(hour(h))}</span>`).join('')}</div></div>`;
}

/** Why they went down, the commonest first. */
function causesHtml(list: Outage[], t: T, fmt: Fmt): string {
    const by = new Map<string, number>();
    for (const o of list) { const c = causeText(o.status_code, t, o.failure); by.set(c, (by.get(c) ?? 0) + 1); }
    const all = [...by].sort((a, b) => b[1] - a[1]);
    return `<div class="og__p"><p class="og__h">${e(t('monitorpage.col_cause'))}</p>${all.map(([c, n]) => `<div class="og__w"><span>${e(c)}</span><b>${e(fmt.num(n))}</b><span class="bar" data-l="bad"><i style="width:${((n / all[0]![1]) * 100).toFixed(1)}%"></i></span></div>`).join('')}</div>`;
}

const statsHtml = (stats: [string, string][]): string => `<div class="og__s">${stats.map(([k, v]) => `<div><span>${e(k)}</span><b>${e(v)}</b></div>`).join('')}</div>`;

/** One service's outages, under the day each began. */
function daysHtml(id: number, list: Outage[], t: T, fmt: Fmt): string {
    let day = '';
    const lines = list.toSorted((a, b) => Date.parse(b.start) - Date.parse(a.start)).slice(0, GRID_LINES).map(o => {
        const start = Date.parse(o.start), its = fmt.at(start, 'long'), cause = causeText(o.status_code, t, o.failure);
        const head = its === day ? '' : `<div class="og__day">${upper(its)}</div>`;
        day = its;
        return `${head}<div class="og__o"><b>${e(fmt.at(start, 'time'))}</b><span class="dim" title="${e(causeCode(o.status_code) || cause)}">${e(cause)}</span>${o.end === null ? ongoingChip(t) : ''}<b title="${e(outageSpan(o.duration_sec, t, fmt))}">${e(fmt.short(o.duration_sec))}</b></div>`;
    }).join('');
    return lines + (list.length > GRID_LINES ? `<div class="foot">${footHtml(fmt.num(list.length), t('monitorpage.view_all'), `data-id="${id}" data-open-tab="outages"`)}</div>` : '');
}

/** What is beside the grid: the period in a few facts or, once something is chosen, what happened there. */
function sideHtml(o: OutagesData, lines: GridLine[], hours: boolean, t: T, fmt: Fmt): string {
    const { id, at } = o.pick;
    const line = id === null ? undefined : lines.find(l => l.id === id);
    const slot = at === null ? undefined : o.slots.find(s => s.from === at);
    const whole: Slot = { from: o.slots[0]!.from, to: o.slots.at(-1)!.to };
    const inside = lines.flatMap(l => l.list);
    const longest = (list: Outage[]) => list.reduce((a, b) => (b.duration_sec > a.duration_sec ? b : a));
    if (line || slot) {
        const span = slot ?? whole;
        const list = (line ? line.list : inside).filter(x => outageIn(x, span, o.nowMs));
        const name = slot ? slotName(slot, hours, fmt) : '';
        const title = line ? `${faceHtml(o.faceOf(line.id), 'sm')}<b class="cut">${e(line.name) || '—'}</b>${name ? `<span class="dim cut">${upper(slotName(slot!, hours, fmt, 'short'))}</span>` : ''}` : `<b class="cut">${upper(name)}</b>`;
        const open = line ? `<button type="button" class="lnk" data-id="${line.id}" data-open-tab="outages">${e(t('monitorpage.view_service'))}</button>` : '';
        const back = e(t('monitorpage.back_to_summary'));
        const head = `<div class="og__t">${title}<span class="pspacer"></span>${open}<button type="button" class="ibtn ibtn--quiet" data-oclear aria-label="${back}" title="${back}">${icon('x', 14)}</button></div>`;
        if (!list.length) return head + calmHtml(t('monitorpage.grid_none'), '', true);
        const sum = downIn(list, span, o.nowMs);
        const by = line ? [] : lines.map(l => ({ l, d: downIn(l.list, span, o.nowMs) })).filter(x => x.d.n).sort((a, b) => b.d.sec - a.d.sec || b.d.n - a.d.n);
        const stats = statsHtml([
            [t('monitor.incidents'), fmt.num(sum.n)], [t('monitorpage.down_time'), fmt.short(sum.sec)],
            line ? [t('monitorpage.longest'), fmt.short(longest(list).duration_sec)] : [t('monitor.services'), fmt.num(by.length)],
        ]);
        const rows = line ? daysHtml(line.id, list, t, fmt) : by.map(({ l, d }) => {
            // In the order they happened; one that was already going on says the day it began.
            const starts = l.list.filter(x => outageIn(x, span, o.nowMs)).map(x => Date.parse(x.start)).sort((a, b) => a - b)
                .map(ms => (ms < span.from && !hours ? `${fmt.at(ms, 'short')} ${fmt.at(ms, 'time')}` : fmt.at(ms, 'time')));
            return `<button type="button" class="row" data-ocell="${l.id}|${span.from}">${faceHtml(o.faceOf(l.id), 'sm')}<span class="row__t"><b>${e(l.name) || '—'}</b><span>${e(starts.slice(0, 4).join(' · ') + (starts.length > 4 ? '…' : ''))}</span></span><span class="row__r"><b>${e(fmt.short(d.sec))}</b>${e(incidentsText(d.n, t, fmt))}</span></button>`;
        }).join('');
        // An hour is too short for its hours to say anything.
        return `${head}${stats}${slot && hours ? '' : hoursHtml(list.filter(x => Date.parse(x.start) >= span.from), t, fmt)}<div class="og__list">${rows}</div>`;
    }
    const fact = (attrs: string, mark: string, label: string, what: string, right: string) =>
        `<button type="button" class="row" ${attrs}>${mark}<span class="row__t"><span>${e(label)}</span><b>${what}</b></span><span class="row__r">${right}</span></button>`;
    const face = (n: number | undefined) => faceHtml(o.faceOf(n), 'sm');
    const top = lines[0]!, long = longest(inside);
    const worst = o.slots.map(s => ({ s, d: downIn(inside, s, o.nowMs) })).reduce((a, b) => (b.d.sec > a.d.sec || (b.d.sec === a.d.sec && b.d.n > a.d.n) ? b : a));
    const now = inside.filter(x => x.end === null).slice(0, 5).map(x => fact(`data-osvc="${x.item_id}"`, face(x.item_id), t('monitorpage.still_down'), e(x.name ?? '') || '—', `<span class="chip chip--bad">${e(fmt.short(x.duration_sec))}</span>`)).join('');
    return `<div class="og__t"><b>${e(t('dockerpage.tab_summary'))}</b><span class="dim">${e(o.range)}</span></div><div class="og__list">${now}
        ${fact(`data-osvc="${top.id}"`, face(top.id), t('monitorpage.most_down'), e(top.name) || '—', e(fmt.short(top.sec)))}
        ${fact(`data-ocell="|${worst.s.from}"`, symbolHtml('clock', 'sm'), t(hours ? 'monitorpage.worst_hour' : 'monitorpage.worst_day'), upper(slotName(worst.s, hours, fmt)), e(fmt.short(worst.d.sec)))}
        ${fact(`data-osvc="${long.item_id}"`, face(long.item_id), t('monitorpage.longest_outage'), e(long.name ?? '') || '—', `${e(fmt.short(long.duration_sec))}<br>${e(fmt.at(Date.parse(long.start), 'short'))}`)}
        ${hoursHtml(inside, t, fmt)}${causesHtml(inside, t, fmt)}</div>`;
}

/** The outages of a range as a grid of services by days (by hours, for a day), and beside it what was chosen in it. */
export function outagesTabHtml(o: OutagesData, t: T, fmt: Fmt): string {
    const count = (list: Outage[]) => fmt.num(list.length);
    const tools = `<div class="tools">${segHtml('ofilter', [
        { id: 'all', label: t('monitorpage.all_outages'), count: count(o.all) }, { id: 'ongoing', label: t('monitorpage.ongoing'), count: count(o.all.filter(x => x.end === null)) },
    ], o.filter)}<span class="pspacer"></span>${rangeSegHtml('orange', o.range, o.ranges)}</div>`;
    const lines = outageGrid(o.shown, o.slots, o.nowMs);
    if (!lines.length) return `${tools}${bareHtml(calmHtml(t('monitor.no_incidents'), '', true))}`;
    const hours = o.range === '24 h';
    const clean = o.slots.filter((_, i) => lines.every(l => !l.cells[i]!.n)).length;
    const said = { count: fmt.num(clean), total: fmt.num(o.slots.length) };
    const legend = `<span class="og__k" aria-hidden="true">${e(t('monitorpage.less'))}${[0, 1, 2, 3, 4].map(l => `<i class="og__c" data-l="${l}"></i>`).join('')}${e(t('monitorpage.more'))}</span>`;
    const head = `<div class="og__lead"><div><h2>${e(t(hours ? 'monitorpage.clean_hours' : 'monitorpage.clean_days', said))}</h2><p>${e(t(hours ? 'monitorpage.grid_note_hours' : 'monitorpage.grid_note_days'))}</p></div>${legend}</div>`;
    return `${tools}<section class="box box--bare og"><div class="og__m">${head}${gridHtml(o, lines, hours, t, fmt)}</div><aside class="og__side">${sideHtml(o, lines, hours, t, fmt)}</aside></section>`;
}

// ── The drawer: one service ────────────────────────────────────────────────

export interface DrawerHeadData {
    row: ServiceRow;
    face: string;
}

/** Its face, its name, and whether it answers and where in one line. */
export function drawerHeadHtml(d: DrawerHeadData, t: T, fmt: Fmt): string {
    const r = d.row, st = stateOf(r), since = st === 'down' ? downSince(r, fmt) : '';
    const state = since ? t('monitorpage.down_since', { time: since }) : t(STATE_KEYS[st]);
    return panelHeadHtml({ face: faceHtml(d.face, 'xl'), name: r.name, tone: toneOf(r), line: r.url ? `${state} · ${r.url}` : state }, t);
}

/** The three windows, the chart, the heartbeat and the facts. */
export interface SummaryData {
    row: ServiceRow;
    /** Whether the chosen range has readings to draw. */
    chart: boolean;
    range: RangeLabel;
    ranges: readonly RangeLabel[];
    setup: MonitoringSetup | null;
}

export function summaryTabHtml(d: SummaryData, t: T, fmt: Fmt): string {
    const r = d.row;
    const window = (label: string, v: number): FigSpec => ({ label, ...(v < 0 ? { value: '—' } : { ...amount(fmt.avail(v, 2)), bar: v, barLevel: availTone(v) }) });
    const chart = chartHtml('service', [{ name: t('monitor.response'), color: LINE_1 }], rangeSegHtml('range', d.range, d.ranges), d.chart, t('monitor.no_data_yet'), true);
    const cert = certOf(r, Date.now(), d.setup?.cert_warn_days);
    const result = r.checked_at ? `<span title="${e(causeCode(r.status_code))}">${e(answerText(r.status === 'up', r.status_code, t, r.failure))}</span>` : '—';
    const facts: [string, string][] = [
        [t('monitorpage.f_last'), r.checked_at ? e(fmt.date(r.checked_at)) : '—'], [t('monitorpage.col_result'), result],
        [t('monitor.current'), e(fmt.ms(r.latency_ms))], [t('monitor.avg_24h'), e(fmt.ms(r.avg_ms_24h))],
    ];
    if (cert) facts.push([t('monitorpage.cert'), e(certText(cert, t, fmt))]);
    if (d.setup) facts.push([t('monitorpage.f_interval'), e(t('monitorpage.every', { time: fmt.span(d.setup.interval_sec) }))]);
    if (d.setup?.alerts_enabled && d.setup.mode === 'background') facts.push([t('monitorpage.threshold'), e(fmt.num(d.setup.fail_threshold))]);
    if (r.board) facts.push([t('monitorpage.board'), e(r.board)]);
    return `${r.muted ? sayHtml('warn', muteText(r, t, fmt)) : ''}${threeHtml([window('24 h', r.uptime_pct), window('7 d', r.uptime_7d), window('30 d', r.uptime_30d)])}
        ${boxHtml(t('monitor.response'), chart)}
        ${boxHtml(t('monitor.recent_checks'), `<div class="beats-row">${beatsHtml(r, t, fmt, true)}</div>${kvHtml(facts.map(([k, v]) => [e(k), v]))}`)}`;
}

/** The side panel's list of one service's outages shows this many before it offers the rest. */
export const OUTAGE_LINES = 15;
/** And its checks, the same number. */
export const CHECK_LINES = 15;

/** What the box ends with when it shows only the first of its lines: how many there are, and the way to all of them. */
const moreFoot = (act: string, shown: number, total: number, t: T, fmt: Fmt): string =>
    (total > shown ? footHtml(fmt.num(total), t('monitorpage.view_all'), `data-act="${act}"`) : '');

/** One outage of the service in the panel: why, when, and for how long. */
function panelOutageHtml(o: Outage, t: T, fmt: Fmt): string {
    const cause = causeText(o.status_code, t, o.failure);
    const on = o.end === null;
    return `<div class="row">${dotHtml(on ? 'bad' : 'ok', on)}<span class="row__t row__t--wrap"><b title="${e(causeCode(o.status_code) || cause)}">${e(cause)}</b><span>${e(agoText(o.start, t, fmt))} · ${e(fmt.minute(o.start))}</span></span>${on ? ongoingChip(t) : ''}<span class="row__r"><b>${e(outageSpan(o.duration_sec, t, fmt))}</b></span></div>`;
}

export function outagesPanelHtml(list: Outage[], t: T, fmt: Fmt, all = false): string {
    list = sortOutages(list);
    if (!list.length) return bareHtml(calmHtml(t('monitor.no_incidents'), '', true));
    const shown = all ? list : list.slice(0, OUTAGE_LINES);
    const foot = all ? '' : moreFoot('all-panel-outages', shown.length, list.length, t, fmt);
    return bareHtml(shown.map(o => panelOutageHtml(o, t, fmt)).join('') + (foot && `<div class="foot">${foot}</div>`));
}

/** `total`: how many checks the range has, when `checks` are only the newest of them. */
export function checksTabHtml(checks: Check[], retentionSec: number, t: T, fmt: Fmt, all = false, total = checks.length): string {
    const every = checks.toReversed();
    const newest = all ? every : every.slice(0, CHECK_LINES);
    const head = `<div class="chk chk--h" aria-hidden="true"><span>${e(t('monitorpage.col_time'))}</span><span>${e(t('monitor.response'))}</span><span>${e(t('monitorpage.col_result'))}</span></div>`;
    const lines = newest.map(c => c.up
        ? `<div class="chk"><span class="dim">${e(fmt.clock(c.checked_at))}</span><span>${e(fmt.ms(c.latency_ms))}</span><span class="dim">${e(answerText(true, c.status_code, t, c.failure))}</span></div>`
        : `<div class="chk"><span class="dim">${e(fmt.clock(c.checked_at))}</span><span class="t-bad">—</span><span class="t-bad" title="${e(causeCode(c.status_code))}">${e(answerText(false, c.status_code, t, c.failure))}</span></div>`).join('');
    const foot = all ? '' : moreFoot('all-checks', newest.length, Math.max(total, every.length), t, fmt);
    return `${all ? '' : `<p class="nt">${e(t('monitorpage.checks_note', { time: fmt.span(retentionSec) }))}</p>`}
        ${bareHtml(newest.length ? head + lines + (foot && `<div class="foot">${foot}</div>`) : calmHtml(t('monitor.no_data_yet')))}`;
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
            <button type="button" class="btn" data-act="mute-go">${e(t('monitorpage.mute'))}</button></div>`
        : item('data-mute="custom"', t('monitorpage.mute_custom'));
    return `<div class="mmenu" role="menu">${MUTE_MINUTES.map(m => item(`data-mute="${m}"`, fmt.span(m * 60))).join('')}${custom}<div class="mmenu__sep"></div>${item('data-mute="0"', t('monitorpage.mute_forever'))}</div>`;
}

/** The button that holds back the alerts, with its words; opening the service and clearing its data are a square each. */
export function drawerFooterHtml(row: ServiceRow, t: T, fmt: Fmt, menu: MuteMenu = 'closed'): string {
    return (row.muted
        ? panelButtonHtml({ label: t('monitorpage.unmute'), icon: 'bell', attrs: 'data-act="unmute"' })
        : panelButtonHtml({ label: t('monitorpage.mute'), icon: 'bellOff', attrs: `data-act="mute-menu" aria-haspopup="menu" aria-expanded="${menu !== 'closed'}"` }) + muteMenuHtml(menu, t, fmt))
        + (row.url ? panelButtonHtml({ label: t('monitorpage.open_service'), icon: 'link', attrs: 'data-act="visit"', square: true }) : '')
        + panelButtonHtml({ label: t('monitor.clear_data'), icon: 'trash', attrs: 'data-act="clear"', square: true, bad: true });
}
