import { afterEach, describe, expect, test } from 'bun:test';
import { sideShift } from './controls';
import {
    drawNoteFoot, FOOT_LEVELS, noteFontSize, noteFootHtml, noteRows, noteShows, noteSplits, noteState, noteTier, noteToolbar, noteToolbarTier,
    NOTE_ESSENTIAL_MIN_WIDTH, NOTE_FOOT_LOWEST, NOTE_FOOT_MIN_HEIGHT, NOTE_FULL_MIN_WIDTH, NOTE_SPLIT_COLS, NOTE_SPLIT_MIN_WIDTH,
    saveKeys, tightBlocks, toolbarFolded, toolShown, type FootLevel, type NoteFoot,
} from './noteFrame';

const words = {
    t: (key: string, p?: Record<string, string>) => key.replace(/^.*\./, '') + (p ? `(${Object.values(p).join(',')})` : ''),
    span: (s: number) => `${Math.floor(s / 60)}m`,
};
const NOW = 1_000_000_000;
const foot = (more: Partial<NoteFoot> = {}): NoteFoot =>
    ({ locked: true, dirty: false, failed: false, savedAt: 0, now: NOW, mayWrite: true, keys: 'Ctrl+S', ...more });
const say = (more: Partial<NoteFoot>, level: FootLevel = 'full') => noteState(foot(more), level, words);
const html = (more: Partial<NoteFoot>, level: FootLevel = 'full') => noteFootHtml(foot(more), level, words);

