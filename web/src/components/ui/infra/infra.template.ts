import { escapeHtml } from '../../../services/escape';
import type { StatusFilter, SortKey } from '../../../services/infraUnits';
import { cornersHtml, tilesHtml, type Focus } from '../brand/brandMark';

/**
 * The pieces the infrastructure pages are drawn from, as pure functions: the
 * state of the page with its figures, the tabs, the house box and its rows, the
 * chart, the side panel's parts and the inventory toolbar.
 * Text the page itself says arrives through `t`, and what comes from a host is
 * escaped here and nowhere else.
 */

export type T = (key: string, params?: Record<string, string>) => string;

const e = escapeHtml;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ── Icons ──────────────────────────────────────────────────────────────────

const ICONS = {
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    mem: '<rect x="2.5" y="7" width="19" height="9" rx="1.5"/><path d="M6 16v2M10 16v2M14 16v2M18 16v2M6 10.5v2M10 10.5v2M14 10.5v2M18 10.5v2"/>',
    layers: '<path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    server: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.5-4M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4M20 20v-4h-4"/>',
    play: '<path d="M7 4.5v15l12-7.5-12-7.5z"/>',
    rotate: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    chevR: '<path d="M9 6l6 6-6 6"/>',
    chevL: '<path d="M15 6l-6 6 6 6"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    alert: '<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v5M12 18h.01"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    disk: '<rect x="3" y="13" width="18" height="6" rx="1.5"/><path d="M3 13l2-8h14l2 8M7 16h.01M11 16h2"/>',
    bookmark: '<path d="M6 4h12v17l-6-4-6 4V4z"/>',
    pen: '<path d="M4 20l1-4L16 5l3 3L8 19l-4 1z"/>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    bellOff: '<path d="M8.7 3A6 6 0 0 1 18 8c0 2.7.4 4.6.9 6"/><path d="M17 17H3s3-2 3-9c0-.9.2-1.7.5-2.5"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="M2 2l20 20"/>',
    chevD: '<path d="M6 9l6 6 6-6"/>',
    group: '<path d="M4 5h16M8 10h12M8 15h12M4 20h16"/>',
    filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    checkRound: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/>',
    docker: '<path d="M3 12h3V9H3zM7 12h3V9H7zM11 12h3V9h-3zM7 8h3V5H7zM11 8h3V5h-3zM15 12h3V9h-3z"/><path d="M2 13.5c.4 3.6 3.5 6 8 6 5.5 0 9.2-3 10.3-7.3.9.1 1.8-.1 2.4-.7-.7-.9-1.8-1.1-2.7-.8-.3-1-1.1-1.7-2-1.9-.3 1.2-.1 2.1.5 2.7"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 16, cls = ''): string {
    return `<svg class="ic${cls ? ' ' + cls : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
}

// ── Meters ─────────────────────────────────────────────────────────────────

export type Level = 'ok' | 'warn' | 'bad';

/** Green below 80, amber from 80, red from 90: the three steps every meter of these pages and of their tiles uses. */
export function meterLevel(percent: number): Level {
    return percent >= 90 ? 'bad' : percent >= 80 ? 'warn' : 'ok';
}

/** A horizontal meter, filled to a percentage. `level` is given when full is good, as availability is. */
export function barHtml(percent: number, level?: Level): string {
    const p = clamp(Number.isFinite(percent) ? percent : 0, 0, 100);
    return `<span class="bar" data-l="${level ?? meterLevel(p)}"><i style="inline-size:${p.toFixed(1)}%"></i></span>`;
}

/** A line of the last readings, as small as a word. Empty with fewer than two. */
export function sparkHtml(values: number[], opts: { max?: number } = {}): string {
    if (values.length < 2) return '<svg class="spark" aria-hidden="true"></svg>';
    const w = 100;
    const h = 30;
    const top = opts.max ?? Math.max(1e-9, ...values) * 1.15;
    const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 2 - (clamp(v, 0, top) / top) * (h - 4)]);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${line}L${w} ${h}L0 ${h}Z" fill="currentColor" opacity=".13"/><path d="${line}" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}

// ── The state of the page and its figures ──────────────────────────────────

export type Tone = 'ok' | 'warn' | 'bad';

export interface FigSpec {
    label: string;
    /** The figure, already formatted, and what follows it in small. */
    value: string;
    unit?: string;
    /** A meter under it. Without one its place is kept, so the figures beside it stay level. */
    bar?: number;
    barLevel?: Level;
    spark?: number[];
    /** The line under the figure: what it is made of, and what is left. */
    sub?: [string, string?];
}

export function figHtml(f: FigSpec): string {
    return `<div class="fig"><span class="fig__l" title="${e(f.label)}">${e(f.label)}</span>
        <div class="fig__v"><b>${e(f.value)}${f.unit ? `<small>${e(f.unit)}</small>` : ''}</b>${f.spark && f.spark.length > 1 ? sparkHtml(f.spark) : ''}</div>
        ${f.bar === undefined ? '<span class="bar bar--none"></span>' : barHtml(f.bar, f.barLevel)}
        ${f.sub ? `<div class="fig__s"><span title="${e(f.sub[0])}">${e(f.sub[0])}</span>${f.sub[1] ? `<span>${e(f.sub[1])}</span>` : ''}</div>` : ''}</div>`;
}

/** An amount as a figure: its number, and its unit in small ("2.1" and "GB"). What comes with no space between is left whole. */
export function amount(text: string): { value: string; unit?: string } {
    const m = /^(\S+)\s(\S+)$/u.exec(text);
    return m ? { value: m[1], unit: m[2] } : { value: text };
}

/** So much of so much: the unit is said once when both share it. `of` writes the second half. */
export function amountOf(used: string, total: string, of: (total: string) => string): { value: string; unit: string } {
    const a = amount(used), b = amount(total);
    return { value: a.unit && a.unit === b.unit ? a.value : used, unit: of(total) };
}

/** The three figures at the top of a side panel, as one piece. */
export const threeHtml = (figs: FigSpec[]): string => `<div class="figs figs--3">${figs.map(figHtml).join('')}</div>`;

const AROUND: Focus = { x: 76, y: 62, reach: 250, hole: 46 };
const TILES = tilesHtml({ ...AROUND, after: -10 }, AROUND);

export interface HeroSpec {
    icon: IconName;
    tone: Tone;
    title: string;
    note: string;
    /** The one thing to do about it: its words, and the attributes the page listens to, already escaped. */
    button?: { label: string; attrs: string };
}

/** How the page stands, in a sentence, with its four figures inside. */
export function heroHtml(h: HeroSpec, figs: FigSpec[]): string {
    return `<section class="hero" data-tone="${h.tone}"><div class="hero__t">${TILES}<div class="hero__fig">${cornersHtml('hero__frame')}${icon(h.icon, 32)}</div>
        <div class="hero__w"><h2>${e(h.title)}</h2><p><span>${e(h.note)}</span></p></div>${h.button ? `<button type="button" class="btn" ${h.button.attrs}>${e(h.button.label)}</button>` : ''}</div>
        <div class="figs">${figs.map(figHtml).join('')}</div></section>`;
}

/** One sentence about what a side panel shows, with the dot of its tone. */
export const sayHtml = (tone: Tone, text: string): string =>
    `<div class="say" data-tone="${tone}"${tone === 'bad' ? ' role="alert"' : ''}><p><span>${e(text)}</span></p></div>`;

// ── Tabs, boxes ────────────────────────────────────────────────────────────

export interface TabSpec { id: string; label: string; count?: number; bad?: boolean }

export function tabsHtml(tabs: TabSpec[], active: string, formatCount: (n: number) => string, cls = 'tab'): string {
    return tabs.map(tb => `<button type="button" class="${cls}" role="tab" data-tab="${e(tb.id)}" aria-selected="${tb.id === active}">${e(tb.label)}${
        tb.count !== undefined ? `<span class="n${tb.bad ? ' n--bad' : ''}">${e(formatCount(tb.count))}</span>` : ''}</button>`).join('');
}

/** The house box: its name is a pill sitting on the border, and its rows go from edge to edge. `foot` is markup. */
export function boxHtml(title: string, body: string, foot = '', cls = ''): string {
    return `<section class="box${cls ? ' ' + cls : ''}"><h3 class="pill">${e(title)}</h3><div class="box__b">${body}${foot ? `<div class="foot">${foot}</div>` : ''}</div></section>`;
}

/** Rows side by side while they fit: machines or, `wide`, longer rows in two columns. */
export const cellsHtml = (rows: string[], wide = false): string => `<div class="cells${wide ? ' cells--wide' : ''}">${rows.join('')}</div>`;

/** The same box where the tab already says what is in it. */
export const bareHtml = (body: string): string => `<section class="box box--bare"><div class="box__b">${body}</div></section>`;

/** The foot of a box: something it says, and where the rest is. */
export const footHtml = (text: string, link: string, attrs: string): string =>
    `<span>${e(text)}</span><button type="button" class="lnk" ${attrs}>${e(link)}</button>`;

/** A box with nothing to show, or with nothing to worry about when `good`. */
export const calmHtml = (title: string, note = '', good = false): string =>
    `<div class="calm">${good ? icon('checkRound', 30) : ''}<b>${e(title)}</b>${note ? `<span>${e(note)}</span>` : ''}</div>`;

export const dotHtml = (tone: Tone | '', pulse = false): string => `<span class="dot${tone ? ' dot--' + tone : ''}${pulse ? ' dot--pulse' : ''}"></span>`;

/** The dot of a meter: healthy until its level says otherwise. */
export const levelDot = (percent: number): string => dotHtml(meterLevel(percent));

export interface AttentionRow { face: string; title: string; note: string; tone: Tone | ''; attrs: string }

/** What needs a look, one row each, the worst first; `face` is markup. */
export function attentionRowsHtml(rows: AttentionRow[], t: T): string {
    if (!rows.length) return calmHtml(t('infra.calm'), t('infra.all_ok'), true);
    return rows.map(r => `<button type="button" class="row" ${r.attrs}>${r.face}<span class="row__t row__t--wrap"><b>${e(r.title)}</b><span>${e(r.note)}</span></span>${dotHtml(r.tone)}${icon('chevR', 14, 'ic--flip')}</button>`).join('');
}

/** Meters side by side in a row: their name, their figure and the bar. */
export function metersHtml(list: { label: string; percent: number; text: string }[]): string {
    return `<span class="mm${list.length === 2 ? ' mm--2' : ''}">${list.map(m => `<span><span>${e(m.label)}</span><b>${e(m.text)}</b>${barHtml(m.percent)}</span>`).join('')}</span>`;
}

/** Name and value, one line each. Both are markup: whoever calls has escaped what is not theirs. */
export const kvHtml = (rows: [string, string][]): string => rows.map(([k, v]) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`).join('');

