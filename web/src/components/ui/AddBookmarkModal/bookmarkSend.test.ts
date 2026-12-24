import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { PLAIN_LOOK } from '../../../services/widgetLook';

// Saving a bookmark waits while the server stores its icon. In that wait the form can be sent again, closed,
// or filled with another bookmark, and none of it may change what was sent.

/** A dialog with the form's save button and nothing else: every other lookup comes back empty. */
class FakeHost {
    shadowRoot: any = null;
    button = { loading: false };
    isOpen = false;
    attachShadow() {
        const host = this;
        const dialog = {
            get open() { return host.isOpen; },
            showModal: () => { host.isOpen = true; },
            close: () => { host.isOpen = false; },
        };
        this.shadowRoot = {
            adoptedStyleSheets: [],
            // New markup brings a new button.
            set innerHTML(_: string) { host.button = { loading: false }; },
            addEventListener() {}, removeEventListener() {},
            getElementById: (id: string) => (id === 'modal' ? dialog : null),
            querySelector: (selector: string) => (selector === 'app-button[type="submit"]' ? host.button : null),
            querySelectorAll: () => [],
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
const STORE = ['addItem', 'updateItem'] as const;
let browser: StandIns;
let Modal: new () => any;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHost, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'customElements', {
        value: { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) },
        configurable: true, writable: true,
    });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./AddBookmarkModal.ts?send-${Math.random()}`);
    Modal = tags.get('add-bookmark-modal')!;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterEach(async () => {
    const { dashboardStore } = await import('../../../store/dashboardStore');
    // The stubs were set on the store itself, over the class's own methods.
    for (const name of STORE) delete (dashboardStore as any)[name];
    Object.assign((dashboardStore as any).state, { items: [], currentDashboardId: null });
    delete (globalThis as any).notifier;
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

type Written = { id?: number; content: Record<string, any> };

/** The dialog, a board, and a server that stores an icon only when told to. */
async function opened() {
    const { dashboardStore } = await import('../../../store/dashboardStore');
    const state = (dashboardStore as any).state;
    Object.assign(state, { items: [], currentDashboardId: 2 });

    const w = {
        modal: new Modal(),
        added: [] as Written[],
        updated: [] as Written[],
        notices: [] as string[],
        refuse: false,
        /** The icon downloads waiting for an answer, in the order they were asked. */
        waiting: [] as Array<() => void>,
        switchBoard() { state.currentDashboardId = 3; },
        /** Fills the form as a person typing would. */
        type(title: string) {
            w.modal.bookmarkTitle = title;
            w.modal.url = `${title.toLowerCase()}.test`;
            w.modal.selectedIconName = `https://icons.test/${title}.png`;
        },
        send: () => w.modal.submitHandler({ preventDefault() {} }) as Promise<void>,
        /** Lets the saves reach the download, then answers the downloads asked so far. */
        async iconsArrive() {
            await w.settled();
            for (const answer of w.waiting.splice(0)) answer();
        },
        settled: () => new Promise<void>(r => setTimeout(r, 0)),
    };

    browser.setFetch(async (_url, init) => {
        const { source } = JSON.parse(String(init?.body));
        await new Promise<void>(r => w.waiting.push(r));
        return new Response(JSON.stringify({ url: `/api/icons/${source.split('/').pop()}` }), { status: 200 });
    });
    const keep = (list: Written[]) => async (item: { id?: number; content: string }) => {
        if (w.refuse) throw Object.assign(new Error('error.conflict'), { status: 409 });
        list.push({ ...(item.id ? { id: item.id } : {}), content: JSON.parse(item.content) });
        return item;
    };
    (dashboardStore as any).addItem = keep(w.added);
    (dashboardStore as any).updateItem = keep(w.updated);
    (globalThis as any).notifier = { show: (said: string | { message: string }) => { w.notices.push(typeof said === 'string' ? said : said.message); } };

    w.modal.open();
    return w;
}

const stored = (title: string, more: Record<string, unknown> = {}) => ({
    id: title === 'Alpha' ? 11 : 12,
    content: JSON.stringify({ label: title, url: `http://${title.toLowerCase()}.test`, icon: '', iconName: `https://icons.test/${title}.png`, ...more }),
});

