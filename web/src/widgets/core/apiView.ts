import { escapeHtml as e, safeUrl } from '../../services/escape';
import { legible } from '../../services/widgetLook';
import { chartHtml, stateFor, stateHtml, tierOf, type Words } from '../service/serviceView.template';
import type { Chart } from '../service/serviceTypes';
import { figureHtml, type Shape } from '../shell/figure';
import { ownPair } from '../shell/limits';

/**
 * How the API widget is drawn: the figures of a response, its list, the chart of its first figure over time, and a
 * foot that says when it was read and leads to the service. Pure: the widget hands in its settings, what it read,
 * the size of its tile and the words, and gets markup back.
 */

export interface Mapping {
    label: string;
    path: string;
    /** 'number' | 'bytes' | 'percent'; without one, as it came. */
    format?: string;
}

export type ViewMode = 'metrics' | 'list';

export interface ApiConfig {
    widgetId?: string;
    title?: string;
    /** On a board somebody else shared: its address is not told, and the server reads it for whoever looks. */
    shared?: boolean;
    url?: string;
    method?: string;
    /** Templates and constants only; a credential is never in here. */
    headers?: Record<string, string>;
    /** Header names whose values the server keeps. */
    secret_headers?: string[];
    preset?: string;
    baseUrl?: string;
    arrayPath?: string;
    /** The figures or, of a list, what each of its rows says. */
    mappings?: Mapping[];
    /** The figures over a list, read from the whole response. */
    figures?: Mapping[];
    refreshSec?: number;
    /** How to lay the data out. Absent on widgets created before this existed. */
    viewMode?: ViewMode;
    show?: Record<string, boolean>;
    /** The most rows a list draws. */
    rows?: number;
}

/** What is drawn until its owner turns it off. */
export const API_PARTS = ['figures', 'list', 'foot', 'updated', 'link'] as const;
export type ApiPart = (typeof API_PARTS)[number] | 'history';

/** Everything is on until it is turned off, but the chart: it has the server keep a reading an hour. */
export function apiShows(c: ApiConfig, part: ApiPart): boolean {
    const said = c.show?.[part];
    return typeof said === 'boolean' ? said : part !== 'history';
}

const MOST_ROWS = 50;
export const ROW_CHOICES = [5, 10, 20, MOST_ROWS];

export function rowsOf(c: ApiConfig): number {
    return ROW_CHOICES.includes(Number(c.rows)) ? Number(c.rows) : MOST_ROWS;
}

/**
 * The layout used to be inferred from whether arrayPath was filled in. It is an explicit choice now, and widgets
 * saved before that keep the one they had.
 */
export function resolveViewMode(c: ApiConfig): ViewMode {
    if (c.viewMode === 'list' || c.viewMode === 'metrics') return c.viewMode;
    return c.arrayPath ? 'list' : 'metrics';
}

const withPath = (fields: Mapping[] | undefined) => (Array.isArray(fields) ? fields : []).filter(f => f?.path);

const isList = (c: ApiConfig) => resolveViewMode(c) === 'list';
export const figuresOf = (c: ApiConfig) => withPath(isList(c) ? c.figures : c.mappings);

/** Everything that can be given a colour of its own: the figures and, of a list, its columns. */
export function colouredFields(c: ApiConfig): Mapping[] {
    const all = [...figuresOf(c), ...(isList(c) ? withPath(c.mappings) : [])];
    return all.filter((f, i) => all.findIndex(o => o.path === f.path) === i);
}

const colourOf = (shape: Shape | undefined, path: string): string => {
    const own = shape?.colours && Object.hasOwn(shape.colours, path) ? shape.colours[path] : '';
    return own ? legible(own) : '';
};

/** The figure the chart follows: the first one. */
export const chartedOf = (c: ApiConfig): Mapping | undefined => (apiShows(c, 'history') ? figuresOf(c)[0] : undefined);

/** What has to be read of the response: the array of a list, and the figures. */
export function pathsOf(c: ApiConfig): string[] {
    const list = isList(c) && c.arrayPath ? [c.arrayPath] : [];
    return [...new Set([...list, ...figuresOf(c).map(f => f.path)])];
}

