import { collisionService } from './collisionService';
import { retryOnRateLimit } from './retryOnRateLimit';
import { dashboardStore } from '../store/dashboardStore';
import type { GridItem } from '../types';
import type { Cells } from './previewSize';

/**
 * Gives an item a new size. A section that gets smaller lets go of what no longer fits: it goes to the first free
 * place of the board, one after the other, so two of them do not take the same one.
 */
export function applyItemSize(item: GridItem, to: Cells, items: GridItem[], columns: number): Promise<void> {
    // One change made of several saves: nobody leaves the page between two of them.
    return dashboardStore.saving(() => apply(item, to, items, columns));
}

async function apply(item: GridItem, to: Cells, items: GridItem[], columns: number): Promise<void> {
    if (item.type === 'section') {
        const children = items.filter(b => b.parent_id === item.id);
        const { eject } = collisionService.planSectionResize(children, to.w, to.h);
        if (eject.length > 0) {
            // Every place is found before anything is saved.
            const simulated = [...items];
            const moves = eject.map(child => {
                const slot = collisionService.findCompactPosition(child.w, child.h, simulated, columns);
                simulated.push({ ...child, x: slot.x, y: slot.y, parent_id: undefined });
                return { id: child.id, x: slot.x, y: slot.y, parent_id: undefined };
            });
            await Promise.all(moves.map(move => retryOnRateLimit(() => dashboardStore.updateItem(move))));
        }
    }
    await dashboardStore.resizeItem(item.id, to.w, to.h);
}
