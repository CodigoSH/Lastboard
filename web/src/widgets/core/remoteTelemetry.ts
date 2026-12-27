/**
 * The Server Health widget can read another server instead of the one
 * Lastboard runs on. What decides, in one place and without the DOM so it can
 * be tested: which source a widget uses, where a click on it goes, and what a
 * run of good and failed readings should look like.
 */

import { SECRET_AGAIN, SecretChange } from '../../services/secretField';
import type { DiskUse, HealthPoint, ProcessUse, Readings } from './telemetryView';

export type TelemetrySource = 'local' | 'glances' | 'netdata' | 'custom';

export const REMOTE_SOURCES: readonly TelemetrySource[] = ['glances', 'netdata', 'custom'];

export function telemetrySource(raw: unknown): TelemetrySource {
    return raw === 'glances' || raw === 'netdata' || raw === 'custom' ? raw : 'local';
}

/** What the server answers for one reading. Missing numbers are absent, not zero. */
export interface RemoteReply {
    ok: boolean;
    error?: string;
    stats?: {
        cpu?: number; ram?: number; temp?: number; version?: string;
        disk?: number; load?: number; net_rx?: number; net_tx?: number; uptime?: number; processes?: ProcessUse[];
        cores?: number[]; loads?: number[]; disks?: DiskUse[]; host?: string;
    };
    /** The last hour, when it was asked for. */
    history?: HealthPoint[];
}

export interface RemoteView extends Readings {
    /** Readings in a row that failed. */
    failures: number;
    offline: boolean;
    /** The reason, when offline. */
    error?: string;
}

export const EMPTY_VIEW: RemoteView = { cpu: null, ram: null, temp: null, failures: 0, offline: false };

/** One lost reading is a hiccup; this many in a row is a server that is down. */
export const OFFLINE_AFTER = 2;

/**
 * The next thing to draw. A failed reading keeps the last numbers, so a single
 * dropped request does not make every figure flash away; the second in a row
 * turns the widget offline and leaves a dash in each place there was a figure. Credentials that are wrong or
 * missing do not wait: nothing will change by asking again.
 */
export function nextRemoteView(prev: RemoteView, reply: RemoteReply): RemoteView {
    if (reply.ok && reply.stats) {
        return {
            cpu: num(reply.stats.cpu),
            ram: num(reply.stats.ram),
            temp: num(reply.stats.temp),
            ...Object.fromEntries(EXTRAS.filter(k => num(reply.stats![k]) !== null).map(k => [k, reply.stats![k]])),
            uptime: num(reply.stats.uptime) ?? undefined,
            host: reply.stats.host,
            processes: Array.isArray(reply.stats.processes) ? reply.stats.processes : null,
            cores: numbers(reply.stats.cores),
            loads: numbers(reply.stats.loads),
            disks: Array.isArray(reply.stats.disks) ? reply.stats.disks.filter(isDisk) : null,
            failures: 0,
            offline: false,
        };
    }
    const failures = prev.failures + 1;
    const final = reply.error === 'auth_required' || reply.error === 'auth_rejected' || reply.error === 'invalid_url';
    if (failures >= OFFLINE_AFTER || final) {
        return { ...blank(prev), failures, offline: true, error: reply.error };
    }
    return { ...prev, failures };
}

/** What a server may not give. */
const EXTRAS = ['disk', 'load', 'net_rx', 'net_tx'] as const;

/** The same places with nothing in them: what the machine never gave does not get one now. */
export function blank(r: Readings): Readings {
    return { cpu: null, ram: null, temp: null, ...Object.fromEntries(EXTRAS.filter(k => r[k] !== undefined).map(k => [k, null])) };
}

/** A list of numbers, or null where the server sent none. */
function numbers(v: unknown): number[] | null {
    return Array.isArray(v) && v.length && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? v : null;
}

const isDisk = (d: unknown): d is DiskUse => {
    const x = d as DiskUse;
    return !!x && typeof x.mount === 'string' && [x.used, x.size, x.pct].every(n => typeof n === 'number' && Number.isFinite(n));
};

function num(v: unknown): number | null {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Where a click on the widget goes: the address typed as the link, or the
 * server's own address for the sources that serve their own page. Only http and
 * https: the field is free text and a `javascript:` address must never become a
 * link.
 */
export function serverLink(content: { source?: unknown; url?: unknown; link?: unknown } | null | undefined): string | null {
    if (!content) return null;
    const source = telemetrySource(content.source);
    if (source === 'local') return null;
    const raw = String(content.link || (source === 'custom' ? '' : content.url || '')).trim();
    if (!raw) return null;
    try {
        const u = new URL(raw);
        return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
    } catch {
        return null;
    }
}

/** The saved secret left as its dots that the chosen source goes on sending. */
export function remoteKeep(config: Record<string, string>, changes: Record<string, SecretChange>, saved: Record<string, boolean>): string[] {
    const sent = config.source === 'glances' ? 'password'
        : config.source === 'custom' && config.header_name ? 'header_value' : '';
    return sent && saved[sent] && changes[sent]?.action === 'keep' ? [sent] : [];
}

/** The i18n key that explains a failed reading or a failed test. */
export function remoteErrorKey(error: string | undefined): string {
    switch (error) {
        case 'secret_again': return SECRET_AGAIN;
        case 'auth_required': return 'widget.telemetry.remote.err_auth_required';
        case 'auth_rejected': return 'widget.telemetry.remote.err_auth_rejected';
        case 'unsupported': return 'widget.telemetry.remote.err_unsupported';
        case 'invalid_url': return 'widget.telemetry.remote.err_invalid_url';
        default: return 'widget.telemetry.remote.err_unreachable';
    }
}

/** A signature of everything that makes the widget ask a different question. */
export function remoteSignature(content: any): string {
    const c = content || {};
    return JSON.stringify([telemetrySource(c.source), c.url || '', c.username || '', c.header_name || '',
        c.cpu_path || '', c.ram_path || '', c.ram_used_path || '', c.ram_total_path || '', c.temp_path || '']);
}
