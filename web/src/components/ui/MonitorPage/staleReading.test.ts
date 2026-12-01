import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { forgetReadings, holdReading } from '../../../services/infraReadings';
import { HELD_MS } from '../../../services/monitorPage';

// A refresh that fails leaves the last services on screen. The page and its side panel have to say that what
// they show was not read now, and when it was.

/** The page's shadow root: an element for each id of the markup last written to it, each keeping what is written in it. */
class FakeHost {
    shadowRoot: any = null;
    attributes_ = new Set<string>();
    parts = new Map<string, { writes: number; html: string }>();
    setAttribute(name: string) { this.attributes_.add(name); }
    removeAttribute(name: string) { this.attributes_.delete(name); }
    hasAttribute(name: string) { return this.attributes_.has(name); }
    toggleAttribute(name: string, on: boolean) { if (on) this.setAttribute(name); else this.removeAttribute(name); }
    attachShadow() {
        const host = this;
        let markup = '';
        const part = () => {
            const el = {
                writes: 0, html: '', scrollTop: 0, firstChild: null,
                set innerHTML(v: string) { el.writes++; el.html = v; },
                get innerHTML() { return el.html; },
                classList: { add() {}, remove() {}, toggle() {} },
                querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, setAttribute() {},
                contains: () => false,
            };
            return el;
        };
        this.shadowRoot = {
            adoptedStyleSheets: [], activeElement: null,
            set innerHTML(v: string) { markup = v; host.parts.clear(); },
            addEventListener() {}, removeEventListener() {},
            getElementById: (id: string) => {
                if (!markup.includes(`id="${id}"`)) return null;
                if (!host.parts.has(id)) host.parts.set(id, part());
                return host.parts.get(id);
            },
            querySelector: () => null, querySelectorAll: () => [],
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements', 'history'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
let browser: StandIns;
let Page: new () => any;
let i18n: any;
const pages: any[] = [];

beforeAll(async () => {
    browser = install();
    Object.assign((globalThis as any).location, { pathname: '/', search: '', hash: '' });
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeHost);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    define('history', { pushState() {}, replaceState() {}, go() {}, back() {} });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./MonitorPage.ts?stale-${Math.random()}`);
    Page = tags.get('monitor-page')!;
    ({ i18n } = await import('../../../services/i18n'));
    // The store schedules an update check two seconds on; it has to run while the stand-ins are in place.
    await new Promise(r => setTimeout(r, 2100));
    // What is said and with what, whatever the dictionary holds.
    i18n.t = (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key);
});
afterEach(() => {
    for (const page of pages.splice(0)) page.close();
    forgetReadings();
});
afterAll(() => {
    // The stub was set on the translator itself, over the class's own method.
    delete i18n.t;
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const ROW = { item_id: 1, name: 'plex', status: 'up', uptime_pct: 100, url: 'plex.lan', board: '' };
const settle = () => new Promise<void>(r => setTimeout(r, 20));
const at = (iso: string) => spyOn(Date, 'now').mockReturnValue(Date.parse(iso));

/** A page and a server that answers the services, or nothing at all. */
function monitor() {
    const server = { down: false };
    browser.setFetch(async (url) => {
        if (server.down) throw new TypeError('network down');
        if (url.includes('/api/monitor/overview')) return new Response(JSON.stringify([ROW]), { status: 200 });
        return new Response('{}', { status: 200 });
    });
    const page = new Page();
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
        expect(m.html('body')).toContain('infra.filter_up: 1');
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
        browser.setFetch(() => new Promise<Response>(() => {}));
        void m.page.open();
        expect(m.html('body')).toContain('general.loading');
        expect(m.notices()).toEqual(['', '']);
        // The reading that never answers is not left in the way of the next test.
        m.page.loading = false;
        clock.mockRestore();
    });
});
