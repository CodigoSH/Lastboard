import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { SECRET_MASK } from '../../../services/secretField';

// What a widget keeps secret is asked for once its settings window is open. Until the answer is in, the boxes are
// empty whatever is saved: saving then would not tell the server the widget goes on using what is saved. And an answer that comes late has to leave alone what was typed meanwhile, and
// the window of another widget.

/** A field of the form: what the window reads and writes of one. */
function field(value = '') {
    return {
        value, checked: false, hidden: false, textContent: '', innerHTML: '', placeholder: '',
        options: [] as unknown[], style: {} as Record<string, string>, dataset: {} as Record<string, string>,
        attributes: new Set<string>(),
        classList: { add() {}, remove() {}, toggle() {} },
        toggleAttribute(name: string, on: boolean) { if (on) this.attributes.add(name); else this.attributes.delete(name); },
        setAttribute() {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
        showModal() {}, close() {}, select() {},
    };
}
type Field = ReturnType<typeof field>;

/**
 * The window's shadow root: a field for each id of the markup last written, holding the value written there, and
 * the API widget's header rows. Each writing makes new ones.
 */
class FakeHost {
    shadowRoot: any = null;
    attachShadow() {
        let markup = '';
        const byId = new Map<string, Field>();
        let rows: Array<{ querySelector(s: string): Field }> = [];
        const written = (id: string) => {
            const tag = new RegExp(`<[a-z-]+[^>]*\\sid="${id}"[^>]*>`).exec(markup)?.[0];
            return /\svalue="([^"]*)"/.exec(tag ?? '')?.[1] ?? '';
        };
        this.shadowRoot = {
            adoptedStyleSheets: [],
            get innerHTML() { return markup; },
            set innerHTML(v: string) {
                markup = v;
                byId.clear();
                const boxes = [...v.matchAll(/<input([^>]*) class="api-header-value"/g)].map(m => m[1]!);
                rows = [...v.matchAll(/class="api-header-name" value="([^"]*)"/g)].map((m, n) => {
                    const name = field(m[1]);
                    const box = field(/\svalue="([^"]*)"/.exec(boxes[n]!)?.[1] ?? '');
                    const plain = /data-plain="([^"]*)"/.exec(boxes[n]!)?.[1];
                    if (plain !== undefined) box.dataset.plain = plain;
                    return { querySelector: (s: string) => (s === '.api-header-name' ? name : box) };
                });
            },
            getElementById: (id: string) => {
                if (!markup.includes(`id="${id}"`)) return null;
                if (!byId.has(id)) byId.set(id, field(written(id)));
                return byId.get(id);
            },
            querySelector: () => null,
            querySelectorAll: (s: string) => (s === '.header-row' ? rows : []),
            addEventListener() {},
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let browser: StandIns;
let Modal: new () => any;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeHost);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./WidgetConfigModal.ts?secrets-${Math.random()}`);
    Modal = tags.get('widget-config-modal')!;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterAll(async () => {
    const { dashboardStore } = await import('../../../store/dashboardStore');
    Object.assign((dashboardStore as any).state, { items: [], currentDashboardId: null });
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const settle = () => new Promise<void>(r => setTimeout(r, 20));

const PRESET = {
    widgetId: 'api', preset: 'adguard', baseUrl: 'http://10.0.0.2:3000', url: 'http://10.0.0.2:3000/control/stats',
    method: 'GET', headers: { Authorization: 'Basic {{key|base64}}' },
};
const BY_HAND = { widgetId: 'api', preset: '', url: 'http://10.0.0.9/stats', method: 'GET', secret_headers: ['X-Api-Key'] };
const HEALTH = { widgetId: 'telemetry', source: 'glances', url: 'http://10.0.0.7:61208', username: 'glances' };

const tile = (id: number, content: object) => ({ id, type: 'widget', x: 1, y: 1, w: 2, h: 2, content: JSON.stringify(content) });

interface Ask { id: number; answer(names: string[]): Promise<void>; fail(): Promise<void> }

/** A server that keeps each question about a widget's secrets waiting until the test answers it. */
function server() {
    const asked: Ask[] = [];
    const written: Array<Record<string, any>> = [];
    const secrets: Array<Record<string, any>> = [];
    browser.setFetch(async (url, init) => {
        const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        const about = /\/api\/widget\/(\d+)\/secrets/.exec(url);
        if (about && init?.method === 'PUT') {
            secrets.push(JSON.parse(String(init.body)));
            return json({ names: [] });
        }
        if (about) {
            return new Promise<Response>(resolve => {
                const reply = async (r: Response) => { resolve(r); await settle(); };
                asked.push({
                    id: Number(about[1]),
                    answer: names => reply(json({ names })),
                    fail: () => reply(new Response('general.db_error', { status: 500 })),
                });
            });
        }
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        if (init?.method && init.method !== 'GET' && body?.content) written.push(body);
        return json({});
    });
    return { asked, written, secrets };
}

async function open(content: object, id = 7, modal: any = null) {
    const { dashboardStore } = await import('../../../store/dashboardStore');
    const state = (dashboardStore as any).state;
    state.currentDashboardId = 1;
    state.items = [tile(id, content)];
    if (!modal) { modal = new Modal(); modal.connectedCallback(); }
    modal.open(tile(id, content));
    await settle();
    const part = (name: string): Field => modal.shadowRoot.getElementById(name);
    return {
        modal, part,
        header: (): Field => modal.shadowRoot.querySelectorAll('.header-row')[0].querySelector('.api-header-value'),
        saveIsOff: () => part('save-btn').attributes.has('disabled'),
        message: () => (part('save-error').hidden ? '' : part('save-error').textContent),
        async save() { await modal.save(); await settle(); },
    };
}

/** What the last save of the widget wrote as its content. */
const saved = (s: ReturnType<typeof server>) => JSON.parse(s.written.at(-1)!.content);

describe('saving an API widget', () => {
    test('waits for what is saved to be known', async () => {
        const s = server();
        const w = await open(PRESET);
        expect(w.saveIsOff()).toBe(true);
        await w.save();
        expect(s.written).toEqual([]);
        expect(s.secrets).toEqual([]);
    });

    test('is possible once it is, and a widget made with a preset goes on sending its key', async () => {
        const s = server();
        const w = await open(PRESET);
        await s.asked[0]!.answer(['key']);
        expect(w.saveIsOff()).toBe(false);
        expect(w.part('api-key').value).toBe(SECRET_MASK);
        await w.save();
        expect(saved(s).headers).toEqual({ Authorization: 'Basic {{key|base64}}' });
        expect(s.secrets).toEqual([{ set: {}, clear: [], keep: ['key'], url: PRESET.url }]);
    });

    test('is possible for a widget that keeps nothing secret', async () => {
        const s = server();
        const w = await open(PRESET);
        await s.asked[0]!.answer([]);
        expect(w.saveIsOff()).toBe(false);
        await w.save();
        expect(s.written).toHaveLength(1);
    });

    test('stays off, with the reason on screen, when it cannot be known', async () => {
        const s = server();
        const w = await open(PRESET);
        await s.asked[0]!.fail();
        expect(w.saveIsOff()).toBe(true);
        expect(w.message()).toBe('widget.api.secrets_unknown');
        await w.save();
        expect(s.written).toEqual([]);
        expect(w.message()).toBe('widget.api.secrets_unknown');
    });

    test('is asked again by opening the window again', async () => {
        const s = server();
        const first = await open(PRESET);
        await s.asked[0]!.fail();
        const again = await open(PRESET, 7, first.modal);
        expect(again.message()).toBe('');
        await s.asked[1]!.answer(['key']);
        expect(again.saveIsOff()).toBe(false);
        await again.save();
        expect(s.written).toHaveLength(1);
    });
});

describe('an answer that comes late', () => {
    test('leaves the key typed while it was awaited', async () => {
        const s = server();
        const w = await open(PRESET);
        w.part('api-key').value = 'admin:new';
        await s.asked[0]!.answer(['key']);
        expect(w.part('api-key').value).toBe('admin:new');
        await w.save();
        expect(s.secrets).toEqual([{ set: { key: 'admin:new' }, clear: [], keep: [], url: PRESET.url }]);
    });

    // Emptying a box is how a saved secret is removed, one typed in before its answer like any other.
    test('lets a key typed before it be emptied to take the saved one away', async () => {
        const s = server();
        const w = await open(PRESET);
        w.part('api-key').value = 'admin:new';
        await s.asked[0]!.answer(['key']);
        w.part('api-key').value = '';
        await w.save();
        expect(s.secrets).toEqual([{ set: {}, clear: ['key'], keep: [], url: PRESET.url }]);
    });

    test('leaves a header value typed while it was awaited', async () => {
        const s = server();
        const w = await open(BY_HAND);
        w.header().value = 'new-token';
        await s.asked[0]!.answer(['header.x-api-key']);
        expect(w.header().value).toBe('new-token');
        await w.save();
        expect(s.secrets).toEqual([{ set: { 'header.x-api-key': 'new-token' }, clear: [], keep: [], url: BY_HAND.url }]);
    });

    test('still shows the dots of a header nobody typed in', async () => {
        const s = server();
        const w = await open(BY_HAND);
        await s.asked[0]!.answer(['header.x-api-key']);
        expect(w.header().value).toBe(SECRET_MASK);
        await w.save();
        expect(s.secrets).toEqual([{ set: {}, clear: [], keep: ['header.x-api-key'], url: BY_HAND.url }]);
    });

    test('says nothing in the window of another widget', async () => {
        const s = server();
        const first = await open(BY_HAND, 7);
        const second = await open(BY_HAND, 8, first.modal);
        await s.asked[0]!.answer(['header.x-api-key']);
        expect(second.header().value).toBe('');
        expect(second.saveIsOff()).toBe(true);
    });

    test('that failed says nothing in the window of another widget either', async () => {
        const s = server();
        const first = await open(PRESET, 7);
        const second = await open(PRESET, 8, first.modal);
        await s.asked[1]!.answer(['key']);
        await s.asked[0]!.fail();
        expect(second.message()).toBe('');
        expect(second.saveIsOff()).toBe(false);
    });
});

describe('the settings of another widget', () => {
    test('are saved at once after an API widget that was never answered', async () => {
        const s = server();
        const api = await open(PRESET);
        const weather = await open({ widgetId: 'weather', city: 'Vigo' }, 9, api.modal);
        expect(weather.saveIsOff()).toBe(false);
        await weather.save();
        expect(s.written).toHaveLength(1);
    });

    // Its password is a box of its own: nothing else in the widget depends on knowing whether one is saved.
    test('of a Server Health widget keep the password typed while the answer was awaited', async () => {
        const s = server();
        const w = await open(HEALTH);
        w.part('tel-password').value = 'new-password';
        await s.asked[0]!.answer(['password']);
        expect(w.part('tel-password').value).toBe('new-password');
        expect(w.part('tel-password').dataset.saved).toBe('1');
    });

    test('of a Server Health widget take no dots from the answer for another one', async () => {
        const s = server();
        const first = await open(HEALTH, 7);
        const second = await open(HEALTH, 8, first.modal);
        await s.asked[0]!.answer(['password']);
        expect(second.part('tel-password').value).toBe('');
        await s.asked[1]!.answer(['password']);
        expect(second.part('tel-password').value).toBe(SECRET_MASK);
    });
});
