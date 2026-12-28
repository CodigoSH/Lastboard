import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// Above the machines, a hypervisor that could not be read says why.

class FakeHost {
    shadowRoot: any = null;
    attachShadow() {
        this.shadowRoot = { adoptedStyleSheets: [], getElementById: () => null, querySelector: () => null };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements', 'history'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
let browser: StandIns;
let Page: new () => any;

beforeAll(async () => {
    browser = install();
    // The page makes the boxes of its panels as it is made; nothing here draws them.
    (document as any).createElement = () => ({ addEventListener() {}, setAttribute() {}, classList: { add() {} }, style: {} });
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeHost);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    define('history', { state: null, pushState() {}, replaceState() {}, back() {}, go() {} });
    await import(`./ProxmoxPage.ts?inventory-${Math.random()}`);
    Page = tags.get('proxmox-page')!;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

describe('the list of machines with a hypervisor that could not be read', () => {
    for (const key of ['proxmox.bad_token', 'monitorpage.cause_blocked']) {
        test(`says why: ${key}`, () => {
            const page = new Page();
            const parts: Record<string, { innerHTML: string; querySelector: () => null }> = {
                'inv-list': { innerHTML: '', querySelector: () => null },
                'inv-errors': { innerHTML: '', querySelector: () => null },
            };
            page.$ = (id: string) => parts[id];
            page.scope = () => [{ id: 'p1', name: 'pve', error: key, cluster: false, caps: { read: false, power: false }, nodes: [], guests: [], stores: [] }];
            page.paintInventory();
            expect(parts['inv-errors']!.innerHTML).toContain(key);
            expect(parts['inv-errors']!.innerHTML).not.toContain('proxmox.connection_error');
        });
    }
});

describe('choosing a hypervisor', () => {
    const at = (id: string) => ({ id, name: id, cluster: false, caps: { read: true, power: false }, nodes: [{ name: `n-${id}`, cores: 4, threads: 8, cpu: 1, mem: 1, disk: 1, mem_total: 10, mem_used: 1, disk_total: 10, disk_used: 1, uptime: 1, status: 'online' }], guests: [], stores: [] });
    const { apiService } = require('../../../services/apiService');
    const get = apiService.get;
    afterAll(() => { apiService.get = get; });
    const opened = () => {
        const page = new Page();
        page.hosts = [at('a'), at('b')];
        page.hasAttribute = () => true;
        page.paintAll = page.paintBody = () => {};
        return page;
    };
    const answer = (url: string) => ({ nodes: ['a', 'b'].filter(h => url.includes(`n-${h}`)).map(h => ({ host: h, node: `n-${h}`, cpu: h === 'a' ? [1, 1] : [2, 2], mem: [3, 3] })) });

    test('asks for its curve at once', async () => {
        const page = opened(), asked: string[] = [];
        apiService.get = async (url: string) => { asked.push(url); return answer(url); };
        page.setHost('b');
        await new Promise(r => setTimeout(r));
        expect(asked).toHaveLength(1);
        expect(page.curve).toEqual([2, 2]);
    });
    test('and is not left without it when another curve was still on its way', async () => {
        const page = opened(), waiting: (() => void)[] = [];
        apiService.get = (url: string) => new Promise(r => waiting.push(() => r(answer(url))));
        const first = page.loadCurve();
        page.setHost('b');
        expect(waiting).toHaveLength(1);
        waiting[0]!();
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        waiting[1]?.();
        await Promise.race([first, new Promise(r => setTimeout(r, 200))]);
        expect(waiting).toHaveLength(2);
        expect(page.curve).toEqual([2, 2]);
    });
});