/** A technical word — an address, an image, an id — in its own face, and always left to right. */
export const techHtml = (v: string): string => `<span class="tech" dir="ltr">${e(v)}</span>`;

export const errorHtml = (message: string): string =>
    `<div class="err" role="alert">${icon('alert', 18)}<span>${e(message)}</span></div>`;

// ── Chart ──────────────────────────────────────────────────────────────────

/** `labels`, when given, are what the cursor reads out instead of the plotted value: a line drawn on another scale still says its own truth. */
export interface ChartSeries { name: string; color: string; data: number[]; labels?: string[] }

export interface ChartSpec {
    series: ChartSeries[];
    max: number;
    /** What is written under the drawing, evenly from the first point to the last. */
    x: string[];
    /** Formats a value for the axis and the cursor. */
    fmt: (v: number) => string;
}

/** The two colours of a pair of lines: the operator's own, and the second of the product. Neither is a state. */
export const LINE_1 = 'var(--accent)';
export const LINE_2 = 'var(--series-2)';

const PAD_B = 24;
const PAD_T = 8;
const PAD_R = 4;

/** The room the axis needs for its longest figure. */
export function chartLeft(spec: ChartSpec): number {
    const longest = Math.max(...[0, 0.25, 0.5, 0.75, 1].map(f => spec.fmt(f * spec.max).length));
    return Math.max(34, Math.round(longest * 6.2) + 14);
}

