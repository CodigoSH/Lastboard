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
