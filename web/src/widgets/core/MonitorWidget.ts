import { i18n } from '../../services/i18n';
import { fetchMonitorOverview } from '../../services/monitorOverview';
import { shortSpan } from '../../services/serviceWidgets';
import { boardOf, readShared } from '../../services/board';
import { eventBus, EVENTS } from '../../services/EventBus';
import { resolveIconUrl } from '../../services/iconUrl';
import { whenVisible } from '../../services/whenVisible';
import { stateHtml } from '../service/serviceView.template';
import { BLOCK_HOST_CSS, BLOCKS_CSS } from '../shell/blocks';
import { CONTROLS_CSS } from '../shell/controls';
import { ROWS_CSS } from '../shell/rows';
import { tileSize } from '../shell/tileSize';
import { MONITOR_CSS, monitorHtml, type MonitorFrame, type MonitorSettings, type WRow } from './monitorView';
import type { Shape } from '../shell/figure';
import { readLook } from '../../services/widgetLook';
import { arrive } from '../shell/arrive';

interface MonitorConfig extends MonitorSettings {
    refreshSec: number;
    look?: unknown;
}

const DEFAULT_CONFIG: MonitorConfig = { items: [], itemOrder: [], refreshSec: 60 };

const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : []);

function parseConfig(data: any): MonitorConfig {
    return {
        items: ids(data.items),
        itemOrder: ids(data.itemOrder),
        showAll: data.showAll,
        showNode: data.showNode,
        show: data.show && typeof data.show === 'object' ? data.show : undefined,
        look: data.look,
        refreshSec: Number(data.refreshSec) > 0 ? Number(data.refreshSec) : DEFAULT_CONFIG.refreshSec,
    };
}

/**
 * A compact status page: the services being monitored, their uptime over the
 * last 24h and a heartbeat, with the same reading as the full monitor page, as
 * much of it as the size of the tile has room for.
 * A click on one opens the status page at that service, in its side panel.
 *
 * It refreshes on a timer, which is why the overview endpoint was rewritten to
 * summarise in SQL first — it used to read a whole day of history per service
 * on every call.
 */
