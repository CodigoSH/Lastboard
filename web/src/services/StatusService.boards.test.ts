import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// A board that is put on screen again comes with no dots: its checks have to be asked again, whatever was on
// screen in between, a board with nothing on it or one that never finished loading included.

let browser: StandIns;
let store: any;
let service: any;
let users: any;

beforeAll(async () => {
    browser = install();
    (navigator as any).onLine = true;
    ({ dashboardStore: store } = await import('../store/dashboardStore'));
    ({ statusService: service } = await import('./StatusService'));
    ({ userStore: users } = await import('../store/userStore'));
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    users.getUser = () => ({ role: 'admin' });
});
afterEach(() => {
    service.stop();
    store.setUserId(0);
    Object.assign(store.state, { items: [], currentDashboardId: null, loading: true, isOffline: false });
});
afterAll(() => {
    // The stub was set on the store itself, over the class's own method.
    delete users.getUser;
    browser.restore();
});

const bookmark = (id: number, url: string) => ({
    id, type: 'bookmark', x: id, y: 1, w: 1, h: 1,
    content: JSON.stringify({ label: `s${id}`, url, statusCheck: true }),
});
const WATCHED = 1, EMPTY = 2, OTHER = 3, NO_ADDRESS = 4;
const BOARDS: Record<number, unknown[]> = {
    [WATCHED]: [bookmark(1, 'http://a.test')],
    [EMPTY]: [],
    [OTHER]: [bookmark(2, 'http://b.test')],
    [NO_ADDRESS]: [bookmark(3, '#')],
};

const settle = () => new Promise<void>(r => setTimeout(r, 20));
const dots = () => store.state.items.map((i: { status?: string }) => i.status);

/** The service watching the store, and a server that tells which addresses it was asked about. */
async function watching() {
    const asked: string[] = [];
    /** Boards whose items never arrive. */
    const stuck = new Set<number>();
    browser.memory.clear();
    browser.setFetch(async (url, init) => {
        if (url.includes('health')) {
            const { urls } = JSON.parse(String(init?.body));
            asked.push(...urls);
            return new Response(JSON.stringify(urls.map(() => 'up')), { status: 200 });
        }
        const read = /^\/api\/dashboard\?dashboard_id=(\d+)/.exec(url);
        if (!read) return new Response('{}', { status: 200 });
        const board = Number(read[1]);
        if (stuck.has(board)) return new Promise<Response>(() => {});
        return new Response(JSON.stringify(BOARDS[board]), { status: 200 });
    });
    store.setUserId(9);
    service.start();
    const show = async (board: number) => { void store.switchDashboard(board); await settle(); };
    return { asked, stuck, show };
}

describe('checks on a board put on screen again', () => {
    for (const cached of ['', ', both boards already in the cache']) {
        test(`after an empty board${cached}`, async () => {
            const w = await watching();
            if (cached) { await w.show(EMPTY); await w.show(WATCHED); }
            await w.show(WATCHED);
            await w.show(EMPTY);
            w.asked.length = 0;
            await w.show(WATCHED);
            expect(w.asked).toEqual(['http://a.test']);
            expect(dots()).toEqual(['up']);
        });
    }

    test('after a board left before its items arrived', async () => {
        const w = await watching();
        await w.show(WATCHED);
        w.stuck.add(EMPTY);
        await w.show(EMPTY);
        w.asked.length = 0;
        await w.show(WATCHED);
        expect(w.asked).toEqual(['http://a.test']);
        expect(dots()).toEqual(['up']);
    });

    test('picked again while it is the one on screen', async () => {
        const w = await watching();
        await w.show(WATCHED);
        w.asked.length = 0;
        await w.show(WATCHED);
        expect(w.asked).toEqual(['http://a.test']);
        expect(dots()).toEqual(['up']);
    });

    test('after another board with checks', async () => {
        const w = await watching();
        await w.show(WATCHED);
        await w.show(OTHER);
        w.asked.length = 0;
        await w.show(WATCHED);
        expect(w.asked).toEqual(['http://a.test']);
    });

    test('with nothing to ask the server about, still says its bookmark is down', async () => {
        const w = await watching();
        await w.show(NO_ADDRESS);
        expect(dots()).toEqual(['down']);
        await w.show(EMPTY);
        await w.show(NO_ADDRESS);
        expect(dots()).toEqual(['down']);
    });

    test('a board still loading is not asked about', async () => {
        const w = await watching();
        // What an add that ends in the wait leaves there.
        Object.assign(store.state, { items: [bookmark(1, 'http://a.test')], loading: true });
        store.setEditMode(true);
        store.setEditMode(false);
        await settle();
        expect(w.asked).toEqual([]);
    });

    test('a change that asks nothing new asks nothing', async () => {
        const w = await watching();
        await w.show(WATCHED);
        w.asked.length = 0;
        store.setEditMode(true);
        store.setSearchQuery('s1');
        await settle();
        store.setEditMode(false);
        store.setSearchQuery('');
        expect(w.asked).toEqual([]);
    });
});
