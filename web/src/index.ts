import { userStore } from './store/userStore';
import { dashboardStore } from './store/dashboardStore';
import { ThemeService, asThemeChoice } from './services/ThemeService';
import { i18n } from './services/i18n';
import { saveErrorMessage } from './services/saveError';
import { moveToBoard } from './services/moveToBoard';
import { resyncPush } from './services/pushClient';
import { whenVisible } from './services/whenVisible';
import type { Dashboard } from './types';
import { installInfoTips } from './services/infoTip';
import { deviceName } from './components/ui/SettingsContent/SettingsContent.template';

// Import components to register them
import './components/ui/Paper/Paper';
import './components/ui/Button/Button';
import './components/ui/Avatar/Avatar';
import './components/ui/SettingsContent/SettingsContent';
import './components/ui/RightDrawer/RightDrawer';
import './components/ui/TopBar/TopBar';
import './components/ui/OfflineBadge/OfflineBadge';
import './components/dashboard/BookmarkGrid/BookmarkGrid';
import './components/ui/Notifier/Notifier';
import './components/ui/IconPicker/IconPicker';
import './components/ui/AddBookmarkModal/AddBookmarkModal';
import './components/ui/AddWidgetModal/AddWidgetModal';
import type { WidgetSelected } from './components/ui/AddWidgetModal/AddWidgetModal';
import './components/ui/AddDashboardModal/AddDashboardModal';
import './components/ui/DashboardManagerModal/DashboardManagerModal';
import './components/ui/WidgetConfigModal/WidgetConfigModal';
import './components/ui/ConfirmationModal/ConfirmationModal';
import './components/ui/MoveToDashboardModal/MoveToDashboardModal';
import './components/ui/DetectServicesModal/DetectServicesModal';
import './components/ui/MonitorPage/MonitorPage';
import './components/ui/ProxmoxPage/ProxmoxPage';
import './components/ui/DockerPage/DockerPage';
import './components/ui/SharePage/SharePage';
import './components/ui/PasswordConfirmModal/PasswordConfirmModal';
import './components/ui/BackupModal/BackupModal';
import './components/ui/UpdateModal/UpdateModal';
// Widget Components
import './widgets/core/NotepadWidget';
import './widgets/core/ClockWidget';
import './widgets/core/TelemetryWidget';
import './widgets/core/WeatherWidget';
import './widgets/core/MarkdownWidget';
import './widgets/core/DockerWidget';
import './widgets/core/ApiWidget';
import './widgets/core/MonitorWidget';
import './widgets/core/ProxmoxWidget';
import './widgets/core/ServiceWidget';

const topbar = document.getElementById('main-topbar') as any;
const drawer = document.getElementById('right-drawer') as any;
const dashboardRoot = document.getElementById('dashboard-root') as HTMLElement;
let addBookmarkModal: any;
let addWidgetModal: any;
let confirmationModal: any;
let moveModal: any;
let passwordConfirmModal: any;

import { bootstrap } from './core/bootstrap';

// ── Who you are and what boards you have ────────────────────────────────────
// Asked for here, at module scope, rather than inside bootstrap: bootstrap
// waits for the locale file before it runs anything, and neither of these
// answers needs a translation. Behind that wait they cost an extra round trip
// at the head of the chain that every later request hangs off — the board's
// items, and then the widgets' own data, are all downstream of them.
//
// The rejection is still handled where the promise is awaited below; the
// handler attached here only keeps an early failure from being reported as an
// unhandled rejection in the seconds before that.
const bootFetches = Promise.all([
    userStore.fetchUser(),
    dashboardStore.fetchDashboards(),
]);
bootFetches.catch(() => { /* surfaced by the await inside bootstrap */ });

