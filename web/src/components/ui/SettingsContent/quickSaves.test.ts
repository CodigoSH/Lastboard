import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { splitPath } from './pagePath';

// The monitoring settings and the alert channels are written whole, and each control writes as soon as it is
// touched. A second change made before the server has answered the first has to carry the first one too, a
// change that was refused has to leave the screen and every later write, and drawing what came back must not
// take away what is being typed.

/** An element of the section: what a form control and a dialog need, and no more. */
function element() {
    const listeners: Array<{ type: string; fn: () => void; once: boolean }> = [];
    const el = {
        value: '', checked: false, open: false, textContent: '', innerHTML: '', placeholder: '', options: [] as unknown[],
        style: {} as Record<string, string>, dataset: {} as Record<string, string>,
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {}, toggleAttribute() {}, querySelector: () => null, querySelectorAll: () => [],
        addEventListener(type: string, fn: () => void, opts?: { once?: boolean }) { listeners.push({ type, fn, once: !!opts?.once }); },
        showModal() { el.open = true; },
        close() {
            if (!el.open) return;
            el.open = false;
            // As in a browser, the event comes after close() has returned.
            queueMicrotask(() => {
                for (const l of [...listeners]) {
                    if (l.type !== 'close') continue;
                    if (l.once) listeners.splice(listeners.indexOf(l), 1);
                    l.fn();
                }
            });
        },
    };
    return el;
}

/** The section's shadow root: an element for each id of the markup last written, new ones with each writing. */
class FakeHost {
    shadowRoot: any = null;
    isConnected = false;
    section = '';
    /** The page of the section that is open. */
    page = '';
    /** How many times the section has been drawn. */
    drawings = 0;
    getAttribute(name: string) { return name === 'section' ? this.section : name === 'page' ? this.page : null; }
    /** What the window around the section does when a row, or a save, leads to another page. */
    dispatchEvent(e: { type: string; detail: string }) {
        if (e.type !== 'settings-go') return true;
        const { page } = splitPath(e.detail);
        const before = this.page;
        this.page = page;
        this.isConnected = true;
        (this as any).attributeChangedCallback('page', before, page);
        return true;
    }
    attachShadow() {
        const host = this;
        let markup = '';
        const parts = new Map<string, ReturnType<typeof element>>();
        this.shadowRoot = {
            adoptedStyleSheets: [],
            get innerHTML() { return markup; },
            set innerHTML(v: string) { markup = v; parts.clear(); host.drawings++; },
            getElementById: (id: string) => {
                if (!markup.includes(`id="${id}"`)) return null;
                if (!parts.has(id)) parts.set(id, element());
                return parts.get(id);
            },
            querySelector: () => null, querySelectorAll: () => [],
            addEventListener(type: string, fn: (e: unknown) => void) { if (type === 'change') host.changed = fn; },
        };
        return this.shadowRoot;
    }
    /** What the section does when a control of it changes. */
    changed: (e: unknown) => void = () => {};
}

const NAMES = ['HTMLElement', 'customElements', 'requestAnimationFrame', 'CSS'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let browser: StandIns;
let Section: new () => any;

beforeAll(async () => {
    browser = install();
    (globalThis as any).document.dispatchEvent = () => true;
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeHost);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    define('CSS', { escape: (v: string) => v });
    define('requestAnimationFrame', (fn: () => void) => { queueMicrotask(fn); return 1; });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./SettingsContent.ts?saves-${Math.random()}`);
    Section = tags.get('settings-content')!;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const settle = () => new Promise<void>(r => setTimeout(r, 20));

const channel = (id: string, enabled = true) => ({
    id, name: id, type: 'ntfy', url: `https://ntfy.sh/${id}`, enabled, alerts: true, updates: false, has_token: false, last: null,
});

/**
 * A server holding one account's monitoring settings and channels. A write is applied when it is answered, in
 * the order answered, and a read says what was held when it was asked.
 */
function server() {
    const state = {
        monitoring: {
            mode: 'off', interval_sec: 300, fail_threshold: 1,
            text_down_title: '', text_down_body: '', text_up_title: '', text_up_body: '',
        } as Record<string, unknown>,
        channels: [channel('one'), channel('two')],
        /** Writes, and reads of the monitoring settings, wait here, in the order asked. */
        hold: false,
        waiting: [] as Array<(refused: boolean) => void>,
        /** What each write of either carried. */
        writes: [] as any[],
    };
    browser.setFetch(async (url, init) => {
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
        const wait = () => state.hold ? new Promise<boolean>(r => state.waiting.push(r)) : Promise.resolve(false);
        const refusal = () => new Response('general.db_error', { status: 500 });
        const post = init?.method === 'POST';
        if (url.endsWith('/api/monitor/settings')) {
            if (!post) {
                const held = { ...state.monitoring };
                return (await wait()) ? refusal() : json(held);
            }
            const sent = JSON.parse(String(init!.body));
            state.writes.push(sent);
            if (await wait()) return refusal();
            state.monitoring = sent;
            return json(sent);
        }
        if (url.endsWith('/api/monitor/channels')) {
            if (!post) return json({ channels: state.channels, max: 10 });
            const sent = JSON.parse(String(init!.body)).channels as any[];
            state.writes.push(sent);
            if (await wait()) return refusal();
            state.channels = sent.map((c, i) => ({ ...channel(c.id || `new${i}`, c.enabled), name: c.name, url: c.url }));
            return json({ channels: state.channels, max: 10 });
        }
        return json({});
    });
    /** Answers the oldest request waiting. */
    const answer = async (refused = false) => {
        expect(state.waiting.length).toBeGreaterThan(0);
        state.waiting.shift()!(refused);
        await settle();
    };
    return { state, answer, refuse: () => answer(true) };
}

