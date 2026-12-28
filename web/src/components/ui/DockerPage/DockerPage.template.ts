import { escapeHtml } from '../../../services/escape';
import { containerName, type DockerContainer, type DockerHost } from '../../../services/dockerShared';
import { stateLevel, stateKey, type ContainerStats, type DockerDetail, type HostRows, type LogLine } from '../../../services/dockerPage';
import { attentionReason, niceMax, type DiskTotals, type AttentionItem, type AttentionReason, type DockerTotals, type LinkOf, type ProjectRow } from '../../../services/dockerOverview';
import type { UnitGroup } from '../../../services/infraUnits';
import {
    amount, amountOf, attentionRowsHtml, bareHtml, barHtml, bookmarkMarkHtml, boxHtml, cellsHtml, calmHtml, chartHtml, dotHtml, faceEditHtml, faceHtml, footHtml,
    heroHtml, icon, kvHtml, LINE_1, LINE_2, metersHtml, panelButtonHtml, panelHeadHtml, sayHtml, symbolHtml, techHtml, threeHtml,
    type AttentionRow, type FigSpec, type T, type Tone,
} from '../infra/infra.template';

export type { T };

/**
 * The markup of the Docker page, as pure functions.
 *
 * Everything that comes from a container — its name, image, paths, variable
 * names, and above all what it prints — is written by somebody else and goes
 * through escapeHtml here and nowhere else. Text the page itself says arrives
 * through `t`, so these can be read and tested without the i18n singleton.
 */

/** How the page formats what depends on the language. */
export interface Fmt {
    /** A moment, in the app's language. */
    date: (iso: string) => string;
    /** A whole number. */
    num: (n: number) => string;
    /** A percentage, with one decimal. */
    pct: (n: number) => string;
    /** A size in bytes. */
    bytes: (n: number) => string;
    /** A figure with up to two decimals. */
    dec: (n: number) => string;
}

const e = escapeHtml;

const tech = techHtml;
const cap1 = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1);

// ── What a container's state looks like ────────────────────────────────────

/** The dot a container wears: green running, amber when it needs a look, red when it is failing, grey when stopped. */
export function dotTone(c: DockerContainer, linked = false): Tone | '' {
    const reason = attentionReason(c, linked);
    if (reason === 'unhealthy' || reason === 'failed' || reason === 'outage') return 'bad';
    if (reason === 'restarting' || reason === 'paused') return 'warn';
    return stateLevel(c.State || c.Status) === 'up' ? 'ok' : '';
}

const REASON_KEYS: Record<AttentionReason, string> = {
    unhealthy: 'dockerpage.why_unhealthy',
    restarting: 'dockerpage.why_restarting',
    failed: 'dockerpage.why_failed',
    outage: 'docker.state_stopped',
    paused: 'dockerpage.why_paused',
    memory: 'dockerpage.kpi_memory',
    host_down: 'docker.connection_error',
};

export function reasonText(reason: AttentionReason, exitCode: number | undefined, t: T, value?: number): string {
    // A container listed for its memory says how much of its limit it has used, the number its bar shows.
    if (reason === 'memory') return `${t(REASON_KEYS[reason])}: ${Math.round(value ?? 0)}%`;
    return t(REASON_KEYS[reason], { code: String(exitCode ?? '') });
}

/** What the list says of each: that is what happened, and the line under it is why. */
const TITLE_KEYS: Record<AttentionReason, string> = {
    unhealthy: 'dockerpage.att_unhealthy',
    restarting: 'dockerpage.att_restarting',
    failed: 'infra.is_stopped',
    outage: 'infra.is_stopped',
    paused: 'dockerpage.att_paused',
    memory: 'infra.tight_mem',
    host_down: 'monitorpage.att_down',
};
const TONES: Record<AttentionReason, Tone> = { unhealthy: 'bad', restarting: 'warn', failed: 'bad', outage: 'bad', paused: 'warn', memory: 'bad', host_down: 'bad' };

const HEALTH_KEYS: Record<string, string> = {
    healthy: 'dockerpage.health_healthy',
    unhealthy: 'dockerpage.health_unhealthy',
    starting: 'dockerpage.health_starting',
};

