import { dashboardStore } from '../store/dashboardStore';
import { i18n } from './i18n';
import { saveErrorMessage } from './saveError';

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
    const sayMoved = (count = '') => window.notifier?.show({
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
