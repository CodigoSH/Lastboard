import { describe, expect, test } from 'bun:test';
import { clockHtml, clockZones, daysAhead, MAX_ZONES, timeHtml, utcOffset, zonesPlace, type ClockSettings } from './clockView';

const NOW = Date.UTC(2026, 11, 9, 21, 5, 6);
const MADRID: ClockSettings = { city: 'Madrid', title: 'Madrid', timezone: 'Europe/Madrid', latitude: 40.42, longitude: -3.7 };
const ZONES = [{ city: 'New York', timezone: 'America/New_York' }, { city: 'Tokyo', timezone: 'Asia/Tokyo' }];
const draw = (s: ClockSettings, w: number, h: number) => clockHtml(s, { w, h, now: NOW, locale: 'en', t: k => k });

describe('the time', () => {
    test('has the hour and minute large, and the seconds and the half of the day small', () => {
        expect(timeHtml(NOW, { ...MADRID, showSeconds: true }, 'en')).toBe('22:05<small class="sec">:</small><small class="sec">06</small>');
        expect(timeHtml(NOW, { ...MADRID, hour12: true }, 'en')).toBe('10:05<small>PM</small>');
    });

    test('has no seconds unless they were asked for', () => {
        expect(timeHtml(NOW, MADRID, 'en')).toBe('22:05');
    });

    test('puts the half of the day where the language does', () => {
        expect(timeHtml(NOW, { ...MADRID, hour12: true }, 'ko')).toBe('<small>오후</small>10:05');
    });
});

describe('a zone', () => {
    test('is said by its distance from UTC, on that day', () => {
        expect(utcOffset(NOW, 'Europe/Madrid')).toBe('UTC+1');
        expect(utcOffset(Date.UTC(2026, 6, 9), 'Europe/Madrid')).toBe('UTC+2');
        expect(utcOffset(NOW, 'Asia/Kolkata')).toBe('UTC+5:30');
    });

    test('can be a day ahead or a day behind', () => {
        expect(daysAhead(NOW, 'Asia/Tokyo', 'Europe/Madrid')).toBe(1);
        expect(daysAhead(NOW, 'America/New_York', 'Europe/Madrid')).toBe(0);
        expect(daysAhead(NOW, 'America/New_York', 'Asia/Tokyo')).toBe(-1);
    });

    test('that was not stored whole is left out, and there are only so many', () => {
        expect(clockZones('x')).toEqual([]);
        expect(clockZones([null, { city: ' ', timezone: 'UTC' }, { city: 'A' }, ZONES[0]])).toEqual([ZONES[0]]);
        expect(clockZones(Array(20).fill(ZONES[0]))).toHaveLength(MAX_ZONES);
    });

    test('is listed beside the time from four columns, under it from three rows', () => {
        expect(zonesPlace(4, 2)).toBe('beside');
        expect(zonesPlace(2, 3)).toBe('under');
        expect(zonesPlace(3, 2)).toBe('');
        expect(zonesPlace(6, 1)).toBe('');
    });
});

describe('the tile', () => {
    test('says the city inside only when its title does not', () => {
        expect(draw(MADRID, 2, 1)).not.toContain('sub city');
        expect(draw({ ...MADRID, title: '' }, 2, 1)).toContain('<div class="sub city">Madrid</div>');
        expect(draw({ ...MADRID, title: '', showCity: false }, 2, 1)).not.toContain('sub city');
    });

    test('has the date until it is turned off', () => {
        expect(draw(MADRID, 2, 1)).toContain('Wednesday, December 9');
        expect(draw({ ...MADRID, showDate: false }, 2, 1)).not.toContain('Wednesday');
    });

    test('has a foot from two rows, with the sun only when it was asked for', () => {
        expect(draw(MADRID, 2, 1)).not.toContain('class="foot"');
        expect(draw(MADRID, 2, 2)).toContain('UTC+1');
        expect(draw(MADRID, 2, 2)).not.toContain('class="sun"');
        const sun = draw({ ...MADRID, showSun: true }, 2, 2);
        expect(sun).toMatch(/↑08:2\d</);
        expect(sun).toMatch(/↓17:4\d</);
        expect(draw({ ...MADRID, showSun: true, latitude: undefined }, 2, 2)).not.toContain('class="sun"');
    });
    test('has none when its owner wants the room', () => {
        expect(draw({ ...MADRID, showSun: true, showFoot: false }, 2, 2)).not.toContain('class="foot"');
    });

    test('lists the other zones with their time and the day they are on', () => {
        const html = draw({ ...MADRID, zones: ZONES }, 4, 2);
        expect(html).toContain('<span title="New York">New York</span><b dir="ltr">16:05</b>');
        expect(html).toContain('<b dir="ltr">06:05 <em>+1</em></b>');
        expect(draw({ ...MADRID, zones: ZONES }, 2, 2)).not.toContain('Tokyo');
    });

    test('writes a name as text, never as markup', () => {
        const evil = '<img src=x onerror=a>';
        const html = draw({ ...MADRID, title: '', city: evil, zones: [{ city: evil, timezone: 'UTC' }] }, 4, 2);
        expect(html).not.toContain('<img');
    });
});