/** The chip for a container's own check; nothing when it has none. */
export function healthChip(health: string | undefined, t: T): string {
    if (!health) return '';
    const tone = health === 'healthy' ? 'ok' : health === 'unhealthy' ? 'bad' : 'warn';
    return `<span class="chip chip--${tone}">${e(HEALTH_KEYS[health] ? t(HEALTH_KEYS[health]) : health)}</span>`;
}

// ── Overview ───────────────────────────────────────────────────────────────

export interface OverviewData {
    totals: DockerTotals;
    attention: AttentionItem[];
    projects: ProjectRow[];
    hosts: HostRows[];
    /** The last readings, for the small lines under the figures. */
    cores: number[];
    mem: number[];
    /** Whether there is enough history to draw. */
    chart: boolean;
    hostNames: Record<string, string>;
    /** What Docker holds on disk across the hosts in view. `state` says whether that is still being measured or no host could say. */
    disk: { totals: DiskTotals; state: 'ready' | 'measuring' | 'unavailable' };
    /** The bookmark a container serves, by host and name. */
    linkOf: LinkOf;
    /** The icon of a container, by host and name; without it the attention list draws the board's own. */
    faceOf?: (hostId: string, name: string) => string;
    /** What each host's running containers use, as a share of the host; null where the host did not say how big it is. */
    hostUse: Record<string, { cpu: number | null; mem: number | null }>;
    /** What the hosts in view have, when every one of them said; null otherwise, and the figures are read against what was seen. */
    capacity: { cores: number; physical: number; mem: number } | null;
}

/** What needs a look, worded. A stopped container that a bookmark depends on says which service goes with it. */
export function attentionRows(items: AttentionItem[], showHost: boolean, hostNames: Record<string, string>, t: T, faceOf?: OverviewData['faceOf']): AttentionRow[] {
    return items.map(a => {
        const down = a.reason === 'host_down';
        const why = a.reason === 'outage' && a.link ? t('infra.bookmark_down', { bookmark: a.link })
            : a.error ? t(a.error) : reasonText(a.reason, a.exitCode, t, a.value)
                + (a.link && a.reason === 'failed' ? ` · ${t('infra.bookmark_down', { bookmark: a.link })}` : '');
        return {
            face: down ? symbolHtml('server') : faceHtml(faceOf?.(a.hostId, a.name) ?? ''),
            title: t(TITLE_KEYS[a.reason], { name: a.name }),
            note: why + (showHost && !down ? ` · ${hostNames[a.hostId] ?? ''}` : ''),
            tone: TONES[a.reason],
            attrs: down ? `data-hostcard="${e(a.hostId)}"` : `data-host="${e(a.hostId)}" data-name="${e(a.name)}"`,
        };
    });
}

/**
 * What Docker holds on disk. Docker cannot say how big the host's disk is, only
 * what it keeps on it, so the bar is the share nothing uses any more: what a
 * prune would give back. It is never a warning.
 */
export function storageFig(disk: OverviewData['disk'], t: T, fmt: Fmt): FigSpec {
    const label = t('proxmox.storage');
    if (disk.state !== 'ready') return { label, value: '—', sub: [t(disk.state === 'measuring' ? 'dockerpage.storage_measuring' : 'dockerpage.storage_old')] };
    const d = disk.totals;
    const share = d.total > 0 ? (d.reclaimable / d.total) * 100 : 0;
    return {
        label, ...amount(fmt.bytes(d.total)), bar: d.total > 0 ? share : undefined, barLevel: 'ok',
        sub: [`${t('dockerpage.reclaimable')}: ${fmt.bytes(d.reclaimable)}`, d.total > 0 ? fmt.pct(share) : ''],
    };
}

/** What Docker holds on disk, item by item: the rest of the storage figure, in a window of its own. */
export function diskModalHtml(d: DiskTotals, t: T, fmt: Fmt): string {
    const line = (label: string, n: number): [string, string] => [e(label), e(fmt.bytes(n))];
    return bareHtml(kvHtml([
        line(t('dockerpage.storage_images'), d.images), line(t('dockerpage.unused'), d.unused), line(t('dockerpage.storage_volumes'), d.volumes),
        line(t('dockerpage.storage_cache'), d.cache), line(t('docker.containers'), d.containers), line(t('dockerpage.reclaimable'), d.reclaimable),
        [`<b>${e(t('proxmox.storage'))}</b>`, `<b>${e(fmt.bytes(d.total))}</b>`],
    ]));
}

