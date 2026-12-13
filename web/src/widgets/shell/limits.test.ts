import { describe, expect, test } from 'bun:test';
import { falling, levelBy, ownPair, shownLimit, typedPair, validPair, type LimitMark } from './limits';

const share: LimitMark = { k: 'cpu', n: 'CPU', d: [70, 90], u: '%' };
const temp: LimitMark = { k: 'temp', n: 'Temp', d: [50, 70], u: '°C', t: 1 };
const free: LimitMark = { k: 'x', n: 'Free', d: [70, 90], u: 'GB' };

describe('a pair of limits', () => {
    test('rising: amber and red from where each starts, both included', () => {
        expect(levelBy(69.9, [70, 90])).toBe('');
        expect(levelBy(70, [70, 90])).toBe('warn');
        expect(levelBy(90, [70, 90])).toBe('bad');
        expect(levelBy(null, [70, 90])).toBe('');
        expect(levelBy(NaN, [70, 90])).toBe('');
    });
    test('falling: amber when it comes down to it, red further down', () => {
        expect(falling([30, 10])).toBe(true);
        expect(levelBy(31, [30, 10])).toBe('');
        expect(levelBy(30, [30, 10])).toBe('warn');
        expect(levelBy(10, [30, 10])).toBe('bad');
        expect(levelBy(0, [30, 10])).toBe('bad');
    });
    test('what cannot be a pair is not one', () => {
        for (const bad of [null, {}, [1], [1, 2, 3], [5, 5], [NaN, 1], ['1', '2'], [1, Infinity], [1, 2e6]]) expect(validPair(bad)).toBe(false);
        expect(validPair([90, 10])).toBe(true);
    });
    test("the owner's pair only where it is one, and not from what every object has", () => {
        expect(ownPair({ cpu: [10, 20] }, 'cpu')).toEqual([10, 20]);
        expect(ownPair({ cpu: [10, 10] }, 'cpu')).toBeNull();
        expect(ownPair({}, 'constructor')).toBeNull();
        expect(ownPair(undefined, 'cpu')).toBeNull();
    });
});

describe('what is typed in the settings', () => {
    test('rising, empty boxes keep the usual pair, and so does typing it', () => {
        expect(typedPair(share, ['', ''], false, false)).toBeNull();
        expect(typedPair(share, ['70', '90'], false, false)).toBeNull();
        expect(typedPair(share, ['', '95'], false, false)).toEqual([70, 95]);
        expect(typedPair(share, ['12,5', '30'], false, false)).toEqual([12.5, 30]);
    });
    test('rising, amber must come before red; a share stays from 0 to 100', () => {
        expect(typedPair(share, ['95', ''], false, false)).toBe('wrong');
        expect(typedPair(share, ['50', '101'], false, false)).toBe('wrong');
        expect(typedPair(share, ['x', '20'], false, false)).toBe('wrong');
        expect(typedPair(free, ['500', '900'], false, false)).toEqual([500, 900]);
    });
    test('falling needs both, amber above red', () => {
        expect(typedPair(share, ['', ''], true, false)).toBe('wrong');
        expect(typedPair(share, ['30', ''], true, false)).toBe('wrong');
        expect(typedPair(share, ['10', '30'], true, false)).toBe('wrong');
        expect(typedPair(share, ['30', '10'], true, false)).toEqual([30, 10]);
    });
    test('a temperature in Fahrenheit is kept in Celsius, and shown back as typed', () => {
        expect(typedPair(temp, ['104', '149'], false, true)).toEqual([40, 65]);
        expect(typedPair(temp, ['122', '158'], false, true)).toBeNull();
        expect(typedPair(temp, ['104', '400'], false, true)).toBe('wrong');
        expect(shownLimit(temp, 40, true)).toBe(104);
        expect(shownLimit(temp, 40, false)).toBe(40);
        expect(shownLimit(share, 40, true)).toBe(40);
    });
});
