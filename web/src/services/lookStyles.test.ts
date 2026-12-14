import { describe, expect, test } from 'bun:test';
import { readStyles, storedStyle, styleIsFor, STYLE_NAME_MAX, STYLES_MAX } from './lookStyles';
import { PLAIN_LOOK } from './widgetLook';

describe('saved styles', () => {
    test('a style comes back as it was saved', () => {
        const style = { name: 'Living room', look: { ...PLAIN_LOOK, accent: '#f87171', bg: 'tint' as const, pill: 'fill' as const, edge: '#4ade80', width: 3 } };
        expect(readStyles(JSON.parse(JSON.stringify([storedStyle(style)])))).toEqual([style]);
    });

    test('a style is for the kind it was saved from, and one with no kind for all of them', () => {
        const style = { name: 'Flat', kind: 'bookmark' as const, look: PLAIN_LOOK };
        const [read] = readStyles(JSON.parse(JSON.stringify([storedStyle(style)])));
        expect(read).toEqual(style);
        expect([styleIsFor(read, 'bookmark'), styleIsFor(read, 'widget'), styleIsFor(read, 'section')]).toEqual([true, false, false]);
        const [old, odd] = readStyles([{ name: 'a', content: {} }, { name: 'b', kind: 'other', content: {} }]);
        expect([old.kind, odd.kind]).toEqual([undefined, undefined]);
        expect(styleIsFor(old, 'section')).toBe(true);
    });

    test('what is not a style is left out, and what one says is read like a tile’s', () => {
        const read = readStyles([null, 5, { name: 'x' }, { name: 'n'.repeat(200), content: { look: { accent: 'red"><b>' }, borderColor: 'x;' } }]);
        expect(read).toEqual([{ name: 'n'.repeat(STYLE_NAME_MAX), look: PLAIN_LOOK }]);
        expect(readStyles({})).toEqual([]);
        expect(readStyles(Array.from({ length: STYLES_MAX + 5 }, () => ({ name: 'a', content: {} }))).length).toBe(STYLES_MAX);
    });
});