describe('the tile\'s size', () => {
    const size = (width: number, height: number, cols = 0, rows = 0) => ({ width, height, cols, rows });

    test('on a board its rows decide, whatever a row measures there', () => {
        expect(noteRows(size(400, 197, 2, 1))).toBe(1);
        expect(noteRows(size(145, 128, 2, 2))).toBe(2);
        expect(noteRows(size(145, NOTE_FOOT_LOWEST - 1, 2, 2))).toBe(1);
    });

    test('away from a board its height does', () => {
        expect(noteRows(size(228, NOTE_FOOT_MIN_HEIGHT - 1))).toBe(1);
        expect(noteRows(size(228, NOTE_FOOT_MIN_HEIGHT))).toBe(2);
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

    test('the two panes of Markdown need five columns, a readable width and the foot', () => {
        expect(noteSplits(size(720, 339, NOTE_SPLIT_COLS, 3))).toBe(true);
        expect(noteSplits(size(720, 339, NOTE_SPLIT_COLS - 1, 3))).toBe(false);
        expect(noteSplits(size(NOTE_SPLIT_MIN_WIDTH - 1, 339, 6, 3))).toBe(false);
        expect(noteSplits(size(720, 93, 6, 1))).toBe(false);
        expect(noteSplits(size(720, 339))).toBe(true);
    });
});

describe('what the foot says', () => {
    test('locked: when it was saved if that is known, and quiet if it is not', () => {
        expect(say({})).toEqual({ text: 'state_locked', tone: '', bad: false });
        expect(say({ savedAt: NOW - 120_000 })).toEqual({ text: 'state_locked · saved_when(ago(2m))', tone: 'ok', bad: false });
        expect(say({ savedAt: NOW - 1000 }).text).toBe('state_locked · saved_when(just_now)');
    });

    test('with no room for when, a save just made says Saved and an older one the state', () => {
        expect(say({ savedAt: NOW - 59_000 }, 'words').text).toBe('state_saved');
        expect(say({ savedAt: NOW - 61_000 }, 'words').text).toBe('state_locked');
    });

    test('a save from a device whose clock runs ahead was made just now', () => {
        expect(say({ savedAt: NOW + 500_000 }).text).toBe('state_locked · saved_when(just_now)');
    });

    test('open: editing, then unsaved with the keys that save it', () => {
        expect(say({ locked: false })).toEqual({ text: 'state_editing', tone: 'ok', bad: false });
        expect(say({ locked: false, dirty: true })).toEqual({ text: 'state_unsaved · save_hint(Ctrl+S)', tone: 'un', bad: false });
        expect(say({ locked: false, dirty: true }, 'keys').text).toBe('state_unsaved');
    });

    test('a save that failed is said before anything else, and only while the note is open', () => {
        expect(say({ locked: false, dirty: true, failed: true, savedAt: NOW })).toEqual({ text: 'state_failed', tone: 'un', bad: true });
        expect(say({ failed: true }).text).toBe('state_locked');
    });
});

describe('what the foot offers', () => {
    const acts = (h: string) => [...h.matchAll(/data-act="(\w+)"/g)].map(m => m[1]);

    test('locked: the way in. Open: the way out, and Save once there is something to save', () => {
        expect(acts(html({}))).toEqual(['lock']);
        expect(html({})).toContain('unlock</button>');
        expect(acts(html({ locked: false }))).toEqual(['lock']);
        expect(html({ locked: false })).toContain('</svg>lock</button>');
        expect(acts(html({ locked: false, dirty: true }))).toEqual(['save', 'lock']);
        expect(html({ locked: false, dirty: true })).toContain('<span dir="ltr">Ctrl+S</span>');
    });

    test('after a save that failed the same button tries again', () => {
        const h = html({ locked: false, dirty: true, failed: true });
        expect(acts(h)).toEqual(['save', 'lock']);
        expect(h).toContain('>retry</button>');
    });

    test('an account that may not write has neither', () => {
        expect(acts(html({ mayWrite: false }))).toEqual([]);
        expect(acts(html({ mayWrite: false, locked: false, dirty: true }))).toEqual([]);
    });

    test('the count of tasks shows when the note has boxes and is locked', () => {
        expect(html({ tasks: { done: 1, total: 4 } })).toContain('>tasks(1,4)<');
        expect(html({ tasks: { done: 1, total: 4 } }, 'least')).toContain('>1/4<');
        expect(html({ tasks: { done: 0, total: 0 } })).not.toContain('class="nt"');
        expect(html({ locked: false, tasks: { done: 1, total: 4 } })).not.toContain('class="nt"');
    });

    test('the switch of Markdown names where it leads, and is gone when there is nothing to switch', () => {
        expect(html({ locked: false, view: 'preview' })).toContain('>show_preview</button>');
        expect(html({ locked: false, view: 'source' })).toContain('>show_source</button>');
        expect(acts(html({ locked: false }))).not.toContain('view');
        expect(acts(html({ view: 'preview' }))).not.toContain('view');
    });

    test('a button with no word keeps its name for who cannot see the icon', () => {
        for (const m of html({ locked: false, dirty: true, view: 'preview' }, 'least').matchAll(/<button[^>]*>/g)) {
            expect(m[0]).toMatch(/aria-label="[^"]+"/);
        }
    });
});

describe('how much of it fits', () => {
    /** A foot whose words take `per` pixels a letter, in a tile with `room`. */
    function fake(room: number) {
        const el = {
            dataset: {} as Record<string, string>, html: '', writes: 0, getRootNode: () => undefined,
            get innerHTML() { return el.html; }, set innerHTML(v: string) { el.html = v; el.writes++; },
            get wants() { return el.html.replace(/<[^>]*>/g, '').length; },
            clientWidth: room, get scrollWidth() { return Math.max(room, el.wants); },
            querySelector: (s: string) => (s === '.st' ? { scrollWidth: 0, clientWidth: 0 } : null),
        };
        return el;
    }
    const s = foot({ locked: false, dirty: true });

    test('the first level whose words are not cut', () => {
        const wide = fake(1000);
        drawNoteFoot(wide as unknown as HTMLElement, s, words);
        expect(wide.html).toBe(noteFootHtml(s, 'full', words));
        const small = fake(noteFootHtml(s, 'words', words).replace(/<[^>]*>/g, '').length);
        drawNoteFoot(small as unknown as HTMLElement, s, words);
        expect(small.html).toBe(noteFootHtml(s, 'words', words));
        const none = fake(0);
        drawNoteFoot(none as unknown as HTMLElement, s, words);
        expect(none.html).toBe(noteFootHtml(s, FOOT_LEVELS.at(-1)!, words));
    });

    test('is not written again when it says the same', () => {
        const el = fake(1000);
        drawNoteFoot(el as unknown as HTMLElement, s, words);
        drawNoteFoot(el as unknown as HTMLElement, s, words);
        expect(el.writes).toBe(1);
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
        for (const content of [null, {}, { show: null }, { show: { tasks: false } }]) expect(noteShows(content, 'foot')).toBe(true);
        expect(noteShows({ show: { foot: false } }, 'foot')).toBe(false);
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
