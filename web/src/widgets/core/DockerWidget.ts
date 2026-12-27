import { i18n } from '../../services/i18n';
import { boardOf, readShared } from '../../services/board';
import { WidgetContentHelper } from '../../services/widgetContentHelper';
import {
    type ContainerCfgEntry,
    containerName,
    type DockerContainer,
    type DockerHost,
    fetchContainers,
    hostRef,
    dockerRead,
    hostErrorKey,
    isDemoMode,
} from '../../services/dockerShared';
import { fetchDockerSettings, hostsForWidget } from '../../services/dockerHosts';
import { fetchDetail, fetchDiskUsage, fetchHostSize, pageErrorKey, runAction, type ContainerAction, type ContainerStats } from '../../services/dockerPage';
import { chosenDockerIcon } from '../../services/dockerIcons';
import { dockerLinkFor, loadDockerLinks } from '../../services/dockerLinks';
import {
    answeredWith, containerSel, dockerEntries, dockerShows, dockerSpec, loneStopped,
    type DockerEntry, type DockerWidgetInput, type WHost, type WSize,
} from '../../services/dockerWidget';
import { resolveIconUrl } from '../../services/iconUrl';
import { accessAllows } from '../../services/access';
import { infraBytes, infraNumber } from '../../services/infraFigures';
import { shortSpan } from '../../services/serviceWidgets';
import { userStore } from '../../store/userStore';
import { eventBus, EVENTS } from '../../services/EventBus';
import { whenVisible } from '../../services/whenVisible';
import { holdReading } from '../../services/infraReadings';
import { InfraTile } from '../shell/infraTile';
import type { Shape } from '../shell/figure';
import { readLook } from '../../services/widgetLook';
import { arrive } from '../shell/arrive';

// ── Types ───────────────────────────────────────────────────────────────────

interface DockerWidgetConfig {
    widgetId: 'docker';
    /** Which of the account's hosts this widget shows; none stored means all of them. */
    hostIds?: string[];
    containerConfig?: Record<string, ContainerCfgEntry>;
    /** Each host's containers in the order they were arranged in. See dockerContainers.ts. */
    containerOrder?: Record<string, string[]>;
    /** Whether a container nobody has chosen yet is shown. On unless it is `false`. */
    showNew?: boolean;
    /** The tile's name, drawn as a pill on its border by the grid. Not used here. */
    title?: string;
    /** How often the container list is re-listed, in seconds. */
    refreshSec?: number;
    /** What was turned on or off of what it shows. See DOCKER_PARTS. */
    show?: Record<string, boolean>;
    /** Whether the foot leads to the page. On unless it is `false`. */
    showAll?: boolean;
    /** What there was before `show`, still read from a widget that has not been saved since. */
    metrics?: Record<string, boolean>;
    showNode?: boolean;
    /** On a board somebody else shared: read by the server for whoever looks. */
    shared?: boolean;
}

/** What the server answers for a shared one: only the containers its owner lets be seen. */
interface SharedReading {
    hosts: { id: string; name: string; error?: string; containers: DockerContainer[]; size?: WSize; images?: number }[];
    stats: Record<string, ContainerStats>;
    icons: Record<string, string>;
    settings: { parts: Record<string, ContainerCfgEntry>; order: Record<string, string[]> };
}

/** Its list and its figures come together. */
const SHARED_REFRESH_SEC = 10;

/** Matches the monitor widget's default, and its options in the config modal. */
const DEFAULT_REFRESH_SEC = 60;
/** Counting the images makes a host measure its disk, so it is asked for seldom. */
const IMAGES_EVERY_MS = 30 * 60_000;

// ── Helpers ─────────────────────────────────────────────────────────────────

function demoStats(): ContainerStats {
    const cpu = Math.random() * 18 + 0.4;      // 0.4% – 18%
    const memPct = Math.random() * 40 + 8;     // 8% – 48%
    const memLimit = 2 * 1024 * 1024 * 1024;   // 2 GiB
    return {
        CPUPercent: cpu,
        MemPercent: memPct,
        MemUsed: (memPct / 100) * memLimit,
        MemLimit: memLimit,
    };
}

// ── Widget ───────────────────────────────────────────────────────────────────

