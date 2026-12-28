import { escapeHtml as e, safeUrl } from '../../services/escape';
import { splitUnit } from '../../services/dockerWidget';
import { byteParts } from '../shell/bytes';
import { FALLBACK_ICON } from '../shell/rows';
import { infraHtml, type InfraControl, type InfraRow, type InfraValue } from '../shell/infraView';
import type { Action, Chart, Kind, KPI, List, Poster, Row, RowValue, Runs, Schema, Series, Status, Table, View } from './serviceTypes';
import { figureHtml, fitted, H, said, segments, W, type Shape } from '../shell/figure';
import { falling } from '../shell/limits';
import { curve } from '../shell/lines';

/**
 * How a service widget draws a reading. Pure: the widget hands in the reading,
 * the service's schema, the size of its tile and the words, and gets markup
 * back, so every service is drawn the same way and a test can look at it.
 *
 * Three sizes, as the approved design has them: a one-row tile keeps the two
 * first figures; a mid tile adds a chart and the foot with its buttons; a tile
 * of at least four by three shows everything the reading brings.
 */

export interface Words {
    t(key: string, params?: Record<string, string>): string;
    /** A number in the reader's language, with this many decimals. */
    num(value: number, decimals?: number): string;
    /** A time of day ("15:42"). */
    clock(ms: number): string;
    /** A short day name ("Wed"). */
    day(ms: number): string;
    /** A day with its date ("Wed 9 Dec"). */
    date(ms: number): string;
    /** A day with its month alone ("9 Dec"), where a chart of weeks is drawn. */
    dayMonth?(ms: number, year?: boolean): string;
    /** A span of time named ("42 min"). */
    span(seconds: number): string;
}

export type Tier = 'mini' | 'mid' | 'full';

export function tierOf(w: number, h: number): Tier {
    if (h <= 1) return 'mini';
    return w >= 4 && h >= 3 ? 'full' : 'mid';
}

/** Everything about where and for whom the reading is drawn. */
export interface Frame {
    w: number;
    h: number;
    /** The account may press the service's buttons. */
    canAct: boolean;
    /** What its owner chose to show. */
    shows(option: string): boolean;
    now: number;
    /** An action under way, and since when. */
    busy?: { action: string; since: number; on?: string } | null;
    /** The menu that is open: an action's id, or MORE for the toggles. */
    open?: string | null;
    shape?: Shape;
}

/** The "⋯" button's id: the menu of switches. */
export const MORE = 'more';

/** Rain is blue until its owner gives it the second colour. */
const TONE_COLOUR: Record<string, string> = {
    accent: 'var(--accent)', ok: 'var(--ok)', rain: 'var(--second, #60a5fa)',
    // A machine's readings, each in the colour it has in every view of Server Health.
    cpu: 'var(--accent)', ram: 'var(--second, var(--series-2))', temp: 'var(--series-3)', rx: 'var(--series-4)', tx: 'var(--second, var(--series-2))',
    // The weather's: a temperature in the warm of its curve, the wind in the colour of its compass.
    warm: 'var(--warm-text)', wind: 'var(--series-4)', gust: 'var(--series-4)',
};
/** The series that is not the main one: a quiet grey, or the colour its owner chose. */
const MUTED = 'var(--second, #6b7280)';

const colour = (tone?: string) => TONE_COLOUR[tone || ''] || MUTED;

function figure(v: number | null | undefined, words: Words, decimals?: number): string {
    return typeof v === 'number' && Number.isFinite(v) ? words.num(v, decimals) : '—';
}

/** A value as it is written, by what it is, with its unit apart. */
export function measured(v: number | null | undefined, kind: Kind | undefined, words: Words, now: number, decimals = 0): { text: string; unit: string } {
    if (typeof v !== 'number' || !Number.isFinite(v)) return { text: '—', unit: '' };
    const span = (seconds: number) => {
        const [text, unit] = splitUnit(words.span(Math.max(0, seconds)));
        return { text, unit: unit ?? '' };
    };
    switch (kind) {
        case 'since': return span((now - v) / 1000);
        case 'until': return span((v - now) / 1000);
        case 'span': return span(v);
        case 'minutes': return { text: words.num(Math.floor(v / 60)), unit: splitUnit(words.span(60))[1] ?? '' };
        case 'bytes': return byteParts(v, words.num);
        case 'percent': return { text: words.num(v, decimals), unit: '%' };
        case 'moment': return { text: `${words.day(v)} ${words.clock(v)}`, unit: '' };
        case 'day': return { text: words.day(v), unit: '' };
        // The year is said when it is not this one.
        case 'date': return { text: (words.dayMonth ?? words.date)(v, new Date(v).getFullYear() !== new Date(now).getFullYear()), unit: '' };
        case 'times': return { text: words.num(v, 1), unit: '×' };
        default: return { text: words.num(v, decimals), unit: '' };
    }
}

/** The same in one piece: "4.7 GB", "71%". */
function inOne(v: number | null | undefined, kind: Kind | undefined, words: Words, now: number, decimals = 0): string {
    const { text, unit } = measured(v, kind, words, now, decimals);
    return !unit ? text : unit === '%' || unit === '×' ? `${text}${unit}` : `${text} ${unit}`;
}

/** A moment that was, as the foot says it: "3 h ago". */
function agoText(ms: number, words: Words, now: number): string {
    const ago = (now - ms) / 1000;
    return ago < 60 ? words.t('widget.service.just_now') : words.t('widget.service.ago', { time: words.span(ago) });
}

