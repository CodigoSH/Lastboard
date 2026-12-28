import { escapeHtml } from '../../../services/escape';
import type { PxGuest, PxHost } from '../../../services/proxmoxApi';
import type { UnitGroup } from '../../../services/infraUnits';
import {
    guestRam, type AttentionItem, type FleetNode, type FleetStore, type FleetTotals,
} from '../../../services/proxmoxOverview';
import {
    amount, amountOf, attentionRowsHtml, bareHtml, barHtml, bookmarkMarkHtml, boxHtml, cellsHtml, calmHtml, chartHtml, dotHtml, faceEditHtml, faceHtml, footHtml,
    heroHtml, icon, kvHtml, levelDot, LINE_1, LINE_2, metersHtml, meterLevel, panelButtonHtml, panelHeadHtml, sayHtml, symbolHtml, techHtml, threeHtml,
    type AttentionRow, type T, type Tone,
} from '../infra/infra.template';

export type { T };

/**
 * The markup of the Proxmox page, as pure functions.
 *
 * Everything that comes from a hypervisor — names of machines, nodes, stores and
 * hosts, the kind of a store, the names of tasks — is written by somebody else
 * and goes through escapeHtml here and nowhere else. Text the page itself says
 * arrives through `t`, so these can be read and tested without the i18n singleton.
 */

/** How the page formats what depends on the language. */
export interface Fmt {
    num: (n: number) => string;
    /** A percentage given as 0–100, with up to one decimal. */
    pct: (n: number) => string;
    bytes: (n: number) => string;
    dec: (n: number) => string;
    /** An uptime in words, in full and in short, for the place it goes in. */
    uptime: (sec: number) => { long: string; short: string };
}

const e = escapeHtml;
const cap = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1);
const cpuWord = (t: T) => t('widget.telemetry.cpu');
const ramWord = (t: T) => t('widget.telemetry.ram');
const threads = (n: number, t: T, fmt: Fmt): string => `${cap(t('proxmox.threads'))}: ${fmt.num(n)}`;

// ── Overview ───────────────────────────────────────────────────────────────

export interface OverviewData {
    totals: FleetTotals;
    attention: AttentionItem[];
    nodes: FleetNode[];
    stores: FleetStore[];
    hosts: PxHost[];
    cpuSpark: number[];
    /** The memory curve, for the miniature beside the figure. */
    memSpark: number[];
    /** Whether there is a curve to draw yet. */
    chart: boolean;
    /** The chooser of the range, drawn. */
    ranges: string;
    /** Whether the latest tasks are offered: a token that may not read them has no box. */
    tasks: boolean;
    faceOf: (hostId: string, vmid: number) => string;
}

/** What an item of the attention list says: its headline and the line under it. */
export function reasonText(a: AttentionItem, stores: FleetStore[], t: T, fmt: Fmt): { title: string; note: string } {
    const name = { name: a.title };
    switch (a.reason) {
        case 'outage': return { title: t('infra.is_stopped', name), note: t('infra.bookmark_down', { bookmark: a.link ?? '' }) };
        case 'cpu': case 'node_cpu': return { title: t('infra.tight_cpu', name), note: `${cpuWord(t)}: ${fmt.pct(a.value)}` };
        case 'mem': case 'node_mem': return { title: t('infra.tight_mem', name), note: `${ramWord(t)}: ${fmt.pct(a.value)}` };
        case 'node_disk': return { title: t('infra.almost_full', name), note: `${t('widget.proxmox.disk')}: ${fmt.pct(a.value)}` };
        case 'store_full': {
            const s = stores.find(x => x.hostId === a.hostId && x.name === a.ref);
            return { title: t('infra.almost_full', name), note: `${t('infra.in_use', { value: fmt.pct(a.value) })}${s ? ` · ${t('infra.free', { value: fmt.bytes(Math.max(0, s.total - s.used)) })}` : ''}` };
        }
        default: return { title: t('monitorpage.att_down', name), note: t(a.error || 'proxmox.connection_error') };
    }
}

