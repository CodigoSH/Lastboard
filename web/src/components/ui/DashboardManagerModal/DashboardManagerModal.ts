import { escapeHtml } from '../../../services/escape';
import { dashboardStore } from '../../../store/dashboardStore';
import { i18n } from '../../../services/i18n';
import { adoptSharedStyles } from '../../../services/sharedStyles';
import { Dashboard } from '../../../types';
import { dashboardManagerTemplate } from './DashboardManagerModal.template';
import { createFocusTrap, FocusTrap } from '../../../services/focusTrap';
import { bindTouchReorder } from '../../../services/touchReorder';
import { canDeleteDashboard, syncOrder } from './dashboardOrder';
import { deleteDashboard, renameDashboard } from './dashboardActions';
import { saveErrorMessage } from '../../../services/saveError';
import { eventBus, EVENTS } from '../../../services/EventBus';
import { isAdministrator } from '../../../services/access';
import { userStore } from '../../../store/userStore';
import { peopleIcon } from '../SharePage/SharePage.template';
import css from './DashboardManagerModal.css' with { type: 'text' };

/** Boards are shared by whoever runs the program, with the accounts there are. The demo has none. */
const canShare = () => isAdministrator(userStore.getUser()) && !window.LASTBOARD_CONFIG?.demo_mode;

