import { describe, expect, test } from 'bun:test';
import { DEFAULT_LIMITS, levelOf, limitsOf, shownLimit, typedLimits, validLimits, type Limited } from './healthLimits';

const empty = (): Record<Limited, [string, string]> => ({ cpu: ['', ''], ram: ['', ''], temp: ['', ''], disk: ['', ''] });

describe('the limits a widget keeps', () => {
    test('nothing chosen is the usual ones', () => {
        expect(limitsOf({})).toEqual({ cpu: [60, 80], ram: [60, 80], temp: [50, 70], disk: [75, 90] });
    });
    test("the owner's where they make sense, the usual where not", () => {
        const kept = limitsOf({ limits: { cpu: [10, 20], ram: [90, 50], temp: [80, 140], disk: [50, 101] } });
        expect(kept.cpu).toEqual([10, 20]);
        expect(kept.ram).toEqual([60, 80]);
        expect(kept.temp).toEqual([80, 140]);
        expect(kept.disk).toEqual([75, 90]);
    });
    test('what cannot be a pair is not one', () => {
        for (const bad of [null, 'x', [1], [1, 2, 3], [0, 10], [-5, 10], [20, 20], [NaN, 10], ['10', '20'], [10, Infinity]]) {
            expect(validLimits('cpu', bad)).toBe(false);
        }
        expect(validLimits('temp', [100, 150])).toBe(true);
        expect(validLimits('cpu', [100, 150])).toBe(false);
    });
    test('a level from amber and from red, both included', () => {
        expect(levelOf(59.9, [60, 80])).toBe('');
        expect(levelOf(60, [60, 80])).toBe('warn');
        expect(levelOf(80, [60, 80])).toBe('bad');
        expect(levelOf(null, [60, 80])).toBe('');
        expect(levelOf(undefined, [60, 80])).toBe('');
    });
});

describe('the limits typed in the settings', () => {
    test('empty boxes keep nothing, so a later change of the usual reaches the widget', () => {
        expect(typedLimits(empty(), false)).toEqual({ limits: {}, wrong: null });
        const usual = empty();
        usual.cpu = ['60', '80'];
        expect(typedLimits(usual, false)).toEqual({ limits: {}, wrong: null });
    });
    test('one box empty is its usual value', () => {
        const typed = empty();
        typed.disk = ['', '95'];
        expect(typedLimits(typed, false)).toEqual({ limits: { disk: [75, 95] }, wrong: null });
    });
    test('amber not below red is said, by its reading', () => {
        const typed = empty();
        typed.cpu = ['10', '20'];
        typed.ram = ['90', '80'];
        expect(typedLimits(typed, false).wrong).toBe('ram');
        const over = empty();
        over.temp = ['', '40'];
        expect(typedLimits(over, false).wrong).toBe('temp');
    });
    test('a temperature in Fahrenheit is kept in Celsius, and shown back as typed', () => {
        const typed = empty();
        typed.temp = ['104', '149'];
        expect(typedLimits(typed, true).limits.temp).toEqual([40, 65]);
        typed.temp = ['122', '158'];
        expect(typedLimits(typed, true).limits.temp).toBeUndefined();
        expect(shownLimit('temp', 40, true)).toBe(104);
        expect(shownLimit('temp', 40, false)).toBe(40);
        expect(shownLimit('cpu', 40, true)).toBe(40);
    });
    test('a decimal comma is read', () => {
        const typed = empty();
        typed.cpu = ['12,5', '30'];
        expect(typedLimits(typed, false).limits.cpu).toEqual([12.5, 30]);
    });
    test('the usual ones are themselves a pair that can be kept', () => {
        for (const [k, pair] of Object.entries(DEFAULT_LIMITS)) expect(validLimits(k as Limited, [...pair])).toBe(true);
    });
});
