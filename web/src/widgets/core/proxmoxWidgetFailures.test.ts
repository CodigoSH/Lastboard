import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../testing/standIns';

// A tile with no machines on it because no hypervisor could be read must say why: "there are no machines" is a
// statement about the hypervisors, and none of them has said anything.

/** As much of an element as the widget uses. */
class FakeElement {
    getRootNode() { return this; }
    isConnected = true;
    closest() { return null; }
    shadowRoot: any = null;
    attachShadow() {
        const body = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
        this.shadowRoot = {
            adoptedStyleSheets: [], innerHTML: '',
            querySelector: (s: string) => (s === '.root' ? body : null), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let browser: StandIns;
let Widget: new () => any;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeElement);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./ProxmoxWidget.ts?failures-${Math.random()}`);
    Widget = tags.get('widget-proxmox')!;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});

afterAll(async () => {
    const { forgetReadings } = await import('../../services/infraReadings');
    forgetReadings();
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const silent = (id: string, error: string) => ({ id, name: id, error, nodes: [], guests: [] });
const read = (id: string) => ({ id, name: id, nodes: [], guests: [{ vmid: 101, name: 'media-box', kind: 'lxc', node: 'pve', running: true, cpu: 1, mem: 1, mem_total: 2, uptime: 1 }] });

/** What the widget shows after reading an overview that says this of the hypervisors. */
async function shows(widget: any, hosts: object[]): Promise<string> {
    browser.setFetch(async url => new Response(JSON.stringify(String(url).includes('/api/proxmox/overview') ? { hosts } : []), { status: 200 }));
    await widget.load();
    return widget.shadowRoot.querySelector('.root').innerHTML;
}

describe('the Proxmox widget when no hypervisor could be read', () => {
    test('says why, when they all failed for the same reason', async () => {
        const html = await shows(new Widget(), [silent('a', 'monitorpage.cause_blocked'), silent('b', 'monitorpage.cause_blocked')]);
        expect(html).toContain('monitorpage.cause_blocked');
    });

    test('says why for a single one', async () => {
        const html = await shows(new Widget(), [silent('a', 'proxmox.bad_token')]);
        expect(html).toContain('proxmox.bad_token');
    });

    test('does not pick one reason when they differ', async () => {
        const html = await shows(new Widget(), [silent('a', 'proxmox.bad_token'), silent('b', 'monitorpage.cause_blocked')]);
        expect(html).toContain('proxmox.connection_error');
        expect(html).not.toContain('proxmox.bad_token');
        expect(html).not.toContain('monitorpage.cause_blocked');
    });
});

describe('the Proxmox widget when a hypervisor can be read', () => {
    test('lists what it has, and the foot names the one that failed and why', async () => {
        const html = await shows(new Widget(), [silent('a', 'proxmox.bad_token'), read('b')]);
        expect(html).toContain('media-box');
        expect(html).toContain('a · proxmox.bad_token');
    });

    test('stops saying why once it answers again', async () => {
        const widget = new Widget();
        await shows(widget, [silent('a', 'proxmox.bad_token')]);
        const html = await shows(widget, [read('a')]);
        expect(html).toContain('media-box');
        expect(html).not.toContain('proxmox.bad_token');
    });

    test('with no hypervisor to ask shows no error', async () => {
        const html = await shows(new Widget(), []);
        expect(html).not.toContain('proxmox.connection_error');
    });
});