const TYPE_KEYS: Record<string, string> = { agent: 'docker.host_tag_agent', tcp: 'docker.host_type_tcp', tls: 'docker.host_type_tls', local: 'docker.host_type_local' };
const upCount = (list: DockerContainer[]): number => list.filter(c => stateLevel(c.State || c.Status) === 'up').length;
const runningOf = (up: number, total: number, t: T, fmt: Fmt): string => `${t('infra.filter_up')}: ${fmt.num(up)} ${t('dockerpage.of_limit', { limit: fmt.num(total) })}`;

/** A project as a row: how its containers are doing, each one named beside the dot of its own state. */
function projectRowHtml(p: ProjectRow, mine: DockerContainer[], o: OverviewData, showHost: boolean, t: T, fmt: Fmt): string {
    const tones = mine.map(c => dotTone(c, !!o.linkOf(p.host.id, containerName(c))));
    const tone: Tone = tones.includes('bad') ? 'bad' : tones.includes('warn') ? 'warn' : 'ok';
    return `<button type="button" class="row row--meters" data-project="${e(p.name)}">${dotHtml(tone)}<span class="row__t"><b>${e(p.name)}</b><span>${e(runningOf(p.running, p.total, t, fmt))}${showHost ? ` · ${e(p.host.name)}` : ''}</span></span>
        <span class="pips">${mine.map((c, i) => `<span>${dotHtml(tones[i])}<span class="cut">${e(containerName(c))}</span></span>`).join('')}</span></button>`;
}

function hostRowHtml(h: HostRows, o: OverviewData, t: T, fmt: Fmt): string {
    const use = o.hostUse[h.host.id];
    const where = `${h.host.engine === 'podman' ? 'Podman · ' : ''}${t(TYPE_KEYS[h.host.type] ?? 'docker.host_type')}`;
    const right = h.error ? `<span class="row__r t-bad host__why">${e(t(h.error))}</span>`
        : use && use.cpu !== null && use.mem !== null
            ? metersHtml([{ label: 'CPU', percent: use.cpu, text: fmt.pct(use.cpu) }, { label: 'RAM', percent: use.mem, text: fmt.pct(use.mem) }])
            : h.loaded ? `<span class="row__r">${e(runningOf(upCount(h.containers), h.containers.length, t, fmt))}</span>` : '';
    return `<button type="button" class="row row--meters" data-hostcard="${e(h.host.id)}" title="${e(runningOf(upCount(h.containers), h.containers.length, t, fmt))}">${dotHtml(h.error ? 'bad' : 'ok')}<span class="row__t"><b>${e(h.host.name)}</b><span>${h.host.url ? `${tech(h.host.url)} · ` : ''}${e(where)}</span></span>${right}</button>`;
}

