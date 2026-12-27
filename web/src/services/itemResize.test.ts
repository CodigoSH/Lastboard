import { describe, expect, test } from 'bun:test';
import { checkSize, constrainSize, resizeLimits } from './itemResize';
import { collisionService } from './collisionService';
import type { GridItem } from '../types';

const widget = (id: number, widgetId: string, x: number, y: number, w: number, h: number): GridItem =>
    ({ id, type: 'widget', x, y, w, h, content: JSON.stringify({ widgetId }) } as GridItem);
const section = (id: number, x: number, y: number, w: number, h: number): GridItem =>
    ({ id, type: 'section', x, y, w, h, content: '{}' } as GridItem);
const bookmark = (id: number, x: number, y: number, parent?: number, w = 1, h = 1): GridItem =>
    ({ id, type: 'bookmark', x, y, w, h, parent_id: parent, content: '{}' } as GridItem);

describe('itemResize', () => {
    test('the limits are the ones the corner handle keeps', () => {
        expect(resizeLimits(widget(1, 'notepad', 1, 1, 2, 2))).toMatchObject({ minW: 2, minH: 2 });
        expect(resizeLimits(widget(1, 'Clock', 1, 1, 2, 1))).toMatchObject({ minW: 2, minH: 1 });
        expect(resizeLimits(widget(1, 'weather', 1, 1, 2, 1))).toMatchObject({ minW: 2 });
        expect(resizeLimits(widget(1, 'docker', 1, 1, 1, 1))).toMatchObject({ minW: 1, minH: 1, maxW: 12 });
        expect(resizeLimits(bookmark(1, 1, 1))).toMatchObject({ maxW: 2, maxH: 2 });
        // A widget whose content cannot be read has no minimum to keep.
        expect(resizeLimits({ type: 'widget', content: '{nope' } as GridItem)).toMatchObject({ minW: 1, minH: 1 });
    });

    test('a size is brought into the limits', () => {
        expect(constrainSize(1, 1, widget(1, 'notepad', 1, 1, 2, 2))).toEqual({ w: 2, h: 2 });
        expect(constrainSize(30, 30, section(1, 1, 1, 2, 2))).toEqual({ w: 12, h: 12 });
        expect(constrainSize(5, 5, bookmark(1, 1, 1))).toEqual({ w: 2, h: 2 });
    });

    test('the same size is always possible', () => {
        const a = widget(1, 'clock', 1, 1, 2, 1);
        expect(checkSize(a, { w: 2, h: 1 }, [a], 12)).toEqual({ ok: true, eject: 0 });
    });

    test('under the minimum is said apart from having no room, and says what the minimum is', () => {
        const a = widget(1, 'clock', 1, 1, 2, 1);
        expect(checkSize(a, { w: 1, h: 1 }, [a], 12)).toEqual({ ok: false, reason: 'small', min: { w: 2, h: 1 } });
        const note = widget(2, 'notepad', 5, 1, 2, 2);
        expect(checkSize(note, { w: 2, h: 1 }, [note], 12)).toMatchObject({ ok: false, reason: 'small' });
    });

    test('a neighbour in the way, or the edge of the board, leave no room', () => {
        const a = widget(1, 'docker', 1, 1, 2, 2);
        const next = widget(2, 'docker', 4, 1, 2, 2);
        expect(checkSize(a, { w: 3, h: 2 }, [a, next], 12)).toEqual({ ok: true, eject: 0 });
        expect(checkSize(a, { w: 4, h: 2 }, [a, next], 12)).toEqual({ ok: false, reason: 'blocked' });
        const last = widget(3, 'docker', 11, 1, 2, 1);
        expect(checkSize(last, { w: 3, h: 1 }, [last], 12)).toEqual({ ok: false, reason: 'edge' });
        // A board with fewer columns ends sooner.
        const narrow = widget(4, 'docker', 5, 1, 2, 1);
        expect(checkSize(narrow, { w: 3, h: 1 }, [narrow], 6)).toEqual({ ok: false, reason: 'edge' });
        expect(checkSize(narrow, { w: 2, h: 3 }, [narrow], 6)).toEqual({ ok: true, eject: 0 });
    });

    test('a section that gets smaller says how many it would let go of', () => {
        const s = section(1, 1, 1, 4, 2);
        const kids = [bookmark(10, 1, 1, 1), bookmark(11, 2, 1, 1), bookmark(12, 3, 1, 1), bookmark(13, 4, 1, 1)];
        const all = [s, ...kids];
        expect(checkSize(s, { w: 4, h: 1 }, all, 12)).toEqual({ ok: true, eject: 0 });
        expect(checkSize(s, { w: 2, h: 1 }, all, 12)).toEqual({ ok: true, eject: 2 });
        // Growing lets go of nothing.
        expect(checkSize(s, { w: 5, h: 3 }, all, 12)).toEqual({ ok: true, eject: 0 });
    });

    test('a section cannot grow over the item below it', () => {
        const s = section(1, 1, 1, 3, 2);
        const below = widget(2, 'docker', 1, 3, 3, 1);
        expect(checkSize(s, { w: 3, h: 3 }, [s, below], 12)).toEqual({ ok: false, reason: 'blocked' });
        expect(checkSize(s, { w: 3, h: 2 }, [s, below], 12)).toEqual({ ok: true, eject: 0 });
    });

    test('what a smaller section keeps is placed where the section would show it', () => {
        const kids = [bookmark(10, 1, 1, 1), bookmark(11, 2, 1, 1), bookmark(12, 3, 1, 1), bookmark(13, 4, 1, 1)];
        const plan = collisionService.planSectionResize(kids, 2, 2);
        expect(plan.eject).toHaveLength(0);
        expect(plan.layout.map(k => [k.id, k.x, k.y])).toEqual([[10, 1, 1], [11, 2, 1], [12, 1, 2], [13, 2, 2]]);
        const small = collisionService.planSectionResize(kids, 2, 1);
        expect(small.layout.map(k => k.id)).toEqual([10, 11]);
        expect(small.eject.map(k => k.id)).toEqual([12, 13]);
    });
});

