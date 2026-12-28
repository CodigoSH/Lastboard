import { setupButtonHtml } from '../infra/setupButton';
import { windowOver } from '../../../services/windowOver';
import { adoptSharedStyles } from '../../../services/sharedStyles';
import { escapeHtml } from '../../../services/escape';
import { apiService } from '../../../services/apiService';
import { i18n } from '../../../services/i18n';
import { eventBus, EVENTS } from '../../../services/EventBus';
import { loadProxmoxLinks, linkFor } from '../../../services/proxmoxLinks';
import { countPending, fetchDismissed } from '../../../services/dismissedServices';
import { resolveIconUrl } from '../../../services/iconUrl';
import { loadProxmox, loadProxmoxHostList, chosenIcon, withIcon, type PxGuest, type PxHost } from '../../../services/proxmoxApi';
import { curveQuery, hostError, mergeHosts, type PxHostRef } from '../../../services/proxmoxHosts';
import { materializeIcon } from '../../../services/iconStore';
import '../IconSelectionModal/IconSelectionModal';
import '../Select/Select';
import { BRAND_CSS } from '../brand/brandMark';
import { isTypingTarget, opensSearch } from '../../../services/searchShortcut';
import { whenRefreshing } from '../../../services/refreshClock';
import { targetTab, type PageTarget } from '../../../services/pageTarget';
import { heldReading, holdReading } from '../../../services/infraReadings';
import { PageNav, type NavState } from '../../../services/pageNav';
import { dashboardStore } from '../../../store/dashboardStore';
import { userStore } from '../../../store/userStore';
import { accessAllows } from '../../../services/access';
import { byteUnit } from '../../../services/dockerOverview';
import { countTasks, isTaskFilter, TASKS_MS, type FeedTask, type TaskFilter, type TaskScope } from '../../../services/proxmoxTasks';
import {
    countUnits, groupUnits, isSortKey, isStatusFilter, passes, sortUnits, type SortKey, type StatusFilter,
} from '../../../services/infraUnits';
import {
    attentionList, fleetNodes, fleetStores, fleetTotals, guestUnits, liveHosts, unitId, uptimeParts, weightedSeries,
    type FleetNode, type FleetStore, type LinkOf,
} from '../../../services/proxmoxOverview';
import {
    actionsHtml, bareHtml, boxHtml, calmHtml, chartHtml, LINE_1, LINE_2, segHtml, shellHtml, sortOptions, tabsHtml, toolbarHtml, type ChartSpec,
} from '../infra/infra.template';
import { axisTimes, ChartStage } from '../infra/chartStage';
import {
    guestFooterHtml, guestHeadHtml, guestSummaryHtml, hostErrorHtml, inventoryHtml, noMatchHtml, nodeHeadHtml, nodeSummaryHtml,
    overviewHtml, storageTabHtml, storeHeadHtml, storeSummaryHtml, type Fmt, type GuestDrawer, type GuestView, type T,
} from './ProxmoxPage.template';
import type { Fmt as TaskFmt, TaskOwner } from './ProxmoxTasks.template';
import { feedErrorsHtml, FORBIDDEN_KEY, JournalPanel, TaskFeed, TaskList } from './ProxmoxPanels';
import infraCss from '../infra/infra.css' with { type: 'text' };
import css from './ProxmoxPage.css' with { type: 'text' };

const POLL_MS = 15000;
const VIEW_KEY = 'proxmox.view';
const SORT_KEY = 'proxmox.sort';
const GROUP_KEY = 'proxmox.group';
/** The ranges a history can be read over, as the endpoint names them. */
const RANGES = [{ id: '1h', sec: 3600 }, { id: '24h', sec: 86400 }, { id: '7d', sec: 604800 }] as const;
type Range = typeof RANGES[number]['id'];
/** How long a fleet curve is believed before it is asked again. */
const CURVE_TTL_MS = 5 * 60e3;
/** How often the tasks are asked for while only their number and the latest few are on screen. */
const TASKS_GLANCE_MS = 60e3;

function readPref(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
}
function writePref(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* a private window: it holds for this visit */ }
}

/** Why the page has nothing to show, with the way to set it up when that is what is missing. */
function hostErrorOrSetup(key: string, t: T): string {
    return `<b>${escapeHtml(t(key))}</b>${key === 'proxmox.not_configured' ? setupButtonHtml(t('settings.proxmox_add')) : ''}`;
}

interface PxSeries { range: string; cpu: number[]; mem: number[]; points: number; raw: number }

/** The product's select, as the page drives it. */
type SelectEl = HTMLElement & { options: { value: string; label: string }[]; value: string };

type Tab = 'overview' | 'machines' | 'storage' | 'tasks' | 'syslog';
const TABS: readonly Tab[] = ['overview', 'machines', 'storage', 'tasks', 'syslog'];
type DrawerTab = 'summary' | 'tasks' | 'syslog';
type Sel = { kind: 'guest' | 'node' | 'store'; hostId: string; ref: string };
type Current =
    | { kind: 'guest'; host: PxHost; guest: PxGuest }
    | { kind: 'node'; host: PxHost; node: FleetNode }
    | { kind: 'store'; host: PxHost; store: FleetStore };

interface Written {
    head: string; tabs: string; body: string; list: string; tools: string; pick: string; errs: string;
    dhead: string; dtabs: string; dbody: string; dfoot: string;
}
const blank = (): Written => ({ head: '', tabs: '', body: '', list: '', tools: '', pick: '', errs: '', dhead: '', dtabs: '', dbody: '', dfoot: '' });

/**
 * The hypervisors, as a page of the board.
 *
 * The constraint that shaped it: what does this do that the Proxmox console at
 * :8006 does not? Not administration — that console is one click away and does
 * it better. What only this can do is show the machines beside the bookmarks
 * they serve, and say that a service stopped answering because the container
 * under it is down.
 *
 * Drawn from the same shell as the Docker page: one bar, the state of it all
 * with its four figures, an inventory and a side panel for whatever is chosen.
 */
class ProxmoxPage extends HTMLElement {
    private hosts: PxHost[] = [];
    /** How many machines the detector could still add, for the badge on its button; 0 until it is known. */
    private pending = 0;
    private loaded = false;
    private error = '';
    private loading = false;
    private timer: ReturnType<typeof setInterval> | null = null;

    private tab: Tab = 'overview';
    private hostFilter = 'all';
    private query = '';
    private status: StatusFilter = 'all';
    private sort: SortKey = isSortKey(readPref(SORT_KEY)) ? readPref(SORT_KEY) as SortKey : 'name';
    private grouped = readPref(GROUP_KEY) === '1';
    private viewMode: 'cards' | 'list' = readPref(VIEW_KEY) === 'list' ? 'list' : 'cards';

    private sel: Sel | null = null;
    private drawerOpen = false;
    /** Open for its side panel alone, over the board: the page itself is not shown and the top bar stays free. */
    private panelOnly = false;
    private drawerTab: DrawerTab = 'summary';
    private busy = new Set<string>();

    /** The node whose system log is read, and the one the tasks are narrowed to: "host/node", or '' for the first and for all. */
    private nodePick = '';
    private taskNode = '';
    private taskFilter: TaskFilter = 'all';

    /** History of the open machine or node, asked when the drawer opens. */
    private detailSeries: PxSeries | null = null;
    private detailSeq = 0;

    private range: Range = '24h';
    private curve: number[] = [];
    private curveMem: number[] = [];
    private curveKey = '';
    private curveAt = 0;
    private curveBusy = false;

