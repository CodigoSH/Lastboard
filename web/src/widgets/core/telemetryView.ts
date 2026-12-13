import { escapeHtml as e, safeUrl } from '../../services/escape';
import { chartHtml, tierOf, type Words } from '../service/serviceView.template';
import type { Chart } from '../service/serviceTypes';
import { valueParts } from './apiView';
import { serverLink, telemetrySource } from './remoteTelemetry';
import { telemetryInterval } from './telemetryInterval';
import { figureHtml, type Shape } from '../shell/figure';
import { readLook } from '../../services/widgetLook';
import { levelOf, limitsOf } from './healthLimits';

/**
 * How Server Health is drawn: the figures of a machine, the last hour of the first of them, the programs that use
 * its processor most and a foot that says which machine it is. Pure: the widget hands in its settings, what it
 * read, the size of its tile and the words, and gets markup back.
 */

export interface ProcessUse { name: string; cpu: number }

/**
 * What is read of a machine. Null is a reading that should be there and is not, drawn as a dash; one the machine
 * does not give is absent, and so is its place. The first three always have theirs.
 */
export interface Readings {
    cpu: number | null;
    ram: number | null;
    /** Degrees Celsius. */
    temp: number | null;
    disk?: number | null;
    load?: number | null;
    /** Bytes a second. */
    net_rx?: number | null;
    net_tx?: number | null;
    /** Seconds. */
    uptime?: number;
    host?: string;
    /** Null when the machine does not list them. */
    processes?: ProcessUse[] | null;
    /** Each core's use; null when the machine does not say. */
    cores?: number[] | null;
    /** The load of the last one, five and fifteen minutes. */
    loads?: number[] | null;
    disks?: DiskUse[] | null;
}

/** How full one disk is, in bytes; the share is of what can be written. */
export interface DiskUse { mount: string; device?: string; used: number; size: number; pct: number }

/**
 * One a minute: when (Unix seconds), processor, memory, temperature, and bytes a second in and out. All null when the
 * machine did not answer; the last two are missing from a server of before.
 */
export type HealthPoint = [number, number | null, number | null, number | null, (number | null)?, (number | null)?];

/** The three it has always had, in their order; `metrics` says which are shown. */
export const METRICS = ['cpu', 'ram', 'temp'] as const;
type Metric = (typeof METRICS)[number];

export const TELEMETRY_PARTS = ['disk', 'load', 'net', 'history', 'processes', 'name'] as const;
export type TelemetryPart = (typeof TELEMETRY_PARTS)[number];

/** What a tile with room does not show until it is asked to. */
const OFF: readonly TelemetryPart[] = ['net', 'processes'];

export interface TelemetryConfig {
    widgetId?: string;
    source?: string;
    url?: string;
    link?: string;
    metrics?: string[];
    show?: Record<string, boolean>;
    interval?: number | string;
    /** How it is drawn, and from where each reading is amber and red where its owner said. */
    look?: unknown;
}

export function telemetryShows(c: TelemetryConfig, part: TelemetryPart): boolean {
    const said = c.show?.[part];
    return typeof said === 'boolean' ? said : !OFF.includes(part);
}

export function metricsOf(c: TelemetryConfig): Metric[] {
    const chosen = METRICS.filter(m => Array.isArray(c.metrics) && c.metrics.includes(m));
    return chosen.length ? chosen : [...METRICS];
}

export interface Size { w: number; h: number }

/** One figure a column, and three where the tile has the height to be more than a row of them. */
function columns({ w, h }: Size): number {
    return tierOf(w, h) === 'mini' || w < 2 ? Math.max(1, w) : Math.max(3, w);
}

export const drawsChart = (c: TelemetryConfig, s: Size): boolean => tierOf(s.w, s.h) !== 'mini' && telemetryShows(c, 'history');

/** The last hour is asked for by its chart, and by the small line under each figure. */
export const needsHistory = (c: TelemetryConfig, s: Size): boolean => drawsChart(c, s) || readLook(c).figures === 'spark';

/** Only this machine and Glances list their processes. */
export const drawsProcesses = (c: TelemetryConfig, s: Size): boolean =>
    tierOf(s.w, s.h) === 'full' && telemetryShows(c, 'processes') && ['local', 'glances'].includes(telemetrySource(c.source));

/** What to ask another server for beyond processor, memory and temperature: what this size of tile would show. */
export function wanted(c: TelemetryConfig, s: Size): string {
    const full = tierOf(s.w, s.h) === 'full';
    const room = columns(s) > metricsOf(c).length;
    return [
        ...(['disk', 'load', 'net'] as const).filter(p => room && telemetryShows(c, p)),
        ...(full && telemetryShows(c, 'name') ? ['uptime'] : []),
        ...(drawsProcesses(c, s) ? ['processes'] : []),
    ].join(',');
}

/* ------------------------------------------------------------------ figures */

type Level = '' | 'warn' | 'bad';