/* ------------------------------------------------------------------ figures */

function arrowHtml(arrow?: string): string {
    if (arrow === 'down') return '<span class="arrow-dn">↓</span> ';
    if (arrow === 'up') return '<span class="arrow-up">↑</span> ';
    return '';
}

/** What a figure says, with its unit apart. */
function kpiParts(k: KPI, words: Words, now: number): { text: string; unit: string } {
    if (k.text) return { text: words.t(k.text), unit: '' };
    const { text, unit } = measured(k.value, k.kind, words, now, k.decimals);
    if (k.value === null) return { text, unit };
    return { text: typeof k.of === 'number' ? `${text}/${words.num(k.of)}` : text, unit: k.unit ?? unit };
}

export function kpiHtml(k: KPI, words: Words, shape?: Shape, past?: (number | null)[], now = Date.now()): string {
    const { text, unit } = kpiParts(k, words, now);
    return figureHtml({
        label: `${arrowHtml(k.arrow)}${e(words.t(k.label))}`,
        value: `${e(text)}${unit ? `<small>${e(unit)}</small>` : ''}`,
        tone: k.tone === 'accent' ? 'acc' : '',
        share: typeof k.share === 'number' ? k.share * 100 : undefined,
        bar: true,
        past,
    }, shape);
}

/** How many figures a tile keeps: two in one row, then one a column, three at least and six at most. */
export function kpiCount(frame: Pick<Frame, 'w' | 'h'>, available: number): number {
    if (tierOf(frame.w, frame.h) === 'mini') return Math.min(2, available);
    return Math.min(available, Math.max(3, frame.w), 6);
}

/* ------------------------------------------------------------------- charts */

/** The ways a chart can be drawn: what its owner chose, or the one its readings ask for. */
const drawnAs = (c: Chart) => c.as || (c.kind === 'lines' ? 'line' : 'bars');
/** Whether each reading has a slice of the width to itself, and not a point on the edges and between. */
export const inColumns = (c: Chart): boolean => ['bars', 'steps', 'heat'].includes(drawnAs(c));

/** A chart as the owner of the widget wants it drawn. */
export const shaped = (c: Chart, shape?: Pick<Shape, 'chart'>): Chart => (shape?.chart ? { ...c, as: shape.chart } : c);

const width = (c: Chart): number => Math.max(c.times.length, ...c.series.map(s => s.points.length), 1);
const top = (values: number[]): number => Math.max(1, ...values);

/** Bars stand on zero, so one twice as tall is twice as much; below it they hang. */
function barsSvg(c: Chart): string {
    const n = width(c);
    const values = c.series.flatMap(s => said(s.points));
    const max = top(values);
    const min = Math.min(0, ...values);
    const ground = H + (min / (max - min)) * (H - 2);
    const gw = W / n;
    const bw = gw * 0.7;
    let out = '';
    const bars = (s: Series, cls: string) => s.points.forEach((v, i) => {
        if (typeof v !== 'number' || v === 0) return;
        const h = (Math.abs(v) / (max - min)) * (H - 2);
        out += `<rect class="${cls}" x="${(i * gw + (gw - bw) / 2).toFixed(2)}" y="${(v > 0 ? ground - h : ground).toFixed(2)}" `
            + `width="${bw.toFixed(2)}" height="${h.toFixed(2)}" rx="1" style="fill:${colour(s.tone)}"/>`;
    });
    if (c.kind !== 'lines') c.series.forEach((s, si) => bars(s, si === 0 && !s.tone ? 's-mut' : 's'));
    else {
        // Lines drawn as bars share their columns: the tallest goes behind, and faint.
        const order = [...c.series].sort((a, b) => top(said(b.points)) - top(said(a.points)));
        order.forEach((s, i) => bars(s, order.length > 1 && i === 0 ? 's-mut' : 's'));
    }
    return out;
}

/** Between which values a line is drawn: from zero, or between its lowest and its highest. */
function scale(c: Chart, values: number[]): [number, number] {
    // A red line its owner asked for is on the chart, however far below it the readings are.
    const red = c.limit?.[1];
    const all = red !== undefined && values.length && POINTED.includes(drawnAs(c)) ? [...values, red] : values;
    if (c.fit && all.length) return fitted(all);
    return [Math.min(0, ...all), top(all) * 1.05];
}

function linesSvg(c: Chart, smooth: boolean): string {
    const [min, max] = scale(c, c.series.flatMap(s => said(s.points)));
    const as = drawnAs(c);
    const count = width(c);
    let fill = '';
    let lines = '';
    c.series.forEach((s, si) => {
        const paint = `style="stroke:${colour(s.tone)}"`;
        for (const seg of segments(s.points, min, max, count)) {
            if (as === 'dots') {
                // A line of no length with round ends: a point that stays round however the chart is stretched.
                lines += seg.map(p => `<polyline class="dotted" points="${p} ${p}" ${paint}/>`).join('');
                continue;
            }
            // Bending through three readings or more; two make a straight line whichever way.
            const bend = smooth && seg.length > 2 ? curve(seg.map(p => p.split(',').map(Number) as [number, number])) : '';
            const x0 = seg[0].split(',')[0];
            const x1 = seg[seg.length - 1].split(',')[0];
            // The first series is filled under, faintly: the reading that matters most.
            if ((si === 0 || as === 'area') && seg.length > 1) {
                const area = `class="area${as === 'area' ? ' full' : ''}" style="fill:${colour(s.tone)}"`;
                fill += bend ? `<path ${area} d="${bend} L${x1},${H} L${x0},${H} Z"/>` : `<polyline ${area} points="${x0},${H} ${seg.join(' ')} ${x1},${H}"/>`;
            }
            lines += bend ? `<path class="line" d="${bend}" ${paint}/>` : `<polyline class="line" points="${seg.join(' ')}" ${paint}/>`;
        }
    });
    return fill + lines;
}

