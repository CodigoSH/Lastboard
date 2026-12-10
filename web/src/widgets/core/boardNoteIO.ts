import { dashboardStore } from '../../store/dashboardStore';
import { i18n } from '../../services/i18n';
import { WidgetContentHelper } from '../../services/widgetContentHelper';
import { storedNoteText, type NoteIO } from './notepadSync';

/** What a note's settings window holds. The text is not among it. */
const SETTINGS = ['title', 'borderColor', 'borderWidth', 'look', 'fontSize', 'toolbar', 'show'] as const;

/**
 * Saves the settings of a note as `chosen` has them, and nothing of its text.
 * They are put into the note as the board has it now, and written only if the
 * server still has that text. A newer one is read and the settings are put into
 * it: the window does not edit the text, so there is nothing to ask. Throws when
 * it could not be saved.
 */
export async function saveNoteSettings(id: number, chosen: Record<string, unknown>): Promise<void> {
    for (let tries = 0; tries < 3; tries++) {
        const item = dashboardStore.getState().items.find((i) => i.id === id);
        if (!item) throw Object.assign(new Error('error.not_found'), { status: 404 });
        const content = { ...WidgetContentHelper.parse(item.content) };
        for (const key of SETTINGS) {
            if (key in chosen) content[key] = chosen[key];
            else delete content[key];
        }
        const outcome = await dashboardStore.updateItemGuarded(
            { id, content: WidgetContentHelper.serialize(content) },
            { text: storedNoteText(item.content) },
        );
        if (outcome === 'saved') return;
        await dashboardStore.fetchItems();
    }
    throw Object.assign(new Error('error.conflict'), { status: 409 });
}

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