async function open(section: 'monitoring' | 'notifications') {
    const el = new Section();
    el.section = section;
    await el.fetchMonitoring();
    if (section === 'notifications') await el.fetchChannels();
    await settle();
    const part = (id: string) => el.shadowRoot.getElementById(id);
    const drawn = (): string => el.shadowRoot.innerHTML;
    return {
        el, part, drawn,
        /** Opens a page of the section, '' for its main one. */
        async go(to: string) {
            el.go(to ? `${section}/${to}` : section);
            await settle();
        },
        drawings: (): number => el.drawings,
        on247: () => /data-change="monitoring-toggle"[^>]* checked/.test(drawn()),
        threshold: () => /id="fail-threshold" value="(\d+)"/.exec(drawn())?.[1],
        downTitle: () => /id="text_down_title"[^>]*? value="([^"]*)"/.exec(drawn())?.[1],
        /** The rows' switches as drawn, first to last. */
        switches: () => [...drawn().matchAll(/data-change="channel-toggle"[^>]*?( checked)?>/g)].map(m => !!m[1]),
        async change(patch: Record<string, unknown>, opts?: { typed: boolean }) {
            void el.saveMonitoring(patch, opts);
            await settle();
        },
        async toggle(index: number, on: boolean) {
            void el.toggleChannel(index, on);
            await settle();
        },
    };
}

describe('quick changes to the monitoring settings', () => {
    test('all reach the server, however soon one follows another', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        await page.change({ interval_sec: 60 });
        await s.answer();
        await s.answer();
        expect(s.state.monitoring).toMatchObject({ mode: 'background', interval_sec: 60 });
        expect(page.on247()).toBe(true);
    });

    // Two at once can be applied in either order, and the one applied last is what stays.
    test('are sent one at a time', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        await page.change({ interval_sec: 60 });
        expect(s.state.writes).toHaveLength(1);
        await s.answer();
        expect(s.state.writes).toHaveLength(2);
        await s.answer();
    });

    test('are on screen as soon as they are made, and stay while the rest are on their way', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        expect(page.on247()).toBe(true);
        await page.change({ interval_sec: 60 });
        await s.answer();
        expect(page.drawn()).toContain('id="monitoring-interval" value="60"');
        await s.answer();
    });

    test('are not drawn again when the server takes them', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        const drawings = page.drawings();
        await s.answer();
        expect(page.drawings()).toBe(drawings);
    });

    test('are put back on screen when refused', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        await s.refuse();
        expect(page.on247()).toBe(false);
    });

    test('that were refused do not travel with the next one', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        await page.change({ interval_sec: 60 });
        await s.refuse();
        await s.answer();
        expect(s.state.monitoring).toMatchObject({ mode: 'off', interval_sec: 60 });
        expect(page.on247()).toBe(false);
    });

    test('that were refused did not already travel with the one before', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        await page.change({ interval_sec: 60 });
        await page.change({ fail_threshold: 3 });
        await s.answer();
        await s.answer();
        await s.refuse();
        expect(s.state.monitoring).toMatchObject({ mode: 'background', interval_sec: 60, fail_threshold: 1 });
    });

    test('are not undone on screen by a reading asked before they were saved', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        void page.el.fetchMonitoring();
        await settle();
        await s.answer();
        await s.answer();
        expect(page.on247()).toBe(true);
    });

    test('are still on screen after a reading that arrives while they are on their way', async () => {
        const s = server();
        const page = await open('monitoring');
        s.state.hold = true;
        await page.change({ mode: 'background' });
        void page.el.fetchMonitoring();
        await settle();
        s.state.waiting.splice(1, 1)[0]!(false);
        await settle();
        expect(page.on247()).toBe(true);
        await s.answer();
        expect(page.on247()).toBe(true);
    });
});

