import {
    infraShows, type InfraAction, type InfraButton, type InfraFigure, type InfraRow, type InfraSettings, type InfraSpec, type InfraValue,
} from '../widgets/shell/infraView';
import { attentionReason, type AttentionReason } from './dockerOverview';
import { entryOf, inChosenOrder, isShown, type ContainerSettings } from './dockerContainers';
import { stateKey, stateLevel, type ContainerStats } from './dockerPage';
import { containerName, type DockerContainer, type DockerHost } from './dockerShared';

/**
 * What the Docker widget says, worked out from what the hosts answered. Pure, as the Proxmox one is:
 * the widget fetches and acts, this decides which containers, in what order, with which readings.
 */

export interface WHost {
    host: DockerHost;
    containers: DockerContainer[];
    /** The host stopped answering: its containers are the last ones seen. */
    failed: boolean;
    /** It has answered at least once. A host that never did has no containers to grey out, so it gets a line of its own. */
    everLoaded: boolean;
    errorKey?: string;
}

export type WStats = ContainerStats;

export interface WSize { cores: number; mem_total: number }

export type DockerSettings = ContainerSettings & InfraSettings;

/** What can be turned on and off, apart from the link to the page. */
export const DOCKER_PARTS = [
    'running', 'cpu', 'mem', 'images', 'containers', 'row_cpu', 'row_mem', 'stopped_first', 'start_stop', 'restart', 'logs', 'foot', 'notice',
] as const;
export type DockerPart = typeof DOCKER_PARTS[number];
/** The ones that are off until somebody asks for them. */
export const DOCKER_OFF: readonly DockerPart[] = ['images', 'logs'];

export const containersArranged = (s: ContainerSettings): boolean => Object.values(s.containerOrder || {}).some(o => o.length > 0);

export const dockerShows = (s: DockerSettings, part: DockerPart): boolean => infraShows(s, part, DOCKER_OFF, containersArranged(s));

export interface DockerWidgetInput {
    hosts: WHost[];
    stats: Record<string, WStats>;
    /** What each host has, to read its load against; a host that did not say is missing. */
    sizes: Record<string, WSize>;
    /** How many images there are in all, once the hosts have counted them. */
    images: number | null;
    settings: DockerSettings;
    /** Whether the account may start and stop containers. */
    canAct: boolean;
    /** The icon address for a container, or ''. */
    faceOf: (hostId: string, name: string) => string;
    /** The bookmark a container serves, if any: a stopped one it depends on is an outage. */
    linkOf: (hostId: string, name: string) => string;
    /** How long ago a container stopped, in words, when that is known. */
    stoppedFor: (id: string) => string | undefined;
    t: (key: string, params?: Record<string, string>) => string;
    num: (n: number) => string;
    bytes: (n: number) => string;
    /** Said in place of the list: loading, no hosts, an error. */
    state?: string;
}

const BAD: AttentionReason[] = ['unhealthy', 'failed', 'outage', 'memory'];
/** Why a container that runs needs looking at, in words. */
const WHY: Partial<Record<AttentionReason, string>> = {
    unhealthy: 'dockerpage.why_unhealthy', restarting: 'dockerpage.why_restarting', paused: 'dockerpage.why_paused', memory: 'dockerpage.kpi_memory',
};
/** The agent that answers for its host is not stopped from here. */
const AGENT = 'lastboard-agent';

export interface DockerEntry { host: WHost; c: DockerContainer; reason: AttentionReason | null }

const isOff = (c: DockerContainer): boolean => stateLevel(c.Status) === 'off';

/** The containers to draw, in the order to draw them. */
export function dockerEntries(i: DockerWidgetInput): DockerEntry[] {
    const out: DockerEntry[] = [];
    for (const h of i.hosts) {
        for (const c of inChosenOrder(h.containers, i.settings.containerOrder?.[h.host.id])) {
            if (!isShown(i.settings, h.host.id, c)) continue;
            out.push({ host: h, c, reason: attentionReason(c, !!i.linkOf(h.host.id, containerName(c)), i.stats[c.ID]) });
        }
    }
    if (!dockerShows(i.settings, 'stopped_first')) return out;
    const rank = (e: DockerEntry) => (e.reason !== null ? (BAD.includes(e.reason) ? 0 : 1) : isOff(e.c) ? 2 : 3);
    return out.map((e, n) => ({ e, n })).sort((a, b) => rank(a.e) - rank(b.e) || a.n - b.n).map(x => x.e);
}

/** The only stopped container, when there is one and no more: the foot names it and says since when. */
export function loneStopped(entries: DockerEntry[]): DockerEntry | null {
    const off = entries.filter(e => !e.host.failed && isOff(e.c));
    return off.length === 1 ? off[0]! : null;
}

