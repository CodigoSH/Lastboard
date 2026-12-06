import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// A save that does not reach the server, because it refused it or could not be reached, is undone and said:
// nothing sends it again later, so leaving it on screen would show something that is not stored.

let browser: StandIns;
beforeAll(async () => {
    browser = install();
    // Importing the store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await import('./dashboardStore');
    await browser.updateCheckDone();
});
afterEach(async () => {
    const { dashboardStore } = await import('./dashboardStore');
    const store = dashboardStore as unknown as { state: { items: unknown[]; isOffline: boolean } };
    store.state.items = [];
    store.state.isOffline = false;
    for (const k of [...browser.memory.keys()]) if (k.startsWith('lastboard-items')) browser.memory.delete(k);
});
afterAll(() => { browser.restore(); });

type Item = { id: number; type: string; x: number; y: number; w: number; h: number; content: string; parent_id?: number };
type Service = Record<'updateItem' | 'updateItemGuarded' | 'createItem', (...a: unknown[]) => Promise<unknown>>;

const refused = (message = 'general.invalid_input', status = 400) => Object.assign(new Error(message), { status });
const unreachable = () => new TypeError('Failed to fetch');
const note = (text: string) => JSON.stringify({ widgetId: 'notepad', text });

async function seeded() {
    const { dashboardStore } = await import('./dashboardStore');
    const { dashboardService } = await import('../services/dashboardService');
    const state = (dashboardStore as unknown as { state: { items: Item[]; isOffline: boolean } }).state;
    state.items = [
        { id: 1, type: 'widget', x: 1, y: 1, w: 2, h: 2, content: note('before') },
        { id: 2, type: 'bookmark', x: 1, y: 1, w: 1, h: 1, content: '{}', parent_id: 9 },
    ];
    const one = (id: number) => state.items.find(i => i.id === id)!;
    const cached = () => [...browser.memory.entries()].filter(([k]) => k.startsWith('lastboard-items')).map(([, v]) => JSON.parse(v) as Item[])[0];
    return { dashboardStore, state, one, cached, service: dashboardService as unknown as Service };
}

async function withService(name: keyof Service, fake: Service[keyof Service], run: () => Promise<void>) {
    const { dashboardService } = await import('../services/dashboardService');
    const service = dashboardService as unknown as Service;
    const original = service[name];
    service[name] = fake;
    try { await run(); } finally { service[name] = original; }
}

describe('a change that is not saved', () => {
    for (const [what, error, offline] of [
        ['the server refuses it', refused(), false],
        ['the server cannot be reached', unreachable(), true],
    ] as const) {
        test(`is undone, here and in the cache, and the caller is told: ${what}`, async () => {
            const { dashboardStore, state, one, cached } = await seeded();
            state.isOffline = !offline;
            await withService('updateItem', async () => { throw error; }, async () => {
                await expect(dashboardStore.updateItem({ id: 1, x: 5, content: note('after') })).rejects.toBe(error);
            });
            expect([one(1).x, one(1).content]).toEqual([1, note('before')]);
            expect(cached()?.find(i => i.id === 1)?.content).toBe(note('before'));
            expect(state.isOffline).toBe(offline);
        });
    }

    test('gets its section back when it was being taken out of it', async () => {
        const { dashboardStore, one } = await seeded();
        await withService('updateItem', async () => { throw refused(); }, async () => {
            await expect(dashboardStore.updateItem({ id: 2, x: 4, parent_id: undefined })).rejects.toThrow();
        });
        expect([one(2).parent_id, one(2).x]).toEqual([9, 1]);
    });

    test('loses a section it was being put into', async () => {
        const { dashboardStore, one } = await seeded();
        await withService('updateItem', async () => { throw refused(); }, async () => {
            await expect(dashboardStore.updateItem({ id: 1, parent_id: 3 })).rejects.toThrow();
        });
        expect('parent_id' in one(1)).toBe(false);
    });

    // Undoing the whole item would also undo what was saved while this one was on its way.
    test('undoes only what it changed, and nothing changed since', async () => {
        const { dashboardStore, one } = await seeded();
        let fail!: (e: Error) => void;
        await withService('updateItem', (item: unknown) => (item as Item).w ? Promise.resolve({}) : new Promise((_, reject) => { fail = reject; }), async () => {
            const first = dashboardStore.updateItem({ id: 1, x: 5, y: 6 });
            await dashboardStore.updateItem({ id: 1, w: 4, y: 8 });
            fail(refused());
            await expect(first).rejects.toThrow();
        });
        expect([one(1).x, one(1).y, one(1).w]).toEqual([1, 8, 4]);
    });

    test('tells those who watch the board, so the screen goes back too', async () => {
        const { dashboardStore } = await seeded();
        const seen: number[] = [];
        const stop = dashboardStore.subscribe(s => { seen.push(s.items.find(i => i.id === 1)?.x ?? 0); });
        await withService('updateItem', async () => { throw refused(); }, async () => {
            await expect(dashboardStore.updateItem({ id: 1, x: 5 })).rejects.toThrow();
        });
        stop();
        expect(seen.at(-1)).toBe(1);
    });

    test('a guarded save keeps nothing here either, and says why', async () => {
        for (const error of [refused(), unreachable()]) {
            const { dashboardStore, state, one } = await seeded();
            await withService('updateItemGuarded', async () => { throw error; }, async () => {
                await expect(dashboardStore.updateItemGuarded({ id: 1, content: note('after') }, { text: 'before' })).rejects.toBe(error);
            });
            expect(one(1).content).toBe(note('before'));
            expect(state.isOffline).toBe(error instanceof TypeError);
        }
    });

    test('a guarded save the server finds out of date is still an answer, not a failure', async () => {
        const { dashboardStore, one } = await seeded();
        await withService('updateItemGuarded', async () => { throw refused('error.conflict', 409); }, async () => {
            expect(await dashboardStore.updateItemGuarded({ id: 1, content: note('after') }, { text: 'old' })).toBe('conflict');
        });
        expect(one(1).content).toBe(note('before'));
    });

    test('an add says why it failed and adds nothing', async () => {
        for (const error of [refused('error.item_limit_reached', 429), unreachable()]) {
            const { dashboardStore, state } = await seeded();
            await withService('createItem', async () => { throw error; }, async () => {
                await expect(dashboardStore.addItem({ type: 'bookmark', w: 1, h: 1, content: '{}' } as never)).rejects.toBe(error);
            });
            expect(state.items.length).toBe(2);
            expect(state.isOffline).toBe(error instanceof TypeError);
        }
    });
});