describe('the wording of the alerts', () => {
    // The box already shows what was typed, and by now the next one may be half written.
    test('is saved without drawing the section again', async () => {
        const s = server();
        const page = await open('notifications');
        const drawings = page.drawings();
        await page.change({ text_down_title: 'Down!' }, { typed: true });
        expect(s.state.monitoring.text_down_title).toBe('Down!');
        expect(page.drawings()).toBe(drawings);
    });

    test('is saved that way when it is the box that was changed', async () => {
        const s = server();
        const page = await open('notifications');
        const drawings = page.drawings();
        const box = { dataset: { change: 'alert-text', textKey: 'text_down_title' }, value: 'Down!' };
        page.el.changed({ target: { closest: () => box } });
        await settle();
        expect(s.state.monitoring.text_down_title).toBe('Down!');
        expect(page.drawings()).toBe(drawings);
    });

    test('goes back to what is saved when refused', async () => {
        const s = server();
        const page = await open('notifications');
        await page.go('texts');
        const drawings = page.drawings();
        s.state.hold = true;
        await page.change({ text_down_title: 'Down!' }, { typed: true });
        await s.refuse();
        expect(page.drawings()).toBeGreaterThan(drawings);
        expect(page.downTitle()).toBe('');
    });

    test('is emptied at once by its reset button', async () => {
        const s = server();
        s.state.monitoring.text_down_title = 'Mine';
        const page = await open('notifications');
        await page.go('texts');
        expect(page.downTitle()).toBe('Mine');
        s.state.hold = true;
        await page.change({ text_down_title: '' });
        expect(page.downTitle()).toBe('');
        await s.answer();
    });

    test('refused while the page of a channel is open leaves what is typed, and is put back in the list', async () => {
        const s = server();
        const page = await open('notifications');
        s.state.hold = true;
        await page.change({ fail_threshold: 3 });
        await page.go('new');
        page.part('channel-name').value = 'half writ';
        await s.refuse();
        expect(page.part('channel-name').value).toBe('half writ');
        await page.go('');
        expect(page.threshold()).toBe('1');
    });
});

describe('quick changes to the alert channels', () => {
    test('all reach the server', async () => {
        const s = server();
        const page = await open('notifications');
        s.state.hold = true;
        await page.toggle(0, false);
        await page.toggle(1, false);
        expect(s.state.writes).toHaveLength(1);
        await s.answer();
        await s.answer();
        expect(s.state.channels.map(c => c.enabled)).toEqual([false, false]);
        expect(page.switches()).toEqual([false, false]);
    });

    test('leave each switch as it was set while they are on their way', async () => {
        const s = server();
        const page = await open('notifications');
        s.state.hold = true;
        await page.toggle(0, false);
        await page.toggle(1, false);
        await s.answer();
        expect(page.switches()).toEqual([false, false]);
        await s.answer();
    });

    test('put a switch back when refused, and leave it out of the next write', async () => {
        const s = server();
        const page = await open('notifications');
        s.state.hold = true;
        await page.toggle(0, false);
        await page.toggle(1, false);
        await s.refuse();
        expect(page.switches()).toEqual([true, false]);
        await s.answer();
        expect(s.state.channels.map(c => c.enabled)).toEqual([true, false]);
        expect(page.switches()).toEqual([true, false]);
    });

    test('keep a switch that is on its way when another channel is removed', async () => {
        const s = server();
        const page = await open('notifications');
        s.state.hold = true;
        await page.toggle(0, false);
        void page.el.putChannels((now: any[]) => now.filter(c => c.id !== 'two'));
        await settle();
        await s.answer();
        await s.answer();
        expect(s.state.channels.map(c => [c.id, c.enabled])).toEqual([['one', false]]);
    });

    test('are not undone by saving the page of that channel', async () => {
        const s = server();
        const page = await open('notifications');
        s.state.hold = true;
        await page.toggle(0, false);
        await page.go('one');
        page.part('channel-name').value = 'Mine';
        page.part('channel-url').value = 'https://ntfy.sh/one';
        void page.el.saveChannel();
        await settle();
        await s.answer();
        await s.answer();
        expect(s.state.channels.map(c => [c.name, c.enabled])).toEqual([['Mine', false], ['two', true]]);
    });

    test('do not add a channel twice when its Save is pressed twice', async () => {
        const s = server();
        const page = await open('notifications');
        s.state.hold = true;
        await page.go('new');
        page.part('channel-url').value = 'https://ntfy.sh/three';
        void page.el.saveChannel();
        void page.el.saveChannel();
        await settle();
        await s.answer();
        expect(s.state.waiting).toHaveLength(0);
        expect(s.state.channels).toHaveLength(3);
    });

    test('can be saved again after a refusal, with what was typed still there', async () => {
        const s = server();
        const page = await open('notifications');
        s.state.hold = true;
        await page.go('new');
        page.part('channel-url').value = 'https://ntfy.sh/three';
        void page.el.saveChannel();
        await settle();
        await s.refuse();
        expect(page.part('channel-url').value).toBe('https://ntfy.sh/three');
        void page.el.saveChannel();
        await settle();
        await s.answer();
        expect(s.state.channels).toHaveLength(3);
    });
});
