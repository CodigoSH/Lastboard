import { describe, expect, test } from 'bun:test';
import {
    applyNoteFooter, noteFooterHTML, NOTE_ESSENTIAL_MIN_WIDTH, NOTE_FOOT_MIN_HEIGHT, NOTE_FULL_MIN_WIDTH,
    noteFontSize, noteRows, noteSplits, noteStateLabel, noteTier, noteToolbar, noteToolbarTier, NOTE_SPLIT_MIN_WIDTH, toolShown,
} from './noteFrame';

const t = (key: string, p?: Record<string, string>) => (p ? `${key}:${Object.values(p).join('/')}` : key);

/** The few things the foot writes into an element. */
class El { hidden = false; textContent = ''; className = ''; }
function footer() {
    const els: Record<string, El> = {};
    for (const id of ['nf-dot', 'nf-state', 'nf-tasks', 'nf-save', 'nf-lock']) els[id] = new El();
    return { els, root: { getElementById: (id: string) => (els[id] ?? null) as unknown as HTMLElement | null } };
}

describe('the tile\'s size', () => {
    test('a tile under the foot\'s height has one row, from it two', () => {
        expect(noteRows(NOTE_FOOT_MIN_HEIGHT - 1)).toBe(1);
        expect(noteRows(NOTE_FOOT_MIN_HEIGHT)).toBe(2);
        expect(noteRows(100)).toBe(1);
        expect(noteRows(216)).toBe(2);
    });

    test('the toolbar is compact, essential or full by width', () => {
        expect(noteTier(216)).toBe('compact');
        expect(noteTier(NOTE_ESSENTIAL_MIN_WIDTH - 1)).toBe('compact');
        expect(noteTier(NOTE_ESSENTIAL_MIN_WIDTH)).toBe('essential');
        expect(noteTier(NOTE_FULL_MIN_WIDTH - 1)).toBe('essential');
        expect(noteTier(NOTE_FULL_MIN_WIDTH)).toBe('full');
    });

    test('an everyday tool is always shown, a usual one from essential, the rest only in full', () => {
        expect(toolShown('c', 'compact')).toBe(true);
        expect(toolShown('e', 'compact')).toBe(false);
        expect(toolShown('e', 'essential')).toBe(true);
        expect(toolShown('f', 'essential')).toBe(false);
        expect(toolShown('f', 'full')).toBe(true);
    });
});

describe('what the foot says', () => {
    test('locked is quiet, open and saved is green, open with edits is amber', () => {
        expect(noteStateLabel({ locked: true, dirty: false })).toEqual({ key: 'widget.note.state_locked', tone: '' });
        expect(noteStateLabel({ locked: false, dirty: false })).toEqual({ key: 'widget.note.state_editing', tone: 'ok' });
        expect(noteStateLabel({ locked: false, dirty: true })).toEqual({ key: 'widget.note.state_unsaved', tone: 'un' });
    });

    test('locked never says unsaved: a note that is open is the only one that can have edits', () => {
        expect(noteStateLabel({ locked: true, dirty: true }).key).toBe('widget.note.state_locked');
    });

    test('Save appears only for an open note with edits, and only for an account that may write', () => {
        const a = footer();
        applyNoteFooter(a.root, { locked: false, dirty: true, mayWrite: true }, t);
        expect(a.els['nf-save'].hidden).toBe(false);
        expect(a.els['nf-state'].textContent).toBe('widget.note.state_unsaved');
        expect(a.els['nf-dot'].className).toBe('nf-dot un');

        const clean = footer();
        applyNoteFooter(clean.root, { locked: false, dirty: false, mayWrite: true }, t);
        expect(clean.els['nf-save'].hidden).toBe(true);

        const locked = footer();
        applyNoteFooter(locked.root, { locked: true, dirty: false, mayWrite: true }, t);
        expect(locked.els['nf-save'].hidden).toBe(true);

        const reader = footer();
        applyNoteFooter(reader.root, { locked: false, dirty: true, mayWrite: false }, t);
        expect(reader.els['nf-save'].hidden).toBe(true);
        expect(reader.els['nf-lock'].hidden).toBe(true);
    });

    test('the lock is there for an account that may write', () => {
        const a = footer();
        applyNoteFooter(a.root, { locked: true, dirty: false, mayWrite: true }, t);
        expect(a.els['nf-lock'].hidden).toBe(false);
    });

    test('the count of tasks shows only when the note has boxes', () => {
        const none = footer();
        applyNoteFooter(none.root, { locked: true, dirty: false, mayWrite: true, tasks: { done: 0, total: 0 } }, t);
        expect(none.els['nf-tasks'].hidden).toBe(true);
        expect(none.els['nf-tasks'].textContent).toBe('');

        const some = footer();
        applyNoteFooter(some.root, { locked: true, dirty: false, mayWrite: true, tasks: { done: 1, total: 4 } }, t);
        expect(some.els['nf-tasks'].hidden).toBe(false);
        expect(some.els['nf-tasks'].textContent).toBe('widget.note.tasks:1/4');
    });

    test('the foot carries the ids it is written into, and a preview button only where asked', () => {
        const withPreview = noteFooterHTML(t, true);
        for (const id of ['nf-dot', 'nf-state', 'nf-tasks', 'nf-save', 'nf-lock', 'nf-preview']) expect(withPreview).toContain(`id="${id}"`);
        expect(noteFooterHTML(t, false)).not.toContain('nf-preview');
    });
});

describe('what the settings choose', () => {
    test('an unknown or missing letter size or toolbar means the usual one', () => {
        for (const v of [undefined, null, '', 'huge', 3]) {
            expect(noteFontSize(v)).toBe('medium');
            expect(noteToolbar(v)).toBe('auto');
        }
        expect(noteFontSize('small')).toBe('small');
        expect(noteFontSize('large')).toBe('large');
        expect(noteToolbar('compact')).toBe('compact');
        expect(noteToolbar('full')).toBe('full');
    });

    test('a toolbar that is not automatic ignores the width', () => {
        expect(noteToolbarTier('auto', 'essential')).toBe('essential');
        expect(noteToolbarTier('compact', 'full')).toBe('compact');
        expect(noteToolbarTier('full', 'compact')).toBe('full');
    });

    test('the two panes of Markdown need width and the foot', () => {
        expect(noteSplits(NOTE_SPLIT_MIN_WIDTH, 300)).toBe(true);
        expect(noteSplits(NOTE_SPLIT_MIN_WIDTH - 1, 300)).toBe(false);
        expect(noteSplits(900, NOTE_FOOT_MIN_HEIGHT - 1)).toBe(false);
    });
});
