import { i18n } from '../../services/i18n';
import { dashboardStore } from '../../store/dashboardStore';
import { stateHtml } from '../service/serviceView.template';
import { BLOCK_HOST_CSS, BLOCKS_CSS } from '../shell/blocks';
import { CONTROLS_CSS } from '../shell/controls';
import { tileSize } from '../shell/tileSize';
import { clockHtml, timeHtml, type ClockSettings } from './clockView';

/** The time in a city, with what the size of its tile has room for around it. */
class ClockWidget extends HTMLElement {
    private _itemId = 0;
    private _config: ClockSettings = {};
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
            return true;
        } catch { return false; }
    }

    /** Runs every second, and touches only what has changed: the time, and once a minute or less the rest. */
    private draw() {
        const root = this.shadowRoot!.querySelector('.root');
        if (!root) return;
        const now = Date.now();
        const locale = i18n.getLocale().code;
        const html = this._config.city
            ? clockHtml(this._config, { ...this._size, now, locale, t: key => i18n.t(key) })
            : stateHtml({ title: i18n.t('widget.clock.no_location'), text: '', error: false });
        if (html !== this._html) {
            this._html = html;
            this._time = '';
            root.innerHTML = html;
        }
        const big = root.querySelector('.big');
        if (!big) return;
        const time = timeHtml(now, this._config, locale);
        if (time === this._time) return;
        this._time = time;
        big.innerHTML = time;
    }
}

const CSS = `
${BLOCK_HOST_CSS}
${BLOCKS_CSS}
${CONTROLS_CSS}
.w { user-select: none; }
/* The time grows with the room it has, across and down. */
.ctr { flex: 1; min-width: 0; min-height: 0; container-type: size; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 12px; text-align: center; overflow: hidden; }
.w > .ctr { padding-bottom: 8px; }
.big { margin-block: max(5px, 3cqh); font-size: calc(clamp(22px, min(19cqw, 40cqh), 120px) * var(--fs, 1)); font-weight: 650; letter-spacing: -.03em; font-variant-numeric: tabular-nums; line-height: 1; white-space: nowrap; }
.big small { font-size: .41em; color: var(--text-dim); font-weight: 500; margin-inline-start: .18em; letter-spacing: 0; }
.big small.sec { margin-inline-start: .06em; }
.big small.sec + small.sec { margin-inline-start: 0; }
.sub { flex: none; max-width: 100%; font: 400 calc(clamp(10px, min(4.4cqw, 9cqh), 17px) * var(--fs, 1))/1.15 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim); }
.sub.city { color: var(--text-main); }
.one .sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: .04em; }
.beside { grid-template-columns: 1.1fr 1fr; }
.beside .zones { align-self: center; }
.zones li b em { font-style: normal; font-weight: 500; opacity: .75; }
.foot .sun { display: inline-flex; align-items: center; gap: 5px; flex: none; }
`;

customElements.define('widget-clock', ClockWidget);
