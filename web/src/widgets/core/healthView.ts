import { escapeHtml as e, safeUrl } from '../../services/escape';
import { readLook } from '../../services/widgetLook';
import { axisLabels, chartHtml, pointValue, tierOf, type Words } from '../service/serviceView.template';
import { figureHtml, gaugeHtml as meterHtml, ringHtml as circleHtml, type Shape } from '../shell/figure';
import type { Chart, Series } from '../service/serviceTypes';
import { valueParts } from './apiView';
import { serverLink, telemetrySource } from './remoteTelemetry';
import { telemetryInterval } from './telemetryInterval';
import { levelOf, limitsOf, type Level, type Limited } from './healthLimits';
import { falling, type Pair } from '../shell/limits';
import { heightOf, lineSvg, PLOT_BOTTOM, PLOT_H, PLOT_TOP, PLOT_W } from '../shell/lines';
import {
    drawsProcesses, metricsOf, nameOf, processesHtml, telemetryShows, type HealthPoint, type Readings, type TelemetryConfig, type TelemetryFrame,
} from './telemetryView';

/**
 * The views of Server Health: a panel of figures over the last hour, rings, each core, every disk and the network.
 * Each has its own way of drawing its figures and takes the others its owner chooses. Pure, as telemetryView is:
 * settings, readings, size and words in, markup out.
 */

/** The views, in the order they are offered. The first is what a widget nobody chose one for shows. */
export const HEALTH_VIEWS = ['panel', 'rings', 'cores', 'disks', 'net'] as const;
export type HealthView = (typeof HEALTH_VIEWS)[number];

/** The view chosen: the one being tried on, where one is, or the one saved. */
export function viewOf(c: TelemetryConfig, tried?: string): HealthView {
    const v = tried ?? readLook(c).view;
    return (HEALTH_VIEWS as readonly string[]).includes(v) ? v as HealthView : 'panel';
}

/** What a tile can be drawn in: one read by hand has no cores, disks or network to give; one row is a row in all. */
export function viewsFor(c: TelemetryConfig, h: number): HealthView[] {
    if (h <= 1) return ['panel'];
    return telemetrySource(c.source) === 'custom' ? ['panel', 'rings'] : [...HEALTH_VIEWS];
}

/** The view the tile is drawn in: one it cannot be drawn in is the panel. */
export function drawnView(c: TelemetryConfig, h: number, tried?: string): HealthView {
    const v = viewOf(c, tried);
    return viewsFor(c, h).includes(v) ? v : 'panel';
}

/* --------------------------------------------------------------- shapes */

type Figures = Exclude<Shape['figures'], ''>;
type Drawn = HealthView | 'row';

/** How the figures of each view can be drawn; the first is its own. */
export const FIGURE_SHAPES: Readonly<Record<Drawn, readonly Figures[]>> = {
    row: ['spark', 'number', 'bar', 'ring', 'gauge'],
    panel: ['spark', 'number', 'bar', 'ring', 'gauge'],
    rings: ['gauge', 'ring', 'number', 'bar', 'spark'],
    cores: ['bar', 'ring', 'gauge', 'number'],
    disks: ['bar', 'ring', 'gauge', 'number'],
    net: ['number', 'spark'],
};

/** The shape a view's figures are drawn in: the one chosen, where the view can, or its own. */
export function figuresOf(view: Drawn, chosen: string | undefined): Figures {
    const shapes = FIGURE_SHAPES[view];
    return shapes.includes(chosen as Figures) ? chosen as Figures : shapes[0];
}

/* --------------------------------------------------------------- colours */

/** Each reading keeps its colour in every view: the accent, the owner's second colour, then the theme's. */
export const COLOURS = {
    cpu: 'var(--accent)',
    ram: 'var(--second, var(--series-2))',
    temp: 'var(--series-3)',
    disk: 'var(--series-4)',
    rx: 'var(--series-4)',
    tx: 'var(--second, var(--series-2))',
} as const;

const LEVEL_COLOUR: Record<Level, string> = { '': '', warn: 'var(--warn)', bad: 'var(--danger)' };
const toned = (level: Level) => (LEVEL_COLOUR[level] ? ` style="color:${LEVEL_COLOUR[level]}"` : '');

/* --------------------------------------------------------------- what is wanted */

/** What a view asks another server for, beyond processor, memory and temperature. */
export function viewWants(c: TelemetryConfig, s: { w: number; h: number }): string[] {
    const v = drawnView(c, s.h);
    // One row: its figures, when it is wide enough for more than the three, and how long it has been up for the foot.
    if (tierOf(s.w, s.h) === 'mini') {
        const more = s.w > metricsOf(c).length ? (['disk', 'load', 'net'] as const).filter(p => telemetryShows(c, p)) : [];
        return telemetryShows(c, 'name') ? ['uptime', ...more] : [...more];
    }
    const out = new Set<string>();
    if (v === 'cores') out.add('cores');
    if (v === 'disks') out.add('disks');
    // The foot says how long it has been up and how loaded it is.
    if (telemetryShows(c, 'name')) out.add('uptime').add('load');
    if (v === 'net' || ((v === 'rings' || v === 'panel') && telemetryShows(c, 'net'))) out.add('net');
    if (v === 'panel' && drawsProcesses(c, s)) out.add('processes');
    if ((v === 'rings' || v === 'panel') && telemetryShows(c, 'disk')) out.add('disk');
    if ((v === 'rings' || v === 'panel') && telemetryShows(c, 'load')) out.add('load');
    return [...out];
}

/** Whether a view draws the last hour: in a chart, or in the small line under a figure. "Last hour" off, neither. */
export function viewNeedsHistory(c: TelemetryConfig, s: { w: number; h: number }): boolean {
    const v = drawnView(c, s.h);
    if (v === 'net') return true;
    const drawn = tierOf(s.w, s.h) === 'mini' ? 'row' : v;
    return telemetryShows(c, 'history') && (v === 'panel' || figuresOf(drawn, readLook(c).figures) === 'spark');
}

/** What this machine is asked for, besides what its stream brings: each core and every disk. */
export function hostWants(c: TelemetryConfig, s: { w: number; h: number }): string {
    if (tierOf(s.w, s.h) === 'mini') return '';
    const v = drawnView(c, s.h);
    return v === 'cores' ? 'cores' : v === 'disks' ? 'disks' : '';
}

