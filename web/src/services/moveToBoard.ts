import { dashboardStore } from '../store/dashboardStore';
import { i18n } from './i18n';
import { iconForEdit, resolveIconUrl } from './iconUrl';
import { saveErrorMessage } from './saveError';
import { serviceIconUrl } from './serviceLogo';

/** What a notice calls a bookmark, a section or a widget, and its icon if it has one. */
function nameAndPicture(content: unknown): { title?: string; image?: string } {
    try {
        const c = typeof content === 'string' ? JSON.parse(content) : content;
        const name = c?.label || c?.title;
        return { title: typeof name === 'string' ? name : undefined, image: (c?.widgetId === 'service' ? serviceIconUrl(iconForEdit(c)) : resolveIconUrl(iconForEdit(c))) || undefined };
    } catch {
        return {}; // Unreadable content only costs the notice its name.
    }
}

/**
 * Moves one item, or the selected ones, to another board, and says how it went:
 * what moved, with a button to go there, and why anything did not.
 */
export async function moveToBoard(
    what: { itemId?: number; itemIds?: number[]; gridCols?: number },
    targetId: number,
): Promise<void> {
    const { itemId, itemIds, gridCols } = what;
    const name = dashboardStore.getState().dashboards.find(d => d.id === targetId)?.name ?? '';
    // Read before the move, which takes the item off this board.
    const about = itemId === undefined ? {} : nameAndPicture(dashboardStore.getState().items.find(i => i.id === itemId)?.content);
    const sayMoved = (count = '') => window.notifier?.show({
        ...about,
        message: `${i18n.t('notifier.moved_to')} «${name}»${count}`,
        action: { label: i18n.t('general.go'), onClick: () => { dashboardStore.switchDashboard(targetId); } },
    });
    const sayFailed = (err: unknown) =>
        window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error');

    if (itemIds?.length) {
        const { moved, failure } = await dashboardStore.moveItemsToDashboard(itemIds, targetId, gridCols);
        if (moved) {
            dashboardStore.setSelectMode(false); // leave selection mode after a bulk move
            sayMoved(` (${moved})`);
        }
        if (failure !== undefined) sayFailed(failure);
        return;
    }

    try {
        if (itemId !== undefined && await dashboardStore.moveItemToDashboard(itemId, targetId, gridCols)) sayMoved();
    } catch (err) {
        sayFailed(err);
    }
}
