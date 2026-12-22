import { containerName, type DockerContainer, type DockerHost } from './dockerShared';
import { stateLevel, type ContainerStats, type DiskUsage, type HostRows } from './dockerPage';
import type { InfraUnit } from './infraUnits';
import { foldText } from './foldText';

/**
 * What the Docker overview shows that is a rule and not a drawing: which
 * containers need looking at and why, the totals of the four indicators, and
 * the history the chart keeps for the session.
 */

/** Why a container is on the attention list. */
export type AttentionReason = 'unhealthy' | 'restarting' | 'failed' | 'outage' | 'paused' | 'memory' | 'host_down';

/** A running container is listed from the point where its memory bar turns red: this share of its limit. */
export const MEMORY_ATTENTION = 90;

/** The label of the bookmark a container serves, or '' (see dockerLinks). */
export type LinkOf = (hostId: string, name: string) => string;

const NO_LINK: LinkOf = () => '';

export interface AttentionItem {
    hostId: string;
    name: string;
    reason: AttentionReason;
    exitCode?: number;
    /** The share of its memory limit, for a container listed for using it. */
    value?: number;
    /** The bookmark that goes down with it, when one is tied to it. */
    link?: string;
    /** Why a host that is down could not be listed, as the key to show. */
    error?: string;
}

/**
 * The reason a container needs looking at, or null. A container that was
 * stopped on purpose (exit code 0) or has never run is not a warning; one that
 * ended with an error, keeps restarting, or fails its own check is. So is one
 * that is stopped while a bookmark depends on it: that service is down, however
 * on purpose the stop was.
 */
export function attentionReason(c: DockerContainer, linked = false, stats?: ContainerStats): AttentionReason | null {
    const state = (c.State || c.Status || '').toLowerCase();
    if (c.Health === 'unhealthy') return 'unhealthy';
    if (state === 'restarting') return 'restarting';
    if (state === 'paused') return 'paused';
    if (stateLevel(state) === 'off' && typeof c.ExitCode === 'number' && c.ExitCode !== 0) return 'failed';
    if (linked && stateLevel(state) === 'off') return 'outage';
    if (stateLevel(state) === 'up' && stats && stats.MemPercent >= MEMORY_ATTENTION) return 'memory';
    return null;
}

/** The attention list across hosts, the worst first: failing checks, then restarts, then the rest. */
export function attentionList(all: HostRows[], linkOf: LinkOf = NO_LINK, stats: Record<string, ContainerStats> = {}): AttentionItem[] {
    const order: Record<AttentionReason, number> = { host_down: 0, unhealthy: 1, restarting: 2, failed: 3, outage: 4, memory: 5, paused: 6 };
    const out: AttentionItem[] = [];
    for (const h of all) {
        // A host that does not answer is the first thing to look at: everything on it is unknown.
        if (h.error) out.push({ hostId: h.host.id, name: h.host.name, reason: 'host_down', error: h.error });
        for (const c of h.containers) {
            const name = containerName(c);
            const link = linkOf(h.host.id, name);
            const s = stats[c.ID];
            const reason = attentionReason(c, !!link, s);
            if (!reason) continue;
            out.push({ hostId: h.host.id, name, reason, exitCode: c.ExitCode ?? undefined, ...(reason === 'memory' && s ? { value: s.MemPercent } : {}), ...(link ? { link } : {}) });
        }
    }
    return out.sort((a, b) => order[a.reason] - order[b.reason] || a.name.localeCompare(b.name));
}

/** What Docker holds across the hosts that could say, and how many of them did. */
export interface DiskTotals {
    total: number;
    reclaimable: number;
    images: number;
    /** The images no container uses. */
    unused: number;
    containers: number;
    volumes: number;
    cache: number;
    /** How many hosts the figures add up. */
    hosts: number;
}

/** The sum over the hosts that reported; a host that could not is not "zero", it is left out. */
export function diskTotals(list: DiskUsage[]): DiskTotals {
    const t: DiskTotals = { total: 0, reclaimable: 0, images: 0, unused: 0, containers: 0, volumes: 0, cache: 0, hosts: 0 };
    for (const d of list) {
        if (!d.available) continue;
        t.hosts++;
        t.total += d.total;
        t.reclaimable += d.reclaimable;
        t.images += d.images.size;
        t.unused += d.images.reclaimable;
        t.containers += d.containers.size;
        t.volumes += d.volumes.size;
        t.cache += d.cache.size;
    }
    return t;
}