export const containerSel = (e: DockerEntry): string => `${e.host.host.id}/${containerName(e.c)}`;

function valuesOf(c: DockerContainer, i: DockerWidgetInput): InfraValue[] {
    const s = i.stats[c.ID];
    const cpu = i.t('widget.telemetry.cpu'), mem = i.t('widget.telemetry.ram');
    const out: InfraValue[] = [];
    if (dockerShows(i.settings, 'row_cpu')) out.push(s ? { text: `${i.num(s.CPUPercent)} %`, title: `${cpu}: ${i.num(s.CPUPercent)} %` } : { text: '—', title: cpu });
    if (dockerShows(i.settings, 'row_mem')) out.push(s ? { text: i.bytes(s.MemUsed), title: `${mem}: ${i.bytes(s.MemUsed)} (${i.num(s.MemPercent)} %)`, bad: s.MemPercent >= 90 } : { text: '—', title: mem });
    return out;
}

/** The memory it takes, for a row drawn with a bar. */
function barOf(c: DockerContainer, i: DockerWidgetInput): InfraRow['bar'] {
    const s = i.stats[c.ID];
    if (!s || c.Status !== 'running') return undefined;
    return { pct: s.MemPercent, title: `${i.t('widget.telemetry.ram')}: ${i.num(s.MemPercent)} %` };
}

function actionsOf(e: DockerEntry, i: DockerWidgetInput): InfraAction[] {
    if (e.host.failed) return [];
    const out: InfraAction[] = [];
    if (dockerShows(i.settings, 'logs')) out.push({ id: 'logs', label: i.t('widget.docker.view_logs'), icon: 'list' });
    if (!i.canAct) return out;
    const startStop = dockerShows(i.settings, 'start_stop');
    if (isOff(e.c)) {
        if (startStop) out.push({ id: 'start', label: i.t('docker.action_start'), icon: 'play' });
        return out;
    }
    if (dockerShows(i.settings, 'restart')) out.push({ id: 'restart', label: i.t('docker.action_restart'), icon: 'rotate' });
    const agent = containerName(e.c) === AGENT;
    if (startStop) out.push({ id: 'stop', label: i.t(agent ? 'docker.action_stop_disabled' : 'docker.action_stop'), icon: 'stop', off: agent });
    return out;
}

function rowOf(e: DockerEntry, i: DockerWidgetInput, showHost: boolean): InfraRow {
    const { host, c } = e;
    const name = containerName(c);
    const off = isOff(c);
    const state = i.t(stateKey(c.Status));
    const running = c.Status === 'running';
    return {
        sel: containerSel(e),
        face: i.faceOf(host.host.id, name),
        name: entryOf(i.settings, host.host.id, c).label || name,
        after: showHost ? host.host.name : undefined,
        tone: host.failed ? 'o' : e.reason !== null ? (BAD.includes(e.reason) ? 'r' : 'w') : off ? 'o' : 'g',
        said: host.failed ? i.t('docker.host_unreachable') : state,
        values: running && !host.failed ? valuesOf(c, i) : [],
        bar: barOf(c, i),
        note: host.failed ? i.t('docker.host_unreachable') : running ? undefined : state,
        actions: actionsOf(e, i),
    };
}

/** The reason to show where "not responding" would be false: the host did answer, or was never asked. */
export function answeredWith(errorKey: string | undefined): string | undefined {
    return errorKey === 'docker.unauthorized' || errorKey === 'docker.not_agent' || errorKey === 'monitorpage.cause_blocked' ? errorKey : undefined;
}

function figuresOf(entries: DockerEntry[], i: DockerWidgetInput): InfraFigure[] {
    const live = entries.filter(e => !e.host.failed);
    const reporting = live.filter(e => e.c.Status === 'running' && i.stats[e.c.ID]);
    const running: InfraFigure = { label: i.t('widget.running_label'), value: `${i.num(live.filter(e => e.c.Status === 'running').length)}/${i.num(entries.length)}` };
    const out: InfraFigure[] = [];
    if (dockerShows(i.settings, 'running')) out.push(running);
    if (dockerShows(i.settings, 'cpu')) {
        // Of everything the host has, and with several hosts of the busiest: an idle one would hide it.
        let top: { pct: number; name: string } | null = null;
        for (const h of i.hosts) {
            const cores = i.sizes[h.host.id]?.cores ?? 0;
            const own = reporting.filter(e => e.host === h);
            if (!(cores > 0) || !own.length) continue;
            const pct = Math.min(100, own.reduce((a, e) => a + i.stats[e.c.ID]!.CPUPercent, 0) / cores);
            if (!top || pct > top.pct) top = { pct, name: h.host.name };
        }
        const label = i.t('widget.telemetry.cpu');
        if (top) out.push({ label, value: i.num(Math.round(top.pct)), unit: '%', pct: top.pct, key: 'cpu', accent: true, title: i.hosts.length > 1 ? `${label} · ${top.name}` : undefined });
    }
    if (dockerShows(i.settings, 'mem') && reporting.length) {
        const [value, unit] = splitUnit(i.bytes(reporting.reduce((a, e) => a + i.stats[e.c.ID]!.MemUsed, 0)));
        out.push({ label: i.t('widget.telemetry.ram'), value, unit });
    }
    if (dockerShows(i.settings, 'images') && i.images !== null) out.push({ label: i.t('dockerpage.storage_images'), value: i.num(i.images) });
    return out.length ? out : [running];
}

