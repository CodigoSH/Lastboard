import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { monitorPageBench, MonitorPageBench } from '../../../testing/monitorPage';
import { forgetReadings } from '../../../services/infraReadings';
import { OUTAGES_CALM_MS, OUTAGES_DOWN_MS } from '../../../services/monitorPage';

// The side panel lists a service's outages over everything that is kept, whatever range its chart is on. That
// list is read apart, and it has to grow old as the outages of the page do.

let bench: MonitorPageBench;
let clock: Mock<() => number>;
const pages: any[] = [];
const START = Date.parse('2026-03-04T10:00:00Z');

beforeAll(async () => { bench = await monitorPageBench(); });
afterEach(() => {
    for (const page of pages.splice(0)) page.close();
    forgetReadings();
    clock?.mockRestore();
});
afterAll(() => bench.restore());

const settle = () => new Promise<void>(r => setTimeout(r, 20));
const outage = (n: number) => ({ start: `2026-03-0${n}T01:00:00Z`, end: `2026-03-0${n}T02:00:00Z`, duration_sec: 3600, status_code: 503 });
const LATENCY = [{ at: '2026-03-04T08:00:00Z', mean_ms: 10 }, { at: '2026-03-04T09:00:00Z', mean_ms: 20 }];

/** A page with one service, and a server whose outages over the 30 days are as many as `outages` says. */
function monitor() {
    clock = spyOn(Date, 'now').mockReturnValue(START);
    const server = {
        outages: 1,
        dayOutages: 0,
        down: false,
        /** The history fails, and the rest answers. */
        refuses: false,
        /** The reads of the 30 days asked while `holding` wait here to be answered. */
        holding: false,
        waiting: [] as Array<() => void>,
        /** How many times the 30 days were asked. */
        asked: 0,
    };
    bench.browser.setFetch(async (url) => {
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
        if (url.includes('/api/monitor/overview')) {
            return json([{
                item_id: 1, name: 'plex', url: 'plex.lan', board: '', uptime_pct: 100,
                status: server.down ? 'down' : 'up', down_since: server.down ? '2026-03-04T09:59:00Z' : '',
            }]);
        }
        const range = /\/api\/monitor\/history\?item_id=1&range=(\w+)/.exec(url)?.[1];
        if (!range) return json({});
        // A page that asked without end would starve the timers: past a point it gets no answer, so the test fails.
        if (range === '30d' && ++server.asked > 20) return new Promise<Response>(() => {});
        if (server.refuses) return new Response('{}', { status: 502 });
        // The day has no outages unless a test gives it some: what the panel counts is then the 30 days'.
        const count = range === '30d' ? server.outages : server.dayOutages;
        // What it answers is what there was when it was asked.
        const answer = json({
            checks: [], latency: LATENCY, total: 40, lite: true,
            incidents: Array.from({ length: count }, (_, i) => outage(i + 1)),
        });
        if (range === '30d' && server.holding) await new Promise<void>(r => server.waiting.push(r));
        return answer;
    });
    const page = new bench.Page();
    pages.push(page);
    page.build();
    const html = (id: string): string => page.shadowRoot.getElementById(id)?.html ?? '';
    const m = {
        page, server, html,
        /** How many outages the panel's tab counts; 0 when it shows no number. */
        counted: () => Number(/data-tab="outages"[^>]*>[^<]*<span class="n[^"]*">(\d+)/.exec(html('dr-tabs'))?.[1] ?? 0),
        async open() { await page.open(); await settle(); page.choose(1); await settle(); },
        async tab(name: string) { page.setDrawerTab(name); await settle(); },
        async range(label: string) {
            page.onClick({ target: { id: '', closest: (s: string) => (s === '[data-range]' ? { dataset: { range: label } } : null) } });
            await settle();
        },
        /** The page's own refresh, this long after it was opened. */
        async refreshAt(ms: number) { clock.mockReturnValue(START + ms); await page.load(); await settle(); },
        async arrive() { for (const answer of server.waiting.splice(0)) answer(); await settle(); },
    };
    return m;
}