/** The ways of drawing a chart whose readings are points up a scale, where a value has a height. */
const POINTED = ['line', 'area', 'steps', 'dots'];

/** Where a value stands up a chart drawn as points, as a share of its height from the top. */
const heightIn = (v: number, min: number, max: number) => ((H - 2 - ((v - min) / (max - min)) * (H - 6)) / H) * 100;

/** Where its first series turns red: a dashed line across, with a faint band on the side that is too much. */
function thresholdSvg(c: Chart): string {
    const red = c.limit?.[1];
    if (!c.limit || red === undefined || !POINTED.includes(drawnAs(c)) || !c.series.some(s => said(s.points).length)) return '';
    const [min, max] = scale(c, c.series.flatMap(s => said(s.points)));
    const y = (heightIn(red, min, max) / 100) * H;
    const [from, to] = falling(c.limit) ? [y, H] : [0, y];
    return `<rect class="hot" x="0" y="${from.toFixed(1)}" width="${W}" height="${(to - from).toFixed(1)}"/>`
        + `<line class="thr" x1="0" x2="${W}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
}

/** The highest and the lowest reading of the first series, each with a point and its value. */
function extremesHtml(c: Chart, words: Words): string {
    const s = c.series[0];
    if (!s || !POINTED.includes(drawnAs(c))) return '';
    const values = said(s.points);
    if (values.length < 2) return '';
    const hi = Math.max(...values);
    const lo = Math.min(...values);
    if (hi === lo) return '';
    const [min, max] = scale(c, c.series.flatMap(x => said(x.points)));
    const n = width(c);
    const at = (v: number, cls: string) => {
        const i = s.points.indexOf(v);
        const x = inColumns(c) ? ((i + 0.5) / n) * 100 : (i / Math.max(n - 1, 1)) * 100;
        const side = x < 12 ? ' start' : x > 88 ? ' end' : '';
        return `<span class="ext ${cls}${side}" style="left:${x.toFixed(2)}%;top:${heightIn(v, min, max).toFixed(2)}%;--c:${colour(s.tone)}">`
            + `<b dir="ltr">${pointValue(v, s.unit, words)}</b></span>`;
    };
    return at(hi, 'hi') + at(lo, 'lo');
}

/** A line that stays at each reading until the next one. */
function stepsSvg(c: Chart): string {
    const [min, max] = scale(c, c.series.flatMap(s => said(s.points)));
    const n = width(c);
    const y = (v: number) => (H - 2 - ((v - min) / (max - min)) * (H - 6)).toFixed(1);
    return c.series.map(s => {
        const runs: string[][] = [[]];
        s.points.forEach((v, i) => {
            if (typeof v !== 'number') runs.push([]);
            else runs[runs.length - 1].push(`${((i / n) * W).toFixed(1)},${y(v)} ${(((i + 1) / n) * W).toFixed(1)},${y(v)}`);
        });
        return runs.filter(r => r.length).map(r => `<polyline class="line" points="${r.join(' ')}" style="stroke:${colour(s.tone)}"/>`).join('');
    }).join('');
}

/** A row of squares a series: the more, the stronger. Each is read on its own scale. */
function heatSvg(c: Chart): string {
    const n = width(c);
    const gw = W / n;
    const rh = H / Math.max(c.series.length, 1);
    // Many narrow ones are drawn together: a gap a hair wide comes and goes as it is stretched.
    const gap = n > 40 ? 0 : 0.07;
    return c.series.map((s, si) => {
        const [min, max] = scale(c, said(s.points));
        return s.points.map((v, i) => (typeof v !== 'number' ? ''
            : `<rect x="${(i * gw + gw * gap).toFixed(2)}" y="${(si * rh + (si ? 1.5 : 0)).toFixed(2)}" width="${(gw * (1 - 2 * gap)).toFixed(2)}" height="${(rh - (c.series.length > 1 ? 1.5 : 0)).toFixed(2)}" ${gap ? ' rx="1"' : ' shape-rendering="crispEdges"'}`
                + ` style="fill:${colour(s.tone)};opacity:${(0.12 + 0.88 * ((v - min) / (max - min))).toFixed(2)}"/>`)).join('');
    }).join('');
}

/** A share behind the chart, from 0 to 100 whatever the rest: a bar a reading, where the pointer reads it. */
function underSvg(c: Chart): string {
    const u = c.under;
    if (!u || drawnAs(c) === 'heat') return '';
    const n = width(c);
    const columns = inColumns(c);
    const gw = W / (columns ? n : Math.max(n - 1, 1));
    return u.points.map((v, i) => {
        if (typeof v !== 'number' || v <= 0) return '';
        const h = (Math.min(v, 100) / 100) * (H - 2);
        const mid = columns ? (i + 0.5) * gw : i * gw;
        return `<rect class="under" x="${(mid - gw * 0.35).toFixed(2)}" y="${(H - h).toFixed(2)}" width="${(gw * 0.7).toFixed(2)}" height="${h.toFixed(2)}" rx="1" style="fill:${colour(u.tone)}"/>`;
    }).join('');
}

/** Labels under a chart: five times of day over a day, one a day over a week, and five dates over more. */
export function axisLabels(times: number[], words: Words, ahead = false): string[] {
    if (times.length < 2) return [];
    const first = times[0];
    const span = times[times.length - 1] - first;
    const days = span > 36 * 3600_000;
    const last = times[times.length - 1];
    // One label a day, counted back from today, so no day is skipped; past a week they would not be under their day.
    const weeks = span > 7.5 * 86400_000;
    const count = days && !weeks ? Math.min(7, Math.max(2, Math.floor(span / 86400_000) + 1)) : 5;
    return Array.from({ length: count }, (_, i) => {
        if (ahead && !days) return i === 0 ? words.t('widget.service.now') : words.clock(first + (span * i) / (count - 1));
        if (i === count - 1) return words.t(days ? 'widget.service.today' : 'widget.service.now');
        if (weeks) return (words.dayMonth ?? words.date)(first + (span * i) / (count - 1));
        return days ? words.day(last - (count - 1 - i) * 86400_000) : words.clock(first + (span * i) / (count - 1));
    });
}

/**
 * The reading under a point of a chart, from 0 (its left edge) to 1 (its right):
 * which column it is, and where that column's middle is, on the same scale. A bar
 * owns its slice of the width; a line's points sit on the edges and between.
 * The drawing runs left to right in every language, as time does on its axis.
 */
export function chartPointAt(c: Chart, fraction: number): { index: number; x: number } {
    const n = width(c);
    const f = Math.min(Math.max(Number.isFinite(fraction) ? fraction : 0, 0), 1);
    if (!inColumns(c)) {
        if (n < 2) return { index: 0, x: 0 };
        const index = Math.round(f * (n - 1));
        return { index, x: index / (n - 1) };
    }
    const index = Math.min(n - 1, Math.floor(f * n));
    return { index, x: (index + 0.5) / n };
}

/** When a column of a chart was: an hour as its span, a day as its date, a test as its date and time. */
export function chartWhen(c: Chart, index: number, words: Words): string {
    const t = c.times[index];
    if (typeof t !== 'number') return '';
    const step = c.times.length > 1 ? c.times[1] - c.times[0] : 0;
    if (c.kind !== 'lines' && step > 0 && step < 20 * 3600_000) return `${words.clock(t)}–${words.clock(t + step)}`;
    if (c.kind !== 'lines' && step > 0) return words.date(t);
    return `${words.date(t)} ${words.clock(t)}`;
}

/** A value pointed at, as the figures write it: whole when it is, one decimal under a hundred. */
export function pointValue(v: number | null | undefined, unit: string | undefined, words: Words): string {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    const decimals = Number.isInteger(v) || Math.abs(v) >= 100 ? 0 : 1;
    return `${words.num(v, decimals)}${unit ? ` ${e(unit)}` : ''}`;
}

/** What the tip over a chart says for one column: when, then each series with its colour and value. */
export function chartTipHtml(c: Chart, index: number, words: Words): string {
    const when = chartWhen(c, index, words);
    const rows = [...c.series, ...(c.under ? [c.under] : [])].map(s => `<div class="tt-row"><span class="k" style="--c:${colour(s.tone)}"></span>`
        // A figure reads left to right in every language: its unit stays after it.
        + `<span>${e(words.t(s.label))}</span><b dir="ltr">${pointValue(s.points[index], s.unit, words)}</b></div>`).join('');
    return `${when ? `<div class="tt-when" dir="auto">${e(when)}</div>` : ''}${rows}`;
}

export function chartHtml(chart: Chart, words: Words, withAxis: boolean, shape?: Shape): string {
    // Its limits are drawn, and reach into its scale, only where its owner asked for the line.
    const c = shape?.threshold === 'on' ? shaped(chart, shape) : { ...shaped(chart, shape), limit: undefined };
    const as = drawnAs(c);
    const legend = [...c.series, ...(c.under ? [c.under] : [])].map(s => `<span class="lg" dir="auto" style="--c:${colour(s.tone)}">${e(words.t(s.label))}</span>`).join('');
    const marks = thresholdSvg(c);
    const svg = underSvg(c) + marks + (as === 'bars' ? barsSvg(c) : as === 'steps' ? stepsSvg(c) : as === 'heat' ? heatSvg(c) : linesSvg(c, shape?.smooth === 'on'));
    const axis = withAxis ? axisLabels(c.times, words, c.ahead) : [];
    // The plot carries the line that follows the pointer and the tip it opens; the widget moves them.
    return `<div class="chart"><div class="head"><span>${e(words.t(c.title))}</span><span>${legend}</span></div>`
        // It takes the keyboard too: the arrows walk the readings and the tip is read aloud (see bindChartKeys).
        + `<div class="plot" data-chart="${e(c.key)}" data-own="${drawnAs(chart)}"${chart.limit ? ' data-limit' : ''} tabindex="0" role="group" aria-label="${e(words.t(c.title))}">`
        + `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${svg}</svg>${shape?.extremes ? extremesHtml(c, words) : ''}`
        + `<i class="cur"></i><div class="tip" role="tooltip"></div></div>`
        + (axis.length ? `<div class="axis">${axis.map(a => `<span>${e(a)}</span>`).join('')}</div>` : '')
        + '</div>';
}

/* -------------------------------------------------------- lists and tables */

export function listHtml(l: List, words: Words): string {
    const top = l.max ?? Math.max(1, ...l.items.map(i => i.value));
    const bar = l.tone === 'bad' ? '' : ' style="--c:#9ca3af"';
    const rows = l.items.map(i => `<li><span title="${e(i.label)}">${e(i.label)}</span><b>${l.kind ? e(inOne(i.value, l.kind, words, Date.now())) : words.num(i.value)}</b>`
        + `<span class="bar"${bar}><i style="width:${((i.value / top) * 100).toFixed(1)}%"></i></span></li>`).join('');
    return `<div class="lst"><h4>${e(words.t(l.title))}</h4><ol>${rows}</ol></div>`;
}

export function tableHtml(t: Table, words: Words, now = Date.now()): string {
    const head = `<span class="h"></span>${t.columns.map(c => `<span class="h">${e(words.t(c))}</span>`).join('')}`;
    const rows = t.rows.map(r => `<span class="r">${e(words.t(r.label))}${r.unit ? ` ${e(r.unit)}` : ''}</span>`
        + r.values.map((v, i) => `<span>${t.kinds ? e(inOne(v, t.kinds[i], words, now, r.decimals)) : figure(v, words, r.decimals)}</span>`).join('')).join('');
    return `<div class="minmax" style="grid-template-columns:auto repeat(${t.columns.length},1fr)">${head}${rows}</div>`;
}

export function runsHtml(r: Runs, words: Words): string {
    const tally = `${words.num(r.total)} · ${e(words.t('widget.service.failed'))}: ${words.num(r.failed)}`;
    return `<div class="chart runs-head"><div class="head"><span>${e(words.t(r.title))}</span><span>${tally}</span></div></div>`
        + `<div class="runs">${r.marks.map(ok => `<i${ok ? '' : ' class="f"'}></i>`).join('')}</div>`;
}

/* --------------------------------------------------------------------- foot */

/** The words of the foot: the state, when it comes back or when it last happened, and its facts. */
export function statusText(s: Status, now: number, words: Words): string {
    const parts: string[] = [];
    if (s.text) parts.push(words.t(s.text, s.name ? { name: s.name } : undefined));
    if (s.until && s.until > now) {
        parts.push(words.t('widget.service.back_in', { time: words.span(Math.max(60, (s.until - now) / 1000)) }));
    }
    if (s.at) {
        parts.push(agoText(s.at, words, now));
    }
    for (const f of s.facts ?? []) parts.push(`${words.t(f.label)}: ${inOne(f.value, f.kind, words, now)}`);
    return parts.join(' · ');
}

/** The switch every service has for the whole foot, beside the options of its own. */
export const FOOT = 'foot';

/** The buttons a reading allows, as its owner chose to show them: the ones in the foot and the switches. */
export function visibleActions(view: View, schema: Schema, frame: Frame): { buttons: Action[]; toggles: Action[] } {
    if (!frame.canAct || !frame.shows(FOOT) || tierOf(frame.w, frame.h) === 'mini') return { buttons: [], toggles: [] };
    const now = new Set(view.actions ?? []);
    const wanted = (schema.actions ?? []).filter(a => now.has(a.id) && (!a.option || frame.shows(a.option)));
    return { buttons: wanted.filter(a => !a.toggle), toggles: wanted.filter(a => a.toggle) };
}

const ICONS: Record<string, string> = {
    pause: '<svg viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><rect x="1.5" y="1" width="2.4" height="8" rx=".6"/><rect x="6.1" y="1" width="2.4" height="8" rx=".6"/></svg>',
    play: '<svg viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M2 1.2v7.6L8.6 5z"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
};

function buttonHtml(a: Action, frame: Frame, words: Words): string {
    const menu = !!a.choices?.length;
    const cls = ['act', a.accent ? 'acc' : '', frame.busy ? 'dis' : '', frame.open === a.id ? 'open' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="${cls}" data-act="${e(a.id)}"${frame.busy ? ' disabled' : ''}`
        + (menu ? ` aria-haspopup="menu" aria-expanded="${frame.open === a.id}"` : '')
        + `>${ICONS[a.icon || ''] || ''}${e(words.t(a.label))}${menu ? '<span aria-hidden="true"> ▾</span>' : ''}</button>`;
}

