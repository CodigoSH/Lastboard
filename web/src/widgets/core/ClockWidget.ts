import { i18n } from '../../services/i18n';
import { dashboardStore } from '../../store/dashboardStore';
import { stateHtml } from '../service/serviceView.template';
import { BLOCK_HOST_CSS, BLOCKS_CSS } from '../shell/blocks';
import { CONTROLS_CSS } from '../shell/controls';
import { tileSize } from '../shell/tileSize';
import { readLook } from '../../services/widgetLook';
import type { Shape } from '../shell/figure';
import { type ClockSettings } from './clockView';
import { clockFaceHtml, clockViewHtml, placeKey, placesWanted, secondsGone, type Place } from './clockViews';
import { CLOCK_VIEWS_CSS } from './clockViews.css';
import { cityPlace } from '../../services/cityGeocoder';

/** Where the cities of clocks saved without it are, found out once a visit and shared by every clock. */
const places = new Map<string, Place>();
const asked = new Set<string>();
const PLACE_RETRY_MS = 10 * 60_000;

/** The time in a city, with what the size of its tile has room for around it. */
class ClockWidget extends HTMLElement {
    private _itemId = 0;
    private _config: ClockSettings = {};
    private _view = '';
    private _content: unknown;
    private _size = { w: 2, h: 1 };
    private _html = '';
    private _time = '';
    private _timer: number | undefined;
    private _resize: ResizeObserver | undefined;
    private _unsubs: (() => void)[] = [];

    static get observedAttributes() { return ['item-id']; }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.shadowRoot!.innerHTML = `<style>${CSS}</style><div class="root"></div>`;
    }

    attributeChangedCallback(name: string, _old: string, value: string) {
        if (name !== 'item-id') return;
        this._itemId = parseInt(value) || 0;
        this.takeContent();
    }

    connectedCallback() {
        this.takeContent();
        this.draw();
        this._timer = window.setInterval(() => this.draw(), 1000);
        this._resize = new ResizeObserver(() => {
            this._size = tileSize(this);
            this.draw();
        });
        this._resize.observe(this);
        this._unsubs = [
            dashboardStore.subscribe(() => { if (this.takeContent()) this.draw(); }),
            i18n.subscribe(() => this.draw()),
        ];
    }

    disconnectedCallback() {
        window.clearInterval(this._timer);
        this._resize?.disconnect();
        this._unsubs.forEach(u => u());
        this._unsubs = [];
    }

    /** Reads the settings from the board; false when they are the ones it has. */
    private takeContent(): boolean {
        const content = dashboardStore.getState().items.find(i => i.id === this._itemId)?.content;
        if (!content || content === this._content) return false;
        try {
            const data = typeof content === 'string' ? JSON.parse(content) : content;
            if (data?.widgetId !== 'clock') return false;
            this._content = content;
            this._config = data;
            this._view = readLook(data).view;
            return true;
        } catch { return false; }
    }

    /** The tile but what changes every second; drawn from the minute, so it is written again once a minute at most. */
    private body(now: number, view: string): string {
        if (!this._config.city) return stateHtml({ title: i18n.t('widget.clock.no_location'), text: '', error: false });
        this.findPlaces(view);
        const minute = Math.floor(now / 60_000) * 60_000;
        return clockViewHtml(this._config, { ...this._size, now: minute, locale: i18n.getLocale().code, t: key => i18n.t(key), view, places });
    }

    /** Looks up where the cities the view needs are, when they were never saved with the clock, and draws again. */
    private findPlaces(view: string) {
        for (const p of placesWanted(this._config, view)) {
            const key = placeKey(p.city, p.timezone);
            if (asked.has(key)) continue;
            asked.add(key);
            void cityPlace(p.city, p.timezone, i18n.getLocale().code).then(found => {
                if (!found) {
                    // Offline, or no such city: asked again later, not at every draw.
                    setTimeout(() => asked.delete(key), PLACE_RETRY_MS);
                    return;
                }
                places.set(key, found);
                this._html = '';
                this.draw();
            });
        }
    }

    private get faceId() { return `c${this._itemId}`; }

    /** The tile as it would be with another look, its face already drawn, for the settings to show before it is saved. */
    drawnWith(shape: Shape, draft?: object, size?: { w: number; h: number }): string {
        const saved = this._config, savedSize = this._size;
        if (draft) this._config = draft as typeof saved;
        if (size) this._size = size;
        try { return this.drawnNow(shape); } finally { this._config = saved; this._size = savedSize; }
    }

    private drawnNow(shape: Shape): string {
        const now = Date.now();
        const view = shape.view ?? '';
        const html = this.body(now, view);
        return html.replace(/(<div class="big[^"]*"[^>]*>)(<\/div>)/, (_m, open, close) => open + clockFaceHtml(now, this._config, i18n.getLocale().code, view, `${this.faceId}p`) + close)
            .replace('<div class="csec"><i>', `<div class="csec"><i style="width:${secondsGone(now, this._config.timezone).toFixed(1)}%">`);
    }

    /** Runs every second, and touches only what has changed: the time, and once a minute or less the rest. */
    private draw() {
        const root = this.shadowRoot!.querySelector('.root');
        if (!root) return;
        const now = Date.now();
        const locale = i18n.getLocale().code;
        // Kept on the node that outlives each redraw, so the dots keep their beat.
        root.classList.toggle('blink-off', Math.floor(now / 1000) % 2 === 1);
        const html = this.body(now, this._view);
        if (html !== this._html) {
            this._html = html;
            this._time = '';
            root.innerHTML = html;
        }
        const line = root.querySelector<HTMLElement>('.csec i');
        if (line) line.style.width = `${secondsGone(now, this._config.timezone).toFixed(1)}%`;
        const big = root.querySelector('.big');
        if (!big) return;
        const time = clockFaceHtml(now, this._config, locale, this._view, this.faceId);
        if (time === this._time) return;
        this._time = time;
        big.innerHTML = time;
    }
}

