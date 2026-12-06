import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// A question put while another is still open takes the dialog over: the first one is answered "no", so
// whoever waits on it goes on instead of waiting for a dialog that no longer shows its question.

let browser: StandIns;
let Modal: new () => any;
const saved = ['HTMLElement', 'customElements'].map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

class Host {
    shadowRoot: any = null;
    buttons = new Map<string, { onclick: null | (() => void) }>();
    dialog = { open: false, onclick: null, oncancel: null, showModal() { this.open = true; }, close() { this.open = false; } };
    attachShadow() {
        const host = this;
        this.shadowRoot = {
            adoptedStyleSheets: [],
            set innerHTML(_: string) { host.buttons.clear(); },
            getElementById(id: string) {
                if (id === 'modal') return host.dialog;
                if (id === 'modal-close' || id === 'btn-confirm') {
                    if (!host.buttons.has(id)) host.buttons.set(id, { onclick: null });
                    return host.buttons.get(id);
                }
                return null;
            },
        };
        return this.shadowRoot;
    }
}

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', Host);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    await import(`./ConfirmationModal.ts?bench-${Math.random()}`);
    Modal = tags.get('confirmation-modal')!;
});
afterAll(() => {
    for (const [name, d] of saved) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const settled = (p: Promise<unknown>) => Promise.race([p.then(v => ({ v })), new Promise<null>(r => setTimeout(() => r(null), 50))]);

describe('a question asked while another is open', () => {
    test('answers the first one no and lets the second be answered', async () => {
        const modal: any = new Modal();
        modal.connectedCallback();
        const first = modal.confirm('one', 'first?');
        const second = modal.confirm('two', 'second?');
        expect(await settled(first)).toEqual({ v: false });
        expect(await settled(second)).toBeNull(); // still waiting for the person
        modal.shadowRoot.getElementById('btn-confirm').onclick();
        expect(await settled(second)).toEqual({ v: true });
    });
});
