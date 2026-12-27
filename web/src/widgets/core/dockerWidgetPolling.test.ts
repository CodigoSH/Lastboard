import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../testing/standIns';
import { eventBus, EVENTS } from '../../services/EventBus';

// The Docker widget asks for CPU and memory every four seconds. That has to be one poll while the widget is on
// the board, and none once it has left, whatever was still on its way when it left.

const EVERY_MS = 4000;

/** As much of an element as the widget uses: a shadow root with the one part it writes. */
class FakeElement {
    getRootNode() { return this; }
    isConnected = false;
    closest() { return null; }
    toggleAttribute() {}
    shadowRoot: any = null;
    attachShadow() {
        const body = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
        this.shadowRoot = {
            adoptedStyleSheets: [], innerHTML: '',
            querySelector: (s: string) => (s === '.root' ? body : null),
            addEventListener() {}, removeEventListener() {},
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements', 'ResizeObserver'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

let browser: StandIns;
let Widget: new () => any;
/** What the services keep between two widgets, dropped after each test. */
let forget: () => void;
const widgets: any[] = [];

/** The four second timers that are waiting to fire. The test fires them, so none takes four seconds. */
const polls = new Map<object, () => unknown>();

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeElement);
    define('ResizeObserver', class { observe() {} disconnect() {} });
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./DockerWidget.ts?polling-${Math.random()}`);
    Widget = tags.get('widget-docker')!;
    const { forgetDockerSettings } = await import('../../services/dockerHosts');
    const { forgetReadings } = await import('../../services/infraReadings');
    forget = () => { forgetDockerSettings(); forgetReadings(); };
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    globalThis.setTimeout = ((fn: () => unknown, ms?: number, ...rest: unknown[]) => {
        if (ms !== EVERY_MS) return realSetTimeout(fn, ms, ...rest);
        const handle = {};
        polls.set(handle, fn);
        return handle;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((handle: any) => {
        if (!polls.delete(handle)) realClearTimeout(handle);
    }) as typeof clearTimeout;
});

afterEach(async () => {
    for (const widget of widgets.splice(0)) remove(widget);
    await settle();
    polls.clear();
    forget();
});

afterAll(() => {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const settle = () => new Promise<void>(r => realSetTimeout(r, 20));

const HOST = { id: 'h1', name: 'nas', type: 'local', url: '', enabled: true, has_token: false, usable: true };
const CONTAINER = { ID: 'c1', Name: 'plex', Image: 'plex', State: 'Up 2 hours', Status: 'running', Created: 0, Ports: [] };

type Call = 'settings' | 'containers' | 'stats';

/** A server with one host and one running container, which can keep any of its answers waiting. */
function server() {
    const state = {
        /** The calls that wait to be answered until `answer()`. */
        held: new Set<Call>(),
        waiting: [] as Array<() => void>,
        asked: { settings: 0, containers: 0, stats: 0, size: 0 },
        hosts: [HOST],
        stats: {} as Record<string, unknown>,
        /** The numbers are refused. */
        noStats: { is: false },
    };
    browser.setFetch(async (url) => {
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
        const wait = async (call: Call) => {
            state.asked[call]++;
            if (state.held.has(call)) await new Promise<void>(r => state.waiting.push(r));
        };
        if (url.includes('/api/docker/settings')) {
            await wait('settings');
            return json({ enabled: true, admin: true, icons: {}, hosts: [...state.hosts] });
        }
        if (url.includes('/api/docker/containers')) { await wait('containers'); return json([CONTAINER]); }
        if (url.includes('/api/docker/stats')) { await wait('stats'); return state.noStats.is ? new Response('', { status: 502 }) : json(state.stats); }
        if (url.includes('/api/docker/host-size')) { state.asked.size++; return json({ cores: 4, mem_total: 1024 }); }
        return json([]);
    });
    return {
        ...state,
        async answer() {
            state.held.clear();
            for (const go of state.waiting.splice(0)) go();
            await settle();
        },
    };
}

function widget() {
    const el = new Widget();
    widgets.push(el);
    return el;
}
function put(el: any) { el.isConnected = true; el.connectedCallback(); }
function remove(el: any) {
    if (!el.isConnected) return;
    el.isConnected = false;
    el.disconnectedCallback();
}
/** Lets four seconds pass: every poll that was waiting runs. */
async function fourSecondsOn() {
    const due = [...polls.values()];
    polls.clear();
    for (const run of due) void run();
    await settle();
}

describe('a Docker widget on the board', () => {
    test('asks for the numbers once and again every four seconds', async () => {
        const s = server();
        put(widget());
        await settle();
        expect(s.asked.stats).toBe(1);
        expect(polls.size).toBe(1);
        await fourSecondsOn();
        expect(s.asked.stats).toBe(2);
        expect(polls.size).toBe(1);
    });

    test('keeps one poll when the list is read again while the numbers are on their way', async () => {
        const s = server();
        s.held.add('stats');
        put(widget());
        await settle();
        eventBus.emit(EVENTS.DOCKER_CHANGED);
        await settle();
        await s.answer();
        expect(polls.size).toBe(1);
        const asked = s.asked.stats;
        await fourSecondsOn();
        expect(s.asked.stats).toBe(asked + 1);
    });

    test('moved on the board keeps one poll', async () => {
        const s = server();
        const el = widget();
        s.held.add('containers');
        put(el);
        await settle();
        remove(el);
        put(el);
        await settle();
        await s.answer();
        expect(polls.size).toBe(1);
        expect(s.asked.stats).toBeGreaterThan(0);
    });
});

describe('what a Docker widget shows', () => {
    test('no number, rather than an old one, when the numbers cannot be read', async () => {
        const s = server();
        s.stats.c1 = { CPUPercent: 3, MemUsed: 5 };
        const el = widget();
        put(el);
        await settle();
        expect(el._stats.has('c1')).toBe(true);
        s.noStats.is = true;
        await fourSecondsOn();
        expect(el._stats.has('c1')).toBe(false);
    });

    test('not the server just taken away, though its answer comes last', async () => {
        const s = server();
        const el = widget();
        s.held.add('containers');
        put(el);
        await settle();
        s.held.clear();
        s.hosts.length = 0;
        forget();
        eventBus.emit(EVENTS.DOCKER_CHANGED);
        await settle();
        await s.answer();
        expect(el._byHost).toEqual([]);
    });
});

describe('a Docker widget that has left the board', () => {
    test('asks for nothing more when it left while the hosts were on their way', async () => {
        const s = server();
        s.held.add('settings');
        const el = widget();
        put(el);
        await settle();
        remove(el);
        await s.answer();
        expect(s.asked.containers).toBe(0);
        expect(s.asked.stats).toBe(0);
        expect(polls.size).toBe(0);
    });

    test('asks for nothing more when it left while the containers were on their way', async () => {
        const s = server();
        s.held.add('containers');
        const el = widget();
        put(el);
        await settle();
        remove(el);
        await s.answer();
        expect(s.asked.stats).toBe(0);
        expect(s.asked.size).toBe(0);
        expect(polls.size).toBe(0);
    });

    test('does not poll again when it left while the numbers were on their way', async () => {
        const s = server();
        s.held.add('stats');
        const el = widget();
        put(el);
        await settle();
        remove(el);
        await s.answer();
        expect(polls.size).toBe(0);
    });

    test('stops the poll it had', async () => {
        server();
        const el = widget();
        put(el);
        await settle();
        remove(el);
        expect(polls.size).toBe(0);
    });

    test('never polls when it was given its content and not put on the board', async () => {
        const s = server();
        widget().attributeChangedCallback('content', null, JSON.stringify({ widgetId: 'docker', hostIds: ['h1'] }));
        await settle();
        expect(s.asked.stats).toBe(0);
        expect(polls.size).toBe(0);
    });
});
