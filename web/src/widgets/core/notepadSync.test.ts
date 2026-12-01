import { describe, expect, it } from 'bun:test';
import { decideNoteSync, storedNoteText, GuardedNote, type NoteIO } from './notepadSync';

/**
 * A server and a store in a few lines: `server` is what is stored there, `here`
 * the copy this browser holds. A write is refused unless what it was based on is
 * still what the server has.
 */
function world(start: string | null) {
    const w = {
        server: start,
        here: start,
        missing: false,
        offline: false,
        answers: [] as boolean[],
        asked: 0,
        kept: 0,
        writes: [] as Array<{ text: string; base: string | null }>,
        gate: null as null | Promise<void>,
    };
    const io: NoteIO = {
        write: async (text, base) => {
            w.writes.push({ text, base });
            // A save that never gives up has to fail here, not hang the run.
            if (w.writes.length > 10) throw new Error('the save does not stop');
            if (w.gate) await w.gate;
            if (w.offline) throw new TypeError('Failed to fetch');
            if (base !== w.server) return 'conflict';
            w.server = w.here = text;
            return 'saved';
        },
        refetch: async () => { w.here = w.server; },
        stored: () => (w.missing ? undefined : w.here),
        confirmReplace: async () => { w.asked++; return w.answers.shift() ?? false; },
        kept: () => { w.kept++; },
    };
    return { w, io };
}

describe('GuardedNote.follow', () => {
    it('hands over a newer note once, when nothing is being edited', () => {
        const note = new GuardedNote();
        note.load('a');
        expect(note.follow('a', false)).toBeUndefined();
        expect(note.follow('b', false)).toEqual({ text: 'b' });
        expect(note.follow('b', false)).toBeUndefined();
    });

    // Following what is being replaced would make the next save pass the guard.
    it('keeps its base while there are unsaved edits, so the save is still refused', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        w.server = w.here = 'from elsewhere';
        expect(note.follow('from elsewhere', true)).toBeUndefined();
        expect(await note.save('mine', io)).toBe(false);
        expect(w.server).toBe('from elsewhere');
    });
});

describe('GuardedNote.save', () => {
    it('writes from the text it started from, and moves its base to what it wrote', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        expect(await note.save('b', io)).toBe(true);
        expect(await note.save('c', io)).toBe(true);
        expect(w.writes).toEqual([{ text: 'b', base: 'a' }, { text: 'c', base: 'b' }]);
        expect(w.asked).toBe(0);
    });

    it('asks before replacing a newer note, and writes nothing when told no', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        w.server = 'other device';
        expect(await note.save('mine', io)).toBe(false);
        expect(w.server).toBe('other device');
        expect([w.asked, w.kept, w.writes.length]).toEqual([1, 1, 1]);
    });

    it('replaces it when told to, from the note that is there now', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        w.server = 'other device';
        w.answers = [true];
        expect(await note.save('mine', io)).toBe(true);
        expect(w.server).toBe('mine');
        expect(w.writes[1]).toEqual({ text: 'mine', base: 'other device' });
        expect(w.kept).toBe(0);
    });

    it('stops asking after three replacements that were refused again', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        let n = 0;
        w.answers = [true, true, true, true, true];
        io.refetch = async () => { w.here = `moved ${n}`; w.server = `moved ${++n}`; };
        w.server = 'moved 0';
        expect(await note.save('mine', io)).toBe(false);
        expect([w.asked, w.writes.length, w.kept]).toEqual([3, 4, 1]);
    });

    // Not saved: the widget is told why, and goes on holding the edits as unsaved.
    it('is not saved when the write fails, passes the reason on and keeps its base', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        w.offline = true;
        await expect(note.save('mine', io)).rejects.toThrow('Failed to fetch');
        expect(w.kept).toBe(0);
        w.offline = false;
        expect(await note.save('mine', io)).toBe(true);
        expect(w.writes[1]!.base).toBe('a');
        expect(w.asked).toBe(0);
    });

    // The item is gone from the board in front: there is nothing to replace.
    it('gives up without asking again when the item is no longer there', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        w.server = 'other device';
        w.answers = [true];
        io.refetch = async () => { w.missing = true; };
        expect(await note.save('mine', io)).toBe(false);
        expect([w.asked, w.writes.length, w.kept]).toEqual([0, 1, 1]);
    });

    // Ctrl+S and then the lock: the second must not collide with the first.
    it('runs one save at a time, so a second one is not refused by the first', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        let open!: () => void;
        w.gate = new Promise<void>(r => { open = r; });
        const first = note.save('b', io);
        const second = note.save('c', io);
        await Promise.resolve();
        await Promise.resolve();
        expect(w.writes.length).toBe(1);
        open();
        expect(await Promise.all([first, second])).toEqual([true, true]);
        expect(w.writes).toEqual([{ text: 'b', base: 'a' }, { text: 'c', base: 'b' }]);
        expect(w.asked).toBe(0);
    });

    it('goes on working after a save that threw', async () => {
        const { w, io } = world('a');
        const note = new GuardedNote();
        note.load('a');
        const write = io.write;
        io.write = async () => { throw new Error('boom'); };
        await expect(note.save('b', io)).rejects.toThrow('boom');
        io.write = write;
        expect(await note.save('b', io)).toBe(true);
        expect(w.server).toBe('b');
    });
});

describe('decideNoteSync', () => {
    it('does nothing when the store holds what is already here', () => {
        expect(decideNoteSync('a', 'a', false)).toBe('same');
        expect(decideNoteSync('a', 'a', true)).toBe('same');
        expect(decideNoteSync(null, null, false)).toBe('same');
    });

    // The reported bug: the note changed elsewhere and this widget kept showing its old copy.
    it('shows a newer note when nothing is being edited', () => {
        expect(decideNoteSync('old', 'saved on the other device', false)).toBe('show');
        expect(decideNoteSync(null, 'first text ever', false)).toBe('show');
    });

    // The data-loss half: unsaved edits are not thrown away to show something newer.
    it('leaves unsaved edits alone when a newer note exists', () => {
        expect(decideNoteSync('old', 'newer elsewhere', true)).toBe('hold');
    });

    it('treats an empty note and a missing one as different', () => {
        expect(decideNoteSync('', null, false)).toBe('show');
        expect(decideNoteSync(null, '', false)).toBe('show');
    });
});

describe('storedNoteText', () => {
    it('reads the text of a note, raw', () => {
        expect(storedNoteText('{"widgetId":"notepad","text":"<div>x</div>"}')).toBe('<div>x</div>');
        expect(storedNoteText({ widgetId: 'notepad', text: 'obj' })).toBe('obj');
    });
    it('is null when there is none, or the content is not JSON', () => {
        expect(storedNoteText('{"widgetId":"notepad"}')).toBeNull();
        expect(storedNoteText('not json')).toBeNull();
        expect(storedNoteText(null)).toBeNull();
        expect(storedNoteText('{"text":5}')).toBeNull();
    });
});