/** In the order of the Proxmox overview: how it goes and what needs a look, the hosts, and then the projects. */
export function overviewHtml(o: OverviewData, t: T, fmt: Fmt): string {
    const tt = o.totals;
    const showHost = o.hosts.length > 1;
    const of = (limit: string) => t('dockerpage.of_limit', { limit });
    // With the size of the hosts the CPU is a share of them; without it (an agent from before the call) it is read against the chart's own top.
    const cap = o.capacity;
    const cpuTop = niceMax(Math.max(tt.cores, ...o.cores));
    const cpuPct = cap ? Math.min(100, (tt.cores / cap.cores) * 100) : (tt.cores / cpuTop) * 100;
    const memBase = cap ? cap.mem : tt.memLimit;
    const memShare = memBase > 0 ? (tt.memUsed / memBase) * 100 : 0;
    const rows = attentionRows(o.attention, showHost, o.hostNames, t, o.faceOf);
    const first = o.attention[0];
    const more = rows.length > 1 ? ` · ${t('infra.filter_warn')}: ${fmt.num(rows.length)}` : '';

    const hero = heroHtml(first ? {
        icon: 'docker', tone: TONES[first.reason], title: rows[0].title, note: rows[0].note + more,
        button: first.reason === 'host_down' ? undefined : { label: t('dockerpage.view_container'), attrs: rows[0].attrs },
    } : { icon: 'docker', tone: 'ok', title: t('infra.hero_ok'), note: t('dockerpage.hero_ok_note') }, [
        {
            label: t('dockerpage.kpi_containers'), value: fmt.num(tt.running), unit: of(fmt.num(tt.total)), bar: tt.total ? (tt.running / tt.total) * 100 : 0, barLevel: 'ok',
            sub: [`${t('dockerpage.projects')}: ${fmt.num(tt.projects)}`, `${t('infra.filter_off')}: ${fmt.num(tt.stopped)}`],
        },
        cap ? {
            label: t('dockerpage.kpi_cpu'), value: fmt.num(Math.round(cpuPct)), unit: '%', bar: cpuPct, spark: o.cores,
            sub: [`${t('docker.hosts')}: ${fmt.num(o.hosts.length)}`, t('dockerpage.host_threads', { count: fmt.num(cap.cores) })],
        } : {
            label: t('dockerpage.kpi_cpu'), value: fmt.dec(tt.cores), unit: t('dockerpage.cores_in_use'), bar: cpuPct, barLevel: 'ok', spark: o.cores,
            sub: [t('dockerpage.reporting', { count: fmt.num(tt.reporting) }), t('dockerpage.bar_scale', { cores: fmt.dec(cpuTop) })],
        },
        !tt.reporting ? { label: t('widget.telemetry.ram'), value: '—' } : memBase > 0 ? {
            label: t('widget.telemetry.ram'), ...amountOf(fmt.bytes(tt.memUsed), fmt.bytes(memBase), of), bar: memShare, spark: o.mem,
            sub: [t('infra.in_use', { value: fmt.pct(memShare) }), t('infra.free', { value: fmt.bytes(Math.max(0, memBase - tt.memUsed)) })],
        } : { label: t('widget.telemetry.ram'), ...amount(fmt.bytes(tt.memUsed)), spark: o.mem },
        storageFig(o.disk, t, fmt),
    ]);

    const projects = o.projects.length
        ? cellsHtml(o.projects.map(p => projectRowHtml(p, o.hosts.filter(h => h.host.id === p.host.id).flatMap(h => h.containers.filter(c => c.Project === p.name)), o, showHost, t, fmt)), true)
        : calmHtml(t('dockerpage.no_projects'));
    const chart = chartHtml('session', cap
        ? [{ name: t('widget.telemetry.cpu'), color: LINE_1 }, { name: t('widget.telemetry.ram'), color: LINE_2 }]
        : [{ name: t('dockerpage.cores_in_use'), color: LINE_1 }, { name: t('dockerpage.mem_of_limit'), color: LINE_2 }],
    `<span class="chip" title="${e(t('dockerpage.session_history'))}">${e(cap1(t('dockerpage.live')))}</span>`, o.chart, t('dockerpage.collecting'));
    const foot = o.disk.state === 'ready'
        ? footHtml(`${t('dockerpage.unused')}: ${fmt.bytes(o.disk.totals.unused)}`, t('infra.view_storage'), 'data-act="disk-more"')
        : `<span>${e(t(o.disk.state === 'measuring' ? 'dockerpage.storage_measuring' : 'dockerpage.storage_old'))}</span>`;

    return `${hero}<div class="cols">${boxHtml(t('infra.usage'), chart)}${boxHtml(t('dockerpage.attention'), attentionRowsHtml(rows, t))}</div>
        ${boxHtml(t('docker.hosts'), cellsHtml(o.hosts.map(h => hostRowHtml(h, o, t, fmt))), foot)}
        ${boxHtml(t('dockerpage.projects'), projects)}`;
}

// ── The inventory ──────────────────────────────────────────────────────────

/** One container as the inventory sees it. */
export interface UnitView {
    hostId: string;
    hostName: string;
    showHost: boolean;
    container: DockerContainer;
    stats?: ContainerStats;
    /** The label of the bookmark it serves, or ''. */
    link: string;
    /** The face's address, already resolved; '' for none. */
    face: string;
    selected: boolean;
}

/** Why a container that is not running is not, in one line. */
function stoppedText(c: DockerContainer, link: string, t: T): string {
    const failed = typeof c.ExitCode === 'number' && c.ExitCode !== 0;
    return [failed ? reasonText('failed', c.ExitCode ?? undefined, t) : cap1(t(stateKey(c.State || c.Status))), link ? t('infra.bookmark_down', { bookmark: link }) : ''].filter(Boolean).join(' · ');
}

