import { retryOnRateLimit } from '../../services/retryOnRateLimit';
import { boardOf, readShared } from '../../services/board';
import { i18n } from '../../services/i18n';
import { apiService } from '../../services/apiService';
import { shortSpan } from '../../services/serviceWidgets';
import { whenVisible } from '../../services/whenVisible';
import { stateHtml, type Words } from '../service/serviceView.template';
import { BLOCK_HOST_CSS, BLOCKS_CSS } from '../shell/blocks';
import { bindChartKeys, chartUnder, focusedChart, leaveChart, pointAtChart, refocusChart } from '../shell/chartPointer';
import { CONTROLS_CSS } from '../shell/controls';
import { ROWS_CSS } from '../shell/rows';
import { tileSize } from '../shell/tileSize';
import {
    API_CSS, apiFailed, apiHtml, apiMissing, chartedOf, footText, historyChart, pathsOf,
    type ApiConfig, type ApiFrame, type ApiReading, type Point,
} from './apiView';
import type { Shape } from '../shell/figure';
import { readLook } from '../../services/widgetLook';
import { shaped } from '../service/serviceView.template';
import { arrive } from '../shell/arrive';

const MIN_REFRESH_SEC = 15;
/** One unanswered reading is a hiccup; this many in a row is a service that is down. */
const DOWN_AFTER = 2;
/** How often the foot counts again the time since the last reading. */
const TICK_MS = 10_000;

/** What goes into a request and how often it is made. The widget asks again only when this changes. */
function fetchKey(c: ApiConfig): string {
    return JSON.stringify([c.url, c.method, c.headers, c.secret_headers, c.viewMode, c.arrayPath, c.mappings, c.figures, c.refreshSec, chartedOf(c)?.path]);
}

/** The words of the board's language. */
const WORDS: Words = {
    t: (key, params) => i18n.t(key, params),
    num: (v, decimals = 0) => i18n.formatNumber(v, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
    clock: ms => i18n.formatDateTime(ms, { hour: '2-digit', minute: '2-digit' }),
    day: ms => i18n.formatDateTime(ms, { weekday: 'short' }),
    date: ms => i18n.formatDateTime(ms, { weekday: 'short', day: 'numeric', month: 'short' }),
    dayMonth: (ms, year) => i18n.formatDateTime(ms, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }),
    span: shortSpan,
};

interface Reply { ok: boolean; values?: Record<string, any>; error?: string; status_code?: number; history?: Point[] }

