import { shell, body, noteListHtml, piecesOf, releaseUrl, stepAt, stillRunning, viewOf, DOCKER_COMMAND, type UpdateModalData, type UpdateView } from './UpdateModal.template';
import { adoptSharedStyles } from '../../../services/sharedStyles';
import { copyText } from '../../../services/copyText';
import { i18n } from '../../../services/i18n';
import { nextChoice } from '../../../services/radioKeys';
import { countChanges, NOTE_KINDS, parseReleaseNotes, type ReleaseNotes } from '../../../services/releaseNotes';
import { updateStore, UpdateState } from '../../../store/updateStore';
import { UPDATE_STEPS } from '../../../services/UpdateService';
import { BRAND_CSS } from '../brand/brandMark';
import css from './UpdateModal.css' with { type: 'text' };

const CHANGELOG_URL = 'https://git.codigosh.com/CodigoSH/Lastboard/releases';

/** How long "you now have it" stays on screen before the page reloads: what its line takes to fill. */
const RELOAD_DELAY_MS = 2700;

/** Loads the new version on the board, and not on the settings the update was started from. */
const backToBoard = () => {
    history.replaceState(null, '', window.location.pathname);
    window.location.reload();
};

/**
 * The one place an update happens.
 *
 * It owns the whole flow — what the version brings, progress, restart, outcome —
 * instead of spreading it across a card in the settings panel, a generic confirm
 * dialog and a line of status text. State comes from updateStore, so closing the
 * settings drawer or a background version check cannot disturb a running update.
 */
