import css from './LookStylesModal.css' with { type: 'text' };
import { adoptSharedStyles } from '../../../services/sharedStyles';
import { isBackdropClick } from '../../../services/dialogBackdrop';
import { askFirst } from '../../../services/askFirst';
import { escapeHtml as esc } from '../../../services/escape';
import { i18n } from '../../../services/i18n';
import { isEnter } from '../../../services/imeKeys';
import { saveErrorMessage } from '../../../services/saveError';
import { fetchStyles, saveStyles, styleIsFor, STYLE_NAME_MAX, STYLES_MAX, type SavedStyle, type StyleKind } from '../../../services/lookStyles';
import { PLAIN_LOOK, tileStyle, type Look } from '../../../services/widgetLook';

export interface LookStylesOptions {
    /** The styles of another kind of tile are listed but cannot be put on this one; a new one is of this kind. */
    kind: StyleKind;
    /** The look on the form now: what is saved as a new style. */
    current: Look;
    /** Opened to save the current look: the new style waits for its name. */
    adding: boolean;
    apply(style: Look): void;
    /** Goes back to the look every tile starts with, the one nothing was customised on. */
    reset(): void;
}

const ICONS = {
    apply: '<path d="M20 6 9 17l-5-5"/>',
    edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4z"/>',
    remove: '<path d="M3 6h18M8 6V4h8v2m2 0-1 14H7L6 6"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
};
const icon = (name: keyof typeof ICONS) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);

const action = (name: string, label: string, drawing: keyof typeof ICONS, danger = false) =>
    `<button type="button" class="item-action${danger ? ' item-action--danger' : ''}" data-action="${name}" title="${esc(label)}" aria-label="${esc(label)}">${icon(drawing)}</button>`;

/** Every value in a look has been read, so none of this can leave the attribute. */
const swatch = (look: Look) => {
    const line = look.accent || look.pillColour || look.ink;
    return `<span class="swatch" style="${tileStyle(look, false)}${line ? ` --line: ${line};` : ''}"></span>`;
};