export class DashboardManagerModal extends HTMLElement {
    private _dashboards: Dashboard[] = [];
    private _dragSrcIndex: number = -1;
    private _dragAbortController: AbortController | null = null;
    private _dragFromHandle: boolean = false;
    private _focusTrap: FocusTrap | null = null;
    private _unsubscribe: (() => void) | null = null;

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
    }

    connectedCallback() {
        const state = dashboardStore.getState();
        this._dashboards = state.dashboards.toSorted((a, b) => a.position - b.position);
        this.render();
        this.bindEvents();
        // Renaming or deleting happens at once, in the store; the list being
        // arranged here follows it without losing the order the person made.
        this._unsubscribe = dashboardStore.subscribe((s) => {
            const next = syncOrder(this._dashboards, s.dashboards);
            if (JSON.stringify(next) === JSON.stringify(this._dashboards)) return;
            this._dashboards = next;
            this._renderList();
        });
    }

    disconnectedCallback() {
        this._unsubscribe?.();
        this._unsubscribe = null;
    }

    private _renderList() {
        const list = this.shadowRoot?.getElementById('list');
        if (!list) return;
        list.innerHTML = this._dashboards.map((d, i) => this._renderItem(d, i)).join('');
        this._bindDrag();
    }

    private render() {
        const itemsHtml = this._dashboards.map((d, i) => this._renderItem(d, i)).join('');
        this.shadowRoot!.innerHTML = dashboardManagerTemplate(itemsHtml, css);
    }

    private _renderItem(d: Dashboard, index: number): string {
        const canDelete = canDeleteDashboard(this._dashboards.filter(o => o.shared_by === undefined).length);
        const name = escapeHtml(i18n.t(d.name));
        // Somebody else's is here to be put in its place among the rest, and for nothing else.
        const theirs = d.shared_by !== undefined;
        const said = theirs ? i18n.t('share.from', { person: d.shared_by ?? '' })
            : d.shared_with?.length ? i18n.t('share.seen_by', { people: i18n.formatList(d.shared_with) }) : '';
        return `
            <div class="item" draggable="true" data-index="${index}" data-id="${d.id}">
                <span class="item-dot ${d.is_default ? 'is-default' : ''}"></span>
                <span class="item-name">${name}${said ? `<small>${escapeHtml(said)}</small>` : ''}</span>
                ${theirs ? '' : `${canShare() ? `<button type="button" class="item-action${d.shared_with?.length ? ' on' : ''}" data-action="share" title="${i18n.t('share.title')}" aria-label="${i18n.t('share.title')}: ${name}">${peopleIcon(16)}</button>` : ''}
                <button type="button" class="item-action" data-action="rename" title="${i18n.t('dashboard.rename')}" aria-label="${i18n.t('dashboard.rename')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button type="button" class="item-action item-action--danger" data-action="delete" title="${i18n.t(canDelete ? 'dashboard.delete' : 'dashboard.cannot_delete_last')}" aria-label="${i18n.t('dashboard.delete')}" ${canDelete ? '' : 'disabled'}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>`}
                <span class="drag-handle" role="button" tabindex="0" title="${i18n.t('dashboard.move_keys')}" aria-label="${name}. ${i18n.t('dashboard.move_keys')}">
                    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <circle cx="9" cy="6" r="1.5" fill="currentColor"/>
                        <circle cx="15" cy="6" r="1.5" fill="currentColor"/>
                        <circle cx="9" cy="12" r="1.5" fill="currentColor"/>
                        <circle cx="15" cy="12" r="1.5" fill="currentColor"/>
                        <circle cx="9" cy="18" r="1.5" fill="currentColor"/>
                        <circle cx="15" cy="18" r="1.5" fill="currentColor"/>
                    </svg>
                </span>
            </div>
        `;
    }

    private bindEvents() {
        const sr = this.shadowRoot!;

        sr.getElementById('btn-close')!.addEventListener('click', () => this._close());
        sr.getElementById('btn-cancel')!.addEventListener('click', () => this._close());
        sr.getElementById('overlay')!.addEventListener('click', (e) => {
            if (e.target === sr.getElementById('overlay')) this._close();
        });
        sr.getElementById('btn-save')!.addEventListener('click', () => this._save());

        const sheet = sr.querySelector<HTMLElement>('.sheet');
        if (sheet) {
            this._focusTrap = createFocusTrap(sheet, { onEscape: () => this._close() });
        }

        this._bindDrag();
    }

    private _bindDrag() {
        if (this._dragAbortController) {
            this._dragAbortController.abort();
        }
        this._dragAbortController = new AbortController();
        const signal = this._dragAbortController.signal;
        const list = this.shadowRoot!.getElementById('list')!;

        // Rename and delete sit beside the handle and are only ever pressed on purpose.
        list.addEventListener('click', (e) => {
            const btn = (e.target as HTMLElement).closest('.item-action') as HTMLButtonElement | null;
            if (!btn || btn.disabled) return;
            const row = btn.closest('[data-id]') as HTMLElement | null;
            const dash = this._dashboards.find(d => d.id === Number(row?.dataset.id));
            if (!dash) return;
            if (btn.dataset.action === 'share') { this._close(); eventBus.emit(EVENTS.SHOW_SHARE_PAGE, { sel: String(dash.id) }); }
            else if (btn.dataset.action === 'rename') renameDashboard(dash.id, dash.name);
            else if (btn.dataset.action === 'delete' && canDeleteDashboard(this._dashboards.filter(o => o.shared_by === undefined).length)) deleteDashboard(dash.id);
        }, { signal });

        // The handle by keyboard: the arrows move the board one place, and the focus goes with it.
        list.addEventListener('keydown', (e) => {
            const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
            if (!step || !(e.target as HTMLElement).closest('.drag-handle')) return;
            e.preventDefault();
            const from = Number((e.target as HTMLElement).closest<HTMLElement>('[data-index]')?.dataset.index);
            const to = from + step;
            if (to < 0 || to >= this._dashboards.length) return;
            const moved = this._dashboards.splice(from, 1)[0];
            this._dashboards.splice(to, 0, moved);
            this._renderList();
            this.shadowRoot!.querySelectorAll<HTMLElement>('.drag-handle')[to]?.focus();
        }, { signal });

        // Track whether mousedown originated on the drag handle
        list.addEventListener('mousedown', (e) => {
            this._dragFromHandle = !!(e.target as HTMLElement).closest('.drag-handle');
        }, { signal });

        list.addEventListener('dragstart', (e) => {
            if (!this._dragFromHandle) { e.preventDefault(); return; }
            const el = (e.target as HTMLElement).closest('[data-index]') as HTMLElement | null;
            if (!el) { e.preventDefault(); return; }
            this._dragSrcIndex = parseInt(el.dataset.index!);
            el.classList.add('dragging');
            e.dataTransfer!.effectAllowed = 'move';
        }, { signal });

        list.addEventListener('dragend', (e) => {
            const el = (e.target as HTMLElement).closest('[data-index]') as HTMLElement | null;
            if (el) el.classList.remove('dragging');
            list.querySelectorAll('.item').forEach(i => i.classList.remove('drag-over'));
        }, { signal });

        list.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer!.dropEffect = 'move';
            const el = (e.target as HTMLElement).closest('[data-index]') as HTMLElement | null;
            if (!el) return;
            list.querySelectorAll('.item').forEach(i => i.classList.remove('drag-over'));
            el.classList.add('drag-over');
        }, { signal });

        list.addEventListener('drop', (e) => {
            e.preventDefault();
            const el = (e.target as HTMLElement).closest('[data-index]') as HTMLElement | null;
            if (!el) return;
            const destIndex = parseInt(el.dataset.index!);
            if (this._dragSrcIndex === destIndex) return;

            const moved = this._dashboards.splice(this._dragSrcIndex, 1)[0];
            this._dashboards.splice(destIndex, 0, moved);

            list.innerHTML = this._dashboards.map((d, i) => this._renderItem(d, i)).join('');
            this._bindDrag();
        }, { signal });

        this._bindTouchDrag(list, signal);
    }

    private _bindTouchDrag(list: HTMLElement, signal: AbortSignal) {
        bindTouchReorder(list, {
            rows: '.item',
            host: this.shadowRoot!,
            signal,
            onMove: (from, to) => {
                const moved = this._dashboards.splice(from, 1)[0];
                this._dashboards.splice(to, 0, moved);
                list.innerHTML = this._dashboards.map((d, i) => this._renderItem(d, i)).join('');
                this._bindDrag();
            },
        });
    }

    private async _save() {
        const ids = this._dashboards.map(d => d.id);
        try {
            await dashboardStore.reorderDashboards(ids);
        } catch (err) {
            // The window stays, with the order made in it, to be saved again.
            window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error');
            return;
        }
        this._close();
    }

    private _close() {
        this._focusTrap?.release();
        this._focusTrap = null;
        this.remove();
    }
}

if (!customElements.get('dashboard-manager-modal')) {
    customElements.define('dashboard-manager-modal', DashboardManagerModal);
}
