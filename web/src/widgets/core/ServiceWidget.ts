import { dashboardStore } from '../../store/dashboardStore';
import { userStore } from '../../store/userStore';
import { i18n } from '../../services/i18n';
import { accessAllows } from '../../services/access';
import { whenVisible } from '../../services/whenVisible';
import { eventBus, EVENTS } from '../../services/EventBus';
import { actOnService, readService, serviceSchema, shortSpan } from '../../services/serviceWidgets';
import type { Action, Schema, ServiceContent, ServiceReply, View } from '../service/serviceTypes';
import {
    bodyHtml, chartPointAt, chartTipHtml, Frame, needsConfirm, MORE, reasonKey, stateFor, stateHtml, visibleActions, Words,
} from '../service/serviceView.template';
import { CONTROLS_CSS, placeOverButton, raiseTile } from '../shell/controls';

/** One unanswered reading is a hiccup; this many in a row is a service that is down. */
const DOWN_AFTER = 2;
/** Errors that asking again will not change: they are said at once. */
const FINAL = new Set(['auth_rejected', 'auth_required', 'secret_again', 'invalid_url', 'local_network', 'unsupported']);

const dayFormats = new Map<string, Intl.DateTimeFormat>();
function dayName(ms: number): string {
    const lang = i18n.getLocale().code;
    let f = dayFormats.get(lang);
    if (!f) {
        f = new Intl.DateTimeFormat(lang, { weekday: 'short' });
        dayFormats.set(lang, f);
    }
    return f.format(ms);
}

/** The words of the board's language, as the pure template takes them. */
const WORDS: Words = {
    t: (key, params) => i18n.t(key, params),
    num: (v, decimals = 0) => i18n.formatNumber(v, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
    clock: ms => i18n.formatDateTime(ms, { hour: '2-digit', minute: '2-digit' }),
    day: dayName,
    date: ms => i18n.formatDateTime(ms, { weekday: 'short', day: 'numeric', month: 'short' }),
    span: shortSpan,
};

const cssEscape = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));

/**
 * The service widget: one service's figures, chart, lists and state, and its
 * buttons. What it shows comes from the server, by widget id; which service,
 * where and with which credential never reach this file.
 */
class ServiceWidget extends HTMLElement {
    private _itemId = 0;
    private _content: ServiceContent = { widgetId: 'service' };
    private _key = '';
    private _schema: Schema | undefined;
    private _view: View | null = null;
    private _lastAt = 0;
    private _failures = 0;
    private _error = '';
    private _loading = true;
    private _open: string | null = null;
    private _busy: { action: string; since: number } | null = null;
    /** Where the pointer is over a chart, as a fraction of its width, so a new reading keeps the tip it had. */
    private _hover: { chart: string; fraction: number } | null = null;
    private _busyTimer: number | undefined;
    private _timer: number | undefined;
    private _reading = false;
    /** A reading was asked for while one was out (after an action): it is made once that one is in. */
    private _again = false;
    /** An action is being decided or done: another click is not another action. */
    private _acting = false;
    /** The list of services could not be had: said, and asked again, not taken for a widget to set up. */
    private _schemaFailed = false;
    private _retry: number | undefined;
    private _html = '';
    private _size = { w: 3, h: 2 };
    private _resize: ResizeObserver | undefined;
    private _unsubs: (() => void)[] = [];

    static get observedAttributes() { return ['item-id']; }