/** The inventory units, one per container, over every host that answered. */
export function dockerUnits(all: HostRows[], stats: Record<string, ContainerStats> = {}, linkOf: LinkOf = NO_LINK): InfraUnit[] {
    const units: InfraUnit[] = [];
    for (const h of all) {
        for (const c of h.containers) {
            const name = containerName(c);
            const s = stats[c.ID];
            const link = linkOf(h.host.id, name);
            units.push({
                id: `${h.host.id}/${name}`,
                name,
                level: stateLevel(c.State || c.Status),
                attention: attentionReason(c, !!link, s) !== null,
                group: c.Project || '',
                haystack: foldText(`${name} ${c.Image || ''} ${c.Project || ''} ${(c.ID || '').slice(0, 12)} ${h.host.name} ${link}`),
                cpu: s?.CPUPercent,
                mem: s?.MemUsed,
            });
        }
    }
    return units;
}

export interface DockerTotals {
    total: number;
    running: number;
    stopped: number;
    attention: number;
    projects: number;
    /** CPU in use across the containers that reported, in cores (100 % = one core). */
    cores: number;
    memUsed: number;
    /** The largest limit any container reported; 0 when none has one. */
    memLimit: number;
    /** How many containers reported stats at all. */
    reporting: number;
}

export function dockerTotals(all: HostRows[], stats: Record<string, ContainerStats> = {}, linkOf: LinkOf = NO_LINK): DockerTotals {
    const t: DockerTotals = { total: 0, running: 0, stopped: 0, attention: 0, projects: 0, cores: 0, memUsed: 0, memLimit: 0, reporting: 0 };
    const projects = new Set<string>();
    for (const h of all) {
        if (h.error) t.attention++;
        for (const c of h.containers) {
            t.total++;
            if (stateLevel(c.State || c.Status) === 'up') t.running++; else t.stopped++;
            const s = stats[c.ID];
            if (attentionReason(c, !!linkOf(h.host.id, containerName(c)), s)) t.attention++;
            if (c.Project) projects.add(`${h.host.id}/${c.Project}`);
            if (s) {
                t.reporting++;
                t.cores += (s.CPUPercent || 0) / 100;
                t.memUsed += s.MemUsed || 0;
                t.memLimit = Math.max(t.memLimit, s.MemLimit || 0);
            }
        }
    }
    t.projects = projects.size;
    return t;
}

/** The projects of one host, with how many of their containers are up. */
export interface ProjectRow { host: DockerHost; name: string; running: number; total: number }

export function projectRows(all: HostRows[]): ProjectRow[] {
    const out: ProjectRow[] = [];
    for (const h of all) {
        const map = new Map<string, ProjectRow>();
        for (const c of h.containers) {
            if (!c.Project) continue;
            const row = map.get(c.Project) ?? { host: h.host, name: c.Project, running: 0, total: 0 };
            row.total++;
            if (stateLevel(c.State || c.Status) === 'up') row.running++;
            map.set(c.Project, row);
        }
        out.push(...[...map.values()].sort((a, b) => a.name.localeCompare(b.name)));
    }
    return out;
}

// ── The session history ────────────────────────────────────────────────────

/** One reading of the totals, for the chart. */
export interface HistoryPoint { t: number; cores: number; memUsed: number; running: number }

/** About half an hour at the page's own ten-second refresh. */
export const HISTORY_MAX = 180;

/**
 * The history after a reading: appended, and no longer than `max` — the oldest
 * fall off. A reading older than the last is dropped, so a slow answer that
 * arrives late cannot fold the line back on itself.
 */
export function pushHistory(history: HistoryPoint[], p: HistoryPoint, max = HISTORY_MAX): HistoryPoint[] {
    const last = history[history.length - 1];
    if (last && p.t <= last.t) return history;
    const all = history.concat(p);
    return all.length > max ? all.slice(all.length - max) : all;
}

// ── Figures ────────────────────────────────────────────────────────────────

export type ByteUnit = 'byte' | 'kilobyte' | 'megabyte' | 'gigabyte' | 'terabyte';

const BYTE_UNITS: ByteUnit[] = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'];

/** A size in the largest unit it fills, in steps of 1024 as the daemon counts. */
export function byteUnit(n: number): { value: number; unit: ByteUnit } {
    let value = Number.isFinite(n) && n > 0 ? n : 0;
    let i = 0;
    while (value >= 1024 && i < BYTE_UNITS.length - 1) { value /= 1024; i++; }
    return { value, unit: BYTE_UNITS[i] };
}

/**
 * The top of a chart's axis: the smallest round figure (1, 2, 5 times a power of ten)
 * above the readings with a little room, and never so small that a quiet host draws a
 * wall.
 */
export function niceMax(highest: number, floor = 0.5): number {
    const target = Math.max(floor, (Number.isFinite(highest) ? highest : 0) * 1.2);
    const pow = Math.pow(10, Math.floor(Math.log10(target)));
    for (const step of [1, 2, 5, 10]) {
        if (step * pow >= target) return step * pow;
    }
    return 10 * pow;
}
