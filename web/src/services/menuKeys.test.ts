import { describe, expect, test } from 'bun:test';
import { arrowTarget } from './menuKeys';

describe('moving through a list of choices with the keyboard', () => {
    const items = ['a', 'b', 'c'];

    test('the arrows go round, from nowhere too', () => {
        expect(arrowTarget('ArrowDown', items, null)).toBe('a');
        expect(arrowTarget('ArrowUp', items, null)).toBe('c');
        expect(arrowTarget('ArrowDown', items, 'c')).toBe('a');
        expect(arrowTarget('ArrowUp', items, 'a')).toBe('c');
    });

    test('Home and End go to the ends, and other keys nowhere', () => {
        expect(arrowTarget('Home', items, 'b')).toBe('a');
        expect(arrowTarget('End', items, 'b')).toBe('c');
        expect(arrowTarget('x', items, 'b')).toBeNull();
        expect(arrowTarget('ArrowDown', [], null)).toBeNull();
    });
});
