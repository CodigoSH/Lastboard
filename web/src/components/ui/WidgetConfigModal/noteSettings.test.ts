import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// A note is written on the board, and its settings (title, border) in a window that holds the item as it was
// when it opened. Saving those must not send back the text it had then.

/** A dialog with no fields: every lookup comes back empty, so a save writes what the window holds. */
class FakeHost {
    shadowRoot: any = null;
    attachShadow() {
        this.shadowRoot = {
            adoptedStyleSheets: [], innerHTML: '',
            addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
const SERVICE = ['updateItem', 'updateItemGuarded', 'getItems'] as const;
const originals: Record<string, unknown> = {};
let browser: StandIns;
let Modal: new () => any;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHost, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'customElements', {
        value: { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) },
        configurable: true, writable: true,
    });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./WidgetConfigModal.ts?settings-${Math.random()}`);
    Modal = tags.get('widget-config-modal')!;
    const { dashboardService } = await import('../../../services/dashboardService');
    for (const n of SERVICE) originals[n] = (dashboardService as any)[n];
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterEach(async () => {
    const { dashboardService } = await import('../../../services/dashboardService');
    const { dashboardStore } = await import('../../../store/dashboardStore');
    Object.assign(dashboardService, originals);
    Object.assign((dashboardStore as any).state, { items: [], currentDashboardId: null, isOffline: false });
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

type Content = Record<string, unknown>;

/**
 * One note: the content the server has, the copy the board holds, and the window opened on that copy.
 * A save is refused, as the server refuses it, when it expects another text than the stored one.
 */
async function opened(kind: string, more: Content = {}) {
    const { dashboardStore } = await import('../../../store/dashboardStore');
    const { dashboardService } = await import('../../../services/dashboardService');
    const first: Content = { widgetId: kind, text: 'before', borderColor: '#111111', ...more };
    const tile = (content: Content) => ({ id: 7, type: 'widget', x: 1, y: 1, w: 2, h: 2, content: JSON.stringify(content) });
    const state = (dashboardStore as any).state;
    state.currentDashboardId = 1;
    state.items = [tile(first)];

    const w = {
        server: { ...first } as Content | null,
        sent: [] as Array<Record<string, unknown>>,
        offline: false,
        /** Runs before each save is judged, to move the note under it. */
        meanwhile: null as null | (() => void),
        modal: new Modal(),
        errors: [] as string[],
        closed: 0,
        /** What the board holds, not yet or already read from the server. */
        onBoard: () => JSON.parse(state.items[0].content) as Content,
        boardHas(content: Content) { state.items = [tile(content)]; },
    };
    const write = async (update: Record<string, unknown>, expected?: { text: string | null }) => {
        w.sent.push(update);
        // A save that never gives up has to fail here, not hang the run.
        if (w.sent.length > 10) throw new Error('the save does not stop');
        w.meanwhile?.();
        if (w.offline) throw new TypeError('Failed to fetch');
        if (!w.server) throw Object.assign(new Error('error.not_found'), { status: 404 });
        if (expected && expected.text !== (w.server.text ?? null)) throw new Error('error.conflict');
        w.server = JSON.parse(update.content as string);
    };
    (dashboardService as any).updateItem = (update: Record<string, unknown>) => write(update);
    (dashboardService as any).updateItemGuarded = write;
    (dashboardService as any).getItems = async () => {
        if (w.offline) throw new TypeError('Failed to fetch');
        return w.server ? [tile(w.server)] : [];
    };

    w.modal.currentItem = { ...state.items[0] };
    w.modal._look = { ...w.modal._look, edge: '#222222', width: 3 };
    w.modal._widgetTitle = 'Mine';
    w.modal._showSaveError = (message: string) => { if (message) w.errors.push(message); };
    w.modal.close = () => { w.closed++; };
    return w;
}

// Nothing of theirs is written anywhere else, so what the window holds is what is saved.
test('another widget is saved as the window has it, with no condition', async () => {
    const w = await opened('weather');
    const { dashboardService } = await import('../../../services/dashboardService');
    const conditions: unknown[] = [];
    const guarded = (dashboardService as any).updateItemGuarded;
    (dashboardService as any).updateItemGuarded = (u: Record<string, unknown>, e: { text: string }) => { conditions.push(e); return guarded(u, e); };
    w.server = { ...w.server, text: 'theirs' };
    await w.modal.save();
    expect(conditions).toEqual([]);
    expect(w.server).toMatchObject({ text: 'before', title: 'Mine' });
    expect(w.closed).toBe(1);
});

for (const kind of ['notepad', 'markdown']) {
    describe(`saving the settings of a ${kind}`, () => {
        test('writes the title and the border, and nothing but the content', async () => {
            const w = await opened(kind);
            await w.modal.save();
            expect(w.server).toEqual({ widgetId: kind, text: 'before', borderColor: '#222222', borderWidth: 3, title: 'Mine' });
            expect(w.sent.map(s => Object.keys(s).sort())).toEqual([['content', 'id']]);
            expect(w.onBoard()).toEqual(w.server!);
            expect(w.closed).toBe(1);
        });

        test('stores the letter size and the toolbar the window holds, and nothing for the usual ones', async () => {
            const w = await opened(kind);
            const fields: Record<string, { value: string }> = { 'note-font': { value: 'large' }, 'note-toolbar': { value: 'full' } };
            w.modal.shadowRoot.getElementById = (id: string) => fields[id] ?? null;
            await w.modal.save();
            // Only the Notepad has a toolbar to choose.
            expect(w.server).toMatchObject({ fontSize: 'large' });
            if (kind === 'notepad') expect(w.server).toMatchObject({ toolbar: 'full' }); else expect(w.server).not.toHaveProperty('toolbar');
            expect(w.server!.text).toBe('before');

            fields['note-font'].value = 'medium';
            fields['note-toolbar'].value = 'auto';
            w.boardHas(w.server!);
            await w.modal.save();
            expect(w.server).not.toHaveProperty('fontSize');
            expect(w.server).not.toHaveProperty('toolbar');
        });

        test('stores what was switched off, and nothing once all of it is back on', async () => {
            const w = await opened(kind);
            const fields: Record<string, { value?: string; checked?: boolean }> = { 'note-show-split': { checked: false }, 'note-show-mono': { checked: true } };
            w.modal.shadowRoot.getElementById = (id: string) => fields[id] ?? null;
            await w.modal.save();
            expect(w.server).toMatchObject({ show: { split: false }, text: 'before' });
            expect(w.server!.show).toEqual({ split: false });

            fields['note-show-split'].checked = true;
            w.boardHas(w.server!);
            await w.modal.save();
            expect(w.server).not.toHaveProperty('show');
        });

        test('keeps a text saved elsewhere while the window was open', async () => {
            const w = await opened(kind);
            w.server = { ...w.server, text: 'theirs' };
            await w.modal.save();
            expect(w.server).toMatchObject({ text: 'theirs', borderColor: '#222222', title: 'Mine' });
            expect(w.onBoard().text).toBe('theirs');
            expect(w.errors).toEqual([]);
            expect(w.closed).toBe(1);
        });

        test('keeps a text this board saved after the window opened', async () => {
            const w = await opened(kind);
            w.server = { ...w.server, text: 'mine, locked just before' };
            w.boardHas(w.server);
            await w.modal.save();
            expect(w.server).toMatchObject({ text: 'mine, locked just before', title: 'Mine' });
            expect(w.sent).toHaveLength(1);
        });

        test('takes the look the window holds, over the one it had', async () => {
            const w = await opened(kind, { look: { corners: 'round' } });
            w.modal._look = { ...w.modal._look, bg: 'solid', bgColor: '#facc15' };
            await w.modal.save();
            expect(w.server).toMatchObject({ text: 'before', look: { bg: 'solid', bgColor: '#facc15' } });
            expect(w.server!.look).not.toHaveProperty('corners');
        });

        test('keeps what else changed, and still takes away a title that was cleared', async () => {
            const w = await opened(kind, { title: 'Old' });
            w.modal._widgetTitle = '';
            w.server = { ...w.server, text: 'theirs', other: 'theirs too', title: 'Theirs' };
            w.boardHas(w.server);
            await w.modal.save();
            expect(w.server).toEqual({ widgetId: kind, text: 'theirs', other: 'theirs too', borderColor: '#222222', borderWidth: 3 });
        });

        test('saves a note that has never had a text', async () => {
            const w = await opened(kind, { text: undefined });
            delete w.server!.text;
            await w.modal.save();
            expect(w.server).toMatchObject({ title: 'Mine' });
            expect(w.server).not.toHaveProperty('text');
            expect(w.sent).toHaveLength(1);
        });

        test('gives up and says so when the text keeps changing', async () => {
            const w = await opened(kind);
            let n = 0;
            w.meanwhile = () => { w.server = { ...w.server, text: `theirs ${++n}` }; };
            await w.modal.save();
            expect(w.server).toMatchObject({ text: 'theirs 3', borderColor: '#111111' });
            expect(w.sent).toHaveLength(3);
            expect(w.errors).toEqual(['error.save_refused']);
            expect(w.closed).toBe(0);
        });

        test('says so and stays open with no server to hear it', async () => {
            const w = await opened(kind);
            w.offline = true;
            await w.modal.save();
            expect(w.errors).toEqual(['error.save_offline']);
            expect(w.closed).toBe(0);
        });

        test('says so when the note was deleted elsewhere', async () => {
            const w = await opened(kind);
            w.server = null;
            await w.modal.save();
            expect(w.errors).toEqual(['error.save_refused']);
            expect(w.closed).toBe(0);
        });

        test('says so when the note is no longer on the board', async () => {
            const w = await opened(kind);
            const { dashboardStore } = await import('../../../store/dashboardStore');
            (dashboardStore as any).state.items = [];
            await w.modal.save();
            expect(w.sent).toHaveLength(0);
            expect(w.errors).toEqual(['error.save_refused']);
            expect(w.closed).toBe(0);
        });
    });
}

describe('copying a look to the whole dashboard', () => {
    /** A note, a weather tile and a bookmark; the note was rewritten elsewhere since the window opened. */
    async function copied(answer: boolean) {
        const w = await opened('notepad', { look: { corners: 'round' } });
        const { dashboardStore } = await import('../../../store/dashboardStore');
        const state = (dashboardStore as any).state;
        const at = (id: number, type: string, content: Content) => ({ id, type, x: 1, y: id, w: 1, h: 1, content: JSON.stringify(content) });
        state.items = [...state.items, at(8, 'widget', { widgetId: 'weather', city: 'Madrid' }), at(9, 'bookmark', { label: 'b', borderColor: '#111111' })];
        const asked: string[] = [];
        const found = Object.getOwnPropertyDescriptor(document, 'querySelector');
        Object.defineProperty(document, 'querySelector', {
            value: () => ({ confirm: async (title: string) => { asked.push(title); return answer; } }), configurable: true, writable: true,
        });
        try {
            await w.modal.copyLook({ ...w.modal._look, bg: 'none' });
        } finally {
            if (found) Object.defineProperty(document, 'querySelector', found); else delete (document as any).querySelector;
        }
        const on = (id: number) => JSON.parse(state.items.find((i: { id: number }) => i.id === id).content);
        return { w, asked, on };
    }

    test('gives it to every widget and to nothing else, and leaves what they hold', async () => {
        const { w, on } = await copied(true);
        expect(w.sent.map(s => s.id)).toEqual([7, 8]);
        expect(on(7)).toMatchObject({ text: 'before', borderColor: '#222222', look: { bg: 'none' } });
        expect(on(8)).toEqual({ widgetId: 'weather', city: 'Madrid', borderColor: '#222222', borderWidth: 3, look: { bg: 'none' } });
        expect(on(9)).toEqual({ label: 'b', borderColor: '#111111' });
        expect(w.errors).toEqual([]);
        expect(w.closed).toBe(0);
    });

    test('does nothing until it is confirmed', async () => {
        const { w, asked } = await copied(false);
        expect(asked).toHaveLength(1);
        expect(w.sent).toEqual([]);
    });
});
