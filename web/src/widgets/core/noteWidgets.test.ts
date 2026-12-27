import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../testing/standIns';

// The board takes a widget off the page for a search, in touch mode, when another board is opened or its tile is
// moved. An editor can be holding text that is only in it: the next one for the same item has to get it back.

/** As much of an element as the two editors touch. */
function fakeElement() {
    const classes = new Set<string>();
    return {
        value: '', innerHTML: '', innerText: '', textContent: '', title: '', contentEditable: 'inherit', disabled: false,
        focused: 0,
        style: {} as Record<string, string>,
        dataset: {} as Record<string, string>,
        classList: {
            add: (...c: string[]) => c.forEach(x => classes.add(x)),
            remove: (...c: string[]) => c.forEach(x => classes.delete(x)),
            toggle: (c: string, on?: boolean) => { if (on ?? !classes.has(c)) classes.add(c); else classes.delete(c); },
            contains: (c: string) => classes.has(c),
        },
        addEventListener() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [], childNodes: [],
        focus() { this.focused++; },
        remove() {}, contains: () => false,
    };
}

class FakeHost {
    getRootNode() { return this; }
    shadowRoot: any = null;
    flags = new Set<string>();
    attachShadow() {
        let html = '';
        const parts = new Map<string, ReturnType<typeof fakeElement>>();
        this.shadowRoot = {
            adoptedStyleSheets: [],
            get innerHTML() { return html; },
            // New markup, new elements: what was typed in the old ones is gone.
            set innerHTML(v: string) { html = v; parts.clear(); },
            querySelector(sel: string) {
                if (!html) return null;
                if (!parts.has(sel)) parts.set(sel, fakeElement());
                return parts.get(sel);
            },
            querySelectorAll: () => [],
            // The tools menu lives in the markup; it is not drawn here.
            getElementById: () => null,
            getSelection: () => null,
            appendChild() {}, addEventListener() {},
        };
        return this.shadowRoot;
    }
    toggleAttribute(name: string, on: boolean) { if (on) this.flags.add(name); else this.flags.delete(name); }
    addEventListener() {}
    // The size the frame follows: a tile with none yet.
    setAttribute() {}
    removeAttribute() {}
    getAttribute() { return null; }
    hasAttribute() { return false; }
    getBoundingClientRect() { return { width: 0, height: 0 }; }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
const tags = new Map<string, new () => any>();
const sanitizers: Array<() => void> = [];

let browser: StandIns;
beforeAll(async () => {
    browser = install();
    (document as any).createElement = fakeElement;
    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHost, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'customElements', {
        value: { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) },
        configurable: true, writable: true,
    });
    // The sanitizers need a DOM to parse with; what they let through is tested elsewhere.
    const { htmlSanitizer, notepadSanitizer } = await import('../../services/htmlSanitizer');
    for (const s of [htmlSanitizer, notepadSanitizer]) {
        const real = s.sanitize;
        s.sanitize = (html: string) => html;
        sanitizers.push(() => { s.sanitize = real; });
    }
    // Copies of their own: the grid imports the editors too, and a module is evaluated once in a run, so another
    // file importing them first would have defined them where this one cannot see them.
    // The name is new each time, for a run that repeats the file.
    for (const file of ['./NotepadWidget.ts', './MarkdownWidget.ts']) await import(`${file}?notes-${Math.random()}`);
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterAll(() => {
    sanitizers.forEach(put => put());
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const settle = () => new Promise(r => setTimeout(r, 30));

const KINDS = [
    { name: 'notepad', tag: 'widget-notepad', field: 'innerHTML' as const },
    { name: 'markdown', tag: 'widget-markdown', field: 'value' as const },
];

// An id for each note, not to be used again even by a repeat of this file: drafts outlive a test.
const ids = globalThis as { noteTestId?: number };

for (const kind of KINDS) {
    /** One note on the board, a server that stores it, and the editors drawn for it. */
    async function world(stored = 'before') {
        const { dashboardStore } = await import('../../store/dashboardStore');
        const { dashboardService } = await import('../../services/dashboardService');
        const id = ids.noteTestId = (ids.noteTestId ?? 100) + 1;
        const content = (text: string) => JSON.stringify({ widgetId: kind.name, text });
        const state = (dashboardStore as any).state;
        const tile = (itemId: number, text: string, more: object = {}) =>
            ({ id: itemId, type: 'widget', x: 1, y: 1, w: 2, h: 2, content: content(text), ...more });
        state.currentDashboardId = 1;
        state.items = [tile(id, stored)];

        const w = {
            id, state, dashboardStore, dashboardService, tile,
            server: stored,
            sent: [] as string[],
            answer: null as null | Promise<void>,
            /** The note as saved from somewhere else, then read by this board. */
            savedElsewhere(text: string) {
                w.server = text;
                state.items = [tile(id, text)];
                (dashboardStore as any).notify();
            },
            /** The editor the grid draws: the attribute first, then onto the page. */
            draw() {
                const el = new (tags.get(kind.tag)!)();
                el.attributeChangedCallback('item-id', null, String(id));
                el.connectedCallback();
                return el;
            },
        };
        (dashboardService as any).updateItemGuarded = async (update: { content: string }, expected: { text: string | null }) => {
            const text = JSON.parse(update.content).text as string;
            w.sent.push(text);
            if (w.answer) await w.answer;
            if (expected.text !== w.server) throw new Error('error.conflict');
            w.server = text;
        };
        (dashboardService as any).getItems = async () => [tile(id, w.server)];
        return w;
    }

    // The real service methods go back after each describe's tests have replaced them.
    const originals: Record<string, unknown> = {};
    const keepService = () => {
        beforeAll(async () => {
            const { dashboardService } = await import('../../services/dashboardService');
            for (const n of ['updateItemGuarded', 'getItems', 'deleteItem']) originals[n] = (dashboardService as any)[n];
        });
        afterAll(async () => {
            const { dashboardService } = await import('../../services/dashboardService');
            const { dashboardStore } = await import('../../store/dashboardStore');
            Object.assign(dashboardService, originals);
            Object.assign((dashboardStore as any).state, { items: [], currentDashboardId: null, isOffline: false });
        });
    };

    const shown = (el: any): string => el._editor[kind.field];
    const isOpen = (el: any): boolean => el.flags.has('writing');
    const pressLock = (el: any) => el.toggleLock();
    const type = (el: any, text: string) => { el._editor[kind.field] = text; el.handleInput(); };

    describe(`${kind.name}: text not saved when the editor is taken off the page`, () => {
        keepService();

        test('comes back with the next one, open for writing, unsaved and unsent', async () => {
            const w = await world();
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            first.disconnectedCallback();

            const next = w.draw();
            await settle();
            expect(shown(next)).toBe('typed');
            expect(isOpen(next)).toBe(true);
            expect(next._isDirty).toBe(true);
            expect(w.sent).toEqual([]);
            // It comes back while the person is typing somewhere else, in the search box.
            expect(next._editor.focused).toBe(0);
            next.disconnectedCallback();
        });

        test('a save that fails on locking opens the note again and says it failed, until something else is typed', async () => {
            const w = await world();
            const el = w.draw();
            pressLock(el);
            type(el, 'typed');
            w.answer = Promise.reject(new TypeError('Failed to fetch'));
            w.answer.catch(() => {});
            pressLock(el);
            await settle();
            expect(isOpen(el)).toBe(true);
            expect(el._failed).toBe(true);
            expect(el._isDirty).toBe(true);
            type(el, 'typed more');
            expect(el._failed).toBe(false);
            w.answer = null;
            pressLock(el);
            await settle();
            expect(w.server).toBe('typed more');
            expect(isOpen(el)).toBe(false);
            el.disconnectedCallback();
        });

        test('comes back to the same element put back, which draws itself again', async () => {
            const w = await world();
            const el = w.draw();
            pressLock(el);
            type(el, 'typed');
            el.disconnectedCallback();
            el.connectedCallback();
            expect(shown(el)).toBe('typed');
            el.disconnectedCallback();
        });

        test('survives being taken off twice', async () => {
            const w = await world();
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            first.disconnectedCallback();
            w.draw().disconnectedCallback();
            const last = w.draw();
            expect(shown(last)).toBe('typed');
            last.disconnectedCallback();
        });

        test('is not taken by a copy that is made and never drawn', async () => {
            const w = await world();
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            first.disconnectedCallback();

            new (tags.get(kind.tag)!)().attributeChangedCallback('item-id', null, String(w.id));

            const next = w.draw();
            expect(shown(next)).toBe('typed');
            next.disconnectedCallback();
        });

        test('is saved over the text it was written on', async () => {
            const w = await world();
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            first.disconnectedCallback();

            const next = w.draw();
            pressLock(next);
            await settle();
            expect(w.server).toBe('typed');
            expect(next._isDirty).toBe(false);
            next.disconnectedCallback();
        });

        test('moved while it is being saved, comes back saved once the save is done', async () => {
            const w = await world();
            let finish!: () => void;
            w.answer = new Promise<void>(r => { finish = r; });
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            pressLock(first); // locking saves it
            await settle();
            first.disconnectedCallback(); // the tile is moved while the save is on its way

            const next = w.draw();
            await settle();
            expect(next._isDirty).toBe(true); // not known to be saved yet
            finish();
            await settle();
            expect(w.server).toBe('typed');
            expect(next._isDirty).toBe(false);
            next.disconnectedCallback();
        });

        test('moved while it is being saved, and typed in since, is still unsaved after the save', async () => {
            const w = await world();
            let finish!: () => void;
            w.answer = new Promise<void>(r => { finish = r; });
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            pressLock(first);
            await settle();
            first.disconnectedCallback();

            const next = w.draw();
            await settle();
            type(next, 'typed more');
            finish();
            await settle();
            expect(next._isDirty).toBe(true);
            next.disconnectedCallback();
        });

        test('does not replace a note saved elsewhere while it was away', async () => {
            const w = await world();
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            first.disconnectedCallback();
            w.savedElsewhere('theirs');

            const next = w.draw();
            expect(shown(next)).toBe('typed');
            pressLock(next);
            await settle();
            expect(w.server).toBe('theirs');
            expect(next._isDirty).toBe(true);
            next.disconnectedCallback();
        });

        test('leaves nothing behind when there was none', async () => {
            const w = await world();
            const first = w.draw();
            pressLock(first);
            first.disconnectedCallback();
            w.savedElsewhere('theirs');

            const next = w.draw();
            expect(shown(next)).toBe('theirs');
            expect(isOpen(next)).toBe(false);
            next.disconnectedCallback();
        });
    });

    describe(`${kind.name}: a save on its way when the editor is taken off`, () => {
        keepService();

        /** Typed, locked, and not yet answered by the server. */
        async function leftSaving() {
            const w = await world();
            let accept!: () => void;
            let fail!: (e: Error) => void;
            w.answer = new Promise<void>((res, rej) => { accept = res; fail = rej; });
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            pressLock(first);
            await settle();
            return { w, first, accept, fail };
        }

        test('that is accepted leaves nothing to bring back', async () => {
            const { w, first, accept } = await leftSaving();
            first.disconnectedCallback();
            accept();
            await settle();

            const next = w.draw();
            expect(isOpen(next)).toBe(false);
            expect(next._isDirty).toBe(false);
            next.disconnectedCallback();
        });

        test('keeps what was typed after it was sent', async () => {
            const { w, first, accept } = await leftSaving();
            pressLock(first);
            type(first, 'typed and more');
            first.disconnectedCallback();
            accept();
            await settle();

            const next = w.draw();
            expect(shown(next)).toBe('typed and more');
            // The earlier text is on the server now, and the later one is written over it.
            w.answer = null;
            pressLock(next);
            await settle();
            expect(w.server).toBe('typed and more');
            next.disconnectedCallback();
        });

        test('that fails keeps the text', async () => {
            const { w, first, fail } = await leftSaving();
            first.disconnectedCallback();
            fail(new TypeError('Failed to fetch'));
            await settle();

            const next = w.draw();
            expect(shown(next)).toBe('typed');
            expect(isOpen(next)).toBe(true);
            next.disconnectedCallback();
        });
    });

    describe(`${kind.name}: deleting the note`, () => {
        keepService();

        async function leftOnBoard() {
            const w = await world();
            const section = 1_000_000 + w.id;
            w.state.items = [{ id: section, type: 'section', x: 1, y: 1, w: 4, h: 4, content: '{}' },
                w.tile(w.id, 'before', { parent_id: section })];
            const items = [...w.state.items];
            const first = w.draw();
            pressLock(first);
            type(first, 'typed');
            first.disconnectedCallback();
            /** What a new editor shows once the item is on the board again. */
            const cameBack = () => {
                w.state.items = items;
                const next = w.draw();
                const text = shown(next);
                next.disconnectedCallback();
                return text;
            };
            return { w, section, cameBack };
        }

        test('forgets its text', async () => {
            const { w, cameBack } = await leftOnBoard();
            (w.dashboardService as any).deleteItem = async () => {};
            await w.dashboardStore.deleteItem(w.id);
            expect(cameBack()).toBe('before');
        });

        test('forgets the text of what goes with its section', async () => {
            const { w, section, cameBack } = await leftOnBoard();
            (w.dashboardService as any).deleteItem = async () => {};
            await w.dashboardStore.deleteItem(section);
            expect(cameBack()).toBe('before');
        });

        test('of its section alone keeps it', async () => {
            const { w, section, cameBack } = await leftOnBoard();
            (w.dashboardService as any).deleteItem = async () => {};
            await w.dashboardStore.deleteItem(section, { keepChildren: true });
            expect(cameBack()).toBe('typed');
        });

        test('in the demo forgets its text too', async () => {
            const { w, cameBack } = await leftOnBoard();
            const { demoService } = await import('../../services/demoService');
            const config = (globalThis as any).LASTBOARD_CONFIG;
            const real = demoService.deleteItem;
            demoService.deleteItem = async () => {};
            config.demo_mode = true;
            try {
                await w.dashboardStore.deleteItem(w.id);
            } finally {
                config.demo_mode = false;
                demoService.deleteItem = real;
            }
            expect(cameBack()).toBe('before');
        });

        test('that fails keeps it', async () => {
            const { w, cameBack } = await leftOnBoard();
            (w.dashboardService as any).deleteItem = async () => { throw new TypeError('Failed to fetch'); };
            await expect(w.dashboardStore.deleteItem(w.id)).rejects.toThrow();
            expect(cameBack()).toBe('typed');
        });
    });
}
