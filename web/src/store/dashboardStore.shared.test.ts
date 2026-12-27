import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { install, type StandIns } from '../testing/standIns';

let browser: StandIns;
let store: typeof import('./dashboardStore').dashboardStore;
const gone: unknown[] = [];
const real = { dispatch: globalThis.dispatchEvent };
const OWN = { id: 1, name: 'Mine', is_default: true }, THEIRS = { id: 5, name: 'Family', shared_by: 'Marta' };
let shared = true;

// The store is one for the whole run: it is found and left as if nobody had used it, whatever ran before.
const clean = () => {
    store.setUserId(0);
    Object.assign((store as unknown as { state: object }).state, { items: [], dashboards: [], currentDashboardId: null, loading: true, isOffline: false, isEditing: false });
};

beforeAll(async () => {
    browser = install();
    globalThis.dispatchEvent = ((e: CustomEvent) => { if (e.type === 'board-withdrawn') gone.push(e.detail); return true; }) as typeof dispatchEvent;
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    browser.setFetch(async url => {
        if (url.includes('/api/dashboards')) return json(shared ? [OWN, THEIRS] : [OWN]);
        if (url.includes('dashboard_id=5')) return shared ? json([{ id: 50, type: 'bookmark', x: 1, y: 1, w: 1, h: 1, content: '{}' }]) : json({ error: 'error.not_found' }, 404);
        if (url.includes('/api/dashboard')) return json([{ id: 10, type: 'bookmark', x: 1, y: 1, w: 1, h: 1, content: '{}' }]);
        return json({});
    });
    ({ dashboardStore: store } = await import('./dashboardStore'));
    clean();
    await browser.settle();
});
// Each test opens the shared board itself: the order they run in is not fixed.
beforeEach(async () => {
    clean();
    shared = true;
    gone.length = 0;
    browser.memory.clear();
    store.setUserId(9);
    await store.fetchDashboards();
    await store.switchDashboard(5);
});
afterAll(async () => {
    await browser.updateCheckDone();
    clean();
    globalThis.dispatchEvent = real.dispatch;
    browser.restore();
});

describe('a board somebody else shared', () => {
    test('is only looked at, and is not one of the account', () => {
        expect(store.sharedBoard?.shared_by).toBe('Marta');
        expect(store.readOnly).toBe(true);
        expect(store.ownDashboards.map(d => d.id)).toEqual([1]);
        store.setEditMode(true);
        expect(store.getState().isEditing).toBe(false);
    });

    test('taken away while it is open, leaves the account on its own board and nothing of it kept', async () => {
        shared = false;
        await store.fetchItems();
        const state = store.getState();
        expect(state.currentDashboardId).toBe(1);
        expect(state.items.map(i => i.id)).toEqual([10]);
        expect(state.isOffline).toBe(false);
        expect(store.readOnly).toBe(false);
        expect(gone).toEqual([expect.objectContaining({ id: 5, shared_by: 'Marta' })]);
        expect([...browser.memory.values()].some(v => v.includes('"id":50'))).toBe(false);
    });
});