const goAttrs = (a: AttentionItem): string => `data-go="${e(a.kind)}" data-host="${e(a.hostId)}" data-ref="${e(a.ref)}"`;
/** The button that goes with what the page opens on. A host that does not answer has nothing to open. */
const VIEW_KEY = { guest: 'proxmoxpage.view_machine', node: 'proxmoxpage.view_node', store: 'infra.view_storage' } as const;

function attentionRows(o: OverviewData, t: T, fmt: Fmt): AttentionRow[] {
    return o.attention.map(a => {
        const said = reasonText(a, o.stores, t, fmt);
        const face = a.kind === 'guest' ? faceHtml(o.faceOf(a.hostId, Number(a.ref))) : symbolHtml(a.kind === 'store' ? 'disk' : 'server');
        return { face, title: said.title, note: `${said.note}${o.hosts.length > 1 && a.kind !== 'host' ? ` · ${a.hostName}` : ''}`, tone: a.tone, attrs: goAttrs(a) };
    });
}

/** A node as a row: its name, where it is and its three loads. */
export function nodeRowHtml(n: FleetNode, showHost: boolean, t: T, fmt: Fmt): string {
    return `<button type="button" class="row row--meters" data-go="node" data-host="${e(n.hostId)}" data-ref="${e(n.name)}">${levelDot(Math.max(n.cpu, n.mem, n.disk))}
        <span class="row__t"><b>${e(n.name)}</b><span>${showHost ? `${e(n.hostName)} · ` : ''}${e(threads(n.threads, t, fmt))}</span></span>
        ${metersHtml([[cpuWord(t), n.cpu], [ramWord(t), n.mem], [t('widget.proxmox.disk'), n.disk]].map(([label, percent]) => ({ label: label as string, percent: percent as number, text: fmt.pct(percent as number) })))}</button>`;
}

const storeAttrs = (s: FleetStore): string => `data-go="store" data-host="${e(s.hostId)}" data-ref="${e(s.name)}" data-node="${e(s.node)}"`;
const pctHtml = (percent: number, fmt: Fmt): string => {
    const l = meterLevel(percent);
    return `<b${l === 'ok' ? '' : ` class="t-${l}"`}>${e(fmt.pct(percent))}</b>`;
};
const freeText = (s: FleetStore, t: T, fmt: Fmt): string => t('infra.free', { value: fmt.bytes(Math.max(0, s.total - s.used)) });

/** A store in the overview: how full, and what is left. */
export function storeRowHtml(s: FleetStore, showHost: boolean, t: T, fmt: Fmt): string {
    return `<button type="button" class="row row--meters" ${storeAttrs(s)}><span class="row__t"><b>${e(s.name)}</b><span>${showHost ? `${e(s.hostName)} · ` : ''}${e(s.kind)}</span></span>
        <span class="wide">${barHtml(s.percent)}</span><span class="row__r row__r--m">${pctHtml(s.percent, fmt)}${e(freeText(s, t, fmt))}</span></button>`;
}

/** A store in its own tab, with room for the amounts. */
export function storeWideHtml(s: FleetStore, t: T, fmt: Fmt): string {
    return `<button type="button" class="row row--meters" ${storeAttrs(s)}>${levelDot(s.percent)}<span class="row__t"><b>${e(s.name)}</b><span>${e(s.kind)} · ${e(s.shared ? t('proxmoxpage.shared') : s.node)}</span></span>
        <span class="wide wide--2">${barHtml(s.percent)}</span><span class="row__r row__r--l"><b>${e(`${fmt.bytes(s.used)} ${t('dockerpage.of_limit', { limit: fmt.bytes(s.total) })}`)}</b>${e(freeText(s, t, fmt))}</span>
        <span class="row__r row__r--s">${pctHtml(s.percent, fmt)}</span></button>`;
}