export function footHtml(view: View, schema: Schema, frame: Frame, words: Words): string {
    const full = tierOf(frame.w, frame.h) === 'full';
    const busy = frame.busy ? (schema.actions ?? []).find(a => a.id === frame.busy!.action) : undefined;
    const tone = view.status.tone === 'warn' ? ' warn' : '';
    const lead = busy
        ? `<span class="spin"></span><span class="st">${e(words.t(busy.busy || busy.label))} ${e(words.span(Math.max(1, (frame.now - frame.busy!.since) / 1000)))}</span>`
        // The service is busy on its own (a test it started): the same spinner, without a count.
        : `${view.status.tone === 'busy' ? '<span class="spin"></span>' : `<span class="dot${tone}"></span>`}<span class="st">${e(statusText(view.status, frame.now, words))}</span>`;
    const { buttons, toggles } = visibleActions(view, schema, frame);
    const more = toggles.length
        ? `<button type="button" class="act ico${frame.open === MORE ? ' open' : ''}${frame.busy ? ' dis' : ''}" data-act="${MORE}"`
          + ` aria-haspopup="menu" aria-expanded="${frame.open === MORE}" title="${e(words.t('widget.service.more'))}"`
          + ` aria-label="${e(words.t('widget.service.more'))}"${frame.busy ? ' disabled' : ''}>⋯</button>`
        : '';
    const link = full && view.link ? `<a href="${safeUrl(view.link)}" target="_blank" rel="noopener noreferrer">${e(words.t('widget.service.open'))}</a>` : '';
    return `<div class="foot">${lead}<span class="sp"></span>${full && view.note ? `<span class="note">${e(view.note)}</span>` : ''}`
        + `${buttons.map(a => buttonHtml(a, frame, words)).join('')}${more}${link}</div>`;
}

