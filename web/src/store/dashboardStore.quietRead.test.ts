import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// The skeletons and the offline badge go by what the store says. A read can bring the very items that are on
// screen, none at all included, and still end the wait or find the server again: that has to be said too.

let browser: StandIns;
let store: any;
let users: any;

beforeAll(async () => {
    browser = install();
    ({ dashboardStore: store } = await import('./dashboardStore'));
    ({ userStore: users } = await import('./userStore'));
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    users.getUser = () => ({ role: 'admin' });
});
afterEach(() => {
    store.setUserId(0);
    Object.assign(store.state, { items: [], currentDashboardId: null, loading: true, isOffline: false });
});
afterAll(() => {
    // The stub was set on the store itself, over the class's own method.
    delete users.getUser;
    browser.restore();
});

const bookmark = { id: 1, type: 'bookmark', x: 1, y: 1, w: 1, h: 1, content: '{"label":"a"}' };

type Said = { loading: boolean; offline: boolean };

/** Reads the board, which holds `onScreen` and gets the same from the server, and returns what was said. */
async function read(onScreen: unknown[], was: { loading: boolean; isOffline: boolean }): Promise<Said[]> {
    store.setUserId(7);
    Object.assign(store.state, { items: onScreen.map(i => ({ ...(i as object) })), currentDashboardId: 2, ...was });
    browser.setFetch(async () => new Response(JSON.stringify(onScreen), { status: 200 }));
    // No copy: it would be drawn first, which says things on its own.
    browser.memory.clear();
    const said: Said[] = [];
    const stop = store.subscribe((s: any) => { said.push({ loading: s.loading, offline: s.isOffline }); });
    said.length = 0; // The first call is what was there before the read.
    await store.fetchItems();
    stop();
    return said;
}

describe('a read that brings what is already on screen', () => {
    for (const [what, items] of [['an empty board', []], ['a board with items', [bookmark]]] as const) {
        test(`${what}: ends the wait`, async () => {
            const said = await read([...items], { loading: true, isOffline: false });
            expect(said.at(-1)).toEqual({ loading: false, offline: false });
        });

        test(`${what}: takes the offline mark off`, async () => {
            const said = await read([...items], { loading: false, isOffline: true });
            expect(said.at(-1)).toEqual({ loading: false, offline: false });
        });

        test(`${what}: with nothing else to tell, says nothing`, async () => {
            expect(await read([...items], { loading: false, isOffline: false })).toEqual([]);
        });
    }
});