/** Where in the chart the cursor is: the index of the point nearest to `px`, and its x. */
export function chartIndexAt(spec: ChartSpec, width: number, px: number): { index: number; x: number } {
    const n = spec.series[0]?.data.length ?? 0;
    const left = chartLeft(spec);
    if (n < 2) return { index: 0, x: left };
    const iw = width - left - PAD_R;
    const index = clamp(Math.round(((px - left) / iw) * (n - 1)), 0, n - 1);
    return { index, x: left + (index / (n - 1)) * iw };
}

/** The drawing, for a box of the size given: numbers are SVG coordinates and never go through a locale. */
export function chartSvg(id: string, spec: ChartSpec, w: number, h: number): string {
    const n = spec.series[0]?.data.length ?? 0;
    if (n < 2) return '';
    const left = chartLeft(spec);
    const iw = w - left - PAD_R;
    const ih = h - PAD_B - PAD_T;
    const Y = (v: number) => PAD_T + ih - (clamp(v, 0, spec.max) / spec.max) * ih;
    const grid = [0, 0.25, 0.5, 0.75, 1].map(f => {
        const y = (PAD_T + ih - f * ih).toFixed(1);
        return `<line x1="${left}" x2="${w - PAD_R}" y1="${y}" y2="${y}" stroke="var(--card-border)"${f ? ' stroke-dasharray="2 5"' : ''}/><text x="${left - 10}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end">${e(spec.fmt(f * spec.max))}</text>`;
    }).join('');
    const last = spec.x.length - 1;
    const under = spec.x.map((txt, i) =>
        `<text x="${(left + (last ? i / last : 0) * iw).toFixed(1)}" y="${h - 4}" text-anchor="${i === 0 ? 'start' : i === last ? 'end' : 'middle'}">${e(txt)}</text>`).join('');
    const lines = spec.series.map((s, k) => {
        const m = s.data.length;
        const pts = s.data.map((v, i) => `${(left + (i / Math.max(1, m - 1)) * iw).toFixed(1)} ${Y(v).toFixed(1)}`).join('L');
        return `<linearGradient id="${e(id)}-g${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.color}" stop-opacity=".22"/><stop offset="1" stop-color="${s.color}" stop-opacity="0"/></linearGradient>
            <path d="M${pts}L${w - PAD_R} ${Y(0)}L${left} ${Y(0)}Z" fill="url(#${e(id)}-g${k})"/><path d="M${pts}" fill="none" stroke="${s.color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`;
    }).join('');
    return `${grid}${under}${lines}<line class="cur" y1="${PAD_T}" y2="${PAD_T + ih}" stroke="var(--text-dim)" stroke-dasharray="3 3" opacity="0"/>`;
}

