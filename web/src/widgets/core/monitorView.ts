import { escapeHtml as e } from '../../services/escape';
import { chooseServices } from '../../services/monitorServices';
import { SHELL_FALLBACK } from '../shell/shell';
import { stateHtml } from '../service/serviceView.template';

/**
 * How the Monitoring widget draws the services being watched. Pure: the widget hands in what the server said,
 * what its owner chose, the size of the tile and the words, and gets markup back.
 */

export interface WRow {
    item_id: number;
    name: string;
    status: 'up' | 'down' | 'none';
    /** Over the last 24 hours; below zero when nothing was measured. */
    uptime_pct: number;
    latency_ms: number | null;
    heartbeat: { status: 'up' | 'down'; at: string }[];
    /** The icon of the bookmark, as the bookmark stores it. */
    icon?: string;
    /** When the outage in course began. */
    down_since?: string | null;
}

/** What can be turned off, apart from the link to the page, which has had a setting of its own from the start. */
export const MONITOR_PARTS = ['summary', 'uptime', 'latency', 'services', 'beats', 'row_latency', 'row_uptime', 'down_first', 'incident'] as const;
export type MonitorPart = typeof MONITOR_PARTS[number];

export interface MonitorSettings {
    /** Item ids to show. Empty means every monitored service. */
    items: number[];
    /** The services in the order they were arranged in. One it does not name comes after. */
    itemOrder: number[];
    /** Whether the foot leads to the page. */
    showAll?: boolean;
    /** One switch for the two averages, before each had its own. */
    showNode?: boolean;
    show?: Partial<Record<MonitorPart, boolean>>;
}

/** Everything is shown until its owner says otherwise. */
export function monitorShows(s: Pick<MonitorSettings, 'show' | 'showNode'>, part: MonitorPart): boolean {
    const said = s.show?.[part];
    if (said !== undefined) return said !== false;
    return part === 'uptime' || part === 'latency' ? s.showNode !== false : true;
}

export interface MonitorFrame {
    w: number;
    h: number;
    /** How long ago it was read, in words, when the last try failed. */
    stale?: string;
    t(key: string, params?: Record<string, string>): string;
    num(n: number, decimals?: number): string;
    /** A moment, with its date. */
    time(iso: string): string;
    /** A moment as short as it can be said: only the time, when it was today. */
    since(iso: string): string;
    icon(icon: string): string;
}

/* ---------------------------------------------------------------- the totals */

