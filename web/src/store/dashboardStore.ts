import { dashboardService } from '../services/dashboardService';
import { retryOnRateLimit } from '../services/retryOnRateLimit';
import { demoService } from '../services/demoService';
import { noteDrafts } from '../widgets/core/noteDrafts';
import type { SystemStats } from '../services/socketService';
import { foldText } from '../services/foldText';
import { Dashboard, GridItem } from '../types';

type Listener = (state: DashboardState) => void;

export interface DashboardState {
    isEditing: boolean;
    selectMode: boolean;
    selectedIds: number[];
    items: GridItem[];
    searchQuery: string;
    isOffline: boolean;
    updateAvailable: boolean;
    loading: boolean;
    stats: SystemStats | null;
    availableWidth: number;
    gridColumns: number;
    dashboards: Dashboard[];
    currentDashboardId: number | null;
}

class DashboardStore {
    private state: DashboardState = {
        isEditing: false,
        selectMode: false,
        selectedIds: [],
        items: [],
        searchQuery: '',
        isOffline: false,
        updateAvailable: false,
        loading: true,
        stats: null,
        availableWidth: 1200, // Default fallback
        gridColumns: 12,
        dashboards: [],
        currentDashboardId: null
    };
    private listeners: Listener[] = [];
    private _addItemQueue: Promise<void> = Promise.resolve();
    private userId: number = 0;
    // How many times the board on screen has been changed. A read of the items
    // started before the last change is out of date, even after coming back.
    private boardChanges = 0;
    // The saves under way on the board on screen, and how many have begun or ended
    // since it is there. A read of it that crosses one does not have it: applied,
    // what was deleted came back.
    private boardSaves = { now: 0, seen: 0, readAgain: false };
    // Those of any board, for whoever waits for them all.
    private savesNow = 0;
    private onSaved: (() => void)[] = [];

    // Returns a cache key scoped to the authenticated user and the active dashboard.
    // Falls back to 'default' when currentDashboardId is not yet known to prevent
    // stale data from one dashboard bleeding into another.
    private getStorageKey(): string {
        const dash = this.state.currentDashboardId ?? 'default';
        return this.userId ? `lastboard-items-${this.userId}-${dash}` : 'lastboard-items';
    }

    // Called from index.ts after userStore.fetchUser() resolves.  Scopes the
    // localStorage cache to this user so that a different user logging into
    // the same browser never sees stale items.
    setUserId(id: number) {
        this.userId = id;
    }

    // Returns true when running in pure-frontend demo mode (no real backend used).
    private isDemo(): boolean {
        return window.LASTBOARD_CONFIG?.demo_mode === true;
    }

    constructor() {
        // Item cache is NOT pre-loaded here — it may contain another user's
        // data.  fetchItems() loads the correct set from the backend and uses
        // a user-scoped cache key for the offline fallback.
        // Skip backend connections in demo mode (all data is in localStorage)
        if (!this.isDemo()) {
            this.initSocket();
            this.checkSystemUpdate();
        } else {
            this.startDemoStats();
        }
    }

    // In demo mode there is no backend WebSocket, so the Telemetry widget would
    // sit at 0. Feed it a gentle synthetic random-walk so visitors see the
    // widget working. Real installs never call this (guarded by isDemo()).
    private startDemoStats() {
        let cpu = 22, ram = 48, temp = 46, load = 0.84, rx = 1.4e6, tx = 2.1e5;
        const step = (v: number, min: number, max: number, amp: number) => {
            v += (Math.random() - 0.5) * amp;
            return Math.max(min, Math.min(max, v));
        };
        const tick = () => {
            cpu = step(cpu, 6, 72, 10);
            ram = step(ram, 38, 70, 5);
            temp = step(temp, 40, 60, 3);
            load = step(load, 0.3, 2.4, 0.2);
            rx = step(rx, 2e5, 6e6, 6e5);
            tx = step(tx, 4e4, 9e5, 1e5);
            this.state.stats = {
                cpu_usage: cpu,
                ram_usage: ram,
                temperature: temp,
                disk: 71, load, net_rx: rx, net_tx: tx,
                uptime: 41 * 86400, host: 'homelab',
            };
            this.notify();
        };
        tick();
        setInterval(tick, 2000);
    }

    private initSocket() {
        // Import socketService dynamically to avoid circular dependencies if any
        import('../services/socketService').then(({ socketService }) => {
            socketService.subscribe((stats) => {
                this.state.stats = stats;
                this.notify();
            });


            socketService.subscribeNotification((type) => {
                if (type === 'update_available') {
                    this.checkSystemUpdate(); // Re-validate with user preferences (beta toggle)
                }
            });
        });
    }