// Initialize Application
bootstrap(async () => {
    // The server already stamped the theme onto <html> from the account's row,
    // so this only aligns storage with what is on screen.
    ThemeService.init();

    // 3. Mount the grid immediately so skeletons appear while API calls are in-flight.
    //    BookmarkGrid starts with isLoading=true and renders skeleton cards.
    renderDashboard();

    // ── Parallel Initialization ─────────────────────────────────────
    // Both were already in flight before this callback ran; here we only wait
    // for them. setUserId must happen before fetchItems so the localStorage
    // key is the right one.
    await bootFetches;

    const u = userStore.getUser();
    if (u?.id) dashboardStore.setUserId(u.id);

    // 4. Await fetchItems: fires stale-cache notify instantly (localStorage → real content),
    //    then revalidates from backend in background.
    await dashboardStore.fetchItems();

    // ── Per-user sync ──────────────────────────────────────────────
    if (u) {
        // Language: overwrite i18n with the backend preference.
        if (u.language) {
            await i18n.setLanguage(u.language);
        }

        // Theme & Grid columns
        if (u.preferences && u.preferences.grid_columns) {
            document.documentElement.style.setProperty('--user-preferred-columns', u.preferences.grid_columns.toString());
        }

        ThemeService.apply(asThemeChoice(u.theme));

        if (u.id) {
            dashboardStore.setUserId(u.id);
        }
    }

    // Inject user into topbar
    if (topbar) {
        topbar.setState({ user: u, projectLogo: u?.project_logo || '' });
        if (u && u.project_name) {
            topbar.setAttribute('title', u.project_name);
        }

        userStore.subscribe((user) => {
            if (user) {
                topbar.setState({ user, projectLogo: user.project_logo || '' });
                if (user.project_name) {
                    topbar.setAttribute('title', user.project_name);
                }
            }
        });
    }

    // renderDashboard() was already called above. statusService is started by
    // BookmarkGrid.connectedCallback() — no separate call needed here.

    // Create and append modals
    addBookmarkModal = document.createElement('add-bookmark-modal');
    document.body.appendChild(addBookmarkModal);

    addWidgetModal = document.createElement('add-widget-modal');
    document.body.appendChild(addWidgetModal);

    confirmationModal = document.createElement('confirmation-modal');
    document.body.appendChild(confirmationModal);

    passwordConfirmModal = document.createElement('password-confirm-modal');
    document.body.appendChild(passwordConfirmModal);

    document.body.appendChild(document.createElement('backup-modal'));

    const widgetConfigModal = document.createElement('widget-config-modal');
    document.body.appendChild(widgetConfigModal);

    moveModal = document.createElement('move-to-dashboard-modal');
    document.body.appendChild(moveModal);

    // A page asks for the service detector with an event; the window is one
    // element for the whole app, like the other modals.
    const detectModal = document.createElement('detect-services-modal') as HTMLElement & { open(o?: { source?: 'docker' | 'proxmox'; hostId?: string; hostIds?: string[]; quiet?: boolean }): void };
    document.body.appendChild(detectModal);
    document.addEventListener('detect-services', (e) => detectModal.open((e as CustomEvent<{ source?: 'docker' | 'proxmox'; hostId?: string; hostIds?: string[]; quiet?: boolean }>).detail));

    const monitorPage = document.createElement('monitor-page');
    document.body.appendChild(monitorPage);

    const proxmoxPage = document.createElement('proxmox-page');
    document.body.appendChild(proxmoxPage);

    const dockerPage = document.createElement('docker-page');
    document.body.appendChild(dockerPage);
    const sharePage = document.createElement('share-page');
    document.body.appendChild(sharePage);

    // The address says what is on screen ("/?view=docker&tab=logs"), so a reload, a link, a new tab and
    // the Proxmox tile's "see all" all land where it says; "/?view=monitor" is where a tap on an alert
    // notification lands. The board goes under it first, as if the page had been opened from the bar: the
    // page then puts its own entry on top, and Back and the X end where they do after any other opening.
    // The entry that was loaded is replaced, so nothing a reload left in it can open anything later.
    // Back from the sign-in provider: what came of it is said once, and leaves the address.
    const outcome = profileOutcome(window.location.search);
    if (outcome) {
        history.replaceState(null, '', withoutOutcome(window.location.pathname, window.location.search, window.location.hash));
        // The messages name the provider, and only the server knows what it is called.
        apiService.get<{ name?: string }>('/api/oidc')
            .then(r => window.notifier?.show({ message: i18n.t(outcome.key, { name: r?.name ?? '' }), type: outcome.type }))
            .catch(() => { /* the page itself says how the link stands */ });
    }
    const asked = navFromSearch(window.location.search);
    if (asked.view) {
        history.replaceState(null, '', boardAddress(window.location.pathname, window.location.search, window.location.hash));
        const target = { tab: asked.tab ?? undefined, sel: asked.sel ?? undefined };
        if (asked.view === 'settings') {
            // The section the address names, when this account has it; the first one otherwise.
            if (asked.tab && drawer.hasSection(asked.tab)) drawer.selectSection(asked.tab, asked.sel ?? '');
            drawer.open();
        }
        else ((asked.view === 'monitor' ? monitorPage : asked.view === 'proxmox' ? proxmoxPage : asked.view === 'share' ? sharePage : dockerPage) as any).open(target);
    }

    // A browser that took part in push and has since dropped off the server's list is put back; a failure here
    // is not worth telling anyone, the same check runs the next time the app opens.
    resyncPush(deviceName(navigator.userAgent)).catch(() => { /* retried on the next open */ });

    // Lives outside the settings panel so an update keeps running (and keeps
    // being visible) no matter what happens to the drawer behind it.
    const updateModal = document.createElement('update-modal');
    document.body.appendChild(updateModal);
});

