import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { monitorPageBench, MonitorPageBench } from '../../../testing/monitorPage';
import { forgetReadings, holdReading } from '../../../services/infraReadings';
import { HELD_MS } from '../../../services/monitorPage';

// A refresh that fails leaves the last services on screen. The page and its side panel have to say that what
// they show was not read now, and when it was.

let bench: MonitorPageBench;
const pages: any[] = [];

beforeAll(async () => { bench = await monitorPageBench(); });
afterEach(() => {
    for (const page of pages.splice(0)) page.close();
    forgetReadings();
});
afterAll(() => bench.restore());

const ROW = { item_id: 1, name: 'plex', status: 'up', uptime_pct: 100, url: 'plex.lan', board: '' };
const settle = () => new Promise<void>(r => setTimeout(r, 20));
const at = (iso: string) => spyOn(Date, 'now').mockReturnValue(Date.parse(iso));

/** A page and a server that answers the services, or nothing at all. */
function monitor() {
    const server = { down: false };
    bench.browser.setFetch(async (url) => {
        if (server.down) throw new TypeError('network down');
        if (url.includes('/api/monitor/overview')) return new Response(JSON.stringify([ROW]), { status: 200 });
        return new Response('{}', { status: 200 });
    });
    const page = new bench.Page();
    pages.push(page);
    page.build();
    const part = (id: string) => page.shadowRoot.getElementById(id);
    const html = (id: string): string => part(id)?.html ?? '';
    return {
        page, server, part, html,
        async open(target?: object) { await page.open(target); await settle(); },
        async refresh() { await page.load(); await settle(); },
        notices: () => [html('stale'), html('dr-stale')],
        said(when: string) {
            // The time as the page writes any other, inside the sentence that says it is old.
            const time = page.fmt.date(when);
            return `monitorpage.stale ${JSON.stringify({ time })}`.replaceAll('"', '&quot;');
        },
    };
}

describe('with nothing being watched', () => {
    test('the page says how to start, and its tab carries no count of things to look at', async () => {
        const { page, html, open } = monitor();
        bench.browser.setFetch(async (url) => new Response(url.includes('/api/monitor/overview') ? '[]' : '{}', { status: 200 }));
        await open();
        expect(html('body')).toContain('monitor.overview_empty_hint');
        page.setup = { mode: 'off' };
        page.paintTabs();
        expect(html('tabs')).toContain('infra.tab_overview');
        expect(html('tabs')).not.toContain('n--bad');
    });
});

describe('a refresh that fails', () => {
    test('says that what is on screen was read before, and when', async () => {
        const m = monitor();
        const clock = at('2026-03-04T10:00:00Z');
        await m.open();
        clock.mockReturnValue(Date.parse('2026-03-04T11:30:00Z'));
        m.server.down = true;
        await m.refresh();
        for (const notice of m.notices()) {
            expect(notice).toContain(m.said('2026-03-04T10:00:00Z'));
            expect(notice).toContain('role="alert"');
        }
        // The services stay: the overview still counts the one it had.
        expect(m.html('body')).toContain('<span class="fig__l" title="monitorpage.answering">monitorpage.answering</span>\n        <div class="fig__v"><b>1');
        clock.mockRestore();
    });

    test('stops saying it once a refresh gets through', async () => {
        const m = monitor();
        await m.open();
        m.server.down = true;
        await m.refresh();
        m.server.down = false;
        await m.refresh();
        expect(m.notices()).toEqual(['', '']);
    });

    test('that fails again does not announce the same thing again', async () => {
        const m = monitor();
        await m.open();
        m.server.down = true;
        await m.refresh();
        const writes = () => [m.part('stale').writes, m.part('dr-stale').writes];
        const first = writes();
        await m.refresh();
        expect(writes()).toEqual(first);
    });

    test('is still said after the page is written anew, as on a change of language', async () => {
        const m = monitor();
        await m.open();
        m.server.down = true;
        await m.refresh();
        m.page.build();
        m.page.paintAll(true);
        for (const notice of m.notices()) expect(notice).toContain('monitorpage.stale');
    });

    test('is said in the side panel opened alone over the board', async () => {
        const m = monitor();
        holdReading('monitor', [ROW]);
        m.server.down = true;
        await m.open({ panel: true, sel: '1' });
        expect(m.html('dr-stale')).toContain('monitorpage.stale');
    });

    test('with only what a tile read long ago to show, gives the time of that reading', async () => {
        const m = monitor();
        const read = Date.parse('2026-03-04T08:00:00Z');
        // Opened half a minute after the tile read.
        const clock = at('2026-03-04T08:00:30Z');
        holdReading('monitor', [ROW], read);
        // The page takes a tile's reading while it is recent, and keeps it from then on.
        m.server.down = true;
        await m.open();
        clock.mockReturnValue(read + HELD_MS * 3);
        await m.open();
        expect(m.html('stale')).toContain(m.said('2026-03-04T08:00:00Z'));
        clock.mockRestore();
    });

    test('with nothing ever read, shows the error alone', async () => {
        const m = monitor();
        m.server.down = true;
        await m.open();
        expect(m.html('body')).toContain('docker.connection_error');
        expect(m.notices()).toEqual(['', '']);
    });
});

describe('a page whose reads get through', () => {
    test('says nothing about old data', async () => {
        const m = monitor();
        await m.open();
        await m.refresh();
        expect(m.notices()).toEqual(['', '']);
    });
});

describe('a page opened again while its reading is old', () => {
    test('waits for the new one without a notice over its "Loading"', async () => {
        const m = monitor();
        const clock = at('2026-03-04T10:00:00Z');
        await m.open();
        m.server.down = true;
        await m.refresh();
        m.page.close();
        clock.mockReturnValue(Date.parse('2026-03-04T10:00:00Z') + HELD_MS * 3);
        bench.browser.setFetch(() => new Promise<Response>(() => {}));
        void m.page.open();
        expect(m.html('body')).toContain('general.loading');
        expect(m.notices()).toEqual(['', '']);
        // The reading that never answers is not left in the way of the next test.
        m.page.loading = false;
        clock.mockRestore();
    });
});
