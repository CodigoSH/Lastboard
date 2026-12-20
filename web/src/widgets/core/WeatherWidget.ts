import { i18n } from '../../services/i18n';
import { shortSpan } from '../../services/serviceWidgets';
import { dashboardStore } from '../../store/dashboardStore';
import { userStore } from '../../store/userStore';
import { chosenPlace, onPlaceChosen, weatherPlaces } from '../../services/weatherPlaces';
import { stateHtml } from '../service/serviceView.template';
import { BLOCK_HOST_CSS, BLOCKS_CSS } from '../shell/blocks';
import { bindChartKeys, chartUnder, focusedChart, leaveChart, pointAtChart, refocusChart } from '../shell/chartPointer';
import { clipRect, CONTROLS_CSS, raiseTile, sideShift } from '../shell/controls';
import { tileSize } from '../shell/tileSize';
import { FORECAST_FIELDS, readAir, readForecast, weatherShows, type Air, type Forecast, type WeatherFrame, type WeatherSettings } from './weatherView';
import { viewChart, weatherViewHtml, type WeatherWords } from './weatherViews';
import { WEATHER_CSS } from './weatherViews.css';
import type { Shape } from '../shell/figure';
import { readLook } from '../../services/widgetLook';
import { shaped } from '../service/serviceView.template';

/** How often the weather is asked for. */
const REFRESH_MS = 15 * 60 * 1000;
/** An answer is another widget's too for this long: a little less than the refresh, or every other one would be skipped. */
const FRESH_MS = REFRESH_MS - 60 * 1000;
const RETRY_MS = 3000;
const RETRIES = 2;
/** Gap between a forecast day and its tooltip — must match `.fc-tooltip` in CSS. */
const TOOLTIP_GAP = 8;

interface WeatherConfig extends WeatherSettings { widgetId: string; latitude: number; longitude: number }

interface Reading { forecast: Forecast; at: number }
const cache = new Map<string, Reading>();
const airCache = new Map<string, { air: Air | null; at: number }>();

async function fetchForecast(lat: number, lon: number): Promise<Reading> {
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < FRESH_MS) return cached;

    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`
        + `&current=${FORECAST_FIELDS.current}&hourly=${FORECAST_FIELDS.hourly}&daily=${FORECAST_FIELDS.daily}`
        + '&timezone=auto&forecast_days=7';
    const res = await fetch(url);
    if (!res.ok) throw new Error('Weather API error');
    const forecast = readForecast(await res.json());
    if (!forecast) throw new Error('Weather API answered without a reading');
    const reading = { forecast, at: Date.now() };
    cache.set(key, reading);
    return reading;
}

/** The air, asked of the same service at another address, only by a widget that shows it. A failure leaves it out. */
async function fetchAir(lat: number, lon: number): Promise<Air | null> {
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const cached = airCache.get(key);
    if (cached && Date.now() - cached.at < FRESH_MS) return cached.air;
    try {
        const res = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=european_aqi,us_aqi&timezone=auto`);
        const air = res.ok ? readAir(await res.json()) : null;
        airCache.set(key, { air, at: Date.now() });
        return air;
    } catch {
        return null;
    }
}

/** The words of the board's language. The place's own times are written as UTC (see weatherView), so they are read as UTC. */
const WORDS: WeatherWords = {
    t: (key, params) => i18n.t(key, params),
    num: (v, decimals = 0) => i18n.formatNumber(v, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
    clock: ms => i18n.formatDateTime(ms, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }),
    day: ms => i18n.formatDateTime(ms, { weekday: 'short', timeZone: 'UTC' }),
    date: ms => i18n.formatDateTime(ms, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }),
    hour: ms => i18n.formatDateTime(ms, { hour: 'numeric', timeZone: 'UTC' }),
    span: shortSpan,
};

class WeatherWidget extends HTMLElement {
    private _config: WeatherConfig = { widgetId: 'weather', latitude: 0, longitude: 0 };
    private _key = '';
    private _itemId = 0;
    private _reading: Reading | null = null;
    private _failed = false;
    private _retry: number | undefined;
    private _timer: number | undefined;
    private _html = '';
    /** What the settings window is trying on, while it asks for a drawing of it. */
    private _tried: Shape | null = null;
    private _size = { w: 3, h: 2 };
    /** Where the pointer is along the chart, so a new reading keeps the tip it had. */
    private _hover: number | null = null;
    private _unkeys?: () => void;
    private _resize: ResizeObserver | undefined;
    private _unsubs: (() => void)[] = [];

