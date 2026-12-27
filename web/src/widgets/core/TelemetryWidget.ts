import { i18n } from '../../services/i18n';
import { boardOf, readShared } from '../../services/board';
import { userStore } from '../../store/userStore';
import { isForbidden } from '../../services/access';
import { fetchHostHistory, fetchHostMore, fetchHostProcesses, fetchRemoteStats, type HostMore, type HostProcesses } from '../../services/remoteStats';
import { shortSpan } from '../../services/serviceWidgets';
import { whenVisible } from '../../services/whenVisible';
import { socketService, type SystemStats } from '../../services/socketService';
import type { Words } from '../service/serviceView.template';
import { BLOCK_HOST_CSS, BLOCKS_CSS } from '../shell/blocks';
import { bindChartKeys, chartUnder, focusedChart, leaveChart, pointAtChart, refocusChart } from '../shell/chartPointer';
import { CONTROLS_CSS } from '../shell/controls';
import { ROWS_CSS } from '../shell/rows';
import { tileSize } from '../shell/tileSize';
import { EMPTY_VIEW, blank, nextRemoteView, remoteErrorKey, remoteSignature, serverLink, telemetrySource, type RemoteReply, type RemoteView } from './remoteTelemetry';
import { telemetryInterval } from './telemetryInterval';
import {
    TELEMETRY_CSS, drawsProcesses, type HealthPoint, type Readings, type TelemetryConfig, type TelemetryFrame,
} from './telemetryView';
import type { Shape } from '../shell/figure';
import { limitMarks } from './healthLimits';
import { HEALTH_CSS, drawnView, healthHtml, hostWants, viewChart, viewNeedsHistory, viewWants } from './healthView';
import { readLook } from '../../services/widgetLook';
import { shaped } from '../service/serviceView.template';

/** The server takes a point a minute; asked a little sooner, so a one-minute widget does not skip every other one. */
const HISTORY_MS = 55_000;