/** The three overviews are read alike: how it goes and what needs a look, the machines it runs on, and then the detail. */
export function overviewHtml(o: OverviewData, t: T, fmt: Fmt): string {
    const tt = o.totals;
    const showHost = o.hosts.length > 1;
    const share = (used: number, total: number) => (total > 0 ? (used / total) * 100 : 0);
    const of = (limit: string) => t('dockerpage.of_limit', { limit });
    const memPct = share(tt.memUsed, tt.memTotal);
    const storePct = share(tt.storeUsed, tt.storeTotal);
    const rows = attentionRows(o, t, fmt);
    const first = o.attention[0];
    const more = rows.length > 1 ? ` · ${t('infra.filter_warn')}: ${fmt.num(rows.length)}` : '';

    const hero = heroHtml(first ? {
        icon: 'server', tone: first.tone, title: rows[0].title, note: rows[0].note + more,
        button: first.kind === 'host' ? undefined : { label: t(VIEW_KEY[first.kind]), attrs: goAttrs(first) },
    } : { icon: 'server', tone: 'ok', title: t('infra.hero_ok'), note: t('proxmoxpage.hero_ok_note') }, [
        {
            label: t('proxmox.machines'), value: fmt.num(tt.running), unit: of(fmt.num(tt.guests)), bar: share(tt.running, tt.guests), barLevel: 'ok',
            sub: [`LXC: ${fmt.num(tt.lxc)} · VM: ${fmt.num(tt.vm)}`, `${t('proxmox.stopped_count')}: ${fmt.num(tt.stopped)}`],
        },
        {
            label: cpuWord(t), value: fmt.num(Math.round(tt.cpu)), unit: '%', bar: tt.cpu, spark: o.cpuSpark,
            sub: [`${t('proxmox.nodes')}: ${fmt.num(tt.nodes)}`, threads(tt.threads, t, fmt)],
        },
        tt.memTotal ? {
            label: ramWord(t), ...amountOf(fmt.bytes(tt.memUsed), fmt.bytes(tt.memTotal), of), bar: memPct, spark: o.memSpark,
            sub: [t('infra.in_use', { value: fmt.pct(memPct) }), t('infra.free', { value: fmt.bytes(tt.memTotal - tt.memUsed) })],
        } : { label: ramWord(t), value: '—' },
        tt.storeTotal ? {
            label: t('proxmox.storage'), ...amountOf(fmt.bytes(tt.storeUsed), fmt.bytes(tt.storeTotal), of), bar: storePct,
            sub: [t('infra.in_use', { value: fmt.pct(storePct) }), t('infra.free', { value: fmt.bytes(tt.storeTotal - tt.storeUsed) })],
        } : { label: t('proxmox.storage'), value: '—' },
    ]);

    const nodes = o.nodes.length ? cellsHtml(o.nodes.map(n => nodeRowHtml(n, showHost, t, fmt))) : calmHtml(t(o.hosts.length ? 'dockerpage.none' : 'proxmox.not_configured'));
    const fullest = o.stores.toSorted((a, b) => b.percent - a.percent).slice(0, 4);
    const stores = fullest.length
        ? boxHtml(t('proxmox.storage'), fullest.map(s => storeRowHtml(s, showHost, t, fmt)).join(''), footHtml('', t('infra.view_storage'), 'data-totab="storage"'))
        : boxHtml(t('proxmox.storage'), calmHtml(t('dockerpage.none')));
    const chart = chartHtml('fleet', [{ name: cpuWord(t), color: LINE_1 }, { name: ramWord(t), color: LINE_2 }], o.ranges, o.chart, t('dockerpage.collecting'));

    const tasks = o.tasks ? boxHtml(t('proxmoxpage.latest_tasks'), '<div id="ov-tasks"></div>', footHtml('', t('monitorpage.view_all'), 'data-totab="tasks"')) : '';

    return `${hero}<div class="cols">${boxHtml(t('infra.usage'), chart)}${boxHtml(t('dockerpage.attention'), attentionRowsHtml(rows, t))}</div>
        ${boxHtml(t('proxmox.nodes'), nodes)}
        ${tasks ? `<div class="cols cols--even">${tasks}${stores}</div>` : stores}`;
}

// ── The inventory of machines ──────────────────────────────────────────────

/** One machine as the inventory sees it. */
export interface GuestView {
    hostId: string;
    hostName: string;
    showHost: boolean;
    guest: PxGuest;
    /** The bookmark that backs it, if any. */
    link: string;
    /** The face's address, already resolved; '' for none. */
    face: string;
    selected: boolean;
}

const dotTone = (v: GuestView): Tone | '' =>
    !v.guest.running ? (v.link ? 'bad' : '') : v.guest.cpu >= 90 ? 'warn' : 'ok';