    attributeChangedCallback(name: string, _old: string, value: string) {
        if (name === 'item-id') this._itemId = parseInt(value) || 0;
    }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.shadowRoot!.innerHTML = `<style>${STYLE}</style><div class="root"></div>`;
    }

    connectedCallback() {
        this.shadowRoot!.addEventListener('click', this.onClick);
        this.shadowRoot!.addEventListener('pointermove', this.onChartMove as EventListener);
        this.shadowRoot!.addEventListener('pointerdown', this.onChartMove as EventListener);
        this.shadowRoot!.addEventListener('pointerout', this.onChartLeave);
        document.addEventListener('pointerdown', this.onOutside, true);
        document.addEventListener('keydown', this.onKey);
        this._resize = new ResizeObserver(() => this.measure());
        this._resize.observe(this);

        // A widget that appears while its settings are being saved reads them once they are: the
        // server reads what it has stored, and the store tells when that has happened.
        if (!(this._itemId && dashboardStore.isSavingContent(this._itemId))) this.takeContent();
        this._unsubs.push(dashboardStore.subscribe(() => {
            // The server reads what it has stored: new settings count once they are saved.
            if (this._itemId && !dashboardStore.isSavingContent(this._itemId)) this.takeContent();
        }));
        this._unsubs.push(i18n.subscribe(() => { this._html = ''; this.draw(); }));
        this._unsubs.push(userStore.subscribe(() => this.draw()));
    }

    disconnectedCallback() {
        this.shadowRoot!.removeEventListener('click', this.onClick);
        this.shadowRoot!.removeEventListener('pointermove', this.onChartMove as EventListener);
        this.shadowRoot!.removeEventListener('pointerdown', this.onChartMove as EventListener);
        this.shadowRoot!.removeEventListener('pointerout', this.onChartLeave);
        document.removeEventListener('pointerdown', this.onOutside, true);
        document.removeEventListener('keydown', this.onKey);
        this._resize?.disconnect();
        this._unsubs.forEach(u => u());
        this._unsubs = [];
        this.stop();
        this.stopBusyTimer();
        window.clearTimeout(this._retry);
        this._retry = undefined;
        raiseTile(this, false);
    }

    /* ------------------------------------------------------------ settings */

    private takeContent() {
        const item = dashboardStore.getState().items.find(i => i.id === this._itemId);
        if (!item?.content) return;
        let c: ServiceContent;
        try {
            c = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
        } catch { return; }
        if (c?.widgetId !== 'service') return;
        const key = JSON.stringify([c.service, c.url, c.values, c.show, c.interval]);
        this._content = c;
        if (key === this._key) {
            // Back on the board (a move, a re-render) with the same settings: its timer was stopped
            // on the way out, and the reading it has is as old as the time it was away.
            if (this._schema && c.url) this.start();
            this.draw();
            return;
        }
        this._key = key;
        this._view = null;
        this._error = '';
        this._failures = 0;
        this._loading = true;
        this._schemaFailed = false;
        this._open = null;
        window.clearTimeout(this._retry);
        this._retry = undefined;
        this.stop();
        void serviceSchema(c.service).then(schema => ({ schema, failed: false }), () => ({ schema: undefined, failed: true })).then(({ schema, failed }) => {
            if (this._key !== key) return;
            this._schema = schema;
            if (failed) {
                // The program did not answer: that is not a widget to set up. Ask again in a while.
                this._schemaFailed = true;
                this._error = 'unreachable';
                this._loading = false;
                this._retry = window.setTimeout(() => { this._key = ''; this.takeContent(); }, 15_000);
            } else if (schema && c.url) this.start();
            else this._loading = false;
            this.draw();
        });
    }

    private intervalMs(): number {
        const choices = this._schema?.refresh ?? [];
        const chosen = Number(this._content.interval) || this._schema?.refresh_default || 60;
        const sec = choices.length && !choices.includes(chosen) ? (this._schema?.refresh_default || choices[0]) : chosen;
        return Math.max(15, sec) * 1000;
    }

    private start() {
        if (this._timer !== undefined || !this._itemId) return;
        void this.read();
        this._timer = window.setInterval(whenVisible(() => this.read()), this.intervalMs());
    }

    private stop() {
        if (this._timer !== undefined) window.clearInterval(this._timer);
        this._timer = undefined;
    }

    /* -------------------------------------------------------------- reading */

    private async read(force = false) {
        if (this._reading || this._busy) {
            // After an action the reading in flight may have been taken before it: ask again after it.
            if (force && this._reading) this._again = true;
            return;
        }
        this._reading = true;
        const key = this._key;
        let reply: ServiceReply;
        try {
            reply = await readService(this._itemId);
        } catch {
            reply = { ok: false, error: 'unreachable' };
        } finally {
            this._reading = false;
        }
        if (this._again) {
            this._again = false;
            void this.read();
        }
        // The settings changed while it was out: its answer is for the old ones, and the read
        // the new ones asked for was skipped because this one was running. Read for them now.
        if (key !== this._key) {
            if (this._timer !== undefined) void this.read();
            return;
        }
        this._loading = false;
        if (reply.ok && reply.view) {
            this._view = reply.view;
            this._lastAt = Date.now();
            this._failures = 0;
            this._error = '';
        } else {
            this._failures++;
            this._error = reply.error || 'unreachable';
            // One lost reading keeps the last one on screen; a reason that will not change is said at once.
            if (FINAL.has(this._error) || this._failures >= DOWN_AFTER) this._view = null;
        }
        this.draw();
    }

    /* -------------------------------------------------------------- drawing */

    /** The tile's size in cells: the board's own numbers when it gives them, else measured. */
    private measure() {
        const card = this.closest('.bookmark-grid__card') as HTMLElement | null;
        const style = card ? getComputedStyle(card) : null;
        let w = parseInt(style?.getPropertyValue('--w') || '');
        let h = parseInt(style?.getPropertyValue('--h') || '');
        if (!w || !h) {
            const r = this.getBoundingClientRect();
            w = Math.max(1, Math.round((r.width + 16) / 116));
            h = Math.max(1, Math.round((r.height + 16) / 116));
        }
        if (w !== this._size.w || h !== this._size.h) {
            this._size = { w, h };
            this.draw();
        }
    }

    private canAct(): boolean {
        return accessAllows(userStore.getUser(), 'service_control');
    }

    private frame(): Frame {
        const show = this._content.show ?? {};
        const options = this._schema?.options ?? [];
        return {
            ...this._size,
            canAct: this.canAct(),
            shows: key => (key in show ? !!show[key] : !!options.find(o => o.key === key)?.default),
            now: Date.now(),
            busy: this._busy,
            open: this._open,
        };
    }

    private name(): string {
        return (this._content.title || '').trim() || this._schema?.name || '';
    }

    private draw() {
        const root = this.shadowRoot?.querySelector('.root');
        if (!root) return;
        const now = Date.now();
        let html: string;
        if (!this._content.service || !this._content.url || (!this._schema && !this._loading && !this._schemaFailed)) {
            html = stateHtml(stateFor('setup', WORDS, { service: '', now }));
        } else if (this._view && this._schema) {
            html = bodyHtml(this._view, this._schema, this.frame(), WORDS);
        } else if (this._error && !this._loading) {
            html = stateHtml(stateFor(this._error, WORDS, { service: this._schema?.name || '', lastAt: this._lastAt || undefined, now }));
        } else {
            html = stateHtml(stateFor('loading', WORDS, { service: '', now }));
        }
        // Written only when it changed: a reading that says the same leaves the tile alone.
        if (html !== this._html) {
            // A redraw replaces the buttons: the one that had the keyboard's focus gets it back.
            const had = this.shadowRoot!.activeElement as HTMLElement | null;
            const focused = had?.dataset?.act !== undefined
                ? `[data-act="${cssEscape(had.dataset.act)}"]${had.dataset.value !== undefined ? `[data-value="${cssEscape(had.dataset.value)}"]` : ':not([data-value])'}`
                : '';
            this._html = html;
            root.innerHTML = html;
            if (focused) (root.querySelector(focused) as HTMLElement | null)?.focus({ preventScroll: true });
            if (this._hover) this.pointAt(this._hover.chart, this._hover.fraction);
        }
        this.placeOpenMenu();
    }

    /* ------------------------------------------------------- pointing at a chart */

    private readonly onChartMove = (ev: PointerEvent) => {
        const plot = (ev.target as Element | null)?.closest?.('.plot') as HTMLElement | null;
        if (!plot) return;
        const box = plot.getBoundingClientRect();
        if (!box.width) return;
        // The drawing runs left to right in every language, so the pointer is read in screen terms.
        this.pointAt(plot.dataset.chart || '', (ev.clientX - box.left) / box.width);
    };

    private readonly onChartLeave = (ev: Event) => {
        const plot = (ev.target as Element | null)?.closest?.('.plot');
        // Leaving a bar for the chart around it is still pointing at the chart.
        if (!plot || plot.contains((ev as PointerEvent).relatedTarget as Node | null)) return;
        this._hover = null;
        plot.querySelector('.tip')?.classList.remove('on');
        plot.querySelector('.cur')?.classList.remove('on');
    };

    /** Shows the reading under a point of a chart: a mark on its column and a tip beside it. */
    private pointAt(key: string, fraction: number) {
        const chart = this._view?.charts?.find(c => c.key === key);
        const plot = this.shadowRoot!.querySelector(`.plot[data-chart="${cssEscape(key)}"]`) as HTMLElement | null;
        const tip = plot?.querySelector('.tip') as HTMLElement | null;
        const cur = plot?.querySelector('.cur') as HTMLElement | null;
        if (!chart || !plot || !tip || !cur) { this._hover = null; return; }
        this._hover = { chart: key, fraction };
        const { index, x } = chartPointAt(chart, fraction);
        const n = Math.max(chart.times.length, ...chart.series.map(s => s.points.length), 1);
        // A bar is marked as its whole column; a line's point by a thin line through it.
        const band = chart.kind === 'lines' ? 0 : 100 / n;
        cur.classList.toggle('band', band > 0);
        cur.style.left = `${x * 100 - band / 2}%`;
        cur.style.width = band ? `${band}%` : '';
        cur.classList.add('on');
        tip.innerHTML = chartTipHtml(chart, index, WORDS);
        tip.dir = getComputedStyle(this).direction === 'rtl' ? 'rtl' : 'ltr';
        // Beside the mark, on whichever side has room, and never past the plot's edges.
        const width = plot.clientWidth;
        const px = x * width;
        const w = tip.offsetWidth;
        const left = px + 12 + w <= width ? px + 12 : px - 12 - w;
        tip.style.left = `${Math.max(0, Math.min(left, width - w))}px`;
        tip.classList.add('on');
    }

    /** Puts an open menu over its button, with its point over the button's middle. */
    private placeOpenMenu() {
        const root = this.shadowRoot!;
        const menu = root.querySelector('.menu') as HTMLElement | null;
        const button = root.querySelector(`.foot [data-act="${cssEscape(this._open || '')}"]`) as HTMLElement | null;
        raiseTile(this, !!menu);
        if (menu && button) placeOverButton(this, menu, button);
    }

    /* -------------------------------------------------------------- actions */

    private onClick = (e: Event) => {
        const target = (e.target as HTMLElement | null)?.closest?.('[data-act]') as HTMLElement | null;
        if (!target || !this._schema || this._busy || this._acting) return;
        const id = target.dataset.act || '';
        if (target.closest('.menu')) {
            this._open = null;
            this.draw();
            void this.run(id, target.dataset.value ?? '');
            return;
        }
        const action = (this._schema.actions ?? []).find(a => a.id === id);
        if (id === MORE || action?.choices?.length) {
            this._open = this._open === id ? null : id;
            this.draw();
            return;
        }
        if (action) void this.run(id, '');
    };

    private onOutside = (e: Event) => {
        if (!this._open) return;
        if (e.composedPath().includes(this)) return;
        this._open = null;
        this.draw();
    };

    private onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && this._open) {
            this._open = null;
            this.draw();
        }
    };

    /** The words an action is said with: whose it is, what was chosen, and when it comes back. */
    private params(action: Action, value: string): Record<string, string> {
        const choice = action.choices?.find(c => c.value === value);
        const out: Record<string, string> = { name: this.name(), choice: choice ? i18n.t(choice.label) : '' };
        const ms = Number(value);
        if (action.duration && ms > 0) out.until = WORDS.clock(Date.now() + ms);
        return out;
    }

    private async run(id: string, value: string) {
        const action = (this._schema?.actions ?? []).find(a => a.id === id);
        if (!action || !this._view || !this._schema) return;
        // Only what the reading offers now, as drawn: a stale click on a button that has gone does nothing.
        const { buttons, toggles } = visibleActions(this._view, this._schema, this.frame());
        if (![...buttons, ...toggles].some(a => a.id === id)) return;
        if (this._acting) return;
        this._acting = true;
        try {
            const confirm = action.confirm;
            if (confirm && needsConfirm(action, value)) {
                const asked = this.params(action, value);
                const forever = action.duration && Number(value) === 0 && confirm.forever;
                let giveUp = 0;
                const ok = await new Promise<boolean>(resolve => {
                    eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
                        title: WORDS.t(confirm.title, asked),
                        message: WORDS.t(forever ? confirm.forever! : confirm.text, asked),
                        confirmLabel: WORDS.t(confirm.button, asked),
                        onConfirm: () => resolve(true),
                    });
                    // A dialog closed without confirming never calls back; let the promise go.
                    giveUp = window.setTimeout(() => resolve(false), 10 * 60_000);
                });
                window.clearTimeout(giveUp);
                if (!ok) return;
            }
            this.stopBusyTimer();
            this._busy = { action: id, since: Date.now() };
            this._busyTimer = window.setInterval(() => this.draw(), 1000);
            this.draw();
            let reply: ServiceReply;
            try {
                reply = await actOnService(this._itemId, id, value);
            } catch {
                reply = { ok: false, error: 'unreachable' };
            }
            this.stopBusyTimer();
            this._busy = null;
            if (reply.ok) {
                // Said with the time it is now: "until" is counted from when it was done, not asked.
                if (action.done) window.notifier?.show(WORDS.t(action.done, this.params(action, value)), 'success');
            } else {
                window.notifier?.show(i18n.t('widget.service.action_failed', { name: this.name(), reason: i18n.t(reasonKey(reply.error)) }), 'error');
            }
        } finally {
            this._acting = false;
            this.stopBusyTimer();
            this._busy = null;
        }
        // Read again at once: the server forgot what it had kept.
        await this.read(true);
    }

    private stopBusyTimer() {
        if (this._busyTimer !== undefined) window.clearInterval(this._busyTimer);
        this._busyTimer = undefined;
    }
}