/** What a running container has to say for itself before its image: that its check fails, or has not finished. */
const healthText = (c: DockerContainer, t: T): string =>
    c.Health === 'unhealthy' ? t('dockerpage.why_unhealthy') : c.Health && c.Health !== 'healthy' ? (HEALTH_KEYS[c.Health] ? t(HEALTH_KEYS[c.Health]) : c.Health) : '';

const stateClass = (c: DockerContainer, link: string): string =>
    stateLevel(c.State || c.Status) === 'up' ? '' : dotTone(c, !!link) === 'bad' ? ' is-bad' : ' is-off';

const dataAttrs = (v: UnitView): string => `data-host="${e(v.hostId)}" data-name="${e(containerName(v.container))}"`;

export function cardHtml(v: UnitView, t: T, fmt: Fmt): string {
    const c = v.container;
    const tone = dotTone(c, !!v.link);
    const s = v.stats;
    const body = stateLevel(c.State || c.Status) === 'up'
        ? `<span class="ln">CPU ${barHtml(s ? Math.min(100, s.CPUPercent) : 0)}<b>${s ? e(fmt.pct(s.CPUPercent)) : '—'}</b></span><span class="ln">RAM ${barHtml(s?.MemPercent ?? 0)}<b>${s ? e(fmt.bytes(s.MemUsed)) : '—'}</b></span>`
        : `<span class="unit__off${tone === 'bad' ? ' t-bad' : ''}">${e(stoppedText(c, v.link, t))}</span>`;
    const image = c.Image || '—';
    const health = healthText(c, t);
    // The name of the image is what tells one from another; where it comes from is in the panel.
    const sub = health ? `<small class="cut ${tone === 'bad' ? 't-bad' : 't-warn'}" title="${e(health)}">${e(health)}</small>`
        : `<small class="cut" title="${e(image)}">${tech(image.split('/').pop() || image)}${v.showHost ? ` · ${e(v.hostName)}` : ''}</small>`;
    return `<button type="button" class="unit${stateClass(c, v.link)}${v.selected ? ' is-sel' : ''}" ${dataAttrs(v)}><span class="unit__h">${faceHtml(v.face)}<span class="unit__t"><b class="cut" title="${e(containerName(c))}">${e(containerName(c)) || '—'}</b>${sub}</span>${bookmarkMarkHtml(v.link, t)}${dotHtml(tone)}</span>
        <span class="unit__b">${body}</span></button>`;
}

export function rowHtml(v: UnitView, t: T, fmt: Fmt): string {
    const c = v.container;
    const tone = dotTone(c, !!v.link);
    const s = v.stats;
    const loads = stateLevel(c.State || c.Status) === 'up'
        ? `<span class="mv">${barHtml(s ? Math.min(100, s.CPUPercent) : 0)}<b>${s ? e(fmt.pct(s.CPUPercent)) : '—'}</b></span><span class="mv">${barHtml(s?.MemPercent ?? 0)}<b>${s ? e(fmt.bytes(s.MemUsed)) : '—'}</b></span>`
        : `<span class="two ${tone === 'bad' ? 't-bad' : 'dim'}">${e(stoppedText(c, v.link, t))}</span>`;
    const health = healthText(c, t);
    return `<button type="button" class="tr${stateClass(c, v.link)}${v.selected ? ' is-sel' : ''}" ${dataAttrs(v)}><span class="nm">${dotHtml(tone)}${faceHtml(v.face, 'sm')}<span class="cut">${e(containerName(c)) || '—'}</span></span>
        <span class="dim" title="${e(c.Image || '')}">${health ? `<span class="${tone === 'bad' ? 't-bad' : 't-warn'}">${e(health)}</span>` : `${tech(c.Image || '—')}${v.showHost ? ` · ${e(v.hostName)}` : ''}`}</span>${loads}<span>${bookmarkMarkHtml(v.link, t)}</span></button>`;
}

export function listHeadHtml(t: T): string {
    return `<div class="tr tr--h" aria-hidden="true"><span>${e(t('infra.col_name'))}</span><span>${e(t('dockerpage.image'))}</span><span>CPU</span><span>RAM</span><span></span></div>`;
}

