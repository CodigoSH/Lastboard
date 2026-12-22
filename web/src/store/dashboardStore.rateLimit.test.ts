import { afterAll, beforeAll, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// Reloading a few times in a row uses up what the server allows one address, and it
// answers 429. It is there and says so: the board waits for it, and is not marked offline.

let browser: StandIns;
beforeAll(() => { browser = install(); });
afterAll(() => { browser.restore(); });

test('a board asked for too fast is asked for again, not called offline', async () => {
    const { dashboardStore } = await import('./dashboardStore');
    const original = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = (async () => ++asked === 1
        ? new Response('error.rate_limited\n', { status: 429 })
        : new Response('[]', { status: 200 })) as unknown as typeof fetch;
    try {
        dashboardStore.setUserId(7);
        await dashboardStore.fetchItems();
        await browser.updateCheckDone();
        expect(asked).toBeGreaterThan(1);
        expect(dashboardStore.getState().isOffline).toBe(false);
    } finally {
        globalThis.fetch = original;
    }
});

test('a change refused for that is not sent again by itself', async () => {
    const { apiService } = await import('../services/apiService');
    const original = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = (async () => { asked++; return new Response('error.rate_limited\n', { status: 429 }); }) as unknown as typeof fetch;
    try {
        await expect(apiService.post('/api/x', {})).rejects.toThrow('error.rate_limited');
        expect(asked).toBe(1);
    } finally {
        globalThis.fetch = original;
    }
});

test('containers asked for too fast are asked for again; starting one is not', async () => {
    const { fetchContainers } = await import('../services/dockerShared');
    const { runAction } = await import('../services/dockerPage');
    const host = { id: 'h1', name: 'One' } as Parameters<typeof runAction>[0];
    const original = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = (async () => ++asked === 1
        ? new Response('error.rate_limited\n', { status: 429 })
        : new Response('[{"ID":"a"}]', { status: 200 })) as unknown as typeof fetch;
    try {
        expect(await fetchContainers(host)).toHaveLength(1);
        expect(asked).toBe(2);
        asked = 0;
        await runAction(host, 'a', 'start').catch(() => {});
        expect(asked).toBe(1);
    } finally {
        globalThis.fetch = original;
    }
});