export class LookStylesModal extends HTMLElement {
    private options: LookStylesOptions | null = null;
    private styles: SavedStyle[] = [];
    private editing = -1;
    /** The row being named is not saved yet: cancelling takes it away. */
    private fresh = false;
    private busy = false;

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
    }

    async open(options: LookStylesOptions): Promise<void> {
        this.options = options;
        this.shadowRoot!.innerHTML = `<style>${css}</style>
            <dialog class="dialog-base" aria-labelledby="ls-title">
                <div class="modal-header">
                    <h2 class="modal-title" id="ls-title">${esc(t('widget.look.styles'))}</h2>
                    <button type="button" class="modal-close" data-action="close" aria-label="${esc(t('general.close'))}">${icon('close')}</button>
                </div>
                <div class="list"></div>
                <p class="note" role="status"></p>
            </dialog>`;
        const dialog = this.shadowRoot!.querySelector('dialog')!;
        dialog.addEventListener('click', e => {
            if (isBackdropClick(dialog, e)) return this.close();
            void this.act(e.target as HTMLElement);
        });
        dialog.addEventListener('keydown', e => {
            if (!isEnter(e) || !(e.target as HTMLElement).matches('input.name')) return;
            e.preventDefault();
            void this.commit();
        });
        dialog.addEventListener('close', () => this.remove());
        dialog.showModal();
        try {
            this.styles = await fetchStyles();
        } catch {
            // Without the list there is nothing to change: saving over it would lose what it holds.
            this.say(t('general.error'));
            return;
        }
        if (options.adding) this.add();
        this.draw();
    }

    private close() {
        this.shadowRoot!.querySelector('dialog')?.close();
    }

    private say(text: string) {
        const note = this.shadowRoot!.querySelector('.note');
        if (note) note.textContent = text;
    }

    private add() {
        if (this.styles.length >= STYLES_MAX) {
            this.say(t('widget.look.style_limit', { n: i18n.formatNumber(STYLES_MAX) }));
            return;
        }
        const { kind, current } = this.options!;
        const n = this.styles.filter(s => styleIsFor(s, kind)).length + 1;
        this.styles.push({ name: t('widget.look.style_default', { n: i18n.formatNumber(n) }), kind, look: current });
        this.editing = this.styles.length - 1;
        this.fresh = true;
    }

    /** Leaves whatever was being named. */
    private settle() {
        if (this.fresh && this.editing >= 0) this.styles.splice(this.editing, 1);
        this.editing = -1;
        this.fresh = false;
    }

    /** Saves a new list and takes it; on a failure the old one stays, and why is said. */
    private async keep(next: SavedStyle[], done: string): Promise<boolean> {
        this.busy = true;
        try {
            await saveStyles(next);
        } catch (err) {
            this.say(saveErrorMessage(err, t));
            return false;
        } finally {
            this.busy = false;
        }
        this.styles = next;
        this.say(done);
        return true;
    }

    private async commit() {
        const input = this.shadowRoot!.querySelector<HTMLInputElement>('input.name');
        const style = this.styles[this.editing];
        if (!input || !style || this.busy) return;
        const replace = this.shadowRoot!.querySelector<HTMLInputElement>('#ls-same')?.checked;
        const next = this.styles.map((s, i) => i !== this.editing ? s
            : { ...s, name: input.value.trim() || s.name, look: replace ? this.options!.current : s.look });
        if (!await this.keep(next, t('widget.look.style_saved'))) return;
        const row = this.editing;
        this.editing = -1;
        this.fresh = false;
        this.draw();
        this.refocus(`[data-i="${row}"] [data-action="edit"]`);
    }

    private async act(target: HTMLElement) {
        const button = target.closest<HTMLElement>('[data-action]');
        if (!button || this.busy) return;
        const name = button.dataset.action!;
        const at = Number(button.closest<HTMLElement>('[data-i]')?.dataset.i ?? -1);
        this.say('');
        if (name === 'close') return this.close();
        if (name === 'ok') return this.commit();
        if (name === 'original') return this.original();
        if (name === 'apply') return this.apply(at);
        if (name === 'delete') return this.removeAt(at);
        // A row not saved yet goes when another is taken up, and the ones after it move down.
        const gone = this.fresh && this.editing >= 0 && this.editing < at;
        this.settle();
        const row = gone ? at - 1 : at;
        if (name === 'edit') this.editing = row;
        this.draw();
        if (name !== 'edit') this.refocus(`[data-i="${row}"] [data-action="edit"]`);
    }

    private async apply(at: number) {
        const style = this.styles[at];
        if (!style || !styleIsFor(style, this.options!.kind)) return;
        const yes = await askFirst(t('widget.look.styles'), t('widget.look.style_apply_ask', { name: style.name }), t('widget.look.style_apply'));
        if (!yes) return;
        this.options!.apply(style.look);
        this.say(t('widget.look.style_applied', { name: style.name }));
    }

    private async original() {
        if (!await askFirst(t('widget.look.reset'), t('widget.look.reset_ask'), t('widget.look.reset'))) return;
        this.options!.reset();
        this.close();
    }

    private async removeAt(at: number) {
        const style = this.styles[at];
        if (!style || !await askFirst(t('widget.look.styles'), t('widget.look.style_delete_ask', { name: style.name }), t('general.delete'), true)) return;
        // A row still being named is not part of the list that is saved.
        const gone = this.fresh && this.editing >= 0 && this.editing < at;
        this.settle();
        const row = gone ? at - 1 : at;
        if (!await this.keep(this.styles.filter((_, i) => i !== row), '')) return;
        this.draw();
        this.refocus('.item-action');
    }

    /** The button that was pressed is gone with its row: the keyboard goes to the one that stands for it. */
    private refocus(selector: string) {
        const root = this.shadowRoot!;
        (root.querySelector<HTMLElement>(`.list ${selector}`) ?? root.querySelector<HTMLElement>('.modal-close'))?.focus();
    }

    private row(style: SavedStyle, i: number): string {
        const fits = styleIsFor(style, this.options!.kind);
        if (i === this.editing) {
            return `<div class="item item--naming" data-i="${i}">${swatch(style.look)}
                <input class="name" maxlength="${STYLE_NAME_MAX}" value="${esc(style.name)}" aria-label="${esc(t('widget.look.style_name'))}">
                ${action('ok', t('general.save'), 'apply')}${action('cancel', t('general.cancel'), 'close')}</div>
                ${this.fresh || !fits ? '' : `<label class="same"><input type="checkbox" class="tick" id="ls-same">${esc(t('widget.look.style_replace'))}</label>`}`;
        }
        const kind = style.kind ?? 'any';
        return `<div class="item${fits ? '' : ' item--off'}" data-i="${i}">
            <button type="button" class="item-main" data-action="apply"${fits ? '' : ' disabled'}>
                ${swatch(style.look)}
                <span class="item-name">${esc(style.name)}</span>
                <span class="kind kind--${kind}">${esc(t(style.kind ? `type.${style.kind}` : 'widget.look.style_kind_any'))}</span>
            </button>
            ${action('edit', t('general.edit'), 'edit')}${action('delete', t('general.delete'), 'remove', true)}</div>`;
    }

    private draw() {
        const list = this.shadowRoot!.querySelector('.list');
        if (!list) return;
        // First, the look every tile starts with: not saved, so not edited or deleted.
        const original = this.options!.adding ? '' : `<div class="item item--original">
            <button type="button" class="item-main" data-action="original">${swatch(PLAIN_LOOK)}<span class="item-name">${esc(t('widget.look.reset'))}</span></button></div>`;
        list.innerHTML = original + (this.styles.map((s, i) => this.row(s, i)).join('')
            || `<p class="empty">${esc(t('widget.look.styles_empty'))}</p>`);
        const input = list.querySelector<HTMLInputElement>('input.name');
        input?.focus();
        input?.select();
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('look-styles-modal')) {
    customElements.define('look-styles-modal', LookStylesModal);
}

/** Opens the window over whatever is open; it goes when it is closed. */
export function openLookStyles(options: LookStylesOptions): void {
    const modal = document.createElement('look-styles-modal') as LookStylesModal;
    document.body.appendChild(modal);
    void modal.open(options);
}