/**
 * Per-host state. `failed` means the last attempt didn't work, which is a
 * different thing from `everLoaded`: a host that went quiet after answering
 * still has containers worth showing (greyed), while one that never answered
 * has nothing to show but the fact that it's unreachable.
 */
type HostState = WHost;

/**
 * The containers of the hosts you chose, beside the things they serve. A click on a row opens the Docker
 * page with that container in its panel; an account that may, starts, stops and restarts them from here.
 */
class DockerWidget extends HTMLElement {
    private _itemId: number = 0;
    private _config: DockerWidgetConfig = { widgetId: 'docker' };
    /** The account's hosts this widget draws: its chosen ones, switched on and usable. */
    private _hosts: DockerHost[] = [];
    private _onHostsChanged = () => { this.loadContainers(); };

    private _byHost: HostState[] = [];
    private _stats: Map<string, ContainerStats> = new Map();
    /**
     * Rounds of readings, counted as they are asked for: one that answers after a later one has nothing to say. The
     * last to answer wins, not the last asked for, or a server slower than the refresh would never be drawn.
     */
    private _round = { asked: 0, hosts: 0, drawn: 0 };
    private _sizes: Map<string, WSize> = new Map();
    private _icons: Record<string, string> = {};
    private _arranged: Pick<DockerWidgetConfig, 'containerConfig' | 'containerOrder'> = {};
    private _loading = false;
    private _pollingTimer: ReturnType<typeof setTimeout> | null = null;
    /** Goes up each time the poll is stopped, which tells a poll still waiting that it is not the current one. */
    private _pollRun = 0;
    /** When the container the foot names stopped, by its id; null while it is being asked, or not known. */
    private _stopped: Map<string, number | null> = new Map();
    private _images: { count: number | null; at: number } = { count: null, at: 0 };
    private readonly _tile: InfraTile;

    /** Re-lists containers, so one started elsewhere shows up on its own. */
    private _listTimer: ReturnType<typeof setInterval> | null = null;

    private _unsubscribeDashboard: (() => void) | null = null;
    private _unsubscribeI18n: (() => void) | null = null;
    private _unsubscribeUser: (() => void) | null = null;

