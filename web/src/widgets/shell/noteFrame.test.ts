import { afterEach, describe, expect, test } from 'bun:test';
import { sideShift } from './controls';
import {
    markLock, noteFontSize, noteRows, noteShows, noteSplits, noteTier, noteToolbar, noteToolbarTier,
    NOTE_ESSENTIAL_MIN_WIDTH, NOTE_FULL_MIN_WIDTH, NOTE_SPLIT_COLS, NOTE_SPLIT_MIN_WIDTH, NOTE_TWO_ROWS_HEIGHT,
    saveKeys, tightBlocks, toolbarFolded, toolShown, type NoteState,
} from './noteFrame';

describe('the tile\'s size', () => {
    const size = (width: number, height: number, cols = 0, rows = 0) => ({ width, height, cols, rows });

    test('on a board its rows decide, whatever a row measures there', () => {
        expect(noteRows(size(400, 197, 2, 1))).toBe(1);
        expect(noteRows(size(145, 128, 2, 2))).toBe(2);
    });

    test('away from a board its height does', () => {
        expect(noteRows(size(228, NOTE_TWO_ROWS_HEIGHT - 1))).toBe(1);
        expect(noteRows(size(228, NOTE_TWO_ROWS_HEIGHT))).toBe(2);
    });

    test('the toolbar is compact, essential or full by width', () => {
        expect(noteTier(NOTE_ESSENTIAL_MIN_WIDTH - 1)).toBe('compact');
        expect(noteTier(NOTE_ESSENTIAL_MIN_WIDTH)).toBe('essential');
        expect(noteTier(NOTE_FULL_MIN_WIDTH - 1)).toBe('essential');
        expect(noteTier(NOTE_FULL_MIN_WIDTH)).toBe('full');
    });

    test('an everyday tool is always shown, a usual one from essential, the rest only in full', () => {
        expect(['compact', 'essential', 'full'].map(t => toolShown('c', t as 'full'))).toEqual([true, true, true]);
        expect(['compact', 'essential', 'full'].map(t => toolShown('e', t as 'full'))).toEqual([false, true, true]);
        expect(['compact', 'essential', 'full'].map(t => toolShown('f', t as 'full'))).toEqual([false, false, true]);
    });

    test('the two panes of Markdown need five columns, a readable width and two rows', () => {
        expect(noteSplits(size(720, 339, NOTE_SPLIT_COLS, 3))).toBe(true);
        expect(noteSplits(size(720, 339, NOTE_SPLIT_COLS - 1, 3))).toBe(false);
        expect(noteSplits(size(NOTE_SPLIT_MIN_WIDTH - 1, 339, 6, 3))).toBe(false);
        expect(noteSplits(size(720, 93, 6, 1))).toBe(false);
        expect(noteSplits(size(720, 339))).toBe(true);
    });
});

describe('what the lock says', () => {
    const words = (key: string, p?: Record<string, string>) => key.replace(/^.*\./, '') + (p ? `(${Object.values(p).join(',')})` : '');
    const marked = (s: Partial<NoteState>) => {
        const on = new Set<string>(['unsaved', 'failed']);
        const b = { title: '', label: '', setAttribute(_: string, v: string) { b.label = v; }, classList: { toggle: (c: string, v: boolean) => { if (v) on.add(c); else on.delete(c); } } };
        markLock(b as unknown as HTMLElement, { locked: true, dirty: false, failed: false, ...s }, words);
        return { title: b.title, label: b.label, on: [...on].sort() };
    };
    const hint = `save_hint(${saveKeys()})`;

    test('what a press does, with no mark, while there is nothing to save', () => {
        expect(marked({})).toEqual({ title: 'unlock', label: 'unlock', on: ['locked'] });
        expect(marked({ locked: false })).toEqual({ title: 'lock', label: 'lock', on: [] });
    });

    test('unsaved changes are marked, with the keys that save them', () => {
        expect(marked({ locked: false, dirty: true })).toEqual({ title: `state_unsaved · ${hint}`, label: `lock. state_unsaved · ${hint}`, on: ['unsaved'] });
    });

    test('a save that failed is marked as that and not as unsaved, and only while it is open', () => {
        expect(marked({ locked: false, dirty: true, failed: true })).toEqual({ title: `state_failed · ${hint}`, label: `lock. state_failed · ${hint}`, on: ['failed'] });
        expect(marked({ dirty: true, failed: true }).on).toEqual(['locked']);
    });
});

describe('what the settings choose', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    afterEach(() => { if (real) Object.defineProperty(globalThis, 'localStorage', real); else delete (globalThis as any).localStorage; });

    test('an unknown or missing letter size or toolbar means the usual one', () => {
        for (const v of [undefined, null, '', 'huge', 3]) {
            expect(noteFontSize(v)).toBe('medium');
            expect(noteToolbar(v)).toBe('auto');
        }
        expect(noteFontSize('large')).toBe('large');
        expect(noteToolbar('hidden')).toBe('hidden');
    });

    test('a toolbar this browser had folded stays hidden until one is chosen', () => {
        expect(noteToolbar(undefined, true)).toBe('hidden');
        expect(noteToolbar('auto', true)).toBe('auto');
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => (k === 'lb-notepad-dock-7' ? 'minimized' : null) } });
        expect(toolbarFolded(7)).toBe(true);
        expect(toolbarFolded(8)).toBe(false);
    });

    test('a browser that refuses its storage has folded nothing', () => {
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
        expect(toolbarFolded(7)).toBe(false);
    });

    test('a toolbar that is not automatic ignores the width', () => {
        expect(noteToolbarTier('auto', 'essential')).toBe('essential');
        expect(noteToolbarTier('compact', 'full')).toBe('compact');
        expect(noteToolbarTier('full', 'compact')).toBe('full');
    });

    test('every part is shown until it is turned off', () => {
        for (const content of [null, {}, { show: null }, { show: { mono: false } }]) expect(noteShows(content, 'split')).toBe(true);
        expect(noteShows({ show: { split: false } }, 'split')).toBe(false);
    });

    test('the keys that save are written as the device has them', () => {
        expect(saveKeys('MacIntel')).toBe('⌘S');
        expect(saveKeys('Linux x86_64')).toBe('Ctrl+S');
        expect(saveKeys('Win32')).toBe('Ctrl+S');
    });
});

describe('the space around a block of Markdown', () => {
    test('the breaks next to a block go, the ones inside a paragraph stay', () => {
        expect(tightBlocks('<h1>A</h1><br><br>one<br>two<br><br><h2>B</h2><br><div class="checklist-item">x</div>'))
            .toBe('<h1>A</h1>one<br>two<h2>B</h2><div class="checklist-item">x</div>');
        expect(tightBlocks('one<br><br>two')).toBe('one<br><br>two');
        expect(tightBlocks('a<br><hr /><br>b')).toBe('a<hr />b');
    });
});

test('a menu keeps clear of both sides of the board', () => {
    const clip = { left: 0, right: 100 };
    expect(sideShift({ left: -20, right: 50 }, clip)).toBe(26);
    expect(sideShift({ left: 60, right: 120 }, clip)).toBe(-26);
    expect(sideShift({ left: 20, right: 80 }, clip)).toBe(0);
});
