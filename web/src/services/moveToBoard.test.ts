import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';
import { listenForNotices, WORDS } from '../testing/failureNotices';

// Moving to another board writes to the server, which can refuse it. What did not move stays, and is said.

let browser: StandIns;
let notices: Awaited<ReturnType<typeof listenForNotices>>;
const SERVICE = ['getItems', 'updateItem', 'moveItem'] as const;
const original = new Map<string, unknown>();

beforeAll(async () => {
    browser = install();
    await import('../store/dashboardStore');
    // Importing the store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    const { dashboardService } = await import('./dashboardService');
    for (const name of SERVICE) original.set(name, (dashboardService as any)[name]);
});
afterEach(async () => {
    notices?.stop();
    const { dashboardService } = await import('./dashboardService');
    for (const name of SERVICE) (dashboardService as any)[name] = original.get(name);
    const { dashboardStore } = await import('../store/dashboardStore');
    Object.assign((dashboardStore as any).state, { items: [], dashboards: [], currentDashboardId: null, isOffline: false, selectMode: false, selectedIds: [] });
    dashboardStore.consumeArrived(dashboardStore.getArrivedIds());
});
afterAll(() => { browser.restore(); });

const refused = () => Object.assign(new Error('error.forbidden'), { status: 403 });
const unreachable = () => new TypeError('Failed to fetch');

/** Two bookmarks and a section on board 1, and a server that fails the moves it is told to. */
async function board(fail: (id: number) => Error | null) {
    notices = await listenForNotices(WORDS);
    const { dashboardStore } = await import('../store/dashboardStore');
    const { dashboardService } = await import('./dashboardService');
    const state = (dashboardStore as any).state;
    Object.assign(state, {
        currentDashboardId: 1, selectMode: true,
        dashboards: [{ id: 1, name: 'Home' }, { id: 2, name: 'Lab' }],
        items: [1, 2, 3].map(id => ({ id, type: id === 3 ? 'section' : 'bookmark', x: id, y: 1, w: 1, h: 1, content: '{}' })),
    });
    const write = async (id: number) => { const error = fail(id); if (error) throw error; return {}; };
    (dashboardService as any).getItems = async () => [];
    (dashboardService as any).updateItem = (item: { id: number }) => write(item.id);
    (dashboardService as any).moveItem = (id: number) => write(id);
    const { moveToBoard } = await import('./moveToBoard');
    const here = () => state.items.map((i: { id: number }) => i.id);
    return { dashboardStore, state, here, move: (what: { itemId?: number; itemIds?: number[] }) => moveToBoard(what, 2) };
}

describe('moving one item that the server does not take', () => {
    for (const [what, id] of [['a bookmark', 1], ['a section', 3]] as const) {
        test(`says why when it is refused, and ${what} stays: no offline mark`, async () => {
            const b = await board(() => refused());
            await b.move({ itemId: id });
            expect(notices.said).toEqual([{ message: 'Not saved: You cannot do that', type: 'error' }]);
            expect(b.here()).toEqual([1, 2, 3]);
            expect(b.state.isOffline).toBe(false);
        });
    }

    test('says the server could not be reached, and marks it offline', async () => {
        const b = await board(() => unreachable());
        await b.move({ itemId: 1 });
        expect(notices.said).toEqual([{ message: 'Not saved: no server', type: 'error' }]);
        expect(b.state.isOffline).toBe(true);
    });

    test('says it when the other board cannot even be read', async () => {
        const b = await board(() => null);
        const { dashboardService } = await import('./dashboardService');
        (dashboardService as any).getItems = async () => { throw refused(); };
        await b.move({ itemId: 1 });
        expect(notices.said).toEqual([{ message: 'Not saved: You cannot do that', type: 'error' }]);
        expect(b.here()).toEqual([1, 2, 3]);
    });

    test('says nothing when there was nothing to move', async () => {
        const b = await board(() => null);
        await b.move({ itemId: 99 });
        expect(notices.said).toEqual([]);
    });

    test('says only that it moved when it did', async () => {
        const b = await board(() => null);
        await b.move({ itemId: 1 });
        expect(notices.said.map(n => n.message)).toEqual(['Moved to «Lab»']);
        expect(b.here()).toEqual([2, 3]);
    });

    test('names what moved and shows its icon', async () => {
        const b = await board(() => null);
        const shown: Array<{ title?: string; image?: string }> = [];
        (globalThis as any).notifier.show = (notice: { title?: string; image?: string }) => { shown.push(notice); };
        b.state.items[0].content = JSON.stringify({ label: 'Media', icon: '/icons/media.png' });
        b.state.items[1].content = 'not readable';
        await b.move({ itemId: 1 });
        await b.move({ itemId: 2 });
        expect(shown.map(({ title, image }) => ({ title, image }))).toEqual([{ title: 'Media', image: '/icons/media.png' }, { title: undefined, image: undefined }]);
    });
});

describe('moving several items', () => {
    test('moves the others past one that is refused, and says both things', async () => {
        const b = await board(id => (id === 2 ? refused() : null));
        await b.move({ itemIds: [1, 2, 3] });
        expect(notices.said.map(n => n.message)).toEqual(['Moved to «Lab» (2)', 'Not saved: You cannot do that']);
        expect(notices.said[1]!.type).toBe('error');
        expect(b.here()).toEqual([2]);
        expect(b.state.selectMode).toBe(false);
    });

    test('keeps the selection to try again when none moved, and says it once', async () => {
        const b = await board(() => refused());
        await b.move({ itemIds: [1, 2] });
        expect(notices.said).toEqual([{ message: 'Not saved: You cannot do that', type: 'error' }]);
        expect(b.state.selectMode).toBe(true);
    });

    test('says only that they moved when all did', async () => {
        const b = await board(() => null);
        await b.move({ itemIds: [1, 2] });
        expect(notices.said.map(n => n.message)).toEqual(['Moved to «Lab» (2)']);
        expect(b.state.selectMode).toBe(false);
    });
});
