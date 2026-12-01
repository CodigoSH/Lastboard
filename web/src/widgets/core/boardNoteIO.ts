import { dashboardStore } from '../../store/dashboardStore';
import { i18n } from '../../services/i18n';
import { storedNoteText, type NoteIO } from './notepadSync';

/**
 * A guarded save of the text of one board item. `withText` puts the new text
 * into the item's content as it is now; only the content is sent, so a save from
 * an old copy cannot put back an old position or size.
 */
export function boardNoteIO(id: number, withText: (content: unknown, text: string) => string): NoteIO {
    const current = () => dashboardStore.getState().items.find((i) => i.id === id);
    return {
        write: async (text, base) => {
            const item = current();
            // Gone from the board in front: said as the server says it.
            if (!item) throw Object.assign(new Error('error.not_found'), { status: 404 });
            return dashboardStore.updateItemGuarded({ id, content: withText(item.content, text) }, { text: base });
        },
        // The editor does not show what arrives: it holds the unsaved edits.
        refetch: () => dashboardStore.fetchItems(),
        stored: () => {
            const item = current();
            return item ? storedNoteText(item.content) : undefined;
        },
        confirmReplace: async () => {
            const modal = document.querySelector('confirmation-modal') as
                { confirm(title: string, message: string): Promise<boolean> } | null;
            return modal
                ? modal.confirm(i18n.t('widget.notepad.conflict_title'), i18n.t('widget.notepad.conflict_message'))
                : false;
        },
        kept: () => window.notifier?.show(i18n.t('widget.notepad.conflict_kept'), 'error'),
    };
}
