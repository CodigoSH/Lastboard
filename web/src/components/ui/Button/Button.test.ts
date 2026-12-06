import { afterAll, beforeAll, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// A button that says it is disabled has to be one: the click lands on the button inside it.

/** An element with attributes, which tells its class when an observed one changes. */
class FakeHost {
    shadowRoot: any = null;
    private attributes_ = new Map<string, string>();
    attachShadow() { this.shadowRoot = { innerHTML: '' }; return this.shadowRoot; }
    listeners: Array<{ fn: (e: any) => void; capture: boolean }> = [];
    addEventListener(_: string, fn: (e: any) => void, capture?: boolean) { this.listeners.push({ fn, capture: capture === true }); }
    submits = 0;
    closest() { return { requestSubmit: () => { this.submits++; } }; }
    getAttribute(name: string) { return this.attributes_.get(name) ?? null; }
    hasAttribute(name: string) { return this.attributes_.has(name); }
    toggleAttribute(name: string, on: boolean) {
        if (on) this.attributes_.set(name, ''); else this.attributes_.delete(name);
        const watched: string[] = (this.constructor as any).observedAttributes ?? [];
        if (watched.includes(name)) (this as any).attributeChangedCallback();
    }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let browser: StandIns;
let Button: new () => any;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeHost);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./Button.ts?disabled-${Math.random()}`);
    Button = tags.get('app-button')!;
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const isOff = (el: any): boolean => /<button [^>]*\sdisabled[\s>]/.test(el.shadowRoot.innerHTML);

test('the button inside is off while the element says disabled, and on again after', () => {
    const el = new Button();
    el.connectedCallback();
    expect(isOff(el)).toBe(false);
    el.toggleAttribute('disabled', true);
    expect(isOff(el)).toBe(true);
    el.toggleAttribute('disabled', false);
    expect(isOff(el)).toBe(false);
});

test('one drawn as disabled starts that way', () => {
    const el = new Button();
    el.toggleAttribute('disabled', true);
    el.connectedCallback();
    expect(isOff(el)).toBe(true);
});

/** A click as the host sees it: what the listeners that were added after the button's own get to see of it. */
const click = (el: any) => {
    const event = { stopped: false, prevented: false, stopImmediatePropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    for (const l of el.listeners) { if (!event.stopped) l.fn(event); }
    return event;
};

test('a click on a disabled or loading button goes no further and sends nothing', () => {
    const el = new Button();
    el.setAttribute?.('type', 'submit');
    el.getAttribute = (n: string) => (n === 'type' ? 'submit' : null);
    el.connectedCallback();
    expect(click(el).stopped).toBe(false);
    expect(el.submits).toBe(1);

    el.toggleAttribute('disabled', true);
    expect(click(el).stopped).toBe(true);
    el.toggleAttribute('disabled', false);
    el.loading = true;
    expect(click(el).stopped).toBe(true);
    expect(el.submits).toBe(1);
});