/* --------------------------------------------------------------------- menus */

/** The menu an open button shows: an action's choices, or the switches. Empty when nothing is open. */
export function menuHtml(view: View, schema: Schema, frame: Frame, words: Words): string {
    if (!frame.open || frame.busy) return '';
    const { buttons, toggles } = visibleActions(view, schema, frame);
    if (frame.open === MORE) {
        if (!toggles.length) return '';
        const rows = toggles.map(a => {
            const on = !!view.toggles?.[a.id];
            return `<button type="button" role="menuitemcheckbox" aria-checked="${on}" data-act="${e(a.id)}" data-value="${on ? 'off' : 'on'}">`
                + `${e(words.t(a.label))}<span class="sw${on ? ' on' : ''}"></span></button>`;
        }).join('');
        return `<div class="menu" role="menu" data-menu="${MORE}" style="min-width:210px">`
            + `${schema.toggles_title ? `<h5>${e(words.t(schema.toggles_title))}</h5>` : ''}${rows}</div>`;
    }
    const a = buttons.find(b => b.id === frame.open);
    if (!a?.choices?.length) return '';
    const narrow = a.choices.filter(c => !c.wide);
    const wide = a.choices.filter(c => c.wide);
    const item = (c: { value: string; label: string }, cls = '') =>
        `<button type="button" role="menuitem"${cls ? ` class="${cls}"` : ''} data-act="${e(a.id)}" data-value="${e(c.value)}">${e(words.t(c.label))}</button>`;
    return `<div class="menu${narrow.length > 4 ? ' g2' : ''}" role="menu" data-menu="${e(a.id)}">`
        + `${a.menu ? `<h5>${e(words.t(a.menu))}</h5>` : ''}${narrow.map(c => item(c)).join('')}`
        + `${wide.length ? `<hr>${wide.map(c => item(c, 'full')).join('')}` : ''}</div>`;
}