if (!customElements.get('widget-service')) {
    customElements.define('widget-service', ServiceWidget);
}

/* The approved design, recipe for recipe: the board's tokens, the mono labels, the foot with its
   buttons, the menus with the forecast tooltip's point. Every edge is logical so right-to-left mirrors. */
const STYLE = `
:host {
    --ok: var(--success-color); --ok-rgb: var(--success-rgb);
    --warn: var(--warning-color); --warn-rgb: var(--warning-rgb);
    --danger: var(--danger-color);
    --track: color-mix(in srgb, var(--text-main) 9%, transparent);
    /* The card leaves room for the pill above (its padding-top with a title), as for every widget. */
    display: block; position: relative; width: 100%; height: 100%; box-sizing: border-box;
    font-family: var(--font-sans); color: var(--text-main);
}
*, *::before, *::after { box-sizing: border-box; }
.root { height: 100%; }
.w { height: 100%; display: flex; flex-direction: column; overflow: hidden; border-radius: 0 0 var(--radius) var(--radius); }

.kpis { display: flex; gap: 12px; padding: 8px 14px 10px; }
.kpi { flex: 1; min-width: 0; }
.kpi i { display: block; font: 400 9.5px/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; font-style: normal; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi b { display: block; font-size: 19px; font-weight: 650; letter-spacing: -.02em; margin-top: 5px; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi b small { font-size: 11px; font-weight: 500; color: var(--text-dim); margin-inline-start: 2px; }
.kpi b.acc { color: var(--accent); }
.kpi .bar { height: 4px; border-radius: 99px; background: var(--track); margin-top: 6px; overflow: hidden; }
.kpi .bar > span { display: block; height: 100%; background: var(--accent); border-radius: inherit; }
.mini { flex: 1; display: flex; align-items: center; gap: 12px; padding: 0 14px 6px; }
.mini .kpi b { font-size: 17px; margin-top: 4px; }
.arrow-dn { color: var(--ok); } .arrow-up { color: var(--accent); }
.sep { border-top: 1px solid var(--border); }

.chart { padding: 8px 14px 4px; flex: 1; min-height: 0; display: flex; flex-direction: column; min-width: 0; }
.chart .head { display: flex; justify-content: space-between; gap: 10px; font: 400 9.5px/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim); margin-bottom: 6px; white-space: nowrap; }
.chart .head > span:last-child { display: flex; gap: 10px; }
.lg::before { content: ""; display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-inline-end: 4px; vertical-align: -1px; background: var(--c); }
.chart .plot { flex: 1; min-height: 0; position: relative; display: flex; direction: ltr; }
.chart svg { flex: 1; min-height: 0; width: 100%; display: block; }
/* What follows the pointer over a chart: a dashed line through a point, or a soft band over a bar's column. */
.plot .cur { position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px dashed var(--text-dim); opacity: 0; pointer-events: none; }
.plot .cur.band { border: 0; background: var(--text-main); }
.plot .cur.on { opacity: .55; }
.plot .cur.band.on { opacity: .07; }
.plot .tip { position: absolute; top: 2px; z-index: 4; pointer-events: none; padding: 6px 9px; border-radius: 8px; background: var(--surface-solid);
    border: 1px solid var(--border); box-shadow: 0 10px 30px rgba(0, 0, 0, .45); font: 400 11px/1.5 var(--font-mono); color: var(--text-main);
    white-space: nowrap; opacity: 0; transition: opacity .1s; }
.plot .tip.on { opacity: 1; }
.tip .tt-when { color: var(--text-dim); font-size: 10px; margin-bottom: 2px; }
.tip .tt-row { display: flex; align-items: center; gap: 6px; }
.tip .tt-row b { margin-inline-start: auto; padding-inline-start: 12px; font-weight: 600; }
.tip .k { width: 7px; height: 7px; border-radius: 2px; background: var(--c); flex: none; }
.chart svg .s-mut { opacity: .45; }
.chart svg .area { opacity: .10; stroke: none; }
.chart svg .line { fill: none; stroke-width: 1.6; vector-effect: non-scaling-stroke; }
.chart .axis { display: flex; justify-content: space-between; font: 400 9px/1 var(--font-mono); color: var(--text-dim); opacity: .7; padding-top: 4px; }
/* Time runs left to right in every language, as the chart above it is drawn: oldest first, now last. */
.chart .axis, .runs { direction: ltr; }
.runs-head { flex: none; padding-bottom: 0; }

.cols { display: grid; flex: 1; min-height: 0; }
.cols > div + div { border-inline-start: 1px solid var(--border); }
.lst { padding: 8px 14px; min-width: 0; overflow: hidden; }
.lst h4 { margin: 0 0 6px; font: 400 9.5px/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim); }
.lst ol { list-style: none; margin: 0; padding: 0; }
.lst li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 10px; padding: 3px 0 5px; font-size: 12px; }
.lst li > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lst li b { font: 600 11px/1.2 var(--font-mono); color: var(--text-dim); font-variant-numeric: tabular-nums; align-self: center; }
.lst li .bar { display: block; grid-column: 1 / -1; height: 3px; border-radius: 99px; background: var(--track); overflow: hidden; }
.lst li .bar > i { display: block; height: 100%; background: var(--c, var(--danger)); opacity: .8; border-radius: inherit; }

.minmax { display: grid; gap: 4px 12px; padding: 8px 14px 6px; font: 500 11px/1.3 var(--font-mono); font-variant-numeric: tabular-nums; }
.minmax .h { color: var(--text-dim); font-size: 9.5px; letter-spacing: .08em; text-transform: uppercase; }
.minmax .r { color: var(--text-dim); white-space: nowrap; }
.runs { display: flex; gap: 2px; padding: 2px 14px 8px; }
.runs i { flex: 1; height: 8px; border-radius: 1px; background: var(--ok); opacity: .85; }
.runs i.f { background: var(--danger); }

${CONTROLS_CSS}
.spin { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--text-dim); border-top-color: transparent; flex: none; animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }

.sw { margin-inline-start: auto; width: 26px; height: 15px; border-radius: 99px; background: var(--input-bg, #121212); border: 1px solid var(--border); position: relative; flex: none; }
.sw::after { content: ""; position: absolute; top: 2px; inset-inline-start: 2px; width: 9px; height: 9px; border-radius: 50%; background: var(--text-dim); }
.sw.on { background: rgba(var(--accent-rgb), .18); border-color: var(--accent); }
.sw.on::after { inset-inline-start: 13px; background: var(--accent); }

.state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 4px 14px 10px; text-align: center; font-size: 12px; color: var(--text-dim); line-height: 1.4; }
.state b { color: var(--text-main); font-size: 12.5px; font-weight: 600; }
.state.err b { color: var(--danger); }
`;
