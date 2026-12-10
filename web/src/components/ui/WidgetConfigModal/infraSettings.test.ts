import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { DOCKER_OFF, DOCKER_PARTS, dockerShows } from '../../../services/dockerWidget';

// What the "What to show" tab of Docker and Proxmox keeps of its boxes.

class FakeHost {
    shadowRoot: any = null;
    attachShadow() {
        this.shadowRoot = {
            adoptedStyleSheets: [], innerHTML: '',
            addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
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
    await import(`./WidgetConfigModal.ts?infra-${Math.random()}`);
    Modal = tags.get('widget-config-modal')!;
    await browser.updateCheckDone();
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

/** Saves the form as it opens for this content, with these boxes changed by hand. */
function save(content: Record<string, any>, changed: Record<string, boolean> = {}, arranged = false) {
    const modal = new Modal();
    modal.shadowRoot.getElementById = (id: string) => {
        const part = DOCKER_PARTS.find(p => id === `docker-show-${p}`);
        return part ? { checked: changed[part] ?? dockerShows(content, part) } : null;
    };
    const out = structuredClone(content);
    modal.storeInfraShown(out, 'docker-show', DOCKER_PARTS, DOCKER_OFF, arranged);
    return out;
}

describe('what to show in a Docker widget', () => {
    test('untouched is kept as nothing', () => {
        expect(save({ widgetId: 'docker' })).toEqual({ widgetId: 'docker' });
    });
    test('a change is kept, and turned back leaves nothing', () => {
        const out = save({}, { cpu: false, images: true });
        expect(out).toEqual({ show: { cpu: false, images: true } });
        expect(save(out, { cpu: true, images: false })).toEqual({});
    });
    test('the switches of before are kept as the parts they turned off, and nothing changes on the tile', () => {
        const old = { showNode: false, metrics: { cpu: true, mem: false } };
        const out = save(old);
        expect(out).toEqual({ show: { cpu: false, mem: false, row_mem: false } });
        for (const p of DOCKER_PARTS) expect(dockerShows(out, p)).toBe(dockerShows(old, p));
    });
});