// The editor has no field for a description: one comes with an import and goes out with the export.
describe('the description of a bookmark', () => {
    async function save(w: Awaited<ReturnType<typeof opened>>) {
        const sent = w.send();
        await w.iconsArrive();
        await sent;
    }

    test('stays on an imported bookmark that is edited', async () => {
        const { bookmarkRequest } = await import('../../../services/importPlan');
        const imported = bookmarkRequest(2, 7, {
            title: 'Alpha', url: 'http://alpha.test', icon: 'https://icons.test/Alpha.png', description: 'The media server', x: 1, y: 1,
        } as any);
        const w = await opened();
        w.modal.openForEdit({ id: 11, content: imported.content });
        w.modal.bookmarkTitle = 'Renamed';
        await save(w);
        expect(w.updated[0]!.content).toMatchObject({ label: 'Renamed', description: 'The media server' });
    });

    test('does not pass to a new bookmark made after the edit', async () => {
        const w = await opened();
        w.modal.openForEdit(stored('Alpha', { description: 'About Alpha' }));
        w.modal.close();
        w.modal.open();
        w.type('Gamma');
        await save(w);
        expect(w.added[0]!.content.description).toBe('');
    });

    test('does not pass to another bookmark that has none', async () => {
        const w = await opened();
        w.modal.openForEdit(stored('Alpha', { description: 'About Alpha' }));
        w.modal.close();
        w.modal.openForEdit(stored('Beta'));
        await save(w);
        expect(w.updated[0]!.content.description).toBe('');
    });

    test('is the one of the bookmark that was sent, whatever is opened in the wait', async () => {
        const w = await opened();
        w.modal.openForEdit(stored('Alpha', { description: 'About Alpha' }));
        const sent = w.send();
        w.modal.close();
        w.modal.openForEdit(stored('Beta', { description: 'About Beta' }));
        await w.iconsArrive();
        await sent;
        expect(w.updated[0]).toMatchObject({ id: 11, content: { description: 'About Alpha' } });
    });

    test('keeps the look it was given when it is edited, and a new one has the theme\'s', async () => {
        const w = await opened();
        const look = { bg: 'tint', bgColor: '#60a5fa', tint: 20, corners: 'round' };
        w.modal.openForEdit(stored('Alpha', { borderColor: '#4ade80', borderWidth: 3, look }));
        await save(w);
        expect(w.updated[0]!.content).toMatchObject({ borderColor: '#4ade80', borderWidth: 3, look });
        w.modal.open();
        w.type('Gamma');
        await save(w);
        expect(w.added[0]!.content).toMatchObject({ borderColor: '', borderWidth: 1 });
        expect(w.added[0]!.content.look).toBeUndefined();
    });

    // The export reads it as text: anything else would leave the whole bookmark out of the file.
    test('that is not text is left empty', async () => {
        const w = await opened();
        w.modal.openForEdit(stored('Alpha', { description: { en: 'x' } }));
        await save(w);
        expect(w.updated[0]!.content.description).toBe('');
    });
});