/* ---------------------------------------------------------------------- body */

const ROW_TONES: Record<string, InfraRow['tone']> = { ok: 'g', warn: 'w', bad: 'r' };

/** What one value of a row says. A column is laid out for figures, left to right: words keep their own way in it. */
export function rowText(v: RowValue, words: Words, now: number): string {
    const own = (text: string) => `\u2068${text}\u2069`;
    const one = (value: number) => inOne(value, v.kind, words, now, v.decimals);
    let said = '';
    if (typeof v.value === 'number') {
        if (typeof v.of === 'number') said = `${measured(v.value, v.kind, words, now).text} / ${one(v.kind === 'minutes' ? Math.max(60, v.of) : v.of)}`;
        else if (v.kind === 'since') said = agoText(v.value, words, now);
        else said = typeof v.to === 'number' ? `${one(v.value)} → ${one(v.to)}` : one(v.value);
        if (v.unit) said += v.unit === '%' ? '%' : ` ${v.unit}`;
    }
    if (!v.text) return !said ? '—' : ['since', 'until', 'span', 'moment', 'day', 'date'].includes(v.kind ?? '') ? own(said) : said;
    return own(words.t(v.text, said ? { time: said } : undefined));
}

/** What a row offers to whoever may act: nobody else is shown it. */
export function rowAction(r: Row, schema: Schema, frame: Pick<Frame, 'canAct'>): Action | undefined {
    return r.act && frame.canAct ? (schema.actions ?? []).find(a => a.row && a.id === r.act!.id) : undefined;
}

function rowControl(r: Row, schema: Schema, frame: Frame, words: Words): InfraControl | undefined {
    const a = rowAction(r, schema, frame);
    return a && { id: a.id, on: r.act!.on, is: r.act!.is, label: words.t(a.label), icon: ICONS[a.icon || ''], off: !!frame.busy, busy: !!frame.busy && frame.busy.on === r.act!.on };
}