/** The inventory: groups of cards or rows. `viewOf` turns a unit id back into what it draws. */
export function inventoryHtml(groups: UnitGroup[], view: 'cards' | 'list', viewOf: (id: string) => UnitView | undefined, t: T, fmt: Fmt, withHeads: boolean): string {
    return groups.map(g => {
        const views = g.units.map(u => viewOf(u.id)).filter((x): x is UnitView => !!x);
        if (!views.length) return '';
        const head = withHeads
            ? `<div class="group__h"><span class="gpill">${e(g.name || t('dockerpage.no_project'))}</span><span class="rule"></span></div>`
            : '';
        const body = view === 'cards'
            ? `<div class="cards">${views.map(v => cardHtml(v, t, fmt)).join('')}</div>`
            : `<div class="tbl">${listHeadHtml(t)}${views.map(v => rowHtml(v, t, fmt)).join('')}</div>`;
        return `<section class="group">${head}${body}</section>`;
    }).join('');
}

/** A host that did not answer, in its own words. */
export function hostErrorHtml(key: string, hostName: string, t: T): string {
    return `<div class="err" role="alert">${icon('alert', 18)}<span><b>${e(hostName)}</b> ${e(t(key))}</span></div>`;
}

export const noMatchHtml = (t: T, filtered: boolean): string =>
    bareHtml(filtered ? calmHtml(t('infra.no_match'), t('infra.no_match_note')) : calmHtml(t('docker.no_containers')));

// ── The side panel ─────────────────────────────────────────────────────────

export interface DrawerHeadData {
    host: DockerHost;
    container: DockerContainer;
    link: string;
    /** The address of its bookmark, or ''. */
    bookmarkUrl: string;
    face: string;
}

/** Its face, its name, and how it is and where in one line. */
export function drawerHeadHtml(d: DrawerHeadData, t: T): string {
    const c = d.container;
    const reason = attentionReason(c, !!d.link);
    const state = reason && reason !== 'outage' ? reasonText(reason, c.ExitCode ?? undefined, t) : healthText(c, t) || cap1(t(stateKey(c.State || c.Status)));
    return panelHeadHtml({
        face: faceEditHtml(d.face, 'data-icon="1"', t), name: containerName(c), tone: dotTone(c, !!d.link), line: `${state} · ${d.host.name}`,
        bookmark: d.bookmarkUrl ? { url: d.bookmarkUrl, label: d.link } : undefined,
    }, t);
}

export interface FooterData {
    container: DockerContainer;
    canControl: boolean;
    busy: boolean;
    /** Where the service answers: its bookmark's address, or the one the container advertises or publishes. */
    bookmarkUrl: string;
    /** Whether that address is a bookmark's. Without a bookmark the action says "Open service", not "Open bookmark". */
    bookmarked?: boolean;
    hasChosenIcon: boolean;
}

/** The actions: start for what is stopped, restart and stop for what runs. Nothing without the permission. */
export function footerHtml(d: FooterData, t: T): string {
    const running = stateLevel(d.container.State || d.container.Status) !== 'off';
    // The agent that serves this very page must not be stopped from it.
    const isAgent = containerName(d.container) === 'lastboard-agent';
    const btn = (action: string, ic: 'play' | 'rotate' | 'stop', label: string, off = false, bad = false) =>
        panelButtonHtml({ label, title: label, icon: d.busy ? 'refresh' : ic, spin: d.busy, attrs: `data-action="${action}"`, bad, off: d.busy || off });
    const control = !d.canControl ? ''
        : running
            ? btn('restart', 'rotate', t('docker.action_restart')) + btn('stop', 'stop', isAgent ? t('docker.action_stop_disabled') : t('docker.action_stop'), isAgent, true)
            : btn('start', 'play', t('docker.action_start'));
    const open = t(d.bookmarked === false ? 'monitorpage.open_service' : 'proxmox.open_bookmark');
    return control
        + (d.bookmarkUrl ? panelButtonHtml({ label: open, title: open, icon: 'link', attrs: `data-open="${e(d.bookmarkUrl)}"` }) : '')
        + (d.hasChosenIcon ? panelButtonHtml({ label: t('proxmox.icon_clear'), icon: 'rotate', attrs: 'data-icon-clear="1"', square: true }) : '');
}

/** `0.0.0.0:8080 → 80/tcp`; an IPv6 address is bracketed, an unpublished port is only the container's. */
export function portText(p: { container: string; host_ip: string; host_port: string }): string {
    if (!p.host_port) return p.container;
    const ip = p.host_ip.includes(':') ? `[${p.host_ip}]` : (p.host_ip || '0.0.0.0');
    return `${ip}:${p.host_port} → ${p.container}`;
}