export interface Totals {
    up: number;
    down: number;
    all: number;
    uptime: number | null;
    latency: number | null;
    /** The outage that began last. */
    latest: WRow | null;
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

export function totalsOf(rows: WRow[]): Totals {
    const down = rows.filter(r => r.status === 'down');
    const began = (r: WRow) => Date.parse(r.down_since ?? '') || 0;
    return {
        up: rows.filter(r => r.status === 'up').length,
        down: down.length,
        all: rows.length,
        uptime: mean(rows.filter(r => r.uptime_pct >= 0).map(r => r.uptime_pct)),
        latency: mean(rows.filter(r => r.status !== 'none' && r.latency_ms != null).map(r => r.latency_ms as number)),
        latest: down.reduce<WRow | null>((a, b) => (a && began(a) >= began(b) ? a : b), null),
    };
}

/** The services of the widget, in order: the arranged one, with what is down before the rest. */
export function servicesOf(rows: WRow[], s: MonitorSettings): WRow[] {
    const chosen = chooseServices(rows, s.items, s.itemOrder);
    if (!monitorShows(s, 'down_first')) return chosen;
    return [...chosen.filter(r => r.status === 'down'), ...chosen.filter(r => r.status !== 'down')];
}

/** One decimal, and never 100 % for a service that failed at all. */
const rounded = (pct: number) => (pct >= 100 ? 100 : Math.min(99.9, Math.round(pct * 10) / 10));
const percent = (pct: number, f: MonitorFrame) => f.num(rounded(pct), pct >= 100 ? 0 : 1);

/** Of the figure as it is written, so a 99.0 is never amber. */
const level = (pct: number) => (rounded(pct) >= 99 ? '' : rounded(pct) >= 95 ? ' warn' : ' bad');

/* ---------------------------------------------------------------- the pieces */

const figure = (label: string, value: string, unit = '', accent = false) =>
    `<div class="kpi"><i title="${e(label)}">${e(label)}</i><b${accent ? ' class="acc"' : ''}><span dir="ltr">${e(value)}${unit ? `<small>${unit}</small>` : ''}</span></b></div>`;

function figuresHtml(s: MonitorSettings, k: Totals, f: MonitorFrame): string {
    const online = figure(f.t('status.online'), `${f.num(k.up)}/${f.num(k.all)}`);
    const down = figure(f.t('monitorpage.down'), f.num(k.down), '', k.down > 0);
    const uptime = monitorShows(s, 'uptime') && k.uptime !== null ? figure(f.t(f.w >= 5 ? 'monitorpage.kpi_availability' : 'monitorpage.sort_uptime'), percent(k.uptime, f), '%') : '';
    const latency = monitorShows(s, 'latency') && k.latency !== null ? figure(f.t('widget.monitor.avg_latency'), f.num(Math.round(k.latency)), 'ms') : '';
    const summary = monitorShows(s, 'summary');
    // A small tile says what is wrong before the averages; a wide one has room for everything.
    const all = f.h <= 1
        ? [summary ? online : '', summary ? down : '', latency, uptime]
        : [summary ? online : '', uptime, latency, summary ? down : ''];
    const fits = all.filter(Boolean).slice(0, Math.max(1, f.w));
    return (fits.length ? fits : [online]).join('');
}

function pillsHtml(s: MonitorSettings, k: Totals, f: MonitorFrame): string {
    const pill = (tone: string, label: string, value: string) => `<span class="pl${tone}">${e(label)} <b dir="ltr">${e(value)}</b></span>`;
    const out: string[] = [];
    if (monitorShows(s, 'summary')) {
        out.push(pill(' ok', f.t('status.online'), f.num(k.up)));
        if (k.down) out.push(pill(' er', f.t('monitorpage.down'), f.num(k.down)));
    }
    // The averages go beside the counts once there is room for them.
    if (f.w >= 4) {
        if (monitorShows(s, 'uptime') && k.uptime !== null) out.push(pill('', f.t('monitorpage.sort_uptime'), `${percent(k.uptime, f)} %`));
        if (monitorShows(s, 'latency') && k.latency !== null) out.push(pill('', f.t('widget.monitor.avg_latency'), `${f.num(Math.round(k.latency))} ms`));
    }
    return out.length ? `<div class="pills">${out.join('')}</div>` : '';
}

/** How many of the last readings a row draws: none in a tile too narrow to leave the name its room. */
export const beatCount = (w: number): number => (w <= 2 ? 0 : w <= 3 ? 12 : w <= 5 ? 20 : 30);

/** The last readings, padded at the start so every row ends at "now". */
export function beatsHtml(row: WRow, count: number, f: Pick<MonitorFrame, 't' | 'time'>): string {
    const beats = (row.heartbeat || []).slice(-count);
    const label = (s: string) => f.t(s === 'down' ? 'status.unreachable' : 'status.online');
    return `<span class="hb" style="--n:${count}">${'<i class="no"></i>'.repeat(count - beats.length)}`
        + `${beats.map(b => `<i${b.status === 'down' ? ' class="f"' : ''} title="${e(`${label(b.status)} · ${f.time(b.at)}`)}"></i>`).join('')}</span>`;
}

function rowHtml(r: WRow, s: MonitorSettings, f: MonitorFrame): string {
    const count = monitorShows(s, 'beats') ? beatCount(f.w) : 0;
    const face = r.icon ? `<img src="${e(f.icon(r.icon))}" alt="" loading="lazy">` : SHELL_FALLBACK;
    const tone = r.status === 'down' ? 'r' : r.status === 'up' ? 'g' : 'o';
    // The uptime of each one from four columns; under that its name needs the room.
    const uptime = monitorShows(s, 'row_uptime') && f.w >= 4
        ? `<span class="v${r.uptime_pct >= 0 ? level(r.uptime_pct) : ''}" dir="ltr">${r.uptime_pct >= 0 ? `${e(percent(r.uptime_pct, f))} %` : '—'}</span>` : '';
    const latency = monitorShows(s, 'row_latency') && f.w >= 2
        ? `<span class="v" dir="ltr">${r.status === 'up' && r.latency_ms != null ? `${e(f.num(r.latency_ms))} ms` : '—'}</span>` : '';
    const said = f.t(r.status === 'down' ? 'status.unreachable' : r.status === 'up' ? 'status.online' : 'monitorpage.no_checks');
    return `<button type="button" class="row ${tone}" data-sel="${r.item_id}"><span class="ic" title="${e(said)}">${face}</span>`
        + `<span class="n" title="${e(r.name)}">${e(r.name) || '—'}</span>${count ? beatsHtml(r, count, f) : ''}${uptime}${latency}</button>`;
}

function footHtml(s: MonitorSettings, k: Totals, f: MonitorFrame): string {
    const link = s.showAll !== false;
    const outage = monitorShows(s, 'incident') ? k.latest : null;
    // With the link off there is a foot only while it has something to warn about.
    if (!link && !outage && !f.stale) return '';
    const said: string[] = [];
    if (f.stale) said.push(f.stale);
    if (outage) {
        said.push(outage.down_since
            ? f.t('widget.monitor.down_since', { name: outage.name || '—', time: f.since(outage.down_since) })
            : f.t('monitorpage.att_down', { name: outage.name || '—' }));
    } else if (!f.stale) {
        said.push(`${f.t('status.online')}: ${f.num(k.up)}/${f.num(k.all)}`);
    }
    const text = said.join(' · ');
    return `<div class="foot"><span class="dot${k.down || f.stale ? ' warn' : ''}"></span><span class="st" title="${e(text)}">${e(text)}</span><span class="sp"></span>`
        + `${link ? `<button type="button" class="open" data-act="all">${e(f.t('widget.service.open'))}</button>` : ''}</div>`;
}

/* ------------------------------------------------------------------ the tile */

export function monitorHtml(rows: WRow[], s: MonitorSettings, f: MonitorFrame): string {
    const say = (text: string) => stateHtml({ title: '', text, error: false });
    if (!rows.length) return say(f.t('monitor.overview_empty'));
    // Chosen services that no longer exist (deleted, or monitoring turned off) leave the widget empty: say so.
    const shown = servicesOf(rows, s);
    if (!shown.length) return say(f.t('monitor.no_services_selected'));

    const k = totalsOf(shown);
    if (f.h <= 1) return `<div class="w"><div class="mini">${figuresHtml(s, k, f)}</div></div>`;

    const list = monitorShows(s, 'services');
    const figures = (f.w >= 4 && f.h >= 3) || !list;
    const head = figures ? `<div class="kpis${list ? ' under' : ' mid'}">${figuresHtml(s, k, f)}</div>` : pillsHtml(s, k, f);
    return `<div class="w">${head}${list ? `<div class="rows">${shown.map(r => rowHtml(r, s, f)).join('')}</div>` : ''}${footHtml(s, k, f)}</div>`;
}

export const MONITOR_CSS = `
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: start; }
.kpis.under { border-bottom: 1px solid var(--border); }
.kpis.mid { flex: 1; align-items: center; }
.pills { display: flex; flex: none; gap: 6px; padding: 5px 14px 4px; overflow: hidden; }
.pl { flex: none; font: 600 10px/1 var(--font-mono); border-radius: 99px; padding: 4px 8px; border: 1px solid var(--border); color: var(--text-dim); white-space: nowrap; }
.pl b { font-weight: 700; }
.pl.ok { color: var(--ok); border-color: rgba(var(--ok-rgb), .4); }
.pl.er { color: var(--danger); border-color: rgba(var(--danger-rgb), .4); }
.rows { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--border) transparent; padding-block: 2px; }
.row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 4px 14px; font-size: 12px; min-width: 0; transition: background .15s; }
.row:hover { background: rgba(var(--accent-rgb), .07); }
.row:focus-visible, .open:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.row .n { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row.o .n { color: var(--text-dim); }
.row .v { flex: none; min-width: 48px; text-align: end; font: 600 11px/1 var(--font-mono); color: var(--text-dim); font-variant-numeric: tabular-nums; }
.row .v.warn { color: var(--warn); } .row .v.bad { color: var(--danger); }
.ic { flex: none; width: 18px; height: 18px; display: grid; place-items: center; border-radius: 5px; overflow: hidden; border: 1px solid var(--border); background: var(--track); }
.ic img { width: 100%; height: 100%; object-fit: contain; }
.ic svg { width: 12px; height: 12px; fill: var(--text-dim); opacity: .7; }
.g .ic { border-color: rgba(var(--ok-rgb), .4); background: rgba(var(--ok-rgb), .16); }
.r .ic { border-color: rgba(var(--danger-rgb), .6); background: rgba(var(--danger-rgb), .16); }
/* Time runs left to right in every language: the last reading is at the right. */
.hb { display: flex; direction: ltr; gap: 2px; flex: none; width: calc(var(--n) * 7px); }
.hb i { flex: 1; height: 12px; border-radius: 1px; background: var(--ok); opacity: .85; }
.hb i.f { background: var(--danger); }
.hb i.no { background: var(--track); }
.foot .open { flex: none; color: var(--accent); }
.foot .open:hover { text-decoration: underline; }
`;
