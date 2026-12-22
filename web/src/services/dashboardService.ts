import { retryOnRateLimit } from './retryOnRateLimit';
import { apiService } from './apiService';
import { guardedUpdateBody } from './itemUpdate';
import type { Check } from './statusPlan';
import { GridItem, MessageResponse } from '../types';

/**
 * Dashboard Service
 * Handles grid item management, including coordinate updates and drag-and-drop persistence.
 */
export const dashboardService = {
    async getItems(dashboardId?: number): Promise<GridItem[]> {
        const url = dashboardId !== undefined
            ? `/api/dashboard?dashboard_id=${dashboardId}`
            : '/api/dashboard';
        return apiService.get<GridItem[]>(url);
    },

    async updateItem(item: Partial<GridItem> & { id: number }): Promise<MessageResponse> {
        // Fix for un-nesting: If parent_id is explicitly undefined (meaning set to null/root),
        // we need to signal the backend because JSON.stringify strips undefined fields.
        const payload: any = { ...item };
        if (item.parent_id === undefined && 'parent_id' in item) {
            // Logic: Check if it's REALLY undefined (missing) or explicitly set to undefined/null.
            // TS makes this hard. Use a sentinel or just check logic.
            // But actually, updateItem is usually called with Partial<GridItem>.
            // If caller passed { parent_id: undefined }, it exists in object.
            payload.clear_parent = true;
        }
        return apiService.patch<MessageResponse>(`/api/dashboard/item/${item.id}`, payload);
    },

    /**
     * Saves new content only if the fields named in `expected` still hold what
     * the caller last saw. Rejects with the server's "error.conflict" when they
     * do not, which means somebody else saved in between.
     *
     * Sends the content and nothing else: the rest of an item (position, size)
     * is whatever this browser's copy says, and that copy may be the old one.
     */
    async updateItemGuarded(
        item: { id: number; content: string },
        expected: Record<string, string | null>,
    ): Promise<MessageResponse> {
        return apiService.patch<MessageResponse>(`/api/dashboard/item/${item.id}`, guardedUpdateBody(item, expected));
    },

    async createItem(item: Omit<GridItem, 'id' | 'created_at'>): Promise<GridItem> {
        return apiService.post<GridItem>('/api/dashboard/item', item);
    },

    /**
     * Moves an item to another dashboard, carrying its whole subtree (used for
     * sections). The backend reassigns every descendant in one transaction.
     */
    async moveItem(id: number, payload: { dashboard_id: number; x: number; y: number }): Promise<MessageResponse> {
        return apiService.patch<MessageResponse>(`/api/dashboard/item/${id}/move`, payload);
    },

    /** `keepChildren`: a section goes alone and what was inside stays on the board, without a section. */
    async deleteItem(id: number, opts: { keepChildren?: boolean } = {}): Promise<MessageResponse> {
        return apiService.delete<MessageResponse>(`/api/dashboard/item/${id}${opts.keepChildren ? '?keep_children=1' : ''}`);
    },

    async checkHealth(url: string): Promise<{ status: string }> {
        return apiService.get<{ status: string }>(`/api/dashboard/health?url=${encodeURIComponent(url)}`);
    },

    /** The status of each address, by address, checked as the account's bookmark with it asks. */
    async checkHealthBatch(urls: string[]): Promise<Record<string, string>> {
        return retryOnRateLimit(() => apiService.post<Record<string, string>>('/api/dashboard/health/batch', { urls }));
    },

    /**
     * The status of each address checked as `checks` says for its place,
     * answered in the same order: one address may be asked about twice.
     */
    async checkHealthEach(urls: string[], checks: Check[]): Promise<string[]> {
        return retryOnRateLimit(() => apiService.post<string[]>('/api/dashboard/health/batch', { urls, checks }));
    }
};
