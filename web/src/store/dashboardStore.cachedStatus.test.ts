import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// The cached copy of a board is there to draw it at once, or with no server. A dot is not part of it: its colour
// is what a check found at some moment, and the copy does not say when. Copies written before carry colours.

let browser: StandIns;
let store: any;
let users: any;
const originalError = console.error;

beforeAll(async () => {
    browser = install();
    ({ dashboardStore: store } = await import('./dashboardStore'));
    ({ userStore: users } = await import('./userStore'));
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    users.getUser = () => ({ role: 'admin' });
    // A read that fails is written to the console.
    console.error = () => {};
});
afterEach(() => {
    store.setUserId(0);
    Object.assign(store.state, { items: [], currentDashboardId: null, loading: true, isOffline: false });
});
afterAll(() => {
    // The stub was set on the store itself, over the class's own method.
    delete users.getUser;
    console.error = originalError;
    browser.restore();
});

type Dot = 'up' | 'down' | 'pending' | undefined;

const bookmark = (id: number, status?: Dot) => ({
    id, type: 'bookmark', x: id, y: 1, w: 1, h: 1, status,
    content: JSON.stringify({ label: `s${id}`, url: `http://s${id}.test`, statusCheck: true }),
});
const fromServer = [1, 2, 3].map(id => bookmark(id));

/** The board as it is on screen, with its cached copy in the browser. */
function board(onScreen: unknown[], cached: unknown[]) {
    store.setUserId(7);
    Object.assign(store.state, { items: onScreen, currentDashboardId: 2 });
    browser.memory.set('lastboard-items-7-2', JSON.stringify(cached));
}

const reachable = async () => new Response(JSON.stringify(fromServer), { status: 200 });
const unreachable = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };

/** Reads the board and returns the dots of every drawing made on the way. */
async function read(server: () => Promise<Response>): Promise<Dot[][]> {
    browser.setFetch(server);
    const drawn: Dot[][] = [];
    const stop = store.subscribe((state: any) => { drawn.push(state.items.map((i: { status: Dot }) => i.status)); });
    drawn.length = 0; // The first call is what was there before the read.
    await store.fetchItems();
    stop();
    return drawn;
}

const SERVERS = [['the server answers', reachable], ['the server cannot be reached', unreachable]] as const;

describe('the dots of a board drawn from its cached copy', () => {
    for (const [what, server] of SERVERS) {
        test(`${what}: a board not yet on screen takes no colour from the copy`, async () => {
            board([], [bookmark(1, 'up'), bookmark(2, 'down'), bookmark(3, 'pending')]);
            const drawn = await read(server);
            expect(drawn.length).toBeGreaterThan(0);
            for (const dots of drawn) expect(dots).toEqual([undefined, undefined, undefined]);
            expect(store.state.items).toHaveLength(3);
        });

        test(`${what}: reading the board on screen again keeps the dots it has`, async () => {
            // The copy was written before the check that painted these, or after an older one.
            board([bookmark(1, 'up'), bookmark(2, 'down'), bookmark(3)], [bookmark(1), bookmark(2, 'up'), bookmark(3, 'up')]);
            const drawn = await read(server);
            expect(drawn.length).toBeGreaterThan(0);
            for (const dots of drawn) expect(dots).toEqual(['up', 'down', undefined]);
            expect(store.state.items.map((i: { status: Dot }) => i.status)).toEqual(['up', 'down', undefined]);
        });
    }
});
