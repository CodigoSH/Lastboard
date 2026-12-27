import { windowOver } from '../../../services/windowOver';
import { adoptSharedStyles } from '../../../services/sharedStyles';
import { apiService } from '../../../services/apiService';
import { i18n } from '../../../services/i18n';
import { eventBus, EVENTS } from '../../../services/EventBus';
import { escapeHtml } from '../../../services/escape';
import { isTypingTarget, opensSearch } from '../../../services/searchShortcut';
import { isEnter } from '../../../services/imeKeys';
import { savingData, whenRefreshing } from '../../../services/refreshClock';
import { targetTab, type PageTarget } from '../../../services/pageTarget';
import { heldReading } from '../../../services/infraReadings';
import { fetchMonitorOverview } from '../../../services/monitorOverview';
import { PageNav, type NavState } from '../../../services/pageNav';
import { dashboardStore } from '../../../store/dashboardStore';
import { axisTimes, ChartStage } from '../infra/chartStage';
import { BRAND_CSS } from '../brand/brandMark';
import { resolveIconUrl } from '../../../services/iconUrl';
import {
    attentionCount, attentionList, bucketLatency, countByFilter, filterOutages, fleetTotals, gridSlots, groupRows, isOutageFilter, isRange, isSortKey, isStateFilter,
    HELD_MS, historyDue, latencySeries, lowestAvailability, outageIn, outagesDue, passes, rangeMs, rangeParam, RANGES, readRow, sortOutages, sortRows, statusSignature, trendSeries,
    type Check, type LatencyPoint, type Outage, type OutageFilter, type RangeLabel, type ServiceRow, type SortKey, type StateFilter, type TrendPoint,
} from '../../../services/monitorPage';
import {
    actionsHtml, bareHtml, calmHtml, errorHtml, icon, LINE_1, LINE_2, shellHtml, tabsHtml, toolbarHtml,
} from '../infra/infra.template';
import '../Select/Select';
import {
    checksTabHtml, drawerFooterHtml, drawerHeadHtml, inventoryHtml, MUTE_MAX_MINUTES, noMatchHtml, outagesPanelHtml, outagesTabHtml, overviewHtml, stateChips, summaryTabHtml,
    type Fmt, type GridPick, type MonitoringSetup, type MuteMenu, type ServiceView, type T,
} from './MonitorPage.template';
import infraCss from '../infra/infra.css' with { type: 'text' };
import css from './MonitorPage.css' with { type: 'text' };

const REFRESH_MS = 30000;
const VIEW_KEY = 'monitor.view';
const SORT_KEY = 'monitor.sort';
const GROUP_KEY = 'monitor.group';

function readPref(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
}
function writePref(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* a private window: it holds for this visit */ }
}

type SelectEl = HTMLElement & { options: { value: string; label: string }[]; value: string };
type Tab = 'overview' | 'services' | 'outages';
const TABS: readonly Tab[] = ['overview', 'services', 'outages'];
type DrawerTab = 'summary' | 'outages' | 'checks';

/** What one service's history answers, as far as the panel reads it. */
interface History {
    /** Every check of the range, or the newest few when the server folded the rest (`lite`). */
    checks: Check[];
    incidents: Outage[];
    /** Only from a server that folds the chart: its sixty points, and how many checks the range has. */
    latency?: LatencyPoint[];
    total?: number;
    lite?: boolean;
}

/** `stale` is empty while the page is up to date, so not knowing what is on screen is its own value: null. */
interface Written { head: string; tabs: string; body: string; list: string; tools: string; dhead: string; dtabs: string; dbody: string; dfoot: string; mdl: string; stale: string | null }
const blank = (): Written => ({ head: '', tabs: '', body: '', list: '', tools: '', dhead: '', dtabs: '', dbody: '', dfoot: '', mdl: '', stale: null });

const AT: Record<Exclude<Parameters<Fmt['at']>[1], 'num'>, Intl.DateTimeFormatOptions> = {
    long: { weekday: 'long', day: 'numeric', month: 'long' }, short: { weekday: 'short', day: 'numeric', month: 'short' },
    week: { weekday: 'short', day: 'numeric' }, hour: { hour: 'numeric' }, time: { hour: '2-digit', minute: '2-digit' },
};

/** The top of a response chart's axis: a round figure above the readings with some room, never below 100 ms. */
export function niceTop(highest: number): number {
    const target = Math.max(100, (Number.isFinite(highest) ? highest : 0) * 1.2);
    const pow = Math.pow(10, Math.floor(Math.log10(target)));
    for (const step of [1, 2, 5, 10]) if (step * pow >= target) return step * pow;
    return 10 * pow;
}

/**
 * The status page of the services you monitor, drawn from the same shell as the
 * Docker and Proxmox pages: one bar, the state of it all with its four figures,
 * an inventory with its search, filters and two views, and a side panel for the service chosen.
 *
 * It reads the same answers the status widget and the history drawer read — one
 * service's history, the overview — plus the fleet's trend and the outages of
 * every service, so the three can never disagree about whether a service is up.
 */
class MonitorPage extends HTMLElement {
    private rows: ServiceRow[] = [];
    private setup: MonitoringSetup | null = null;
    private outages: Outage[] = [];
    /** Whether the outages, and the day's trend, have arrived: they come behind the services, so a box waiting for them says so. */
    private outagesLoaded = false;
    /** Whether they could not be read, with none held from before: not knowing is not having none. */
    private outagesFailed = false;
    private trendLoaded = false;
    /** What the services said when the outages were last read, and when: the outages are asked for again when it changes. */
    private outagesSig: string | null = null;
    private outagesAt = 0;
    /** When the services were last read: what the page holds is shown at once on opening again while it is read anew. */
    private rowsAt = 0;
    private trends = new Map<RangeLabel, TrendPoint[]>();
    private histories = new Map<string, History>();
    /** When each history was read, to ask again only when the range changes fast enough to need it. */
    private historyAt = new Map<string, number>();
    /**
     * A service's outages over all that is kept, which the panel lists whatever range its chart is on; apart from
     * the histories, so that a late answer cannot take the place of one. `sig` is what the service said when asked.
     */
    private panelOutages = new Map<number, { list: Outage[]; sig: string; at: number }>();
    private panelOutagesAsked = new Set<number>();
    private loaded = false;
    private failed = false;
    /** Whether the latest reading of the services failed: what the page holds is then an earlier one. */
    private behind = false;

    private tab: Tab = 'overview';
    private board = 'all';
    private query = '';
    private filter: StateFilter = 'all';
    private sort: SortKey = isSortKey(readPref(SORT_KEY)) ? readPref(SORT_KEY) as SortKey : 'state';
    private grouped = readPref(GROUP_KEY) !== '0';
    private viewMode: 'cards' | 'list' = readPref(VIEW_KEY) === 'list' ? 'list' : 'cards';
    private fleetRange: RangeLabel = '24 h';
    private outRange: RangeLabel = '30 d';
    private outFilter: OutageFilter = 'all';
    /** What is chosen in the outages grid. */
    private pick: GridPick = { id: null, at: null };

