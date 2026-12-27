import { escapeHtml as e } from '../../services/escape';
import { tierOf, type Words } from '../service/serviceView.template';
import { telemetrySource } from './remoteTelemetry';
import type { Shape } from '../shell/figure';

/**
 * What Server Health reads and what its owner chose of it, and the list of the programs that use the processor
 * most. Its views are drawn in healthView. Pure: settings and readings in.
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
    /** On a board somebody else shared: read by the server for whoever looks, whichever machine it is. */
    shared?: boolean;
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

/** Only this machine and Glances list their processes, and a tile needs the room for them. */
export const drawsProcesses = (c: TelemetryConfig, s: Size): boolean =>
    tierOf(s.w, s.h) === 'full' && telemetryShows(c, 'processes') && ['local', 'glances'].includes(telemetrySource(c.source));

export interface TelemetryFrame extends Size {
    /** Degrees Fahrenheit. */
    imperial: boolean;
    /** Why there are no readings, when the machine does not answer. */
    reason?: string;
    /** The last try failed and what is shown is the reading before it. */
    stale?: boolean;
    shape?: Shape;
}

const note = (text: string) => `<div class="state">${e(text)}</div>`;

/** How many programs fit whole in three rows of cells; taller tiles have room for all that come. */
const PROGRAMS = 6;

export function processesHtml(list: ProcessUse[] | null | undefined, h: number, words: Words): string {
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
        if (c.shared) return '';
        try { return new URL(c.url || '').hostname; } catch { return ''; }
    }
    return r.host || words.t('widget.telemetry.remote.source_local');
}

export const TELEMETRY_CSS = `
:host([data-link]) { cursor: pointer; }
.foot .dot.bad { background: var(--danger); box-shadow: 0 0 0 3px color-mix(in srgb, var(--danger) 15%, transparent); }
`;