/** Stopped on purpose is dimmed; stopped with a bookmark that depends on it is not: that one is to be seen. */
const offClass = (v: GuestView): string => (v.guest.running ? '' : v.link ? ' is-bad' : ' is-off');
const stateWord = (g: PxGuest, t: T): string => cap(t(g.running ? 'docker.state_running' : 'docker.state_stopped'));
const kindText = (g: PxGuest): string => `${g.kind === 'lxc' ? 'LXC' : 'VM'} ${g.vmid}`;
const whereText = (v: GuestView): string => `${kindText(v.guest)} · ${v.guest.node}${v.showHost ? ` · ${v.hostName}` : ''}`;
const attrs = (v: GuestView): string => `data-host="${e(v.hostId)}" data-vmid="${v.guest.vmid}"`;
const offText = (v: GuestView, t: T): string => `${stateWord(v.guest, t)}${v.link ? ` · ${t('infra.bookmark_down', { bookmark: v.link })}` : ''}`;

export function cardHtml(v: GuestView, t: T, fmt: Fmt): string {
    const g = v.guest;
    const body = g.running
        ? `<span class="ln">CPU ${barHtml(g.cpu)}<b>${e(fmt.pct(g.cpu))}</b></span><span class="ln">RAM ${barHtml(guestRam(g))}<b>${e(fmt.bytes(g.mem))}</b></span>`
        : `<span class="unit__off${v.link ? ' t-bad' : ''}">${e(offText(v, t))}</span>`;
    return `<button type="button" class="unit${offClass(v)}${v.selected ? ' is-sel' : ''}" ${attrs(v)}><span class="unit__h">${faceHtml(v.face)}<span class="unit__t"><b class="cut" title="${e(g.name)}">${e(g.name) || '—'}</b><small class="cut" title="${e(whereText(v))}">${e(whereText(v))}</small></span>${bookmarkMarkHtml(v.link, t)}${dotHtml(dotTone(v))}</span>
        <span class="unit__b">${body}</span></button>`;
}

export function rowHtml(v: GuestView, t: T, fmt: Fmt): string {
    const g = v.guest;
    const loads = g.running
        ? `<span class="mv">${barHtml(g.cpu)}<b>${e(fmt.pct(g.cpu))}</b></span><span class="mv">${barHtml(guestRam(g))}<b>${e(fmt.bytes(g.mem))}</b></span>`
        : `<span class="two ${v.link ? 't-bad' : 'dim'}">${e(offText(v, t))}</span>`;
    return `<button type="button" class="tr${offClass(v)}${v.selected ? ' is-sel' : ''}" ${attrs(v)}><span class="nm">${dotHtml(dotTone(v))}${faceHtml(v.face, 'sm')}<span class="cut">${e(g.name) || '—'}</span></span><span class="dim">${e(whereText(v))}</span>${loads}<span>${bookmarkMarkHtml(v.link, t)}</span></button>`;
}

export function listHeadHtml(t: T): string {
    return `<div class="tr tr--h" aria-hidden="true"><span>${e(t('infra.col_name'))}</span><span>${e(t('proxmoxpage.col_where'))}</span><span>CPU</span><span>RAM</span><span></span></div>`;
}

/** The inventory: groups of cards or rows. `viewOf` turns a unit id back into what it draws. */
export function inventoryHtml(groups: UnitGroup[], view: 'cards' | 'list', viewOf: (id: string) => GuestView | undefined, t: T, fmt: Fmt, withHeads: boolean): string {
    return groups.map(g => {
        const views = g.units.map(u => viewOf(u.id)).filter((x): x is GuestView => !!x);
        if (!views.length) return '';
        const head = withHeads ? `<div class="group__h"><span class="gpill">${e(g.name)}</span><span class="rule"></span></div>` : '';
        const body = view === 'cards'
            ? `<div class="cards">${views.map(v => cardHtml(v, t, fmt)).join('')}</div>`
            : `<div class="tbl">${listHeadHtml(t)}${views.map(v => rowHtml(v, t, fmt)).join('')}</div>`;
        return `<section class="group">${head}${body}</section>`;
    }).join('');
}