/** Any service's JSON on a tile: the server asks, with what it has stored of the widget, and this draws the answer. */
class ApiWidget extends HTMLElement {
    private _itemId = 0;
    private _config: ApiConfig = {};
    private _fetchKey = '';
    private _reading: ApiReading | null = null;
    private _failures = 0;
    private _error = '';
    private _code = 0;
    /** The hour the chart was last read in: it gains one point an hour. */
    private _historyHour = 0;
    private _html = '';
    /** What the settings window is trying on, while it asks for a drawing of it. */
    private _tried: Shape | null = null;
    private _size = { w: 2, h: 1 };
    /** Where the pointer is along the chart, so a new reading keeps the tip it had. */
    private _hover: number | null = null;
    private _unkeys?: () => void;
    private _resize: ResizeObserver | undefined;
    private _timer: ReturnType<typeof setInterval> | undefined;
    private _tick: ReturnType<typeof setInterval> | undefined;
    private _unsubs: (() => void)[] = [];

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.shadowRoot!.innerHTML = `<style>${BLOCK_HOST_CSS}${BLOCKS_CSS}${CONTROLS_CSS}${ROWS_CSS}${API_CSS}</style><div class="root"></div>`;
    }

    static get observedAttributes() { return ['item-id']; }

    attributeChangedCallback(name: string, _old: string, val: string) {
        if (name === 'item-id') this._itemId = parseInt(val);
    }

    connectedCallback() {
        arrive(this);
        const root = this.shadowRoot!;
        root.addEventListener('pointermove', this.onChartMove as EventListener);
        root.addEventListener('pointerdown', this.onChartMove as EventListener);
        root.addEventListener('pointerout', this.onChartLeave);
        this._unkeys = bindChartKeys(root, {
            chart: () => { const c = historyChart(this._config, this._reading?.history, this.shape()); return c && shaped(c, this.shape()); },
            at: () => this._hover,
            point: (_key, fraction) => this.pointAt(fraction),
            leave: () => { this._hover = null; },
        });
        this._resize = new ResizeObserver(() => {
            const size = tileSize(this);
            if (size.w === this._size.w && size.h === this._size.h) return;
            this._size = size;
            this.draw();
        });
        this._resize.observe(this);
        this.draw();
        this.takeContent();
        this._unsubs = [boardOf(this).subscribe(() => this.takeContent()), i18n.subscribe(() => this.draw())];
        this._tick = setInterval(whenVisible(() => this.tick()), TICK_MS);
    }

    disconnectedCallback() {
        this._unkeys?.();
        this._unkeys = undefined;
        const root = this.shadowRoot!;
        root.removeEventListener('pointermove', this.onChartMove as EventListener);
        root.removeEventListener('pointerdown', this.onChartMove as EventListener);
        root.removeEventListener('pointerout', this.onChartLeave);
        this._resize?.disconnect();
        this._unsubs.forEach(u => u());
        this._unsubs = [];
        clearInterval(this._timer);
        this._timer = undefined;
        clearInterval(this._tick);
    }

    /* ------------------------------------------------------------ reading */

    private takeContent() {
        // The server asks with what it has stored. While these settings are being saved that is still the old
        // content, so the notice that ends the save is the one that asks.
        if (!this._itemId || boardOf(this).isSavingContent(this._itemId)) return;
        const item = boardOf(this).getState().items.find(i => i.id === this._itemId);
        if (!item?.content) return;
        let config: any;
        try {
            config = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
        } catch { return; }
        if (config?.widgetId !== 'api') return;
        this._config = config;
        const key = fetchKey(config);
        const changed = key !== this._fetchKey;
        if (changed) {
            // Another request: what was read does not answer it.
            this._fetchKey = key;
            this._reading = null;
            this._failures = 0;
            this._historyHour = 0;
            this._hover = null;
        }
        // Back on the board after a move, its timer was stopped on the way out.
        if (changed || this._timer === undefined) this.start();
        this.draw();
    }

    private start() {
        clearInterval(this._timer);
        const sec = Math.max(MIN_REFRESH_SEC, Number(this._config.refreshSec) || 60);
        this._timer = setInterval(whenVisible(() => this.load()), sec * 1000);
        void this.load();
    }

    private async load() {
        const shared = this._config.shared;
        if (!shared && apiMissing(this._config, WORDS) !== null) return;
        const key = this._fetchKey;
        const hour = Math.floor(Date.now() / 3600_000);
        const history = !!chartedOf(this._config) && (hour !== this._historyHour || (this._reading?.history?.length ?? 0) < 2);
        let reply: Reply;
        try {
            reply = shared ? await readShared<Reply>(this, this._itemId, { history }) : await retryOnRateLimit(() => apiService.post<Reply>(`/api/widget/${this._itemId}/api-fetch`, { paths: pathsOf(this._config), ...(history ? { history } : {}) }));
        } catch {
            reply = { ok: false };
        }
        // The settings changed while it was out: this answer is for the old ones.
        if (key !== this._fetchKey) return;
        if (reply.ok) {
            this._failures = 0;
            this._reading = { values: reply.values || {}, at: Date.now(), history: reply.history ?? this._reading?.history };
            if (reply.history) this._historyHour = hour;
        } else {
            this._failures++;
            this._error = reply.error || '';
            this._code = reply.status_code || 0;
        }
        this.draw();
    }

    /* ------------------------------------------------------------ drawing */

    private frame(): ApiFrame {
        return { ...this._size, now: Date.now(), stale: this._failures > 0, shape: this.shape() };
    }

    private shape(): Shape { return this._tried ?? readLook(this._config); }

    /** The tile as it would be with another look, for the settings to show before it is saved. */
    drawnWith(shape: Shape, draft?: object, size?: { w: number; h: number }): string {
        const saved = this._config, savedSize = this._size;
        if (size) this._size = size;
        // What was read answers the saved request: settings that ask for something else show once they are saved.
        if (draft && fetchKey(draft as typeof saved) === fetchKey(saved)) this._config = draft as typeof saved;
        this._tried = shape;
        try { return this.body(); } finally { this._tried = null; this._config = saved; this._size = savedSize; }
    }

    private body(): string {
        const loading = () => stateHtml({ title: '', text: i18n.t('general.loading'), error: false });
        // Not read yet: its settings are on their way, or being saved.
        if (!this._config.widgetId) return loading();
        const missing = this._config.shared ? null : apiMissing(this._config, WORDS);
        if (missing !== null) return missing;
        // One lost reading keeps the last one on screen; a credential that will not go is said at once.
        if (this._failures >= DOWN_AFTER || (this._failures > 0 && (!this._reading || this._error === 'secret_again'))) {
            return apiFailed(this._error, this._code, WORDS, this._reading?.at ?? 0, Date.now());
        }
        return this._reading ? apiHtml(this._config, this._reading, this.frame(), WORDS) : loading();
    }

    private draw() {
        const root = this.shadowRoot?.querySelector('.root');
        if (!root) return;
        const html = this.body();
        // Written only when it changed: a reading that says the same leaves the tile, and a scrolled list, alone.
        if (html === this._html) return;
        this._html = html;
        const top = root.querySelector('.rows')?.scrollTop ?? 0;
        const chart = focusedChart(this.shadowRoot!);
        root.innerHTML = html;
        refocusChart(this.shadowRoot!, chart);
        const rows = top ? root.querySelector('.rows') : null;
        if (rows) rows.scrollTop = top;
        if (this._hover !== null) this.pointAt(this._hover);
    }

    /** Counts again the time in the foot, and leaves the rest of the tile as it is. */
    private tick() {
        const st = this.shadowRoot?.querySelector('.foot .st');
        if (st && this._reading) st.textContent = footText(this._reading, this.frame(), WORDS);
    }

    /* ----------------------------------------------------------- pointing */

    private pointAt(fraction: number) {
        const chart = historyChart(this._config, this._reading?.history);
        this._hover = chart && pointAtChart(this.shadowRoot!, shaped(chart, this.shape()), fraction, WORDS) ? fraction : null;
    }

    private readonly onChartMove = (ev: PointerEvent) => {
        const at = chartUnder(ev);
        if (at) this.pointAt(at.fraction);
    };

    private readonly onChartLeave = (ev: Event) => {
        if (leaveChart(ev)) this._hover = null;
    };
}

if (!customElements.get('widget-api')) {
    customElements.define('widget-api', ApiWidget);
}