export class UpdateModal extends HTMLElement {
    private dialog: HTMLDialogElement | null = null;
    private unsubscribeStore: (() => void) | undefined;
    private unsubscribeI18n: (() => void) | undefined;
    private renderedView: UpdateView | null = null;
    private reloadTimer: ReturnType<typeof setTimeout> | null = null;
    /** Whether the notes are being read, and which kind of change. */
    private reading = false;
    private tab = 0;
    private notes: ReleaseNotes = parseReleaseNotes();

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
    }

    connectedCallback() {
        // The dialog is built once and kept; only its body changes afterwards.
        this.shadowRoot!.innerHTML = `<style>${BRAND_CSS}${css}</style>${shell()}`;
        this.dialog = this.shadowRoot!.getElementById('modal') as HTMLDialogElement;

        this.shadowRoot!.addEventListener('click', this.onClick);
        this.shadowRoot!.addEventListener('keydown', this.onKey);
        if (this.dialog) {
            // Escape must not abandon a running update: there is nothing to
            // return to, and the process would carry on unobserved.
            this.dialog.addEventListener('cancel', this.onCancel);
            this.dialog.addEventListener('close', this.onClose);
        }

        this.unsubscribeStore = updateStore.subscribe(state => this.applyState(state));
        this.unsubscribeI18n = i18n.subscribe(() => {
            if (this.dialog?.open) this.renderBody();
        });
    }

    disconnectedCallback() {
        this.shadowRoot?.removeEventListener('click', this.onClick);
        this.shadowRoot?.removeEventListener('keydown', this.onKey);
        this.dialog?.removeEventListener('cancel', this.onCancel);
        this.dialog?.removeEventListener('close', this.onClose);
        if (this.unsubscribeStore) this.unsubscribeStore();
        if (this.unsubscribeI18n) this.unsubscribeI18n();
        if (this.reloadTimer) clearTimeout(this.reloadTimer);
    }

    /** Opens the modal on whatever the last check found. */
    open() {
        updateStore.reset();
        this.reading = false;
        this.tab = 0;
        this.renderBody();
        if (!this.dialog?.open) this.dialog?.showModal();
    }

    private close() {
        if (updateStore.isBusy()) return;
        this.dialog?.close();
    }

    // ── Events (delegated once, so a re-rendered body never stacks handlers) ──

    private onClick = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;

        // Clicking the backdrop reports the dialog itself as the target.
        if (target === this.dialog) {
            this.close();
            return;
        }

        const kind = target.closest<HTMLElement>('[data-kind]');
        if (kind) {
            this.openKind(Number(kind.dataset.kind));
            return;
        }

        const action = target.closest?.('#modal-close, #modal-back, #btn-install, #btn-retry, #btn-copy');
        if (!action) return;

        switch (action.id) {
            case 'modal-close':
                this.close();
                break;
            case 'modal-back':
                this.reading = false;
                this.renderBody();
                this.focusOn(`[data-kind="${this.tab}"]`);
                break;
            case 'btn-copy':
                this.copyCommand(action as HTMLElement);
                break;
            case 'btn-install':
            case 'btn-retry':
                this.start();
                break;
        }
    };

    /** Left and right move between the kinds of change, as in any row of tabs. */
    private onKey = (e: Event) => {
        const ev = e as KeyboardEvent;
        if (ev.key === 'Escape' && updateStore.isBusy()) {
            ev.preventDefault();
            return;
        }
        const tab = (ev.target as HTMLElement | null)?.closest?.<HTMLElement>('[role="tab"]');
        if (!tab || ev.altKey || ev.ctrlKey || ev.metaKey || /^Arrow(Up|Down)$/.test(ev.key)) return;
        const to = nextChoice(this.tab, this.notes.kinds.length, ev.key, getComputedStyle(tab).direction === 'rtl');
        if (to === null) return;
        ev.preventDefault();
        this.openKind(to);
    };

    private onCancel = (e: Event) => {
        if (updateStore.isBusy()) e.preventDefault();
    };

    /**
     * A browser asks before closing only once: a second Escape in a row, or one with no click before it, closes the
     * dialog without the question. If that happens while the update runs, the window comes back.
     */
    private onClose = () => {
        if (updateStore.isBusy()) this.dialog?.showModal();
    };

    private focusOn(selector: string) {
        this.shadowRoot?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    }

    private async copyCommand(button: HTMLElement) {
        if (!(await copyText(DOCKER_COMMAND))) return;
        const was = button.getAttribute('aria-label') ?? '';
        if (button.classList.contains('is-done')) return;
        button.classList.add('is-done');
        button.setAttribute('aria-label', button.dataset.done ?? was);
        setTimeout(() => {
            button.classList.remove('is-done');
            button.setAttribute('aria-label', was);
        }, 1600);
    }

    // ── The notes ──

    private openKind(tab: number) {
        const root = this.shadowRoot;
        if (!root || !this.notes.kinds[tab]) return;
        this.tab = tab;
        if (this.renderedView !== 'notes') {
            this.reading = true;
            this.renderBody();
        } else {
            root.querySelectorAll<HTMLElement>('[role="tab"]').forEach((b, i) => {
                b.setAttribute('aria-selected', String(i === tab));
                b.tabIndex = i === tab ? 0 : -1;
            });
            const list = root.getElementById('notes-list');
            if (list) {
                list.setAttribute('aria-labelledby', `tab-${tab}`);
                list.innerHTML = `<ul>${noteListHtml(this.notes, tab)}</ul>`;
                list.scrollTop = 0;
            }
            this.placeInk();
        }
        this.focusOn(`#tab-${tab}`);
    }

    /** Puts the line under the open kind, and that kind where it can be seen when they do not all fit. */
    private placeInk() {
        const root = this.shadowRoot;
        const row = root?.getElementById('tabs');
        const ink = root?.getElementById('ink');
        const tab = root?.getElementById(`tab-${this.tab}`);
        if (!row || !ink || !tab) return;
        ink.style.left = `${tab.offsetLeft + 10}px`;
        ink.style.width = `${tab.offsetWidth - 20}px`;
        row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
    }

    // ── State → DOM ──

    private applyState(state: UpdateState) {
        if (!this.dialog?.open) return;

        // A new view is another layout; a step changing inside the same one is
        // not. Running and restarting draw the same thing, so moving between
        // them only turns the words over and lights the next piece of the mark.
        if (viewOf(state.phase, this.reading) !== this.renderedView) {
            this.renderBody();
            if (this.renderedView === 'run' || this.renderedView === 'done' || this.renderedView === 'err') this.focusOn('#um-title');
        } else if (this.renderedView === 'run') {
            this.syncRun(state);
        }

        if (state.phase === 'done' && !this.reloadTimer) {
            this.reloadTimer = setTimeout(backToBoard, RELOAD_DELAY_MS);
        }
    }

    private statuses(state: UpdateState) {
        return UPDATE_STEPS.map(id => state.steps[id]);
    }

    /** What is being done now. */
    private phrase(state: UpdateState): string {
        return i18n.t(`update.now.${UPDATE_STEPS[stepAt(this.statuses(state))]}`);
    }

    /** How far along it is. A signature that was not checked is said, never passed off as good. */
    private count(state: UpdateState): string {
        const count = i18n.t('update.step_of', {
            step: i18n.formatNumber(stepAt(this.statuses(state)) + 1),
            total: i18n.formatNumber(UPDATE_STEPS.length),
        });
        return state.steps.signature === 'skipped' ? `${count} · ${i18n.t('update.signature_unsigned')}` : count;
    }

    private syncRun(state: UpdateState) {
        const root = this.shadowRoot;
        const host = root?.getElementById('phase');
        const count = root?.getElementById('count');
        if (!host || !count) return;
        this.paintMark(state);

        const said = this.count(state);
        if (count.textContent !== said) count.textContent = said;

        const phrase = this.phrase(state);
        const now = host.querySelector('span:not(.is-out)');
        if (now?.textContent === phrase) return;
        host.querySelectorAll('span').forEach(old => {
            old.className = 'is-out';
            old.setAttribute('aria-hidden', 'true');
            setTimeout(() => old.remove(), 500);
        });
        const next = document.createElement('span');
        next.className = 'is-in';
        next.textContent = phrase;
        host.append(next);
        void next.offsetWidth;
        next.className = '';
    }

    /** The mark takes itself apart and fills in with the steps, and the board behind it lights up at their pace. */
    private paintMark(state: UpdateState) {
        const view = this.renderedView;
        if (!view || !this.dialog) return;
        this.dialog.dataset.view = view;
        const statuses = this.statuses(state);
        const pieces = piecesOf(view, statuses);
        this.dialog.querySelectorAll('.lb-mark__piece').forEach((el, i) => {
            el.classList.toggle('is-off', pieces[i] === 'off');
            el.classList.toggle('is-now', pieces[i] === 'now');
        });
        const lit = view === 'run' ? (stepAt(statuses) + 1) / UPDATE_STEPS.length : view === 'done' ? 1 : 0;
        this.dialog.querySelectorAll<SVGElement>('.lb-tiles rect').forEach(el =>
            el.classList.toggle('is-lit', Number(el.style.getPropertyValue('--r')) < lit));
    }

    // ── Data ──

    private buildData(state: UpdateState): UpdateModalData {
        const info = state.info;
        const latest = info?.latest_version || '';
        const current = info?.current_version || '';
        const safe = stillRunning(state.steps.install, state.steps.restart);
        const detail = state.errorDetail ? i18n.t(state.errorDetail) : '';

        return {
            view: viewOf(state.phase, this.reading),
            currentVersion: current,
            latestVersion: latest,
            outside: !!info?.is_docker || info?.replaceable === false,
            command: !!info?.is_docker,
            notes: this.notes,
            kindNames: Object.fromEntries(NOTE_KINDS.map(id => [id, i18n.t(`update.kind.${id}`)])),
            tab: this.tab,
            phrase: this.phrase(state),
            count: this.count(state),
            errorText: state.errorKey ? i18n.t(state.errorKey) : '',
            safeText: safe && current ? i18n.t('update.still_on', { version: current }) : detail,
            safe,
            changelogUrl: releaseUrl(CHANGELOG_URL, latest),
            text: {
                title: i18n.t('update.modal_title'),
                close: i18n.t('general.close'),
                back: i18n.t('general.back'),
                install: i18n.t('action.update_now'),
                retry: i18n.t('general.retry'),
                have: i18n.t('update.have', { version: current }),
                backup: i18n.t('update.backup_first'),
                changes: i18n.t('update.changes', { count: i18n.formatNumber(countChanges(this.notes)) }),
                whatsNew: i18n.t('update.whats_new', { version: latest }),
                changelog: i18n.t('general.changelog'),
                keepOpen: i18n.t('update.running_hint'),
                done: i18n.t('update.done_title', { version: latest }),
                doneBack: i18n.t('update.done_back'),
                errorTitle: i18n.t('update.error_title'),
                outside: i18n.t(info?.is_docker ? 'update.outside' : 'settings.image_desc'),
                copy: i18n.t('attention.copy'),
                copied: i18n.t('attention.copied'),
            },
        };
    }

    private renderBody() {
        const host = this.shadowRoot?.getElementById('modal-body');
        if (!host) return;
        const state = updateStore.getState();
        this.notes = parseReleaseNotes(state.info?.release_notes);
        // The notes may have changed under an open window: what it was open on may not be there.
        if (!this.notes.kinds[this.tab]) this.tab = 0;
        if (!this.notes.kinds.length) this.reading = false;
        const data = this.buildData(state);
        host.innerHTML = body(data);
        this.renderedView = data.view;
        this.paintMark(state);
        if (data.view === 'notes') this.placeInk();
    }

    private start() {
        const assetUrl = updateStore.getState().info?.asset_url;
        if (!assetUrl) return;
        updateStore.start(assetUrl);
    }
}

if (!customElements.get('update-modal')) {
    customElements.define('update-modal', UpdateModal);
}