/** "4.7 GB" as a figure and its unit, which is drawn smaller. A language that writes it otherwise keeps it whole. */
export function splitUnit(text: string): [string, string | undefined] {
    const m = /^([\p{Nd}.,٫٬]+)[\s  ](\S+)$/u.exec(text);
    return m ? [m[1]!, m[2]!] : [text, undefined];
}

function noticeOf(entries: DockerEntry[], i: DockerWidgetInput): InfraSpec['foot'] {
    const dead = i.hosts.filter(h => h.failed);
    if (dead.length) {
        const why = dead.length === 1 ? answeredWith(dead[0]!.errorKey) : undefined;
        return { text: `${dead.map(h => h.host.name).join(', ')} · ${i.t(why ?? 'docker.host_unreachable')}`, tone: 'warn' };
    }
    if (dockerShows(i.settings, 'notice')) {
        const off = entries.filter(e => isOff(e.c));
        const wrong = off.some(e => e.reason !== null);
        const trouble = entries.find(e => e.reason !== null && !isOff(e.c));
        const nameOf = (e: DockerEntry) => entryOf(i.settings, e.host.host.id, e.c).label || containerName(e.c);
        if (trouble && !wrong) return { text: `${nameOf(trouble)} · ${i.t(WHY[trouble.reason!] ?? 'dockerpage.attention')}`, tone: 'warn' };
        // A container turned off on purpose is said, and is not a warning.
        const tone = wrong ? 'warn' : 'off';
        if (off.length === 1) {
            const time = i.stoppedFor(off[0]!.c.ID);
            const name = nameOf(off[0]!);
            return { text: [name, i.t('docker.state_stopped'), time ? i.t('widget.service.ago', { time }) : ''].filter(Boolean).join(' · '), tone };
        }
        if (off.length) return { text: `${i.t('widget.docker.stopped_count')}: ${i.num(off.length)}`, tone };
    }
    if (i.settings.showAll === false) return null;
    return { text: `${i.t('widget.running_label')}: ${i.num(entries.filter(e => e.c.Status === 'running').length)}/${i.num(entries.length)}`, tone: '' };
}

const blank = (state: string): InfraSpec => ({ figures: [], nodes: [], rows: null, foot: null, buttons: [], link: false, state });

export function dockerSpec(i: DockerWidgetInput): InfraSpec {
    if (i.state !== undefined) return blank(i.state);
    const entries = dockerEntries(i);
    const silent = i.hosts.filter(h => h.failed && !h.everLoaded);
    if (!entries.length && !silent.length) return blank(i.t('docker.no_containers'));

    const several = i.hosts.length > 1;
    const rows = entries.map(e => rowOf(e, i, several));
    // A host that was down when this loaded has no containers to grey out: it says so itself.
    for (const h of silent) {
        const note = i.t(answeredWith(h.errorKey) ?? 'docker.host_unreachable');
        rows.push({ sel: '', face: '', name: h.host.name, tone: 'r', said: note, values: [], note, actions: [] });
    }

    // Without a foot its buttons go too, and one comes back only to say that a host does not answer.
    const foot = dockerShows(i.settings, 'foot');
    const buttons: InfraButton[] = [];
    if (foot && i.canAct && dockerShows(i.settings, 'start_stop')) {
        buttons.push({
            id: 'start', label: i.t('docker.action_start'),
            on: entries.filter(e => !e.host.failed && isOff(e.c)).map(e => ({ sel: containerSel(e), name: entryOf(i.settings, e.host.host.id, e.c).label || containerName(e.c) })),
        });
    }
    return {
        figures: figuresOf(entries, i),
        nodes: [],
        rows: dockerShows(i.settings, 'containers') ? rows : null,
        foot: foot || i.hosts.some(h => h.failed) ? noticeOf(entries, i) : null,
        buttons,
        link: foot && i.settings.showAll !== false,
    };
}
