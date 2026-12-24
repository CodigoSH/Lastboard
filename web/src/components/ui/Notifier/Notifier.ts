import { template, toastDuration, toastHtml, type ToastContent, type ToastType } from './Notifier.template';
import { i18n } from '../../../services/i18n';
import css from './Notifier.css' with { type: 'text' };

interface ToastAction {
    label: string;
    onClick: () => void;
}

interface ToastOptions extends ToastContent {
    action?: ToastAction;
    duration?: number;
}

const MAX_VISIBLE = 3;
const EXIT_MS = 260;          // must match the CSS leave transition

interface Timer {
    remaining: number;
    startedAt: number;
    /** Zero while it is stopped. */
    handle: number;
}

class AppNotifier extends HTMLElement {
    private queue: ToastOptions[] = [];
    private timers = new Map<HTMLElement, Timer>();

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
    }

    connectedCallback() {
        this.render();
        window.notifier = this;
    }

    disconnectedCallback() {
        this.timers.forEach(t => clearTimeout(t.handle));
        this.timers.clear();
    }

    private get container(): HTMLElement | null {
        return this.shadowRoot!.querySelector('.toast-container');
    }

    /**
     * Show a toast.
     * Backward compatible: show('message'), show('message', 'error').
     * Whole: show({ message, title, type, image, iconHtml, action: { label, onClick }, duration }).
     * An error stays until it is closed, or until something done after it went well.
     */
    show(input: string | ToastOptions, type: ToastType = 'success') {
        const opts: ToastOptions = typeof input === 'string'
            ? { message: input, type }
            : { type: 'success', ...input };
        if (!opts.message) return;

        const kind = opts.type ?? 'success';
        if (kind === 'success') this.standing().forEach(t => this.dismiss(t));

        // Dedupe non-action toasts (e.g. repeated "Saved"): refresh the existing
        // one's timer instead of stacking duplicates. Action toasts are unique
        // intents, never deduped.
        if (!opts.action) {
            const existing = this.findVisibleByKey(this.keyOf(opts));
            if (existing) {
                this.restart(existing, this.durationOf(opts));
                return;
            }
        }

        // Errors have no time of their own, so the oldest makes room: waiting for it could be forever.
        if (this.visibleCount() >= MAX_VISIBLE) {
            const oldest = this.standing()[0];
            if (oldest) this.dismiss(oldest);
        }
        if (this.visibleCount() >= MAX_VISIBLE) {
            this.queue.push(opts);
            return;
        }

        this.renderToast(opts);
    }

    private durationOf(o: ToastOptions): number | null {
        return o.duration ?? toastDuration(o.type ?? 'success', `${o.title ?? ''}${o.message}`, !!o.action);
    }

    /** The toasts on screen that no timer will take away, oldest first. */
    private standing(): HTMLElement[] {
        const toasts = this.container?.querySelectorAll<HTMLElement>('.toast:not(.toast--leaving)') ?? [];
        return Array.from(toasts).filter(t => !this.timers.has(t));
    }

    private keyOf(o: ToastOptions): string {
        return `${o.type ?? 'success'}|${o.title ?? ''}|${o.message}`;
    }

    private visibleCount(): number {
        return this.container?.querySelectorAll('.toast:not(.toast--leaving)').length ?? 0;
    }

    private findVisibleByKey(key: string): HTMLElement | null {
        const toasts = this.container?.querySelectorAll('.toast:not(.toast--leaving)');
        if (!toasts) return null;
        for (const t of Array.from(toasts)) {
            if ((t as HTMLElement).dataset.key === key) return t as HTMLElement;
        }
        return null;
    }

    private renderToast(opts: ToastOptions) {
        const container = this.container;
        if (!container) return;

        const type = opts.type ?? 'success';
        const duration = this.durationOf(opts);

        const toast = document.createElement('div');
        toast.className = `toast toast--${type}`;
        toast.dataset.key = this.keyOf(opts);
        // Errors interrupt (assertive); everything else is announced politely.
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        toast.innerHTML = toastHtml(opts, { close: i18n.t('general.close') || 'Close', action: opts.action?.label }, duration !== null);

        // A picture that cannot be loaded leaves the badge on an empty tile rather than a broken image.
        toast.querySelector('img')?.addEventListener('error', e => (e.target as HTMLElement).remove());
        toast.querySelector('.toast__action')?.addEventListener('click', () => {
            try {
                opts.action!.onClick();
            } catch (e) {
                console.error('Toast action handler failed', e);
            }
            this.dismiss(toast);
        });
        toast.querySelector('.toast__close')!.addEventListener('click', () => this.dismiss(toast));

        // The time stops while the pointer or the keyboard is on the toast (the ring stops via CSS).
        const held = () => toast.matches(':hover, :focus-within');
        for (const on of ['mouseenter', 'focusin']) toast.addEventListener(on, () => this.pause(toast));
        toast.addEventListener('mouseleave', () => { if (!held()) this.resume(toast); });
        toast.addEventListener('focusout', () => setTimeout(() => { if (!held()) this.resume(toast); }));

        container.appendChild(toast);
        this.raise(container);
        requestAnimationFrame(() => toast.classList.add('toast--visible'));

        if (duration !== null) this.startTimer(toast, duration);
    }

    private startTimer(toast: HTMLElement, remaining: number) {
        toast.style.setProperty('--toast-duration', `${remaining}ms`);
        const handle = window.setTimeout(() => this.dismiss(toast), remaining);
        this.timers.set(toast, { remaining, startedAt: Date.now(), handle });
    }

    private pause(toast: HTMLElement) {
        const t = this.timers.get(toast);
        if (!t || !t.handle) return;
        clearTimeout(t.handle);
        t.handle = 0;
        t.remaining = Math.max(0, t.remaining - (Date.now() - t.startedAt));
    }

    private resume(toast: HTMLElement) {
        const t = this.timers.get(toast);
        if (!t || t.handle) return;
        t.startedAt = Date.now();
        t.handle = window.setTimeout(() => this.dismiss(toast), t.remaining);
    }

    /** The same thing said again: the toast that says it comes in once more, with its whole time ahead. */
    private restart(toast: HTMLElement, duration: number | null) {
        const parts = [toast, ...Array.from(toast.querySelectorAll<SVGElement>('.toast__ring circle'))];
        for (const part of parts) part.style.animation = 'none';
        void toast.offsetWidth; // force reflow so the animations restart
        for (const part of parts) part.style.animation = '';
        toast.classList.add('toast--again');

        const t = this.timers.get(toast);
        if (t) clearTimeout(t.handle);
        if (duration !== null) this.startTimer(toast, duration);
    }

    private dismiss(toast: HTMLElement) {
        if (toast.classList.contains('toast--leaving')) return;
        const t = this.timers.get(toast);
        if (t) clearTimeout(t.handle);
        this.timers.delete(toast);

        toast.classList.add('toast--leaving');
        toast.classList.remove('toast--visible');
        window.setTimeout(() => {
            toast.remove();
            this.pump();
            if (!this.container?.children.length) this.lower();
        }, EXIT_MS);
    }

    /** Puts the toasts on top of whatever was opened last: opening again moves the popover to the front of the top layer. */
    private raise(container: HTMLElement) {
        try {
            if (container.matches(':popover-open')) container.hidePopover();
            container.showPopover();
        } catch {
            // No popover support: the toasts stay where the stylesheet puts them.
        }
    }

    private lower() {
        try {
            this.container?.hidePopover();
        } catch {
            // Already closed.
        }
    }

    private pump() {
        if (!this.queue.length) return;
        if (this.visibleCount() >= MAX_VISIBLE) return;
        const next = this.queue.shift();
        if (next) this.renderToast(next);
    }

    private render() {
        this.shadowRoot!.innerHTML = `
            <style>${css}</style>
            ${template()}
        `;
    }
}

if (!customElements.get('app-notifier')) {
    customElements.define('app-notifier', AppNotifier);
}
