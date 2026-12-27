import { dashboardStore, type DashboardState } from '../store/dashboardStore';
import type { GridItem } from '../types';
import { apiService } from './apiService';
import { retryOnRateLimit } from './retryOnRateLimit';

/** What was decided for somebody about each item, by its id. */
export type Choices = Record<number, boolean>;

/** Where a grid and its widgets find what they draw: the open board, or one that is only being looked at. */
export interface Board {
    getState(): DashboardState;
    subscribe(listener: (state: DashboardState) => void): () => void;
    isSavingContent(id: number): boolean;
    /** Nothing on it can be written, moved or acted on from here. */
    readonly readOnly: boolean;
    /** Looked at as this person will have it, with what is decided and not saved. */
    readonly as?: { as: number; items: Choices };
}

/** Rows left with nothing in them close up; what is left keeps its place among the rest. */
export function closeRows(items: GridItem[]): GridItem[] {
    const used = new Set<number>();
    for (const i of items) if (!i.parent_id) for (let r = 0; r < (i.h || 1); r++) used.add((i.y || 1) + r);
    const above = (y: number) => [...used].filter(r => r < y).length;
    return items.map(i => (i.parent_id ? i : { ...i, y: above(i.y || 1) + 1 }));
}

/** A board drawn without being opened: the open one stays as it was, and nothing of this one is kept. */
export class ShownBoard implements Board {
    readonly readOnly = true;
    private tellers = new Set<() => void>();

    constructor(private items: GridItem[], readonly as?: Board['as']) { }

    getState(): DashboardState {
        return {
            ...dashboardStore.getState(), items: this.items.map(i => ({ ...i })), searchQuery: '',
            loading: false, isEditing: false, selectMode: false, selectedIds: [],
        };
    }

    /** The store's own news as well: the readings of this machine come with them. */
    subscribe(listener: (state: DashboardState) => void): () => void {
        const tell = () => listener(this.getState());
        this.tellers.add(tell);
        const stop = dashboardStore.subscribe(tell);
        return () => { stop(); this.tellers.delete(tell); };
    }

    isSavingContent(): boolean { return false; }

    setStatuses(statuses: ReadonlyMap<number, GridItem['status']>): void {
        this.items = this.items.map(i => ({ ...i, status: statuses.get(i.id) ?? i.status }));
        this.tellers.forEach(tell => tell());
    }
}

/** The board an element is on: the one its grid draws. */
export function boardOf(el: Element): Board {
    const host = (el.getRootNode() as Partial<ShadowRoot>).host as { shown?: Board } | undefined;
    return host?.shown ?? dashboardStore;
}

/** What a shared widget shows, read by the server with what its owner may read. */
export function readShared<T>(el: Element, itemId: number, ask: { want?: string; history?: boolean } = {}): Promise<T> {
    return retryOnRateLimit(() => apiService.post<T>(`/api/widget/${itemId}/shared`, { ...boardOf(el).as, ...ask }));
}
