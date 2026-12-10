import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// The monitoring widget keeps which services it shows, and none named means all of them. The list they are
// picked from is fetched after the window opens, and saving without it must not change what was chosen.

type Row = { id: number; checked: boolean };

/** A dialog whose only fields are the rows of the service list, as many as have arrived. */
class FakeHost {
    shadowRoot: any = null;
    rows: Row[] = [];
    attachShadow() {
        const box = (r: Row) => ({ checked: r.checked, dataset: { id: String(r.id) } });
        this.shadowRoot = {
            adoptedStyleSheets: [], innerHTML: '',
            addEventListener() {}, getElementById: () => null, querySelector: () => null,
            querySelectorAll: (selector: string) => {
                if (selector === '.monitor-service:checked') return this.rows.filter(r => r.checked).map(box);
                if (selector === '.monitor-service' || selector === '.monitor-service-item') return this.rows.map(box);
                return [];
            },
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
let browser: StandIns;
let Modal: new () => any;
let originalUpdate: unknown;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHost, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'customElements', {
        value: { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) },
        configurable: true, writable: true,
    });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./WidgetConfigModal.ts?selection-${Math.random()}`);
    Modal = tags.get('widget-config-modal')!;
    const { dashboardService } = await import('../../../services/dashboardService');
    originalUpdate = (dashboardService as any).updateItem;
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterEach(async () => {
    const { dashboardService } = await import('../../../services/dashboardService');
    const { dashboardStore } = await import('../../../store/dashboardStore');
    (dashboardService as any).updateItem = originalUpdate;
    Object.assign((dashboardStore as any).state, { items: [], currentDashboardId: null });
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

/** What a save of the window writes, with these rows in its list. */
async function saved(content: Record<string, unknown>, rows: Row[]) {
    const { dashboardStore } = await import('../../../store/dashboardStore');
    const { dashboardService } = await import('../../../services/dashboardService');
    const item = { id: 9, type: 'widget', x: 1, y: 1, w: 2, h: 2, content: JSON.stringify({ widgetId: 'monitor', ...content }) };
    Object.assign((dashboardStore as any).state, { items: [item], currentDashboardId: 1 });
    const written: Array<Record<string, any>> = [];
    (dashboardService as any).updateItem = async (u: { content: string }) => { written.push(JSON.parse(u.content)); };

    const modal = new Modal();
    modal.currentItem = { ...item };
    modal.rows = rows;
    modal._look = { ...modal._look, edge: '#222222' };
    modal._widgetTitle = 'Mine';
    modal._showSaveError = () => {};
    modal.close = () => {};
    await modal.save();

    expect(written).toHaveLength(1);
    return written[0]!;
}

const row = (id: number, checked = true): Row => ({ id, checked });

describe('saving the monitoring widget before its list of services is there', () => {
    test('keeps the services that were chosen, and their order', async () => {
        const out = await saved({ items: [3, 5], itemOrder: [5, 3, 8] }, []);
        expect(out.items).toEqual([3, 5]);
        expect(out.itemOrder).toEqual([5, 3, 8]);
    });

    test('still saves the rest of its settings', async () => {
        const out = await saved({ items: [3] }, []);
        expect(out).toMatchObject({ title: 'Mine', borderColor: '#222222', refreshSec: 60 });
    });

    test('does not make a choice for a widget that had none', async () => {
        const out = await saved({}, []);
        expect(out).not.toHaveProperty('items');
    });
});

describe('saving the monitoring widget with its list of services', () => {
    test('stores no names when every service is ticked, so a new one is shown too', async () => {
        expect((await saved({ items: [3] }, [row(3), row(5)])).items).toEqual([]);
    });

    test('stores the ticked ones', async () => {
        expect((await saved({ items: [] }, [row(3), row(5, false), row(8)])).items).toEqual([3, 8]);
    });

    // As the widget has always read it: with nobody named, it shows them all.
    test('stores no names when none is ticked', async () => {
        expect((await saved({ items: [3] }, [row(3, false), row(5, false)])).items).toEqual([]);
    });
});