    private sel: number | null = null;
    private drawerOpen = false;
    /** Open for its side panel alone, over the board: the page itself is not shown and the top bar stays free. */
    private panelOnly = false;
    private drawerTab: DrawerTab = 'summary';
    private histRange: RangeLabel = '24 h';
    private histSeq = 0;

    /** History entries this page has put on the stack: the page, and a service on a phone. */
    /** The browser's history for this page: Back walks through its tabs and panel before it leaves. */
    private readonly nav = new PageNav('monitor', history, TABS);
    /** True while the page is being put where the history says, so that does not make a step of its own. */
    private applying = false;
    private loading = false;
    private timer: ReturnType<typeof setInterval> | null = null;
    private readonly stage: ChartStage;
    private last: Written = blank();
    private bodyTab: Tab | '' = '';
    /** The menu of lengths a mute is offered for, over the footer's button. */
    private muteMenu: MuteMenu = 'closed';

    private _unsubscribeI18n: (() => void) | undefined;
    private _listening = false;
    private readonly _keydown: (e: KeyboardEvent) => void;
    private readonly _popstate: (e: PopStateEvent) => void;
    private readonly _visibility: () => void;

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
        this.stage = new ChartStage(this.shadowRoot!, ms => i18n.formatDateTime(new Date(ms), { dateStyle: 'short', timeStyle: 'short' }));

        this._keydown = (e: KeyboardEvent) => {
            if (!this.hasAttribute('open')) return;
            // A window over the page answers its own Escape; closing the page under it would be a second effect of one key.
            if (windowOver()) return;
            // The list window answers its own Escape.
            if (this.modalKind) return;
            if (e.key === 'Escape') {
                if (this.muteMenu !== 'closed') { this.setMuteMenu('closed'); return; }
                if (this.drawerOpen) this.closeDrawer(); else this.close();
                return;
            }
            const typing = isTypingTarget(e.composedPath()[0] as Element | undefined, 'inv-q');
            if (!opensSearch(e, { locked: false, typing })) return;
            e.preventDefault();
            if (this.tab !== 'services') this.setTab('services');
            const input = this.$('inv-q') as HTMLInputElement | null;
            input?.focus();
            input?.select();
        };

        // Back and Forward: the page shows what the entry it landed on says; before its first entry, it leaves.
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