const level = (v: number, warn: number, bad: number): Level => levelOf(v, [warn, bad]);

export interface TelemetryFrame extends Size {
    /** Degrees Fahrenheit. */
    imperial: boolean;
    /** Why there are no readings, when the machine does not answer. */
    reason?: string;
    /** The last try failed and what is shown is the reading before it. */
    stale?: boolean;
    shape?: Shape;
}

interface Figure {
    label: string;
    arrow?: 'dn' | 'up';
    text: string;
    unit?: string;
    /** How much of the whole it is, from 0 to 100, where it is a share of something. */
    share?: number;
    level?: Level;
    accent?: boolean;
    /** The last hour of it. */
    past?: (number | null)[];
    /** Why it is a dash. */
    title?: string;
}

const degrees = (c: number, imperial: boolean) => (imperial ? c * 9 / 5 + 32 : c);

function figures(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words): Figure[] {
    const share = (label: string, v: number | null, warn: number, bad: number, missing: string): Figure => {
        if (v === null) return { label, text: '—', title: f.reason || missing };
        const whole = Math.round(Math.min(100, Math.max(0, v)));
        return { label, text: words.num(whole), unit: '%', share: whole, level: level(whole, warn, bad) };
    };
    const none = words.t('widget.telemetry.remote.no_metric');
    const limits = limitsOf(c, f.shape);
    const out: Figure[] = metricsOf(c).map(m => {
        const label = words.t(`widget.telemetry.${m}`);
        const past = minutesOf(points, m);
        if (m !== 'temp') return { ...share(label, r[m], ...limits[m], none), accent: m === 'cpu', past };
        if (r.temp === null) return { label, text: '—', title: f.reason || words.t('widget.telemetry.remote.no_sensor') };
        return {
            label, text: words.num(Math.round(degrees(r.temp, f.imperial))), unit: f.imperial ? '°F' : '°C',
            level: level(Math.round(r.temp), ...limits.temp), past,
        };
    });
    if (r.disk !== undefined && telemetryShows(c, 'disk')) out.push(share(words.t('server_info.disk'), r.disk, ...limits.disk, none));
    if (r.load !== undefined && telemetryShows(c, 'load')) {
        out.push({ label: words.t('widget.telemetry.load'), ...(r.load === null ? { text: '—', title: f.reason } : { text: words.num(r.load, 2) }) });
    }
    if (telemetryShows(c, 'net')) {
        for (const [v, arrow] of [[r.net_rx, 'dn'], [r.net_tx, 'up']] as const) {
            if (v === undefined) continue;
            const { text, unit } = valueParts(v, 'bytes', words);
            out.push({ label: words.t('widget.telemetry.network'), arrow, text, unit: unit && `${unit}/s`, title: v === null ? f.reason : undefined });
        }
    }
    return out;
}

function figure(k: Figure, shape?: Shape): string {
    const arrow = k.arrow ? `<span class="arrow-${k.arrow}">${k.arrow === 'dn' ? '↓' : '↑'}</span> ` : '';
    return figureHtml({
        label: `${arrow}${e(k.label)}`, labelAttrs: ` title="${e(k.label)}"`,
        value: `<bdi dir="ltr">${e(k.text)}${k.unit ? `<small>${e(k.unit)}</small>` : ''}</bdi>`,
        attrs: k.title ? ` title="${e(k.title)}"` : '',
        tone: k.accent ? 'acc' : '',
        share: k.share, level: k.level, past: k.past, bar: true, spacer: true, strains: true, judged: true,
    }, shape);
}

/* -------------------------------------------------------- the last hour */

const MINUTES = 60;

/** The last hour of a reading on an even scale of minutes: one nobody read is a gap. */
function minutesOf(points: HealthPoint[] | undefined, metric: Metric): (number | null)[] {
    if (!points?.length) return [];
    const column = METRICS.indexOf(metric) + 1;
    const last = points[points.length - 1][0];
    const out: (number | null)[] = Array(MINUTES + 1).fill(null);
    for (const p of points) {
        const i = MINUTES - Math.round((last - p[0]) / 60);
        const v = p[column];
        if (i >= 0 && typeof v === 'number') out[i] = v;
    }
    return out;
}

/** The last hour of the first figure shown, on an even scale of minutes: one nobody read is a gap in its line. */
export function hourChart(c: TelemetryConfig, points: HealthPoint[] | undefined, imperial: boolean, shape?: Shape): Chart | null {
    const metric = metricsOf(c)[0];
    const column = METRICS.indexOf(metric) + 1;
    if (!points || points.filter(p => typeof p[column] === 'number').length < 2) return null;
    const last = points[points.length - 1][0];
    const values = minutesOf(points, metric).map(v => (v !== null && metric === 'temp' ? degrees(v, imperial) : v));
    return {
        key: 'history',
        kind: 'lines',
        title: 'widget.telemetry.last_hour',
        times: values.map((_, i) => (last - (MINUTES - i) * 60) * 1000),
        series: [{
            label: `widget.telemetry.${metric}`, tone: 'accent', points: values,
            unit: metric !== 'temp' ? '%' : imperial ? '°F' : '°C',
        }],
        // A share is drawn from zero; a temperature, by how it changes.
        fit: metric === 'temp',
        // Its limits, in the degrees it is drawn in.
        limit: limitsOf(c, shape)[metric].map(v => (metric === 'temp' ? degrees(v, imperial) : v)) as [number, number],
    };
}

