import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// What is asked for one board can be answered after another is on screen. Applying it then draws one board's
// items on the other and caches them as its own.

let browser: StandIns;
beforeAll(async () => {
    browser = install();
    // Importing the store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await import('./dashboardStore');
    await browser.updateCheckDone();
});

type Item = { id: number; type: string; x: number; y: number; w: number; h: number; content: string; dashboard_id: number; parent_id?: number };
type Service = Record<'getItems' | 'createItem' | 'updateItem' | 'deleteItem', (...a: unknown[]) => Promise<unknown>>;
type State = { items: Item[]; isOffline: boolean; loading: boolean; currentDashboardId: number | null };

const A = 1;
const B = 2;
const item = (id: number, board: number): Item => ({ id, type: 'bookmark', x: 1, y: 1, w: 1, h: 1, content: '{}', dashboard_id: board });
const ids = (items: Item[]) => items.map(i => i.id).sort((a, b) => a - b);

const originals: Partial<Service> = {};
afterEach(async () => {
    const { dashboardStore } = await import('./dashboardStore');
    const { dashboardService } = await import('../services/dashboardService');
    Object.assign(dashboardService, originals);
    const state = (dashboardStore as unknown as { state: State }).state;
    Object.assign(state, { items: [], isOffline: false, loading: false, currentDashboardId: null });
    dashboardStore.setUserId(0);
    for (const k of [...browser.memory.keys()]) if (k.startsWith('lastboard-items')) browser.memory.delete(k);
});
afterAll(() => { browser.restore(); });