const none = (t: T): string => calmHtml(t('dockerpage.none'));

/** What the container has received and sent since it started: the two totals, each under its arrow's name. */
export function networkHtml(s: ContainerStats, t: T, fmt: Fmt): string {
    const part = (arrow: string, key: string, bytes: number | undefined) =>
        `<span class="dim" title="${e(t(key))}">${arrow}</span> ${e(fmt.bytes(bytes ?? 0))}`;
    return `<span dir="ltr">${part('↓', 'dockerpage.net_received', s.NetRx)}&nbsp;&nbsp;&nbsp;${part('↑', 'dockerpage.net_sent', s.NetTx)}</span>`;
}

/** Why it is not running, as a sentence: 137 is how the system says it ended it, nearly always for want of memory. */
function stoppedSay(d: DockerDetail, link: string, t: T): string {
    const why = d.exit_code === 137 ? t('dockerpage.exit_killed') : d.exit_code !== 0 ? t('dockerpage.why_failed', { code: String(d.exit_code) }) : t('dockerpage.stopped_note');
    return sayHtml(d.exit_code !== 0 || link ? 'bad' : 'warn', link ? `${why} · ${t('infra.bookmark_down', { bookmark: link })}` : why);
}

/** The summary tab: live readings, or why there are none; then the facts and the ports. */
export function summaryTabHtml(d: DockerDetail, c: DockerContainer, stats: ContainerStats | undefined, link: string, t: T, fmt: Fmt): string {
    const running = stateLevel(d.state) !== 'off';
    const date = (iso?: string) => (iso ? e(fmt.date(iso)) : '—');
    const top = running
        ? threeHtml([
            stats ? { label: 'CPU', ...amount(fmt.pct(stats.CPUPercent)), bar: Math.min(100, stats.CPUPercent) } : { label: 'CPU', value: '—' },
            stats ? { label: 'RAM', ...amount(fmt.bytes(stats.MemUsed)), bar: stats.MemPercent } : { label: 'RAM', value: '—' },
            { label: t('dockerpage.restarts'), value: fmt.num(d.restart_count) },
        ])
        : stoppedSay(d, link, t);
    const facts: [string, string][] = [[t('dockerpage.image'), tech(d.image)], [t('dockerpage.project'), c.Project ? tech(c.Project) : e(t('dockerpage.no_project'))]];
    if (d.health) facts.push([t('dockerpage.health'), healthChip(d.health, t)]);
    facts.push([t('dockerpage.started'), date(d.started_at)]);
    // A stopped container is asked how it ended; a running one has not.
    if (!running && d.finished_at) facts.push([t('dockerpage.finished'), date(d.finished_at)]);
    if (!running || d.exit_code !== 0) facts.push([t('dockerpage.exit_code'), tech(String(d.exit_code))]);
    // A running count since it started, when the daemon lists an interface: no history, only what Docker holds.
    if (running && stats?.HasNet) facts.push([t('dockerpage.network_since_start'), networkHtml(stats, t, fmt)]);
    facts.push([t('dockerpage.restart_policy'), tech(d.restart_policy || 'no')]);
    if (!running) facts.push([t('dockerpage.restarts'), e(fmt.num(d.restart_count))]);
    facts.push([t('dockerpage.created'), date(d.created)]);
    if (d.tty) facts.push([t('dockerpage.terminal'), e(t('dockerpage.yes'))]);
    facts.push([t('proxmox.bookmark'), e(link || t('infra.no_bookmark'))]);
    const ports = d.ports.length ? d.ports.map(p => `<div class="kv">${tech(portText(p))}</div>`).join('') : none(t);
    return `${top}${boxHtml(t('proxmoxpage.details'), kvHtml(facts.map(([k, v]) => [e(k), v])))}${boxHtml(t('dockerpage.ports'), ports)}`;
}

/** The environment tab: the names, never the values. */
export function envTabHtml(d: DockerDetail, t: T): string {
    const names = d.env.length ? `<div class="names">${d.env.map(n => `<code dir="ltr">${e(n)}</code>`).join('')}</div>` : none(t);
    return `<p class="nt">${e(t('dockerpage.env_note'))}</p>${boxHtml(t('dockerpage.env'), names)}`;
}