describe('saving a bookmark while its icon is on the way', () => {
    test('adds one bookmark however many times the form is sent', async () => {
        const w = await opened();
        w.type('Alpha');
        const sends = [w.send(), w.send()];
        await w.settled();
        sends.push(w.send());
        await w.iconsArrive();
        await Promise.all(sends);
        expect(w.added).toHaveLength(1);
        expect(w.modal.isOpen).toBe(false);
    });

    test('shows the button busy, and gives it back when the save fails so it can be tried again', async () => {
        const w = await opened();
        w.type('Alpha');
        w.refuse = true;
        const first = w.send();
        expect(w.modal.button.loading).toBe(true);
        await w.iconsArrive();
        await first;
        expect(w.modal.button.loading).toBe(false);
        expect(w.modal.isOpen).toBe(true);
        expect(w.modal.bookmarkTitle).toBe('Alpha');

        w.refuse = false;
        const second = w.send();
        await w.iconsArrive();
        await second;
        expect(w.added).toHaveLength(1);
        expect(w.modal.isOpen).toBe(false);
    });

    test('a form that is not sent for lacking a title takes the next send', async () => {
        const w = await opened();
        await w.send();
        expect(w.modal.button.loading).toBe(false);
        w.type('Alpha');
        const sent = w.send();
        await w.iconsArrive();
        await sent;
        expect(w.added).toHaveLength(1);
    });

    test('saves what was in the form when it was sent', async () => {
        const w = await opened();
        w.type('Alpha');
        const edged = (edge: string) => ({ look: () => ({ ...PLAIN_LOOK, edge }), redraw() {} });
        w.modal.lookForm = edged('#111111');
        const sent = w.send();
        w.modal.lookForm = edged('#222222');
        w.modal.bookmarkTitle = 'Later';
        w.modal.url = 'later.test';
        w.modal.selectedIconName = 'https://icons.test/Later.png';
        await w.iconsArrive();
        await sent;
        expect(w.added[0]!.content).toMatchObject({ label: 'Alpha', url: 'http://alpha.test', borderColor: '#111111', icon: '/api/icons/Alpha.png', iconName: 'https://icons.test/Alpha.png' });
    });

    test('an edit that is closed in the wait is still that edit, with what it had', async () => {
        const w = await opened();
        w.modal.openForEdit(stored('Alpha'));
        const sent = w.send();
        w.modal.close();
        await w.iconsArrive();
        await sent;
        expect(w.added).toEqual([]);
        expect(w.updated).toHaveLength(1);
        expect(w.updated[0]).toMatchObject({ id: 11, content: { label: 'Alpha', url: 'http://alpha.test' } });
    });

    test('another bookmark opened in the wait is neither written nor closed', async () => {
        const w = await opened();
        w.modal.openForEdit(stored('Alpha'));
        const sent = w.send();
        w.modal.close();
        w.modal.openForEdit(stored('Beta'));
        await w.iconsArrive();
        await sent;
        expect(w.updated).toHaveLength(1);
        expect(w.updated[0]).toMatchObject({ id: 11, content: { label: 'Alpha', icon: '/api/icons/Alpha.png' } });
        expect(w.modal.isOpen).toBe(true);
        expect(w.modal.bookmarkTitle).toBe('Beta');
    });

    // Escape closes the dialog by itself, without close() being called.
    for (const next of ['a new bookmark', 'an edit']) {
        test(`${next} opened after the dialog closed itself can be sent while the first is on its way`, async () => {
            const w = await opened();
            w.type('Alpha');
            const first = w.send();
            w.modal.isOpen = false;
            if (next === 'an edit') w.modal.openForEdit(stored('Beta')); else { w.modal.open(); w.type('Beta'); }
            expect(w.modal.button.loading).toBe(false);
            const second = w.send();
            await w.iconsArrive();
            await Promise.all([first, second]);
            expect([...w.added, ...w.updated].map(a => a.content.label).sort()).toEqual(['Alpha', 'Beta']);
        });
    }

    for (const end of ['saved', 'refused']) {
        test(`the first save, ${end}, does not free the second to be sent twice`, async () => {
            const w = await opened();
            w.type('Alpha');
            const first = w.send();
            await w.settled();
            w.modal.close();
            w.modal.openForEdit(stored('Beta'));
            const second = w.send();
            await w.settled();
            w.refuse = end === 'refused';
            w.waiting.shift()!();
            await first;
            w.refuse = false;
            expect(w.modal.button.loading).toBe(true);
            const third = w.send();
            await w.iconsArrive();
            await Promise.all([second, third]);
            expect(w.updated).toHaveLength(1);
            expect(w.added).toHaveLength(end === 'saved' ? 1 : 0);
        });
    }

    for (const kind of ['a new bookmark', 'an edit']) {
        test(`${kind} is not written on another board, and says it was not saved`, async () => {
            const w = await opened();
            if (kind === 'an edit') w.modal.openForEdit(stored('Alpha')); else w.type('Alpha');
            const sent = w.send();
            w.modal.close();
            w.switchBoard();
            await w.iconsArrive();
            await sent;
            expect(w.added).toEqual([]);
            expect(w.updated).toEqual([]);
            expect(w.notices).toEqual(['error.save_refused']);
        });
    }
});
