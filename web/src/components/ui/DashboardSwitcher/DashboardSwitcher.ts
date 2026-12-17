import { template } from './DashboardSwitcher.template';
import { dashboardStore } from '../../../store/dashboardStore';
import { Dashboard } from '../../../types';
import { accessAllows } from '../../../services/access';
import { arrowTarget } from '../../../services/menuKeys';
import { userStore } from '../../../store/userStore';
import css from './DashboardSwitcher.css' with { type: 'text' };

interface DashboardSwitcherState {
    dropdownActive: boolean;
    dashboards: Dashboard[];
    currentDashboardId: number | null;
}

class DashboardSwitcher extends HTMLElement {
    private state: DashboardSwitcherState = {
        dropdownActive: false,
        dashboards: [],
        currentDashboardId: null
    };

    private _unsubscribeDashboard: (() => void) | undefined;
    private _unsubscribeUser: (() => void) | undefined;
    private _windowClickHandler: ((e: Event) => void) | undefined;

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
    }

    connectedCallback() {
        this.render();
        this.setupListeners();
        
        // Managing the boards is editing them: the button follows the permission.
        this._unsubscribeUser = userStore.subscribe(() => this.render());

        this._unsubscribeDashboard = dashboardStore.subscribe((storeState) => {
            const sameDashboards = JSON.stringify(this.state.dashboards) === JSON.stringify(storeState.dashboards);
            const sameId = this.state.currentDashboardId === storeState.currentDashboardId;
            
            if (!sameDashboards || !sameId) {
                this.state.dashboards = storeState.dashboards;
                this.state.currentDashboardId = storeState.currentDashboardId;
                this.render();
            }
        });
    }

    disconnectedCallback() {
        if (this._unsubscribeUser) this._unsubscribeUser();
        if (this._unsubscribeDashboard) {
            this._unsubscribeDashboard();
        }
        if (this._windowClickHandler) {
            window.removeEventListener('click', this._windowClickHandler);
        }
    }

    setupListeners() {
        const root = this.shadowRoot!;

        root.addEventListener('click', (e: Event) => {
            const target = e.target as HTMLElement;

            // Trigger Button
            const trigger = target.closest('.switcher-trigger');
            if (trigger) {
                e.stopPropagation();
                this.state.dropdownActive = !this.state.dropdownActive;
                this.render();
                // A press from the keyboard carries no click count: the focus stays with what it opened.
                if ((e as MouseEvent).detail === 0) this.focusOn(this.state.dropdownActive ? '.switcher-item.is-active' : '.switcher-trigger');
                return;
            }

            // Manage order button
            const manageBtn = target.closest('.switcher-manage-btn') as HTMLElement;
            if (manageBtn) {
                e.stopPropagation();
                this.state.dropdownActive = false;
                this.render();
                const modal = document.createElement('dashboard-manager-modal');
                document.body.appendChild(modal);
                return;
            }

            const item = target.closest('.switcher-item') as HTMLElement;
            if (item) {
                e.stopPropagation();
                const action = item.dataset.action;
                const id = item.dataset.id;
                
                if (id && !action) {
                    // Whatever was on top of the board closes first. It goes out on the window and before the
                    // switch: switching redraws the bar, and an event sent afterwards from this switcher, by then
                    // no longer on the page, reaches nobody.
                    window.dispatchEvent(new CustomEvent('dashboard-picked'));
                    dashboardStore.switchDashboard(Number(id));
                }
                
                this.state.dropdownActive = false;
                this.render();
                if ((e as MouseEvent).detail === 0) this.focusOn('.switcher-trigger');
                return;
            }
        });

        root.addEventListener('keydown', (e: Event) => {
            if (!this.state.dropdownActive) return;
            const key = (e as KeyboardEvent).key;
            if (key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                this.state.dropdownActive = false;
                this.render();
                this.focusOn('.switcher-trigger');
                return;
            }
            const items = Array.from(root.querySelectorAll<HTMLElement>('.switcher-item, .switcher-manage-btn'));
            const next = arrowTarget(key, items, root.activeElement as HTMLElement | null);
            if (next) {
                e.preventDefault();
                next.focus();
            }
        });

        // Window click to close dropdown
        this._windowClickHandler = (e: Event) => {
            if (this.state.dropdownActive) {
                const path = e.composedPath();
                if (!path.includes(this)) {
                    this.state.dropdownActive = false;
                    this.render();
                }
            }
        };
        
        window.addEventListener('click', this._windowClickHandler);
    }

    private focusOn(selector: string) {
        this.shadowRoot!.querySelector<HTMLElement>(selector)?.focus();
    }

    render() {
        this.shadowRoot!.innerHTML = `
            <style>${css}</style>
            ${template({
                dashboards: this.state.dashboards,
                currentDashboardId: this.state.currentDashboardId,
                dropdownActive: this.state.dropdownActive,
                canManage: accessAllows(userStore.getUser(), 'board_edit')
            })}
        `;
    }
}

if (!customElements.get('dashboard-switcher')) {
    customElements.define('dashboard-switcher', DashboardSwitcher);
}