/** The words of the board's language. */
const WORDS: Words = {
    t: (key, params) => i18n.t(key, params),
    num: (v, decimals = 0) => i18n.formatNumber(v, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
    clock: ms => i18n.formatDateTime(ms, { hour: '2-digit', minute: '2-digit' }),
    day: ms => i18n.formatDateTime(ms, { weekday: 'short' }),
    date: ms => i18n.formatDateTime(ms, { weekday: 'short', day: 'numeric', month: 'short' }),
    span: shortSpan,
};

/** A reading of this machine's stream. Below zero is how the server says it has none. */
function hostReadings(s: SystemStats): Readings {
    const known = (v: number) => (typeof v === 'number' && v >= 0 ? v : null);
    const { disk, load, net_rx, net_tx, uptime, host } = s;
    return { cpu: known(s.cpu_usage), ram: known(s.ram_usage), temp: known(s.temperature), disk, load, net_rx, net_tx, uptime, host };
}

/**
 * The health of a machine. This one's numbers come by the page's own stream; another server's are asked for by
 * widget id, so its address and password never reach this file.
 */
class TelemetryWidget extends HTMLElement {
    private _itemId = 0;
    private _content: unknown = null;
    private _config: TelemetryConfig = {};
    /** What is asked for: when it changes, it is asked again at once. */
    private _asks = '';
    private _remoteSig = '';

    private _host: Readings = EMPTY_VIEW;
    private _hostAt = 0;
    private _view: RemoteView = EMPTY_VIEW;
    private _processes: Readings['processes'];
    /** Each core and every disk of this machine, when a view draws them. */
    private _more: Pick<Readings, 'cores' | 'loads' | 'disks'> = {};
    private _history: HealthPoint[] | undefined;
    private _historyAt = 0;
    private _polling = false;
    /** Whether this machine's stream is reaching the page. */
    private _socket: 'idle' | 'ok' | 'failing' = 'idle';

    private _html = '';
    /** What the settings window is trying on, while it asks for a drawing of it. */
    private _tried: Shape | null = null;
    /** The views already read for the settings' preview. */
    private _primed = new Set<string>();
    private _size = { w: 3, h: 1 };
    /** Where the pointer is along the chart, so a new reading keeps the tip it had. */
    private _hover: number | null = null;
    private _unkeys?: () => void;
    private _resize: ResizeObserver | undefined;
    private _timer: ReturnType<typeof setInterval> | undefined;
    private _unsubs: (() => void)[] = [];

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.shadowRoot!.innerHTML = `<style>${BLOCK_HOST_CSS}${BLOCKS_CSS}${CONTROLS_CSS}${ROWS_CSS}${TELEMETRY_CSS}${HEALTH_CSS}</style><div class="root"></div>`;
    }

    static get observedAttributes() { return ['item-id']; }

    attributeChangedCallback(name: string, _old: string, val: string) {
        if (name === 'item-id') this._itemId = parseInt(val);
    }

    connectedCallback() {
        const root = this.shadowRoot!;
        this.addEventListener('click', this.onClick);
        root.addEventListener('pointermove', this.onChartMove as EventListener);
        root.addEventListener('pointerdown', this.onChartMove as EventListener);
        root.addEventListener('pointerout', this.onChartLeave);
        this._unkeys = bindChartKeys(root, {
            chart: () => this.chartNow(),
            at: () => this._hover,
            point: (_key, fraction) => this.pointAt(fraction),
            leave: () => { this._hover = null; },
        });
        this._resize = new ResizeObserver(() => {
            const size = tileSize(this);
            if (size.w === this._size.w && size.h === this._size.h) return;
            this._size = size;
            // Another size shows other things, and some of them have to be asked for.
            this.ask();
            this.draw();
        });
        this._size = tileSize(this);
        this._resize.observe(this);
        this._unsubs = [
            boardOf(this).subscribe(state => { this.takeContent(); this.takeStats(state.stats); }),
            userStore.subscribe(() => this.draw()),
            i18n.subscribe(() => this.draw()),
            socketService.subscribeStatus(status => { this._socket = status; this.draw(); }),
        ];
        // The lines draw themselves and the rings fill as the tile arrives, and not at every reading after.
        this.toggleAttribute('data-enter', true);
        this._entered = setTimeout(() => this.toggleAttribute('data-enter', false), 1800);
        this.draw();
    }

    private _entered: ReturnType<typeof setTimeout> | undefined;

    disconnectedCallback() {
        clearTimeout(this._entered);
        this._unkeys?.();
        this._unkeys = undefined;
        const root = this.shadowRoot!;
        this.removeEventListener('click', this.onClick);
        root.removeEventListener('pointermove', this.onChartMove as EventListener);
        root.removeEventListener('pointerdown', this.onChartMove as EventListener);
        root.removeEventListener('pointerout', this.onChartLeave);
        this._resize?.disconnect();
        this._unsubs.forEach(u => u());
        this._unsubs = [];
        clearInterval(this._timer);
        this._timer = undefined;
        this._asks = '';
    }

    /* ------------------------------------------------------------ reading */

    private get remote(): boolean { return !!this._config.shared || telemetrySource(this._config.source) !== 'local'; }

    private takeContent() {
        // Another server is asked with what this one has stored: new settings count once they are saved.
        if (!this._itemId || boardOf(this).isSavingContent(this._itemId)) return;
        const content = boardOf(this).getState().items.find(i => i.id === this._itemId)?.content;
        // The stream wakes this every second, and the settings are rarely other ones.
        if (!content || (content === this._content && this._asks)) return;
        let config: TelemetryConfig;
        try {
            config = typeof content === 'string' ? JSON.parse(content) : content;
        } catch { return; }
        if (config?.widgetId !== 'telemetry') return;
        this._content = content;
        this._config = config;
        const sig = this.remote ? remoteSignature(config) : '';
        if (sig !== this._remoteSig) {
            // Another machine: what was read is not its.
            this._remoteSig = sig;
            this._view = EMPTY_VIEW;
            this._processes = undefined;
            this._more = {};
            this._primed.clear();
            this._history = undefined;
            this._historyAt = 0;
            this._hover = null;
        }
        this._hostAt = 0;
        this.toggleAttribute('data-link', !!serverLink(config));
        this.ask();
        this.draw();
    }

    /** Asks now and from here on for what this tile shows and the stream does not bring. */
    private ask() {
        if (!this._config.widgetId) return;
        const chart = this.wantsHistory(), processes = this.wantsProcesses(), more = this.remote ? '' : hostWants(this._config, this._size);
        const every = telemetryInterval(this._config.interval);
        const asks = JSON.stringify([this._remoteSig, this.remote && this.wants(), chart, processes, more, every]);
        if (asks === this._asks) return;
        this._asks = asks;
        clearInterval(this._timer);
        this._timer = undefined;
        if (!this.remote && !chart && !processes && !more) return;
        const tick = () => { void this.load(); };
        this._timer = setInterval(whenVisible(tick), every);
        // One still out was asked something else.
        this._polling = false;
        tick();
    }

    /** What another server is asked for, beyond processor, memory and temperature. */
    private wants(): string { return viewWants(this._config, this._size).join(','); }

    private wantsHistory(): boolean { return viewNeedsHistory(this._config, this._size); }

    /** The list of programs goes beside the panel's chart. */
    private wantsProcesses(): boolean { return drawnView(this._config, this._size.h) === 'panel' && drawsProcesses(this._config, this._size); }

    private async load() {
        if (this._polling) return;
        this._polling = true;
        const asks = this._asks;
        const chart = this.wantsHistory() && Date.now() - this._historyAt >= HISTORY_MS;
        try {
            if (this.remote) {
                const reply: RemoteReply = await this.fetchRemote(this.wants(), chart)
                    .catch(() => ({ ok: false, error: 'unreachable' }));
                if (asks !== this._asks) return;
                this._view = nextRemoteView(this._view, reply);
                this._processes = this._view.processes;
                if (reply.history) this.takeHistory(reply.history);
            } else {
                const more = hostWants(this._config, this._size);
                const [list, past, extra] = await Promise.all([
                    this.wantsProcesses() ? fetchHostProcesses().catch(err => (isForbidden(err) ? { ok: false } as HostProcesses : null)) : null,
                    chart ? fetchHostHistory().catch(() => null) : null,
                    more ? fetchHostMore(more).catch(err => (isForbidden(err) ? { ok: false } as HostMore : null)) : null,
                ]);
                if (asks !== this._asks) return;
                // A request that was lost keeps the list there was.
                if (list) this._processes = list.ok ? list.processes ?? [] : null;
                if (extra) {
                    this._more = {
                        cores: more === 'cores' ? (extra.ok && extra.cores?.length ? extra.cores : null) : this._more.cores,
                        loads: extra.loads ?? this._more.loads,
                        disks: more === 'disks' ? (extra.ok ? extra.disks ?? [] : null) : this._more.disks,
                    };
                }
                if (past) this.takeHistory(past.history);
            }
            this.draw();
        } finally {
            if (asks === this._asks) this._polling = false;
        }
    }

    private fetchRemote(want: string, history: boolean): Promise<RemoteReply> {
        return this._config.shared ? readShared(this, this._itemId, { want, history }) : fetchRemoteStats(this._itemId, want, history);
    }

    private takeHistory(points: HealthPoint[]) {
        this._history = points;
        this._historyAt = Date.now();
    }

    /** This machine's numbers arrive every second and are shown as often as its owner chose. */
    private takeStats(stats: SystemStats | null) {
        if (this.remote || !stats || Date.now() - this._hostAt < telemetryInterval(this._config.interval) - 100) return;
        this._hostAt = Date.now();
        this._host = hostReadings(stats);
        this.draw();
    }

    /* ------------------------------------------------------------ drawing */

    private get imperial(): boolean { return userStore.getUser()?.preferences?.unit_system === 'imperial'; }

    private shape(): Shape { return this._tried ?? readLook(this._config); }

    /** The tile as it would be with another look, for the settings to show before it is saved. */
    drawnWith(shape: Shape, draft?: object, size?: { w: number; h: number }): string {
        const saved = this._config, savedSize = this._size;
        const next = draft as TelemetryConfig | undefined;
        if (size) this._size = size;
        // What was read is this machine's: another one shows once it is saved.
        if (next && (!this.remote || remoteSignature(next) === this._remoteSig)) this._config = next;
        try {
            void this.prime(shape);
            this._tried = shape;
            return this.body();
        } finally { this._tried = null; this._config = saved; this._size = savedSize; }
    }

    /**
     * A view tried in the settings may need what this tile does not read: each core, the disks, the last hour.
     * It is read once, and the tile says so ('redrawn') for the preview to be drawn again with it.
     */
    private async prime(shape: Shape) {
        const tried = { ...this._config, look: { ...(this._config.look as object ?? {}), view: shape.view ?? '', figures: shape.figures } };
        const view = drawnView(tried, this._size.h);
        const key = `${view} ${shape.figures === 'spark'}`;
        if (this._primed.has(key)) return;
        this._primed.add(key);
        const chart = viewNeedsHistory(tried, this._size) && !this._history;
        if (this.remote) {
            const wants = viewWants(tried, this._size).join(',');
            if (wants === this.wants() && !chart) return;
            const reply: RemoteReply = await this.fetchRemote(wants, chart).catch(() => ({ ok: false, error: 'unreachable' }));
            // Not read: the next try in the settings asks again.
            if (!reply.ok) { this._primed.delete(key); return; }
            this._view = nextRemoteView(this._view, reply);
            if (reply.history) this.takeHistory(reply.history);
        } else {
            const more = hostWants(tried, this._size);
            const missing = more === 'cores' ? !this._more.cores : more === 'disks' ? !this._more.disks : false;
            if (!missing && !chart) return;
            const [extra, past] = await Promise.all([
                missing ? fetchHostMore(more).catch(() => null) : null,
                chart ? fetchHostHistory().catch(() => null) : null,
            ]);
            if ((missing && !extra?.ok) || (chart && !past)) this._primed.delete(key);
            if (extra?.ok) this._more = { ...this._more, ...(extra.cores?.length ? { cores: extra.cores } : {}), ...(extra.disks ? { disks: extra.disks } : {}), loads: extra.loads ?? this._more.loads };
            if (past) this.takeHistory(past.history);
        }
        this.dispatchEvent(new Event('redrawn'));
    }

    private body(): string {
        const frame: TelemetryFrame = { ...this._size, imperial: this.imperial, shape: this.shape() };
        let readings: Readings;
        if (this.remote) {
            readings = this._view;
            frame.stale = this._view.failures > 0;
            if (this._view.offline) frame.reason = i18n.t(remoteErrorKey(this._view.error));
        } else {
            // A stream that keeps failing to connect is said, rather than looking like one still loading. Usually a
            // proxy in front that changes the address or does not pass WebSockets through.
            const failing = this._socket === 'failing';
            readings = { ...(failing ? { ...blank(this._host), host: this._host.host } : this._host), processes: this._processes, ...this._more };
            if (failing) frame.reason = i18n.t('widget.telemetry.no_connection');
        }
        return healthHtml(this._config, readings, this._history, frame, WORDS, `h${this._itemId}`) + limitMarks(k => i18n.t(k));
    }

    private draw() {
        const root = this.shadowRoot?.querySelector('.root');
        // Not read yet: its settings are on their way, or being saved.
        if (!root || !this._config.widgetId) return;
        const html = this.body();
        // Written only when it changed: a reading that says the same leaves the tile alone.
        if (html === this._html) return;
        this._html = html;
        const chart = focusedChart(this.shadowRoot!);
        root.innerHTML = html;
        refocusChart(this.shadowRoot!, chart);
        if (this._hover !== null) this.pointAt(this._hover);
    }

    /* ----------------------------------------------------------- pointing */

    /** The chart on the tile, as drawn, for the pointer and the keyboard. */
    private chartNow() {
        const c = viewChart(this._config, this._history, { ...this._size, imperial: this.imperial, view: this.shape().view }, WORDS);
        return c && shaped(c, this.shape());
    }

    private pointAt(fraction: number) {
        const chart = this.chartNow();
        this._hover = chart && pointAtChart(this.shadowRoot!, chart, fraction, WORDS) ? fraction : null;
    }

    private readonly onChartMove = (ev: PointerEvent) => {
        const at = chartUnder(ev);
        if (at) this.pointAt(at.fraction);
    };

    private readonly onChartLeave = (ev: Event) => {
        if (leaveChart(ev)) this._hover = null;
    };

    /** A click opens the server's own page, except while the board is being edited; the foot's link opens itself. */
    private readonly onClick = (ev: Event) => {
        const link = serverLink(this._config);
        if (!link || boardOf(this).getState().isEditing) return;
        if (ev.composedPath().some(n => (n as Element).tagName === 'A')) return;
        window.open(link, '_blank', 'noopener,noreferrer');
    };
}

if (!customElements.get('widget-telemetry')) {
    customElements.define('widget-telemetry', TelemetryWidget);
}