/**
 * The place of a chart, with its legend and whatever goes at its end: the range, or a chip. The drawing itself is put
 * in by the page once the box has a size (ChartStage). Without a spec it says why there is nothing to see.
 */
export function chartHtml(id: string, legend: { name: string; color: string }[], right: string, ready: boolean, empty: string, small = false): string {
    return `<div class="chart${small ? ' chart--small' : ''}"><div class="chart__h"><div class="legend">${legend.map(l => `<span><i style="background:${l.color}"></i>${e(l.name)}</span>`).join('')}</div>${right}</div>
        ${ready ? `<div class="plot" data-chart="${e(id)}"><svg role="img" aria-label="${e(legend.map(l => l.name).join(', '))}"></svg><div class="tip"></div></div>` : `<div class="chart__empty">${e(empty)}</div>`}</div>`;
}

/** Buttons of which one is chosen; `attr` is the data attribute the page listens to. */
export const segHtml = (attr: string, options: { id: string; label: string; count?: string }[], chosen: string, label = ''): string =>
    `<div class="seg" role="group"${label ? ` aria-label="${e(label)}"` : ''}>${options.map(o => `<button type="button" data-${attr}="${e(o.id)}" aria-pressed="${o.id === chosen}">${e(o.label)}${o.count === undefined ? '' : ` <span class="n">${e(o.count)}</span>`}</button>`).join('')}</div>`;

// ── The inventory toolbar ──────────────────────────────────────────────────

export interface ToolbarSpec {
    query: string;
    status: string;
    counts: Record<string, number>;
    /** The state chips, when the page's own are not the running / stopped / warnings of a machine. Their labels arrive translated. */
    chips?: { id: string; label: string }[];
    /** Kept for the callers that hold it; the selector is given its value by the page. */
    sort?: string;
    grouped: boolean;
    view: 'cards' | 'list';
    searchLabel: string;
    /** What the group button does, and the short of it that is written on it. */
    groupLabel: string;
    groupShort: string;
    /** The key that puts the cursor in the search box, as the person reads it. */
    shortcut: string;
}

const FILTER_KEYS: [StatusFilter, string][] = [
    ['all', 'infra.filter_all'], ['up', 'infra.filter_up'], ['off', 'infra.filter_off'], ['warn', 'infra.filter_warn'],
];
const SORT_KEYS: [SortKey, string][] = [
    ['name', 'infra.sort_name'], ['state', 'infra.sort_state'], ['cpu', 'infra.sort_cpu'], ['mem', 'infra.sort_mem'],
];

