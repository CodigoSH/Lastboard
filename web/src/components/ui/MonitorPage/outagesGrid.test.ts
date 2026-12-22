import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { monitorPageBench, MonitorPageBench } from '../../../testing/monitorPage';
import { forgetReadings } from '../../../services/infraReadings';

// What is chosen in the grid of outages: it is let go by pressing it again, and does not outlive what it names.

let bench: MonitorPageBench;
const pages: any[] = [];

beforeAll(async () => { bench = await monitorPageBench(); });
afterEach(() => { for (const page of pages.splice(0)) page.close(); forgetReadings(); });
afterAll(() => bench.restore());

const settle = () => new Promise<void>(r => setTimeout(r, 20));
const HOUR = 3600000;

/** The outages tab of two services: one that fell two days ago, and one that is down now. */
async function grid() {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    bench.browser.setFetch(async (url) => {
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
        if (url.includes('/api/monitor/overview')) {
            return json([{ item_id: 1, name: 'plex', board: 'Media', status: 'up' }, { item_id: 2, name: 'immich', board: 'Photos', status: 'down' }]);
        }
        if (url.includes('/api/monitor/incidents')) {
            return json({ incidents: [
                { item_id: 1, name: 'plex', start: iso(now - 48 * HOUR), end: iso(now - 47 * HOUR), duration_sec: 3600, status_code: 0 },
                { item_id: 2, name: 'immich', start: iso(now - HOUR / 60), end: null, duration_sec: 60, status_code: 0 },
            ] });
        }
        return json({});
    });
    const page = new bench.Page();
    pages.push(page);
    page.build();
    await page.open({ tab: 'outages' });
    await settle();
    /** Presses what carries this attribute, as the page hears it. */
    const press = (key: string, value: string) => page.onClick({
        target: { id: '', closest: (q: string) => (q.includes(`[data-${key}]`) ? { dataset: { [key]: value }, closest: () => null } : null) },
    });
    return { page, press, body: () => page.shadowRoot.getElementById('body').html as string };
}

describe('what is chosen in the outages grid', () => {
    test('a service is chosen, and pressing it again goes back to the summary', async () => {
        const g = await grid();
        expect(g.body()).toContain('data-osvc="1" aria-pressed="false"');
        g.press('osvc', '1');
        expect(g.page.pick).toEqual({ id: 1, at: null });
        expect(g.body()).toContain('data-osvc="1" aria-pressed="true"');
        g.press('osvc', '1');
        expect(g.page.pick).toEqual({ id: null, at: null });
    });

    test('a cell is a service and a day; another range keeps the service and not the day', async () => {
        const g = await grid();
        const today = new Date().setHours(0, 0, 0, 0);
        g.press('ocell', `2|${today}`);
        expect(g.page.pick).toEqual({ id: 2, at: today });
        g.press('orange', '24 h');
        expect(g.page.pick).toEqual({ id: 2, at: null });
    });

    test('a service the filter or the board leaves out is no longer chosen', async () => {
        const g = await grid();
        g.press('osvc', '1');
        g.press('ofilter', 'ongoing');
        expect(g.page.pick).toEqual({ id: null, at: null });
        g.press('osvc', '2');
        g.press('hostf', 'Media');
        expect(g.page.pick).toEqual({ id: null, at: null });
    });
});