    static get observedAttributes() { return ['item-id', 'content']; }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        // No heading of its own: the tile's name, when it has one, is the pill on its border.
        this._tile = new InfraTile(this, {
            spec: () => dockerSpec(this.input()),
            shape: () => readLook(this._config),
            all: () => !this._config.shared && eventBus.emit(EVENTS.SHOW_DOCKER_PAGE, { tab: 'containers' }),
            open: sel => !this._config.shared && eventBus.emit(EVENTS.SHOW_DOCKER_PAGE, { tab: 'containers', sel, panel: true }),
            ask: (action, sel) => this.ask(action, sel),
            act: (action, sel) => this.act(action, sel),
        });
    }

    attributeChangedCallback(name: string, _old: string, val: string) {
        if (name === 'item-id') {
            this._itemId = parseInt(val) || 0;
        }
        if (name === 'content') {
            try {
                const d = typeof val === 'string' ? JSON.parse(val) : val;
                if (d?.widgetId === 'docker') {
                    const upcomingIds: string[] = Array.isArray(d.hostIds) ? d.hostIds : [];
                    const idsChanged = JSON.stringify(upcomingIds) !== JSON.stringify(this._config.hostIds ?? []);

                    if (idsChanged || this._config.widgetId !== 'docker') {
                        this._config = { ...d, widgetId: 'docker', hostIds: upcomingIds };
                        this.loadContainers();
                    } else {
                        this._config = { ...d, widgetId: 'docker', hostIds: upcomingIds };
                    }
                }
            } catch (_) { }
        }
    }

    /** The tile as it would be with another look, for the settings to show before it is saved. */
    drawnWith(shape: Shape, draft?: object, size?: { w: number; h: number }): string {
        const saved = this._config;
        if (draft) this._config = { ...draft, widgetId: 'docker', hostIds: saved.hostIds } as typeof saved;
        try { return this._tile.drawnWith(shape, null, size); } finally { this._config = saved; }
    }

    connectedCallback() {
        arrive(this);
        this._tile.connect();
        const saved = WidgetContentHelper.parse(boardOf(this).getState().items.find(i => i.id === this._itemId)?.content);
        if (saved.shared) this._config = { ...saved, widgetId: 'docker', hostIds: [] };
        this.refreshBody();
        this.loadContainers();
        this.restartListTimer();

        this._unsubscribeDashboard = boardOf(this).subscribe((state) => {
            if (this._itemId) {
                const item = (Array.isArray(state.items) ? state.items : [])
                    .find((i) => i.id === this._itemId);
                if (item?.content) {
                    try {
                        const c = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
                        if (c?.widgetId === 'docker') {
                            const incomingIds: string[] = Array.isArray(c.hostIds) ? c.hostIds : [];
                            const hostsChanged = JSON.stringify(incomingIds) !== JSON.stringify(this._config.hostIds ?? []);

                            if (hostsChanged) {
                                this._config = { ...c, widgetId: 'docker', hostIds: incomingIds };
                                this.loadContainers();
                                this.restartListTimer();
                            } else {
                                // Saved from the config modal: visibility, names, readings,
                                // order and interval all land here.
                                const intervalChanged = Number(c.refreshSec) !== Number(this._config.refreshSec);
                                const before = JSON.stringify(this.drawnConfig());
                                this._config = { ...c, widgetId: 'docker', hostIds: incomingIds };
                                if (JSON.stringify(this.drawnConfig()) !== before) {
                                    this.refreshBody();
                                    // A reading just turned on needs its numbers.
                                    this.startStatsPolling();
                                    void this.loadExtras();
                                }
                                if (intervalChanged) this.restartListTimer();
                            }
                        }
                    } catch (_) { }
                }
            }
        });

        this._unsubscribeI18n = i18n.subscribe(() => this.refreshBody());
        // What the account may do decides which buttons there are.
        this._unsubscribeUser = userStore.subscribe(() => this.refreshBody());

        // Hosts are added, renamed and switched off in Preferences; the widget
        // follows without a reload.
        eventBus.on(EVENTS.DOCKER_CHANGED, this._onHostsChanged);
    }

    disconnectedCallback() {
        this._tile.disconnect();
        this.stopPolling();
        this.stopListTimer();
        this._unsubscribeDashboard?.();
        this._unsubscribeI18n?.();
        this._unsubscribeUser?.();
        eventBus.off(EVENTS.DOCKER_CHANGED, this._onHostsChanged);
    }

    /** What decides how the tile is drawn: the settings a repaint has to follow. */
    private drawnConfig() {
        const c = this._config;
        return [c.containerConfig, c.containerOrder, c.showNew !== false, c.show, c.showAll !== false, c.metrics, c.showNode !== false, readLook(c)];
    }

    // ── Starting and stopping ────────────────────────────────────────────────

    private entryOf(sel: string): DockerEntry | undefined {
        return dockerEntries(this.input()).find(e => containerSel(e) === sel);
    }

    /** Starting one asks nothing, as on the page; what leaves somebody without a service is asked first. */
    private ask(action: string, sel: string) {
        const entry = action === 'stop' || action === 'restart' ? this.entryOf(sel) : undefined;
        if (!entry) return null;
        const button = i18n.t(action === 'stop' ? 'docker.action_stop' : 'docker.action_restart');
        const message = i18n.t(action === 'stop' ? 'dockerpage.confirm_stop' : 'dockerpage.confirm_restart', { name: containerName(entry.c) });
        return { title: button, message, button };
    }

    private async act(action: string, sel: string): Promise<void> {
        if (action === 'logs') {
            eventBus.emit(EVENTS.SHOW_DOCKER_PAGE, { tab: 'containers', sel, panel: true, drawer: 'logs' });
            return;
        }
        // Looked up again: the list may have been read afresh while the question was open.
        const entry = this.entryOf(sel);
        if (!entry) return;
        try {
            await runAction(entry.host.host, entry.c.ID, action as ContainerAction);
            eventBus.emit(EVENTS.NOTIFY, { message: i18n.t('docker.action_success'), type: 'success' });
            // The daemon takes a moment to report the new state.
            await new Promise(done => setTimeout(done, 600));
        } catch (err) {
            const key = pageErrorKey(err);
            eventBus.emit(EVENTS.NOTIFY, { message: i18n.t(key === 'docker.connection_error' ? 'docker.action_error' : key), type: 'error' });
        }
        await this.loadContainers(true);
    }

    // ── List refresh ─────────────────────────────────────────────────────────
    // Separate from the stats poll: that one updates numbers on rows that are
    // already drawn, this one asks which containers exist at all.

    private stopListTimer() {
        if (this._listTimer !== null) {
            clearInterval(this._listTimer);
            this._listTimer = null;
        }
    }

    private restartListTimer() {
        this.stopListTimer();
        const sec = this._config.shared ? SHARED_REFRESH_SEC
            : Number(this._config.refreshSec) > 0
                ? Number(this._config.refreshSec)
                : DEFAULT_REFRESH_SEC;
        this._listTimer = setInterval(whenVisible(() => this.loadContainers(true)), sec * 1000);
    }

    // ── Data fetching ────────────────────────────────────────────────────────

    /**
     * Re-lists every configured host, in parallel.
     *
     * `silent` is what the refresh timer passes: the rows on screen are still
     * valid, so they stay put instead of collapsing and back every interval.
     * Only the first load clears the view.
     *
     * A host that fails keeps whatever it last returned; the render greys those
     * rows rather than dropping them, so one machine going quiet doesn't
     * reshuffle the whole widget.
     */
    private async loadContainers(silent = false) {
        if (this._config.shared) return this.loadShared();
        // Which hosts, first: the account's list is the truth, and what this
        // widget chose is only a filter over it. Failing to read it leaves the
        // widget with no hosts, which it says in its own words.
        const run = ++this._round.asked;
        try {
            const settings = await fetchDockerSettings();
            if (run < this._round.hosts) return;
            this._round.hosts = run;
            this._icons = settings.icons ?? {};
            this._hosts = hostsForWidget(settings.hosts, this._config.hostIds);
        } catch {
            if (run < this._round.hosts) return;
            this._hosts = [];
        }
        // A widget taken off the board while it waited asks for nothing more and starts no poll:
        // nothing would stop it afterwards.
        if (!this.isConnected) return;
        const hosts = this._hosts;
        // The bookmarks a container serves arrive on their own and repaint when they do.
        loadDockerLinks().then(() => { if (this.isConnected) this.refreshBody(); }).catch(() => { });

        if (!hosts.length && !isDemoMode()) {
            this._round.drawn = run;
            this.stopPolling();
            this._loading = false;
            this._byHost = [];
            this.refreshBody();
            return;
        }

        this.stopPolling();
        if (!silent) {
            this._loading = true;
            this._byHost = [];
            this._stats.clear();
            this.refreshBody();
        }

        const previous = new Map(this._byHost.map(s => [s.host.id, s]));

        const listed = await Promise.all(hosts.map(async (host): Promise<HostState> => {
            const before = previous.get(host.id);
            try {
                return {
                    host,
                    containers: await fetchContainers(host),
                    failed: false,
                    everLoaded: true,
                };
            } catch (err) {
                return {
                    host,
                    containers: before?.containers ?? [],
                    failed: true,
                    everLoaded: before?.everLoaded ?? false,
                    errorKey: hostErrorKey(err),
                };
            }
        }));
        if (!this.isConnected || run < this._round.drawn) return;
        this._round.drawn = run;

        this._byHost = listed;
        this._loading = false;
        // What the page opens on when a row of this tile is clicked.
        holdReading('docker', this._byHost.map(s => ({
            host: s.host, containers: s.containers, loaded: s.everLoaded, ...(s.failed ? { error: s.errorKey || 'docker.connection_error' } : {}),
        })));
        this.refreshBody();
        this.startStatsPolling();
        void this.loadSizes();
        void this.loadExtras();
    }

    /** How big each host is, asked once: what the CPU of its containers is read against. A host that cannot say has no scale. */
    /** Everything a shared one draws, in one reading. A host that fails keeps what it last had. */
    private async loadShared() {
        const run = ++this._round.asked;
        this._loading = !this._byHost.length;
        const reading = await readShared<SharedReading>(this, this._itemId).catch(() => null);
        if (!this.isConnected || run < this._round.drawn) return;
        this._round.drawn = run;
        this._loading = false;
        const previous = new Map(this._byHost.map(s => [s.host.id, s]));
        if (reading) {
            this._byHost = reading.hosts.map(h => {
                const before = previous.get(h.id);
                return {
                    host: { id: h.id, name: h.name, type: 'local' }, containers: h.error ? before?.containers ?? [] : h.containers,
                    failed: !!h.error, everLoaded: !h.error || !!before?.everLoaded, errorKey: h.error,
                };
            });
            this._hosts = this._byHost.map(s => s.host);
            this._stats = new Map(Object.entries(reading.stats));
            this._sizes = new Map(reading.hosts.flatMap(h => (h.size ? [[h.id, h.size]] : [])));
            const counts = reading.hosts.flatMap(h => h.images ?? []);
            this._images.count = counts.length ? counts.reduce((a, b) => a + b, 0) : null;
            this._icons = reading.icons;
            this._arranged = { containerConfig: reading.settings.parts, containerOrder: reading.settings.order };
        } else if (this._byHost.length) {
            this._byHost = this._byHost.map(s => ({ ...s, failed: true }));
        } else {
            this._hosts = [{ id: '', name: '', type: 'local' }];
            this._byHost = [{ host: this._hosts[0]!, containers: [], failed: true, everLoaded: false }];
        }
        this.refreshBody();
    }

    private async loadSizes() {
        await Promise.all(this._byHost.filter(s => !s.failed && !this._sizes.has(s.host.id)).map(async s => {
            try {
                const size = await fetchHostSize(s.host);
                if (size.cores > 0 && size.mem_total > 0) this._sizes.set(s.host.id, size);
            } catch { /* no scale */ }
        }));
        this.refreshBody();
    }

    /** What is asked for only when the tile says it: since when the one stopped is stopped, and how many images there are. */
    private async loadExtras() {
        if (this._config.shared) return;
        const entry = dockerShows(this._config, 'notice') ? loneStopped(dockerEntries(this.input())) : null;
        const asks: Promise<void>[] = [];
        if (!entry) this._stopped.clear();
        else if (!this._stopped.has(entry.c.ID)) {
            this._stopped.clear();
            this._stopped.set(entry.c.ID, null);
            asks.push(fetchDetail(entry.host.host, entry.c.ID).then(d => {
                const at = Date.parse(d.finished_at || '');
                // One that never ran says the year 1.
                if (at > 0 && this._stopped.has(entry.c.ID)) this._stopped.set(entry.c.ID, at);
            }, () => { /* the foot says it is stopped, and not since when */ }));
        }
        const hosts = this._byHost.filter(s => !s.failed).map(s => s.host);
        if (hosts.length && dockerShows(this._config, 'images') && Date.now() - this._images.at > IMAGES_EVERY_MS) {
            this._images.at = Date.now();
            asks.push(Promise.all(hosts.map(h => fetchDiskUsage(h).then(u => (u.available ? u.images.count : null), () => null))).then(counts => {
                const known = counts.filter((n): n is number => n !== null);
                this._images.count = known.length ? known.reduce((a, b) => a + b, 0) : null;
            }));
        }
        if (!asks.length) return;
        await Promise.all(asks);
        if (this.isConnected) this.refreshBody();
    }

    private stopPolling() {
        this._pollRun++;
        if (this._pollingTimer !== null) {
            clearTimeout(this._pollingTimer);
            this._pollingTimer = null;
        }
    }

    private startStatsPolling() {
        this.stopPolling();
        if (this._config.shared) return;
        const run = this._pollRun;
        const poll = async () => {
            await this.fetchAllStats();
            // A poll stopped or replaced while it waited ends here. Whether a timer is set does not
            // tell: the one set may be its replacement's.
            if (run === this._pollRun) this._pollingTimer = setTimeout(poll, 4000);
        };
        this._pollingTimer = setTimeout(poll, 0);
    }

    /** The containers on screen, with their host: what the numbers are asked for. */
    private drawnContainers(): Array<{ container: DockerContainer; state: HostState }> {
        return dockerEntries(this.input()).map(e => ({ container: e.c, state: e.host }));
    }

    /**
     * Reads CPU and memory for the rows on screen.
     *
     * One request per host, not per container: the server reads them together and answers with a map.
     * What it asks for matters as much as how: it follows what is drawn, so a container hidden from the
     * widget is not paid for in the background. Nothing is asked when every reading is off.
     */
    private async fetchAllStats() {
        if (!(['cpu', 'mem', 'row_cpu', 'row_mem'] as const).some(p => dockerShows(this._config, p))) return;
        // A host that isn't answering has nothing to report, and asking is how
        // you turn one unreachable machine into a slow widget.
        const rows = this.drawnContainers()
            .filter(r => r.container.Status === 'running' && !r.state.failed);

        if (isDemoMode()) {
            rows.forEach(r => this._stats.set(r.container.ID, demoStats()));
            this.refreshBody();
            return;
        }

        // Group by host: the batch endpoint reads one daemon per call.
        const byHost = new Map<string, { host: DockerHost; ids: string[] }>();
        for (const { container, state } of rows) {
            const key = state.host.id;
            const entry = byHost.get(key) ?? { host: state.host, ids: [] };
            entry.ids.push(container.ID);
            byHost.set(key, entry);
        }

        // Hosts in parallel: one slow machine shouldn't hold up the others.
        await Promise.all([...byHost.values()].map(async ({ host, ids }) => {
            if (this._pollingTimer === null) return;
            let all: Record<string, ContainerStats> = {};
            try {
                const res = await dockerRead('/api/docker/stats', { ...hostRef(host), ids });
                if (res.ok) all = await res.json();
            } catch { /* the next round tells */ }
            // A container the daemon wouldn't report on is missing from the answer. It gets no number, not a zero,
            // nor the one of a while ago.
            for (const id of ids) if (all[id]) this._stats.set(id, all[id]); else this._stats.delete(id);
        }));
        this.refreshBody();
    }

    // ── Markup ───────────────────────────────────────────────────────────────

    /** The bookmark a container serves: the owner's, never one of whoever looks. */
    private linkOf(hostId: string, name: string) {
        return this._config.shared ? null : dockerLinkFor(hostId, name);
    }

    private input(): DockerWidgetInput {
        const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);
        const hasHosts = this._hosts.length > 0 || isDemoMode();
        const everythingDown = this._byHost.length > 0 && this._byHost.every(s => s.failed);
        const nothingYet = everythingDown && this._byHost.every(s => !s.everLoaded);
        let state: string | undefined;
        if (!hasHosts) state = `${t('docker.no_hosts_configured')} ${t('docker.configure_hint')}`;
        else if (this._loading) state = t('general.loading');
        else if (nothingYet) {
            // One reason is named when every host gave the same one.
            const reason = answeredWith(this._byHost[0].errorKey);
            state = t(reason && this._byHost.every(s => s.errorKey === reason) ? reason : 'docker.connection_error');
        }

        return {
            hosts: this._byHost,
            stats: Object.fromEntries(this._stats),
            sizes: Object.fromEntries(this._sizes),
            images: this._images.count,
            settings: this._config.shared ? { ...this._config, ...this._arranged, show: { ...this._config.show, logs: false } } : this._config,
            canAct: !this._config.shared && accessAllows(userStore.getUser(), 'docker_control'),
            // What its owner chose on the page, then what its bookmark wears.
            faceOf: (hostId: string, name: string) => {
                const face = chosenDockerIcon(this._icons, hostId, name) || this.linkOf(hostId, name)?.icon || '';
                return face ? resolveIconUrl(face) : '';
            },
            linkOf: (hostId: string, name: string) => { const l = this.linkOf(hostId, name); return l ? (l.label || l.url || name) : ''; },
            t,
            stoppedFor: id => {
                const at = this._stopped.get(id);
                return at ? shortSpan(Math.max(60, (Date.now() - at) / 1000)) : undefined;
            },
            num: infraNumber,
            bytes: infraBytes,
            state,
        };
    }

    private refreshBody(): void {
        this._tile.paint();
    }
}

if (!customElements.get('widget-docker')) {
    customElements.define('widget-docker', DockerWidget);
}