/** A request that is answered when the test says so. */
function held() {
    let resolve!: (value: unknown) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

const settle = () => new Promise(r => setTimeout(r, 20));

/** Board A is open, and each request for items waits in `asked` until answered. */
async function onBoardA() {
    const { dashboardStore } = await import('./dashboardStore');
    const { dashboardService } = await import('../services/dashboardService');
    const service = dashboardService as unknown as Service;
    for (const name of ['getItems', 'createItem', 'updateItem', 'deleteItem'] as const) originals[name] ??= service[name];
    const asked: ReturnType<typeof held>[] = [];
    service.getItems = () => {
        const answer = held();
        asked.push(answer);
        return answer.promise;
    };
    dashboardStore.setUserId(9);
    const state = (dashboardStore as unknown as { state: State }).state;
    // The store is one for the whole run: a save another file left failing late says "offline" here too.
    Object.assign(state, { isOffline: false, loading: false, currentDashboardId: A });
    const cached = (board: number) => JSON.parse(browser.memory.get(`lastboard-items-9-${board}`) ?? '[]') as Item[];
    return { dashboardStore, service, state, asked, cached };
}

/** Switches and answers the request that switching makes. */
async function goTo(board: Awaited<ReturnType<typeof onBoardA>>, id: number, items: Item[]) {
    const switched = board.dashboardStore.switchDashboard(id);
    await settle();
    board.asked.at(-1)!.resolve(items);
    await switched;
}

describe('an answer that arrives on another board', () => {
    test('is not drawn there, nor cached as that board', async () => {
        const s = await onBoardA();
        const late = s.dashboardStore.fetchItems();
        await goTo(s, B, [item(20, B)]);
        const drawn: number[][] = [];
        const stop = s.dashboardStore.subscribe(state => { drawn.push(ids(state.items as Item[])); });
        s.asked[0].resolve([item(10, A)]);
        await late;
        stop();
        expect(ids(s.state.items)).toEqual([20]);
        expect(ids(s.cached(B))).toEqual([20]);
        expect(drawn.every(list => !list.includes(10))).toBe(true);
    });

    test('says nothing about that board when it is a failure', async () => {
        const s = await onBoardA();
        const late = s.dashboardStore.fetchItems();
        const switched = s.dashboardStore.switchDashboard(B);
        await settle();
        s.asked[0].reject(new TypeError('Failed to fetch'));
        await late;
        // B is still on its way: neither offline nor loaded.
        expect([s.state.isOffline, s.state.loading]).toEqual([false, true]);
        s.asked[1].resolve([item(20, B)]);
        await switched;
    });

    // The id alone would let it through: the board on screen is the one it was asked for.
    test('is dropped even after coming back, as the board has been asked for again since', async () => {
        const s = await onBoardA();
        const late = s.dashboardStore.fetchItems();
        await goTo(s, B, [item(20, B)]);
        await goTo(s, A, [item(10, A), item(11, A)]);
        s.asked[0].resolve([item(10, A)]);
        await late;
        expect(ids(s.state.items)).toEqual([10, 11]);
        expect(ids(s.cached(A))).toEqual([10, 11]);
    });

    // Two reads of the board on screen both count: whoever waited for either has the board when it answers.
    test('is still applied when the board never changed, whichever is answered first', async () => {
        const s = await onBoardA();
        const first = s.dashboardStore.fetchItems();
        const second = s.dashboardStore.fetchItems();
        s.asked[1].resolve([item(10, A)]);
        await second;
        s.asked[0].resolve([item(10, A), item(11, A)]);
        await first;
        expect(ids(s.state.items)).toEqual([10, 11]);
    });
});

describe('an add that finishes on another board', () => {
    async function adding() {
        const s = await onBoardA();
        const created = held();
        s.service.createItem = () => created.promise;
        const add = s.dashboardStore.addItem({ type: 'bookmark', w: 1, h: 1, content: '{}' } as never);
        await settle();
        return { ...s, created, add };
    }

    test('leaves that board and its cache alone, and still answers the caller', async () => {
        const s = await adding();
        await goTo(s, B, [item(20, B)]);
        s.created.resolve(item(10, A));
        expect((await s.add).id).toBe(10);
        expect(ids(s.state.items)).toEqual([20]);
        expect(ids(s.cached(B))).toEqual([20]);
    });

    test('is shown once back on its board, if the board was read before it was added', async () => {
        const s = await adding();
        await goTo(s, B, [item(20, B)]);
        await goTo(s, A, [item(11, A)]);
        s.created.resolve(item(10, A));
        await s.add;
        expect(ids(s.state.items)).toEqual([10, 11]);
    });

    test('is not shown twice if the board was read after it was added', async () => {
        const s = await adding();
        await goTo(s, B, [item(20, B)]);
        await goTo(s, A, [item(10, A), item(11, A)]);
        s.created.resolve(item(10, A));
        await s.add;
        expect(ids(s.state.items)).toEqual([10, 11]);
    });
});

describe('a delete that fails on another board', () => {
    const section = { ...item(10, A), type: 'section' };
    const inside = { ...item(11, A), parent_id: 10 };

    async function deleting() {
        const s = await onBoardA();
        s.state.items = [{ ...section }, { ...inside }];
        const answer = held();
        s.service.deleteItem = () => answer.promise;
        const gone = s.dashboardStore.deleteItem(10).then(() => 'deleted', () => 'refused');
        await settle();
        return { ...s, answer, gone };
    }

    test('does not put what it took back on that board', async () => {
        const s = await deleting();
        await goTo(s, B, [item(20, B)]);
        s.answer.reject(new Error('error.server'));
        await s.gone;
        expect(ids(s.state.items)).toEqual([20]);
        expect(ids(s.cached(B))).toEqual([20]);
    });

    test('puts nothing back twice once its board has been read again', async () => {
        const s = await deleting();
        await goTo(s, B, [item(20, B)]);
        await goTo(s, A, [{ ...section }, { ...inside }]);
        s.answer.reject(new Error('error.server'));
        await s.gone;
        expect(ids(s.state.items)).toEqual([10, 11]);
    });
});

// A change is cached before it is saved. Left in the cache of a board no longer on screen, it would show there as
// saved until the board is read again, and offline it cannot be.
describe('an edit that fails on another board', () => {
    const refused = new Error('error.server');

    async function editing(update: Record<string, unknown> = { x: 5 }) {
        const s = await onBoardA();
        // The second one already is where the first is being sent.
        s.state.items = [item(10, A), { ...item(11, A), x: 5 }];
        const answer = held();
        s.service.updateItem = () => answer.promise;
        const outcome = s.dashboardStore.updateItem({ id: 10, ...update }).then(() => undefined, (e: unknown) => e);
        await settle();
        return { ...s, answer, outcome };
    }
    const x = (items: Item[]) => items.find(i => i.id === 10)?.x;

    test('is undone in the cache of its board, and only there', async () => {
        const s = await editing();
        await goTo(s, B, [item(20, B)]);
        expect(x(s.cached(A))).toBe(5);
        s.answer.reject(refused);
        expect(await s.outcome).toBe(refused);
        expect(x(s.cached(A))).toBe(1);
        expect(ids(s.cached(A))).toEqual([10, 11]);
        expect(s.cached(A).find(i => i.id === 11)?.x).toBe(5);
        expect(ids(s.cached(B))).toEqual([20]);
        expect(ids(s.state.items)).toEqual([20]);
    });

    test('leaves what that board has been read to hold since', async () => {
        const s = await editing();
        await goTo(s, B, [item(20, B)]);
        await goTo(s, A, [{ ...item(10, A), x: 3 }]);
        await goTo(s, B, [item(20, B)]);
        s.answer.reject(refused);
        await s.outcome;
        expect(x(s.cached(A))).toBe(3);
    });

    for (const [what, stored] of [['gone', null], ['unreadable', '{'], ['not a list', '{}']] as const) {
        test(`still tells the caller why when that cache is ${what}, and leaves it be`, async () => {
            const s = await editing();
            await goTo(s, B, [item(20, B)]);
            if (stored === null) browser.memory.delete('lastboard-items-9-1');
            else browser.memory.set('lastboard-items-9-1', stored);
            s.answer.reject(refused);
            expect(await s.outcome).toBe(refused);
            expect(browser.memory.get('lastboard-items-9-1') ?? null).toBe(stored);
        });
    }
});

describe('what a failed delete leaves in the cache of its board', () => {
    async function deleting(keepChildren: boolean) {
        const s = await onBoardA();
        const section = { ...item(10, A), type: 'section', x: 4, y: 4 };
        const inside = { ...item(11, A), parent_id: 10 };
        s.state.items = [{ ...section }, { ...inside }, item(12, A)];
        const answer = held();
        s.service.deleteItem = () => answer.promise;
        const gone = s.dashboardStore.deleteItem(10, { keepChildren }).then(() => 'deleted', () => 'refused');
        await settle();
        await goTo(s, B, [item(20, B)]);
        answer.reject(new Error('error.server'));
        expect(await gone).toBe('refused');
        return { ...s, section, inside };
    }

    for (const keepChildren of [false, true]) {
        test(`is what was there before${keepChildren ? ', when only the section was to go' : ''}`, async () => {
            const s = await deleting(keepChildren);
            const cache = s.cached(A);
            expect(ids(cache)).toEqual([10, 11, 12]);
            expect(cache.find(i => i.id === 11)).toEqual(s.inside);
            expect(cache.find(i => i.id === 10)).toEqual(s.section);
            expect(ids(s.cached(B))).toEqual([20]);
        });
    }
});

// The demo answers late too, from its own store.
describe('on the demo', () => {
    test('a read or an add that finishes on another board leaves it alone', async () => {
        const { dashboardStore } = await import('./dashboardStore');
        const { demoService } = await import('../services/demoService');
        const demo = demoService as unknown as Record<'fetchItems' | 'saveItem', (...a: unknown[]) => Promise<unknown>>;
        const real = { fetchItems: demo.fetchItems, saveItem: demo.saveItem };
        const read = held();
        const saved = held();
        demo.fetchItems = () => read.promise;
        demo.saveItem = () => saved.promise;
        const config = (globalThis as unknown as { LASTBOARD_CONFIG: { demo_mode: boolean } }).LASTBOARD_CONFIG;
        config.demo_mode = true;
        try {
            const state = (dashboardStore as unknown as { state: State }).state;
            state.currentDashboardId = A;
            const late = dashboardStore.fetchItems();
            const add = dashboardStore.addItem({ type: 'bookmark', w: 1, h: 1, content: '{}' } as never);
            demo.fetchItems = async () => [item(20, B)];
            await dashboardStore.switchDashboard(B);
            read.resolve([item(10, A)]);
            saved.resolve(item(11, A));
            await Promise.all([late, add]);
            expect(ids(state.items)).toEqual([20]);
        } finally {
            config.demo_mode = false;
            Object.assign(demo, real);
        }
    });
});

// Before the account is known every board is cached under one key, so there is none of its own to correct.
describe('without a user', () => {
    test('a delete that fails does not write the board left behind over the one on screen', async () => {
        const s = await onBoardA();
        s.dashboardStore.setUserId(0);
        s.state.items = [item(10, A)];
        const answer = held();
        s.service.deleteItem = () => answer.promise;
        const gone = s.dashboardStore.deleteItem(10).then(() => 'deleted', () => 'refused');
        await settle();
        await goTo(s, B, [item(20, B)]);
        answer.reject(new Error('error.server'));
        expect(await gone).toBe('refused');
        expect(ids(JSON.parse(browser.memory.get('lastboard-items')!))).toEqual([20]);
    });
});
