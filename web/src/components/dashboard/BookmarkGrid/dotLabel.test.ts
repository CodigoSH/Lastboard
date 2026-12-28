import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// What a screen reader is told about a status dot. A dot with no status has no check under way: it may have
// been refused one, or its check may have gone unanswered.

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
let browser: StandIns;
let draw: (state: any) => string;
let Grid: new () => any;
let users: any;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    Object.defineProperty(globalThis, 'HTMLElement', { value: class { attachShadow() { return null; } }, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'customElements', {
        value: { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) },
        configurable: true, writable: true,
    });
    ({ template: draw } = await import('./BookmarkGrid.template'));
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./BookmarkGrid.ts?label-${Math.random()}`);
    Grid = tags.get('bookmark-grid')!;
    ({ userStore: users } = await import('../../../store/userStore'));
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    users.getUser = () => ({ role: 'admin' });
});
afterAll(() => {
    delete users.getUser;
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const CASES = [
    ['up', 'status.online'],
    ['down', 'status.unreachable'],
    ['pending', 'status.checking'],
    [undefined, 'monitor.status_unknown'],
] as const;

const bookmark = (status: string | undefined) => ({
    id: 7, type: 'bookmark', x: 1, y: 1, w: 1, h: 1, status,
    content: JSON.stringify({ label: 'A', url: 'http://a.test', statusCheck: true }),
});

describe('the label of a status dot', () => {
    for (const [status, label] of CASES) {
        test(`drawn ${status ?? 'with no status'}`, () => {
            const html = draw({ bookmarks: [bookmark(status)], isEditing: false, isLoading: false });
            expect(html.match(/class="status-indicator[^>]*?aria-label="([^"]*)"/)?.[1]).toBe(label);
        });

        test(`repainted to ${status ?? 'no status'}`, () => {
            let said: string | undefined;
            const indicator = { classList: { add() {}, remove() {} }, setAttribute: (_: string, v: string) => { said = v; } };
            const grid = {
                shadowRoot: { querySelector: () => ({ querySelector: () => indicator }) },
                _tipCache: new Map(),
            };
            const was = status === 'up' ? 'down' : 'up';
            (Grid.prototype as any).updateStatusIndicators.call(grid, [bookmark(was)], [bookmark(status)]);
            expect(said).toBe(label);
        });
    }
});

// The icon on a service widget's pill comes from what the widget stored: an address on this board or an
// https one. "//host" is neither: it is another site's, whatever scheme the page was opened with.
describe('the icon on a service widget pill', () => {
    const service = (icon: string) => ({
        id: 9, type: 'widget', x: 1, y: 1, w: 3, h: 2,
        content: JSON.stringify({ widgetId: 'service', title: 'DNS', service: 'adguard', url: 'http://a.test', icon }),
    });
    const pill = (icon: string) => draw({ bookmarks: [service(icon)], isEditing: false, isLoading: false });

    test('an https address is drawn', () => {
        expect(pill('https://cdn.test/a.png')).toContain('class="widget-title__icon"');
    });
    test('an address on this board is drawn', () => {
        expect(pill('/api/icon/a.png')).toContain('class="widget-title__icon"');
    });
    test('a service\'s own logo is served from here', () => {
        expect(pill('adguard-home')).toContain('class="widget-title__icon" src="/images/services/adguard-home.webp"');
    });
    test('a protocol-relative address is not', () => {
        expect(pill('//evil.test/a.png')).not.toContain('widget-title__icon');
    });
});
