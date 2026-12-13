import { describe, expect, test } from 'bun:test';
import { DEFAULT_LIMITS, levelOf, limitMarks, limitsOf, validLimits, type Limited } from './healthLimits';
import { marksIn } from '../shell/limits';

describe('the limits Server Health keeps', () => {
    test('nothing chosen is the usual ones', () => {
        expect(limitsOf({})).toEqual({ cpu: [60, 80], ram: [60, 80], temp: [50, 70], disk: [75, 90] });
    });
    test("the owner's where they make sense, the usual where not, falling ones too", () => {
        const kept = limitsOf({ look: { limits: { cpu: [10, 20], ram: [90, 50], temp: [80, 140], disk: [50, 101] } } });
        expect(kept.cpu).toEqual([10, 20]);
        expect(kept.ram).toEqual([90, 50]);
        expect(kept.temp).toEqual([80, 140]);
        expect(kept.disk).toEqual([75, 90]);
    });
    test('those being tried in the settings first', () => {
        expect(limitsOf({ look: { limits: { cpu: [10, 20] } } }, { limits: { cpu: [30, 40] } }).cpu).toEqual([30, 40]);
    });
    test('what cannot be a pair is not one', () => {
        for (const bad of [null, 'x', [1], [1, 2, 3], [-5, 10], [20, 20], [NaN, 10], ['10', '20'], [10, Infinity]]) {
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
    });
    test('the usual ones are themselves a pair that can be kept', () => {
        for (const [k, pair] of Object.entries(DEFAULT_LIMITS)) expect(validLimits(k as Limited, [...pair])).toBe(true);
    });
    test('its four readings are marked for the settings, the temperature as one', () => {
        const html = limitMarks(k => k);
        const els = [...html.matchAll(/data-limit="([^"]+)"/g)].map(m => ({ dataset: { limit: m[1]!.replaceAll('&quot;', '"') } }));
        const marks = marksIn({ querySelectorAll: () => els } as unknown as ParentNode);
        expect(marks.map(m => m.k)).toEqual(['cpu', 'ram', 'temp', 'disk']);
        expect(marks.every(m => m.a)).toBe(true);
        expect(marks.find(m => m.k === 'temp')).toMatchObject({ t: 1, u: '°C', d: [50, 70] });
    });
});