/** The mounts and networks tab. */
export function mountsTabHtml(d: DockerDetail, t: T): string {
    const mounts = d.mounts.length
        ? d.mounts.map(m => `<div class="row"><span class="row__t row__t--wrap"><b>${tech(m.destination)}</b><span>${m.type ? e(m.type) + ' · ' : ''}${tech(m.name || m.source)}</span></span><span class="row__r">${e(t(m.read_only ? 'dockerpage.read_only' : 'dockerpage.read_write'))}</span></div>`).join('')
        : none(t);
    const nets = d.networks.length ? kvHtml(d.networks.map(n => [tech(n.name), n.ipv4 ? tech(n.ipv4) : '—'])) : none(t);
    return `${boxHtml(t('dockerpage.mounts'), mounts, '', 'box--first')}${boxHtml(t('dockerpage.networks'), nets)}`;
}

// ── The containers beside the log ──────────────────────────────────────────

export interface LogChoice { hostId: string; hostName: string; name: string; tone: Tone | '' }

/** The Logs tab: the containers of each host, and the place of the log. The select stands for the list where it does not fit. */
export function logsShellHtml(t: T): string {
    return `<div class="logs"><div class="logs__l"><div class="logv__bar"><label class="search">${icon('search', 14)}<input id="lg-find" type="search" autocomplete="off" placeholder="${e(t('docker.search_containers'))}" aria-label="${e(t('docker.search_containers'))}"></label></div><div class="logs__list" id="lg-list"></div></div>
        <div class="logs__r"><div class="logs__pick"><app-select id="lg-pick"></app-select></div><div id="lg-slot-page" class="logv-slot"></div></div></div>`;
}

export function logListHtml(list: LogChoice[], chosen: string, t: T): string {
    if (!list.length) return calmHtml(t('infra.no_match'));
    return [...new Set(list.map(x => x.hostId))].map(id => {
        const mine = list.filter(x => x.hostId === id);
        return `<h4 class="cut">${e(mine[0].hostName)}</h4>${mine.map(x => { const key = `${x.hostId}/${x.name}`; return `<button type="button" class="pick${x.tone ? '' : ' is-off'}" data-log="${e(key)}"${key === chosen ? ' aria-current="true"' : ''}>${dotHtml(x.tone)}<span class="cut">${e(x.name)}</span></button>`; }).join('')}`;
    }).join('');
}

// ── The log ────────────────────────────────────────────────────────────────

/** The log viewer, built once: it is moved between the Logs tab and the drawer, so its state is one. */
export function logViewerHtml(t: T, moreCount: string): string {
    const tg = (id: string, ic: 'down' | 'clock' | 'copy', key: string, pressed = true) =>
        `<button type="button" class="ibtn" id="${id}"${pressed ? ' aria-pressed="false"' : ''} title="${e(t(key))}" aria-label="${e(t(key))}">${icon(ic, 14)}</button>`;
    return `<div class="logv">
        <div class="logv__bar">
            <label class="search">${icon('filter', 14)}<input id="lg-q" type="search" autocomplete="off" placeholder="${e(t('dockerpage.filter_lines'))}" aria-label="${e(t('dockerpage.filter_lines'))}"></label>
            ${tg('lg-follow', 'down', 'dockerpage.follow')}${tg('lg-ts', 'clock', 'dockerpage.timestamps')}${tg('lg-copy', 'copy', 'dockerpage.copy', false)}
        </div>
        <div class="logv__note" id="lg-top"><span id="lg-note" hidden>${e(t('dockerpage.logs_truncated'))}</span><button type="button" class="lnk" id="lg-more">${e(t('dockerpage.load_more', { count: moreCount }))}</button></div>
        <div class="logbox" id="lg-box" role="log" aria-live="off" tabindex="0"></div>
        <div class="logv__state" id="lg-state" hidden></div>
    </div>`;
}

/**
 * One log line. The text is the container's, so it is escaped; the stream says
 * whether it is an error line, and `stamp` is the time as the person reads it.
 */
export function logLineHtml(l: LogLine, stamp: string): string {
    const err = l.stream === 'err';
    return `<div class="ll${err ? ' ll--err' : ''}"><time class="ll__t" datetime="${e(l.t)}">${e(stamp)}</time><span class="ll__x">${e(l.text)}</span></div>`;
}