    static get observedAttributes() { return ['item-id']; }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.shadowRoot!.innerHTML = `<style>${CSS}${WEATHER_CSS}</style><div class="root"></div>`;
    }

    attributeChangedCallback(name: string, _old: string, val: string) {
        if (name === 'item-id') this._itemId = parseInt(val) || 0;
    }

    connectedCallback() {
        const root = this.shadowRoot!;
        root.addEventListener('pointerover', this.onPointerOver);
        root.addEventListener('pointermove', this.onChartMove as EventListener);
        root.addEventListener('pointerdown', this.onChartMove as EventListener);
        root.addEventListener('pointerout', this.onPointerOut);
        this._unkeys = bindChartKeys(root, {
            chart: () => this.chart(),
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
        this._key = '';
        this.takeContent();
        this._unsubs = [
            dashboardStore.subscribe(() => this.takeContent()),
            i18n.subscribe(() => this.draw()),
            userStore.subscribe(() => this.draw()),
            onPlaceChosen(id => { if (id === this._itemId) this.takeContent(); }),
        ];
        this._timer = window.setInterval(() => void this.load(), REFRESH_MS);
        // The curve draws itself as the tile arrives, and not at every reading after.
        this.toggleAttribute('data-enter', true);
        this._entered = setTimeout(() => this.toggleAttribute('data-enter', false), 1800);
    }

    private _entered: ReturnType<typeof setTimeout> | undefined;

    disconnectedCallback() {
        clearTimeout(this._entered);
        this._unkeys?.();
        this._unkeys = undefined;
        const root = this.shadowRoot!;
        root.removeEventListener('pointerover', this.onPointerOver);
        root.removeEventListener('pointermove', this.onChartMove as EventListener);
        root.removeEventListener('pointerdown', this.onChartMove as EventListener);
        root.removeEventListener('pointerout', this.onPointerOut);
        this._resize?.disconnect();
        this._unsubs.forEach(u => u());
        this._unsubs = [];
        window.clearInterval(this._timer);
        window.clearTimeout(this._retry);
        this._retry = undefined;
        raiseTile(this, false);
    }

    /* ------------------------------------------------------------ reading */

    private takeContent() {
        const item = dashboardStore.getState().items.find(i => i.id === this._itemId);
        let config: WeatherConfig;
        try {
            config = typeof item?.content === 'string' ? JSON.parse(item.content) : item?.content as any;
        } catch { return; }
        const airWas = weatherShows(this._config, 'air');
        if (config?.widgetId === 'weather') this._config = this.atChosenPlace(config);
        const key = `${this._config.latitude},${this._config.longitude}`;
        // The air turned on is read now, not at the next refresh.
        if (key === this._key && !airWas && weatherShows(this._config, 'air')) void this.load();
        if (key !== this._key) {
            // Another place: what was read is not its weather.
            if (this._key) this._reading = null;
            this._key = key;
            void this.load();
        }
        this.draw();
    }

    /** The widget with the place this browser has chosen in the place of its first. */
    private atChosenPlace(config: WeatherConfig): WeatherConfig {
        const places = weatherPlaces(config);
        if (places.length < 2) return config;
        const at = places[chosenPlace(this._itemId, places.length)];
        return { ...config, city: at.city, latitude: at.latitude, longitude: at.longitude };
    }

    private hasPlace(): boolean {
        return !!(this._config.latitude || this._config.longitude);
    }

    private async load(tries = 0) {
        window.clearTimeout(this._retry);
        this._retry = undefined;
        if (!this.hasPlace()) return;
        const key = this._key;
        try {
            const reading = await fetchForecast(this._config.latitude, this._config.longitude);
            const air = weatherShows(this._config, 'air') ? await fetchAir(this._config.latitude, this._config.longitude) : null;
            // The place changed while it was out: this answer is the other one's.
            if (key !== this._key) return;
            this._reading = air ? { ...reading, forecast: { ...reading.forecast, air } } : reading;
            this._failed = false;
        } catch {
            if (key !== this._key || !this.isConnected) return;
            if (tries < RETRIES) {
                this._retry = window.setTimeout(() => void this.load(tries + 1), RETRY_MS);
                return;
            }
            this._failed = true;
        }
        this.draw();
    }

    /* ------------------------------------------------------------ drawing */

    private frame(): WeatherFrame {
        return {
            ...this._size,
            now: Date.now(),
            imperial: userStore.getUser()?.preferences?.unit_system === 'imperial',
            units: this._config.units,
            staleSince: this._failed ? this._reading?.at : undefined,
            shape: this.shape(),
        };
    }

    private shape(): Shape { return this._tried ?? readLook(this._config); }

    /** The tile as it would be with another look, for the settings to show before it is saved. */
    drawnWith(shape: Shape, draft?: object, size?: { w: number; h: number }): string {
        const saved = this._config, savedSize = this._size;
        if (size) this._size = size;
        // What was read is the saved place's weather: another place shows once it is saved.
        if (draft) this._config = { ...draft as typeof saved, city: saved.city, latitude: saved.latitude, longitude: saved.longitude };
        this._tried = shape;
        try { return this.body(); } finally { this._tried = null; this._config = saved; this._size = savedSize; }
    }

    private body(): string {
        if (!this.hasPlace()) return stateHtml({ title: i18n.t('widget.weather.no_location'), text: '', error: false });
        if (this._reading) return weatherViewHtml(this._reading.forecast, this._config, this.frame(), WORDS, `w${this._itemId}`);
        if (this._failed) return stateHtml({ title: i18n.t('widget.service.down_title'), text: i18n.t('widget.service.down_retry'), error: true });
        return stateHtml({ title: '', text: i18n.t('general.loading'), error: false });
    }

    private draw() {
        const root = this.shadowRoot?.querySelector('.root');
        if (!root) return;
        const html = this.body();
        if (html === this._html) return;
        this._html = html;
        const chart = focusedChart(this.shadowRoot!);
        root.innerHTML = html;
        refocusChart(this.shadowRoot!, chart);
        if (this._hover !== null) this.pointAt(this._hover);
    }

    /* ----------------------------------------------------------- pointing */

    /** The chart the pointer and the keys read in the view on screen. */
    private chart() {
        const c = this._reading && viewChart(this._reading.forecast, this._config, this.frame());
        // Only the hours are drawn the way the look chooses; the other curves are always lines.
        return c && c.key === 'hours' ? shaped(c, this.shape()) : c;
    }

    private pointAt(fraction: number) {
        const chart = this.chart();
        this._hover = chart && pointAtChart(this.shadowRoot!, chart, fraction, WORDS) ? fraction : null;
    }

    private readonly onChartMove = (ev: PointerEvent) => {
        const at = chartUnder(ev);
        if (at) this.pointAt(at.fraction);
    };

    private readonly onPointerOut = (ev: Event) => {
        if (leaveChart(ev)) this._hover = null;
        const next = (ev as PointerEvent).relatedTarget as Element | null;
        if ((ev.target as Element | null)?.closest?.('.day') && !next?.closest?.('.day')) raiseTile(this, false);
    };

    /**
     * Puts a day's tooltip where it can be read: under the day when there is no room above it, and moved aside when
     * the board would cut one of its sides.
     */
    private readonly onPointerOver = (ev: Event) => {
        const day = (ev.target as HTMLElement | null)?.closest?.('.day') as HTMLElement | null;
        const tip = day?.querySelector('.fc-tooltip') as HTMLElement | null;
        if (!day || !tip) return;
        // Measured as it starts, above and centred; :hover may not have shown it yet.
        tip.classList.remove('below');
        tip.style.removeProperty('--shift');
        tip.style.display = 'block';
        const box = tip.getBoundingClientRect();
        tip.style.display = '';
        const clip = clipRect(this);
        const over = day.getBoundingClientRect();
        const above = over.top - clip.top;
        const below = clip.bottom - over.bottom;
        tip.classList.toggle('below', above < box.height + TOOLTIP_GAP && below > above);
        tip.style.setProperty('--shift', `${sideShift(box, clip)}px`);
        raiseTile(this, true);
    };
}

const CSS = `
${BLOCK_HOST_CSS}
${BLOCKS_CSS}
${CONTROLS_CSS}
/* A day's tooltip leaves the tile. */
.w { overflow: visible; user-select: none; }
.sky { display: block; width: 18px; height: 18px; margin: 0 auto; flex: none; }
.sky svg { display: block; width: 100%; height: 100%; }
.sky.now { width: 30px; height: 30px; margin: 0; align-self: center; color: var(--accent); }
/* Two figures of one number each are wider than one, and take the room the others leave. */
.kpi.pair { flex-grow: 1.6; }
.foot .hl { flex: none; color: var(--text-main); }

/* Each day a row: its lowest and highest on one scale for the whole week. */
.rngs { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: space-around; padding: 4px 0; }
.rng.day { display: grid; grid-template-columns: minmax(3em, 4.5em) 16px 2.4em minmax(30px, 1fr) 2.4em; align-items: center; gap: 8px; padding: 1px 14px; text-align: start; flex-direction: row; line-height: 1.3; }
.rng .sky { width: 16px; height: 16px; margin: 0; }
.rng > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: capitalize; }
.rng > b { font-weight: 600; color: var(--text-main); text-align: end; font-variant-numeric: tabular-nums; }
.rng > s { text-decoration: none; text-align: end; font-variant-numeric: tabular-nums; }
.rng > u { position: relative; height: 5px; border-radius: 3px; background: var(--track); text-decoration: none; }
.rng > u i { position: absolute; inset-block: 0; inset-inline-start: var(--a); inset-inline-end: var(--b); border-radius: 3px; background: var(--accent); min-width: 5px; }
.rng:hover { background: rgba(var(--accent-rgb), .07); }

.days { display: flex; gap: 6px; padding: 8px 14px; align-items: center; }
.w > .kpis + .days { flex: 1; }
.day { flex: 1; min-width: 0; text-align: center; font-size: calc(11px * var(--fs, 1)); line-height: 1.2; color: var(--text-dim); display: flex; flex-direction: column; gap: 4px; position: relative; cursor: default; }
.day > b { color: var(--text-main); font-size: calc(12.5px * var(--fs, 1)); font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.day > b small { font-size: calc(11px * var(--fs, 1)); font-weight: 500; color: var(--text-dim); }

/* ── Forecast tooltip ── */
.fc-tooltip {
    display: none;
    position: absolute;
    bottom: calc(100% + 8px);
    left: 50%;
    transform: translateX(calc(-50% + var(--shift, 0px)));
    background: var(--surface-solid);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lg, 0 10px 25px rgba(0,0,0,.15));
    padding: 12px 14px;
    /* As wide as its date, which is said on one line. */
    width: max-content;
    min-width: 180px;
    max-width: 300px;
    z-index: 100;
    pointer-events: none;
}
.fc-tooltip::after {
    content: '';
    position: absolute;
    top: 100%;
    left: calc(50% - var(--shift, 0px));
    transform: translateX(-50%);
    border: 6px solid transparent;
    border-top-color: var(--border);
}
/* Flipped below the day when there is no room above (widget near the top of
   the dashboard, where the top bar would otherwise cut the tooltip off) */
.fc-tooltip.below {
    bottom: auto;
    top: calc(100% + 8px);
}
.fc-tooltip.below::after {
    top: auto;
    bottom: 100%;
    border-top-color: transparent;
    border-bottom-color: var(--border);
}
.day:hover > .fc-tooltip {
    display: block;
}
.day:hover {
    z-index: 101;
}
.tt-date {
    font-size: calc(12px * var(--fs, 1));
    font-weight: 600;
    color: var(--text-main);
    margin-bottom: 6px;
    white-space: nowrap;
}
.tt-desc {
    font-size: calc(11px * var(--fs, 1));
    color: var(--text-dim);
    margin-bottom: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--border);
}
.fc-tooltip .tt-row {
    display: flex;
    justify-content: space-between;
    font-size: calc(11px * var(--fs, 1));
    padding: 2px 0;
    color: var(--text-main);
}
.tt-label {
    color: var(--text-dim);
    margin-inline-end: 12px;
}
`;

customElements.define('widget-weather', WeatherWidget);
