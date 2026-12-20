/** What the board says of an item taking another size: the same rules its corner handle keeps, on the board as it is now. */
import { dashboardStore } from '../../../store/dashboardStore';
import { i18n } from '../../../services/i18n';
import { checkSize, type SizeCheck } from '../../../services/itemResize';
import type { Cells } from '../../../services/previewSize';

/** Null when the item is not on the board in front of us (another board, a phone's list). */
export function checkOnBoard(itemId: number, to: Cells): SizeCheck | null {
    const { items, gridColumns } = dashboardStore.getState();
    const item = items.find(i => i.id === itemId);
    return item ? checkSize(item, to, items, gridColumns || 12) : null;
}

/** Why a size cannot be given, in words; null when it can. */
export function whyNot(check: SizeCheck | null): string | null {
    if (!check || check.ok) return null;
    return i18n.t(check.reason === 'small' ? 'widget.preview.too_small' : 'widget.preview.no_space');
}

/** What is said under the preview about the size tried: why it cannot be given, or what it would take out of a section. */
export interface SizeNote { text: string; warn: boolean }

export function noteFor(itemId: number, to: Cells): SizeNote | null {
    const check = checkOnBoard(itemId, to);
    const why = whyNot(check);
    if (why) return { text: why, warn: true };
    if (check?.ok && check.eject > 0) {
        return { text: i18n.t('widget.preview.eject_note', { count: i18n.formatNumber(check.eject) }), warn: false };
    }
    return null;
}