/** The two buttons that switch an inventory between cards and a list. */
export function viewSegHtml(view: 'cards' | 'list', t: T): string {
    return `<span class="seg seg--ico" role="group" aria-label="${e(t('infra.view'))}">
            <button type="button" data-view="cards" aria-pressed="${view === 'cards'}" title="${e(t('infra.view_cards'))}" aria-label="${e(t('infra.view_cards'))}">${icon('grid', 14)}</button>
            <button type="button" data-view="list" aria-pressed="${view === 'list'}" title="${e(t('infra.view_list'))}" aria-label="${e(t('infra.view_list'))}">${icon('list', 14)}</button>
        </span>`;
}

/** The options of the sort selector, in the shape the product's own select takes. */
export function sortOptions(t: T): { value: string; label: string }[] {
    return SORT_KEYS.map(([value, key]) => ({ value, label: t(key) }));
}

export function toolbarHtml(o: ToolbarSpec, t: T, fmt: (n: number) => string): string {
    const list = o.chips ?? FILTER_KEYS.map(([id, key]) => ({ id: id as string, label: t(key) }));
    return `<div class="tools">
        <label class="search">${icon('search', 14)}<input id="inv-q" type="search" value="${e(o.query)}" placeholder="${e(o.searchLabel)}" aria-label="${e(o.searchLabel)}" autocomplete="off"><kbd>${e(o.shortcut)}</kbd></label>
        ${segHtml('filter', list.map(c => ({ ...c, count: fmt(o.counts[c.id] ?? 0) })), o.status)}
        <span class="pspacer"></span>
        <button type="button" class="ibtn" id="inv-group" aria-pressed="${o.grouped}" title="${e(o.groupLabel)}" aria-label="${e(o.groupLabel)}">${icon('group', 14)}<span class="w">${e(o.groupShort)}</span></button>
        <app-select id="inv-sort" aria-label="${e(t('infra.sort'))}"></app-select>
        ${viewSegHtml(o.view, t)}
    </div>`;
}

export const FACE_NONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>';

/** A machine's or container's face: the icon somebody chose, or the one the bookmark wears, or the board's own. */
export function faceHtml(url: string, size: '' | 'sm' | 'xl' = ''): string {
    const cls = `face${size ? ` face--${size}` : ''}`;
    return url
        ? `<span class="${cls}"><img src="${e(url)}" alt="" loading="lazy"></span>`
        : `<span class="${cls} face--none">${FACE_NONE}</span>`;
}

/** The place of a face for what has none of its own: a node, a store, a host. */
export const symbolHtml = (name: IconName, size: '' | 'sm' | 'xl' = ''): string =>
    `<span class="face face--none${size ? ` face--${size}` : ''}">${icon(name, 14)}</span>`;

/** The mark of a machine or container that a bookmark serves; which one is what the pointer brings up. Without one, nothing. */
export function bookmarkMarkHtml(label: string, t: T): string {
    if (!label) return '';
    const said = `${t('proxmox.bookmark')}: ${label}`;
    return `<span class="bm" role="img" title="${e(said)}" aria-label="${e(said)}">${icon('bookmark', 13)}</span>`;
}

// ── The page and its side panel ────────────────────────────────────────────

/** The page before anything is painted in it: one bar with its name, its tabs and its actions, the body, and the panel that starts under that bar. */
export function shellHtml(o: { icon: IconName; name: string; details: string; notices?: boolean }): string {
    // Where a page says that what it shows was not read just now, over its body and over the panel's.
    const notice = (id: string) => (o.notices ? `<div class="stale" id="${id}"></div>` : '');
    return `<div class="pg" id="pg">
            <header class="phead"><h1 class="ptitle">${icon(o.icon, 18)}<span>${e(o.name)}</span></h1>
                <nav class="tabs" id="tabs" role="tablist" aria-label="${e(o.name)}"></nav>
                <div class="acts" id="phead"></div></header>
            ${notice('stale')}<div class="pstage"><div class="pbody" id="body"></div></div>
        </div>
        <div class="scrim" id="scrim"></div>
        <aside class="drawer" id="drawer" aria-label="${e(o.details)}">
            <div class="dr__h"><div id="dr-head"></div><div class="dr__tabs" id="dr-tabs" role="tablist"></div></div>
            ${notice('dr-stale')}<div class="dr__b" id="dr-body"></div>
            <div class="dr__f" id="dr-foot"></div>
        </aside>`;
}