/* --------------------------------------------------------------- drawing */

const W = PLOT_W;
const H = PLOT_H;
const TOP = PLOT_TOP;
const BOTTOM = PLOT_BOTTOM;

function sparkSvg(points: (number | null)[] | undefined, colour: string, id: string, straight = false): string {
    const said = (points ?? []).filter((v): v is number => typeof v === 'number');
    if (said.length < 2) return '<span class="spk none"></span>';
    const lo = Math.min(...said);
    const hi = Math.max(...said);
    const pad = Math.max(1, (hi - lo) * 0.15);
    return `<svg class="spk" viewBox="0 0 120 30" preserveAspectRatio="none" aria-hidden="true">${lineSvg(points!, lo - pad, hi + pad, colour, id, { w: 120, h: 30, straight })}</svg>`;
}

/* --------------------------------------------------------------- readings */

const MINUTES = 60;
const degrees = (c: number, imperial: boolean) => (imperial ? c * 9 / 5 + 32 : c);

/** One column of the last hour on an even scale of minutes; a minute nobody read is null. */
export function minutes(points: HealthPoint[] | undefined, column: number): (number | null)[] {
    if (!points?.length) return [];
    const last = points[points.length - 1][0];
    const out: (number | null)[] = Array(MINUTES + 1).fill(null);
    for (const p of points) {
        const i = MINUTES - Math.round((last - p[0]) / 60);
        const v = p[column];
        if (i >= 0 && i <= MINUTES && typeof v === 'number') out[i] = v;
    }
    return out;
}

const COLUMN = { cpu: 1, ram: 2, temp: 3, rx: 4, tx: 5 } as const;

/** One figure: its name, its value written, and how it stands. */
interface Cell {
    key: string;
    label: string;
    text: string;
    unit: string;
    colour: string;
    level: Level;
    /** From 0 to 100, where it is a share of a whole. */
    share?: number;
    past?: (number | null)[];
    title?: string;
}

const whole = (v: number) => Math.round(Math.min(100, Math.max(0, v)));

function cellsOf(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words): Cell[] {
    const limits = limitsOf(c, f.shape);
    const none = words.t('widget.telemetry.remote.no_metric');
    const dash = (key: Limited, label: string, why: string, past?: (number | null)[]): Cell =>
        ({ key, label, text: '—', unit: '', colour: COLOURS[key], level: '', title: f.reason || why, past });
    const out: Cell[] = metricsOf(c).map(m => {
        const label = words.t(`widget.telemetry.${m}`);
        const past = telemetryShows(c, 'history') ? minutes(points, COLUMN[m]) : undefined;
        if (m === 'temp') {
            if (r.temp === null) return dash('temp', label, words.t('widget.telemetry.remote.no_sensor'), past);
            return {
                key: m, label, text: words.num(Math.round(degrees(r.temp, f.imperial))), unit: f.imperial ? '°F' : '°C',
                colour: COLOURS.temp, level: levelOf(r.temp, limits.temp), share: whole(r.temp),
                past: past?.map(v => (v === null ? v : degrees(v, f.imperial))),
            };
        }
        const v = r[m];
        if (v === null) return dash(m, label, none, past);
        return { key: m, label, text: words.num(whole(v)), unit: '%', colour: COLOURS[m], level: levelOf(whole(v), limits[m]), share: whole(v), past };
    });
    if (r.disk !== undefined && telemetryShows(c, 'disk')) {
        const label = words.t('server_info.disk');
        out.push(r.disk === null ? dash('disk', label, none)
            : { key: 'disk', label, text: words.num(whole(r.disk)), unit: '%', colour: COLOURS.disk, level: levelOf(whole(r.disk), limits.disk), share: whole(r.disk) });
    }
    return out;
}

const valueHtml = (k: Pick<Cell, 'text' | 'unit'>) => `<bdi dir="ltr">${e(k.text)}${k.unit ? `<small>${e(k.unit)}</small>` : ''}</bdi>`;

function cellHtml(k: Cell, uid: string, straight: boolean): string {
    return `<div class="mc" style="--mc:${k.colour}"${k.title ? ` title="${e(k.title)}"` : ''}>`
        + `<i title="${e(k.label)}"><span class="pip"></span><span>${e(k.label)}</span></i>`
        + `<b${toned(k.level)}>${valueHtml(k)}</b>${sparkSvg(k.past, k.colour, `${uid}-${k.key}`, straight)}</div>`;
}

/** The figures in a shape that is not the view's own, drawn as every widget draws them, each in its colour. */
function shapedCells(cells: Cell[], kind: Figures, f: TelemetryFrame): string {
    const shape = { chart: '', levels: false, ...f.shape, figures: kind } as Shape;
    return cells.map(k => figureHtml({
        label: e(k.label), labelAttrs: ` title="${e(k.label)}"`, value: valueHtml(k), tone: k.level,
        share: k.share, level: k.level, past: k.past, judged: true, spacer: kind === 'bar',
        attrs: ` style="--accent:${k.colour || 'var(--accent)'}"${k.title ? ` title="${e(k.title)}"` : ''}`,
    }, shape)).join('');
}

/** A row of the figures: in the view's own cells with a small line, or in the shape chosen. */
function figureRow(cells: Cell[], kind: Figures, f: TelemetryFrame, uid: string, one = false): string {
    if (kind !== 'spark') return `<div class="kpis hk${one ? ' one' : ''}">${shapedCells(cells, kind, f)}</div>`;
    const straight = f.shape?.smooth === 'off';
    return `<div class="mcs${one ? ' one' : ''}" style="--n:${cells.length}">${cells.map(k => cellHtml(k, uid, straight)).join('')}</div>`;
}

/* --------------------------------------------------------------- the last hour */

