import { i18n } from '../../services/i18n';
import { eventBus, EVENTS } from '../../services/EventBus';
import { BLOCK_HOST_CSS, BLOCKS_CSS } from './blocks';
import { CONTROLS_CSS, placeOverButton, raiseTile } from './controls';
import { infraHtml, INFRA_CSS, type InfraFrame, type InfraSpec } from './infraView';
import { ROWS_CSS } from './rows';
import { tileSize } from './tileSize';
import type { Shape } from './figure';

/** What a widget tells its tile to do. */
export interface InfraTileOwner {
    spec(): InfraSpec;
    /** How its owner wants the figures drawn. */
    shape(): Shape;
    /** "Open": the page, at the whole list. */
    all(): void;
    /** A row was clicked: the page, at that one. */
    open(sel: string): void;
    /** Something to do on one of them. What it returns to ask first is put to the person before `act` is called. */
    ask(action: string, sel: string): { title: string; message: string; button: string } | null;
    act(action: string, sel: string): Promise<void>;
}

/**
 * The tile of a Docker or Proxmox widget: draws what its owner says at the size it has, and minds its clicks, the
 * list a button opens and the one thing being done. The owner keeps the reading and the settings.
 */
export class InfraTile {
    private size = { w: 3, h: 2 };
    private open: string | null = null;
    private busy: InfraFrame['busy'] = null;
    private html: string | null = null;
    private resize: ResizeObserver | undefined;

    constructor(private readonly host: HTMLElement, private readonly owner: InfraTileOwner) {
        host.shadowRoot!.innerHTML = `<style>${BLOCK_HOST_CSS}${BLOCKS_CSS}${CONTROLS_CSS}${ROWS_CSS}${INFRA_CSS}</style><div class="root"></div>`;
    }

    connect(): void {
        // Delegated on the shadow root, which outlives every repaint.
        this.host.shadowRoot!.addEventListener('click', this.onClick);
        document.addEventListener('pointerdown', this.onOutside, true);
        document.addEventListener('keydown', this.onKey);
        this.resize = new ResizeObserver(() => {
            const size = tileSize(this.host);
            if (size.w === this.size.w && size.h === this.size.h) return;
            this.size = size;
            this.paint();
        });
        this.resize.observe(this.host);
    }

    disconnect(): void {
        this.host.shadowRoot!.removeEventListener('click', this.onClick);
        document.removeEventListener('pointerdown', this.onOutside, true);
        document.removeEventListener('keydown', this.onKey);
        this.resize?.disconnect();
        this.open = null;
        raiseTile(this.host, false);
    }

    /**
     * Draws the body, and only when it differs: a refresh that changes nothing writes nothing, and one that does
     * leaves a scrolled list, and the button that had the keyboard, where they were.
     */
    paint(): void {
        const root = this.host.shadowRoot?.querySelector('.root');
        if (!root) return;
        const html = this.drawnWith(this.owner.shape(), this.open);
        if (html !== this.html) {
            this.html = html;
            const scrolls = ['.rows', '.cells', '.nodes', '.pick'].map(s => [s, root.querySelector(s)?.scrollTop ?? 0] as const);
            const had = (this.host.shadowRoot!.activeElement as HTMLElement | null)?.dataset;
            root.innerHTML = html;
            for (const [s, top] of scrolls) {
                const el = top ? root.querySelector(s) : null;
                if (el) el.scrollTop = top;
            }
            if (had) {
                const same = [...root.querySelectorAll<HTMLElement>('button')].find(b =>
                    b.dataset.sel === had.sel && b.dataset.do === had.do && b.dataset.on === had.on && b.dataset.menu === had.menu && b.dataset.act === had.act);
                same?.focus({ preventScroll: true });
            }
        }
        this.placeMenu();
    }

    drawnWith(shape: Shape, open: string | null = null, size?: { w: number; h: number }): string {
        const frame: InfraFrame = { ...(size ?? this.size), open, busy: this.busy, shape, t: (key, params) => i18n.t(key, params) };
        return infraHtml(this.owner.spec(), frame);
    }

    private placeMenu(): void {
        const root = this.host.shadowRoot!;
        const menu = this.open ? root.querySelector<HTMLElement>('.menu') : null;
        const button = menu ? root.querySelector<HTMLElement>('.foot .act.open') : null;
        // A menu that is no longer drawn (its button went with a refresh) is closed, not kept to come back by itself.
        if (this.open && !menu) this.open = null;
        raiseTile(this.host, !!menu);
        if (menu && button) placeOverButton(this.host, menu, button);
    }

    private show(menu: string | null): void {
        if (menu === this.open) return;
        this.open = menu;
        this.paint();
    }

    private readonly onClick = (ev: Event) => {
        const target = ev.target as HTMLElement;
        const menu = target.closest<HTMLElement>('[data-menu]')?.dataset.menu;
        if (menu !== undefined) { this.show(this.open === menu ? null : menu); return; }
        const doing = target.closest<HTMLElement>('[data-do]');
        if (doing) {
            this.show(null);
            this.start(doing.dataset.do!, doing.dataset.on ?? '');
            return;
        }
        if (!target.closest('.menu')) this.show(null);
        if (target.closest('[data-act="all"]')) { this.owner.all(); return; }
        const sel = target.closest<HTMLElement>('[data-sel]')?.dataset.sel;
        if (sel) this.owner.open(sel);
    };

    private readonly onOutside = (ev: Event) => {
        if (this.open && !ev.composedPath().includes(this.host)) this.show(null);
    };

    private readonly onKey = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') this.show(null);
    };

    private start(action: string, sel: string): void {
        if (this.busy) return;
        const run = async () => {
            if (this.busy) return;
            this.busy = { action, sel };
            this.paint();
            try { await this.owner.act(action, sel); } finally {
                this.busy = null;
                this.paint();
            }
        };
        const asked = this.owner.ask(action, sel);
        if (!asked) { void run(); return; }
        eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
            title: asked.title, message: asked.message, confirmLabel: asked.button, onConfirm: () => { void run(); },
        });
    }
}
