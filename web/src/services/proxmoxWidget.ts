import {
    clampPct, infraShows, type InfraButton, type InfraFigure, type InfraNode, type InfraRow, type InfraSettings, type InfraSpec, type InfraValue,
} from '../widgets/shell/infraView';
import { guestLabel, hasChosenOrder, visibleGuests, type GuestSettings } from './proxmoxGuests';

/**
 * What the Proxmox widget says, worked out from what the hypervisors answered. Pure: the widget
 * only fetches, acts and writes the result, so this can be looked at without a browser.
 */

export interface WNode { name: string; cpu: number; mem: number; disk: number; status?: string; hostName?: string }

export interface WGuest {
    host: string;
    vmid: number;
    name: string;
    kind: 'lxc' | 'qemu';
    node: string;
    running: boolean;
    cpu: number;
    mem: number;
    mem_total: number;
    disk?: number;
    disk_total?: number;
    /** Whether the token of its hypervisor may start and stop it. */
    power?: boolean;
}

export type ProxmoxSettings = GuestSettings & InfraSettings;

/** What can be turned on and off, apart from the link to the page. */
export const PROXMOX_PARTS = [
    'cpu', 'mem', 'disk', 'running', 'nodes', 'machines', 'row_cpu', 'row_mem', 'row_disk', 'stopped_first', 'start_stop', 'restart', 'foot', 'notice',
] as const;
export type ProxmoxPart = typeof PROXMOX_PARTS[number];
/** The ones that are off until somebody asks for them. */
export const PROXMOX_OFF: readonly ProxmoxPart[] = ['restart'];

export const proxmoxShows = (s: ProxmoxSettings, part: ProxmoxPart): boolean => infraShows(s, part, PROXMOX_OFF, hasChosenOrder(s));

export interface WidgetInput {
    nodes: WNode[];
    guests: WGuest[];
    /** The hypervisors that could not be read while others were, and why. */
    failed: { name: string; error: string }[];
    settings: ProxmoxSettings;
    /** Whether the account may start and stop machines. */
    canAct: boolean;
    /** The icon address for a machine: what its owner chose, then its bookmark's, then ''. */
    faceOf: (g: WGuest) => string;
    /** Whether a bookmark depends on this machine. */
    linked: (g: WGuest) => boolean;
    t: (key: string, params?: Record<string, string>) => string;
    num: (n: number) => string;
    bytes: (n: number) => string;
    /** Set while the first answer has not come, or when it failed: said in place of the list. */
    state?: string;
}

const READINGS = ['cpu', 'mem', 'disk'] as const;
const LABEL = { cpu: 'widget.telemetry.cpu', mem: 'widget.telemetry.ram', disk: 'widget.proxmox.disk' } as const;

/** The node under most pressure: the one the figures speak for. */
export function worstNode(nodes: WNode[]): WNode | null {
    if (!nodes.length) return null;
    return nodes.toSorted((a, b) => Math.max(b.cpu, b.mem, b.disk) - Math.max(a.cpu, a.mem, a.disk))[0]!;
}

export const guestSel = (g: Pick<WGuest, 'host' | 'vmid'>): string => `guest|${g.host}|${g.vmid}`;

function valuesOf(g: WGuest, i: WidgetInput, withDisk: boolean): InfraValue[] {
    const shows = (p: ProxmoxPart) => proxmoxShows(i.settings, p);
    const out: InfraValue[] = [];
    const cpu = `${i.num(g.cpu)} %`;
    if (shows('row_cpu')) out.push({ text: cpu, title: `${i.t(LABEL.cpu)}: ${cpu}`, bad: g.cpu >= 90 });
    if (shows('row_mem')) {
        const known = g.mem_total > 0;
        const pct = known ? (g.mem / g.mem_total) * 100 : 0;
        out.push({ text: i.bytes(g.mem), title: `${i.t(LABEL.mem)}: ${i.bytes(g.mem)}${known ? ` / ${i.bytes(g.mem_total)}` : ''}`, bad: pct >= 90 });
    }
    if (withDisk && shows('row_disk')) {
        // A full virtual machine says nothing about its disk unless it runs the guest agent: no figure, not a zero.
        const total = g.disk_total ?? 0;
        const pct = total > 0 ? ((g.disk ?? 0) / total) * 100 : 0;
        const label = i.t(LABEL.disk);
        out.push(total > 0 ? { tag: label, text: `${i.num(Math.round(pct))} %`, title: `${label}: ${i.bytes(g.disk ?? 0)} / ${i.bytes(total)}`, bad: pct >= 90 } : { text: '—', title: label });
    }
    return out;
}

function rowOf(g: WGuest, i: WidgetInput, withDisk: boolean): InfraRow {
    // A stopped machine that a bookmark depends on is an outage; one nobody linked is usually on purpose.
    const stopped = i.t('docker.state_stopped');
    return {
        sel: guestSel(g),
        face: i.faceOf(g),
        before: `${g.kind === 'lxc' ? 'ct' : 'vm'} ${g.vmid}`,
        name: guestLabel(i.settings, g.host, g.vmid, g.name),
        tone: g.running ? 'g' : i.linked(g) ? 'r' : 'o',
        said: i.t(g.running ? 'docker.state_running' : 'docker.state_stopped'),
        values: g.running ? valuesOf(g, i, withDisk) : [],
        bar: g.running && g.mem_total > 0
            ? { pct: (g.mem / g.mem_total) * 100, title: `${i.t(LABEL.mem)}: ${i.num(Math.round((g.mem / g.mem_total) * 100))} %` } : undefined,
        note: g.running ? undefined : stopped,
        actions: [],
    };
}