describe('the size of what is in a section', () => {
    // A 4x2 section far from the corner of the board, and a neighbour on the board at the cells its own things use.
    const box = section(1, 6, 5, 4, 2);
    const inside = bookmark(2, 1, 1, 1);
    const next = bookmark(3, 2, 1, 1);
    const outside = bookmark(4, 1, 1);
    const all = [box, inside, next, outside];

    test('is measured against what is beside it in the section, not against the board', () => {
        expect(checkSize(inside, { w: 2, h: 1 }, all, 12)).toEqual({ ok: false, reason: 'blocked' });
        expect(checkSize(inside, { w: 1, h: 2 }, all, 12)).toEqual({ ok: true, eject: 0 });
        expect(checkSize(next, { w: 2, h: 2 }, all, 12)).toEqual({ ok: true, eject: 0 });
    });
    test('and does not go past the edges of the section', () => {
        const last = bookmark(5, 4, 2, 1);
        expect(checkSize(last, { w: 2, h: 1 }, [box, last], 12)).toEqual({ ok: false, reason: 'edge' });
        expect(checkSize(last, { w: 1, h: 2 }, [box, last], 12)).toEqual({ ok: false, reason: 'edge' });
    });
});

test('what is in a section can be moved a cell along inside it, over where it was', () => {
    const box = section(1, 3, 3, 4, 2);
    const big = bookmark(2, 1, 1, 1, 2, 2);
    const to = (x: number, others: GridItem[] = []) => collisionService.calculateDropValidity({ x, y: 3, w: 2, h: 2, id: 2 }, [box, big, ...others], 12);
    expect(to(4)).toMatchObject({ valid: true, targetGroup: { id: 1 } });
    expect(to(4, [bookmark(3, 3, 1, 1)]).valid).toBe(false);
    // Out of the section, half in it, is nowhere.
    expect(to(6).valid).toBe(false);
});
