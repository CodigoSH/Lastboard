/**
 * What a widget whose text is written in place (the notepad, Markdown) does when
 * the stored note is not the one it is showing, and how it saves.
 *
 * Kept apart from the widgets so the decisions can be tested without a browser.
 * The decision is the whole of the bug it replaces: the widget read the note
 * once, when it was drawn, from whatever copy this browser held, and never
 * looked again — so a note saved on another device showed up one reload late,
 * and a save made from the old copy replaced the new one without a word.
 *
 * `base` is the text as it was when this widget last agreed with the server, and
 * `incoming` is what the store holds now. Both are the raw stored text, not
 * what the editor shows: the server compares the raw string.
 */
export type NoteSync =
    /** Nothing to do: the store holds what is already here. */
    | 'same'
    /** Another device saved a newer note and nothing is being edited here: show it. */
    | 'show'
    /** A newer note exists but there are unsaved edits here: leave the editor alone. */
    | 'hold';

export function decideNoteSync(base: string | null, incoming: string | null, dirty: boolean): NoteSync {
    if (incoming === base) return 'same';
    return dirty ? 'hold' : 'show';
}

/** What a guarded save needs from the widget and from the board around it. */
export interface NoteIO {
    /** Stores `text` only if the server still has `base`. Throws when it could not be stored. */
    write(text: string, base: string | null): Promise<'saved' | 'conflict'>;
    /** Brings in what the server has now. */
    refetch(): Promise<unknown>;
    /** The stored text, null when the item has none and undefined when the item is gone. */
    stored(): string | null | undefined;
    /** Asks whether to replace the newer note. */
    confirmReplace(): Promise<boolean>;
    /** Nothing was written: say that the edits are still on screen. */
    kept(): void;
}

/**
 * The note one widget is holding: what it started from, and how it is saved.
 *
 * A save is written only if the server still has that starting text. If it does
 * not, another device saved first: nothing is written, the newer note is
 * fetched, and the person decides, replacing it knowingly or keeping what they
 * typed here, unsaved, to copy from.
 */
export class GuardedNote {
    private base: string | null = null;
    private queue: Promise<unknown> = Promise.resolve();

    /** The widget is now showing `text` as stored. */
    load(text: string | null): void {
        this.base = text;
    }

    /** Resolves once the saves started so far are over, however they ended. */
    settled(): Promise<unknown> {
        return this.queue;
    }

    /** Whether `text` is what the server holds, as far as this widget knows. */
    stores(text: string): boolean {
        return this.base === text;
    }

    /** The newer note to show, or undefined when the editor stays as it is. */
    follow(incoming: string | null, dirty: boolean): { text: string | null } | undefined {
        if (decideNoteSync(this.base, incoming, dirty) !== 'show') return undefined;
        this.base = incoming;
        return { text: incoming };
    }

    /**
     * True once `text` is on the server, false when the person left the newer
     * note as it is. One save runs at a time: a second one started meanwhile
     * would carry the same base and be refused by the first.
     */
    save(text: string, io: NoteIO): Promise<boolean> {
        const run = this.queue.then(() => this.attempt(text, io, 0));
        this.queue = run.catch(() => undefined);
        return run;
    }

    private async attempt(text: string, io: NoteIO, tries: number): Promise<boolean> {
        const outcome = await io.write(text, this.base);
        if (outcome === 'saved') {
            this.base = text;
            return true;
        }

        await io.refetch();
        const replace = tries < 3 && io.stored() !== undefined && await io.confirmReplace();
        // Read after the answer: the note may have moved while the question was open.
        const there = io.stored();
        if (!replace || there === undefined) {
            io.kept();
            return false;
        }
        // Knowingly replacing: the base becomes the note that is there now, so
        // another save in the meantime asks again instead of being overwritten.
        this.base = there;
        return this.attempt(text, io, tries + 1);
    }
}

/** The text a stored item holds, as stored; null when it has none. */
export function storedNoteText(content: unknown): string | null {
    let obj: unknown = content;
    if (typeof content === 'string') {
        try { obj = JSON.parse(content); } catch { return null; }
    }
    const text = (obj as { text?: unknown } | null)?.text;
    return typeof text === 'string' ? text : null;
}