/** The machines to draw, in the order to draw them. */
export function orderedGuests(guests: WGuest[], settings: ProxmoxSettings, linked: (g: WGuest) => boolean): WGuest[] {
    const chosen = visibleGuests(settings, guests);
    const listed = hasChosenOrder(settings) ? chosen : chosen.toSorted((a, b) => a.vmid - b.vmid);
    if (!proxmoxShows(settings, 'stopped_first')) return listed;
    const rank = (g: WGuest) => (g.running ? 2 : linked(g) ? 0 : 1);
    return listed.map((g, n) => ({ g, n })).sort((a, b) => rank(a.g) - rank(b.g) || a.n - b.n).map(x => x.g);
}

function figuresOf(i: WidgetInput, guests: WGuest[]): InfraFigure[] {
    const node = worstNode(i.nodes);
    const running: InfraFigure = { label: i.t('proxmox.machines'), value: `${i.num(guests.filter(g => g.running).length)}/${i.num(guests.length)}`, title: i.t('widget.running_label') };
    const of = (m: typeof READINGS[number]): InfraFigure[] => {
        if (!node || !proxmoxShows(i.settings, m)) return [];
        const label = i.t(LABEL[m]);
        return [{ label, value: i.num(Math.round(clampPct(node[m]))), unit: '%', pct: node[m], key: m, accent: m === 'cpu', miniLast: m === 'disk', title: i.nodes.length > 1 ? `${label} · ${node.name}` : undefined }];
    };
    const count = proxmoxShows(i.settings, 'running') ? [running] : [];
    const out = [...of('cpu'), ...of('mem'), ...of('disk'), ...count];
    return out.length ? out : [running];
}

function nodesOf(i: WidgetInput): InfraNode[] {
    if (!proxmoxShows(i.settings, 'nodes')) return [];
    const on = READINGS.filter(m => proxmoxShows(i.settings, m)).slice(0, 2);
    const several = new Set(i.nodes.map(n => n.hostName)).size > 1;
    return i.nodes.map(n => {
        const name = several && n.hostName && n.hostName !== n.name ? `${n.name} · ${n.hostName}` : n.name;
        if (n.status && n.status !== 'online') return { name, text: i.t('status.offline'), pct: 0, bad: true };
        return { name, text: on.map(m => `${i.num(Math.round(clampPct(n[m])))} %`).join(' · '), pct: on.length ? n[on[0]!] : 0 };
    });
}

function noticeOf(i: WidgetInput, guests: WGuest[]): InfraSpec['foot'] {
    if (i.failed.length) {
        const same = i.failed.every(h => h.error === i.failed[0]!.error);
        return { text: `${i.failed.map(h => h.name).join(', ')} · ${i.t(same ? i.failed[0]!.error : 'proxmox.connection_error')}`, tone: 'warn' };
    }
    const off = guests.filter(g => !g.running);
    if (off.length && proxmoxShows(i.settings, 'notice')) {
        // A machine turned off on purpose is said, and is not a warning; one a bookmark depends on is.
        const tone = off.some(i.linked) ? 'warn' : 'off';
        const text = off.length === 1
            ? `${guestLabel(i.settings, off[0]!.host, off[0]!.vmid, off[0]!.name)} · ${i.t('docker.state_stopped')}`
            : `${i.t('proxmox.stopped_count')}: ${i.num(off.length)}`;
        return { text, tone };
    }
    if (i.settings.showAll === false) return null;
    return { text: `${i.t('widget.running_label')}: ${i.num(guests.length - off.length)}/${i.num(guests.length)}`, tone: '' };
}

function buttonsOf(i: WidgetInput, guests: WGuest[]): InfraButton[] {
    if (!i.canAct) return [];
    const on = (running: boolean) => guests.filter(g => g.power && g.running === running)
        .map(g => ({ sel: guestSel(g), name: guestLabel(i.settings, g.host, g.vmid, g.name) }));
    const out: InfraButton[] = [];
    if (proxmoxShows(i.settings, 'start_stop')) {
        out.push({ id: 'start', label: i.t('docker.action_start'), on: on(false) }, { id: 'shutdown', label: i.t('widget.proxmox.shut_down'), on: on(true) });
    }
    if (proxmoxShows(i.settings, 'restart')) out.push({ id: 'reboot', label: i.t('docker.action_restart'), on: on(true) });
    return out;
}

export function proxmoxSpec(i: WidgetInput): InfraSpec {
    const blank = (state: string): InfraSpec => ({ figures: [], nodes: [], rows: null, foot: null, buttons: [], link: false, state });
    if (i.state !== undefined) return blank(i.state);
    const guests = orderedGuests(i.guests, i.settings, i.linked);
    if (!guests.length) return blank(i.t('widget.proxmox.empty'));
    // Without a foot its buttons go too, and one comes back only to say that a hypervisor cannot be read.
    const foot = proxmoxShows(i.settings, 'foot');
    // With no machine that says it, a column of dashes would only take the names their room.
    const withDisk = guests.some(g => g.running && (g.disk_total ?? 0) > 0);
    return {
        figures: figuresOf(i, guests),
        nodes: nodesOf(i),
        rows: proxmoxShows(i.settings, 'machines') ? guests.map(g => rowOf(g, i, withDisk)) : null,
        foot: foot || i.failed.length ? noticeOf(i, guests) : null,
        buttons: foot ? buttonsOf(i, guests) : [],
        link: foot && i.settings.showAll !== false,
    };
}