/** A reading made of rows, drawn as the machines of the Proxmox widget and the containers of Docker's are. */
function rowsHtml(view: View, schema: Schema, frame: Frame, words: Words): string {
    const mini = tierOf(frame.w, frame.h) === 'mini';
    const row = (r: Row): InfraRow => {
        const values: InfraValue[] = (r.values ?? []).map(v => ({ text: rowText(v, words, frame.now), title: words.t(v.title), bad: v.bad }));
        const note = r.note && rowText(r.note, words, frame.now);
        return {
            sel: '', face: pictureSrc(r.face), actions: [], control: rowControl(r, schema, frame, words),
            group: r.group && words.t(r.group), groupNote: r.group_note && rowText(r.group_note, words, frame.now),
            bar: typeof r.progress === 'number' ? { pct: r.progress, title: inOne(Math.round(r.progress), 'percent', words, frame.now), along: true } : undefined,
            name: r.label ? words.t(r.label, { name: r.name ?? '' }) : r.name ?? '', before: r.before, after: [r.after, r.mark && words.t(r.mark)].filter(Boolean).join(' · '),
            tone: ROW_TONES[r.tone] ?? 'o', said: note ?? values[0]?.text ?? '', values, note,
        };
    };
    return infraHtml({
        figures: (view.kpis ?? []).filter(k => !k.mini || mini).map(k => {
            const { text, unit } = kpiParts(k, words, frame.now);
            const pct = typeof k.share === 'number' ? k.share * 100 : undefined;
            return { label: words.t(k.label), value: text, unit, pct, key: pct === undefined ? undefined : k.key, accent: k.tone === 'accent' };
        }),
        nodes: [], rows: (view.rows ?? []).map(row), views: ['grid'], foot: null, buttons: [], link: false,
        footer: frame.shows(FOOT) ? footHtml(view, schema, frame, words) : '',
    }, { w: frame.w, h: frame.h, open: null, busy: null, shape: frame.shape, t: words.t })
        + (mini ? '' : menuHtml(view, schema, frame, words));
}

/** The list columns beside the chart of a full tile: two from six columns, one below. */
function listColumns(w: number): number {
    return w >= 6 ? 2 : 1;
}

/** Where a picture is, for its src: this server's own route, or one the demo carries inside it. Nothing else is drawn. */
export function pictureSrc(image: string | undefined): string {
    return image && (image.startsWith('/api/service/picture/') || image.startsWith('data:image/')) ? e(image) : '';
}

/** A picture that did not come: its title in its place on a wall, the arrow of the ones without in a row. */
export function pictureMissing(img: HTMLElement): void {
    const wall = img.closest('.pic');
    if (wall) wall.innerHTML = `<span>${e(img.getAttribute('alt') || '')}</span>`;
    else if (img.closest('.ic')) img.outerHTML = FALLBACK_ICON;
}

/** Things shown by their picture: one line of them in a tile of two rows, and one more for each two after. */
function postersHtml(posters: Poster[], view: View, schema: Schema, frame: Frame, words: Words): string {
    // What is said under a picture: its caption, how long ago it was or what it says, or both.
    const under = (p: Poster): string[] => [p.caption ?? '', p.says ? rowText(p.says, words, frame.now) : p.at ? agoText(p.at, words, frame.now) : ''].filter(Boolean);
    const said = Math.max(0, ...posters.map(p => under(p).length));
    const one = (p: Poster) => {
        const inner = `<span class="pic">${pictureSrc(p.image) ? `<img src="${pictureSrc(p.image)}" alt="${e(p.title)}" loading="lazy">` : `<span>${e(p.title)}</span>`}</span>`
            + under(p).map((line, i) => (i ? `<small>${e(line)}</small>` : `<b><bdi>${e(line)}</bdi></b>`)).join('');
        return p.link ? `<a class="po" href="${safeUrl(p.link)}" target="_blank" rel="noopener noreferrer" title="${e(p.title)}">${inner}</a>`
            : `<div class="po" title="${e(p.title)}">${inner}</div>`;
    };
    const lines = Math.max(1, Math.floor((frame.h + 1) / 2));
    const cap = said ? `calc(5px + ${said * 15}px * var(--fs, 1))` : '0px';
    const foot = frame.shows(FOOT) ? footHtml(view, schema, frame, words) : '';
    return `<div class="w"><div class="posters${view.square ? ' sq' : ''}" style="--lines:${lines};--cap:${cap}"><div>${posters.map(one).join('')}</div></div>${foot}</div>${menuHtml(view, schema, frame, words)}`;
}

export function bodyHtml(view: View, schema: Schema, frame: Frame, words: Words): string {
    if (view.notice) return stateHtml({ title: words.t(view.notice.title), text: words.t(view.notice.text, { name: view.notice.name ?? '' }), error: false });
    if (view.rows) return rowsHtml(view, schema, frame, words);
    if (view.posters && tierOf(frame.w, frame.h) !== 'mini') return postersHtml(view.posters, view, schema, frame, words);
    const tier = tierOf(frame.w, frame.h);
    const fit = (view.kpis ?? []).filter(k => !k.full || tierOf(frame.w, frame.h) === 'full');
    const kpis = fit.slice(0, kpiCount(frame, fit.length));
    const past = new Map((view.charts?.[0]?.series ?? []).filter(s => s.of).map(s => [s.of, s.points]));
    const figures = kpis.map(k => kpiHtml(k, words, frame.shape, past.get(k.key), frame.now)).join('');
    if (tier === 'mini') return `<div class="w"><div class="mini">${figures}</div></div>`;

    const chart = view.charts?.[0];
    const parts: string[] = [];
    if (kpis.length) parts.push(`<div class="kpis">${figures}</div>`);
    if (tier === 'mid') {
        const middle = chart ? chartHtml(chart, words, false, frame.shape)
            : view.table ? tableHtml(view.table, words, frame.now)
            : view.lists?.[0] ? listHtml(view.lists[0], words) : '';
        if (middle) parts.push(`<div class="sep"></div>${middle}`);
    } else {
        const lists = (view.lists ?? []).slice(0, listColumns(frame.w));
        if (lists.length) {
            const cols = [chart ? '1.3fr' : '', ...lists.map(() => '1fr')].filter(Boolean).join(' ');
            parts.push(`<div class="sep"></div><div class="cols" style="grid-template-columns:${cols}">`
                + `${chart ? chartHtml(chart, words, true, frame.shape) : ''}${lists.map(l => listHtml(l, words)).join('')}</div>`);
        } else if (chart) {
            parts.push(`<div class="sep"></div>${chartHtml(chart, words, true, frame.shape)}`);
        }
        if (view.table) parts.push(`<div class="sep"></div>${tableHtml(view.table, words, frame.now)}`);
        if (view.runs) parts.push(runsHtml(view.runs, words));
    }
    if (frame.shows(FOOT)) parts.push(footHtml(view, schema, frame, words));
    return `<div class="w">${parts.join('')}</div>${menuHtml(view, schema, frame, words)}`;
}