const CSS = `
${BLOCK_HOST_CSS}
${BLOCKS_CSS}
${CONTROLS_CSS}
${CLOCK_VIEWS_CSS}
.w { user-select: none; }
/* The time grows with the room it has, across and down. */
.ctr { flex: 1; min-width: 0; min-height: 0; container-type: size; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 12px; text-align: center; overflow: hidden; }
/* With no foot under it, off the edge of the tile: on its own or beside the other zones. */
.w > .ctr, .w > .cols:last-child > .ctr { padding-bottom: 8px; }
.big { margin-block: max(5px, 3cqh); font-size: calc(clamp(22px, min(19cqw, 40cqh), 120px) * var(--fs, 1)); font-weight: 650; letter-spacing: -.03em; font-variant-numeric: tabular-nums; line-height: 1; white-space: nowrap; }
.big small { font-size: .41em; color: var(--text-dim); font-weight: 500; margin-inline-start: .18em; letter-spacing: 0; }
.big .tc { color: var(--accent); }
.big small.sec { margin-inline-start: .06em; }
.big small.sec + small.sec { margin-inline-start: 0; }
.sub { flex: none; max-width: 100%; font: 400 calc(clamp(10px, min(4.4cqw, 9cqh), 17px) * var(--fs, 1))/1.15 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim); }
.sub.city { color: var(--text-main); }
.one .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: .04em; }
.beside { grid-template-columns: 1.1fr 1fr; }
.beside .zones { align-self: center; }
.zones li { align-items: center; gap: 2px 10px; }
.zones .zc { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.zones li b { font-size: calc(13px * var(--fs, 1)); color: var(--text-main); }
.zones.full li { padding: 6px 0; }
.zones.full li + li { border-top: 1px solid color-mix(in srgb, var(--border) 55%, transparent); }
.zones.full .zc { font-weight: 550; }
.zones.full li b { font-size: calc(16px * var(--fs, 1)); font-weight: 550; letter-spacing: -.02em; }
.zones:not(.full) li > span:first-child { display: flex; align-items: center; gap: 7px; }
.foot .sun { display: inline-flex; align-items: center; gap: 5px; flex: none; }

/* A face with hands: the room the city and the date leave, round whatever the tile. It grows from nothing,
   so the lines around it keep theirs. */
.big.analog { flex: 1 1 0; min-height: 0; max-height: min(260px, 92cqw); max-width: 100%; aspect-ratio: 1; margin-block: max(4px, 2cqh); font-size: 0; }
.face { display: block; width: 100%; height: 100%; overflow: visible; }
.face .rim { stroke: var(--card-border); stroke-width: .8; }
.face .tk { stroke: var(--text-dim); stroke-width: .5; stroke-linecap: round; opacity: .6; }
.face .tk.q { stroke: var(--text-main); stroke-width: 1.6; opacity: 1; }
.face .dt { fill: var(--text-dim); }
.face .fnum { font: 300 8.5px var(--font-sans); fill: var(--text-main); }
.face .hands { filter: drop-shadow(0 1.2px 1.2px rgba(0, 0, 0, .35)); }
.face :is(.hh, .mh, .sh) { stroke-linecap: round; }
.face :is(.hh, .mh) { stroke: var(--text-main); }
.face .hh { stroke-width: 3.2; } .face .mh { stroke-width: 2; }
.face .sh { stroke: var(--accent); stroke-width: .9; }
.face .pin { fill: var(--accent); }
.face .pin2 { fill: var(--face-lo); }
/* The hours over the minutes. */
.big.stacked { display: flex; flex-direction: column; align-items: center; font-size: calc(clamp(24px, min(30cqw, 33cqh), 150px) * var(--fs, 1)); line-height: .92; letter-spacing: -.04em; }
.big.stacked b { position: relative; font-weight: 650; }
.big.stacked b.acc { color: var(--accent); }
.big.stacked b small { position: absolute; inset-inline-start: 100%; bottom: .2em; margin-inline-start: .12em; font-size: .3em; letter-spacing: 0; }
/* The day of the month leads. */
.big.date { display: flex; flex-direction: column; align-items: center; gap: .06em; font-size: calc(clamp(26px, min(30cqw, 42cqh), 140px) * var(--fs, 1)); line-height: 1; white-space: normal; letter-spacing: 0; }
.big.date i { font: 600 max(10px, .16em)/1 var(--font-mono); letter-spacing: .1em; text-transform: uppercase; color: var(--accent-text); font-style: normal; }
.big.date b { font-weight: 650; letter-spacing: -.04em; }
.big.date span { font-size: max(11px, .19em); font-weight: 400; color: var(--text-dim); }
.one .big:is(.analog, .date) + .sub, .one .sub.city:has(+ .big:is(.analog, .stacked, .date)) { display: none; }
/* The letters its owner chose for the figures, over each view's own. */
.big:not(.analog, .day, .cdn, .stacked, .date), .big.stacked b, .big.date b { font-family: var(--fig-font, inherit); font-weight: var(--fig-weight, 650); }
.big.day, .cdn b { font-family: var(--fig-font, var(--font-sans)); font-weight: var(--fig-weight, 200); }
`;

customElements.define('widget-clock', ClockWidget);
