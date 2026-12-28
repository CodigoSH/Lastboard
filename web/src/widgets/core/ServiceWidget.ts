import { boardOf, readShared } from '../../services/board';
import { userStore } from '../../store/userStore';
import { i18n } from '../../services/i18n';
import { accessAllows } from '../../services/access';
import { whenVisible } from '../../services/whenVisible';
import { eventBus, EVENTS } from '../../services/EventBus';
import { actOnService, readService, serviceSchema, shortSpan, testService } from '../../services/serviceWidgets';
import type { Action, Schema, ServiceContent, ServiceReply, View } from '../service/serviceTypes';
import {
    bodyHtml, FOOT, Frame, needsConfirm, MORE, pictureMissing, reasonKey, rowAction, shaped, stateFor, stateHtml, visibleActions, Words,
} from '../service/serviceView.template';
import { INFRA_CSS } from '../shell/infraView';
import { ROWS_CSS } from '../shell/rows';
import { BLOCK_HOST_CSS, BLOCKS_CSS } from '../shell/blocks';
import { bindChartKeys, chartUnder, focusedChart, leaveChart, pointAtChart, refocusChart } from '../shell/chartPointer';
import { CONTROLS_CSS, placeOverButton, raiseTile } from '../shell/controls';
import { tileSize } from '../shell/tileSize';
import type { Shape } from '../shell/figure';
import { readLook } from '../../services/widgetLook';
import { arrive } from '../shell/arrive';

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
    dayMonth: (ms, year) => i18n.formatDateTime(ms, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }),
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
    private _unkeys?: () => void;
    private _busy: { action: string; since: number; on?: string } | null = null;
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
    /** What the settings window is trying on, while it asks for a drawing of it. */
    private _tried: Shape | null = null;
    /** What the choices being tried on would show, by those choices: read once each, null while it is asked for. */
    private _drafts = new Map<string, View | null>();
    private _draftTimer: number | undefined;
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
        arrive(this);
        this.shadowRoot!.addEventListener('click', this.onClick);
        // A picture that fails says so to nobody but itself: it is heard on the way down.
        this.shadowRoot!.addEventListener('error', this.onPictureError, true);
        this.shadowRoot!.addEventListener('pointermove', this.onChartMove as EventListener);
        this.shadowRoot!.addEventListener('pointerdown', this.onChartMove as EventListener);
        this.shadowRoot!.addEventListener('pointerout', this.onChartLeave);
        this._unkeys = bindChartKeys(this.shadowRoot!, {
            chart: key => { const c = this._view?.charts?.find(x => x.key === key); return c && shaped(c, this.shape()); },
            at: key => (this._hover?.chart === key ? this._hover.fraction : null),
            point: (key, fraction) => this.pointAt(key, fraction),
            leave: () => { this._hover = null; },
        });
        document.addEventListener('pointerdown', this.onOutside, true);
        document.addEventListener('keydown', this.onKey);
        this._resize = new ResizeObserver(() => this.measure());
        this._resize.observe(this);

        // A widget that appears while its settings are being saved reads them once they are: the
        // server reads what it has stored, and the store tells when that has happened.
        if (!(this._itemId && boardOf(this).isSavingContent(this._itemId))) this.takeContent();
        this._unsubs.push(boardOf(this).subscribe(() => {
            // The server reads what it has stored: new settings count once they are saved.
            if (this._itemId && !boardOf(this).isSavingContent(this._itemId)) this.takeContent();
        }));
        this._unsubs.push(i18n.subscribe(() => { this._html = ''; this.draw(); }));
        this._unsubs.push(userStore.subscribe(() => this.draw()));
    }

    disconnectedCallback() {
        // A tile taken off the board, or moved, comes back with its menus shut.
        this._open = null;
        raiseTile(this, false);
        this._unkeys?.();
        this._unkeys = undefined;
        this.shadowRoot!.removeEventListener('click', this.onClick);
        this.shadowRoot!.removeEventListener('error', this.onPictureError, true);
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

    private onPictureError = (ev: Event) => { if (ev.target instanceof HTMLImageElement) pictureMissing(ev.target); };

    /* ------------------------------------------------------------ settings */

    private takeContent() {
        const item = boardOf(this).getState().items.find(i => i.id === this._itemId);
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
            if ((this._schema && c.url) || c.shared) this.start();
            this.draw();
            return;
        }
        this._key = key;
        this._drafts.clear();
        this._view = null;
        this._error = '';
        this._failures = 0;
        this._loading = true;
        this._schemaFailed = false;
        this._open = null;
        window.clearTimeout(this._retry);
        this._retry = undefined;
        this.stop();
        // A shared one comes with how it is drawn: the list of services is not everybody's to read.
        void (c.shared ? Promise.resolve(undefined) : serviceSchema(c.service)).then(schema => ({ schema, failed: false }), () => ({ schema: undefined, failed: true })).then(({ schema, failed }) => {
            if (this._key !== key) return;
            this._schema = schema;
            if (failed) {
                // The program did not answer: that is not a widget to set up. Ask again in a while.
                this._schemaFailed = true;
                this._error = 'unreachable';
                this._loading = false;
                this._retry = window.setTimeout(() => { this._key = ''; this.takeContent(); }, 15_000);
            } else if ((schema && c.url) || c.shared) this.start();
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
        let reply: ServiceReply & { schema?: Schema };
        try {
            reply = this._content.shared ? await readShared<typeof reply>(this, this._itemId) : await readService(this._itemId);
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
        if (reply.schema) this._schema = reply.schema;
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
        const { w, h } = tileSize(this);
        if (w !== this._size.w || h !== this._size.h) {
            this._size = { w, h };
            this.draw();
        }
    }

    private canAct(): boolean {
        return !this._content.shared && accessAllows(userStore.getUser(), 'service_control');
    }

    private frame(): Frame {
        const show = this._content.show ?? {};
        const options = this._schema?.options ?? [];
        return {
            ...this._size,
            canAct: this.canAct(),
            shows: key => (key in show ? !!show[key] : options.find(o => o.key === key)?.default ?? key === FOOT),
            now: Date.now(),
            busy: this._busy,
            open: this._tried ? null : this._open,
            shape: this.shape(),
        };
    }

    private name(): string {
        return (this._content.title || '').trim() || this._schema?.name || '';
    }

    private shape(): Shape { return this._tried ?? readLook(this._content); }

    /** The tile as it would be with another look, for the settings to show before it is saved. */
    drawnWith(shape: Shape, draft?: object, size?: { w: number; h: number }): string {
        const saved = this._content, savedSize = this._size, savedView = this._view;
        if (size) this._size = size;
        const next = draft as ServiceContent | undefined;
        // What was read is this service's: another one, or another address, shows once it is saved.
        if (next && next.service === saved.service && next.url === saved.url) {
            this._content = next;
            if (savedView) this._view = this.draftView(next, saved) ?? savedView;
        }
        this._tried = shape;
        try { return this.body(); } finally { this._tried = null; this._content = saved; this._size = savedSize; this._view = savedView; }
    }

    /**
     * What other choices would show. The server reads by them, so it is asked, once for each; the tile says
     * when it has it ('redrawn') for the preview to be drawn again.
     */
    private draftView(next: ServiceContent, saved: ServiceContent): View | null {
        const of = (c: ServiceContent) => JSON.stringify([c.values ?? {}, Object.entries(c.show ?? {})
            // A box left as it comes is the same as one nobody touched.
            .filter(([k, on]) => on !== this._schema?.options?.find(o => o.key === k)?.default && k !== FOOT).sort()]);
        const key = of(next);
        if (key === of(saved)) return null;
        const known = this._drafts.get(key);
        if (known !== undefined) return known;
        window.clearTimeout(this._draftTimer);
        this._draftTimer = window.setTimeout(async () => {
            this._drafts.set(key, null);
            const reply = await testService({ id: this._itemId, config: next, secrets: {} }).catch(() => null);
            if (!reply?.ok || !reply.view) return;
            this._drafts.set(key, reply.view);
            this.dispatchEvent(new Event('redrawn'));
        }, 300);
        return null;
    }

    private body(): string {
        const now = Date.now();
        if (!this._content.shared && (!this._content.service || !this._content.url || (!this._schema && !this._loading && !this._schemaFailed))) {
            return stateHtml(stateFor('setup', WORDS, { service: this._schema?.name || '', now }));
        }
        if (this._view && this._schema) {
            return bodyHtml(this._view, this._schema, this.frame(), WORDS);
        }
        if (this._error && !this._loading) {
            return stateHtml(stateFor(this._error, WORDS, { service: this._schema?.name || '', lastAt: this._lastAt || undefined, now }));
        }
        return stateHtml(stateFor('loading', WORDS, { service: '', now }));
    }

    private draw() {
        const root = this.shadowRoot?.querySelector('.root');
        if (!root) return;
        const html = this.body();
        // Written only when it changed: a reading that says the same leaves the tile alone.
        if (html !== this._html) {
            // A redraw replaces the buttons: the one that had the keyboard's focus gets it back.
            const had = this.shadowRoot!.activeElement as HTMLElement | null;
            const chart = focusedChart(this.shadowRoot!);
            const focused = had?.dataset?.on !== undefined ? `[data-on="${cssEscape(had.dataset.on)}"]` : had?.dataset?.act !== undefined
                ? `[data-act="${cssEscape(had.dataset.act)}"]${had.dataset.value !== undefined ? `[data-value="${cssEscape(had.dataset.value)}"]` : ':not([data-value])'}`
                : '';
            this._html = html;
            root.innerHTML = html;
            if (focused) (root.querySelector(focused) as HTMLElement | null)?.focus({ preventScroll: true });
            refocusChart(this.shadowRoot!, chart);
            if (this._hover) this.pointAt(this._hover.chart, this._hover.fraction);
        }
        this.placeOpenMenu();
    }

    /* ------------------------------------------------------- pointing at a chart */

    private readonly onChartMove = (ev: PointerEvent) => {
        const at = chartUnder(ev);
        if (at) this.pointAt(at.key, at.fraction);
    };

    private readonly onChartLeave = (ev: Event) => {
        if (leaveChart(ev)) this._hover = null;
    };

    /** Shows the reading under a point of a chart: a mark on its column and a tip beside it. */
    private pointAt(key: string, fraction: number) {
        const chart = this._view?.charts?.find(c => c.key === key);
        this._hover = chart && pointAtChart(this.shadowRoot!, shaped(chart, this.shape()), fraction, WORDS) ? { chart: key, fraction } : null;
    }

    /** Puts an open menu over its button, with its point over the button's middle. */
    private placeOpenMenu() {
        const root = this.shadowRoot!;
        const menu = root.querySelector('.menu') as HTMLElement | null;
        const button = root.querySelector(`.foot [data-act="${cssEscape(this._open || '')}"]`) as HTMLElement | null;
        // A menu whose button is no longer drawn is closed, not kept to open again by itself when the button comes back.
        if (this._open && !button) this._open = null;
        raiseTile(this, !!menu);
        if (menu && button) placeOverButton(this, menu, button);
    }

    /* -------------------------------------------------------------- actions */

    private onClick = (e: Event) => {
        const target = (e.target as HTMLElement | null)?.closest?.('[data-act]') as HTMLElement | null;
        if (!target || !this._schema || this._busy || this._acting) return;
        const id = target.dataset.act || '';
        if (target.dataset.on !== undefined) {
            void this.run(id, target.dataset.value ?? '', target.dataset.on);
            return;
        }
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
    private params(action: Action, value: string, name: string): Record<string, string> {
        const choice = action.choices?.find(c => c.value === value);
        const out: Record<string, string> = { name, choice: choice ? i18n.t(choice.label) : '' };
        const ms = Number(value);
        if (action.duration && ms > 0) out.until = WORDS.clock(Date.now() + ms);
        return out;
    }

    /** Does an action, to the whole service or to the thing `on` of a row. */
    private async run(id: string, value: string, on?: string) {
        const action = (this._schema?.actions ?? []).find(a => a.id === id);
        if (!action || !this._view || !this._schema) return;
        // Only what the reading offers now, as drawn: a stale click on a button that has gone does nothing.
        const frame = this.frame();
        const row = on === undefined ? undefined : this._view.rows?.find(r => r.act?.on === on && rowAction(r, this._schema!, frame)?.id === id);
        const { buttons, toggles } = visibleActions(this._view, this._schema, frame);
        if (on === undefined ? ![...buttons, ...toggles].some(a => a.id === id) : !row) return;
        const name = row?.name || this.name();
        if (this._acting) return;
        this._acting = true;
        try {
            const confirm = action.confirm;
            if (confirm && needsConfirm(action, value)) {
                const asked = this.params(action, value, name);
                const forever = action.duration && Number(value) === 0 && confirm.forever;
                // The tile does nothing else until the dialog answers, yes or no.
                const ok = await new Promise<boolean>(resolve => {
                    eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
                        title: WORDS.t(confirm.title, asked),
                        message: WORDS.t(forever ? confirm.forever! : confirm.text, asked),
                        confirmLabel: WORDS.t(confirm.button, asked),
                        onConfirm: () => resolve(true),
                        onCancel: () => resolve(false),
                    });
                });
                if (!ok) return;
            }
            this.stopBusyTimer();
            this._busy = { action: id, since: Date.now(), on };
            this._busyTimer = window.setInterval(() => this.draw(), 1000);
            this.draw();
            let reply: ServiceReply;
            try {
                reply = await actOnService(this._itemId, id, value, on);
            } catch {
                reply = { ok: false, error: 'unreachable' };
            }
            this.stopBusyTimer();
            this._busy = null;
            if (reply.ok) {
                // Said with the time it is now: "until" is counted from when it was done, not asked.
                if (action.done) window.notifier?.show(WORDS.t(action.done, this.params(action, value, name)), 'success');
            } else if (reply.error === 'nothing_found') {
                // It did what it was asked: a search that finds nothing is not a failure.
                window.notifier?.show(i18n.t('widget.service.nothing_found', { name }), 'info');
            } else {
                window.notifier?.show(i18n.t('widget.service.action_failed', { name, reason: i18n.t(reasonKey(reply.error)) }), 'error');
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
${BLOCK_HOST_CSS}
${BLOCKS_CSS}
${CONTROLS_CSS}
${ROWS_CSS}
${INFRA_CSS}
.sw { margin-inline-start: auto; width: 26px; height: 15px; border-radius: 99px; background: var(--input-bg, #121212); border: 1px solid var(--border); position: relative; flex: none; }
.sw::after { content: ""; position: absolute; top: 2px; inset-inline-start: 2px; width: 9px; height: 9px; border-radius: 50%; background: var(--text-dim); }
.sw.on { background: rgba(var(--accent-rgb), .18); border-color: var(--accent); }
.sw.on::after { inset-inline-start: 13px; background: var(--accent); }
/* A tile too low for all of it: the chart is squeezed onto what is under it, so the table goes, then the
   strip of tests, and at last the chart itself. */
.w { container: svc / size; }
@container svc (max-height: 280px) {
    .w:has(> .chart:not(.runs-head)) > :is(.minmax, .sep:has(+ .minmax)) { display: none; }
}
@container svc (max-height: 200px) {
    .w:has(> .chart:not(.runs-head)) > :is(.runs-head, .runs) { display: none; }
}
@container svc (max-height: 150px) {
    .w > :is(.chart, .sep) { display: none; }
}
`;