/** How many hosts get a button each beside "All" before the bar switches to a selector. */
const MAX_HOST_BUTTONS = 2;

export interface ActionsSpec {
    /** The hosts to choose from and the chosen one; fewer than two and there is nothing to choose. */
    hosts?: { list: { id: string; name: string }[]; chosen: string; label: string };
    /** Services without a bookmark; undefined where the button is not offered. */
    pending?: number;
    refresh: string;
}

/** The end of the bar. The host select is there besides the buttons too: a phone has no room for those. */
export function actionsHtml(o: ActionsSpec, t: T): string {
    const list = o.hosts?.list ?? [];
    const few = list.length > 1 && list.length <= MAX_HOST_BUTTONS;
    const hosts = list.length < 2 ? '' : `${few ? segHtml('hostf', [{ id: 'all', label: t('infra.filter_all') }, ...list.map(h => ({ id: h.id, label: h.name }))], o.hosts!.chosen, o.hosts!.label) : ''}<app-select id="hp-host"${few ? ' class="is-narrow"' : ''}></app-select>`;
    const say = o.pending ? t('detect.pending', { count: String(o.pending) }) : t('detect.open');
    return `${hosts}${o.pending === undefined ? '' : `<button type="button" class="ibtn" id="hp-detect" aria-label="${e(say)}" title="${e(say)}">${icon('bookmark', 15)}${o.pending ? `<span class="pend">${o.pending}</span>` : ''}</button>`}
        <button type="button" class="ibtn" id="hp-refresh" aria-label="${e(o.refresh)}" title="${e(o.refresh)}">${icon('refresh', 15)}</button>
        <button type="button" class="ibtn" id="hp-close" aria-label="${e(t('general.close'))}" title="${e(t('general.close'))}">${icon('x', 15)}</button>`;
}

export interface PanelHead {
    /** Markup: a face, a symbol, or the face that can be changed. */
    face: string;
    name: string;
    tone: Tone | '';
    /** The state and where it lives, in one line. */
    line: string;
    /** The bookmark that opens what is shown. */
    bookmark?: { url: string; label: string };
}

export function panelHeadHtml(h: PanelHead, t: T): string {
    const bm = h.bookmark ? `${t('proxmox.open_bookmark')}: ${h.bookmark.label}` : '';
    return `<div class="dr__t">${h.face}<div class="dr__n"><h2 class="cut" title="${e(h.name)}">${e(h.name) || '—'}</h2><p>${dotHtml(h.tone)}<span class="cut" title="${e(h.line)}">${e(h.line)}</span></p></div>
        ${h.bookmark ? `<button type="button" class="ibtn ibtn--quiet" data-open="${e(h.bookmark.url)}" title="${e(bm)}" aria-label="${e(bm)}">${icon('bookmark', 16)}</button>` : ''}
        <button type="button" class="ibtn" id="dr-close" aria-label="${e(t('general.close'))}" title="${e(t('general.close'))}">${icon('x', 15)}</button></div>`;
}

/** The face of the panel's head where its owner may choose another. */
export const faceEditHtml = (url: string, attrs: string, t: T): string =>
    `<button type="button" class="face face--xl face--edit${url ? '' : ' face--none'}" ${attrs} title="${e(t('proxmox.icon_set'))}" aria-label="${e(t('proxmox.icon_set'))}">${url ? `<img src="${e(url)}" alt="">` : FACE_NONE}<span class="face__pen">${icon('pen', 10)}</span></button>`;

/** A button of the panel's foot. A square one keeps its words for the pointer and for screen readers. */
export function panelButtonHtml(b: { label: string; icon: IconName; attrs: string; bad?: boolean; off?: boolean; square?: boolean; spin?: boolean; title?: string }): string {
    const cls = `btn${b.bad ? ' btn--bad' : ''}${b.square ? ' btn--sq' : ''}`;
    const said = b.square ? ` title="${e(b.title ?? b.label)}" aria-label="${e(b.label)}"` : b.title ? ` title="${e(b.title)}"` : '';
    return `<button type="button" class="${cls}" ${b.attrs}${said}${b.off ? ' disabled' : ''}>${icon(b.icon, 14, b.spin ? 'spin' : '')}${b.square ? '' : `<span>${e(b.label)}</span>`}</button>`;
}