export const noMatchHtml = (t: T, filtered: boolean): string =>
    bareHtml(filtered ? calmHtml(t('infra.no_match'), t('infra.no_match_note')) : calmHtml(t('widget.proxmox.empty')));

/** A hypervisor that did not answer, in its own words. */
export function hostErrorHtml(key: string, hostName: string, t: T): string {
    return `<div class="err" role="alert">${icon('alert', 18)}<span><b>${e(hostName)}</b> ${e(t(key))}</span></div>`;
}

// ── Storage ────────────────────────────────────────────────────────────────

/** A box for each hypervisor, with its stores from the fullest to the emptiest. */
export function storageTabHtml(stores: FleetStore[], t: T, fmt: Fmt): string {
    if (!stores.length) return bareHtml(calmHtml(t('dockerpage.none')));
    return [...new Set(stores.map(s => s.hostId))].map((id, i) => {
        const mine = stores.filter(s => s.hostId === id).sort((a, b) => b.percent - a.percent);
        return boxHtml(mine[0].hostName, mine.map(s => storeWideHtml(s, t, fmt)).join(''), '', i ? '' : 'box--first');
    }).join('');
}

// ── The side panel ─────────────────────────────────────────────────────────

export interface GuestDrawer {
    view: GuestView;
    hostName: string;
    /** The history in its box, drawn, or '' while it has not arrived. */
    chart: string;
    canPower: boolean;
    busy: boolean;
    bookmarkUrl: string;
    hasChosenIcon: boolean;
    uptime: number;
}

export function guestHeadHtml(d: GuestDrawer, t: T): string {
    const g = d.view.guest;
    return panelHeadHtml({
        face: faceEditHtml(d.view.face, `data-icon="${g.vmid}"`, t), name: g.name, tone: dotTone(d.view),
        line: `${stateWord(g, t)} · ${whereText(d.view)}`, bookmark: d.bookmarkUrl ? { url: d.bookmarkUrl, label: d.view.link } : undefined,
    }, t);
}

/** An uptime as a figure: in words when they are few, and in short when they are not. */
const upFig = (fmt: Fmt, sec: number): string => { const u = fmt.uptime(sec); return u.long.length <= 8 ? u.long : u.short; };

export function guestSummaryHtml(d: GuestDrawer, t: T, fmt: Fmt): string {
    const g = d.view.guest;
    const top = g.running
        ? threeHtml([
            { label: 'CPU', ...amount(fmt.pct(g.cpu)), bar: g.cpu },
            { label: 'RAM', ...amount(fmt.bytes(g.mem)), bar: guestRam(g) },
            { label: t('proxmox.uptime'), ...amount(upFig(fmt, d.uptime)) },
        ])
        : sayHtml(d.view.link ? 'bad' : 'warn', t('proxmoxpage.stopped_note') + (d.view.link ? ` · ${t('infra.bookmark_down', { bookmark: d.view.link })}` : ''));
    const known = g.running && g.mem_total > 0;
    return `${top}${d.chart}${boxHtml(t('proxmoxpage.details'), kvHtml([
        [e(t('detect.host')), e(d.hostName)],
        [e(t('widget.api.extra_node')), e(g.node)],
        [e(t('docker.host_type')), e(`${cap(t(g.kind === 'lxc' ? 'proxmox.container' : 'proxmox.vm'))} · ${g.vmid}`)],
        ...(known ? [[e(ramWord(t)), e(`${fmt.bytes(g.mem)} ${t('dockerpage.of_limit', { limit: fmt.bytes(g.mem_total) })} · ${fmt.pct(guestRam(g))}`)] as [string, string]] : []),
        ...(g.running ? [[e(t('proxmox.uptime')), e(fmt.uptime(d.uptime).long)] as [string, string]] : []),
        [e(t('proxmox.bookmark')), e(d.view.link || t('infra.no_bookmark'))],
    ]))}`;
}

