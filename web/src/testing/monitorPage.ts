/**
 * The monitoring page in Bun, without a DOM: the stand-ins of a browser, a shadow root that keeps what is
 * written in it, and the page's element to build on them.
 */
import { install, StandIns } from './standIns';

/** The page's shadow root: an element for each id of the markup last written to it, each keeping what is written in it. */
class FakeHost {
    shadowRoot: any = null;
    attributes_ = new Set<string>();
    parts = new Map<string, { writes: number; html: string }>();
    setAttribute(name: string) { this.attributes_.add(name); }
    removeAttribute(name: string) { this.attributes_.delete(name); }
    hasAttribute(name: string) { return this.attributes_.has(name); }
    toggleAttribute(name: string, on: boolean) { if (on) this.setAttribute(name); else this.removeAttribute(name); }
    attachShadow() {
        const host = this;
        let markup = '';
        const part = () => {
            const el = {
                writes: 0, html: '', scrollTop: 0, firstChild: null,
                set innerHTML(v: string) { el.writes++; el.html = v; },
                get innerHTML() { return el.html; },
                classList: { add() {}, remove() {}, toggle() {} },
                querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, setAttribute() {},
                contains: () => false, showModal() {}, close() {},
            };
            return el;
        };
        this.shadowRoot = {
            adoptedStyleSheets: [], activeElement: null,
            set innerHTML(v: string) { markup = v; host.parts.clear(); },
            addEventListener() {}, removeEventListener() {},
            getElementById: (id: string) => {
                if (!markup.includes(`id="${id}"`)) return null;
                if (!host.parts.has(id)) host.parts.set(id, part());
                return host.parts.get(id);
            },
            querySelector: () => null, querySelectorAll: () => [],
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements', 'history'] as const;

export interface MonitorPageBench {
    browser: StandIns;
    /** The page's element: `new Page()`, then `build()`. */
    Page: new () => any;
    restore(): void;
}

/**
 * To be called in `beforeAll`, with `restore()` in `afterAll`. What the translator says is the key, with its
 * values as JSON after it, whatever the dictionary holds.
 */
export async function monitorPageBench(): Promise<MonitorPageBench> {
    const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
    const browser = install();
    Object.assign((globalThis as any).location, { pathname: '/', search: '', hash: '' });
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeHost);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    define('history', { pushState() {}, replaceState() {}, go() {}, back() {} });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`../components/ui/MonitorPage/MonitorPage.ts?bench-${Math.random()}`);
    const { i18n } = await import('../services/i18n') as { i18n: any };
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    i18n.t = (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key);
    return {
        browser,
        Page: tags.get('monitor-page')!,
        restore() {
            // The stub was set on the translator itself, over the class's own method.
            delete i18n.t;
            for (const [name, d] of before) {
                if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
            }
            browser.restore();
        },
    };
}
