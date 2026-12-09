import { describe, expect, test } from 'bun:test';
import { sunTimes } from './sunTimes';

const minutes = (iso: string) => Date.parse(`${iso}:00Z`) / 60_000;

// What a weather service gives for the same days and places.
const KNOWN: [string, [number, number, number], number, number, string, string][] = [
    ['Madrid', [2026, 12, 9], 40.42, -3.7, '2026-12-09T07:25', '2026-12-09T16:48'],
    ['Tokyo', [2026, 12, 9], 35.69, 139.69, '2026-12-08T21:38', '2026-12-09T07:27'],
    ['Sydney', [2026, 12, 9], -33.87, 151.21, '2026-12-08T18:37', '2026-12-09T08:57'],
    ['Reykjavik', [2026, 12, 9], 64.15, -21.94, '2026-12-09T11:05', '2026-12-09T15:34'],
    ['New York', [2026, 12, 9], 40.71, -74.01, '2026-12-09T12:08', '2026-12-09T21:28'],
];

describe('sunTimes', () => {
    test.each(KNOWN)('%s rises and sets when it is said to, within three minutes', (_city, day, lat, lon, rise, set) => {
        const sun = sunTimes(...day, lat, lon)!;
        expect(Math.abs(sun.rise / 60_000 - minutes(rise))).toBeLessThan(3);
        expect(Math.abs(sun.set / 60_000 - minutes(set))).toBeLessThan(3);
    });

    test('says nothing where the sun does not cross the horizon that day', () => {
        expect(sunTimes(2026, 12, 9, 78.2, 15.6)).toBeNull();
        expect(sunTimes(2026, 6, 21, 78.2, 15.6)).toBeNull();
    });
});