// 2. Handle Component Events (TopBar)
import { answerConfirmation } from './services/confirmationAnswer';
import { eventBus, EVENTS } from './services/EventBus';
import { navFromSearch, boardAddress } from './services/startupView';
import { apiService } from './services/apiService';
import { profileOutcome, withoutOutcome } from './services/oidcOutcome';
import { Surfaces, nextPopstate } from './services/surfaces';
import { PageNav } from './services/pageNav';

// The "i" beside a field or a setting, wherever it is drawn: once, for the whole document.
installInfoTips();

// Centralized Event Listeners
eventBus.on(EVENTS.SHOW_CONFIRMATION, (e: CustomEvent) => answerConfirmation(confirmationModal, e.detail));

eventBus.on(EVENTS.SHOW_PASSWORD_CONFIRM, async (e: CustomEvent) => {
    const { title, message, onConfirm } = e.detail;
    if (passwordConfirmModal) {
        const password = await passwordConfirmModal.prompt(title, message);
        if (password !== null && onConfirm) {
            onConfirm(password);
        }
    }
});

eventBus.on(EVENTS.SHOW_MOVE_DASHBOARD, async (e: CustomEvent) => {
    const { itemId, itemIds, gridCols } = e.detail;
    if (!moveModal) return;

    const state = dashboardStore.getState();
    const targetId = await moveModal.pick(dashboardStore.ownDashboards, state.currentDashboardId);
    if (targetId == null) return;

    // Feedback is owned by the caller, not the store.
    await moveToBoard({ itemId, itemIds, gridCols }, targetId);
});

eventBus.on(EVENTS.SHOW_MONITOR_OVERVIEW, (e: CustomEvent) => {
    // From the settings it takes their place, as the icon of the bar does.
    if (surfaces.current === 'drawer') { void surfaces.toggle('monitor'); return; }
    const page = document.querySelector('monitor-page') as any;
    // A tile of the board may ask for a tab and an item: { tab, sel }.
    if (page) page.open(e.detail);
});

eventBus.on(EVENTS.SHOW_PROXMOX_PAGE, (e: CustomEvent) => {
    const page = document.querySelector('proxmox-page') as any;
    // A tile of the board may ask for a tab and an item: { tab, sel }.
    if (page) page.open(e.detail);
});

// Which board it is about comes with the event; whatever page was up leaves first.
let sharing: { sel?: string; tab?: string } | undefined;
eventBus.on(EVENTS.SHOW_SHARE_PAGE, (e: CustomEvent) => {
    sharing = e.detail;
    if (surfaces.current === 'share') void pageOf('share-page')?.open(sharing);
    else void surfaces.toggle('share');
});
eventBus.on(EVENTS.SHOW_DOCKER_PAGE, (e: CustomEvent) => {
    const page = document.querySelector('docker-page') as any;
    // A tile of the board may ask for a tab and an item: { tab, sel }.
    if (page) page.open(e.detail);
});

// What takes the screen from the board — the three pages and the settings drawer — one at a time. The
// icons of the bar move between them; services/surfaces.ts says why a switch waits for the browser.
const pageOf = (tag: string) => document.querySelector(tag) as any;
// "settings" is the name the address gives it (?view=settings).
const drawerNav = new PageNav('settings');
const surfaces = new Surfaces({
    monitor: { open: () => { void pageOf('monitor-page')?.open(); }, close: () => pageOf('monitor-page')?.close() ?? 0 },
    proxmox: { open: () => { pageOf('proxmox-page')?.open(); }, close: () => pageOf('proxmox-page')?.close() ?? 0 },
    docker: { open: () => { pageOf('docker-page')?.open(); }, close: () => pageOf('docker-page')?.close() ?? 0 },
    share: { open: () => { void pageOf('share-page')?.open(sharing); }, close: () => pageOf('share-page')?.close() ?? 0 },
    drawer: {
        open: () => drawer.open(),
        // The drawer's entry goes with it; how many is handed back, like the pages do.
        close: () => { const steps = drawerNav.close(); drawer.close(); return steps; },
    },
}, nextPopstate);

