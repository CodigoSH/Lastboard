import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// A read of the board and a change to it can cross on the way.

let browser: StandIns;
let store: any;
let service: any;
const original: Record<string, unknown> = {};
beforeAll(async () => {
    browser = install();
    store = (await import('./dashboardStore')).dashboardStore;
    await browser.updateCheckDone();
    service = (await import('../services/dashboardService')).dashboardService;
    for (const k of ['getItems', 'deleteItem', 'updateItem']) original[k] = service[k];
});
afterEach(() => {
    Object.assign(service, original);
    store.state.items = [];
    for (const k of [...browser.memory.keys()]) if (k.startsWith('lastboard-items')) browser.memory.delete(k);
});
afterAll(() => { browser.restore(); });

const item = (id: number) => ({ id, type: 'bookmark', x: id, y: 1, w: 1, h: 1, content: '{}' });
const ids = () => store.getState().items.map((i: { id: number }) => i.id);
const soon = (ms = 5) => new Promise(r => setTimeout(r, ms));

test('what was deleted while the board was being read does not come back', async () => {
    store.state.items = [item(1), item(2)];
    let server = [item(1), item(2)];
    const slow = Promise.withResolvers<unknown[]>();
    let reads = 0;
    service.getItems = () => (++reads === 1 ? slow.promise : Promise.resolve(server));
    service.deleteItem = async () => { server = [item(2)]; return {}; };
    const reading = store.fetchItems();
    await store.deleteItem(1);
    slow.resolve([item(1), item(2)]);
    await reading;
    expect(ids()).toEqual([2]);
    expect(reads).toBe(2);
});

test('nor when the read arrives before the deletion is answered', async () => {
    store.state.items = [item(1), item(2)];
    const answer = Promise.withResolvers<unknown>();
    let server = [item(1), item(2)];
    let reads = 0;
    service.getItems = async () => { reads++; return server; };
    service.deleteItem = () => answer.promise;
    const deleting = store.deleteItem(1);
    await store.fetchItems();
    expect(ids()).toEqual([2]);
    server = [item(2), item(3)];
    answer.resolve({});
    await deleting;
    await soon(20);
    // And the board is read again once it is.
    expect(reads).toBe(2);
    expect(ids()).toEqual([2, 3]);
});

test('whoever waits for the saves waits for a change made of several', async () => {
    let left = false;
    const change = store.saving(async () => {
        await store.saving(() => soon());
        await soon();
        await store.saving(() => soon());
    });
    const waited = store.whenSaved().then(() => { left = true; });
    await soon(8);
    expect(left).toBe(false);
    await change;
    await waited;
    expect(left).toBe(true);
    // Nothing being saved, or a server that does not answer, holds nobody.
    await store.whenSaved();
    const never = Promise.withResolvers<void>();
    const stuck = store.saving(() => never.promise);
    await store.whenSaved(5);
    never.resolve();
    await stuck;
});