/** Where "Open" goes: what was typed of a preset and, of a whole address, its server alone, for it may carry a key. */
export function linkOf(c: ApiConfig): string {
    const typed = c.preset ? c.baseUrl : '';
    try {
        const u = new URL(typed || c.url || '');
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
        return typed ? u.origin + u.pathname : u.origin;
    } catch { return ''; }
}

/* --------------------------------------------------------------- the values */

/** Dot/bracket path resolver (mirrors the backend's, used for list-item fields). */
function tokenizePath(path: string): (string | number)[] {
    const tokens: (string | number)[] = [];
    for (const seg of path.split('.')) {
        const i = seg.indexOf('[');
        if (i < 0) { if (seg) tokens.push(seg); continue; }
        const name = seg.slice(0, i);
        if (name) tokens.push(name);
        let rest = seg.slice(i);
        while (rest.startsWith('[')) {
            const end = rest.indexOf(']');
            if (end < 0) break;
            const n = parseInt(rest.slice(1, end), 10);
            if (!isNaN(n)) tokens.push(n);
            rest = rest.slice(end + 1);
        }
    }
    return tokens;
}

export function extractPath(data: any, path: string): any {
    let cur = data;
    for (const tok of tokenizePath(path)) {
        if (cur == null) return undefined;
        if (typeof tok === 'number') {
            if (!Array.isArray(cur) || tok < 0 || tok >= cur.length) return undefined;
            cur = cur[tok];
        } else {
            if (typeof cur !== 'object' || Array.isArray(cur)) return undefined;
            cur = cur[tok];
        }
    }
    return cur;
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** The unit a size is written in: the largest it reaches `least` of. */
function byteUnit(n: number, least = 1): number {
    let i = 0;
    for (let v = Math.abs(n); v >= 1024 * least && i < BYTE_UNITS.length - 1; v /= 1024) i++;
    return i;
}

/** A value as it is written, with its unit apart. */
export function valueParts(v: any, format: string | undefined, words: Pick<Words, 'num'>): { text: string; unit: string } {
    const plain = (text: string) => ({ text, unit: '' });
    if (v === null || v === undefined) return plain('—');
    const n = typeof v === 'string' && !v.trim() ? NaN : Number(v);
    if (Number.isFinite(n)) {
        if (format === 'bytes') {
            const i = byteUnit(n);
            const size = n / 1024 ** i;
            return { text: words.num(size, i > 0 && Math.abs(size) < 10 ? 1 : 0), unit: BYTE_UNITS[i] };
        }
        if (format === 'percent') return { text: words.num(Math.round(n)), unit: '%' };
        if (format === 'number') return plain(words.num(n, Math.min(3, (String(n).split('.')[1] ?? '').length)));
    }
    if (typeof v === 'object') return plain(Array.isArray(v) ? String(v.length) : JSON.stringify(v));
    return plain(String(v));
}

function written(v: any, format: string | undefined, words: Words): string {
    const { text, unit } = valueParts(v, format, words);
    return unit === '%' ? `${text}%` : unit ? `${text} ${unit}` : text;
}

/* ---------------------------------------------------------------- the chart */

/** When (Unix seconds) and how much: one an hour. */
export type Point = [number, number];

const HOUR = 3600;

/** The chart of the first figure, on an even scale of hours: an hour nobody read is a gap in its line. */
export function historyChart(c: ApiConfig, points: Point[] | undefined, shape?: Shape): Chart | null {
    const field = chartedOf(c);
    if (!field || !points || points.length < 2) return null;
    const first = points[0][0];
    const at = (p: Point) => Math.round((p[0] - first) / HOUR);
    const values: (number | null)[] = Array(at(points[points.length - 1]) + 1).fill(null);
    // At least ten of the unit, so a change of a tenth is seen.
    const unit = field.format === 'bytes' ? byteUnit(Math.max(...points.map(p => Math.abs(p[1]))), 10) : 0;
    for (const p of points) values[at(p)] = p[1] / 1024 ** unit;
    return {
        key: 'history',
        kind: 'lines',
        title: 'widget.api.history_title',
        times: values.map((_, i) => (first + i * HOUR) * 1000),
        series: [{
            label: field.label || field.path,
            tone: 'accent',
            unit: field.format === 'bytes' ? BYTE_UNITS[unit] : field.format === 'percent' ? '%' : undefined,
            points: values,
        }],
        // A share is read against the whole of it; a count, by how it changes.
        fit: field.format !== 'percent',
        // A share has limits, its owner's or the usual ones, as its figure does.
        ...(field.format === 'percent' ? { limit: ownPair(shape?.limits, field.path) ?? SHARE_LIMITS } : {}),
    };
}

/* ----------------------------------------------------------------- the tile */

export interface ApiReading {
    values: Record<string, any>;
    /** When it was read, in Unix milliseconds. */
    at: number;
    history?: Point[];
}

export interface ApiFrame {
    w: number;
    h: number;
    now: number;
    /** The last try failed: what is shown is the reading before it. */
    stale: boolean;
    shape?: Shape;
}

/** How many figures are drawn as such: one a column, and one more where that leaves none out. */
function columns(w: number, available: number): number {
    const fit = Math.min(6, Math.max(w, 1));
    return available === fit + 1 && w >= 3 ? available : fit;
}

/** From which share a figure turns amber, and red, while its owner keeps the usual. */
const SHARE_LIMITS = [70, 90] as const;

function figure(m: Mapping, v: any, words: Words, shape?: Shape, past?: (number | null)[]): string {
    const { text, unit } = valueParts(v, m.format, words);
    const label = e(m.label || m.path);
    const own = colourOf(shape, m.path);
    return figureHtml({
        ...(own ? { cls: 'own', attrs: ` style="--accent: ${own}"` } : {}),
        label, labelAttrs: ` title="${label}"`,
        value: `<bdi${unit ? ' dir="ltr"' : ''}>${e(text)}${unit ? `<small>${e(unit)}</small>` : ''}</bdi>`, valueAttrs: ` title="${e(written(v, m.format, words))}"`,
        share: unit === '%' ? Number(v) : undefined, strains: true, past,
        limit: unit === '%' ? { k: m.path, n: m.label || m.path, d: SHARE_LIMITS, u: '%' } : undefined,
    }, shape);
}

const paint = (colour: string | undefined) => (colour ? ` style="color: ${colour}"` : '');

const rowHtml = (name: string, values: string[], colours: string[] = []): string =>
    `<div class="row"><span class="n" title="${e(name)}"${paint(colours[0])}><bdi>${e(name)}</bdi></span>`
    + `${values.map((v, i) => `<span class="v" title="${e(v)}"${paint(colours[i + 1])}><bdi>${e(v)}</bdi></span>`).join('')}</div>`;

/** When the reading was made, as the foot says it: to the ten seconds it is written again at. */
export function footText(r: ApiReading, frame: ApiFrame, words: Words): string {
    const ago = Math.max(0, (frame.now - r.at) / 1000);
    const time = words.span(ago < 60 ? Math.max(10, Math.floor(ago / 10) * 10) : ago);
    if (frame.stale) return `${words.t('widget.api.unreachable')} · ${words.t('widget.service.ago', { time })}`;
    return ago < 10 ? words.t('widget.api.updated_now') : words.t('widget.api.updated', { time });
}

function footHtml(c: ApiConfig, r: ApiReading, frame: ApiFrame, words: Words): string {
    // Without a foot, one comes back only while the service cannot be read.
    if (!frame.stale && !apiShows(c, 'foot')) return '';
    const link = apiShows(c, 'link') ? linkOf(c) : '';
    const says = frame.stale || apiShows(c, 'updated');
    if (!says && !link) return '';
    return `<div class="foot">${says ? `<span class="dot${frame.stale ? ' warn' : ''}"></span><span class="st">${e(footText(r, frame, words))}</span>` : ''}`
        + `<span class="sp"></span>${link ? `<a href="${safeUrl(link)}" target="_blank" rel="noopener noreferrer">${e(words.t('widget.service.open'))}</a>` : ''}</div>`;
}

const note = (text: string) => `<div class="state">${e(text)}</div>`;

/** The figures, list and chart of a reading, by the size of the tile. */
export function apiHtml(c: ApiConfig, r: ApiReading, frame: ApiFrame, words: Words): string {
    const tier = tierOf(frame.w, frame.h);
    const mini = tier === 'mini';
    const listed = isList(c) && apiShows(c, 'list');
    const charted = !mini && !!chartedOf(c) && (tier === 'full' || !listed);

    // Turned off with nothing else to show, the figures stay: an empty tile says nothing.
    const figures = apiShows(c, 'figures') || (!listed && !charted) ? figuresOf(c) : [];
    const cols = columns(frame.w, figures.length);
    // Figures there is no column for are written as rows, so none goes missing. In a single row it is all or none,
    // and a chart its owner asked for goes before them where there is room for one of the two.
    const allRows = mini && figures.length > cols;
    const heads = allRows ? [] : figures.slice(0, cols);
    const rest = allRows ? figures : charted && tier === 'mid' ? [] : figures.slice(cols);
    // Only the first figure is kept hour by hour, and only where its chart was asked for.
    const past = historyChart(c, r.history, frame.shape);
    const top = heads.map(m => figure(m, r.values[m.path], words, frame.shape, m === chartedOf(c) ? past?.series[0]?.points : undefined)).join('');

    const rows = rest.map(m => rowHtml(m.label || m.path, [written(r.values[m.path], m.format, words)], ['', colourOf(frame.shape, m.path)]));
    const items = listed ? r.values[c.arrayPath!] : undefined;
    if (Array.isArray(items)) {
        const fields = withPath(c.mappings);
        const colours = fields.map(m => colourOf(frame.shape, m.path));
        for (const item of items.slice(0, rowsOf(c))) {
            const [name, ...others] = fields.map(m => written(extractPath(item, m.path), m.format, words));
            rows.push(rowHtml(name ?? '', others, colours));
        }
    }
    const empty = listed && !(Array.isArray(items) && items.length);
    const list = (rows.length ? `<div class="rows">${rows.join('')}</div>` : '') + (empty ? note(words.t('widget.api.empty_list')) : '');

    if (mini) return `<div class="w">${top ? `<div class="mini">${top}</div>` : list}</div>`;

    let body = list;
    if (charted) {
        const colour = colourOf(frame.shape, chartedOf(c)!.path);
        const chart = past ? chartHtml(past, words, tier === 'full', frame.shape) : note(words.t('widget.api.history_wait'));
        const drawn = colour && past ? `<div class="tone" style="--accent: ${colour}">${chart}</div>` : chart;
        body = list ? `<div class="cols"><div class="col">${drawn}</div><div class="col">${list}</div></div>` : drawn;
    }
    const head = top ? `<div class="kpis${body ? '' : ' mid'}">${top}</div>` : '';
    return `<div class="w">${head}${head && body ? '<div class="sep"></div>' : ''}${body}${footHtml(c, r, frame, words)}</div>`;
}

/** What is missing from the settings for there to be a reading, or null. */
export function apiMissing(c: ApiConfig, words: Words): string | null {
    const say = (key: string) => stateHtml({ title: '', text: words.t(key), error: false });
    if (!c.url) return say('widget.api.needs_config');
    if (!withPath(c.mappings).length && !figuresOf(c).length) return say('widget.api.no_fields');
    // Picking the list view without saying where the array lives is not an empty list.
    if (isList(c) && !c.arrayPath) return say('widget.api.needs_array');
    return null;
}

/** Why there is no reading: a credential to look at, the code the service answered with, or no answer. */
export function apiFailed(error: string, code: number, words: Words, lastAt: number, now: number): string {
    const ctx = { service: '', lastAt: lastAt || undefined, now };
    if (error === 'secret_again') return stateHtml(stateFor(error, words, ctx));
    if (code === 401 || code === 403) return stateHtml(stateFor('auth_rejected', words, ctx));
    if (code >= 300) return stateHtml({ title: words.t('widget.api.unreachable'), text: `HTTP ${code}`, error: true });
    return stateHtml(stateFor('unreachable', words, ctx));
}

export const API_CSS = `
.kpi b:not([class]) { color: var(--fig-ink, var(--text-main)); }
.kpi.own b:not([class]) { color: var(--accent); }
.tone { display: contents; }
.row:hover { background: none; }
.row .v { max-width: 45%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cols { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); }
.col { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
`;