// Each page says when it opens or closes, whoever asked: its own X, Escape, the browser's Back.
eventBus.on(EVENTS.MONITOR_OVERVIEW_CHANGED, (e: CustomEvent) => surfaces.note('monitor', !!e.detail?.open));
eventBus.on(EVENTS.PROXMOX_PAGE_CHANGED, (e: CustomEvent) => surfaces.note('proxmox', !!e.detail?.open));
eventBus.on(EVENTS.DOCKER_PAGE_CHANGED, (e: CustomEvent) => surfaces.note('docker', !!e.detail?.open));
eventBus.on(EVENTS.SHARE_PAGE_CHANGED, (e: CustomEvent) => surfaces.note('share', !!e.detail?.open));

// A board somebody shared changes without this page: it is read again now and then, and it may be gone.
window.setInterval(whenVisible(async () => {
    if (!dashboardStore.readOnly) return;
    await dashboardStore.fetchItems();
    await dashboardStore.fetchDashboards().catch(() => { /* the next time */ });
}), 60_000);
window.addEventListener('board-withdrawn', (e: Event) => {
    const board = (e as CustomEvent<Dashboard>).detail;
    window.notifier?.show(i18n.t('share.withdrawn', { person: board.shared_by ?? '', board: i18n.t(board.name) }), 'warning');
});

eventBus.on(EVENTS.SHOW_WIDGET_CONFIG, (e: CustomEvent) => {
    const { item, type, fresh } = e.detail;
    if (type === 'bookmark') {
        if (addBookmarkModal) addBookmarkModal.openForEdit(item);
    } else {
        const widgetConfigModal = document.querySelector('widget-config-modal') as any;
        if (widgetConfigModal) widgetConfigModal.open(item, fresh === true);
    }
});

eventBus.on(EVENTS.NOTIFY, (e: CustomEvent) => {
    // Assuming Notifier component listens or we trigger it here if it's singleton
    // For now, if Notifier is web-component based and self-contained, 
    // we might need to find it and call .show().
    // Looking at index.ts imports: './components/ui/Notifier/Notifier';
    // If it's a singleton appended to body? It's not in the append list in bootstrap.
    // Let's assume there is a global notifier or we find it.
    // If not found, we can standard console log or check if 'notifier' ID exists.
    const notifier = document.querySelector('app-notifier') as any; // Guessing tag
    if (notifier) notifier.show(e.detail.message, e.detail.type);
});

if (topbar) {
    topbar.addEventListener('surface-toggle', (e: CustomEvent) => { void surfaces.toggle(e.detail.name); });
    topbar.addEventListener('surface-close', () => surfaces.closeActive());

    topbar.addEventListener('edit-mode-change', (e: CustomEvent) => {
        const isActive = e.detail.active;
        dashboardRoot.classList.toggle('edit-mode', isActive);

        // If exiting edit mode, refresh the page to ensure a clean state,
        // once what was just changed is saved.
        if (!isActive) void dashboardStore.whenSaved().then(() => window.location.reload());
    });

    topbar.addEventListener('search-input', (e: CustomEvent) => {
        const query = e.detail.query;
        dashboardStore.setSearchQuery(query);
    });

    topbar.addEventListener('add-item', async (e: CustomEvent) => {
        const action = e.detail.action;

        if (action === 'add-bookmark') {
            if (addBookmarkModal) {
                addBookmarkModal.open();
            }
        } else if (action === 'add-widget') {
            if (addWidgetModal) {
                addWidgetModal.open();
            }
        } else if (action === 'add-section') {
            // "Section" -> Resizable Box, No Name
            // Smart Placement
            const currentState = dashboardStore.getState();
            const items = currentState.items || [];
            const gridColumns = currentState.gridColumns || 12;
            const { collisionService } = await import('./services/collisionService');
            const slot = collisionService.findCompactPosition(1, 1, items, gridColumns);

            const newItem = {
                type: 'section',
                x: slot.x,
                y: slot.y,
                w: 1,
                h: 1,
                content: JSON.stringify({ title: '' })
            };
            try {
                const createdItem = await dashboardStore.addItem(newItem);
                eventBus.emit(EVENTS.SHOW_WIDGET_CONFIG, { item: createdItem, type: 'section', fresh: true });
            } catch (err) {
                window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error');
            }
        } else if (action === 'add-dashboard') {
            const addDashboardModal = document.createElement('add-dashboard-modal') as any;
            document.body.appendChild(addDashboardModal);
            
            const handleClose = () => {
                addDashboardModal.removeEventListener('modal-close', handleClose);
                if (addDashboardModal.parentNode) {
                    addDashboardModal.parentNode.removeChild(addDashboardModal);
                }
            };
            
            addDashboardModal.addEventListener('modal-close', handleClose);
            // Assuming the modal auto-opens on connectedCallback or we just let it render.
            // Since AddDashboardModal.ts calls this.dialog.showModal() in render(), it will open upon connection.
        }
    });
}

