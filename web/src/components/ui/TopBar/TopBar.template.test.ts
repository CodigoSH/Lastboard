import { afterAll, describe, expect, it } from 'bun:test';

// The bar takes its words from the translation service and draws the board switcher, an element of its own. Here
// there is no browser: what is missing is stood in for, and taken away after.
const g = globalThis as Record<string, unknown>;
const stubs: Record<string, unknown> = {
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    window: { addEventListener: () => undefined, removeEventListener: () => undefined, location: { search: '' } },
    HTMLElement: class {},
    customElements: { get: () => true, define: () => undefined },
};
const missing = Object.keys(stubs).filter(k => g[k] === undefined);
const real = g.fetch;
const noLanguage = navigator.language === undefined;
for (const k of missing) g[k] = stubs[k];
g.fetch = async () => new Response('{}');
if (noLanguage) Object.defineProperty(navigator, 'language', { value: 'en', configurable: true });
afterAll(() => {
    g.fetch = real;
    for (const k of missing) delete g[k];
    if (noLanguage) delete (navigator as { language?: string }).language;
});
const { template } = await import('./TopBar.template');
// The switcher's store loads the socket on its own. If it arrived with the window already taken away it would stay
// broken for every file after this one.
await import('../../../services/socketService');

type Props = Parameters<typeof template>[0];
const props = (over: Partial<Props> = {}): Props => ({
    title: 'Lastboard', editMode: false, selectMode: false, selectedCount: 0, searchActive: false, addMenuActive: false,
    drawerOpen: false, searchQuery: '', updateAvailable: false, isDemo: false, currentDashboardId: 1, projectLogo: true,
    isTouchDevice: false, monitoringOn: true, proxmoxOn: true, proxmoxOpen: false, dockerOn: true, dockerOpen: false,
    monitorOpen: false, user: { id: 1, username: 'boss', role: 'admin' }, ...over,
}) as unknown as Props;
const tag = (html: string, id: string) => html.match(new RegExp(`<[a-z]+[^>]*id="${id}"[^>]*>`))?.[0] ?? '';

describe('the top bar with a keyboard', () => {
    const icons = ['edit-toggle', 'drawer-toggle', 'monitor-toggle', 'proxmox-toggle', 'docker-toggle'];

    it('every icon can be reached, and says what it is', () => {
        const html = template(props());
        for (const id of icons) {
            expect(tag(html, id)).toContain('role="button"');
            expect(tag(html, id)).toContain('tabindex="0"');
            expect(tag(html, id)).toMatch(/aria-label="[^"]+"/);
        }
        expect(tag(html, 'search-icon')).toContain('tabindex="0"');
    });

    it('while the board is edited, the icons that do nothing are skipped and the add one is there', () => {
        const html = template(props({ editMode: true }));
        for (const id of icons.slice(1)) expect(tag(html, id)).toContain('tabindex="-1"');
        expect(tag(html, 'edit-toggle')).toContain('tabindex="0"');
        expect(tag(html, 'add-toggle')).toContain('role="button" tabindex="0"');
        expect(tag(html, 'add-toggle')).toContain('aria-expanded="false"');
        expect(tag(template(props({ editMode: true, addMenuActive: true })), 'add-toggle')).toContain('aria-expanded="true"');
    });
});

describe('the top bar on a board somebody else shared', () => {
    const shared = props({ sharedBoard: { id: 5, name: '<b>Family', shared_by: 'Marta' } } as Partial<Props>);

    it('names it, says it is read-only, and offers nothing that edits it or belongs to other pages', () => {
        const html = template(shared);
        expect(html).toContain('top-bar__shared');
        expect(html).not.toContain('<b>Family');
        for (const id of ['edit-toggle', 'monitor-toggle', 'proxmox-toggle', 'docker-toggle']) expect(tag(html, id)).toBe('');
        for (const id of ['search-icon', 'drawer-toggle']) expect(tag(html, id)).not.toBe('');
    });

    it('is the usual one on a board of the account', () => expect(template(props())).not.toContain('top-bar__shared'));
});