describe('the outages the side panel lists', () => {
    test('are not asked for until their tab is opened', async () => {
        const m = monitor();
        await m.open();
        await m.refreshAt(OUTAGES_CALM_MS * 2);
        expect(m.server.asked).toBe(0);
    });

    test('are not read again by every refresh', async () => {
        const m = monitor();
        await m.open();
        await m.tab('outages');
        await m.refreshAt(30_000);
        await m.refreshAt(OUTAGES_CALM_MS - 1);
        expect(m.server.asked).toBe(1);
        expect(m.counted()).toBe(1);
    });

    test('are read again once they are old', async () => {
        const m = monitor();
        await m.open();
        await m.tab('outages');
        m.server.outages = 2;
        await m.refreshAt(OUTAGES_CALM_MS);
        expect(m.server.asked).toBe(2);
        expect(m.counted()).toBe(2);
    });

    test('are read again as soon as the service falls', async () => {
        const m = monitor();
        await m.open();
        await m.tab('outages');
        Object.assign(m.server, { down: true, outages: 2 });
        await m.refreshAt(30_000);
        expect(m.counted()).toBe(2);
    });

    test('are read sooner while the service is down, as their length grows', async () => {
        const m = monitor();
        m.server.down = true;
        await m.open();
        await m.tab('outages');
        await m.refreshAt(OUTAGES_DOWN_MS - 1);
        expect(m.server.asked).toBe(1);
        await m.refreshAt(OUTAGES_DOWN_MS);
        expect(m.server.asked).toBe(2);
    });

    test('keep their count up to date from another tab, once read', async () => {
        const m = monitor();
        await m.open();
        await m.tab('outages');
        await m.tab('summary');
        Object.assign(m.server, { down: true, outages: 2 });
        await m.refreshAt(30_000);
        expect(m.counted()).toBe(2);
    });

    test('stay as they were when reading them again fails, and are asked for by the next refresh', async () => {
        const m = monitor();
        await m.open();
        await m.tab('outages');
        m.server.refuses = true;
        await m.refreshAt(OUTAGES_CALM_MS);
        expect(m.counted()).toBe(1);
        Object.assign(m.server, { refuses: false, outages: 2 });
        await m.refreshAt(OUTAGES_CALM_MS + 30_000);
        expect(m.counted()).toBe(2);
    });

    test('are asked for once while the answer is on its way', async () => {
        const m = monitor();
        await m.open();
        m.server.holding = true;
        await m.tab('outages');
        await m.tab('summary');
        await m.tab('outages');
        await m.refreshAt(30_000);
        expect(m.server.asked).toBe(1);
        await m.arrive();
        expect(m.counted()).toBe(1);
    });

    test('are those of the range on hand until they arrive, in the window too, and the tab has no number yet', async () => {
        const m = monitor();
        m.server.dayOutages = 2;
        await m.open();
        m.server.holding = true;
        await m.tab('outages');
        // Two in the day are not all there are: a number that then changed would have been wrong.
        expect(m.counted()).toBe(0);
        expect(m.html('dr-body').match(/class="row"/g)?.length).toBe(2);
        m.page.openModal('all-panel-outages');
        expect(m.html('mdl-t')).toContain('<span class="mdl__n">2</span>');
    });

    test('that cannot be read are not asked for over and over', async () => {
        const m = monitor();
        await m.open();
        m.server.refuses = true;
        await m.tab('outages');
        expect(m.server.asked).toBe(1);
    });

    test('arriving late, leave the chart of the 30 days as it is', async () => {
        const m = monitor();
        await m.open();
        m.server.holding = true;
        await m.tab('outages');
        m.server.holding = false;
        await m.tab('summary');
        await m.range('30 d');
        expect(m.html('dr-body')).toContain('data-chart="service"');
        await m.arrive();
        m.page.paintAll();
        expect(m.html('dr-body')).toContain('data-chart="service"');
    });

    test('are brought up to date by a read of the 30 days for the chart', async () => {
        const m = monitor();
        await m.open();
        await m.tab('outages');
        await m.tab('summary');
        m.server.outages = 3;
        await m.range('30 d');
        expect(m.counted()).toBe(3);
        await m.range('24 h');
        expect(m.counted()).toBe(3);
    });

    test('are read anew by the refresh button', async () => {
        const m = monitor();
        await m.open();
        await m.tab('outages');
        m.server.outages = 2;
        await m.page.load(true);
        await settle();
        expect(m.counted()).toBe(2);
    });

    test('reach the window that lists them all', async () => {
        const m = monitor();
        await m.open();
        m.server.holding = true;
        await m.tab('outages');
        m.page.openModal('all-panel-outages');
        await m.arrive();
        expect(m.html('mdl-t')).toContain('<span class="mdl__n">1</span>');
    });
});
