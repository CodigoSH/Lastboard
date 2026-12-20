/**
 * What size an item can have on the board, and whether the board has room for it: the rules the corner handle
 * drags by, kept in one place so the settings window cannot offer what the handle would refuse.
 */
import { collisionService } from './collisionService';
import type { GridItem } from '../types';
import type { Cells } from './previewSize';

export interface Limits { minW: number; minH: number; maxW: number; maxH: number }

/** The smallest and the largest an item can be: by what it is, and for a widget by which one. */
export function resizeLimits(item: Pick<GridItem, 'type' | 'content'>): Limits {
    if (item.type === 'widget') {
        let widgetId = '';
        try {
            const data = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
            widgetId = String(data?.widgetId ?? '').toLowerCase();
        } catch {
            // A widget whose content cannot be read has no minimum to keep.
        }
        if (widgetId === 'notepad') return { minW: 2, minH: 2, maxW: 12, maxH: 12 };
        if (widgetId === 'clock' || widgetId === 'weather') return { minW: 2, minH: 1, maxW: 12, maxH: 12 };
        return { minW: 1, minH: 1, maxW: 12, maxH: 12 };
    }
    if (item.type === 'section') return { minW: 1, minH: 1, maxW: 12, maxH: 12 };
    // A bookmark is at most two cells each way.
    return { minW: 1, minH: 1, maxW: 2, maxH: 2 };
}

/** A size brought into the limits of the item. */
export function constrainSize(w: number, h: number, item: Pick<GridItem, 'type' | 'content'>): Cells {
    const l = resizeLimits(item);
    return { w: Math.max(l.minW, Math.min(l.maxW, w)), h: Math.max(l.minH, Math.min(l.maxH, h)) };
}

/** Whether the item can take a size where it stands, and how many of its own it would have to let go of. */
export type SizeCheck =
    | { ok: true; eject: number }
    /** `small`: under what the item can be (`min` is what it can be at least). `edge`: it would go past the board's limits. `blocked`: another item is in the way. */
    | { ok: false; reason: 'small'; min: Cells }
    | { ok: false; reason: 'edge' | 'blocked' };

export function checkSize(item: GridItem, to: Cells, items: GridItem[], columns: number): SizeCheck {
    if (to.w === item.w && to.h === item.h) return { ok: true, eject: 0 };
    const l = resizeLimits(item);
    if (to.w < l.minW || to.h < l.minH) return { ok: false, reason: 'small', min: { w: l.minW, h: l.minH } };
    if (to.w > l.maxW || to.h > l.maxH || item.x + to.w - 1 > columns) return { ok: false, reason: 'edge' };
    const where = { x: item.x, y: item.y, w: to.w, h: to.h, id: item.id, parent_id: item.parent_id };
    if (!collisionService.calculateDropValidity(where, items, columns).valid) return { ok: false, reason: 'blocked' };
    const inside = item.type === 'section' ? items.filter(i => i.parent_id === item.id) : [];
    return { ok: true, eject: inside.length ? collisionService.planSectionResize(inside, to.w, to.h).eject.length : 0 };
}
