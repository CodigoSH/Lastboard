import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../testing/standIns';

// The API widget asks the server once when it appears, and again only when something that goes into
// the request changes. A title is not a reason to ask again.

/** As much of an element as the widget uses: a shadow root it writes its content into. */
class FakeElement {
    shadowRoot: any = null;
    attachShadow() {
        this.shadowRoot = { adoptedStyleSheets: [], innerHTML: '' };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let browser: StandIns;
let Widget: new () => any;
let store: any;
let itemsBefore: unknown;
const widgets: any[] = [];

const settle = () => new Promise<void>(r => setTimeout(r, 20));

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeElement);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./ApiWidget.ts?fetches-${Math.random()}`);
    Widget = tags.get('widget-api')!;
    ({ dashboardStore: store } = await import('../../store/dashboardStore'));
    itemsBefore = store.state.items;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});

afterEach(async () => {
    for (const widget of widgets.splice(0)) widget.disconnectedCallback();
    await settle();
    store.state.items = itemsBefore;
});

afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const ID = 41;

const CONFIG = {
    widgetId: 'api',
    title: 'Queue',
    url: 'http://service.test/api',
    method: 'GET',
    headers: { 'X-Kind': 'json' },
    mappings: [{ label: 'Total', path: 'total' }],
    refreshSec: 60,
};

/** The paths of every request the widget made. */
function server() {
    const asked: string[][] = [];
    browser.setFetch(async (url, init) => {
        if (String(url).includes(`/api/widget/${ID}/api-fetch`)) asked.push(JSON.parse(String(init?.body)).paths);
        return new Response(JSON.stringify({ ok: true, values: { total: 7 } }), { status: 200 });
    });
    return asked;
}

function setItem(content: object | null) {
    store.state.items = content ? [{ id: ID, type: 'widget', content: JSON.stringify(content) }] : [];
}

/** The store telling whoever listens that the item is now this. */
async function change(content: object) {
    setItem(content);
    store.notify();
    await settle();
}

async function mount() {
    const widget = new Widget();
    widget.attributeChangedCallback('item-id', '', String(ID));
    widgets.push(widget);
    widget.connectedCallback();
    await settle();
    return widget;
}

describe('the API widget asks once for what it shows', () => {
    test('one request when it appears', async () => {
        const asked = server();
        setItem(CONFIG);
        const widget = await mount();
        expect(asked).toEqual([['total']]);
        expect(widget.shadowRoot.innerHTML).toContain('>7<');
    });

    test('one request when it appears with headers whose values the server keeps', async () => {
        const asked = server();
        setItem({ ...CONFIG, secret_headers: ['X-Api-Key'] });
        await mount();
        expect(asked).toEqual([['total']]);
    });

    test('one request when its item reaches the store after it does', async () => {
        const asked = server();
        setItem(null);
        await mount();
        expect(asked).toEqual([]);
        await change(CONFIG);
        expect(asked).toEqual([['total']]);
    });

    test('no request for what only changes how it looks, or changes nothing', async () => {
        const asked = server();
        setItem(CONFIG);
        await mount();
        await change(CONFIG);
        await change({ ...CONFIG, title: 'Downloads' });
        expect(asked).toHaveLength(1);
    });

    const CHANGES: Array<[string, object]> = [
        ['the address', { url: 'http://service.test/other' }],
        ['the method', { method: 'POST' }],
        ['a header', { headers: { 'X-Kind': 'text' } }],
        ['the headers the server keeps', { secret_headers: ['X-Api-Key'] }],
        ['the list it reads', { arrayPath: 'records' }],
        ['a field', { mappings: [{ label: 'Left', path: 'left' }] }],
        ['how often it asks', { refreshSec: 300 }],
    ];

    for (const [name, patch] of CHANGES) {
        test(`one more request when ${name} changes`, async () => {
            const asked = server();
            setItem(CONFIG);
            await mount();
            const first = asked.length;
            await change({ ...CONFIG, ...patch });
            expect(asked.length - first).toBe(1);
        });
    }
});
