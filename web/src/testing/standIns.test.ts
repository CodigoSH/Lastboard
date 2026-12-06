import { describe, expect, test } from 'bun:test';
import { install } from './standIns';

// The stores ask for a release two seconds after they start. A test that imports one has to see that
// check run while the stand-ins are in place, and must not sit two real seconds waiting for it.

describe('the stand-ins and the update check a store schedules on import', () => {
    test('a two second timer set while they are in place has run once updateCheckDone returns', async () => {
        const realSetTimeout = globalThis.setTimeout;
        const browser = install();
        try {
            let ran = false;
            setTimeout(async () => { await new Promise(r => setTimeout(r, 30)); ran = true; }, 2000);
            const started = Date.now();
            await browser.updateCheckDone();
            expect(ran).toBe(true);
            expect(Date.now() - started).toBeLessThan(500);
        } finally {
            browser.restore();
        }
        expect(globalThis.setTimeout).toBe(realSetTimeout);
    });

    test('every other delay is left as it was asked for', async () => {
        const browser = install();
        try {
            let ran = false;
            setTimeout(() => { ran = true; }, 300);
            await browser.updateCheckDone();
            expect(ran).toBe(false);
            await new Promise(r => setTimeout(r, 350));
            expect(ran).toBe(true);
        } finally {
            browser.restore();
        }
    });

    test('with nothing scheduled there is nothing to wait for', async () => {
        const browser = install();
        try {
            const started = Date.now();
            await browser.updateCheckDone();
            expect(Date.now() - started).toBeLessThan(200);
        } finally {
            browser.restore();
        }
    });
});