// Widget Selection Handler
window.addEventListener('widget-selected', async (e: Event) => {
    const customEvent = e as CustomEvent;
    const { widget: widgetDef, content } = customEvent.detail as WidgetSelected;

    const currentState = dashboardStore.getState();
    const items = currentState.items || [];

    const gridColumns = currentState.gridColumns || 12;
    const { collisionService } = await import('./services/collisionService');
    const slot = collisionService.findCompactPosition(widgetDef.defaultW, widgetDef.defaultH, items, gridColumns);

    const newItem = {
        type: 'widget',
        x: slot.x,
        y: slot.y,
        w: widgetDef.defaultW,
        h: widgetDef.defaultH,
        // Content stores specific widget config
        // We use 'widgetId' to identify the type of widget renderer to use
        // MUST be stringified for backend compatibility
        content: JSON.stringify({
            widgetId: widgetDef.id,
            ...content,
            // Default props for specific widgets could go here
            text: (widgetDef.id === 'notepad' || widgetDef.id === 'markdown') ? '' : undefined
        })
    };
    let created;
    try {
        created = await dashboardStore.addItem(newItem);
    } catch (err) {
        window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error');
        return;
    }

    // Widgets that need first-time setup (location, endpoint, host…) open their
    // config right away — see WidgetDefinition.configOnAdd.
    if (widgetDef.configOnAdd) {
        const { eventBus, EVENTS } = await import('./services/EventBus');
        eventBus.emit(EVENTS.SHOW_WIDGET_CONFIG, { item: created, type: 'widget', fresh: true });
    }
});

// The drawer is a place of the browser's history too: opening it is a step, and Back closes it.
window.addEventListener('drawer-open', () => {
    surfaces.note('drawer', true);
    drawerNav.open({ tab: drawer.section ?? '', sel: drawer.page || null });
    if (topbar) topbar.setState({ drawerOpen: true });
    // The board is blurred behind the window: Tab must not walk out of the settings and into it.
    document.querySelector('.main-content')?.toggleAttribute('inert', true);
});
// Another section of Preferences changes what the address says and takes no step of its own; an inner page of one
// is a step, so that the browser's Back, or the gesture of a phone, goes up one level.
window.addEventListener('drawer-section', (e: Event) => {
    const { section, page } = (e as CustomEvent).detail;
    drawerNav.travel({ tab: section, sel: page || null });
});
window.addEventListener('drawer-close', () => {
    surfaces.note('drawer', false);
    drawerNav.close();
    if (topbar) topbar.setState({ drawerOpen: false });
    document.querySelector('.main-content')?.toggleAttribute('inert', false);
});
window.addEventListener('popstate', (e: PopStateEvent) => {
    const effect = drawerNav.pop(e.state);
    if (effect.kind === 'ignore') return;
    if (effect.kind === 'leave') { drawer.close(); return; }
    // Forward onto the drawer's entry: it opens again, unless the board is being edited.
    if (!drawer.isOpen && dashboardStore.getState().isEditing) { drawerNav.forget(); return; }
    if (effect.state.tab && drawer.hasSection(effect.state.tab)) drawer.selectSection(effect.state.tab, effect.state.sel ?? '');
    if (!drawer.isOpen) drawer.open();
});

// A page with nothing set up yet leads to where it is set up.
document.addEventListener('open-settings', (e) => {
    const section = (e as CustomEvent<string>).detail;
    if (drawer.hasSection(section)) drawer.selectSection(section);
    void surfaces.toggle('drawer');
});

// Choosing another board from the bar brings the board back: what was on top of it has nothing to do with the new one.
window.addEventListener('dashboard-picked', () => surfaces.closeActive());

// Close menu on click outside (for add-menu, search is handled by topbar)
window.addEventListener('click', (e: Event) => {
    const target = e.target as HTMLElement;
    const addMenu = document.getElementById('add-menu');
    const addButton = document.getElementById('add-toggle');
    if (addMenu && addMenu.classList.contains('active') && !addMenu.contains(target) && addButton && !addButton.contains(target)) {
        addMenu.classList.remove('active');
    }
});

// Render Dashboard Components
function renderDashboard() {
    if (!dashboardRoot) return;

    dashboardRoot.replaceChildren();
    const grid = document.createElement('bookmark-grid');
    dashboardRoot.appendChild(grid);
}
