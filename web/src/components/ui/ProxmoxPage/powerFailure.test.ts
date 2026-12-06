import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { listenForNotices, WORDS } from '../../../testing/failureNotices';

// Starting or shutting down a machine can be refused, and the next reading only shows that nothing happened.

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
let notices: Awaited<ReturnType<typeof listenForNotices>>;

beforeAll(async () => {
    browser = install();
    // The page makes the boxes of its panels as it is made; nothing here draws them.
    (document as any).createElement = () => ({ addEventListener() {}, setAttribute() {}, classList: { add() {} }, style: {} });
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeHost);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    define('history', { state: null, pushState() {}, replaceState() {}, back() {}, go() {} });
    await import(`./ProxmoxPage.ts?power-${Math.random()}`);
    Page = tags.get('proxmox-page')!;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterEach(() => { notices?.stop(); });
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

/** The page with a running machine open, and a server that answers the order as told. */
async function press(order: () => Promise<Response>) {
    notices = await listenForNotices(WORDS);
    const asked: unknown[] = [];
    browser.setFetch(async (_url, init) => { asked.push(JSON.parse(String(init?.body))); return order(); });
    const page = new Page();
    page.current = () => ({ kind: 'guest', host: { id: 'h1' }, guest: { vmid: 101, node: 'pve', kind: 'lxc', running: true, name: 'web' } });
    page.mayPower = () => true;
    page.linkOf = () => '';
    page.paintDrawer = () => {};
    let reads = 0;
    page.load = async () => { reads++; };
    await page.power();
    return { page, asked, reads: () => reads };
}

const answer = (status: number, body: string) => async () => new Response(body, { status });

describe('a power order that fails', () => {
    for (const [what, order, said] of [
        ['a token without the privilege', answer(403, 'proxmox.no_power_permission\n'), 'This token cannot power machines'],
        ['an account without the permission', answer(403, 'error.forbidden\n'), 'You cannot do that'],
        ['an answer that is no reason of ours', answer(502, '<html>Bad gateway</html>'), 'The action failed'],
        ['an empty answer', answer(500, ''), 'The action failed'],
        ['no server', async (): Promise<Response> => { throw new TypeError('Failed to fetch'); }, 'The action failed'],
    ] as const) {
        test(`says so: ${what}`, async () => {
            const { page, asked, reads } = await press(order);
            expect(asked).toEqual([{ host: 'h1', node: 'pve', kind: 'lxc', vmid: 101, action: 'shutdown' }]);
            expect(notices.said).toEqual([{ message: said, type: 'error' }]);
            // The machine can be asked again, and the page is read again.
            expect(page.busy.size).toBe(0);
            expect(reads()).toBe(1);
        });
    }

    test('is not what a taken order says: it says nothing', async () => {
        const { page, reads } = await press(async () => new Response(null, { status: 204 }));
        expect(notices.said).toEqual([]);
        expect(page.busy.size).toBe(0);
        expect(reads()).toBe(1);
    });
});
