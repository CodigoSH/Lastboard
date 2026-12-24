import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { splitPath } from './pagePath';

// Opening the Proxmox or the Docker section asks the hosts how they are, and the answer can take as long as a
// host that does not reply. It has to arrive without taking away what somebody is typing on a page opened
// meanwhile, be on screen once they go back, and never be an answer to a question asked before the last save.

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
        let markup = '';
        const parts = new Map<string, ReturnType<typeof element>>();
        this.shadowRoot = {
            adoptedStyleSheets: [],
            get innerHTML() { return markup; },
            set innerHTML(v: string) { markup = v; parts.clear(); },
            getElementById: (id: string) => {
                if (!markup.includes(`id="${id}"`)) return null;
                if (!parts.has(id)) parts.set(id, element());
                return parts.get(id);
            },
            querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements', 'requestAnimationFrame', 'CSS'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let browser: StandIns;
let Section: new () => any;
let forget: () => void;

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
    await import(`./SettingsContent.ts?checks-${Math.random()}`);
    Section = tags.get('settings-content')!;
    const { forgetDockerSettings } = await import('../../../services/dockerHosts');
    const { forgetReadings } = await import('../../../services/infraReadings');
    forget = () => { forgetDockerSettings(); forgetReadings(); };
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterEach(() => forget());
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const settle = () => new Promise<void>(r => setTimeout(r, 20));

const px = (id: string) => ({ id, name: id, url: `https://${id}.lan`, token_id: 'a@pam!t', insecure: true, enabled: true, has_secret: true });
const answered = (id: string) => ({ id, name: id, nodes: [{}], guests: [{}, {}], caps: { power: true } });
const failed = (id: string) => ({ id, name: id, error: 'proxmox.connection_error', nodes: [], guests: [] });
const dockerHost = { id: 'd1', name: 'nas', type: 'local', url: '', enabled: true, has_token: false, usable: true };

/**
 * A server with the hypervisors in `hosts`. Its overview says of each what `says` gives at the moment it is
 * asked, and it can keep that answer, or a Docker host's, waiting.
 */
function server() {
    const state = {
        hosts: [px('one')] as ReturnType<typeof px>[],
        says: (id: string): object => answered(id),
        /** The next overview answers wait here, in the order asked. */
        hold: false,
        waiting: [] as Array<() => void>,
        overviews: 0,
        /** The overview fails as a whole. */
        refuses: false,
    };
    browser.setFetch(async (url, init) => {
        const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        const wait = async () => { if (state.hold) await new Promise<void>(r => state.waiting.push(r)); };
        if (url.includes('/api/proxmox/settings')) {
            if (init?.method === 'POST') {
                const sent = JSON.parse(String(init.body)).hosts as Array<ReturnType<typeof px>>;
                state.hosts = sent.map((h, i) => ({ ...px(h.id || `new${i}`), name: h.name }));
                return json({});
            }
            return json({ enabled: true, hosts: state.hosts });
        }
        if (url.includes('/api/proxmox/overview')) {
            state.overviews++;
            const body = { hosts: state.hosts.map(h => state.says(h.id)) };
            const refused = state.refuses;
            await wait();
            return refused ? new Response('proxmox.unreachable', { status: 502 }) : json(body);
        }
        if (url.includes('/api/docker/settings')) return json({ enabled: true, admin: true, icons: {}, hosts: [dockerHost] });
        if (url.includes('/api/docker/containers')) { await wait(); return json([{ ID: 'c1', Name: 'plex' }]); }
        return json({});
    });
    return {
        state,
        async answer(which?: number) {
            // A check that shared the request of another one leaves fewer waiting than were asked.
            if (which !== undefined) expect(state.waiting.length).toBeGreaterThan(which);
            if (which === undefined) {
                state.hold = false;
                for (const go of state.waiting.splice(0)) go();
            } else state.waiting.splice(which, 1)[0]!();
            await settle();
        },
    };
}

async function open(section: 'proxmox' | 'docker') {
    const el = new Section();
    el.section = section;
    await (section === 'proxmox' ? el.fetchProxmox() : el.fetchDocker());
    await settle();
    const part = (id: string) => el.shadowRoot.getElementById(id);
    return {
        el, part,
        /** The section's markup as last drawn. */
        drawn: (): string => el.shadowRoot.innerHTML,
        /** How many rows carry this dot. The style sheet is in the markup too, hence both class names. */
        dots: (state: 'up' | 'bad'): number => el.shadowRoot.innerHTML.split(`set-dot set-dot--${state === 'up' ? 'ok' : 'bad'}"`).length - 1,
        /** Opens the page to add a host and types a name in it. */
        async typing() {
            el.go(`${section}/new`);
            await settle();
            const box = part(`${section}-name`);
            part(`${section}-name`).value = 'half writ';
            return {
                stillThere() {
                    expect(part(`${section}-name`)).toBe(box);
                    expect(part(`${section}-name`).value).toBe('half writ');
                },
                async cancel() { el.go(section); await settle(); },
            };
        },
    };
}

describe.each(['proxmox', 'docker'] as const)('the %s section while its hosts are being asked', (section) => {
    const testing = `settings.${section}_testing`;

    test('says it is asking, and then what came back', async () => {
        const s = server();
        s.state.hold = true;
        const page = await open(section);
        expect(page.drawn()).toContain(testing);
        await s.answer();
        expect(page.drawn()).not.toContain(testing);
        expect(page.dots('up')).toBe(1);
    });

    test('leaves the page somebody is typing in when the answer arrives', async () => {
        const s = server();
        s.state.hold = true;
        const page = await open(section);
        const form = await page.typing();
        await s.answer();
        form.stillThere();
    });

    test('draws the answer once they go back', async () => {
        const s = server();
        s.state.hold = true;
        const page = await open(section);
        const form = await page.typing();
        await s.answer();
        await form.cancel();
        expect(page.drawn()).not.toContain(testing);
        expect(page.dots('up')).toBe(1);
    });
});

describe('a check of the Docker hosts', () => {
    test('that starts, or has no host to ask, leaves the page being typed in', async () => {
        const s = server();
        const page = await open('docker');
        const form = await page.typing();
        s.state.hold = true;
        void page.el.verifyDocker();
        await settle();
        form.stillThere();
        await s.answer();
        page.el.docker = { admin: true, hosts: [] };
        await page.el.verifyDocker();
        await settle();
        form.stillThere();
    });
});

describe('a check of the hypervisors', () => {
    test.each(['proxmox.bad_token', 'monitorpage.cause_blocked'])('says on the row why one could not be read: %s', async (key) => {
        const s = server();
        s.state.says = (id: string) => ({ ...failed(id), error: key });
        const page = await open('proxmox');
        expect(page.dots('bad')).toBe(1);
        expect(page.drawn()).toContain(`is-bad">${key}<`);
    });

    test('that starts or ends empty-handed leaves the page being typed in', async () => {
        const s = server();
        const page = await open('proxmox');
        const form = await page.typing();
        // Starting one.
        s.state.hold = true;
        void page.el.verifyProxmox();
        await settle();
        form.stillThere();
        // One that fails as a whole.
        await s.answer();
        s.state.refuses = true;
        await page.el.verifyProxmox();
        await settle();
        form.stillThere();
        // And one with no hypervisor to ask.
        page.el.proxmox = { enabled: false, hosts: [] };
        await page.el.verifyProxmox();
        await settle();
        form.stillThere();
    });

    test('asked after a save is not given the answer to a question asked before it', async () => {
        const s = server();
        s.state.hold = true;
        const page = await open('proxmox');
        page.el.go('proxmox/new');
        await settle();
        page.part('proxmox-name').value = 'two';
        page.part('proxmox-url').value = 'https://two.lan';
        page.part('proxmox-token-id').value = 'a@pam!t';
        page.part('proxmox-secret').value = 's3cret';
        await page.el.saveProxmoxHost();
        await settle();
        expect(s.state.overviews).toBe(2);
        await s.answer();
        expect(page.dots('bad')).toBe(0);
        expect(page.dots('up')).toBe(2);
    });

    test('that answers after a later one does not put its old word back', async () => {
        const s = server();
        s.state.says = failed;
        s.state.hold = true;
        const page = await open('proxmox');
        s.state.says = answered;
        void page.el.verifyProxmox();
        await settle();
        await s.answer(1);
        await s.answer(0);
        expect(page.dots('up')).toBe(1);
        expect(page.dots('bad')).toBe(0);
    });

    test('that fails after a later one does not put its error back', async () => {
        const s = server();
        s.state.refuses = true;
        s.state.hold = true;
        const page = await open('proxmox');
        s.state.refuses = false;
        void page.el.verifyProxmox();
        await settle();
        await s.answer(1);
        await s.answer(0);
        expect(page.dots('up')).toBe(1);
        expect(page.dots('bad')).toBe(0);
    });

    test('still on its way when the last hypervisor goes says nothing about it', async () => {
        const s = server();
        s.state.hold = true;
        const page = await open('proxmox');
        page.el.proxmox = { enabled: false, hosts: [] };
        await page.el.verifyProxmox();
        await s.answer();
        expect(page.el.proxmoxStatus).toEqual({});
    });
});