/* -------------------------------------------------------------------- states */

export interface StateWords { title: string; text: string; error: boolean }

/**
 * What the widget says instead of a reading: the cause and what to do. A
 * service that does not answer says when it was last read; the others point to
 * the settings, where the fix is.
 */
export function stateFor(error: string, words: Words, ctx: { service: string; lastAt?: number; now: number }): StateWords {
    const t = words.t;
    switch (error) {
        case 'setup': return { title: t('widget.service.setup_title'), text: t(ctx.service ? 'widget.service.setup_address' : 'widget.service.setup_text'), error: false };
        case 'loading': return { title: '', text: t('general.loading'), error: false };
        case 'local_network': return { title: t('widget.service.local_title'), text: t('widget.service.local_text'), error: false };
        case 'starting': return { title: t('widget.service.starting_title'), text: t('widget.service.down_retry'), error: false };
        case 'auth_rejected': return { title: t('widget.service.auth_rejected_title'), text: t('widget.service.settings_text'), error: true };
        case 'auth_required': return { title: t('widget.service.auth_required_title'), text: t('widget.service.settings_text'), error: true };
        case 'secret_again': return { title: t('widget.service.auth_required_title'), text: t('error.secret_again'), error: true };
        case 'invalid_url': return { title: t('widget.service.invalid_url_title'), text: t('widget.service.settings_text'), error: true };
        case 'unsupported': return { title: t('widget.service.unsupported_title'), text: t('widget.service.unsupported_text', { service: ctx.service }), error: true };
        default: {
            const text = ctx.lastAt
                ? t('widget.service.down_text', { time: words.span(Math.max(60, (ctx.now - ctx.lastAt) / 1000)) })
                : t('widget.service.down_retry');
            return { title: t('widget.service.down_title'), text, error: true };
        }
    }
}

export function stateHtml(s: StateWords): string {
    return `<div class="w"><div class="state${s.error ? ' err' : ''}">${s.title ? `<b>${e(s.title)}</b>` : ''}${e(s.text)}</div></div>`;
}

/** Why an action did not happen, said after the service's name. */
export function reasonKey(error: string | undefined): string {
    switch (error) {
        case 'refused': return 'widget.service.reason_refused';
        case 'no_change': return 'widget.service.reason_no_change';
        case 'read_only': return 'widget.service.reason_read_only';
        case 'auth_rejected': case 'auth_required': case 'secret_again': return 'widget.service.reason_auth';
        case 'local_network': return 'widget.service.reason_local';
        case 'unreachable': case 'starting': return 'widget.service.reason_down';
        default: return 'widget.service.reason_unknown';
    }
}

/* -------------------------------------------------------------------- menus */

export interface MenuPlace {
    /** Distance from the tile's bottom edge (above) or top edge (below) to the menu, in px. */
    offset: number;
    below: boolean;
    /** Where the point sits, from the menu's left edge, in px: over the middle of the button. */
    arrow: number;
}

/**
 * Where an open menu goes: 8 px over its button, against the tile's end edge,
 * with the point over the button's middle; under it when there is no room
 * above inside what clips the board. Rectangles are the screen's, so the point
 * is measured from the menu's left edge whatever the reading direction.
 */
export function placeMenu(
    tile: { top: number; bottom: number },
    button: { top: number; bottom: number; left: number; width: number },
    menu: { left: number; height: number },
    clip: { top: number; bottom: number },
): MenuPlace {
    const GAP = 8;
    const roomAbove = button.top - clip.top;
    const roomBelow = clip.bottom - button.bottom;
    const below = roomAbove < menu.height + GAP && roomBelow > roomAbove;
    const offset = below ? button.bottom - tile.top + GAP : tile.bottom - button.top + GAP;
    return { offset, below, arrow: button.left + button.width / 2 - menu.left };
}

/** Whether pressing this asks first: what takes something away does, and a switch only when it goes off. */
export function needsConfirm(action: Action, value: string): boolean {
    if (!action.confirm) return false;
    return !action.toggle || value === 'off';
}

/* --------------------------------------------------------------------- spans */

/** The one unit a span is said in, rounded so it never reads "60 min" or "24 h": that is the next unit. */
export function spanUnit(seconds: number): [number, 'second' | 'minute' | 'hour' | 'day'] {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60) return [s, 'second'];
    const m = Math.round(s / 60);
    if (m < 60) return [m, 'minute'];
    const h = Math.round(s / 3600);
    if (h < 24) return [h, 'hour'];
    return [Math.round(s / 86400), 'day'];
}
