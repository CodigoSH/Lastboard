import { describe, expect, it } from 'bun:test';
import { NoteDrafts } from './noteDrafts';
import { GuardedNote } from './notepadSync';

const draft = (text: string) => ({ text, note: new GuardedNote() });

/** A page that can be asked to leave: true when it would warn first. */
function page() {
    const listeners: Array<(e: BeforeUnloadEvent) => void> = [];
    return {
        addEventListener: (_type: 'beforeunload', listener: (e: BeforeUnloadEvent) => void) => { listeners.push(listener); },
        leaving() {
            let warned = false;
            const event = { preventDefault: () => { warned = true; }, returnValue: undefined as unknown };
            listeners.forEach(listener => listener(event as BeforeUnloadEvent));
            return warned && event.returnValue === '';
        },
    };
}

describe('leaving the page', () => {
    it('warns while a text waits for its editor, and not before or after', () => {
        const p = page();
        const drafts = new NoteDrafts(p);
        expect(p.leaving()).toBe(false);
        drafts.hold(1, draft('typed'));
        expect(p.leaving()).toBe(true);
        drafts.take(1);
        expect(p.leaving()).toBe(false);
    });
});

describe('NoteDrafts', () => {
    it('hands a draft over once, and only to its item', () => {
        const drafts = new NoteDrafts();
        const kept = draft('typed');
        drafts.hold(1, kept);
        expect(drafts.take(2)).toBeUndefined();
        expect(drafts.take(1)).toBe(kept);
        expect(drafts.take(1)).toBeUndefined();
    });

    it('lets go of a draft once that same text is saved', () => {
        const drafts = new NoteDrafts();
        drafts.hold(1, draft('typed and more'));
        drafts.saved(1, 'typed');
        drafts.saved(2, 'typed and more');
        expect(drafts.take(1)?.text).toBe('typed and more');

        drafts.hold(1, draft('typed'));
        drafts.saved(1, 'typed');
        expect(drafts.take(1)).toBeUndefined();
    });
});