    /**
     * Asks whether a newer release exists, and lights the dot and the menu mark.
     *
     * Only for the administrator, who is the one who can install it: anyone else
     * would be shown a dot they can do nothing about, and every one of their
     * page loads would ask the release server. Run on every load, not only when
     * the server announces one: it announces at start-up and once a day, to
     * whoever is connected at that moment, so a browser opened afterwards never
     * heard of an update that had been waiting for hours.
     */
    private checkSystemUpdate() {
        // Delay slightly to ensure user prefs are loaded
        setTimeout(async () => {
            try {
                const { userStore } = await import('./userStore');
                const { updateService } = await import('../services/UpdateService');

                const user = userStore.getUser();
                if ((user?.role || '').toLowerCase() !== 'admin') return;
                const betaUpdates = user?.preferences?.beta_updates || false;

                const info = await updateService.check(betaUpdates);
                if (info.available) {
                    this.state.updateAvailable = true;
                    this.notify();
                }
            } catch {
                // The dot is a courtesy: a failed check leaves it off.
            }
        }, 2000);
    }

    private saveToLocalStorage() {
        try {
            const serialized = JSON.stringify(this.state.items);
            localStorage.setItem(this.getStorageKey(), serialized);
        } catch (error: any) {
            console.error('[DashboardStore] Failed to save to localStorage', error);
            // Emergency cleanup if quota exceeded
            if (error.name === 'QuotaExceededError' || error.code === 22) {
                this.sanitizeStorage();
            }
        }
    }