        // A tab that was hidden asks again as soon as it is shown, instead of waiting out the timer.
        this._visibility = () => {
            if (document.visibilityState === 'visible' && this.hasAttribute('open') && !savingData()) void this.load();
        };
    }

    connectedCallback() {
        if (!this._listening) {
            this._listening = true;
            const root = this.shadowRoot!;
            root.addEventListener('click', this.onClick);
            root.addEventListener('input', this.onInput);
            root.addEventListener('keydown', this.onKey as EventListener);
            root.addEventListener('change', this.onChange);
            this.stage.listen();
        }
        this.build();
        window.addEventListener('keydown', this._keydown);
        window.addEventListener('popstate', this._popstate);
        document.addEventListener('visibilitychange', this._visibility);
        this._unsubscribeI18n = i18n.subscribe(() => {
            this.build();
            if (this.hasAttribute('open')) this.paintAll(true);
        });
    }

    disconnectedCallback() {
        window.removeEventListener('keydown', this._keydown);
        window.removeEventListener('popstate', this._popstate);
        document.removeEventListener('visibilitychange', this._visibility);
        this.stopTimer();
        if (this._unsubscribeI18n) this._unsubscribeI18n();
    }

    // ── Opening and closing ──

    /** Opens the page, at a tab and with a service in the panel when the caller says so; `sel` is the service's id. */
    async open(target?: PageTarget) {
        this.setAttribute('open', '');
        this.panelOnly = !!target?.panel && !!target.sel;
        this.toggleAttribute('panel-only', this.panelOnly);
        const asked = targetTab(target, TABS);
        if (asked && !this.panelOnly) this.tab = asked;
        // A full-screen page is a place: each step in it is a step of the browser's Back.
        this.nav.open(this.navState(), this.panelOnly);
        // The top bar locks its other actions while the status page is up, the same way it does in edit mode.
        if (!this.panelOnly) {
            document.body.style.overflow = 'hidden';
            eventBus.emit(EVENTS.MONITOR_OVERVIEW_CHANGED, { open: true });
        }
        this.drawerOpen = false;
        // What the page held when it was last open is shown at once, if it is recent, while the new reading is on its way.
        // What the page held when it was last open, or what a tile on the board last read, whichever is newer.
        const fromTile = heldReading<(Partial<ServiceRow> & { item_id: number })[]>('monitor', HELD_MS);
        if (fromTile && fromTile.at > this.rowsAt) {
            this.rows = fromTile.value.map(readRow);
            this.rowsAt = fromTile.at;
        }
        this.loaded = this.rows.length > 0 && Date.now() - this.rowsAt < HELD_MS;
        this.paintAll(true);
        void this.load(false, true);
        this.stopTimer();
        this.timer = setInterval(whenRefreshing(() => this.load()), REFRESH_MS);
        if (target?.sel && Number.isFinite(Number(target.sel))) this.choose(Number(target.sel));
    }

    private closeQuietly() {
        this.removeAttribute('open');
        if (!this.panelOnly) {
            document.body.style.overflow = '';
            eventBus.emit(EVENTS.MONITOR_OVERVIEW_CHANGED, { open: false });
        }
        this.panelOnly = false;
        this.removeAttribute('panel-only');
        this.stopTimer();
        // Nothing the page asked for is still wanted: a late answer must not paint a closed page.
        this.histSeq++;
    }

    close(): number {
        // Closing by the X or by Escape takes the page's entries off the history with it; how many is handed back.
        const steps = this.nav.close();
        this.closeQuietly();
        return steps;
    }

    private stopTimer() {
        if (this.timer) { clearInterval(this.timer); this.timer = null; }
    }

    // ── Small helpers ──

    private $(id: string): HTMLElement | null {
        return this.shadowRoot?.getElementById(id) ?? null;
    }

    private readonly t: T = (key, params) => i18n.t(key, params);
    private readonly fmt: Fmt = {
        num: (n) => i18n.formatNumber(n),
        avail: (pct, digits = 1) => {
            if (pct < 0) return '—';
            // 99.996 is not "100": a service that failed once should not read as perfect, but 99.999 is not worth four decimals.
            const shown = pct >= 100 ? 100 : pct >= 99.995 ? 99.99 : pct;
            return i18n.formatNumber(shown / 100, { style: 'percent', maximumFractionDigits: shown === 100 ? 0 : digits });
        },
        ms: (n) => {
            if (n === null || !Number.isFinite(n)) return '—';
            if (n >= 1000) return i18n.formatNumber(n / 1000, { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 1 });
            return i18n.formatNumber(Math.round(n), { style: 'unit', unit: 'millisecond', unitDisplay: 'short', maximumFractionDigits: 0 });
        },
        span: (sec) => i18n.formatDuration(sec),
        one: (sec) => i18n.formatDuration(sec, 1),
        ago: (iso) => {
            const at = Date.parse(iso);
            return Number.isFinite(at) ? i18n.formatSpan(at) ?? '' : '';
        },
        date: (iso) => {
            const at = Date.parse(iso);
            return Number.isFinite(at) ? i18n.formatDateTime(new Date(at), { dateStyle: 'medium', timeStyle: 'medium' }) : '—';
        },
        minute: (iso) => {
            const at = Date.parse(iso);
            return Number.isFinite(at) ? i18n.formatDateTime(new Date(at), { dateStyle: 'medium', timeStyle: 'short' }) : '—';
        },
        clock: (iso) => {
            const at = Date.parse(iso);
            return Number.isFinite(at) ? i18n.formatDateTime(new Date(at), { timeStyle: 'medium' }) : '—';
        },
        short: (sec) => {
            const unit = (n: number, u: 'day' | 'hour' | 'minute') => i18n.formatNumber(n, { style: 'unit', unit: u, unitDisplay: 'short', maximumFractionDigits: 0 });
            const min = Math.floor(sec / 60);
            if (min < 1) return `< ${unit(1, 'minute')}`;
            const parts = [[Math.floor(min / 1440), 'day'], [Math.floor(min / 60) % 24, 'hour'], [min % 60, 'minute']] as const;
            const first = parts.findIndex(([n]) => n > 0);
            return parts.slice(first, first + 2).filter(([n]) => n > 0).map(([n, u]) => unit(n, u)).join(' ');
        },
        // A day's number alone: some languages would write "23日", and thirty of those do not fit.
        at: (ms, kind) => (!Number.isFinite(ms) ? '—' : kind === 'num' ? i18n.formatNumber(new Date(ms).getDate()) : i18n.formatDateTime(new Date(ms), AT[kind])),
    };

    private byId(): Map<number, ServiceRow> {
        return new Map(this.rows.map(r => [r.item_id, r]));
    }

    private current(): ServiceRow | undefined {
        return this.sel === null ? undefined : this.rows.find(r => r.item_id === this.sel);
    }

    /** The services the page is looking at: all of them, or the ones on the board chosen in the header. */
    private scope(): ServiceRow[] {
        return this.board === 'all' ? this.rows : this.rows.filter(r => r.board === this.board);
    }

    private boards(): string[] {
        return [...new Set(this.rows.map(r => r.board).filter(b => b !== ''))];
    }

    private faceOf(r: ServiceRow): string {
        return r.icon ? resolveIconUrl(r.icon) : '';
    }

    /** The icon of a service by its id, for the lists that name services without holding their rows. */
    private faceOfId = (id: number | undefined): string => {
        const r = id === undefined ? undefined : this.byId().get(id);
        return r ? this.faceOf(r) : '';
    };

    private viewOf = (r: ServiceRow): ServiceView => ({
        row: r, face: this.faceOf(r), selected: this.sel === r.item_id, showBoard: !this.grouped,
    });

    // ── Shell ──

    private build() {
        const t = this.t;
        this.shadowRoot!.innerHTML = `
            <style>${infraCss}${BRAND_CSS}${css}</style>
            ${shellHtml({ icon: 'activity', name: t('widget.monitor.name'), details: t('monitorpage.details'), notices: true })}
            <dialog class="mdl" id="mdl" aria-labelledby="mdl-t">
                <div class="mdl__h"><h3 id="mdl-t"></h3><button type="button" class="ibtn" id="mdl-close" aria-label="${escapeHtml(t('general.close'))}" title="${escapeHtml(t('general.close'))}">${icon('x', 16)}</button></div>
                <div class="mdl__b" id="mdl-body"></div>
            </dialog>`;
        this.$('mdl')?.addEventListener('close', () => { this.modalKind = ''; this.last.mdl = ''; });
        this.last = blank();
        this.modalKind = '';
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
            if (el.id === 'hp-host') {
                this.board = value;
                this.paintAll();
            } else if (el.id === 'inv-sort') {
                if (isSortKey(value)) { this.sort = value; writePref(SORT_KEY, value); this.paintInventory(); }
            }
        });
    };

    /** A select that is open closes on any scroll, and a repaint scrolls: the refresh waits for the person to choose. */
    private selectOpen(): boolean {
        return !!this.shadowRoot?.querySelector('app-select[open]');
    }

    /** Enter in the box for a number of minutes mutes, as its button does. */
    private readonly onKey = (e: KeyboardEvent) => {
        const el = e.target as HTMLElement;
        if (isEnter(e) && el.id === 'mute-min') { e.preventDefault(); void this.muteCustom(); return; }
        if (el.matches('.og__grid [data-ocell]')) this.moveInGrid(e, el);
    };

    /** The arrows go from cell to cell of the outages grid, which is one stop of the Tab key. Time runs left to right in every language. */
    private moveInGrid(e: KeyboardEvent, from: HTMLElement) {
        const rows = [...this.shadowRoot!.querySelectorAll<HTMLElement>('.og__grid .og__cells')].map(r => [...r.children] as HTMLElement[]);
        const y = rows.findIndex(r => r.includes(from)), x = rows[y]?.indexOf(from) ?? -1;
        const to = { ArrowLeft: [y, x - 1], ArrowRight: [y, x + 1], ArrowUp: [y - 1, x], ArrowDown: [y + 1, x], Home: [y, 0], End: [y, (rows[y]?.length ?? 1) - 1] }[e.key];
        if (!to) return;
        e.preventDefault();
        const next = rows[to[0]!]?.[to[1]!];
        if (!next) return;
        from.tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
    }

    /** A cell, a day or a service of the outages grid: chosen, or let go when it already was. */
    private choosePick(el: HTMLElement) {
        const [id = '', at = ''] = el.dataset.ocell !== undefined ? el.dataset.ocell.split('|') : [el.dataset.osvc ?? ''];
        const next: GridPick = { id: id ? Number(id) : null, at: at ? Number(at) : null };
        const inSide = !!el.closest('.og__side');
        const same = next.id === this.pick.id && next.at === this.pick.at;
        this.pick = same ? { id: null, at: null } : next;
        this.last.body = '';
        this.paintBody();
        const side = this.shadowRoot!.querySelector<HTMLElement>('.og__side');
        if (!side) return;
        const list = side.querySelector('.og__list');
        if (list) list.scrollTop = 0;
        // What was pressed beside the grid is gone with what it was in: the keyboard goes on from there.
        if (inSide) side.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
        // On a narrow page the answer is under the grid, out of sight of whoever asked.
        const body = this.$('body');
        if (body && side.getBoundingClientRect().top > body.getBoundingClientRect().bottom - 120) {
            side.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
    }

    private readonly onClick = (e: Event) => {
        const el = e.target as HTMLElement;
        // Anywhere but the menu and the button that opens it, a click puts the menu away and goes on to what it was for.
        if (this.muteMenu !== 'closed' && !el.closest('.mmenu, [data-act="mute-menu"]')) this.setMuteMenu('closed');
        const lengthOf = el.closest<HTMLElement>('[data-mute]')?.dataset.mute;
        if (lengthOf !== undefined) {
            if (lengthOf === 'custom') this.setMuteMenu('custom');
            else void this.mute(Number(lengthOf));
            return;
        }
        if (el.closest('#hp-close')) { this.close(); return; }
        if (el.closest('#hp-refresh')) { void this.load(true); return; }
        if (el.closest('#mdl-close') || el.id === 'mdl') { this.closeModal(); return; }
        if (el.closest('#dr-close') || el.closest('#scrim')) { this.closeDrawer(); return; }

        const tab = el.closest<HTMLElement>('#tabs [data-tab]');
        // Going to another page puts the side panel away: it belongs to what was in front of it.
        if (tab) { if (this.drawerOpen) this.hideDrawer(); this.setTab(tab.dataset.tab as Tab); return; }
        const dtab = el.closest<HTMLElement>('#dr-tabs [data-tab]');
        if (dtab) { this.setDrawerTab(dtab.dataset.tab as DrawerTab); return; }

        const totab = el.closest<HTMLElement>('[data-totab]');
        if (totab) { if (this.drawerOpen) this.hideDrawer(); this.setTab(totab.dataset.totab as Tab); return; }

        const boardBtn = el.closest<HTMLElement>('[data-hostf]');
        if (boardBtn) { this.board = boardBtn.dataset.hostf || 'all'; this.paintAll(); return; }

        const filter = el.closest<HTMLElement>('[data-filter]');
        if (filter && isStateFilter(filter.dataset.filter)) { this.filter = filter.dataset.filter; this.paintTools(); this.paintInventory(); return; }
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

        const fleet = el.closest<HTMLElement>('[data-fleet]');
        if (fleet && isRange(fleet.dataset.fleet)) { this.fleetRange = fleet.dataset.fleet; this.last.body = ''; void this.loadTrend(this.fleetRange); this.paintBody(); return; }
        const orange = el.closest<HTMLElement>('[data-orange]');
        if (orange && isRange(orange.dataset.orange)) { this.outRange = orange.dataset.orange; this.pick = { ...this.pick, at: null }; this.last.body = ''; this.paintBody(); return; }
        const ofilter = el.closest<HTMLElement>('[data-ofilter]');
        if (ofilter && isOutageFilter(ofilter.dataset.ofilter)) { this.outFilter = ofilter.dataset.ofilter; this.last.body = ''; this.paintBody(); return; }
        const cell = el.closest<HTMLElement>('[data-ocell], [data-osvc], [data-oclear]');
        if (cell) { this.choosePick(cell); return; }
        const range = el.closest<HTMLElement>('[data-range]');
        if (range && isRange(range.dataset.range)) { this.histRange = range.dataset.range; this.last.dbody = ''; void this.loadHistory(); this.paintDrawer(); return; }

        const act = el.closest<HTMLElement>('[data-act]')?.dataset.act;
        if (act === 'settings') { this.openSettings(); return; }
        if (act === 'visit') { const r = this.current(); if (r?.url) window.open(r.url, '_blank', 'noopener'); return; }
        if (act === 'clear') { this.confirmClear(); return; }
        if (act === 'mute-menu') { this.setMuteMenu(this.muteMenu === 'closed' ? 'open' : 'closed'); return; }
        if (act === 'mute-go') { void this.muteCustom(); return; }
        if (act === 'unmute') { void this.unmute(); return; }
        if (act === 'all-panel-outages' || act === 'all-checks') { this.openModal(act); return; }
        if (act === 'more-checks') { void this.loadChecksPage(false); return; }

        // Outside the panel, on bare page: it closes, as it does on a narrow window by its scrim.
        if (this.drawerOpen && el.closest('#body') && !el.closest('button, input, select, app-select, a, label, .unit, .tr')) { this.closeDrawer(); return; }

        // A service: a card, a row, a line of attention or of outages.
        const unit = el.closest<HTMLElement>('[data-id]');
        if (unit?.dataset.id) {
            this.closeModal();
            this.choose(Number(unit.dataset.id));
            // A service's card in the outages tab opens its panel on the outages, not on the summary.
            if (unit.dataset.openTab === 'outages') this.setDrawerTab('outages');
        }
    };

    // ── Navigation ──

    private setTab(tab: Tab) {
        if (tab === this.tab) return;
        this.tab = tab;
        this.navPush();
        this.paintAll();
    }

    private choose(id: number) {
        const same = this.sel === id;
        this.sel = id;
        this.muteMenu = 'closed';
        if (!same) this.histRange = '24 h';
        // Opening a service is a step; choosing another while one is open is not.
        const wasOpen = this.drawerOpen;
        this.showDrawer();
        if (wasOpen) this.navReplace(); else this.navPush();
        this.paintAll();
        void this.loadHistory();
    }

    private showDrawer() {
        if (this.drawerOpen) return;
        this.drawerOpen = true;
        this.drawerTab = 'summary';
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
        return { tab: this.tab, sel: this.drawerOpen && this.sel !== null ? String(this.sel) : null };
    }

    // Over the board there is one entry, the panel's: choosing replaces it instead of adding a step.
    private navPush() { if (this.applying) return; if (this.panelOnly) this.nav.replace(this.navState()); else this.nav.push(this.navState()); }

    private navReplace() { if (!this.applying) this.nav.replace(this.navState()); }

    /** Puts the page where an entry of the history says: its tab, and the service open in the panel, if any. */
    private applyNav(s: NavState) {
        this.applying = true;
        try {
            this.closeModal();
            if (s.tab !== this.tab) this.setTab(s.tab as Tab);
            if (s.sel !== null && Number.isFinite(Number(s.sel))) this.choose(Number(s.sel));
            else if (this.drawerOpen) this.hideDrawer();
        } finally {
            this.applying = false;
        }
    }

    private hideDrawer() {
        // The panel was all there was: closing it closes what it was opened over.
        if (this.panelOnly) { this.close(); return; }
        this.drawerOpen = false;
        this.muteMenu = 'closed';
        this.paintAll();
    }

    private setDrawerTab(tab: DrawerTab) {
        this.drawerTab = tab;
        this.last.dbody = '';
        this.paintDrawer();
    }

    /** Settings are in the drawer of the board: the page gets out of the way and the section opens. */
    private openSettings() {
        this.close();
        window.setTimeout(() => {
            const drawer = document.getElementById('right-drawer') as (HTMLElement & { open: () => void; selectSection: (s: string) => void }) | null;
            if (!drawer) return;
            drawer.open();
            drawer.selectSection('monitoring');
        }, 60);
    }

    private setMuteMenu(menu: MuteMenu) {
        this.muteMenu = menu;
        this.last.dfoot = '';
        this.paintDrawer();
        if (menu === 'custom') this.$('dr-foot')?.querySelector<HTMLInputElement>('#mute-min')?.focus();
    }

    /** Holds back the alerts of the service in the panel for so many minutes; 0 is until they are turned back on. */
    private async mute(minutes: number) {
        const r = this.current();
        if (!r || !Number.isInteger(minutes) || minutes < 0 || minutes > MUTE_MAX_MINUTES) return;
        this.muteMenu = 'closed';
        try {
            const res = await apiService.post<{ muted_until: string | null }>('/api/monitor/mute', { item_id: r.item_id, minutes });
            r.muted = true;
            r.muted_until = res?.muted_until ?? null;
        } catch {
            eventBus.emit(EVENTS.NOTIFY, { message: this.t('settings.save_error'), type: 'error' });
        }
        this.paintAll(true);
    }

    private async muteCustom() {
        const box = this.$('dr-foot')?.querySelector<HTMLInputElement>('#mute-min');
        const minutes = Math.floor(Number(box?.value));
        if (!box || !(minutes >= 1 && minutes <= MUTE_MAX_MINUTES)) { box?.focus(); return; }
        await this.mute(minutes);
    }

    private async unmute() {
        const r = this.current();
        if (!r) return;
        try {
            await apiService.delete(`/api/monitor/mute?item_id=${r.item_id}`);
            r.muted = false;
            r.muted_until = null;
        } catch {
            eventBus.emit(EVENTS.NOTIFY, { message: this.t('settings.save_error'), type: 'error' });
        }
        this.paintAll(true);
    }

    private confirmClear() {
        const r = this.current();
        if (!r) return;
        eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
            title: this.t('monitor.clear_data'),
            message: this.t('monitor.clear_data_confirm'),
            confirmLabel: this.t('monitor.clear_data'),
            destructive: true,
            onConfirm: async () => {
                try {
                    await apiService.delete(`/api/monitor/history?item_id=${r.item_id}`);
                    eventBus.emit(EVENTS.NOTIFY, { message: this.t('monitor.data_cleared'), type: 'success' });
                } catch {
                    eventBus.emit(EVENTS.NOTIFY, { message: this.t('settings.save_error'), type: 'error' });
                }
                this.forgetHistories();
                await this.load(true);
            },
        });
    }

    // ── Loading ──

    private forgetHistories() {
        this.histories.clear();
        this.historyAt.clear();
        this.panelOutages.clear();
    }

    /**
     * The services come first and the page is drawn from them; the outages and the
     * day's trend, which are the heavy ones, arrive behind and fill their boxes.
     * `fresh` asks for everything again; `opening` also reads the settings.
     */
    private async load(fresh = false, opening = false) {
        if (this.loading) return;
        this.loading = true;
        this.paintHead();
        try {
            const [rows, setup] = await Promise.all([
                fetchMonitorOverview<Partial<ServiceRow> & { item_id: number }>(),
                opening || fresh || !this.setup ? apiService.get<MonitoringSetup>('/api/monitor/settings').catch(() => null) : Promise.resolve(null),
            ]);
            this.rows = (Array.isArray(rows) ? rows : []).map(readRow);
            this.rowsAt = Date.now();
            if (setup) this.setup = { ...setup, retention_days: setup.retention_days || 30 };
            this.failed = false;
            this.behind = false;
            if (this.board !== 'all' && !this.boards().includes(this.board)) this.board = 'all';
            if (fresh) this.forgetHistories();
        } catch {
            this.failed = this.rows.length === 0;
            this.behind = true;
        }
        this.loading = false;
        this.loaded = true;
        if (!this.hasAttribute('open')) return;
        // A service that is gone is gone, and with it a page opened for its panel alone.
        if (this.sel !== null && !this.current() && this.panelOnly) { this.close(); return; }
        if (this.sel !== null && !this.current()) { this.sel = null; this.drawerOpen = false; }
        this.paintAll();
        if (!this.failed) {
            void this.loadDayTrend();
            const sig = statusSignature(this.rows);
            if (fresh || outagesDue({ held: this.outagesSig, now: sig, ageMs: Date.now() - this.outagesAt, anyDown: this.rows.some(r => r.status === 'down') })) void this.loadOutages(sig);
        }
        if (this.fleetRange !== '24 h' && !this.trends.has(this.fleetRange)) void this.loadTrend(this.fleetRange);
        if (this.drawerOpen) void this.loadHistory(fresh);
    }

    /** What is already on its way is not asked again by the refresh that comes round before it has arrived. */
    private trendBusy = false;
    private outagesBusy = false;
    private historyBusy = false;

    private async loadDayTrend() {
        if (this.trendBusy) return;
        this.trendBusy = true;
        try {
            const trend = await apiService.get<{ points: TrendPoint[] }>('/api/monitor/trend?range=24h');
            if (trend?.points) this.trends.set('24 h', trend.points);
        } catch { /* the chart says there is nothing to draw */ }
        this.trendBusy = false;
        this.trendLoaded = true;
        if (this.hasAttribute('open') && this.tab === 'overview') { this.last.body = ''; this.paintBody(); }
    }

    private async loadOutages(sig: string) {
        if (this.outagesBusy) return;
        this.outagesBusy = true;
        try {
            const out = await apiService.get<{ incidents: Outage[] }>('/api/monitor/incidents?range=30d');
            this.outages = Array.isArray(out?.incidents) ? sortOutages(out.incidents) : [];
            this.outagesSig = sig;
            this.outagesAt = Date.now();
            this.outagesFailed = false;
        } catch {
            // What the page held stays; with nothing held, the boxes say it could not be read.
            this.outagesFailed = this.outagesAt === 0;
        }
        this.outagesBusy = false;
        this.outagesLoaded = true;
        if (!this.hasAttribute('open')) return;
        this.last.body = '';
        this.paintTabs();
        if (this.tab !== 'services') this.paintBody();
        this.paintModal();
    }

    private async loadTrend(range: RangeLabel) {
        try {
            const out = await apiService.get<{ points: TrendPoint[] }>(`/api/monitor/trend?range=${rangeParam(range)}`);
            if (out?.points) this.trends.set(range, out.points);
        } catch { /* the chart says there is nothing to draw */ }
        if (this.hasAttribute('open') && this.tab === 'overview') { this.last.body = ''; this.paintBody(); }
    }

    /** `force`: a person asked (a service, a range, the button); otherwise it is the refresh, which only reads what has aged. */
    private async loadHistory(force = true) {
        const r = this.current();
        if (!r) return;
        const key = `${r.item_id}:${this.histRange}`;
        if (!force && (this.historyBusy || (this.histories.has(key) && !historyDue(this.histRange, Date.now() - (this.historyAt.get(key) ?? 0))))) return;
        this.historyBusy = true;
        const seq = ++this.histSeq;
        const range = this.histRange;
        const sig = statusSignature([r]);
        try {
            const out = await apiService.get<{ checks: Check[]; incidents: Outage[]; latency?: LatencyPoint[]; total?: number; lite?: boolean }>(
                `/api/monitor/history?item_id=${r.item_id}&range=${rangeParam(this.histRange)}&lite=1`);
            this.histories.set(key, {
                checks: Array.isArray(out?.checks) ? out.checks : [],
                incidents: Array.isArray(out?.incidents) ? out.incidents : [],
                latency: out?.lite && Array.isArray(out.latency) ? out.latency : undefined,
                total: out?.lite && typeof out.total === 'number' ? out.total : undefined,
                lite: out?.lite === true,
            });
            this.historyAt.set(key, Date.now());
            if (range === '30 d') this.panelOutages.set(r.item_id, { list: this.histories.get(key)!.incidents, sig, at: Date.now() });
        } catch { /* the panel keeps what it had */ }
        this.historyBusy = false;
        if (seq !== this.histSeq || !this.hasAttribute('open')) return;
        this.last.dbody = '';
        this.paintDrawer();
    }

    // ── Painting ──

    private paintAll(force = false) {
        if (force) { this.last = blank(); this.bodyTab = ''; }
        // Opened for its panel alone, the page behind it is not shown: it is not drawn, which also keeps its repaints from
        // undoing what the panel registered (the cursor of its chart).
        if (!this.panelOnly) {
            this.paintHead();
            this.paintTabs();
            this.paintBody();
        }
        this.paintStale();
        this.paintDrawer();
        this.paintModal();
        this.stage.draw();
        this.$('pg')?.classList.toggle('has-drawer', this.drawerOpen);
        this.$('scrim')?.classList.toggle('on', this.drawerOpen);
        this.$('drawer')?.classList.toggle('on', this.drawerOpen);
    }

    /** Over the services and in the panel, which may be all there is on screen: that they were not read just now. */
    private paintStale() {
        const old = this.behind && this.loaded && !this.failed;
        const html = old ? errorHtml(this.t('monitorpage.stale', { time: this.fmt.date(new Date(this.rowsAt).toISOString()) })) : '';
        // Written only when it changes: it is an alert, and each writing is announced.
        if (html === this.last.stale) return;
        this.last.stale = html;
        for (const id of ['stale', 'dr-stale']) {
            const el = this.$(id);
            if (el) el.innerHTML = html;
        }
    }

    private paintHead() {
        const head = this.$('phead');
        if (!head) return;
        const t = this.t;
        const ready = this.loaded && !this.failed;
        const boards = ready ? this.boards() : [];
        const html = actionsHtml({ hosts: { list: boards.map(b => ({ id: b, name: b })), chosen: this.board, label: t('monitorpage.board') }, refresh: t('infra.refresh') }, t);
        if (html !== this.last.head) {
            this.last.head = html;
            head.innerHTML = html;
        }
        // The spinner is a class, not markup: rewriting the header every refresh would close an open selector.
        head.querySelector('#hp-refresh svg')?.classList.toggle('spin', this.loading);
        const sel = head.querySelector<SelectEl>('#hp-host');
        if (sel) {
            this.setSelect(sel, [{ value: 'all', label: t('infra.filter_all') }, ...boards.map(b => ({ value: b, label: b }))], this.board, t('monitorpage.board'));
        }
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

    private paintTabs() {
        const el = this.$('tabs');
        if (!el) return;
        const t = this.t;
        const ready = this.loaded && !this.failed;
        // With nothing being watched the page says so, and there is no list a count could lead to.
        const warn = ready && this.rows.length ? attentionCount(attentionList(this.scope(), this.setup?.mode ?? 'background', this.setup?.cert_warn_days)) : 0;
        const ongoing = this.outages.filter(o => o.end === null).length;
        const html = tabsHtml([
            { id: 'overview', label: t('infra.tab_overview'), count: warn > 0 ? warn : undefined, bad: true },
            { id: 'services', label: t('monitor.services'), count: ready ? this.scope().length : undefined },
            { id: 'outages', label: t('monitor.incidents'), count: ready && ongoing > 0 ? ongoing : undefined, bad: true },
        ], this.tab, n => this.fmt.num(n));
        if (html === this.last.tabs) return;
        this.last.tabs = html;
        el.innerHTML = html;
    }

    private setBody(body: HTMLElement, tab: Tab, html: string) {
        if (this.bodyTab === tab && this.last.body === html) return;
        body.innerHTML = html;
        this.bodyTab = tab;
        this.last.body = html;
        this.last.list = '';
    }

    /** The body: what the chosen tab shows. Each tab owns regions of its own, written only when they change. */
    private paintBody() {
        if (this.panelOnly) return;
        const body = this.$('body');
        if (!body || this.selectOpen()) return;
        const t = this.t;
        // These stand in for whichever tab is open and are written as the overview's: the Services tab builds its
        // frame only when what is on screen is not its own, and a "Loading" written in its name passed for it.
        if (!this.loaded) { this.setBody(body, 'overview', bareHtml(calmHtml(t('general.loading')))); return; }
        if (this.failed) { this.setBody(body, 'overview', errorHtml(t('docker.connection_error'))); return; }
        if (!this.rows.length) { this.setBody(body, 'overview', bareHtml(calmHtml(t('monitor.overview_empty'), t('monitor.overview_empty_hint', { field: t('bookmark.status_position') })))); return; }

        if (this.tab === 'overview') {
            const top = body.scrollTop;
            this.setBody(body, 'overview', this.overviewHtml());
            body.scrollTop = top;
            this.stage.draw();
        } else if (this.tab === 'services') {
            if (this.bodyTab !== 'services') {
                body.innerHTML = '<div id="inv-tools"></div><div id="inv-list"></div>';
                this.bodyTab = 'services';
                this.last.tools = this.last.list = this.last.body = '';
            }
            this.paintTools();
            this.paintInventory();
        } else {
            // The grid and what is beside it scroll on their own, and the keyboard may be on a cell: a refresh moves neither.
            const parts = ['.og__grid', '.og__list'], held = parts.map(q => body.querySelector(q)?.scrollTop ?? 0), top = body.scrollTop;
            const active = this.shadowRoot?.activeElement as HTMLElement | null;
            const on = active && body.contains(active) ? (['ocell', 'osvc', 'orange', 'ofilter'] as const).find(k => active.dataset[k] !== undefined) : undefined;
            const which = on && `${active!.closest('.og__side') ? '.og__side ' : ''}[data-${on}="${active!.dataset[on]}"]`;
            this.setBody(body, 'outages', this.outagesHtml());
            body.scrollTop = top;
            parts.forEach((q, i) => { const el = body.querySelector(q); if (el) el.scrollTop = held[i]!; });
            if (which) body.querySelector<HTMLElement>(which)?.focus({ preventScroll: true });
        }
    }

    private overviewHtml(): string {
        const t = this.t, fmt = this.fmt;
        const scope = this.scope();
        const day = this.trends.get('24 h');
        const points = this.trends.get(this.fleetRange);
        const s = points ? trendSeries(points) : null;
        const chart = !!s && s.mean.length > 1;
        if (chart) {
            this.stage.set('fleet', {
                series: [{ name: t('monitorpage.mean'), color: LINE_1, data: s.mean }, { name: t('monitorpage.slowest'), color: LINE_2, data: s.max }],
                max: niceTop(Math.max(...s.max)), x: this.axis(this.fleetRange), fmt: v => fmt.ms(v),
            }, s.at);
        } else this.stage.delete('fleet');
        const mine = new Set(scope.map(r => r.item_id));
        const recent = this.outages.filter(o => o.item_id !== undefined && mine.has(o.item_id));
        return overviewHtml({
            totals: fleetTotals(scope), setup: this.setup, rows: new Map(scope.map(r => [r.item_id, r])),
            attention: attentionList(scope, this.setup?.mode ?? 'background', this.setup?.cert_warn_days),
            response: day ? trendSeries(day).mean : [], chart, chartLoading: this.fleetRange === '24 h' && !this.trendLoaded, range: this.fleetRange, ranges: RANGES,
            lowest: lowestAvailability(scope), outages: this.outagesLoaded ? { list: recent.slice(0, 5), total: recent.length } : null, outagesFailed: this.outagesFailed, faceOf: this.faceOfId,
        }, t, fmt);
    }

    /** What is written under a stretch of time that ends now. */
    private axis(range: RangeLabel, count = 5): string[] {
        return axisTimes(rangeMs(range) / 1000, this.t('proxmox.now'), (d, o) => i18n.formatDateTime(d, o), count);
    }

    private outagesHtml(): string {
        if (!this.outagesLoaded) return bareHtml(calmHtml(this.t('general.loading')));
        if (this.outagesFailed) return bareHtml(calmHtml(this.t('monitor.outages_error')));
        const mine = new Set(this.scope().map(r => r.item_id));
        const now = Date.now();
        const slots = gridSlots(this.outRange, now);
        const whole = { from: slots[0]!.from, to: slots.at(-1)!.to };
        // An outage shows in a range when it was still going on, or ended, inside it.
        const inRange = this.outages.filter(o => o.item_id !== undefined && mine.has(o.item_id) && outageIn(o, whole, now));
        const shown = filterOutages(inRange, this.outFilter);
        // What was chosen may have gone: the hours move on, and a filter or a board can leave a service out.
        const pick: GridPick = {
            id: shown.some(o => o.item_id === this.pick.id) ? this.pick.id : null,
            at: slots.some(s => s.from === this.pick.at) ? this.pick.at : null,
        };
        this.pick = pick;
        return outagesTabHtml({
            all: inRange, shown, range: this.outRange, ranges: RANGES, filter: this.outFilter, slots, nowMs: now, pick, faceOf: this.faceOfId,
        }, this.t, this.fmt);
    }

    private paintTools() {
        const el = this.$('inv-tools');
        if (!el) return;
        const t = this.t;
        const counts = countByFilter(this.scope());
        const html = toolbarHtml({
            query: this.query, status: this.filter, counts, chips: stateChips(t), sort: this.sort,
            grouped: this.grouped, view: this.viewMode, searchLabel: t('monitor.search_placeholder'), groupLabel: t('monitorpage.group_board'), groupShort: t('monitorpage.board'),
            shortcut: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K',
        }, t, n => this.fmt.num(n));
        // The counts are written in place, so that a refresh neither costs the search its caret nor closes the sort selector.
        if (html !== this.last.tools && !(this.shadowRoot?.activeElement?.id === 'inv-q' && el.firstChild)) {
            this.last.tools = html;
            el.innerHTML = html;
        }
        el.querySelectorAll<HTMLElement>('[data-filter] .n').forEach(n => {
            const text = this.fmt.num(counts[(n.parentElement as HTMLElement).dataset.filter as StateFilter]);
            if (n.textContent !== text) n.textContent = text;
        });
        const sort = el.querySelector<SelectEl>('#inv-sort');
        if (sort) {
            this.setSelect(sort, [
                { value: 'state', label: t('infra.sort_state') }, { value: 'name', label: t('infra.sort_name') },
                { value: 'uptime', label: t('monitorpage.sort_uptime') }, { value: 'response', label: t('monitor.response') },
            ], this.sort, t('infra.sort'));
        }
    }

    private paintInventory() {
        const el = this.$('inv-list');
        if (!el) return;
        const t = this.t;
        const all = this.scope();
        const shown = sortRows(all.filter(r => passes(r, this.query, this.filter)), this.sort);
        const html = shown.length
            ? inventoryHtml(groupRows(shown, this.grouped), this.viewMode, this.viewOf, t, this.fmt)
            : noMatchHtml(t, all.length > 0);
        if (html === this.last.list) return;
        this.last.list = html;
        // The card the keyboard is on must still be on it after the list is written again.
        const active = this.shadowRoot?.activeElement as HTMLElement | null;
        const focus = active && el.contains(active) ? active.dataset.id : null;
        const body = this.$('body');
        const top = body?.scrollTop ?? 0;
        el.innerHTML = html;
        if (body) body.scrollTop = top;
        if (focus) el.querySelector<HTMLElement>(`[data-id="${focus}"]`)?.focus({ preventScroll: true });
    }

    // ── The window with every line ──

    private modalKind: '' | 'all-panel-outages' | 'all-checks' = '';

    /** The checks of the window that lists them all, read by pages from a server that folds the history; newest first. */
    private pages: { key: string; list: Check[]; next: string; loading: boolean } | null = null;

    private openModal(kind: 'all-panel-outages' | 'all-checks') {
        this.modalKind = kind;
        this.last.mdl = '';
        const r = this.current();
        this.pages = null;
        if (kind === 'all-checks' && r && this.histories.get(`${r.item_id}:${this.histRange}`)?.lite) {
            this.pages = { key: `${r.item_id}:${this.histRange}`, list: [], next: '', loading: false };
            void this.loadChecksPage(true);
        }
        this.paintModal();
        const dlg = this.$('mdl') as HTMLDialogElement | null;
        if (dlg && !dlg.open) dlg.showModal();
    }

    private async loadChecksPage(first: boolean) {
        const pg = this.pages, r = this.current();
        if (!pg || !r || pg.loading || (!first && !pg.next)) return;
        pg.loading = true;
        this.paintModal();
        try {
            const out = await apiService.get<{ checks: Check[]; next: string }>(
                `/api/monitor/checks?item_id=${r.item_id}&range=${rangeParam(this.histRange)}&limit=300${first ? '' : `&before=${encodeURIComponent(pg.next)}`}`);
            if (this.pages !== pg) return;
            pg.list = first ? (out?.checks ?? []) : pg.list.concat(out?.checks ?? []);
            pg.next = out?.next ?? '';
        } catch { /* the window keeps what it has, and the button asks again */ }
        pg.loading = false;
        if (this.pages === pg) this.paintModal();
    }

    private closeModal() {
        if (!this.modalKind) return;
        this.modalKind = '';
        this.pages = null;
        (this.$('mdl') as HTMLDialogElement | null)?.close();
    }

    /** Fills the window from what the page already holds, so a refresh behind it keeps it current. */
    private paintModal() {
        const title = this.$('mdl-t'), body = this.$('mdl-body');
        if (!title || !body || !this.modalKind) return;
        const t = this.t, fmt = this.fmt;
        let name = '', n = 0, html = '';
        const r = this.current();
        const hist = r ? this.histories.get(`${r.item_id}:${this.histRange}`) : undefined;
        if (this.modalKind === 'all-panel-outages') {
            const list = (r && this.panelOutages.get(r.item_id)?.list) ?? hist?.incidents ?? [];
            name = `${r?.name ?? ''} · ${t('monitor.incidents')}`; n = list.length;
            html = outagesPanelHtml(list, t, fmt, true);
        } else {
            const pg = hist?.lite ? this.pages : null;
            // Oldest first is how the list is handed in; the pages come newest first.
            const checks = pg ? pg.list.toReversed() : hist?.checks ?? [];
            name = `${r?.name ?? ''} · ${t('monitorpage.tab_checks')}`; n = pg ? (hist?.total ?? checks.length) : checks.length;
            html = checksTabHtml(checks, (this.setup?.retention_days ?? 30) * 86400, t, fmt, true);
            if (pg && (pg.next || pg.loading)) {
                html += `<button type="button" class="btn" data-act="more-checks"${pg.loading ? ' disabled' : ''}>${escapeHtml(t(pg.loading ? 'general.loading' : 'general.show_more'))}</button>`;
            }
        }
        title.innerHTML = `<span class="mdl__t" title="${escapeHtml(name)}">${escapeHtml(name)}</span><span class="mdl__n">${escapeHtml(fmt.num(n))}</span>`;
        if (html !== this.last.mdl) { this.last.mdl = html; const top = body.scrollTop; body.innerHTML = html; body.scrollTop = top; }
    }

    // ── The drawer ──

    private paintDrawer() {
        const head = this.$('dr-head'), tabs = this.$('dr-tabs'), body = this.$('dr-body'), foot = this.$('dr-foot');
        if (!head || !tabs || !body || !foot) return;
        const r = this.current();
        if (!this.drawerOpen || !r) return;
        const t = this.t, fmt = this.fmt;

        const hHtml = drawerHeadHtml({ row: r, face: this.faceOf(r) }, t, fmt);
        if (hHtml !== this.last.dhead) { this.last.dhead = hHtml; head.innerHTML = hHtml; }

        const hist = this.histories.get(`${r.item_id}:${this.histRange}`);
        const held = this.panelOutages.get(r.item_id);
        // Until they arrive, those of the range on hand; the tab is counted only when all of them are known.
        const outages = held?.list ?? hist?.incidents ?? [];
        const tHtml = tabsHtml([
            { id: 'summary', label: t('dockerpage.tab_summary') },
            { id: 'outages', label: t('monitor.incidents'), count: held?.list.length || undefined, bad: r.status === 'down' },
            { id: 'checks', label: t('monitorpage.tab_checks') },
        ], this.drawerTab, n => fmt.num(n));
        if (tHtml !== this.last.dtabs) { this.last.dtabs = tHtml; tabs.innerHTML = tHtml; }

        const fHtml = drawerFooterHtml(r, t, fmt, this.muteMenu);
        if (fHtml !== this.last.dfoot) { this.last.dfoot = fHtml; foot.innerHTML = fHtml; }

        let bHtml: string;
        if (this.drawerTab === 'summary') {
            this.stage.delete('service');
            let chart = false;
            if (hist) {
                const now = Date.now();
                const b = hist.latency ? latencySeries(hist.latency) : bucketLatency(hist.checks, now - rangeMs(this.histRange), now);
                chart = b.values.length > 1;
                if (chart) {
                    this.stage.set('service', {
                        series: [{ name: t('monitor.response'), color: LINE_1, data: b.values }],
                        max: niceTop(Math.max(...b.values)), x: this.axis(this.histRange, 4), fmt: v => fmt.ms(v),
                    }, b.at);
                }
            }
            bHtml = summaryTabHtml({ row: r, chart, range: this.histRange, ranges: RANGES, setup: this.setup }, t, fmt);
        } else if (this.drawerTab === 'outages') {
            bHtml = outagesPanelHtml(outages, t, fmt);
        } else {
            bHtml = checksTabHtml(hist?.checks ?? [], (this.setup?.retention_days ?? 30) * 86400, t, fmt, false, hist?.total);
        }
        if (bHtml !== this.last.dbody) {
            const top = body.scrollTop;
            this.last.dbody = bHtml;
            body.innerHTML = bHtml;
            body.scrollTop = top;
        }
        // A reading may move a line without changing a word.
        this.stage.draw();
        // First asked for when their tab is opened; from then on they age as the outages of the page do, and the
        // count on the tab with them.
        if ((this.drawerTab === 'outages' || held) && outagesDue({
            held: held?.sig ?? null, now: statusSignature([r]), ageMs: Date.now() - (held?.at ?? 0), anyDown: r.status === 'down',
        })) void this.loadPanelOutages(r);
    }

    private async loadPanelOutages(r: ServiceRow) {
        const id = r.item_id;
        // Painting asks while the answer is on its way, too.
        if (this.panelOutagesAsked.has(id)) return;
        this.panelOutagesAsked.add(id);
        const sig = statusSignature([r]);
        try {
            const out = await apiService.get<{ incidents: Outage[] }>(`/api/monitor/history?item_id=${id}&range=30d&lite=1`);
            this.panelOutages.set(id, { list: Array.isArray(out?.incidents) ? out.incidents : [], sig, at: Date.now() });
        } catch {
            // What the panel had stays, and the next painting asks again: this one does not, or it would not stop.
            return;
        } finally {
            this.panelOutagesAsked.delete(id);
        }
        if (!this.hasAttribute('open') || this.sel !== id) return;
        this.paintDrawer();
        this.paintModal();
    }
}

if (!customElements.get('monitor-page')) {
    customElements.define('monitor-page', MonitorPage);
}

export { MonitorPage };
