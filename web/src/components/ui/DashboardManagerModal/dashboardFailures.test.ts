import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { listenForNotices, WORDS } from '../../../testing/failureNotices';

// Reordering and deleting boards write to the server, which can refuse them: the person has to hear it.

class FakeHost {
    shadowRoot: any = null;
    attachShadow() {
        this.shadowRoot = { adoptedStyleSheets: [], getElementById: () => null, querySelector: () => null };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
let browser: StandIns;
let Modal: new () => any;
let notices: Awaited<ReturnType<typeof listenForNotices>>;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHost, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'customElements', {
        value: { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) },
        configurable: true, writable: true,
    });
    await import(`./DashboardManagerModal.ts?failures-${Math.random()}`);
    Modal = tags.get('dashboard-manager-modal')!;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterEach(async () => {
    notices?.stop();
    const { dashboardStore } = await import('../../../store/dashboardStore');
    Object.assign((dashboardStore as any).state, { dashboards: [], currentDashboardId: null });
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

const boards = [{ id: 1, name: 'Home', position: 0, is_default: true }, { id: 2, name: 'Lab', position: 1 }];
const answer = (status: number, body: string) => new Response(body, { status });

/** A server that answers every write the same way, and lists the two boards. */
async function server(write: () => Response) {
    notices = await listenForNotices(WORDS);
    const writes: string[] = [];
    browser.setFetch(async (url, init) => {
        const method = init?.method ?? 'GET';
        if (method === 'GET') return answer(200, JSON.stringify(boards));
        writes.push(`${method} ${url}`);
        return write();
    });
    const { dashboardStore } = await import('../../../store/dashboardStore');
    Object.assign((dashboardStore as any).state, { dashboards: boards, currentDashboardId: 1 });
    return writes;
}

describe('saving a new order of the boards', () => {
    async function save() {
        const modal = new Modal();
        modal._dashboards = [boards[1], boards[0]];
        let closed = 0;
        modal._close = () => { closed++; };
        await modal._save();
        return { modal, closed: () => closed };
    }

    test('that is refused says why, and leaves the window open with the order made in it', async () => {
        const writes = await server(() => answer(403, 'error.forbidden\n'));
        const { modal, closed } = await save();
        expect(writes).toEqual(['PUT /api/dashboards/reorder']);
        expect(notices.said).toEqual([{ message: 'Not saved: You cannot do that', type: 'error' }]);
        expect(closed()).toBe(0);
        expect(modal._dashboards.map((d: { id: number }) => d.id)).toEqual([2, 1]);
    });

    test('that is taken closes the window and says nothing', async () => {
        await server(() => answer(200, '{"status":"reordered"}'));
        const { closed } = await save();
        expect(notices.said).toEqual([]);
        expect(closed()).toBe(1);
    });
});

describe('deleting a board', () => {
    /** Asks for the deletion and answers yes, as the confirmation window does. */
    async function confirmDeletion(id: number) {
        const { eventBus, EVENTS } = await import('../../../services/EventBus');
        const { deleteDashboard } = await import('./dashboardActions');
        let confirm!: () => unknown;
        const take = (e: CustomEvent) => { confirm = e.detail.onConfirm; };
        eventBus.on(EVENTS.SHOW_CONFIRMATION, take);
        deleteDashboard(id);
        eventBus.off(EVENTS.SHOW_CONFIRMATION, take);
        await confirm();
    }

    test('that is refused says why', async () => {
        const writes = await server(() => answer(400, 'error.cannot_delete_last_dashboard\n'));
        await confirmDeletion(2);
        expect(writes).toEqual(['DELETE /api/dashboards/2']);
        expect(notices.said).toEqual([{ message: 'Not saved: Keep one board', type: 'error' }]);
    });

    test('that is taken says nothing', async () => {
        await server(() => answer(200, '{"status":"deleted"}'));
        await confirmDeletion(2);
        expect(notices.said).toEqual([]);
    });
});
