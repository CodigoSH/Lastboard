import { describe, expect, test } from 'bun:test';
import type { GridItem } from '../../../types';
import { countSeen, holdsData, keptHidden, samePerson, toggled, toSave, undecided, visibleItems, type Person } from './shareState';

const item = (id: number, type: string, widgetId?: string, parent?: number) =>
    ({ id, type, x: 1, y: 1, w: 1, h: 1, parent_id: parent, content: JSON.stringify(widgetId ? { widgetId } : { label: String(id) }) }) as unknown as GridItem;

// A bookmark, a section with two, an empty section, a clock and two widgets with data.
const board = [item(1, 'bookmark'), item(2, 'section'), item(3, 'bookmark', undefined, 2), item(4, 'bookmark', undefined, 2),
    item(5, 'section'), item(6, 'widget', 'clock'), item(7, 'widget', 'docker'), item(8, 'widget', 'something-new')];
const seen = (chosen = {}) => [...visibleItems(board, chosen)].sort((a, b) => a - b);
const person = (over: Partial<Person> = {}): Person => ({ id: 9, name: 'Ana', avatar: '', active: true, shared: true, items: {}, ...over });

describe('what a person sees of a board', () => {
    test('all but the widgets with data, and one of a kind not known counts as such', () => {
        expect(seen()).toEqual([1, 2, 3, 4, 5, 6]);
        expect(board.filter(holdsData).map(i => i.id)).toEqual([7, 8]);
    });
    test('what was decided goes before the rule', () => expect(seen({ 1: false, 6: false, 7: true })).toEqual([2, 3, 4, 5, 7]));
    test('nothing of a hidden section, whatever was decided inside', () => expect(seen({ 2: false, 3: true })).toEqual([1, 5, 6]));
    test('no section whose contents are all hidden, and an empty one stays', () => expect(seen({ 3: false, 4: false })).toEqual([1, 5, 6]));
    test('sections are not counted', () => expect(countSeen(board, { 3: false })).toEqual({ seen: 3, total: 6 }));
});

describe('pressing an item', () => {
    const after = (chosen: Record<number, boolean>, ...ids: number[]) => seen(ids.reduce((c, id) => toggled(board, c, id), chosen));
    test('hides what is shown and shows what is hidden', () => {
        expect(after({}, 1)).not.toContain(1);
        expect(after({}, 1, 1)).toContain(1);
        expect(after({}, 7)).toContain(7);
    });
    test('a section takes its contents along, both ways', () => {
        expect(after({}, 2)).toEqual([1, 5, 6]);
        expect(after({ 3: false }, 2, 2)).toEqual([1, 2, 3, 4, 5, 6]);
    });
    test('showing one of a hidden section brings the section back with that one alone', () => {
        expect(after({}, 2, 3)).toEqual([1, 2, 3, 5, 6]);
        expect(after({ 2: false }, 3)).toEqual([1, 2, 3, 5, 6]);
    });
    test('hiding the last one hides the section, and one pressed again returns', () => {
        expect(after({}, 3, 4)).toEqual([1, 5, 6]);
        expect(after({}, 3, 4, 4)).toEqual([1, 2, 4, 5, 6]);
    });
    test('leaves what it was given as it was', () => {
        const chosen = { 1: true };
        toggled(board, chosen, 1);
        expect(chosen).toEqual({ 1: true });
        expect(toggled(board, chosen, 99)).toBe(chosen);
    });
});

describe('what came since it is shared', () => {
    test('is the widgets with data nobody answered for', () => expect([...undecided(board, person({ items: { 7: false } }))]).toEqual([8]));
    test('is nothing for somebody it was never shared with, or is not now', () => {
        expect(undecided(board, person({ shared: false })).size).toBe(0);
        expect(undecided(board, person({ active: false })).size).toBe(0);
    });
    test('leaving them hidden answers for them, and changes nothing else', () => {
        const kept = keptHidden(board, { 7: true });
        expect(kept).toEqual({ 7: true, 8: false });
        expect(undecided(board, person({ items: kept })).size).toBe(0);
    });
});

describe('what is saved', () => {
    test('the first time answers for every widget with data', () =>
        expect(toSave(board, person({ shared: false, items: { 7: true } }))).toEqual({ id: 9, active: true, items: { 7: true, 8: false } }));
    test('later, a widget still to decide stays so', () => expect(toSave(board, person()).items).toEqual({}));
    test('a change is of access or of any item', () => {
        expect(samePerson(person(), person())).toBe(true);
        expect(samePerson(person(), person({ active: false }))).toBe(false);
        expect(samePerson(person(), person({ items: { 7: false } }))).toBe(false);
        expect(samePerson(person({ items: { 7: false } }), person())).toBe(false);
    });
});