/* ----------------------------------------------------------------- the tile */

const note = (text: string) => `<div class="state">${e(text)}</div>`;

/** How many programs fit whole in three rows of cells; taller tiles have room for all that come. */
const PROGRAMS = 6;

function processesHtml(list: ProcessUse[] | null | undefined, h: number, words: Words): string {
    const title = `<h4>${e(words.t('widget.telemetry.processes_title'))}</h4>`;
    if (!list) return `<div class="lst">${title}${list === null ? note(words.t('widget.telemetry.processes_none')) : ''}</div>`;
    const top = Math.max(1, ...list.map(p => p.cpu));
    const rows = (h > 3 ? list : list.slice(0, PROGRAMS)).map(p => `<li><span title="${e(p.name)}"><bdi>${e(p.name)}</bdi></span>`
        + `<b dir="ltr">${words.num(p.cpu, p.cpu < 10 ? 1 : 0)}%</b>`
        + `<span class="bar" style="--c:var(--accent)"><i style="width:${((p.cpu / top) * 100).toFixed(1)}%"></i></span></li>`).join('');
    return `<div class="lst">${title}<ol>${rows}</ol></div>`;
}

/** Which machine it is: its name, the host of its address, or that it is this one. */
export function nameOf(c: TelemetryConfig, r: Readings, words: Words): string {
    if (telemetrySource(c.source) !== 'local') {
        try { return new URL(c.url || '').hostname; } catch { return ''; }
    }
    return r.host || words.t('widget.telemetry.remote.source_local');
}

function footHtml(c: TelemetryConfig, r: Readings, f: TelemetryFrame, words: Words): string {
    // A machine that does not answer is said even where its owner wanted no foot.
    if (!f.reason && !telemetryShows(c, 'name')) return '';
    const name = nameOf(c, r, words);
    const up = r.uptime && tierOf(f.w, f.h) === 'full' ? words.t('widget.telemetry.up_for', { time: words.span(r.uptime) }) : '';
    const says = [name, f.reason || up].filter(Boolean).join(' · ');
    const link = serverLink(c);
    const end = link
        ? `<a href="${safeUrl(link)}" target="_blank" rel="noopener noreferrer">${e(words.t('widget.service.open'))}</a>`
        : f.reason || f.w < 2 ? ''
        : `<span class="every">${e(words.t('monitorpage.every', { time: words.span(telemetryInterval(c.interval) / 1000) }))}</span>`;
    return `<div class="foot"><span class="dot${f.reason ? ' bad' : f.stale ? ' warn' : ''}"></span>`
        + `<span class="st" title="${e(says)}">${e(says)}</span><span class="sp"></span>${end}</div>`;
}

export function telemetryHtml(c: TelemetryConfig, r: Readings, points: HealthPoint[] | undefined, f: TelemetryFrame, words: Words): string {
    const tier = tierOf(f.w, f.h);
    const shown = figures(c, r, points, f, words).slice(0, columns(f));
    // What comes in without what goes out is half a figure.
    if (shown[shown.length - 1]?.arrow === 'dn') shown.pop();
    const top = shown.map(k => figure(k, f.shape)).join('');
    if (tier === 'mini') return `<div class="w"><div class="mini">${top}</div></div>`;

    const parts: string[] = [];
    if (drawsChart(c, f)) {
        const chart = hourChart(c, points, f.imperial, f.shape);
        parts.push(chart ? chartHtml(chart, words, tier === 'full', f.shape) : note(f.reason || words.t('widget.telemetry.history_wait')));
    }
    if (drawsProcesses(c, f)) parts.push(processesHtml(r.processes, f.h, words));
    const body = parts.length > 1 ? `<div class="cols">${parts.join('')}</div>` : parts.join('');
    return `<div class="w${f.w < 2 ? ' slim' : ''}"><div class="kpis${body ? '' : ' mid'}">${top}</div>${body ? `<div class="sep"></div>${body}` : ''}${footHtml(c, r, f, words)}</div>`;
}

export const TELEMETRY_CSS = `
:host([data-link]) { cursor: pointer; }
.slim .lg { display: none; }
.cols { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); }
.foot .dot.bad { background: var(--danger); box-shadow: 0 0 0 3px color-mix(in srgb, var(--danger) 15%, transparent); }
.foot .every { opacity: .7; }
`;
