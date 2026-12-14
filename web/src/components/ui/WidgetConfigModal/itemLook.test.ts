import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';
import { PLAIN_LOOK } from '../../../services/widgetLook';

// Copying a look gives it to every item of one kind and touches nothing else.

let browser: StandIns;
let copy: typeof import('./itemLook').copyItemLook;
let store: any;
let answer = true;
let asked: string[] = [];
const written: { id: number; content: Record<string, any> }[] = [];
let documentQuery: typeof document.querySelector;

beforeAll(async () => {
    browser = install();
    ({ copyItemLook: copy } = await import('./itemLook'));
    ({ dashboardStore: store } = await import('../../../store/dashboardStore'));
    await browser.updateCheckDone();
    documentQuery = document.querySelector;
    document.querySelector = ((selector: string) => selector === 'confirmation-modal'
        ? { confirm: async (title: string) => { asked.push(title); return answer; } } : null) as any;
});
afterEach(() => {
    delete store.updateItem;
    Object.assign(store.state, { items: [] });
    written.length = 0;
    asked = [];
    answer = true;
});
afterAll(() => {
    document.querySelector = documentQuery;
    browser.restore();
});

const item = (id: number, type: string, content: object) => ({ id, type, x: 1, y: 1, w: 1, h: 1, content: JSON.stringify(content) });

function board() {
    store.state.items = [
        item(1, 'bookmark', { label: 'Alpha', url: 'http://alpha.test', borderColor: '#ef4444', borderWidth: 2 }),
        item(2, 'bookmark', { label: 'Beta', borderColor: '#4ade80', borderWidth: 3, look: { corners: 'round' } }),
        item(3, 'section', { title: 'Media' }),
        item(4, 'widget', { widgetId: 'clock' }),
    ];
    store.updateItem = async (next: { id: number; content: string }) => { written.push({ id: next.id, content: JSON.parse(next.content) }); };
}

const look = { ...PLAIN_LOOK, edge: '#4ade80', width: 3 as const, corners: 'round' as const };

describe('copying a look to the others of its kind', () => {
    test('gives it to the bookmarks that have another, keeping the rest of each', async () => {
        board();
        expect(await copy(look, 'bookmark')).toBe(true);
        expect(written).toEqual([{ id: 1, content: { label: 'Alpha', url: 'http://alpha.test', borderColor: '#4ade80', borderWidth: 3, look: { corners: 'round' } } }]);
    });

    test('gives the sections\' to sections and to nothing else', async () => {
        board();
        await copy(look, 'section');
        expect(written.map(w => w.id)).toEqual([3]);
    });

    test('changes nothing when the answer is no', async () => {
        board();
        answer = false;
        await copy(look, 'bookmark');
        expect(asked).toHaveLength(1);
        expect(written).toEqual([]);
    });
});
