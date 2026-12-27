import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, type StandIns } from '../testing/standIns';
import type { GridItem } from '../types';

let browser: StandIns;
let board: typeof import('./board');
beforeAll(async () => {
    browser = install();
    board = await import('./board');
    await browser.settle();
});
afterAll(async () => { await browser.updateCheckDone(); browser.restore(); });

const item = (id: number, y: number, h: number, parent_id?: number) => ({ id, type: 'bookmark', x: 1, y, w: 1, h, parent_id, content: '{}' }) as unknown as GridItem;

describe('the rows of a board with things left out', () => {
    const rows = (...items: GridItem[]) => board.closeRows(items).map(i => i.y);
    test('close up where nothing is left', () => expect(rows(item(1, 1, 1), item(2, 5, 1))).toEqual([1, 2]));
    test('stay where something still stands beside the hole', () => expect(rows(item(1, 1, 3), item(2, 3, 1), item(3, 4, 1))).toEqual([1, 3, 4]));
    test('inside a section are its own', () => expect(rows(item(1, 4, 2), item(2, 2, 1, 1))).toEqual([1, 2]));
});

describe('the board an element stands on', () => {
    const el = (host?: object) => ({ getRootNode: () => ({ host }) }) as unknown as Element;
    test('is the one shown by what holds it, and the open one otherwise', async () => {
        const { dashboardStore } = await import('../store/dashboardStore');
        const shown = new board.ShownBoard([]);
        expect(board.boardOf(el({ shown }))).toBe(shown);
        expect(board.boardOf(el({}))).toBe(dashboardStore as never);
        expect(board.boardOf(el())).toBe(dashboardStore as never);
        expect(shown.readOnly).toBe(true);
    });
    test('is told to the server when a widget is read as somebody', async () => {
        const asked: unknown[] = [];
        browser.setFetch(async (url, init) => { asked.push(url, JSON.parse(String(init?.body))); return new Response('{}', { status: 200 }); });
        await board.readShared(el({ shown: new board.ShownBoard([], { as: 4, items: { 7: true } }) }), 7, { want: 'x' });
        await board.readShared(el(), 8);
        expect(asked).toEqual(['/api/widget/7/shared', { as: 4, items: { 7: true }, want: 'x' }, '/api/widget/8/shared', {}]);
    });
});