    private sanitizeStorage() {
        try {
            const keysToRemove: string[] = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                // Cleanup legacy/temporary cache keys
                if (key && (key.includes('user_cache') || key.includes('old_dashboard_'))) {
                    keysToRemove.push(key);
                }
            }
            keysToRemove.forEach(key => localStorage.removeItem(key));
        } catch (e) { }
    }

    subscribe(listener: Listener) {
        this.listeners.push(listener);
        // Ensure items is always an array before notifying
        this.ensureItemsIsArray();
        // Make a deep copy of state for initial call
        listener({ ...this.state, items: this.copyItems(this.state.items) });
        return () => {
            this.listeners = this.listeners.filter(l => l !== listener);
        };
    }

    private ensureItemsIsArray() {
        // CRITICAL: Ensure this.state.items is ALWAYS an array
        if (!Array.isArray(this.state.items)) {
            console.error('[DashboardStore] CRITICAL: items is not an array, resetting to empty array', typeof this.state.items);
            this.state.items = [];
        }
    }

    /**
     * A fresh array of fresh objects, so a listener that reorders or edits what it
     * was handed cannot reach the store's own. A content string needs no copy, it
     * cannot be changed; this used to parse and stringify every one of them on every
     * notification, which protected nothing and cost a pass over all the content
     * each time the server reported its load.
     */
    private copyItems(items: GridItem[]): GridItem[] {
        return items.map(item => ({ ...item }));
    }

    // Set item status without syncing to backend (transient state)
    setItemStatus(id: number, status: 'up' | 'down' | 'pending') {
        const itemIndex = this.state.items.findIndex(item => item.id === id);
        if (itemIndex === -1) return;

        // Only notify if status actually changed to prevent excessive re-renders
        if (this.state.items[itemIndex].status === status) return;

        this.state.items[itemIndex].status = status;
        this.notify();
    }

    /**
     * Batch update multiple item statuses with only ONE notification.
     * Crucial for performance during mass pings (e.g. 50+ bookmarks).
     */
    setItemStatuses(updates: { id: number, status: 'up' | 'down' | 'pending' | undefined }[]) {
        let hasChanged = false;
        
        updates.forEach(update => {
            const itemIndex = this.state.items.findIndex(item => item.id === update.id);
            if (itemIndex !== -1) {
                if (this.state.items[itemIndex].status !== update.status) {
                    this.state.items[itemIndex].status = update.status;
                    hasChanged = true;
                }
            }
        });

        if (hasChanged) {
            this.notify();
        }
    }

    private notify() {
        // Ensure items is an array before notifying
        this.ensureItemsIsArray();
        // Always pass a deep copy to prevent mutation
        const safeCopy = {
            ...this.state,
            items: this.copyItems(this.state.items)
        };
        this.listeners.forEach(listener => listener(safeCopy));
    }

    /** The board on screen, when somebody else shared it. */
    get sharedBoard(): Dashboard | undefined {
        return this.state.dashboards.find(d => d.id === this.state.currentDashboardId && d.shared_by !== undefined);
    }

    get readOnly(): boolean { return !!this.sharedBoard; }

    /** The boards of this account, without those others shared with it. */
    get ownDashboards(): Dashboard[] {
        return this.state.dashboards.filter(d => d.shared_by === undefined);
    }

    setEditMode(isEditing: boolean) {
        if (isEditing && this.readOnly) return;
        this.state.isEditing = isEditing;
        // Selection is an edit-mode concept; leaving edit mode ends it.
        if (!isEditing) {
            this.state.selectMode = false;
            this.state.selectedIds = [];
        }
        this.notify();
    }

    toggleEditMode() {
        this.setEditMode(!this.state.isEditing);
    }

    setSelectMode(on: boolean) {
        if (this.state.selectMode === on) return;
        this.state.selectMode = on;
        if (!on) this.state.selectedIds = [];
        this.notify();
    }

    toggleSelectMode() {
        this.setSelectMode(!this.state.selectMode);
    }

    toggleSelectedItem(id: number) {
        this.state.selectedIds = this.state.selectedIds.includes(id)
            ? this.state.selectedIds.filter(x => x !== id)
            : [...this.state.selectedIds, id];
        this.notify();
    }

    clearSelectedItems() {
        if (!this.state.selectedIds.length) return;
        this.state.selectedIds = [];
        this.notify();
    }

    setSearchQuery(query: string) {
        this.state.searchQuery = foldText(query).trim();
        this.notify();
    }

    setGridMetrics(width: number, columns: number) {
        if (width === this.state.availableWidth && columns === this.state.gridColumns) return;
        this.state.availableWidth = width;
        this.state.gridColumns = columns;

        this.notify();
    }

    /** Runs a save, or a change made of several, and keeps count of it for the reads and for whoever waits. */
    async saving<T>(work: () => Promise<T>): Promise<T> {
        const here = this.boardSaves;
        this.savesNow++;
        here.now++;
        here.seen++;
        try {
            return await work();
        } finally {
            this.savesNow--;
            here.now--;
            here.seen++;
            if (this.savesNow === 0) this.onSaved.splice(0).forEach(done => done());
            if (here.now === 0 && here.readAgain) {
                here.readAgain = false;
                // After whoever made the save has put the list as it stays.
                setTimeout(() => { if (here === this.boardSaves) void this.fetchItems(); }, 0);
            }
        }
    }

    /** Resolves once nothing is being saved, or after `maxMs`: a server that does not answer holds nobody. */
    async whenSaved(maxMs = 10_000): Promise<void> {
        if (this.savesNow === 0) return;
        await new Promise<void>(done => {
            const limit = setTimeout(done, maxMs);
            this.onSaved.push(() => { clearTimeout(limit); done(); });
        });
    }

    async fetchItems(): Promise<void> {
        // The answer belongs to the board on screen now, which may not be the
        // one on screen when it arrives: applied there, it would be drawn and
        // cached as that board.
        const asked = this.boardChanges;

        // --- DEMO MODE: use localStorage via demoService ---
        if (this.isDemo()) {
            const items = await demoService.fetchItems(this.state.currentDashboardId ?? undefined);
            if (asked !== this.boardChanges) return;
            this.state.items = items;
            this.state.loading = false;
            this.notify();
            return;
        }

        // 1. STALE: Try to load from localStorage immediately for instant UI
        const cached = localStorage.getItem(this.getStorageKey());
        if (cached) {
            try {
                const storedItems = JSON.parse(cached);
                if (Array.isArray(storedItems) && storedItems.length > 0) {
                    // The copy draws the board, not its dots: it does not say
                    // when their colours were found. Those on screen stay.
                    const dots = new Map(this.state.items.map(i => [i.id, i.status]));
                    this.state.items = storedItems.map(item => ({ ...item, status: dots.get(item.id) }));
                    this.state.loading = false; // We have data, even if stale
                    this.notify();
                }
            } catch (e) {
                console.warn('[DashboardStore] Failed to parse cached items', e);
            }
        }

        // 2. REVALIDATE: Fetch from backend in background
        const saves = this.boardSaves;
        const seen = saves.seen;
        try {
            const items = await dashboardService.getItems(
                this.state.currentDashboardId ?? undefined
            );
            if (asked !== this.boardChanges) return;
            if (saves.now > 0) { saves.readAgain = true; return; }
            if (seen !== saves.seen) return this.fetchItems();
            if (Array.isArray(items)) {
                // Preserve transient ping status — the backend never stores it.
                // Without this, every background revalidation wipes the green dots.
                const statusMap = new Map(this.state.items.map(i => [i.id, i.status]));
                const merged = items.map(item => ({
                    ...item,
                    status: statusMap.get(item.id) ?? item.status
                }));

                // Exclude status from the change comparison — it is UI-only state
                // and comparing it against fresh backend items always shows as changed.
                const strip = (arr: typeof items) => arr.map(({ status, ...rest }) => rest);
                // The same items can still end the wait, or find the server
                // again: the skeletons and the offline mark have to hear it.
                const hasChanged = this.state.loading || this.state.isOffline
                    || JSON.stringify(strip(this.state.items)) !== JSON.stringify(strip(merged));

                this.state.items = merged;
                this.state.isOffline = false;
                this.state.loading = false;
                this.saveToLocalStorage();

                if (hasChanged) {
                    this.notify();
                }
            } else {
                throw new Error('Backend returned invalid data');
            }
        } catch (apiError) {
            console.error('[DashboardStore] API fetch failed', apiError);
            if (asked !== this.boardChanges) return;
            if (this.readOnly && (apiError as { status?: number })?.status === 404) return this.leaveShared();
            this.state.isOffline = true;
            this.state.loading = false;

            // With no cache either there is nothing to show, and nothing is made
            // up: a tile of our own would be cached, and edited or deleted it
            // would address an id that is some other item of this account.
            this.notify(); // Notify so UI knows we're done (offline)
        }
    }

    /**
     * Saves an item's content only if it is still as the caller last saw it.
     *
     * 'conflict' means the server holds something newer and nothing was written;
     * the local copy is left alone so the caller can decide what to do. Any other
     * failure is thrown, and nothing is kept here either.
     */
    async updateItemGuarded(
        update: { id: number; content: string },
        expected: Record<string, string | null>,
    ): Promise<'saved' | 'conflict'> {
        if (this.isDemo()) {
            await this.updateItem(update);
            return 'saved';
        }
        this.ensureItemsIsArray();
        try {
            await this.saving(() => dashboardService.updateItemGuarded(update, expected));
        } catch (err) {
            if ((err as Error)?.message === 'error.conflict') return 'conflict';
            console.error('[DashboardStore] Failed to sync guarded update', err);
            this.noteFailedSave(err);
            this.notify();
            throw err;
        }
        this.state.isOffline = false;
        const i = this.state.items.findIndex(item => item.id === update.id);
        if (i !== -1) this.state.items[i] = { ...this.state.items[i], content: update.content };
        this.saveToLocalStorage();
        this.notify();
        return 'saved';
    }

    /** The offline mark says the server could not be reached; a refusal is an answer from it. */
    private noteFailedSave(err: unknown) {
        this.state.isOffline = typeof (err as { status?: number } | undefined)?.status !== 'number';
    }

    /**
     * Takes back a change that was not saved: only the fields it set, and only
     * where nothing has changed them since.
     */
    private undoUpdate(items: GridItem[], update: Partial<GridItem> & { id: number }, before: GridItem): GridItem[] {
        return items.map(current => {
            if (current.id !== update.id) return current;
            const item = { ...current } as unknown as Record<string, unknown>;
            for (const [key, value] of Object.entries(update)) {
                if (key === 'id' || item[key] !== value) continue;
                if (key in before) item[key] = (before as unknown as Record<string, unknown>)[key];
                else delete item[key];
            }
            return item as unknown as GridItem;
        });
    }

    /**
     * Applies `undo` to the board a change was made on. Once another board is on
     * screen only its cache is left to correct: it would go on showing the change
     * as saved until the board is read again, which offline it cannot be.
     */
    private takeBack(board: number | null, cacheKey: string, undo: (items: GridItem[]) => GridItem[]) {
        if (board === this.state.currentDashboardId) {
            this.state.items = undo(this.state.items);
            this.saveToLocalStorage();
            return;
        }
        // Without a user every board shares one key, which now holds the other one.
        if (cacheKey === this.getStorageKey()) return;
        try {
            const cached: unknown = JSON.parse(localStorage.getItem(cacheKey) ?? 'null');
            if (Array.isArray(cached)) localStorage.setItem(cacheKey, JSON.stringify(undo(cached)));
        } catch (error) {
            // The caller still has to hear why the change was not saved.
            console.warn('[DashboardStore] Failed to correct a cached board', error);
        }
    }

    /** How many saves of each item's content the server has not answered yet. */
    private unanswered = new Map<number, number>();

    /**
     * True while the content on screen may not be what the server has stored. A
     * widget the server asks for, by what it has stored, waits for the notice
     * that ends the save.
     */
    isSavingContent(id: number): boolean {
        return this.unanswered.has(id);
    }

    /** Counts a save of content in, and returns what counts it out. */
    private holdContent(id: number): () => void {
        this.unanswered.set(id, (this.unanswered.get(id) ?? 0) + 1);
        return () => {
            const left = this.unanswered.get(id)! - 1;
            if (left) this.unanswered.set(id, left);
            else this.unanswered.delete(id);
        };
    }

    /**
     * Shows the change at once and saves it. A change that is not saved, refused
     * or with no server to hear it, is undone and thrown: nothing sends it again
     * later, so the caller has to say so.
     */
    async updateItem(updatedItem: Partial<GridItem> & { id: number }) {
        // --- DEMO MODE ---
        if (this.isDemo()) {
            const itemIndex = this.state.items.findIndex(item => item.id === updatedItem.id);
            if (itemIndex !== -1) {
                this.state.items[itemIndex] = { ...this.state.items[itemIndex], ...updatedItem };
                await demoService.saveItem(this.state.items[itemIndex]);
                this.notify();
            }
            return;
        }

        this.ensureItemsIsArray();

        const itemIndex = this.state.items.findIndex(item => item.id === updatedItem.id);

        if (itemIndex === -1) {
            console.warn('[DashboardStore] Item not found for update:', updatedItem.id);
            return;
        }

        // Optimistic update
        const board = this.state.currentDashboardId;
        const cacheKey = this.getStorageKey();
        const before = this.state.items[itemIndex];
        this.state.items[itemIndex] = { ...before, ...updatedItem };
        this.saveToLocalStorage();
        const answered = updatedItem.content === undefined ? () => {} : this.holdContent(updatedItem.id);
        this.notify();

        try {
            await this.saving(() => dashboardService.updateItem(updatedItem));
        } catch (err) {
            console.error('[DashboardStore] Failed to sync item update', err);
            answered();
            this.takeBack(board, cacheKey, items => this.undoUpdate(items, updatedItem, before));
            this.noteFailedSave(err);
            this.notify();
            throw err;
        }
        answered();
        this.state.isOffline = false;
        this.notify(); // Notify connectivity restore
    }

    /**
     * Moves an item to another dashboard. Fetches the target board's items,
     * auto-places the item there (compact, collision-free), persists the new
     * dashboard_id + x/y (and detaches from its parent if it was nested), then
     * drops it from the current board's view. Returns true once moved, false when
     * there was nothing to move; a move that is not saved is thrown, for the
     * caller to say.
     */
    // Ids of items just moved to another dashboard, to briefly highlight on
    // arrival the next time that dashboard is shown ("Ir" or a manual switch).
    private _arrivedIds: number[] = [];
    getArrivedIds(): number[] { return this._arrivedIds; }
    consumeArrived(ids: number[]) { this._arrivedIds = this._arrivedIds.filter(id => !ids.includes(id)); }

    async moveItemToDashboard(itemId: number, targetDashboardId: number, gridCols: number = 12): Promise<boolean> {
        const item = this.state.items.find(i => i.id === itemId);
        if (!item) return false;
        if (targetDashboardId === this.state.currentDashboardId) return false;

        // A section takes its whole subtree; a plain item is just itself.
        const subtreeIds = this._collectSubtreeIds(itemId);

        // --- DEMO MODE ---
        if (this.isDemo()) {
            for (const id of subtreeIds) {
                const it = this.state.items.find(i => i.id === id);
                if (it) {
                    await demoService.saveItem({
                        ...it,
                        dashboard_id: targetDashboardId,
                        parent_id: id === itemId ? undefined : it.parent_id,
                    });
                }
            }
            this.state.items = this.state.items.filter(i => !subtreeIds.has(i.id));
            this._arrivedIds.push(itemId);
            this.notify();
            return true;
        }

        try {
            const { collisionService } = await import('../services/collisionService');
            // Auto-place against the TARGET board's root items.
            const targetItems = await dashboardService.getItems(targetDashboardId);
            const rootItems = targetItems.filter(i => i.parent_id == null);
            const pos = collisionService.findCompactPosition(item.w || 1, item.h || 1, rootItems, gridCols);

            if (item.type === 'section') {
                // Sections move as a subtree through the dedicated atomic endpoint.
                await this.saving(() => dashboardService.moveItem(itemId, { dashboard_id: targetDashboardId, x: pos.x, y: pos.y }));
            } else {
                const update: Partial<GridItem> & { id: number } = {
                    id: itemId,
                    dashboard_id: targetDashboardId,
                    x: pos.x,
                    y: pos.y,
                };
                // Leaving a section: detach from the parent that stays behind
                // (parent_id: undefined signals clear_parent to the backend).
                if (item.parent_id != null) {
                    update.parent_id = undefined;
                }
                await this.saving(() => dashboardService.updateItem(update));
            }

            this.state.items = this.state.items.filter(i => !subtreeIds.has(i.id));
            this.state.isOffline = false;
            this._arrivedIds.push(itemId);
            this.saveToLocalStorage();
            this.notify();
            return true;
        } catch (apiError) {
            console.error('[DashboardStore] Failed to move item to dashboard', apiError);
            this.noteFailedSave(apiError);
            this.notify();
            throw apiError;
        }
    }

    /**
     * Moves several items to another dashboard in one action. Items whose
     * ancestor is also selected are skipped (a moved section already carries its
     * children). Each remaining top-level item is moved in turn — placement
     * accounts for the ones moved just before it. One that is not saved does not
     * stop the rest. Returns how many were moved, and the first failure if any.
     */
    async moveItemsToDashboard(ids: number[], targetDashboardId: number, gridCols: number = 12): Promise<{ moved: number; failure?: unknown }> {
        if (targetDashboardId === this.state.currentDashboardId) return { moved: 0 };

        const idSet = new Set(ids);
        const topLevel = ids.filter(id => {
            const it = this.state.items.find(i => i.id === id);
            if (!it) return false;
            // Drop it if any ancestor is also in the selection.
            let p = it.parent_id ?? null;
            while (p != null) {
                if (idSet.has(p)) return false;
                p = this.state.items.find(i => i.id === p)?.parent_id ?? null;
            }
            return true;
        });

        let moved = 0;
        let failure: unknown;
        for (const id of topLevel) {
            try {
                if (await this.moveItemToDashboard(id, targetDashboardId, gridCols)) moved++;
            } catch (err) {
                failure ??= err;
            }
        }
        return { moved, failure };
    }

    /** Collects an item id together with every descendant id (any depth). */
    private _collectSubtreeIds(rootId: number): Set<number> {
        const ids = new Set<number>([rootId]);
        let added = true;
        while (added) {
            added = false;
            for (const it of this.state.items) {
                if (it.parent_id != null && ids.has(it.parent_id) && !ids.has(it.id)) {
                    ids.add(it.id);
                    added = true;
                }
            }
        }
        return ids;
    }

    /**
     * Specialized action for resizing items.
     * Handles complex logic like reflowing children for sections.
     */
    async resizeItem(id: number, w: number, h: number) {
        const item = this.state.items.find(i => i.id === id);
        if (!item) return;

        // 1. Update the Container First
        await this.updateItem({ id, w, h });

        // 2. If it's a section, we MUST reflow children to fit new width
        if (item.type === 'section') {
            // We use 'w' (new width) as the container width
            await this.reflowChildren(id, w);
        }
    }

    private async reflowChildren(parentId: number, containerWidth: number) {
        const { collisionService } = await import('../services/collisionService');

        const children = this.state.items
            .filter(b => b.parent_id === parentId)
            .sort((a, b) => (a.y - b.y) || (a.x - b.x));

        if (children.length === 0) return;

        const placedItems: { x: number, y: number, w: number, h: number }[] = [];

        for (const child of children) {
            const slot = collisionService.findAvailableSlot(child.w, child.h, placedItems, containerWidth);

            placedItems.push({ x: slot.x, y: slot.y, w: child.w, h: child.h });

            if (child.x !== slot.x || child.y !== slot.y) {
                await retryOnRateLimit(() => this.updateItem({
                    id: child.id,
                    x: slot.x,
                    y: slot.y
                }));
            }
        }
    }

    /** Throws when the item was not added, so the caller can say why. */
    async addItem(newItem: Omit<GridItem, 'id' | 'created_at'>): Promise<GridItem> {
        // --- DEMO MODE ---
        if (this.isDemo()) {
            const tagged = { ...newItem } as GridItem;
            // Tag with the active dashboard so new items stay on the right one.
            if (this.state.currentDashboardId != null && tagged.dashboard_id == null) {
                tagged.dashboard_id = this.state.currentDashboardId;
            }
            const board = this.state.currentDashboardId;
            const createdItem = await demoService.saveItem(tagged);
            this.showAdded(createdItem, board);
            this.notify();
            return createdItem;
        }

        // Serialize concurrent addItem calls so collision detection always reads
        // the up-to-date items array and two rapid adds never land on the same slot.
        const prev = this._addItemQueue;
        const { promise, resolve: resolveCurrent } = Promise.withResolvers<void>();
        this._addItemQueue = promise;
        await prev;

        try {
            this.ensureItemsIsArray();

            // Sync with backend FIRST
            // We wait for the backend to return the real ID to ensure consistency.
            // Compatibility Fix: Ensure URL is empty string for widgets
            const payload: any = { ...newItem };
            if (payload.type === 'widget' && !payload.url) {
                payload.url = '';
            }

            // Always tag the item with the active dashboard so it is never
            // stored as NULL and cannot bleed into other dashboards.
            const board = this.state.currentDashboardId;
            if (board !== null) {
                payload.dashboard_id = board;
            }


            // Dynamic Grid Width Detection
            const { userStore } = await import('./userStore');
            const user = userStore.getUser();
            const prefs = user?.preferences;

            // Priority: State > DOM > Window
            let gridWidth = this.state.gridColumns;

            // Fallback (e.g. initial load before ResizeObserver)
            if (!gridWidth || gridWidth < 1) {
                const minWidth = prefs?.widget_min_width || 140;
                const gap = 16;
                const gridEl = document.querySelector('bookmark-grid');
                const availableWidth = this.state.availableWidth || gridEl?.clientWidth || window.innerWidth;
                gridWidth = Math.floor((availableWidth + gap) / (minWidth + gap));
            }

            if (gridWidth < 1) gridWidth = 1;
            if (gridWidth > 24) gridWidth = 24;

            // The caller picked the slot before its turn came, and the one added just before may have taken it.
            const taken = !payload.parent_id && this.state.items.some(i => !i.parent_id
                && payload.x < i.x + i.w && i.x < payload.x + (payload.w || 1)
                && payload.y < i.y + i.h && i.y < payload.y + (payload.h || 1));
            if (!payload.x || !payload.y || taken) {
                const { collisionService } = await import('../services/collisionService');
                // We need to pass the CURRENT items to find a slot
                const slot = collisionService.findCompactPosition(payload.w || 1, payload.h || 1, this.state.items, gridWidth);
                payload.x = slot.x;
                payload.y = slot.y;
            }

            const createdItem = await this.saving(() => dashboardService.createItem(payload));
            this.state.isOffline = false;

            // Add the REAL item from backend
            this.showAdded(createdItem, board);
            this.saveToLocalStorage();
            this.notify();
            return createdItem;
        } catch (err) {
            console.error('[DashboardStore] Failed to add item', err);
            this.noteFailedSave(err);
            this.notify();
            throw err;
        } finally {
            resolveCurrent();
        }
    }

    /**
     * Puts a new item on screen only if its board is the one there, and once: after
     * leaving and coming back, a read of the board may have brought it already.
     */
    private showAdded(item: GridItem, board: number | null) {
        if (this.state.currentDashboardId !== board) return;
        if (!this.state.items.some(i => i.id === item.id)) this.state.items.push(item);
    }

    /**
     * Removes an item. A section takes what is inside it with it, unless `keepChildren`: then only the section
     * goes and its bookmarks stay on the board where they are drawn, without a section (a child's place is
     * relative to its section, so it takes the section's own place plus that offset).
     */
    async deleteItem(id: number, opts: { keepChildren?: boolean } = {}) {
        // --- DEMO MODE ---
        if (this.isDemo()) {
            const gone = this.goingWith(id, !!opts.keepChildren);
            this.state.items = this.releasedOrRemoved(id, !!opts.keepChildren);
            await demoService.deleteItem(id, opts);
            // Told first: an editor taken off the page by it holds its text on the way out, and that is
            // what is forgotten next.
            this.notify();
            gone.forEach(each => noteDrafts.forget(each));
            return;
        }

        this.ensureItemsIsArray();

        // Optimistic delete
        const itemIndex = this.state.items.findIndex(item => item.id === id);

        if (itemIndex === -1) {
            console.warn('[DashboardStore] Item not found for deletion:', id);
            return;
        }

        const board = this.state.currentDashboardId;
        const cacheKey = this.getStorageKey();
        const deletedItem = this.state.items[itemIndex];
        // A section owns what is inside it and the server removes those with it, so they leave
        // this list too; left here they would still be counted, searched and checked until a reload.
        const inside = this.state.items.filter(item => item.parent_id === id);
        const gone = this.goingWith(id, !!opts.keepChildren);
        this.state.items = this.releasedOrRemoved(id, !!opts.keepChildren);
        this.saveToLocalStorage();
        this.notify();

        // Sync with backend
        try {
            await this.saving(() => dashboardService.deleteItem(id, opts));
            // A note deleted with unsaved text has nothing left to wait for.
            gone.forEach(each => noteDrafts.forget(each));
        } catch (apiError) {
            // Rollback on failure
            console.error('[DashboardStore] Failed to delete item, rolling back', apiError);
            const released = new Set(inside.map(item => item.id));
            this.takeBack(board, cacheKey, items => items.some(item => item.id === id)
                ? items // Read again since, with it: nothing to put back.
                : [...items.filter(item => !released.has(item.id)), deletedItem, ...inside]);
            this.notify();
            // It is back on screen: whoever deleted it says why.
            throw apiError;
        }
    }

    /** What deleting `id` removes: the item, and what is inside it unless that stays. */
    private goingWith(id: number, keepChildren: boolean): number[] {
        const inside = keepChildren ? [] : this.state.items.filter(item => item.parent_id === id);
        return [id, ...inside.map(item => item.id)];
    }

    /** The list without `id`, and without what is inside it, or with that put on the board at the cells it was drawn on. */
    private releasedOrRemoved(id: number, keepChildren: boolean) {
        const section = this.state.items.find(item => item.id === id);
        return this.state.items
            .filter(item => item.id !== id && (keepChildren || item.parent_id !== id))
            .map(item => (keepChildren && section && item.parent_id === id)
                ? { ...item, parent_id: undefined, x: section.x + item.x - 1, y: section.y + item.y - 1 }
                : item);
    }

    getState() {
        this.ensureItemsIsArray();
        return {
            ...this.state,
            items: [...this.state.items]
        };
    }

    // ── Multi-Dashboard ────────────────────────────────────────────────────────

    /**
     * Fetches all dashboards for the current user.
     * If no dashboard is selected yet, auto-selects the default (or first) one.
     */
    async fetchDashboards(): Promise<void> {
        const { multiDashboardService } = await import('../services/multiDashboardService');
        const raw = await multiDashboardService.getAll();
        const result = Array.isArray(raw) ? raw : [];
        this.state.dashboards = result;

        if (this.state.currentDashboardId === null && result.length > 0) {
            // Priority: Default flag (synced from last session on any device) > First item
            const defaultDash = result.find(d => d.is_default) ?? result[0];
            this.state.currentDashboardId = defaultDash.id;

            // Remove the stale "default" catch-all key now that we have a real dashboard ID.
            // Without this, fetchItems() would read old content from a previous dashboard
            // on the next page load if the order of fetches ever changed.
            if (this.userId) {
                localStorage.removeItem(`lastboard-items-${this.userId}-default`);
            }
        }

        this.notify();
    }

    /**
     * Switches the active dashboard, clears the item cache, and re-fetches items.
     */
    async switchDashboard(id: number): Promise<void> {
        this.boardChanges++;
        this.boardSaves = { now: 0, seen: 0, readAgain: false };
        this.state.currentDashboardId = id;
        this.state.items = [];
        this.state.loading = true;
        this.notify();

        // 1. Persist choice universally to the backend
        const { multiDashboardService } = await import('../services/multiDashboardService');
        multiDashboardService.setDefault(id).catch(err => {
            console.warn('[DashboardStore] Failed to sync default dashboard to backend', err);
        });

        // 2. Load items for the new dashboard
        await this.fetchItems();
    }

    /** The board on screen is not shared with this account any more: its copy goes, and the account's own is shown. */
    private async leaveShared(): Promise<void> {
        const board = this.sharedBoard!;
        try { localStorage.removeItem(this.getStorageKey()); } catch { /* there was no copy */ }
        this.state.items = [];
        this.state.loading = true;
        this.notify();
        await this.fetchDashboards().catch(() => { this.state.dashboards = this.state.dashboards.filter(d => d.id !== board.id); });
        const own = this.ownDashboards.find(d => d.is_default) ?? this.ownDashboards[0];
        if (own) await this.switchDashboard(own.id);
        window.dispatchEvent(new CustomEvent('board-withdrawn', { detail: board }));
    }

    /**
     * Creates a new dashboard and refreshes the list.
     * Does NOT auto-switch to it.
     */
    async createDashboard(name: string): Promise<Dashboard> {
        const { multiDashboardService } = await import('../services/multiDashboardService');
        const newDash = await multiDashboardService.create(name);
        await this.fetchDashboards();
        return newDash;
    }

    /**
     * Renames a dashboard.
     */
    async renameDashboard(id: number, name: string): Promise<void> {
        const { multiDashboardService } = await import('../services/multiDashboardService');
        await multiDashboardService.rename(id, name);
        await this.fetchDashboards();
    }

    /**
     * Deletes a dashboard.
     * If the deleted dashboard is the currently active one, switches to the new default.
     */
    async deleteDashboard(id: number): Promise<void> {
        const { multiDashboardService } = await import('../services/multiDashboardService');
        await multiDashboardService.delete(id);

        if (this.state.currentDashboardId === id) {
            await this.fetchDashboards();
            const newDefault = this.state.dashboards.find(d => d.is_default) ?? this.state.dashboards[0];
            if (newDefault) {
                await this.switchDashboard(newDefault.id);
            }
        } else {
            await this.fetchDashboards();
        }
    }

    /**
     * Saves a new order for the dashboards list.
     */
    async reorderDashboards(ids: number[]): Promise<void> {
        const { multiDashboardService } = await import('../services/multiDashboardService');
        await multiDashboardService.reorder(ids);
        await this.fetchDashboards();
    }
}

export const dashboardStore = new DashboardStore();