    /** The browser's history for this page: Back walks through its tabs and panel before it leaves. */
    private readonly nav = new PageNav('proxmox', history, TABS);
    /** True while the page is being put where the history says, so that does not make a step of its own. */
    private applying = false;
    private readonly stage: ChartStage;
    private last: Written = blank();
    private bodyTab: Tab | '' = '';
    private _listening = false;

    private _unsubscribeI18n: (() => void) | undefined;
    private readonly _keydown: (e: KeyboardEvent) => void;
    private readonly _popstate: (e: PopStateEvent) => void;

    private readonly t: T = (key, params) => i18n.t(key, params);
    private readonly tfmt: TaskFmt = {
        clock: (sec) => i18n.formatDateTime(new Date(sec * 1000), { hour: '2-digit', minute: '2-digit' }),
        day: (sec) => this.dayText(new Date(sec * 1000)),
        time: (sec) => i18n.formatDateTime(new Date(sec * 1000), { dateStyle: 'medium', timeStyle: 'short' }),
        span: (sec) => i18n.formatDuration(sec),
    };

    private readonly fmt: Fmt = {
        num: (n) => i18n.formatNumber(n),
        pct: (n) => i18n.formatNumber(n / 100, { style: 'percent', maximumFractionDigits: 1 }),
        dec: (n) => i18n.formatNumber(n, { maximumFractionDigits: 2 }),
        bytes: (n) => {
            if (!n || n < 0) return '—';
            const { value, unit } = byteUnit(n);
            return i18n.formatNumber(value, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: value < 10 && unit !== 'byte' ? 1 : 0 });
        },
        // An uptime counts in years, months and days, and nothing smaller.
        uptime: (sec) => {
            const p = uptimeParts(sec);
            const lang = i18n.getLocale().code;
            const part = (value: number, unit: string, display: 'long' | 'narrow') =>
                i18n.formatNumber(value, { style: 'unit', unit, unitDisplay: display, maximumFractionDigits: 0 });
            const list = (display: 'long' | 'narrow') => {
                const parts = [
                    p.years ? part(p.years, 'year', display) : '',
                    p.months ? part(p.months, 'month', display) : '',
                    p.days ? part(p.days, 'day', display) : '',
                ].filter(Boolean);
                // Not a whole day yet: said as a limit rather than as hours, which a card has no room to be exact about.
                if (!parts.length) return `< ${part(1, 'day', display)}`;
                return display === 'long'
                    ? new Intl.ListFormat(lang, { style: 'long', type: 'unit' }).format(parts)
                    : parts.join(' ');
            };
            return { long: list('long'), short: list('narrow') };
        },
    };

    /** The tasks of the nodes in view, read once for the overview, for the tab and for its number; and those of what the panel shows. */
    private readonly pageFeed = new TaskFeed(() => this.tasksRead());
    private readonly drawerFeed = new TaskFeed(() => this.paintDrawerTasks());
    private readonly latestTasks = new TaskList(this.pageFeed, { limit: 4, days: false, ownerOf: k => this.taskOwner(k), openOwner: k => this.openOwner(k) }, this.t, this.tfmt);
    private readonly pageTasks = new TaskList(this.pageFeed, {
        limit: 40, days: true, ownerOf: k => this.taskOwner(k), openOwner: k => this.openOwner(k),
        keep: k => (this.taskFilter === 'all' || k.state === this.taskFilter) && (!this.taskNode || `${k.scope.host}/${k.scope.node}` === this.taskNode),
    }, this.t, this.tfmt);
    /** In a machine's own panel nobody needs to be told whose the tasks are; in a node's, they do. */
    private readonly drawerTasks = new TaskList(this.drawerFeed, { limit: 15, days: true, ownerOf: k => (k.scope.vmid ? null : this.taskOwner(k)) }, this.t, this.tfmt);
    private readonly pageJournal = new JournalPanel(this.t);
    private readonly drawerJournal = new JournalPanel(this.t);

    /** The bookmark that backs a machine, if its owner said so: written in the bookmark itself or read off the names. */
    private readonly linkOf: LinkOf = (hostId, g) => {
        const l = linkFor({ ...g, host: hostId });
        return l ? (l.label || l.url || g.name) : '';
    };

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
        this.stage = new ChartStage(this.shadowRoot!, ms => i18n.formatDateTime(new Date(ms),
            this.range === '7d' ? { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' }));

        this._keydown = (e: KeyboardEvent) => {
            if (!this.hasAttribute('open')) return;
            // A window over the page answers its own Escape; closing the page under it would be a second effect of one key.
            if (windowOver()) return;
            if (e.key === 'Escape') {
                if (this.drawerOpen) this.closeDrawer(); else this.close();
                return;
            }
            const typing = isTypingTarget(e.composedPath()[0] as Element | undefined, 'inv-q');
            if (!opensSearch(e, { locked: false, typing })) return;
            e.preventDefault();
            if (this.tab !== 'machines') this.setTab('machines');
            const input = this.$('inv-q') as HTMLInputElement | null;
            input?.focus();
            input?.select();
        };

        // Back and Forward — the browser's buttons, the mouse's, a swipe from the edge of a phone: the page shows
        // what the entry it landed on says; before its first entry, it leaves.
        this._popstate = (e: PopStateEvent) => {
            const effect = this.nav.pop(e.state);
            if (effect.kind === 'ignore') return;
            if (!this.hasAttribute('open')) {
                // Forward onto an entry of this page, which is closed: it comes back at that step. While the board is
                // being edited nothing takes the screen from it, and the entry is let go.
                if (effect.kind !== 'show') return;
                if (dashboardStore.getState().isEditing) { this.nav.forget(); return; }
                void this.open({ tab: effect.state.tab, sel: effect.state.sel ?? undefined });
                return;
            }
            if (effect.kind === 'leave') { this.closeQuietly(); return; }
            this.applyNav(effect.state);
        };
    }

    /** The detector's window added or took back bookmarks: the count is read again. */
    private readonly _detected = () => { void this.countPending(); };

    connectedCallback() {
        if (!this._listening) {
            this._listening = true;
            const root = this.shadowRoot!;
            root.addEventListener('click', this.onClick);
            root.addEventListener('input', this.onInput);
            root.addEventListener('change', this.onChange);
            this.stage.listen();
        }
        this.build();
        window.addEventListener('keydown', this._keydown);
        window.addEventListener('popstate', this._popstate);
        document.addEventListener('services-detected', this._detected);
        this._unsubscribeI18n = i18n.subscribe(() => {
            // Every label is written into the shell, so a language change is one of the two moments it is written again.
            this.build();
            for (const p of [this.latestTasks, this.pageTasks, this.drawerTasks]) p.relabel();
            for (const p of [this.pageJournal, this.drawerJournal]) p.relabel();
            if (this.hasAttribute('open')) this.paintAll(true);
        });
    }

    disconnectedCallback() {
        window.removeEventListener('keydown', this._keydown);
        window.removeEventListener('popstate', this._popstate);
        document.removeEventListener('services-detected', this._detected);
        this.stopTimers();
        this.stopPanels();
        if (this._unsubscribeI18n) this._unsubscribeI18n();
    }

    // ── Opening and closing ──

    /** Opens the page, at a tab and with an item in the panel when the caller says so; `sel` is written as the history writes it. */
    open(target?: PageTarget) {
        this.setAttribute('open', '');
        this.panelOnly = !!target?.panel && !!target.sel;
        this.toggleAttribute('panel-only', this.panelOnly);
        if (!this.panelOnly) eventBus.emit(EVENTS.PROXMOX_PAGE_CHANGED, { open: true });
        this.drawerOpen = false;
        const asked = targetTab(target, TABS);
        if (asked && !this.panelOnly) this.tab = asked;
        // A full-screen page is a place: each step in it is a step of the browser's Back. Once per opening, never stacked.
        this.nav.open(this.navState(), this.panelOnly);
        // What a tile of the board last read is what the page opens on, until its own answer arrives.
        const fromTile = heldReading<PxHost[]>('proxmox');
        if (fromTile) this.hosts = fromTile.value;
        this.loaded = !!fromTile;
        this.curveAt = 0;
        this.paintAll(true);
        void this.load();
        if (this.timer) clearInterval(this.timer);
        this.timer = setInterval(whenRefreshing(() => { void this.load(); }), POLL_MS);
        const parts = target?.sel?.split('|') ?? [];
        if (parts.length >= 3 && (parts[0] === 'guest' || parts[0] === 'node' || parts[0] === 'store')) {
            this.choose({ kind: parts[0], hostId: parts[1], ref: parts.slice(2).join('|') });
        }
    }

    private closeQuietly() {
        this.removeAttribute('open');
        if (!this.panelOnly) eventBus.emit(EVENTS.PROXMOX_PAGE_CHANGED, { open: false });
        this.panelOnly = false;
        this.removeAttribute('panel-only');
        this.stopTimers();
        this.stopPanels();
        this.detailSeq++;
    }

    close(): number {
        // Closing by the X or by Escape takes the page's entries off the history with it; how many is handed back.
        const steps = this.nav.close();
        this.closeQuietly();
        return steps;
    }

    private stopTimers() {
        if (this.timer) { clearInterval(this.timer); this.timer = null; }
    }

    private stopPanels() {
        this.pageFeed.stop();
        this.drawerFeed.stop();
        for (const p of [this.latestTasks, this.pageTasks, this.drawerTasks]) p.reset();
        this.pageJournal.stop();
        this.drawerJournal.stop();
    }

    // ── Small helpers ──

    private $(id: string): HTMLElement | null {
        return this.shadowRoot?.getElementById(id) ?? null;
    }

    private scope(): PxHost[] {
        return this.hostFilter === 'all' ? this.hosts : this.hosts.filter(h => h.id === this.hostFilter);
    }

    private scopeNodes(): TaskScope[] {
        return fleetNodes(this.scope()).map(n => ({ host: n.hostId, node: n.name }));
    }

    /** Whose a task is: a machine by its name and face, or the node for what it did on its own. */
    private taskOwner(k: FeedTask): TaskOwner {
        if (!k.id) return { name: k.scope.node, face: '', node: true, open: true };
        const host = this.hostOf(k.scope.host);
        const g = host && this.guestOf(host.id, Number(k.id));
        return host && g ? { name: g.name || k.id, face: this.faceOf(host, g), node: false, open: true } : { name: k.id, face: '', node: false, open: false };
    }

    private openOwner(k: FeedTask) {
        this.choose(k.id ? { kind: 'guest', hostId: k.scope.host, ref: k.id } : { kind: 'node', hostId: k.scope.host, ref: k.scope.node });
    }

    /** The day of a moment, with today and yesterday in words. */
    private dayText(d: Date): string {
        const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
        const ago = Math.round((midnight(new Date()) - midnight(d)) / 86400e3);
        const text = ago === 0 || ago === 1
            ? new Intl.RelativeTimeFormat(i18n.getLocale().code, { numeric: 'auto' }).format(-ago, 'day')
            : i18n.formatDateTime(d, { weekday: 'long', day: 'numeric', month: 'long' });
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    private hostOf(id: string): PxHost | undefined {
        return this.hosts.find(h => h.id === id);
    }

    private guestOf(hostId: string, vmid: number): PxGuest | undefined {
        return this.hostOf(hostId)?.guests?.find(g => g.vmid === vmid);
    }

    /** The face of a machine: what its owner chose, then what its bookmark wears. */
    private faceOf(h: PxHost, g: PxGuest): string {
        const own = chosenIcon(h, g.node, g.vmid);
        const face = own || linkFor({ ...g, host: h.id })?.icon || '';
        return face ? resolveIconUrl(face) : '';
    }

    private viewOfGuest(h: PxHost, g: PxGuest): GuestView {
        return {
            hostId: h.id, hostName: h.name, showHost: this.hosts.length > 1, guest: g, link: this.linkOf(h.id, g), face: this.faceOf(h, g),
            selected: !!this.sel && this.sel.kind === 'guest' && this.sel.hostId === h.id && this.sel.ref === String(g.vmid),
        };
    }

    private mayPower(h: PxHost): boolean {
        return h.caps?.power === true && accessAllows(userStore.getUser(), 'proxmox_control');
    }

    /** The system log needs Sys.Syslog on the host; without it the tab is not offered rather than offered to explain itself. */
    private mayJournal(h: PxHost): boolean { return h.caps?.syslog === true; }

    private hasJournal(): boolean { return this.scope().some(h => this.mayJournal(h)); }

    /** A System log asked for (an address, a filter that left it without a host) where none can be read lands on the overview. */
    private settleTab() {
        if (this.tab === 'syslog' && this.ready() && !this.hasJournal()) { this.tab = 'overview'; this.navReplace(); }
    }

    /** What the drawer is showing, resolved against the latest reading, or null when it is gone. */
    private current(): Current | null {
        const s = this.sel;
        if (!s) return null;
        const host = this.hostOf(s.hostId);
        if (!host || host.error) return null;
        if (s.kind === 'guest') {
            const guest = this.guestOf(s.hostId, Number(s.ref));
            return guest ? { kind: 'guest', host, guest } : null;
        }
        if (s.kind === 'node') {
            const node = fleetNodes([host]).find(n => n.name === s.ref);
            return node ? { kind: 'node', host, node } : null;
        }
        const store = fleetStores([host]).find(x => x.name === s.ref);
        return store ? { kind: 'store', host, store } : null;
    }

    // ── Shell ──

    private build() {
        const t = this.t;
        this.shadowRoot!.innerHTML = `
            <style>${infraCss}${BRAND_CSS}${css}</style>
            ${shellHtml({ icon: 'server', name: t('widget.proxmox.name'), details: t('proxmoxpage.details') })}`;
        // The regions are new and empty: nothing written before is still there.
        this.last = blank();
        this.bodyTab = '';
        this.stage.clear();
    }

    // ── Events ──

    private readonly onInput = (e: Event) => {
        const el = e.target as HTMLElement;
        if (el.id !== 'inv-q') return;
        this.query = (el as HTMLInputElement).value;
        this.paintInventory();
    };

    private readonly onChange = (e: Event) => {
        const el = e.target as HTMLElement & { value: string };
        const value = el.value;
        // The select closes itself right after it says it changed; painting waits for that.
        queueMicrotask(() => {
            if (el.id === 'hp-host') { this.setHost(value); }
            else if (el.id === 'inv-sort') {
                if (isSortKey(value)) { this.sort = value; writePref(SORT_KEY, value); this.paintInventory(); }
            } else if (el.id === 'node-pick') {
                if (this.tab === 'tasks') this.taskNode = value === 'all' ? '' : value; else this.nodePick = value;
                this.paintBody();
            }
        });
    };

    /** A select that is open closes on any scroll, and a repaint scrolls: the refresh waits for the person to choose. */
    private selectOpen(): boolean {
        return !!this.shadowRoot?.querySelector('app-select[open]');
    }

    private readonly onClick = (e: Event) => {
        const el = e.target as HTMLElement;
        if (el.closest('#hp-close')) { this.close(); return; }
        if (el.closest('#hp-refresh')) { void this.load(); return; }
        if (el.closest('[data-open-settings]')) { this.dispatchEvent(new CustomEvent('open-settings', { bubbles: true, composed: true, detail: 'proxmox' })); return; }
        if (el.closest('#hp-detect')) {
            // The window belongs to the app, not to this page: it is asked for with an event.
            this.dispatchEvent(new CustomEvent('detect-services', {
                bubbles: true, composed: true,
                detail: { source: 'proxmox', hostId: this.hostFilter !== 'all' ? this.hostFilter : undefined },
            }));
            return;
        }
        if (el.closest('#dr-close') || el.closest('#scrim')) { this.closeDrawer(); return; }

        const totab = el.closest<HTMLElement>('[data-totab]');
        if (totab) { if (this.drawerOpen) this.hideDrawer(); this.setTab(totab.dataset.totab as Tab); return; }
        const tab = el.closest<HTMLElement>('#tabs [data-tab]');
        // Going to another page puts the side panel away: it belongs to what was in front of it.
        if (tab) { if (this.drawerOpen) this.hideDrawer(); this.setTab(tab.dataset.tab as Tab); return; }
        const dtab = el.closest<HTMLElement>('#dr-tabs [data-tab]');
        if (dtab) { this.setDrawerTab(dtab.dataset.tab as DrawerTab); return; }

        const range = el.closest<HTMLElement>('[data-range]');
        if (range) { this.setRange(range.dataset.range as Range); return; }

        const hostf = el.closest<HTMLElement>('[data-hostf]');
        if (hostf) { this.setHost(hostf.dataset.hostf || 'all'); return; }

        const filter = el.closest<HTMLElement>('[data-filter]');
        if (filter && isStatusFilter(filter.dataset.filter)) { this.status = filter.dataset.filter; this.paintTools(); this.paintInventory(); return; }
        const tfilter = el.closest<HTMLElement>('[data-tfilter]')?.dataset.tfilter;
        if (isTaskFilter(tfilter)) { this.taskFilter = tfilter; this.paintBody(); return; }
        if (el.closest('#inv-group')) {
            this.grouped = !this.grouped;
            writePref(GROUP_KEY, this.grouped ? '1' : '0');
            this.paintTools();
            this.paintInventory();
            return;
        }
        const view = el.closest<HTMLElement>('[data-view]');
        if (view) {
            this.viewMode = view.dataset.view === 'list' ? 'list' : 'cards';
            writePref(VIEW_KEY, this.viewMode);
            this.paintTools();
            this.paintInventory();
            return;
        }

        // Something the attention list, a node or a store points at.
        const go = el.closest<HTMLElement>('[data-go]');
        if (go) { this.go(go.dataset.go || '', go.dataset.host || '', go.dataset.ref || ''); return; }

        // Outside the panel, on bare page: it closes, as it does on a narrow window by its scrim.
        if (this.drawerOpen && el.closest('#body') && !el.closest('button, input, select, app-select, a, label, .unit, .tr, .tlog')) { this.closeDrawer(); return; }

        // A machine: a card or a row.
        const unit = el.closest<HTMLElement>('.unit, .tr:not(.tr--h)');
        if (unit?.dataset.vmid) { this.choose({ kind: 'guest', hostId: unit.dataset.host || '', ref: unit.dataset.vmid }); return; }

        if (el.closest('[data-power]')) { void this.power(); return; }
        const open = el.closest<HTMLElement>('[data-open]');
        if (open?.dataset.open) { window.open(open.dataset.open, '_blank', 'noopener'); return; }
        if (el.closest('[data-icon-clear]')) { void this.setIcon(''); return; }
        if (el.closest('[data-icon]')) { void this.chooseIcon(); return; }
    };

    private go(kind: string, hostId: string, ref: string) {
        if (kind === 'host') { this.setHost(hostId); return; }
        if (kind === 'guest' || kind === 'node' || kind === 'store') this.choose({ kind, hostId, ref });
    }

    // ── The charts ──

    private rangeSec(): number {
        return RANGES.find(r => r.id === this.range)!.sec;
    }

    /** The points of a series as the moments they were taken: the last is now, each step back is one bucket. */
    private timesOf(n: number): number[] {
        const step = n > 1 ? (this.rangeSec() * 1000) / (n - 1) : 0;
        const now = Date.now();
        return Array.from({ length: n }, (_, i) => now - (n - 1 - i) * step);
    }

    private rangeLabel(sec = this.rangeSec()): string {
        return i18n.formatDuration(sec, 1);
    }

    /** Processor and memory, the two lines every history of the page draws. */
    private historySpec(cpu: number[], mem: number[], count: number): ChartSpec {
        const series: ChartSpec['series'] = [{ name: this.t('widget.telemetry.cpu'), color: LINE_1, data: cpu }];
        if (mem.length >= 2) series.push({ name: this.t('widget.telemetry.ram'), color: LINE_2, data: mem });
        return { series, max: 100, x: axisTimes(this.rangeSec(), this.t('proxmox.now'), (d, o) => i18n.formatDateTime(d, o), count), fmt: v => this.fmt.pct(v) };
    }

    /** The history of what the panel shows, in its box, with its legend and the range chooser. */
    private historyBox(): string {
        const s = this.detailSeries;
        this.stage.delete('detail');
        if (!s || s.cpu.length < 2) return '';
        const c = this.current();
        const spec = this.historySpec(s.cpu, c?.kind === 'guest' && !c.guest.running ? [] : s.mem, 3);
        this.stage.set('detail', spec, this.timesOf(s.cpu.length));
        return boxHtml(this.t('infra.usage'), chartHtml('detail', spec.series, this.rangeChooser(), true, '', true));
    }

    private rangeChooser(): string {
        return segHtml('range', RANGES.map(r => ({ id: r.id, label: this.rangeLabel(r.sec) })), this.range, this.t('proxmoxpage.history'));
    }

    // ── Selection ──

    private choose(sel: Sel) {
        const same = !!this.sel && this.sel.kind === sel.kind && this.sel.hostId === sel.hostId && this.sel.ref === sel.ref;
        if (!same) {
            this.sel = sel;
            this.detailSeries = null;
            this.detailSeq++;
            this.drawerTab = 'summary';
            this.last.dbody = this.last.dhead = this.last.dfoot = this.last.dtabs = '';
            this.drawerFeed.stop();
            this.drawerTasks.reset();
            this.drawerJournal.stop();
        }
        // Opening an item is a step; choosing another while one is open is not.
        const wasOpen = this.drawerOpen;
        this.showDrawer();
        if (wasOpen) this.navReplace(); else this.navPush();
        this.paintAll();
        if (!same) void this.loadDetail();
    }

    private showDrawer() {
        if (this.drawerOpen) return;
        this.drawerOpen = true;
    }

    /** Closes the drawer by the X, the scrim or Escape: it takes back the step that opened it, when there was one. */
    private closeDrawer() {
        if (!this.drawerOpen) return;
        if (this.nav.closePanel()) return;
        this.hideDrawer();
    }

    // ── The browser's history ──

    /** What is on screen, as the history remembers it. */
    private navState(): NavState {
        const s = this.drawerOpen ? this.sel : null;
        return { tab: this.tab, sel: s ? `${s.kind}|${s.hostId}|${s.ref}` : null };
    }

    // Over the board there is one entry, the panel's: choosing replaces it instead of adding a step.
    private navPush() { if (this.applying) return; if (this.panelOnly) this.nav.replace(this.navState()); else this.nav.push(this.navState()); }

    private navReplace() { if (!this.applying) this.nav.replace(this.navState()); }

    /** Puts the page where an entry of the history says: its tab, and the machine, node or store open in the panel. */
    private applyNav(s: NavState) {
        this.applying = true;
        try {
            if (s.tab !== this.tab) this.setTab(s.tab as Tab);
            const parts = s.sel?.split('|') ?? [];
            if (parts.length >= 3 && (parts[0] === 'guest' || parts[0] === 'node' || parts[0] === 'store')) {
                this.choose({ kind: parts[0], hostId: parts[1], ref: parts.slice(2).join('|') });
            } else if (this.drawerOpen) {
                this.hideDrawer();
            }
        } finally {
            this.applying = false;
        }
    }

    private hideDrawer() {
        // The panel was all there was: closing it closes what it was opened over.
        if (this.panelOnly) { this.close(); return; }
        this.drawerOpen = false;
        this.drawerFeed.stop();
        this.drawerTasks.reset();
        this.drawerJournal.stop();
        this.paintAll();
    }

    /** Another host, or all of them: its curve is asked for now, not when the page next reads. */
    private setHost(id: string) {
        this.hostFilter = id;
        this.paintAll();
        void this.loadCurve();
    }

    /** A different range: what was drawn over the old one is asked again over the new. */
    private setRange(range: Range) {
        if (range === this.range || !RANGES.some(r => r.id === range)) return;
        this.range = range;
        this.curve = []; this.curveMem = []; this.curveKey = '';
        this.detailSeries = null;
        this.last.list = ''; this.last.dbody = '';
        this.paintAll();
        void this.loadCurve();
        void this.loadDetail();
    }

    private setTab(tab: Tab) {
        if (tab === this.tab) return;
        this.tab = tab;
        this.navPush();
        this.paintAll();
    }

    private setDrawerTab(tab: DrawerTab) {
        if (tab === this.drawerTab) return;
        this.drawerTab = tab;
        this.paintDrawer();
    }

    // ── Data ──

    /** The key a failed request is explained with. */
    private static errorKey(e: unknown): string {
        const key = typeof (e as { message?: unknown })?.message === 'string' ? (e as { message: string }).message.trim() : '';
        return /^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(key) ? key : 'proxmox.connection_error';
    }

    /**
     * Each hypervisor is asked for on its own and all of them together, and drawn as it
     * answers: one that is slow, or down, shows as not answering when its time is up and
     * does not keep the others from showing. What a host said last round stays on screen
     * until it says something new.
     */
    private async load() {
        if (this.loading) return;
        this.loading = true;
        this.paintHead();
        // The links come from every board, not the one behind this page, so a machine is flagged the same wherever the visitor was.
        loadProxmoxLinks().then(() => { if (this.hasAttribute('open')) this.paintAll(); }).catch(() => { });
        let refs: PxHostRef[] = [];
        try {
            refs = await loadProxmoxHostList();
            this.error = refs.length ? '' : 'proxmox.not_configured';
        } catch (e: unknown) {
            this.error = ProxmoxPage.errorKey(e);
        }
        if (this.error) {
            if (this.error === 'proxmox.not_configured') this.hosts = [];
        } else {
            const held = this.hosts;
            const fresh = new Map<string, PxHost>();
            await Promise.all(refs.map(async ref => {
                let host: PxHost;
                try {
                    host = (await loadProxmox(ref.id))[0] ?? hostError(ref, 'proxmox.connection_error');
                } catch (e: unknown) {
                    host = hostError(ref, ProxmoxPage.errorKey(e));
                }
                fresh.set(ref.id, host);
                this.hosts = mergeHosts(refs, held, fresh);
                this.loaded = true;
                if (this.hasAttribute('open')) { this.paintAll(); void this.loadCurve(); }
            }));
            this.hosts = mergeHosts(refs, [], fresh);
            holdReading('proxmox', this.hosts);
            if (this.hostFilter !== 'all' && !this.hosts.some(h => h.id === this.hostFilter)) this.hostFilter = 'all';
        }
        this.loading = false;
        this.loaded = true;
        if (!this.hasAttribute('open')) return;

        // A machine that is gone is gone; one whose hypervisor did not answer is only out of sight.
        if (this.sel && !this.current()) {
            const h = this.hostOf(this.sel.hostId);
            if (!h || !h.error) { this.sel = null; this.hideDrawer(); this.navReplace(); }
        }
        this.paintAll();
        void this.countPending();
        void this.loadCurve();
    }

    /**
     * How many running machines no bookmark serves and nobody left out, from what this page
     * already has. A machine that is off is not counted: the window offers it, but never ticked.
     */
    private async countPending(): Promise<void> {
        if (!accessAllows(userStore.getUser(), 'board_edit')) return;
        const [dismissed] = await Promise.all([fetchDismissed(), loadProxmoxLinks().catch(() => null)]);
        const machines = this.hosts.filter(h => !h.error).flatMap(h => h.guests.filter(g => g.running).map(g => ({
            link: { proxmox: { host: h.id, node: g.node, kind: g.kind, vmid: g.vmid } },
            linkedTo: linkFor({ vmid: g.vmid, node: g.node, name: g.name, host: h.id })?.label ?? '',
        })));
        const n = countPending(machines, dismissed);
        if (n !== this.pending) {
            this.pending = n;
            if (this.hasAttribute('open')) this.paintHead();
        }
    }

    /**
     * The fleet's CPU over the last day, in one request that names every node: the server
     * reads them together and leaves out the ones that do not answer.
     * Kept for a few minutes: the curve is a day long and does not move in fifteen seconds.
     */
    private async loadCurve(): Promise<void> {
        const scopeKey = `${this.hostFilter}|${this.range}`;
        const nodes = fleetNodes(this.scope());
        if (!nodes.length) return;
        // The nodes are part of the key: a host that answers late adds its own, and the curve is read again to include them.
        const key = `${scopeKey}|${nodes.map(n => `${n.hostId}/${n.name}`).join(',')}`;
        if (this.curveBusy || (this.curveKey === key && Date.now() - this.curveAt < CURVE_TTL_MS)) return;
        this.curveBusy = true;
        const cpu: { weight: number; values: number[] }[] = [];
        const mem: { weight: number; values: number[] }[] = [];
        try {
            const out = await apiService.get<{ nodes?: { host: string; node: string; cpu: number[]; mem: number[] }[] }>(`/api/proxmox/curve?${curveQuery(this.range, nodes)}`);
            for (const o of out?.nodes ?? []) {
                const n = nodes.find(x => x.hostId === o.host && x.name === o.node);
                if (!n) continue;
                if (o.cpu?.length) cpu.push({ weight: n.cores, values: o.cpu });
                if (o.mem?.length) mem.push({ weight: n.mem_total, values: o.mem });
            }
        } catch { /* a curve that will not come leaves the rest of the page alone */ }
        this.curveBusy = false;
        if (!this.hasAttribute('open')) return;
        // Another host or range was chosen meanwhile, and was turned away because this one was still out.
        if (`${this.hostFilter}|${this.range}` !== scopeKey) return this.loadCurve();
        this.curve = weightedSeries(cpu);
        this.curveMem = weightedSeries(mem);
        this.curveKey = key;
        this.curveAt = Date.now();
        if (this.tab === 'overview') this.paintBody();
    }

    /** The tasks of the nodes in view: often while they are the page, now and then for the overview and the number on the tab. */
    private syncTasks() {
        if (this.panelOnly || !this.ready()) { this.pageFeed.stop(); return; }
        this.pageFeed.show(this.scopeNodes(), this.tab === 'tasks' ? TASKS_MS : TASKS_GLANCE_MS);
    }

    /** A node said what it has been doing. */
    private tasksRead() {
        if (!this.hasAttribute('open') || this.panelOnly) return;
        this.paintTabs();
        if (this.tab === 'overview' || this.tab === 'tasks') this.paintBody();
    }

    /** Tasks are optional: a token without the privilege has neither the box nor the number. */
    private tasksOffered(): boolean {
        const nodes = this.scopeNodes().length;
        return nodes > 0 && !(this.pageFeed.errors.length === nodes && this.pageFeed.errors.every(x => x.key === FORBIDDEN_KEY));
    }

    /** The history of the open machine or node, for the drawer's charts. */
    private async loadDetail() {
        const c = this.current();
        if (!c || c.kind === 'store') return;
        const seq = ++this.detailSeq;
        const base = `/api/proxmox/series?host=${encodeURIComponent(c.host.id)}&range=${this.range}`;
        const url = c.kind === 'guest'
            ? `${base}&node=${encodeURIComponent(c.guest.node)}&kind=${c.guest.kind}&vmid=${c.guest.vmid}`
            : `${base}&node=${encodeURIComponent(c.node.name)}`;
        try {
            const s = await apiService.get<PxSeries>(url);
            if (seq !== this.detailSeq) return;
            this.detailSeries = s;
        } catch {
            if (seq !== this.detailSeq) return;
            this.detailSeries = null;
        }
        this.last.dbody = '';
        this.paintDrawer();
    }

    // ── Actions ──

    private async power() {
        const c = this.current();
        if (!c || c.kind !== 'guest' || !this.mayPower(c.host)) return;
        const { host, guest: g } = c;
        const key = unitId(host.id, g.vmid);
        if (this.busy.has(key)) return;
        const starting = !g.running;
        const link = this.linkOf(host.id, g);

        const modal = document.querySelector('confirmation-modal') as { confirm?: (t: string, m: string) => Promise<boolean> } | null;
        if (modal?.confirm) {
            // The consequence, not just the question. A button label cannot say "and your photo library goes with it"; this can.
            const message = starting
                ? this.t('widget.proxmox.confirm_start')
                : (link ? `${this.t('proxmox.stopped_breaks')} ${link}` : this.t('widget.proxmox.confirm_stop'));
            const ok = await modal.confirm(`${this.t(starting ? 'docker.action_start' : 'docker.action_stop')} ${g.name}`, message);
            if (!ok) return;
        }

        this.busy.add(key);
        this.paintDrawer();
        try {
            await apiService.post('/api/proxmox/power', { host: host.id, node: g.node, kind: g.kind, vmid: g.vmid, action: starting ? 'start' : 'shutdown' });
        } catch (err) {
            // The next reading only shows that nothing happened, not why. The reason is given when it has words here.
            const reason = (err as Error).message;
            window.notifier?.show(this.t(this.t(reason) !== reason ? reason : 'docker.action_error'), 'error');
        }
        this.busy.delete(key);
        await this.load();
        this.paintDrawer();
    }

    /**
     * Picks an icon for the open machine and stores it on this instance.
     *
     * The icon is downloaded once, here, exactly as a bookmark's is: the board
     * never asks a CDN what it is drawing, and this must not become the one
     * place that does.
     */
    private async chooseIcon() {
        // Whose icon it is, before anything is waited for: another card may be open by the time it is downloaded.
        const cur = this.current();
        if (cur?.kind !== 'guest') return;
        let modal = document.querySelector('icon-selection-modal') as (HTMLElement & { open: () => Promise<string | null> }) | null;
        if (!modal) {
            modal = document.createElement('icon-selection-modal') as HTMLElement & { open: () => Promise<string | null> };
            document.body.appendChild(modal);
        }
        const picked = await modal.open();
        if (picked === null) return;
        await this.setIcon(picked ? await materializeIcon(resolveIconUrl(picked)) : '', cur);
    }

    /** Writes the choice, or clears it, and redraws what shows it. */
    private async setIcon(iconName: string, c = this.current()) {
        if (!c || c.kind !== 'guest') return;
        try {
            await apiService.post('/api/proxmox/icon', { host: c.host.id, node: c.guest.node, vmid: c.guest.vmid, icon: iconName });
        } catch {
            if (window.notifier) window.notifier.show(i18n.t('settings.save_error'), 'error');
            return;
        }
        c.host.icons = withIcon(c.host.icons, c.host.id, c.guest.node, c.guest.vmid, iconName);
        this.last.dhead = this.last.dfoot = this.last.dbody = '';
        this.last.list = '';
        this.paintAll();
    }

    // ── Painting ──

    private paintAll(force = false) {
        if (force) { this.last = blank(); this.bodyTab = ''; }
        // Opened for its panel alone, the page behind it is not shown: it is not drawn, which also keeps its repaints from
        // undoing what the panel registered (the cursor of its chart).
        if (!this.panelOnly) {
            this.syncTasks();
            this.paintHead();
            this.paintTabs();
            this.paintBody();
        }
        this.paintDrawer();
        this.stage.draw();
        this.$('pg')?.classList.toggle('has-drawer', this.drawerOpen);
        this.$('scrim')?.classList.toggle('on', this.drawerOpen);
        this.$('drawer')?.classList.toggle('on', this.drawerOpen);
    }

    private ready(): boolean {
        return this.loaded && !this.error;
    }

    /** Gives the product's select its options and its value. It keeps its own state while open, so only a change is written. */
    private setSelect(el: SelectEl, options: { value: string; label: string }[], value: string, label: string) {
        const key = JSON.stringify([options, value]);
        if (el.dataset.key === key) return;
        el.dataset.key = key;
        el.options = options;
        el.value = value;
        el.setAttribute('aria-label', label);
    }

    private paintHead() {
        const head = this.$('phead');
        if (!head) return;
        const t = this.t;
        const html = actionsHtml({
            hosts: { list: this.hosts, chosen: this.hostFilter, label: t('proxmox.hypervisors') },
            pending: accessAllows(userStore.getUser(), 'board_edit') ? this.pending : undefined,
            refresh: t('infra.refresh'),
        }, t);
        if (html !== this.last.head) {
            this.last.head = html;
            head.innerHTML = html;
        }
        // The spinner is a class, not markup: rewriting the header every refresh would close an open selector.
        head.querySelector('#hp-refresh svg')?.classList.toggle('spin', this.loading);
        const host = head.querySelector<SelectEl>('#hp-host');
        if (host) {
            this.setSelect(host, [
                { value: 'all', label: t('infra.filter_all') },
                ...this.hosts.map(h => ({ value: h.id, label: h.name })),
            ], this.hostFilter, t('proxmox.hypervisors'));
        }
    }

    private paintTabs() {
        const el = this.$('tabs');
        if (!el) return;
        this.settleTab();
        const t = this.t;
        const tt = this.ready() ? fleetTotals(this.scope(), this.linkOf) : null;
        const failed = countTasks(this.pageFeed.tasks).error;
        const html = tabsHtml([
            { id: 'overview', label: t('infra.tab_overview') },
            { id: 'machines', label: t('proxmox.machines'), count: tt?.guests },
            { id: 'storage', label: t('proxmox.storage'), count: tt?.storeCount },
            { id: 'tasks', label: t('proxmox.tasks'), count: failed || undefined, bad: true },
            ...(this.ready() && this.hasJournal() ? [{ id: 'syslog', label: t('proxmox.syslog') }] : []),
        ], this.tab, n => this.fmt.num(n));
        if (html === this.last.tabs) return;
        this.last.tabs = html;
        el.innerHTML = html;
    }

    /** Takes the panels out of whatever is about to be rewritten; they are put back where they belong. */
    private detachPanels() {
        for (const p of [this.latestTasks, this.pageTasks, this.pageJournal]) p.el.remove();
    }

    private setBody(body: HTMLElement, tab: Tab, html: string) {
        if (this.bodyTab === tab && this.last.body === html) return;
        this.detachPanels();
        body.innerHTML = html;
        this.bodyTab = tab;
        this.last.body = html;
        this.last.list = '';
    }

    /** The body: what the chosen tab shows. */
    private paintBody() {
        if (this.panelOnly) return;
        const body = this.$('body');
        if (!body || this.selectOpen()) return;
        const t = this.t;

        if (!this.loaded) { this.setBody(body, 'overview', bareHtml(calmHtml(t('general.loading')))); return; }
        if (this.error) {
            this.setBody(body, 'overview', `<div class="empty">${hostErrorOrSetup(this.error, t)}</div>`);
            return;
        }

        this.settleTab();
        // Nothing is asked for a tab nobody is looking at.
        if (this.tab !== 'syslog') this.pageJournal.stop();

        if (this.tab === 'overview') {
            this.setBody(body, 'overview', '<div id="ov"></div>');
            this.paintOverview();
        } else if (this.tab === 'machines') {
            if (this.bodyTab !== 'machines') {
                this.detachPanels();
                body.innerHTML = '<div id="inv-tools"></div><div id="inv-errors"></div><div id="inv-list"></div>';
                this.bodyTab = 'machines';
                this.last.tools = this.last.list = this.last.body = '';
            }
            this.paintTools();
            this.paintInventory();
        } else if (this.tab === 'storage') {
            this.setBody(body, 'storage', storageTabHtml(fleetStores(this.scope()), t, this.fmt));
        } else {
            const kind = this.tab;
            if (this.bodyTab !== kind) {
                this.detachPanels();
                body.innerHTML = `<div id="np-wrap"></div><div id="np-errs" class="task-errs"></div><${kind === 'tasks' ? 'section class="box box--bare"' : 'div'} id="np-slot"></${kind === 'tasks' ? 'section' : 'div'}>`;
                this.bodyTab = kind;
                this.last.pick = this.last.body = this.last.errs = '';
            }
            if (kind === 'tasks') this.paintTasks(); else this.paintJournal();
        }
    }

    private paintOverview() {
        const ov = this.$('ov');
        if (!ov) return;
        const scope = this.scope();
        const haveCurve = this.curve.length >= 2 && this.curveKey.startsWith(`${this.hostFilter}|${this.range}|`);
        if (haveCurve) this.stage.set('fleet', this.historySpec(this.curve, this.curveMem, 5), this.timesOf(this.curve.length));
        else this.stage.delete('fleet');
        const html = overviewHtml({
            totals: fleetTotals(scope, this.linkOf),
            attention: attentionList(scope, this.linkOf),
            nodes: fleetNodes(scope),
            stores: fleetStores(scope),
            hosts: scope,
            cpuSpark: haveCurve ? this.curve : [],
            memSpark: haveCurve ? this.curveMem : [],
            chart: haveCurve,
            ranges: this.rangeChooser(),
            tasks: this.tasksOffered(),
            faceOf: (hostId, vmid) => { const h = this.hostOf(hostId), g = this.guestOf(hostId, vmid); return h && g ? this.faceOf(h, g) : ''; },
        }, this.t, this.fmt);
        if (html !== this.last.list) {
            this.last.list = html;
            const body = this.$('body');
            const top = body?.scrollTop ?? 0;
            ov.innerHTML = html;
            if (body) body.scrollTop = top;
        }
        const slot = this.$('ov-tasks');
        if (slot) { this.latestTasks.moveTo(slot); this.latestTasks.paint(); }
        // The curve may have moved on without a word of the page changing.
        this.stage.draw();
    }

    private paintTools() {
        const el = this.$('inv-tools');
        if (!el) return;
        const counts = countUnits(guestUnits(this.scope(), this.linkOf));
        const html = toolbarHtml({
            query: this.query, status: this.status, counts: { all: 0, up: 0, off: 0, warn: 0 }, sort: this.sort,
            grouped: this.grouped, view: this.viewMode, searchLabel: this.t('proxmox.search'), groupLabel: this.t('proxmoxpage.group_node'), groupShort: this.t('widget.api.extra_node'),
            shortcut: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K',
        }, this.t, n => this.fmt.num(n));
        // The counts are written in place, so that a refresh neither costs the search its caret nor closes the sort selector.
        if (html !== this.last.tools && !(this.shadowRoot?.activeElement?.id === 'inv-q' && el.firstChild)) {
            this.last.tools = html;
            el.innerHTML = html;
        }
        el.querySelectorAll<HTMLElement>('[data-filter] .n').forEach(n => {
            const text = this.fmt.num(counts[(n.parentElement as HTMLElement).dataset.filter as StatusFilter]);
            if (n.textContent !== text) n.textContent = text;
        });
        const sort = el.querySelector<SelectEl>('#inv-sort');
        if (sort) this.setSelect(sort, sortOptions(this.t), this.sort, this.t('infra.sort'));
    }

    private paintInventory() {
        const el = this.$('inv-list');
        const errs = this.$('inv-errors');
        if (!el || !errs) return;
        const t = this.t;
        const scope = this.scope();

        errs.innerHTML = scope.filter(h => h.error).map(h => hostErrorHtml(h.error!, h.name, t)).join('');

        const all = guestUnits(scope, this.linkOf);
        const views = new Map<string, GuestView>();
        for (const h of liveHosts(scope)) {
            for (const g of h.guests || []) views.set(unitId(h.id, g.vmid), this.viewOfGuest(h, g));
        }
        const shown = sortUnits(all.filter(u => passes(u, this.query, this.status)), this.sort);
        const html = shown.length
            ? inventoryHtml(groupUnits(shown, this.grouped), this.viewMode, id => views.get(id), t, this.fmt, this.grouped)
            : noMatchHtml(t, all.length > 0);
        if (html === this.last.list) return;
        this.last.list = html;
        // The card the keyboard is on must still be on it after the list is written again.
        const active = this.shadowRoot?.activeElement as HTMLElement | null;
        const focus = active && el.contains(active) ? { host: active.dataset.host, vmid: active.dataset.vmid } : null;
        const body = this.$('body');
        const top = body?.scrollTop ?? 0;
        el.innerHTML = html;
        if (body) body.scrollTop = top;
        if (focus?.host) {
            for (const n of el.querySelectorAll<HTMLElement>('[data-host]')) {
                if (n.dataset.host === focus.host && n.dataset.vmid === focus.vmid) { n.focus({ preventScroll: true }); break; }
            }
        }
    }

    /** Which nodes a tab can read: for the system log, those of hosts whose token may. */
    private nodeOptions(kind: 'tasks' | 'syslog'): { value: string; label: string }[] {
        const several = this.hosts.length > 1;
        return fleetNodes(kind === 'syslog' ? this.scope().filter(h => this.mayJournal(h)) : this.scope())
            .map(n => ({ value: `${n.hostId}/${n.name}`, label: several ? `${n.hostName} · ${n.name}` : n.name }));
    }

    private paintTasks() {
        const wrap = this.$('np-wrap'), slot = this.$('np-slot'), errs = this.$('np-errs');
        if (!wrap || !slot || !errs) return;
        const t = this.t;
        const nodes = this.nodeOptions('tasks');
        if (this.taskNode && !nodes.some(n => n.value === this.taskNode)) this.taskNode = '';
        const counts = countTasks(this.pageFeed.tasks.filter(k => !this.taskNode || `${k.scope.host}/${k.scope.node}` === this.taskNode));
        const label = { all: t('proxmoxpage.all_tasks'), running: t('proxmox.task_state_running'), error: t('proxmoxpage.tasks_failed') };
        const html = `<div class="tools">${segHtml('tfilter', (['all', 'running', 'error'] as const).map(id => ({ id, label: label[id], count: this.fmt.num(counts[id]) })), this.taskFilter)}${nodes.length > 1 ? '<span class="pspacer"></span><app-select id="node-pick"></app-select>' : ''}</div>`;
        if (html !== this.last.pick) { this.last.pick = html; wrap.innerHTML = html; }
        const sel = wrap.querySelector<SelectEl>('#node-pick');
        if (sel) this.setSelect(sel, [{ value: 'all', label: t('proxmoxpage.all_nodes') }, ...nodes], this.taskNode || 'all', t('widget.api.extra_node'));

        const errHtml = feedErrorsHtml(this.pageFeed, nodes.length, t);
        if (errHtml !== this.last.errs) { this.last.errs = errHtml; errs.innerHTML = errHtml; }
        this.pageTasks.moveTo(slot);
        this.pageTasks.paint();
        slot.hidden = !this.pageTasks.el.firstChild;
    }

    private paintJournal() {
        const wrap = this.$('np-wrap'), slot = this.$('np-slot');
        if (!wrap || !slot) return;
        const nodes = this.nodeOptions('syslog');
        const picked = nodes.find(n => n.value === this.nodePick) ?? nodes[0];
        const html = nodes.length > 1 ? '<div class="tools"><app-select id="node-pick"></app-select></div>' : '';
        if (html !== this.last.pick) { this.last.pick = html; wrap.innerHTML = html; }
        const sel = wrap.querySelector<SelectEl>('#node-pick');
        if (sel) this.setSelect(sel, nodes, picked.value, this.t('widget.api.extra_node'));
        if (!picked) { this.pageJournal.stop(); return; }
        // Another node was picked: show() sees a different one and asks for it.
        const cut = picked.value.indexOf('/');
        this.pageJournal.show({ host: picked.value.slice(0, cut), node: picked.value.slice(cut + 1) });
        if (this.pageJournal.el.parentElement !== slot) slot.appendChild(this.pageJournal.el);
    }

    // ── The drawer ──

    private drawerTabs(kind: Current['kind'], host: PxHost): { id: DrawerTab; label: string }[] {
        const t = this.t;
        const summary = { id: 'summary' as const, label: t('infra.tab_summary') };
        if (kind === 'guest') return [summary, { id: 'tasks', label: t('proxmox.tasks') }];
        if (kind === 'node') return [summary, { id: 'tasks', label: t('proxmox.tasks') }, ...(this.mayJournal(host) ? [{ id: 'syslog' as const, label: t('proxmox.syslog') }] : [])];
        return [summary];
    }

    private paintDrawer() {
        const head = this.$('dr-head');
        const tabs = this.$('dr-tabs');
        const body = this.$('dr-body');
        const foot = this.$('dr-foot');
        if (!head || !tabs || !body || !foot) return;
        const c = this.current();
        if (!this.drawerOpen || !c) return;
        const t = this.t;
        const showHost = this.hosts.length > 1;

        let hHtml = '';
        let bHtml = '';
        let fHtml = '';
        const tabList = this.drawerTabs(c.kind, c.host);
        if (!tabList.some(x => x.id === this.drawerTab)) this.drawerTab = 'summary';
        const slot = `<div class="panel-slot" id="dr-slot">${this.drawerTab === 'tasks' ? '<div class="task-errs"></div><section class="box box--bare"></section>' : ''}</div>`;

        if (c.kind === 'guest') {
            const d = this.guestDrawer(c.host, c.guest);
            hHtml = guestHeadHtml(d, t);
            fHtml = guestFooterHtml(d, t);
            bHtml = this.drawerTab === 'summary' ? guestSummaryHtml(d, t, this.fmt) : slot;
        } else if (c.kind === 'node') {
            hHtml = nodeHeadHtml(c.node, showHost, t);
            const raw = c.node.loadavg && c.node.loadavg.length ? Number(c.node.loadavg[0]) : NaN;
            const load = Number.isFinite(raw) ? i18n.formatNumber(raw, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
            bHtml = this.drawerTab === 'summary'
                ? nodeSummaryHtml({ node: c.node, chart: this.historyBox(), uptime: c.node.uptime, load, host: `${c.host.name} · ${t(c.host.cluster ? 'proxmox.cluster' : 'proxmox.single_node')}` }, t, this.fmt)
                : slot;
        } else {
            hHtml = storeHeadHtml(c.store, showHost, t);
            bHtml = storeSummaryHtml(c.store, t, this.fmt);
        }

        if (hHtml !== this.last.dhead) { this.last.dhead = hHtml; head.innerHTML = hHtml; }
        const tHtml = tabList.length > 1 ? tabsHtml(tabList, this.drawerTab, n => this.fmt.num(n)) : '';
        if (tHtml !== this.last.dtabs) { this.last.dtabs = tHtml; tabs.innerHTML = tHtml; }
        tabs.hidden = !tHtml;
        if (fHtml !== this.last.dfoot) { this.last.dfoot = fHtml; foot.innerHTML = fHtml; }
        foot.hidden = !fHtml;

        if (bHtml !== this.last.dbody) {
            const top = body.scrollTop;
            this.drawerTasks.el.remove();
            this.drawerJournal.el.remove();
            this.last.dbody = bHtml;
            body.innerHTML = bHtml;
            body.scrollTop = top;
        }
        this.placeDrawerPanels(c);
        this.stage.draw();
    }

    /** The panel of the drawer's tab goes into its slot, asking for what this machine or node is. */
    private placeDrawerPanels(c: Current) {
        const slot = this.$('dr-slot');
        const wantTasks = this.drawerTab === 'tasks' && c.kind !== 'store';
        const wantJournal = this.drawerTab === 'syslog' && c.kind === 'node';
        if (!wantTasks) { this.drawerFeed.stop(); this.drawerTasks.reset(); }
        if (!wantJournal) this.drawerJournal.stop();
        if (!slot) return;
        if (wantTasks) {
            const scope = c.kind === 'guest'
                ? { host: c.host.id, node: c.guest.node, vmid: c.guest.vmid }
                : { host: c.host.id, node: c.node.name };
            this.drawerFeed.show([scope], TASKS_MS);
            this.paintDrawerTasks();
        }
        if (wantJournal) {
            this.drawerJournal.show({ host: c.host.id, node: c.node.name });
            if (this.drawerJournal.el.parentElement !== slot) slot.appendChild(this.drawerJournal.el);
        }
    }

    private paintDrawerTasks() {
        const slot = this.$('dr-slot');
        if (!slot || this.drawerTab !== 'tasks' || !this.drawerOpen) return;
        const errs = slot.querySelector('.task-errs'), box = slot.querySelector<HTMLElement>('.box');
        if (!errs || !box) return;
        const html = feedErrorsHtml(this.drawerFeed, 1, this.t);
        if (errs.innerHTML !== html) errs.innerHTML = html;
        this.drawerTasks.moveTo(box);
        this.drawerTasks.paint();
        box.hidden = !this.drawerTasks.el.firstChild;
    }

    private guestDrawer(host: PxHost, g: PxGuest): GuestDrawer {
        const view = this.viewOfGuest(host, g);
        const link = linkFor({ ...g, host: host.id });
        return {
            view, hostName: host.name,
            chart: this.historyBox(),
            canPower: this.mayPower(host), busy: this.busy.has(unitId(host.id, g.vmid)),
            bookmarkUrl: link?.url ?? '', hasChosenIcon: !!chosenIcon(host, g.node, g.vmid),
            uptime: g.uptime,
        };
    }
}

if (!customElements.get('proxmox-page')) {
    customElements.define('proxmox-page', ProxmoxPage);
}

export { ProxmoxPage };