class MonitorWidget extends HTMLElement {
    private _itemId = 0;
    private _config: MonitorConfig = { ...DEFAULT_CONFIG };
    /** Null until the first answer. */
    private rows: WRow[] | null = null;
    private readAt = 0;
    private failed = false;
    private shared = false;
    private _size = { w: 3, h: 2 };
    private _resize: ResizeObserver | undefined;
    private timer: ReturnType<typeof setInterval> | null = null;
    /** Last list markup written, so an unchanged refresh writes nothing. */
    private _lastBody: string | null = null;
    /** What the settings window is trying on, while it asks for a drawing of it. */
    private _tried: Shape | null = null;
    private _unsubscribe: (() => void) | null = null;
    private _unsubscribeI18n: (() => void) | undefined;

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        // The name, when there is one, is the pill on the tile's border: the body is all there is.
        this.shadowRoot!.innerHTML = `<style>${BLOCK_HOST_CSS}${BLOCKS_CSS}${CONTROLS_CSS}${ROWS_CSS}${MONITOR_CSS}</style><div class="root"></div>`;
    }

    static get observedAttributes() { return ['item-id']; }

    attributeChangedCallback(name: string, _old: string, val: string) {
        if (name === 'item-id') this._itemId = parseInt(val);
    }

    connectedCallback() {
        arrive(this);
        this.readConfig();
        this.refreshBody();
        this._resize = new ResizeObserver(() => {
            const size = tileSize(this);
            if (size.w === this._size.w && size.h === this._size.h) return;
            this._size = size;
            this.refreshBody();
        });
        this._resize.observe(this);
        void this.load();
        this.restartTimer();

        this.shadowRoot!.addEventListener('click', this.onClick);

        this._unsubscribe = boardOf(this).subscribe((state) => {
            if (!this._itemId) return;
            const item = state.items.find(i => i.id === this._itemId);
            if (!item?.content) return;
            try {
                const data = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
                if (data.widgetId !== 'monitor') return;

                const next = parseConfig(data);
                this.shared = data.shared === true;
                const intervalChanged = next.refreshSec !== this._config.refreshSec;
                const changed = JSON.stringify(next) !== JSON.stringify(this._config);
                this._config = next;

                // Stats tick every second through this same store; repainting on every one of them would fight
                // the heartbeat, so only a change of this widget's own settings repaints.
                if (changed) this.refreshBody();
                if (intervalChanged) this.restartTimer();
            } catch { /* keep the current config */ }
        });

        this._unsubscribeI18n = i18n.subscribe(() => this.refreshBody());
    }

    disconnectedCallback() {
        this.shadowRoot?.removeEventListener('click', this.onClick);
        this._resize?.disconnect();
        if (this.timer) clearInterval(this.timer);
        if (this._unsubscribe) this._unsubscribe();
        if (this._unsubscribeI18n) this._unsubscribeI18n();
    }

    private readConfig() {
        const item = boardOf(this).getState().items.find(i => i.id === this._itemId);
        if (!item?.content) return;
        try {
            const data = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
            this._config = parseConfig(data);
            this.shared = data.shared === true;
        } catch { /* defaults */ }
    }

    private restartTimer() {
        if (this.timer) clearInterval(this.timer);
        this.timer = setInterval(whenVisible(() => this.load()), this._config.refreshSec * 1000);
    }

    // ── Data ──

    private async load() {
        try {
            this.rows = this.shared ? await readShared<WRow[]>(this, this._itemId) : await fetchMonitorOverview<WRow>();
            this.readAt = Date.now();
            this.failed = false;
        } catch {
            this.failed = true;
        }
        this.refreshBody();
    }

    // ── Events ──

    private onClick = (e: Event) => {
        if (this.shared) return;
        const target = e.target as HTMLElement;
        // Both open the status page here, at the services: a full load would throw away the board the person is on.
        if (target.closest('[data-act="all"]')) {
            eventBus.emit(EVENTS.SHOW_MONITOR_OVERVIEW, { tab: 'services' });
            return;
        }
        const row = target.closest('[data-sel]') as HTMLElement | null;
        if (row) eventBus.emit(EVENTS.SHOW_MONITOR_OVERVIEW, { tab: 'services', sel: row.dataset.sel, panel: true });
    };

    // ── Render ──

    private frame(): MonitorFrame {
        const clock: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
        return {
            ...this._size,
            // A failed refresh keeps what was read and says how old it is.
            stale: this.failed ? i18n.t('widget.service.ago', { time: shortSpan(Math.max(60, (Date.now() - this.readAt) / 1000)) }) : undefined,
            t: (key, params) => i18n.t(key, params),
            num: (n, decimals = 0) => i18n.formatNumber(n, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
            time: iso => i18n.formatDateTime(iso),
            since: iso => i18n.formatDateTime(iso, new Date(iso).toDateString() === new Date().toDateString()
                ? clock : { day: 'numeric', month: 'short', ...clock }),
            icon: resolveIconUrl,
            shape: this.shape(),
        };
    }

    private shape(): Shape { return this._tried ?? readLook(this._config); }

    /** The tile as it would be with another look, for the settings to show before it is saved. */
    drawnWith(shape: Shape, draft?: object, size?: { w: number; h: number }): string {
        const saved = this._config, savedSize = this._size;
        if (draft) this._config = parseConfig(draft);
        if (size) this._size = size;
        this._tried = shape;
        try { return this.body(); } finally { this._tried = null; this._config = saved; this._size = savedSize; }
    }

    private body(): string {
        if (this.rows) return monitorHtml(this.rows, this._config, this.frame());
        return stateHtml({ title: '', text: i18n.t(this.failed ? 'general.error' : 'general.loading'), error: false });
    }

    /**
     * Repaints the list without rebuilding the widget: the list scrolls, so reassigning the shadow root sent
     * anyone reading past the first few services back to the top on every cycle. Only the list is touched,
     * and only when it differs.
     */
    private refreshBody(): void {
        const body = this.shadowRoot?.querySelector('.root');
        if (!body) return;

        const html = this.body();
        if (html === this._lastBody) return;
        this._lastBody = html;

        const scrollTop = body.querySelector(':is(.rows, .cells)')?.scrollTop ?? 0;
        body.innerHTML = html;
        const rows = body.querySelector(':is(.rows, .cells)');
        if (rows && scrollTop) rows.scrollTop = scrollTop;
    }
}

if (!customElements.get('widget-monitor')) {
    customElements.define('widget-monitor', MonitorWidget);
}
