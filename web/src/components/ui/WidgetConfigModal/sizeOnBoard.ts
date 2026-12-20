/** What the board says of an item taking another size: the same rules its corner handle keeps, on the board as it is now. */
import { dashboardStore } from '../../../store/dashboardStore';
import { i18n } from '../../../services/i18n';
import { checkSize, type SizeCheck } from '../../../services/itemResize';
import { cellsLabel, type Cells } from '../../../services/previewSize';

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

/**
 * What is said on the preview about the size tried: a title, what is behind it when there is something to add, and the
 * change of size it is about. `warn`: the board cannot give it. `info`: it can, and takes something out of a section.
 * `ok`: it can, and it is the size that will be saved.
 */
export interface SizeNote {
    tone: 'warn' | 'info' | 'ok';
    title: string;
    detail?: string;
    from: Cells;
    to: Cells;
}

export function noteFor(itemId: number, to: Cells): SizeNote | null {
    const item = dashboardStore.getState().items.find(i => i.id === itemId);
    const check = checkOnBoard(itemId, to);
    if (!item || !check) return null;
    const note = { from: { w: item.w, h: item.h }, to };
    if (!check.ok) {
        if (check.reason === 'small') {
            return { ...note, tone: 'warn', title: i18n.t('widget.preview.too_small_title'), detail: i18n.t('widget.preview.too_small_min', { size: cellsLabel(check.min) }) };
        }
        return {
            ...note, tone: 'warn', title: i18n.t('widget.preview.no_space_title'),
            detail: i18n.t(check.reason === 'edge' ? 'widget.preview.no_space_edge' : 'widget.preview.no_space_blocked'),
        };
    }
    if (check.eject > 0) {
        return { ...note, tone: 'info', title: i18n.t('widget.preview.eject_note', { count: i18n.formatNumber(check.eject) }), detail: i18n.t('widget.preview.eject_detail') };
    }
    return { ...note, tone: 'ok', title: i18n.t('widget.preview.apply_title'), detail: i18n.t('widget.preview.apply_detail') };
}
