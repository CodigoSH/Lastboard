import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../testing/standIns';

// The server asks another service with the settings it has stored for a widget. The board shows a change
// before it is saved, so a widget that asks the server must not do it until the save has been answered:
// it would be told about the old address, and have no reason to ask again.

/** As much of an element as the two widgets use. */
class FakeElement {
    getRootNode() { return this; }
    isConnected = false;
    shadowRoot: any = null;
    attachShadow() {
        const body = { innerHTML: '', querySelector: () => null };
        this.shadowRoot = {
            adoptedStyleSheets: [], innerHTML: '', body,
            getElementById: () => null, querySelector: (s: string) => (s === '.root' ? body : null), querySelectorAll: () => [],
            addEventListener() {}, removeEventListener() {},
        };
        return this.shadowRoot;
    }
    closest() { return null; }
    getBoundingClientRect() { return { width: 216, height: 216 }; }
    addEventListener() {}
    removeEventListener() {}
    toggleAttribute() {}
    removeAttribute() {}
}

const NAMES = ['HTMLElement', 'customElements', 'ResizeObserver'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let browser: StandIns;
const tags = new Map<string, new () => any>();
let store: any;
let itemsBefore: unknown;
const widgets: any[] = [];

const settle = () => new Promise<void>(r => setTimeout(r, 20));

beforeAll(async () => {
    browser = install();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeElement);
    define('ResizeObserver', class { observe() {} disconnect() {} });
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./ApiWidget.ts?saved-${Math.random()}`);
    await import(`./TelemetryWidget.ts?saved-${Math.random()}`);
    ({ dashboardStore: store } = await import('../../store/dashboardStore'));
    itemsBefore = store.state.items;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});

/** Answers for the saves a test left waiting. One that failed half way must not hold up the next. */
const unfinished: Array<() => Promise<void>> = [];

afterEach(async () => {
    for (const widget of widgets.splice(0)) { widget.isConnected = false; widget.disconnectedCallback(); }
    for (const answer of unfinished.splice(0)) await answer();
    await settle();
    store.state.items = itemsBefore;
});

afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const ID = 52;
const OTHER = 53;

const api = (url: string) => ({
    widgetId: 'api', url, method: 'GET',
    mappings: [{ label: 'Name', path: 'name' }], refreshSec: 60,
});

const remote = (url: string) => ({ widgetId: 'telemetry', source: 'glances', url, interval: 60000 });

/** A server that reads the address it has stored, and keeps each save waiting until the test answers it. */
function server(content: { url: string }) {
    const state = {
        stored: content.url,
        /** The address the server used for each reading it was asked for. */
        read: [] as string[],
        /** What it was asked, in the page's words. */
        urls: [] as string[],
        saves: [] as Array<(status?: number) => Promise<void>>,
    };
    store.state.items = [
        { id: ID, type: 'widget', x: 1, y: 1, w: 2, h: 1, content: JSON.stringify(content) },
        { id: OTHER, type: 'widget', x: 4, y: 1, w: 2, h: 1, content: JSON.stringify({ widgetId: 'clock' }) },
    ];
    browser.setFetch(async (url, init) => {
        const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (String(url).includes('/api/dashboard/item/')) {
            const sent = JSON.parse(String(init?.body));
            const status = await new Promise<number>(resolve => {
                const answer = async (code = 200) => { resolve(code); await settle(); };
                state.saves.push(answer);
                unfinished.push(() => answer());
            });
            if (status !== 200) return json({}, status);
            if (sent.id === ID && sent.content) state.stored = JSON.parse(sent.content).url;
            return json({ message: 'ok' });
        }
        if (String(url).includes(`/api/widget/${ID}/`)) {
            state.read.push(state.stored);
            state.urls.push(String(url));
            return json({ ok: true, values: { name: `from ${state.stored}` }, stats: { cpu: 1 } });
        }
        return json([]);
    });
    return state;
}

/** Saving, the way a settings window does. Resolves with what the caller is told. */
function save(update: Record<string, unknown>): Promise<string> {
    return store.updateItem(update).then(() => 'saved', () => 'refused');
}

async function mount(tag: string) {
    const widget = new (tags.get(tag)!)();
    widget.attributeChangedCallback('item-id', '', String(ID));
    widget.isConnected = true;
    widgets.push(widget);
    widget.connectedCallback();
    await settle();
    return widget;
}

describe('the API widget after its settings change', () => {
    test('asks once the new settings are saved, and shows what the new address says', async () => {
        const s = server(api('http://old.test'));
        const widget = await mount('widget-api');
        const done = save({ id: ID, content: JSON.stringify(api('http://new.test')) });
        await settle();
        expect(s.read).toEqual(['http://old.test']);
        await s.saves[0]();
        expect(await done).toBe('saved');
        expect(s.read).toEqual(['http://old.test', 'http://new.test']);
        expect(widget.shadowRoot.body.innerHTML).toContain('from http://new.test');
    });

    test('does not ask again for settings that were not saved', async () => {
        const s = server(api('http://old.test'));
        const widget = await mount('widget-api');
        const done = save({ id: ID, content: JSON.stringify(api('http://new.test')) });
        await settle();
        await s.saves[0](403);
        expect(await done).toBe('refused');
        expect(s.read).toEqual(['http://old.test']);
        expect(widget.shadowRoot.body.innerHTML).toContain('from http://old.test');
    });

    test('waits for the last of two saves', async () => {
        const s = server(api('http://old.test'));
        await mount('widget-api');
        const first = save({ id: ID, content: JSON.stringify(api('http://first.test')) });
        const second = save({ id: ID, content: JSON.stringify(api('http://second.test')) });
        await settle();
        await s.saves[0]();
        expect(s.read).toEqual(['http://old.test']);
        await s.saves[1]();
        await Promise.all([first, second]);
        expect(s.read).toEqual(['http://old.test', 'http://second.test']);
    });

    test('says it is loading when it appears during a save, and asks when the save is done', async () => {
        const s = server(api('http://old.test'));
        const done = save({ id: ID, content: JSON.stringify(api('http://new.test')) });
        const widget = await mount('widget-api');
        expect(s.read).toEqual([]);
        expect(widget.shadowRoot.body.innerHTML).toContain('general.loading');
        await s.saves[0]();
        await done;
        expect(s.read).toEqual(['http://new.test']);
    });

    test('still asks when a save it appeared during is refused', async () => {
        const s = server(api('http://old.test'));
        const done = save({ id: ID, content: JSON.stringify(api('http://new.test')) });
        await mount('widget-api');
        await s.saves[0](403);
        await done;
        expect(s.read).toEqual(['http://old.test']);
    });

    test('does not wait for a save that only moves it', async () => {
        const s = server(api('http://old.test'));
        const done = save({ id: ID, x: 6 });
        await mount('widget-api');
        expect(s.read).toEqual(['http://old.test']);
        await s.saves[0]();
        await done;
        expect(s.read).toEqual(['http://old.test']);
    });

    test('does not wait for another item to be saved', async () => {
        const s = server(api('http://old.test'));
        const done = save({ id: OTHER, content: JSON.stringify({ widgetId: 'clock', city: 'Lugo' }) });
        await mount('widget-api');
        expect(s.read).toEqual(['http://old.test']);
        await s.saves[0]();
        await done;
    });
});

describe('Server Health of another server after its settings change', () => {
    test('asks once the new settings are saved', async () => {
        const s = server(remote('http://old.test'));
        await mount('widget-telemetry');
        const done = save({ id: ID, content: JSON.stringify(remote('http://new.test')) });
        await settle();
        expect(s.read).toEqual(['http://old.test']);
        await s.saves[0]();
        await done;
        expect(s.read).toEqual(['http://old.test', 'http://new.test']);
    });

    test('asks for the last hour when its size shows it, and not when its owner does not', async () => {
        const s = server(remote('http://old.test'));
        await mount('widget-telemetry');
        // The panel's foot says how long it has been up and how loaded it is.
        expect(s.urls[0]).toEndWith('/remote-stats?want=uptime,load,disk&history=1');
        const done = save({ id: ID, content: JSON.stringify({ ...remote('http://old.test'), metrics: ['cpu'], show: { history: false } }) });
        await s.saves[0]();
        await done;
        expect(s.urls[1]).toEndWith('/remote-stats?want=uptime,load,disk');
    });

    test('goes on as it was when the new settings are not saved', async () => {
        const s = server(remote('http://old.test'));
        await mount('widget-telemetry');
        const done = save({ id: ID, content: JSON.stringify(remote('http://new.test')) });
        await settle();
        await s.saves[0](403);
        await done;
        expect(s.read).toEqual(['http://old.test']);
    });
});
