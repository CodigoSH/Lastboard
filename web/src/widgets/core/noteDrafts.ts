import type { GuardedNote } from './notepadSync';

/** What a note editor held when it was taken off the page with text not saved. */
export interface NoteDraft {
    text: string;
    /** The same guard, so a later save still knows what the text was written over. */
    note: GuardedNote;
}

/**
 * Text not saved in editors that are not on the page, by item.
 *
 * The board takes a widget off for a search, in touch mode, when another board
 * is opened or when its tile is moved, and none of those says anything about
 * the text. It waits here, in this tab only and unsent, for the next editor of
 * the same item.
 */
export class NoteDrafts {
    private held = new Map<number, NoteDraft>();

    constructor(page?: { addEventListener(type: 'beforeunload', listener: (e: BeforeUnloadEvent) => void): void }) {
        // An editor on the page warns for itself; this is for those that are not.
        page?.addEventListener('beforeunload', (e) => {
            if (this.held.size === 0) return;
            e.preventDefault();
            e.returnValue = '';
        });
    }

    hold(id: number, draft: NoteDraft): void {
        this.held.set(id, draft);
    }

    /** Hands the draft to the editor that will show it, which answers for it from then on. */
    take(id: number): NoteDraft | undefined {
        const draft = this.held.get(id);
        this.held.delete(id);
        return draft;
    }

    /** `text` is on the server: a draft that says the same has nothing left to keep. */
    saved(id: number, text: string): void {
        if (this.held.get(id)?.text === text) this.held.delete(id);
    }

    /** The item is gone. */
    forget(id: number): void {
        this.held.delete(id);
    }
}

export const noteDrafts = new NoteDrafts(typeof window === 'undefined' ? undefined : window);