/** The chart of the panel: each figure chosen as a line, all on the same scale from 0 to 100. */
export function panelChart(c: TelemetryConfig, points: HealthPoint[] | undefined, imperial: boolean): Chart | null {
    if (!points || points.length < 2) return null;
    const last = points[points.length - 1][0];
    const series: Series[] = metricsOf(c).map(m => ({
        label: `widget.telemetry.${m}`, tone: m,
        unit: m === 'temp' ? (imperial ? '°F' : '°C') : '%',
        points: minutes(points, COLUMN[m]).map(v => (v !== null && m === 'temp' ? degrees(v, imperial) : v)),
    }));
    if (series.every(s => s.points.filter(v => typeof v === 'number').length < 2)) return null;
    return { key: 'history', kind: 'lines', title: 'widget.telemetry.last_hour', times: series[0].points.map((_, i) => (last - (MINUTES - i) * 60) * 1000), series };
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** What came in and went out, a second, over the last hour, in the unit its busiest minute is written in. */
export function netChart(points: HealthPoint[] | undefined, words: Pick<Words, 'num'>): Chart | null {
    if (!points || points.length < 2) return null;
    const rx = minutes(points, COLUMN.rx);
    const tx = minutes(points, COLUMN.tx);
    const said = [...rx, ...tx].filter((v): v is number => typeof v === 'number');
    if (said.length < 2) return null;
    const last = points[points.length - 1][0];
    const { unit } = valueParts(Math.max(...said), 'bytes', words);
    const factor = 1024 ** Math.max(0, BYTE_UNITS.indexOf(unit));
    const scaled = (list: (number | null)[]) => list.map(v => (v === null ? v : v / factor));
    return {
        key: 'net', kind: 'lines', title: 'widget.telemetry.network', times: rx.map((_, i) => (last - (MINUTES - i) * 60) * 1000),
        series: [
            { label: 'widget.telemetry.net_in', tone: 'rx', unit: `${unit}/s`, points: scaled(rx) },
            { label: 'widget.telemetry.net_out', tone: 'tx', unit: `${unit}/s`, points: scaled(tx) },
        ],
    };
}

/** The chart a tile draws, for the pointer and the keyboard to read; null where it draws none. */
export function viewChart(c: TelemetryConfig, points: HealthPoint[] | undefined, f: { h: number; w: number; imperial: boolean; view?: string }, words: Words): Chart | null {
    if (tierOf(f.w, f.h) === 'mini') return null;
    const v = drawnView(c, f.h, f.view);
    if (v === 'panel') return telemetryShows(c, 'history') ? panelChart(c, points, f.imperial) : null;
    if (v === 'net') return netChart(points, words);
    return null;
}

/** The colour of a series, by the reading it is. */
export const toneColour = (tone?: string): string => COLOURS[tone as keyof typeof COLOURS] ?? 'var(--text-dim)';

interface PlotOptions {
    /** Between which values a series is drawn. */
    range(s: Series): [number, number];
    /** The pair of the first share: its red drawn as a dashed line, with a faint band on the side that is too much. */
    limit?: Pair;
    axis: boolean;
    /** What the head says on its end, instead of the legend. */
    head?: string;
    /** What its owner chose for its lines and marks. */
    shape?: Shape;
}

/** The highest and the lowest of the first line, each with a point and its value. */
function extremesHtml(chart: Chart, words: Words, range: [number, number]): string {
    const s = chart.series[0];
    const said = s.points.filter((v): v is number => typeof v === 'number');
    const hi = Math.max(...said);
    const lo = Math.min(...said);
    if (said.length < 2 || hi === lo) return '';
    const at = (v: number, cls: string) => {
        const x = (s.points.indexOf(v) / (s.points.length - 1)) * 100;
        const side = x < 12 ? ' start' : x > 88 ? ' end' : '';
        return `<span class="ext ${cls}${side}" style="left:${x.toFixed(2)}%;top:${heightOf(v, ...range).toFixed(2)}%;--c:${toneColour(s.tone)}">`
            + `<b dir="ltr">${pointValue(v, s.unit, words)}</b></span>`;
    };
    return at(hi, 'hi') + at(lo, 'lo');
}

/** The lines of a chart, each with a fill under it: smooth and with its red line, unless its owner said not. */
function plotHtml(chart: Chart, words: Words, uid: string, opts: PlotOptions): string {
    const grid = [0.25, 0.5, 0.75].map(g => {
        const y = (TOP / 2 + g * (H - TOP / 2 - BOTTOM / 2)).toFixed(1);
        return `<line class="grid" x1="0" x2="${W}" y1="${y}" y2="${y}"/>`;
    }).join('');
    let band = '';
    const red = opts.limit?.[1];
    if (opts.limit && opts.shape?.threshold !== 'off' && red !== undefined && red > 0 && red < 100) {
        const y = (heightOf(red, 0, 100) / 100) * H;
        const [from, to] = falling(opts.limit) ? [y, H] : [0, y];
        band = `<rect class="hot" x="0" y="${from.toFixed(1)}" width="${W}" height="${(to - from).toFixed(1)}"/>`
            + `<line class="thr" x1="0" x2="${W}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
    }
    // The first is drawn last, over the rest: the reading that matters most.
    const lines = chart.series.map((s, i) => {
        const [lo, hi] = opts.range(s);
        return lineSvg(s.points, lo, hi, toneColour(s.tone), `${uid}-${chart.key}-${i}`,
            { fill: i ? 0.1 : 0.3, width: i ? 1.3 : 1.8, glow: !i, straight: opts.shape?.smooth === 'off' });
    }).reverse().join('');
    // Where the first line is now: a point that beats.
    const first = chart.series[0];
    const v = first.points[first.points.length - 1];
    const now = typeof v === 'number' ? `<span class="nowdot" style="--c:${toneColour(first.tone)};top:${heightOf(v, ...opts.range(first)).toFixed(1)}%"></span>` : '';
    const legend = chart.series.map(s => `<span class="lg" style="--c:${toneColour(s.tone)}">${e(words.t(s.label))}</span>`).join('');
    const axis = opts.axis ? axisLabels(chart.times, words) : [];
    return `<div class="chart el"><div class="head"><span>${e(words.t(chart.title))}</span><span>${opts.head ?? legend}</span></div>`
        + `<div class="plot" data-chart="${e(chart.key)}" data-own="line"${opts.limit ? ' data-limit' : ''} tabindex="0" role="group" aria-label="${e(words.t(chart.title))}">`
        + `<svg class="mchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${grid}${band}${lines}</svg>${now}`
        + (opts.shape?.extremes ? extremesHtml(chart, words, opts.range(first)) : '')
        + '<i class="cur"></i><div class="tip" role="tooltip"></div></div>'
        + (axis.length ? `<div class="axis">${axis.map(a => `<span>${e(a)}</span>`).join('')}</div>` : '')
        + '</div>';
}

/** A chart in the shape chosen: its own lines, or the drawing every widget's chart can take. */
function chartOf(chart: Chart, words: Words, uid: string, opts: PlotOptions): string {
    const kind = opts.shape?.chart;
    if (!kind || kind === 'line') return plotHtml(chart, words, uid, opts);
    const shape: Shape = {
        ...opts.shape!, smooth: opts.shape!.smooth === 'off' ? 'off' : 'on', threshold: opts.shape!.threshold === 'off' ? 'off' : 'on',
    };
    return chartHtml({ ...chart, limit: opts.limit }, words, opts.axis, shape);
}

/** Every reading of the panel on one scale: a share from 0 to 100, a temperature as its degrees Celsius are. */
const panelRange = (s: Series): [number, number] => (s.unit === '°F' ? [32, 212] : [0, 100]);

/* --------------------------------------------------------------- rings */

const SWEEP = 270;

/** A figure written inside its own arc: three quarters of a circle, or all of it. */
function dialHtml(k: Cell, sweep: number): string {
    const r = 42;
    const length = 2 * Math.PI * r;
    const arc = (length * sweep) / 360;
    const on = (arc * (k.share ?? 0)) / 100;
    return `<div class="gauge" style="color:${LEVEL_COLOUR[k.level] || k.colour}"${k.title ? ` title="${e(k.title)}"` : ''}>`
        + `<svg viewBox="0 0 100 100" aria-hidden="true"><g transform="rotate(${90 + (360 - sweep) / 2} 50 50)">`
        + `<circle class="tr" cx="50" cy="50" r="${r}" stroke-dasharray="${arc.toFixed(1)} ${length.toFixed(1)}"/>`
        // Nothing is nothing: a round end would leave a dot.
        + (on > 0 ? `<circle class="arc" cx="50" cy="50" r="${r}" stroke-dasharray="${on.toFixed(1)} ${length.toFixed(1)}" style="--c:${length.toFixed(1)}"/>` : '')
        + `</g></svg><div class="rv"><b>${valueHtml(k)}</b><i>${e(k.label)}</i></div></div>`;
}

/* --------------------------------------------------------------- the foot */

function footHtml(c: TelemetryConfig, r: Readings, f: TelemetryFrame, words: Words, extra = ''): string {
    // A machine that does not answer is said even where its owner wanted no foot.
    if (!f.reason && !telemetryShows(c, 'name')) return '';
    const name = nameOf(c, r, words);
    const more = f.reason ? [f.reason] : [
        ...(r.uptime && f.w >= 3 ? [words.t('widget.telemetry.up_for', { time: words.span(r.uptime) })] : []),
        ...(typeof r.load === 'number' && f.w >= 4 ? [`${words.t('widget.telemetry.load')} ${words.num(r.load, 2)}`] : []),
        ...(extra ? [extra] : []),
    ];
    const says = [name, ...more].filter(Boolean).join(' · ');
    const link = serverLink(c);
    const end = link
        ? `<a href="${safeUrl(link)}" target="_blank" rel="noopener noreferrer">${e(words.t('widget.service.open'))}</a>`
        : f.reason || f.w < 3 ? ''
        : `<span class="every">${e(words.t('monitorpage.every', { time: words.span(telemetryInterval(c.interval) / 1000) }))}</span>`;
    return `<div class="foot"><span class="dot${f.reason ? ' bad' : f.stale ? ' warn' : ' live'}"></span>`
        + `<span class="st" title="${e(says)}"><bdi>${e(name)}</bdi>${more.length ? `<span class="mut"> · ${e(more.join(' · '))}</span>` : ''}</span>`
        + `<span class="sp"></span>${end}</div>`;
}

const note = (text: string) => `<div class="state">${e(text)}</div>`;

/* --------------------------------------------------------------- the views */

function bytesPerSecond(v: number | null | undefined, words: Words): Pick<Cell, 'text' | 'unit'> {
    if (typeof v !== 'number') return { text: '—', unit: '' };
    const { text, unit } = valueParts(v, 'bytes', words);
    return { text, unit: unit && `${unit}/s` };
}

/** What comes in and what goes out, as two figures. */
function netCells(r: Readings, words: Words): Cell[] {
    if (r.net_rx === undefined && r.net_tx === undefined) return [];
    const cell = (key: 'rx' | 'tx', arrow: string, v: number | null | undefined): Cell =>
        ({ key, label: `${arrow} ${words.t('widget.telemetry.network')}`, ...bytesPerSecond(v, words), colour: COLOURS[key], level: '' });
    return [cell('rx', '↓', r.net_rx), cell('tx', '↑', r.net_tx)];
}

/** The figures of the panel and of a single row, as many as the tile is wide: the load and the network last. */
function panelCells(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words): Cell[] {
    const load: Cell[] = r.load === undefined || !telemetryShows(c, 'load') ? [] : [{
        key: 'load', label: words.t('widget.telemetry.load'), text: r.load === null ? '—' : words.num(r.load, 2), unit: '',
        colour: 'var(--text-dim)', level: '', ...(r.load === null ? { title: f.reason || words.t('widget.telemetry.remote.no_metric') } : {}),
    }];
    const all = [...cellsOf(c, r, points, f, words), ...load, ...(telemetryShows(c, 'net') ? netCells(r, words) : [])];
    const cells = all.slice(0, Math.max(1, Math.min(f.w, 7)));
    // What comes in without what goes out is half a figure.
    if (cells[cells.length - 1]?.key === 'rx') cells.pop();
    return cells;
}

function panel(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words, uid: string): string {
    const cells = panelCells(c, r, points, f, words);
    const row = figureRow(cells, figuresOf('panel', f.shape?.figures), f, uid);
    let chart = '';
    if (telemetryShows(c, 'history')) {
        const ch = panelChart(c, points, f.imperial);
        // The dashed line is the first share's red: a temperature is not on the scale it is drawn in.
        const first = metricsOf(c).find(m => m !== 'temp');
        chart = ch ? chartOf(ch, words, uid, { range: panelRange, limit: first && limitsOf(c, f.shape)[first], axis: f.h >= 3, shape: f.shape })
            : note(f.reason || words.t('widget.telemetry.history_wait'));
    }
    const list = drawsProcesses(c, f) ? processesHtml(r.processes, f.h, words) : '';
    const body = chart && list ? `<div class="cols">${chart}${list}</div>` : `${chart}${list}`;
    // A load among the figures is not said again in the foot.
    return `${row}${body}${footHtml(c, cells.some(k => k.key === 'load') ? { ...r, load: undefined } : r, f, words)}`;
}

function rings(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words, uid: string): string {
    const all = cellsOf(c, r, points, f, words);
    // The shares first; a temperature is drawn round when there is room, on a scale of a hundred degrees.
    const room = f.w >= 6 ? 4 : Math.min(3, Math.max(1, f.w));
    const round = [...all.filter(k => k.key !== 'temp'), ...all.filter(k => k.key === 'temp')].slice(0, room);
    const rest: Cell[] = all.filter(k => !round.includes(k));
    if (telemetryShows(c, 'net')) rest.push(...netCells(r, words));
    if (typeof r.load === 'number' && telemetryShows(c, 'load')) rest.push({ key: 'load', label: words.t('widget.telemetry.load'), text: words.num(r.load, 2), unit: '', colour: '', level: '' });
    const shown = rest.slice(0, 4);
    const box = f.h >= 3 && shown.length
        ? `<div class="sub" style="--n:${shown.length}">${shown.map(k => `<div><i title="${e(k.label)}">${e(k.label)}</i><b${toned(k.level)}>${valueHtml(k)}</b></div>`).join('')}</div>`
        : '';
    const kind = figuresOf('rings', f.shape?.figures);
    const main = kind === 'gauge' || kind === 'ring' ? `<div class="gauges">${round.map(k => dialHtml(k, kind === 'ring' ? 360 : SWEEP)).join('')}</div>`
        : `<div class="big">${figureRow(round, kind, f, uid)}</div>`;
    return `${main}${box}${footHtml(c, r, f, words)}`;
}

/** How many cores a row has: all of them up to sixteen, and rows as even as they can be past that. */
export const across = (n: number): number => Math.ceil(n / Math.ceil(n / 16));

function cores(c: TelemetryConfig, r: Readings, f: TelemetryFrame, words: Words): string {
    const limits = limitsOf(c, f.shape).cpu;
    const list = r.cores;
    const loads = r.loads;
    const level = levelOf(typeof r.cpu === 'number' ? whole(r.cpu) : null, limits);
    const total = typeof r.cpu === 'number' ? { text: words.num(whole(r.cpu)), unit: '%' } : { text: '—', unit: '' };
    const count = list?.length ? words.t('widget.telemetry.cores_count', { count: words.num(list.length) }) : words.t('widget.telemetry.cpu');
    const head = `<div class="corehead"><div><i>${e(count)}</i><b${toned(level)}>${valueHtml(total)}</b></div>`
        + (loads?.length === 3 && f.w >= 3 ? `<div><i>${e(words.t('widget.telemetry.load_three'))}</i><b class="thin" dir="ltr">${e(words.num(loads[0], 2))}`
            + `<span>${e(words.num(loads[1], 2))}</span><span>${e(words.num(loads[2], 2))}</span></b></div>` : '')
        + '</div>';
    if (!list?.length) {
        return `${head}${note(f.reason || words.t(list === null ? 'widget.telemetry.cores_none' : 'widget.telemetry.reading'))}${footHtml(c, r, f, words)}`;
    }
    // A circle or a number needs room to be read: many cores on a narrow tile stay as bars.
    const kind = (f.w * 100) / across(list.length) < 24 ? 'bar' : figuresOf('cores', f.shape?.figures);
    const bars = list.map((v, i) => {
        const said = `${words.t('widget.telemetry.core_n', { n: words.num(i + 1) })}: ${words.num(Math.round(v))}%`;
        const at = levelOf(v, limits);
        const paint = `--v:${whole(v)}%;--k:${LEVEL_COLOUR[at] || COLOURS.cpu}`;
        if (kind === 'bar') return `<div class="core" title="${e(said)}" style="${paint}"><i></i></div>`;
        const mark = at ? ` ${at}` : '';
        const drawn = kind === 'ring' ? circleHtml(whole(v), mark) : kind === 'gauge' ? meterHtml(whole(v), ` ${at || 'good'}`)
            : `<b${toned(at)} dir="ltr">${e(words.num(whole(v)))}%</b>`;
        return `<div class="core as-${kind}" title="${e(said)}" style="${paint}">${drawn}</div>`;
    }).join('');
    return `${head}<div class="cores${kind === 'bar' ? '' : ' round'}" role="img" aria-label="${e(count)}" style="--n:${across(list.length)}">${bars}</div>${footHtml(c, r, f, words)}`;
}

/** Bytes written as a size: "1.7 TB". */
function size(v: number, words: Words): string {
    const { text, unit } = valueParts(v, 'bytes', words);
    return `${text} ${unit}`;
}

/** How many disks a tile has room for, by its height. */
const diskRoom = (h: number) => (h >= 4 ? 8 : h >= 3 ? 4 : 2);

function disks(c: TelemetryConfig, r: Readings, f: TelemetryFrame, words: Words): string {
    const limits = limitsOf(c, f.shape).disk;
    const list = r.disks;
    if (!list?.length) {
        return `${note(f.reason || words.t(list === undefined ? 'widget.telemetry.reading' : 'widget.telemetry.disks_none'))}${footHtml(c, r, f, words)}`;
    }
    const room = diskRoom(f.h);
    const kind = figuresOf('disks', f.shape?.figures);
    const rows = list.slice(0, room).map(d => {
        const level = levelOf(d.pct, limits);
        const colour = LEVEL_COLOUR[level] || COLOURS.disk;
        const mark = level ? ` ${level}` : '';
        const round = kind === 'ring' ? circleHtml(whole(d.pct), mark) : kind === 'gauge' ? meterHtml(whole(d.pct), ` ${level || 'good'}`) : '';
        return `<div class="dk${round ? ' round' : ''}" style="--accent:${COLOURS.disk}">${round}<div class="dkl"><b title="${e(d.mount)}"><bdi>${e(d.mount)}</bdi></b>`
            + (d.device ? `<span title="${e(d.device)}"><bdi>${e(d.device.replace(/^\/dev\//, ''))}</bdi></span>` : '') + '</div>'
            + `<div class="dkb">${kind === 'bar' ? `<span class="lbar" style="--v:${whole(d.pct)}%;--k:${colour}"><i></i></span>` : ''}`
            + `<em>${e(words.t('widget.telemetry.disk_of', { used: size(d.used, words), size: size(d.size, words) }))}</em></div>`
            + `<b class="dkv"${toned(level)}>${valueHtml({ text: words.num(whole(d.pct)), unit: '%' })}</b></div>`;
    }).join('');
    const more = list.length > room ? words.t('widget.telemetry.disks_more', { count: words.num(list.length - room) }) : '';
    return `<div class="dks">${rows}</div>${footHtml(c, r, f, words, more)}`;
}

function net(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words, uid: string): string {
    const kind = figuresOf('net', f.shape?.figures);
    const chart = netChart(points, words);
    const figure = (key: 'rx' | 'tx', label: string, v: number | null | undefined) =>
        `<div style="--mc:${COLOURS[key]}"><i><span class="pip"></span><span>${e(words.t(label))}</span></i><b>${valueHtml(bytesPerSecond(v, words))}</b>`
        + `${kind === 'spark' ? sparkSvg(chart?.series[key === 'rx' ? 0 : 1].points, COLOURS[key], `${uid}-${key}`, f.shape?.smooth === 'off') : ''}</div>`;
    const head = `<div class="nethead">${figure('rx', 'widget.telemetry.net_in', r.net_rx)}${figure('tx', 'widget.telemetry.net_out', r.net_tx)}</div>`;
    if (!chart) return `${head}${note(f.reason || words.t('widget.telemetry.history_wait'))}${footHtml(c, r, f, words)}`;
    const said = chart.series.flatMap(s => s.points).filter((v): v is number => typeof v === 'number');
    const peak = Math.max(...said, 0);
    const peakText = words.t('widget.telemetry.peak', { value: `${words.num(peak, peak < 10 ? 1 : 0)} ${chart.series[0].unit}` });
    const top = peak > 0 ? peak * 1.1 : 1;
    return `${head}${chartOf(chart, words, uid, { range: () => [0, top], axis: f.h >= 3, head: `<span>${e(peakText)}</span>`, shape: f.shape })}${footHtml(c, r, f, words)}`;
}

/** The figures with the small line of their last hour, over the foot: what every view is on a tile one row high. */
function row(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words, uid: string): string {
    const cells = panelCells(c, r, points, f, words);
    return figureRow(cells, figuresOf('row', f.shape?.figures), f, uid, true)
        // A load among the figures is not said again in the foot.
        + footHtml(c, cells.some(k => k.key === 'load') ? { ...r, load: undefined } : r, f, words);
}

/** The tile: its view, and what the settings may offer to draw otherwise in it. */
export function healthHtml(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words, uid = 'h'): string {
    const view = drawnView(c, f.h, f.shape?.view);
    const mini = tierOf(f.w, f.h) === 'mini';
    const body = mini ? row(c, r, points, f, words, uid)
        : view === 'rings' ? rings(c, r, points, f, words, uid)
        : view === 'cores' ? cores(c, r, f, words)
        : view === 'disks' ? disks(c, r, f, words)
        : view === 'net' ? net(c, r, points, f, words, uid)
        : panel(c, r, points, f, words, uid);
    const drawn = mini ? 'row' : view;
    return `<div class="w hv v-${drawn}" data-views="${viewsFor(c, f.h).join(' ')}" data-shapes="${FIGURE_SHAPES[drawn].join(' ')}" data-own-smooth data-own-threshold>${body}</div>`;
}

/* --------------------------------------------------------------- styles */

export const HEALTH_CSS = `
.mcs { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); padding: calc(12px * var(--air, 1)) 6px calc(4px * var(--air, 1)); flex: none; }
.mcs.one { flex: 1; min-height: 0; padding: 4px 6px; }
.mcs.one .mc { display: flex; flex-direction: column; justify-content: center; min-height: 0; }
/* Each figure sits in the middle of its own share of the width, with its name over it. */
.mc { padding: 0 10px; min-width: 0; text-align: center; }
.mc + .mc { border-inline-start: 1px solid var(--border); }
.mc i, .nethead i { display: flex; align-items: center; gap: 6px; font: 500 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); font-style: normal; white-space: nowrap; overflow: hidden; }
.mc i, .nethead i { justify-content: center; }
.mc i > span:last-child, .nethead i > span:last-child { overflow: hidden; text-overflow: ellipsis; }
.pip { width: 6px; height: 6px; border-radius: 50%; flex: none; background: var(--mc); box-shadow: 0 0 8px var(--mc); }
.mc b { display: block; margin-top: 7px; font: 300 calc(30px * var(--fs, 1))/1 var(--font-sans); font-family: var(--fig-font, var(--font-sans)); font-weight: var(--fig-weight, 300); letter-spacing: -.04em; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mcs.one .mc b { flex: none; font-size: calc(30px * var(--fs, 1)); margin-top: 6px; }
.hv b small { font-size: calc(12px * var(--fs, 1)); font-weight: 400; color: var(--text-dim); margin-inline-start: 2px; letter-spacing: 0; }
.mc .spk { display: block; width: 100%; height: 22px; margin-top: 6px; }
/* The line takes what the figure leaves. */
.mcs.one .mc .spk { flex: 1 1 0; height: auto; min-height: 0; max-height: 34px; margin-top: 4px; }
/* No line yet, no room for it: the figure stays in the middle. */
.mcs.one .mc .spk.none { display: none; }
.hv path.draw { fill: none; vector-effect: non-scaling-stroke; stroke-linecap: round; stroke-linejoin: round; }
.hv path.fill { stroke: none; }
.hv path.glow { filter: drop-shadow(0 0 4px rgba(var(--accent-rgb), .55)); }

.chart.el { padding: calc(6px * var(--air, 1)) 14px calc(4px * var(--air, 1)); }
.chart.el .head { margin-bottom: 4px; }
.mchart { width: 100%; height: 100%; display: block; }
.mchart .grid { stroke: var(--text-dim); stroke-opacity: .16; stroke-dasharray: 2 4; vector-effect: non-scaling-stroke; }
.mchart .thr { stroke: var(--danger); stroke-opacity: .55; stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
.mchart .hot { fill: var(--danger); opacity: .06; }
.nowdot { position: absolute; right: 0; width: 8px; height: 8px; margin: -4px -4px 0 0; border-radius: 50%; background: var(--c); pointer-events: none;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--c) 25%, transparent), 0 0 12px color-mix(in srgb, var(--c) 70%, transparent); }

.foot .mut { color: var(--text-dim); }
/* The beat is a ring that grows and fades: moved by the compositor, where a shadow was painted again for every frame. */
.foot .dot.live { position: relative; }
.nowdot::after, .foot .dot.live::after { content: ''; position: absolute; inset: 0; border-radius: 50%; background: var(--c, var(--ok)); opacity: 0;
    will-change: transform, opacity; animation: beat 2.4s ease-out infinite; }
@keyframes beat { 0% { opacity: .5; transform: scale(1); } 60%, 100% { opacity: 0; transform: scale(2.6); } }

.gauges { flex: 1; min-height: 0; display: flex; justify-content: space-around; align-items: center; gap: 6px; padding: calc(12px * var(--air, 1)) 10px calc(4px * var(--air, 1)); container-type: size; }
.gauge { position: relative; flex: none; width: min(112px, 30cqw, 100cqh); aspect-ratio: 1; container-type: inline-size; }
.gauge svg { display: block; width: 100%; height: auto; fill: none; stroke-width: 7; stroke-linecap: round; }
.gauge .tr { stroke: var(--track); }
.gauge .arc { stroke: currentColor; filter: drop-shadow(0 0 5px currentColor); }
.gauge .rv { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; color: var(--text-main); }
.gauge .rv b { font: 300 27cqw/1 var(--font-sans); font-family: var(--fig-font, var(--font-sans)); font-weight: var(--fig-weight, 300); letter-spacing: -.04em; font-variant-numeric: tabular-nums; }
.gauge .rv b small { font-size: .42em; }
.gauge .rv i { margin-top: 5cqw; max-width: 80%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 max(8px, 8cqw)/1 var(--font-mono); letter-spacing: .14em; text-transform: uppercase; color: var(--text-dim); font-style: normal; }
.sub { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); margin: 8px 14px 10px; border: 1px solid var(--border); border-radius: var(--radius); background: color-mix(in srgb, var(--text-main) 2%, transparent); }
.sub > div { padding: calc(8px * var(--air, 1)) 10px; min-width: 0; }
.sub > div + div { border-inline-start: 1px solid var(--border); }
.sub i { display: block; font: 500 calc(9px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); font-style: normal; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sub b { display: block; margin-top: 6px; font: 300 calc(22px * var(--fs, 1))/1 var(--font-sans); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.corehead, .nethead { display: flex; justify-content: center; text-align: center; gap: 28px; padding: calc(12px * var(--air, 1)) 16px calc(4px * var(--air, 1)); flex: none; min-width: 0; }
.corehead > div, .nethead > div { min-width: 0; }
.corehead i { display: block; font: 500 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); font-style: normal; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.corehead b, .nethead b { display: block; margin-top: 6px; font: 300 calc(28px * var(--fs, 1))/1 var(--font-sans); font-family: var(--fig-font, var(--font-sans)); font-weight: var(--fig-weight, 300); letter-spacing: -.04em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.corehead b.thin { font-size: calc(22px * var(--fs, 1)); }
.corehead b.thin span { color: var(--text-dim); font-size: .75em; margin-inline-start: 8px; }
.cores { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); grid-auto-rows: minmax(0, 1fr); gap: calc(6px * var(--air, 1)); padding: calc(10px * var(--air, 1)) 16px calc(12px * var(--air, 1)); }
.core { position: relative; border-radius: var(--radius-detail); background: var(--track); overflow: hidden; min-height: 6px; }
.core i { position: absolute; inset-inline: 0; bottom: 0; height: var(--v); border-radius: var(--radius-detail); background: linear-gradient(to top, color-mix(in srgb, var(--k) 45%, transparent), var(--k)); box-shadow: 0 0 10px color-mix(in srgb, var(--k) 40%, transparent); transform-origin: bottom; }

.dks { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: space-around; gap: calc(6px * var(--air, 1)); padding: calc(12px * var(--air, 1)) 16px calc(8px * var(--air, 1)); }
.dk { display: grid; grid-template-columns: minmax(0, 92px) minmax(0, 1fr) auto; gap: 12px; align-items: center; }
.dkl, .dkb { min-width: 0; }
.dkl b { display: block; font: 500 calc(13px * var(--fs, 1))/1.2 var(--font-sans); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dkl span { display: block; font: 400 calc(10px * var(--fs, 1))/1.2 var(--font-mono); color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dkb em { display: block; margin-top: 5px; font: 400 calc(10.5px * var(--fs, 1))/1 var(--font-sans); font-style: normal; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* A path reads left to right in every language, and is cut at its end. */
.dkl b, .dkl span { direction: ltr; text-align: left; }
:host(:dir(rtl)) .dkl b, :host(:dir(rtl)) .dkl span { text-align: right; }
.dkv { font: 300 calc(30px * var(--fs, 1))/1 var(--font-sans); letter-spacing: -.04em; text-align: end; font-variant-numeric: tabular-nums; }
.lbar { display: block; position: relative; height: 6px; border-radius: 99px; background: var(--track); }
.lbar i { position: absolute; inset-block: 0; inset-inline-start: 0; width: var(--v); border-radius: 99px; background: linear-gradient(to right, color-mix(in srgb, var(--k) 55%, transparent), var(--k)); box-shadow: 0 0 8px color-mix(in srgb, var(--k) 45%, transparent); }
:host(:dir(rtl)) .lbar i { background: linear-gradient(to left, color-mix(in srgb, var(--k) 55%, transparent), var(--k)); }
.nethead b { font-size: calc(30px * var(--fs, 1)); margin-top: 7px; }
.nethead + .chart.el { padding-top: 12px; }
.nethead .spk { display: block; width: 90px; height: 16px; margin: 5px auto 0; }

/* The figures in a shape chosen over the view's own, the list of programs beside the chart, cores and disks round. */
.kpis.hk { flex: none; }
.kpis.hk.one { flex: 1; align-items: center; }
/* Each figure sits in the middle of its own share of the width, with its dial or on its own. */
.kpis.hk .kpi.ringed { justify-content: center; }
.kpis.hk .kpi.ringed .tx { flex: 0 1 auto; }
.kpis.hk .kpi { text-align: center; }
.sub > div { text-align: center; }
.big { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; }
/* One size for the figures, whatever their shape; a narrow cell takes a smaller one. */
.kpis.hk .kpi { container: hcell / inline-size; }
.kpis.hk .kpi b { font-size: calc(30px * var(--fs, 1)); font-weight: var(--fig-weight, 300); letter-spacing: -.04em; }
@container hcell (max-width: 80px) { .kpis.hk .kpi:not(.ringed) b { font-size: calc(22px * var(--fs, 1)); } }
@container hcell (max-width: 64px) { .kpis.hk .kpi:not(.ringed) b { font-size: calc(17px * var(--fs, 1)); } }
/* Beside a dial the figure takes what the dial leaves: the three digits grow with the size, the unit keeps its own, so a full "100%" or "100°C" is not cut.
   The dial is 36px with its gap, 26px from 94px of cell down, and gone below 82px (see the shared blocks). */
.kpis.hk .kpi.ringed b { font-size: min(calc(30px * var(--fs, 1)), calc((100cqw - 44px - 22px * var(--fs, 1)) / 1.75)); }
@container hcell (max-width: 135px) { .kpis.hk .kpi.ringed b { font-size: min(calc(25px * var(--fs, 1)), calc((100cqw - 44px - 22px * var(--fs, 1)) / 1.75)); } }
@container hcell (max-width: 94px) { .kpis.hk .kpi.ringed b { font-size: min(calc(25px * var(--fs, 1)), calc((100cqw - 32px - 22px * var(--fs, 1)) / 1.75)); } }
@container hcell (max-width: 82px) { .kpis.hk .kpi.ringed b { font-size: min(calc(25px * var(--fs, 1)), calc((100cqw - 22px * var(--fs, 1)) / 1.75)); } }
.hv .cols { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); }
.cores.round { grid-auto-rows: minmax(0, auto); align-content: center; }
/* Not the bare names: ".gauge" is the large dial of the Rings. */
.core.as-ring, .core.as-gauge, .core.as-number { background: none; min-width: 0; display: flex; align-items: center; justify-content: center; }
.core.as-ring svg, .core.as-gauge svg { display: block; width: 100%; height: 100%; max-height: 34px; margin: 0; }
.core.as-number b { font: 400 calc(13px * var(--fs, 1))/1 var(--font-sans); font-family: var(--fig-font, var(--font-sans)); font-variant-numeric: tabular-nums; }
.dk.round { grid-template-columns: auto minmax(0, 92px) minmax(0, 1fr) auto; }
.dk > svg { display: block; width: 30px; height: 30px; }

/* The row of a small tile measures its own room: no foot or sparkline when it is low, a smaller figure in a narrow cell. */
.w.v-row { container: hvrow / size; }
@container hvrow (max-height: 82px) {
    .v-row > .foot:not(:has(.dot.bad)) { display: none; }
}
.mcs.one { container: hrow / size; }
.mcs.one .mc { container: hcell / inline-size; }
@container hrow (max-height: 56px) {
    .mcs.one .mc .spk { display: none; }
}
@container hrow (max-width: 220px) {
    .mcs.one .mc { padding: 0 6px; }
}
/* Four cells in a tile this narrow have no room to spare on their sides: a full "100" is not cut. */
@container hrow (max-width: 250px) {
    .mcs.one .mc { padding: 0 2px; }
}
@container hcell (max-width: 92px) {
    .mcs.one .mc b { font-size: calc(24px * var(--fs, 1)); }
}
@container hcell (max-width: 64px) {
    .mcs.one .mc b { font-size: calc(17px * var(--fs, 1)); }
}

/* The row of cells above a chart, by its own width: a full "100" is not cut in a narrow tile. */
.mcs:not(.one) { container: hcells / inline-size; }
@container hcells (max-width: 320px) {
    .mcs:not(.one) .mc { padding: 0 3px; }
    .mcs:not(.one) .mc b { font-size: calc(22px * var(--fs, 1)); }
}
@container hcells (max-width: 250px) {
    .mcs:not(.one) .mc b { font-size: calc(19px * var(--fs, 1)); }
}

/* A tile one column wide has no room for the two speeds side by side: one over the other, each as large as the width allows. */
@container (max-width: 190px) {
    .nethead { flex-direction: column; align-items: center; gap: 6px; padding-inline: 6px; }
    .nethead b { font-size: clamp(11px, calc((100cqw - 44px) / 1.75), calc(22px * var(--fs, 1))); }
}

/* Narrow tiles: smaller figures. */
@container (max-width: 260px) {
    .mc b { font-size: calc(22px * var(--fs, 1)); }
    .corehead, .nethead { gap: 16px; }
    .nethead b, .corehead b { font-size: calc(22px * var(--fs, 1)); }
    .dk { grid-template-columns: minmax(0, 64px) minmax(0, 1fr) auto; gap: 8px; }
    .dkv { font-size: calc(18px * var(--fs, 1)); }
}

/* Arriving: the lines draw themselves and the rings and bars fill, once, when the tile comes on the board. */
:host([data-enter]) .hv path.draw { stroke-dasharray: 3000; stroke-dashoffset: 3000; animation: draw 1.4s cubic-bezier(.16, 1, .3, 1) .15s forwards; }
@keyframes draw { to { stroke-dashoffset: 0; } }
:host([data-enter]) .gauge .arc { animation: fill 1.2s cubic-bezier(.16, 1, .3, 1) both; }
@keyframes fill { from { stroke-dasharray: 0 var(--c); } }
:host([data-enter]) .core i { animation: rise .9s cubic-bezier(.16, 1, .3, 1) both; }
@keyframes rise { from { transform: scaleY(0); } }
@media (prefers-reduced-motion: reduce) {
    :host([data-enter]) .hv path.draw, :host([data-enter]) .gauge .arc, :host([data-enter]) .core i, .nowdot::after, .foot .dot.live::after { animation: none; stroke-dashoffset: 0; }
}
`;