export function guestFooterHtml(d: GuestDrawer, t: T): string {
    const g = d.view.guest;
    return [
        d.canPower ? (g.running
            ? panelButtonHtml({ label: t('widget.proxmox.shut_down'), icon: 'stop', attrs: 'data-power="1"', bad: true, off: d.busy })
            : panelButtonHtml({ label: t('docker.action_start'), icon: 'play', attrs: 'data-power="1"', off: d.busy })) : '',
        d.bookmarkUrl ? panelButtonHtml({ label: t('proxmox.open_bookmark'), icon: 'link', attrs: `data-open="${e(d.bookmarkUrl)}"` }) : '',
        d.hasChosenIcon ? panelButtonHtml({ label: t('proxmox.icon_clear'), icon: 'rotate', attrs: 'data-icon-clear="1"', square: true }) : '',
    ].join('');
}

export interface NodeDrawer {
    node: FleetNode;
    /** CPU and memory history in its box, drawn. */
    chart: string;
    uptime: number;
    load: string;
    /** The hypervisor, and whether it is a cluster. */
    host: string;
}

export function nodeHeadHtml(n: FleetNode, showHost: boolean, t: T): string {
    return panelHeadHtml({
        face: symbolHtml('server', 'xl'), name: n.name, tone: meterLevel(Math.max(n.cpu, n.mem, n.disk)),
        line: `${t('widget.api.extra_node')}${showHost ? ` · ${n.hostName}` : ''} · ${t('proxmox.machines')}: ${n.guests}`,
    }, t);
}

export function nodeSummaryHtml(d: NodeDrawer, t: T, fmt: Fmt): string {
    const n = d.node;
    const both = (used: number, total: number) => e(`${fmt.bytes(used)} ${t('dockerpage.of_limit', { limit: fmt.bytes(total) })}`);
    return `${threeHtml([
        { label: 'CPU', ...amount(fmt.pct(n.cpu)), bar: n.cpu },
        { label: 'RAM', ...amount(fmt.pct(n.mem)), bar: n.mem },
        { label: t('widget.proxmox.disk'), ...amount(fmt.pct(n.disk)), bar: n.disk },
    ])}${d.chart}${boxHtml(t('proxmoxpage.details'), kvHtml([
        [e(t('detect.host')), e(d.host)],
        ...(n.cores > 0 ? [[e(cap(t('proxmox.cores'))), e(fmt.num(n.cores))] as [string, string]] : []),
        [e(cap(t('proxmox.threads'))), e(fmt.num(n.threads))],
        [e(ramWord(t)), both(n.mem_used, n.mem_total)],
        ...(n.disk_total > 0 ? [[e(t('widget.proxmox.disk')), both(n.disk_used, n.disk_total)] as [string, string]] : []),
        [e(t('proxmox.uptime')), e(fmt.uptime(d.uptime).long)],
        [e(cap(t('proxmox.load'))), e(d.load)],
    ]))}`;
}

export function storeHeadHtml(s: FleetStore, showHost: boolean, t: T): string {
    return panelHeadHtml({
        face: symbolHtml('disk', 'xl'), name: s.name, tone: meterLevel(s.percent),
        line: `${t('proxmox.storage')} · ${s.kind}${showHost ? ` · ${s.hostName}` : ''}`,
    }, t);
}

export function storeSummaryHtml(s: FleetStore, t: T, fmt: Fmt): string {
    const free = fmt.bytes(Math.max(0, s.total - s.used));
    const warn = s.percent >= 90 ? sayHtml('bad', `${t('proxmox.almost_full')} · ${t('infra.free', { value: free })}`) : '';
    return `${warn}${threeHtml([
        { label: t('proxmox.used'), ...amount(fmt.pct(s.percent)), bar: s.percent },
        { label: t('proxmox.used'), ...amount(fmt.bytes(s.used)) },
        { label: t('widget.api.label.freespace'), ...amount(free) },
    ])}${boxHtml(t('proxmoxpage.details'), kvHtml([
        [e(t('docker.host_type')), techHtml(s.kind)],
        [e(t('detect.host')), e(s.hostName)],
        [e(t('widget.api.extra_node')), e(s.shared ? t('proxmoxpage.shared') : s.node)],
        [e(t('proxmox.used')), e(`${fmt.bytes(s.used)} ${t('dockerpage.of_limit', { limit: fmt.bytes(s.total) })}`)],
    ]))}`;
}
