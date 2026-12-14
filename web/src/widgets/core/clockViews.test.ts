import { describe, expect, test } from 'bun:test';
import { clockCountdown, dateLine, faceHtml, type ClockSettings } from './clockView';
import {
    arcPoint, clockFaceHtml, clockViewHtml, countdownOf, drawnView, duration, isoWeek, offsetMinutes, placeKey, placesWanted,
    secondsGone, skyClass, viewOf, viewsFor, zonedEpoch, type ClockViewFrame,
} from './clockViews';

// 22:05:06 in Madrid, a winter night; and eleven in the morning there.
const NIGHT = Date.UTC(2026, 11, 9, 21, 5, 6);
const NOON = Date.UTC(2026, 11, 9, 10, 0, 0);
const MADRID: ClockSettings = { city: 'Madrid', title: 'Madrid', timezone: 'Europe/Madrid', latitude: 40.42, longitude: -3.7 };
const ZONES = [{ city: 'New York', timezone: 'America/New_York', latitude: 40.71, longitude: -74.01 }, { city: 'Tokyo', timezone: 'Asia/Tokyo' }];
const WORDS: Record<string, string> = {
    'widget.clock.week': 'Week {n}', 'widget.clock.sun_left': '{time} of sun left', 'widget.clock.daylight': '{time} of daylight',
    'widget.clock.world_axis': 'Hours in {city}', 'widget.clock.until': 'Until {date}', 'widget.clock.countdown_done': "It's here",
    'widget.clock.yearly_note': 'Repeats every year',
};
const frame = (now: number, w = 4, h = 3, view = '', extra: Partial<ClockViewFrame> = {}): ClockViewFrame =>
    ({ w, h, now, locale: 'en', t: k => WORDS[k] ?? k, view, ...extra });
const draw = (s: ClockSettings, now = NIGHT, w = 4, h = 3, view = '', extra: Partial<ClockViewFrame> = {}) => clockViewHtml(s, frame(now, w, h, view, extra));

describe('which view', () => {
    test('is the day unless another was chosen', () => {
        expect(viewOf(undefined)).toBe('day');
        expect(viewOf('digital')).toBe('day');
        expect(viewOf('world')).toBe('world');
    });

    test('the world wants other zones, and the countdown a day to count to', () => {
        expect(viewsFor(MADRID)).toEqual(['day', 'analog', 'stacked', 'date', 'classic']);
        expect(viewsFor({ ...MADRID, zones: ZONES, countdown: { at: '2027-01-01T00:00' } })).toEqual(['day', 'world', 'countdown', 'analog', 'stacked', 'date', 'classic']);
        expect(drawnView(MADRID, 'world')).toBe('day');
        expect(drawnView(MADRID, 'countdown')).toBe('day');
    });

    test('offers the others to its settings, the day being its own', () => {
        expect(draw(MADRID)).toContain('data-views="analog stacked date classic"');
        expect(draw(MADRID, NIGHT, 4, 3, 'analog')).toContain('data-views="analog stacked date classic"');
    });
});

describe('times and places', () => {
    test('says how far a zone is ahead of UTC on that day', () => {
        expect(offsetMinutes(NIGHT, 'Europe/Madrid')).toBe(60);
        expect(offsetMinutes(Date.UTC(2026, 6, 1), 'Europe/Madrid')).toBe(120);
        expect(offsetMinutes(NIGHT, 'Asia/Kolkata')).toBe(330);
        expect(offsetMinutes(NIGHT, 'America/New_York')).toBe(-300);
        expect(offsetMinutes(NIGHT, 'UTC')).toBe(0);
    });

    test('finds the moment a zone shows a day and time, in summer and in winter', () => {
        expect(zonedEpoch(2026, 12, 24, 15, 0, 'Europe/Madrid')).toBe(Date.UTC(2026, 11, 24, 14, 0));
        expect(zonedEpoch(2026, 7, 1, 12, 0, 'Europe/Madrid')).toBe(Date.UTC(2026, 6, 1, 10, 0));
        expect(zonedEpoch(2026, 12, 24, 9, 30, 'Asia/Kolkata')).toBe(Date.UTC(2026, 11, 24, 4, 0));
        // The night the clocks go back: half past one is still summer time, though UTC is past the change by then.
        expect(zonedEpoch(2026, 10, 25, 1, 30, 'Europe/Madrid')).toBe(Date.UTC(2026, 9, 24, 23, 30));
    });

    test('counts the weeks as ISO 8601 does', () => {
        expect(isoWeek(2026, 12, 9)).toBe(50);
        expect(isoWeek(2021, 1, 1)).toBe(53);
        expect(isoWeek(2024, 12, 30)).toBe(1);
        expect(isoWeek(2026, 1, 1)).toBe(1);
    });

    test('asks where a city is only when the view drawn needs it and it was never saved', () => {
        const bare = { city: 'Madrid', timezone: 'Europe/Madrid' };
        expect(placesWanted(bare, '')).toEqual([{ city: 'Madrid', timezone: 'Europe/Madrid' }]);
        expect(placesWanted(MADRID, '')).toEqual([]);
        expect(placesWanted(bare, 'classic')).toEqual([]);
        expect(placesWanted({ ...bare, backdrop: true }, 'classic')).toEqual([]);
        expect(placesWanted({ ...bare, backdrop: true }, 'analog')).toEqual([{ city: 'Madrid', timezone: 'Europe/Madrid' }]);
        expect(placesWanted({ ...MADRID, zones: ZONES }, 'world')).toEqual([{ city: 'Tokyo', timezone: 'Asia/Tokyo' }]);
    });

    test('uses where a city is once the clock has found it out', () => {
        const bare = { city: 'Madrid', timezone: 'Europe/Madrid' };
        expect(draw(bare)).not.toContain('class="carc"');
        const places = new Map([[placeKey('Madrid', 'Europe/Madrid'), { latitude: 40.42, longitude: -3.7 }]]);
        expect(draw(bare, NIGHT, 4, 3, '', { places })).toContain('class="carc"');
    });

    test('lays the sky of the hour behind, by the sun or else by the hour', () => {
        expect(skyClass(NOON, MADRID, { latitude: 40.42, longitude: -3.7 })).toBe('clear');
        expect(skyClass(NIGHT, MADRID, { latitude: 40.42, longitude: -3.7 })).toBe('night');
        expect(skyClass(NOON, MADRID, null)).toBe('clear');
        expect(skyClass(NIGHT, MADRID, null)).toBe('night');
        expect(draw(MADRID)).not.toContain('wsky');
        expect(draw({ ...MADRID, backdrop: true })).toContain('<div class="wsky night">');
        expect(draw({ ...MADRID, backdrop: true }, NOON, 4, 3, 'analog')).toContain('<div class="wsky clear">');
        expect(draw({ ...MADRID, backdrop: true }, NOON, 4, 3, 'classic')).not.toContain('wsky');
    });
});

describe('the day', () => {
    test('says the date over a thin time, with its colon apart for the colour', () => {
        const html = draw(MADRID);
        expect(html).toContain('<span class="cdate">Wednesday, December 9</span>');
        expect(html).toContain('<div class="big day" dir="ltr"></div>');
        expect(html).toContain('<div class="csec"><i></i></div>');
        expect(clockFaceHtml(NIGHT, MADRID, 'en', '')).toBe('22<span class="colon">:</span>05');
        expect(clockFaceHtml(NIGHT, { ...MADRID, showSeconds: true }, 'en', '')).toBe('22<span class="colon">:</span>05<small class="sec">:</small><small class="sec">06</small>');
        expect(clockFaceHtml(NIGHT, { ...MADRID, hour12: true }, 'en', '')).toBe('10<span class="colon">:</span>05<small>PM</small>');
    });

    test('moves the line of the minute with the seconds', () => {
        expect(secondsGone(NIGHT, 'Europe/Madrid')).toBeCloseTo(10, 5);
    });

    test('says the date as its owner wants it', () => {
        expect(dateLine(NIGHT, MADRID, 'en')).toBe('Wednesday, December 9');
        expect(dateLine(NIGHT, { ...MADRID, date_format: 'short' }, 'en')).toBe('Wed, Dec 9');
        expect(dateLine(NIGHT, { ...MADRID, date_format: 'numeric' }, 'en')).toBe('12/9/2026');
        expect(draw({ ...MADRID, date_format: 'short' }, NIGHT, 4, 3, 'classic')).toContain('Wed, Dec 9');
        expect(draw({ ...MADRID, showDate: false })).not.toContain('cdate');
    });

    test('draws the sun on its way while it is up, and only its way at night', () => {
        const day = draw(MADRID, NOON);
        expect(day).toContain('class="arc1"');
        expect(day).toMatch(/<b style="left:[\d.]+%;top:[\d.-]+%"><\/b>/);
        const night = draw(MADRID);
        expect(night).toContain('class="arc0"');
        expect(night).not.toContain('class="arc1"');
        expect(arcPoint(0)).toEqual([4, 38]);
        expect(arcPoint(1)).toEqual([196, 38]);
        expect(arcPoint(0.5)[0]).toBe(100);
    });

    test('says in its foot the zone, the week, and the light left or the light of the day', () => {
        expect(draw(MADRID)).toContain('<bdi dir="ltr">UTC+1</bdi> · Week 50');
        expect(draw(MADRID)).toMatch(/\d+ hr \d+ min of daylight/);
        expect(draw(MADRID, NOON)).toMatch(/\d+ hr \d+ min of sun left/);
        expect(draw({ ...MADRID, showFoot: false })).not.toContain('class="foot"');
        expect(duration((6 * 60 + 39) * 60_000, 'en')).toBe('6 hr 39 min');
        expect(duration(5 * 60_000, 'en')).toBe('5 min');
    });

    test('names the other zones under the time', () => {
        const html = draw({ ...MADRID, zones: ZONES });
        expect(html).toContain('class="czs"');
        expect(html).toContain('<i title="Tokyo">Tokyo</i><b dir="ltr">06:05</b><i class="zday on">tomorrow</i></span>');
    });

    test('is one row when the tile is', () => {
        const html = draw(MADRID, NIGHT, 2, 1);
        expect(html).toContain('class="w cv v-mini one"');
        // The city is not said twice when the title already says it.
        expect(html).toContain('<b>Wednesday</b><span>Dec 9</span>');
        expect(draw({ ...MADRID, title: 'Home' }, NIGHT, 2, 1)).toContain('<span>Dec 9 · Madrid</span>');
    });
});

describe('the world', () => {
    const world = { ...MADRID, zones: ZONES };

    test('has a row for the clock and one for each zone, on the clock\'s own day', () => {
        const html = draw(world, NIGHT, 4, 3, 'world');
        expect(html).toContain('class="w cv v-world"');
        expect(html.match(/class="zr( home)?"/g)).toHaveLength(3);
        expect(html).toContain('<div class="zr home"><div class="zn"><b title="Madrid">Madrid</b>');
        expect(html).toContain('<b class="zt" dir="ltr">06:05<em>+1</em></b>');
        expect(html).toContain('<b title="Tokyo">Tokyo</b><span class="zd"><i class="zday on">tomorrow</i>');
        expect(html).toContain('<b title="Madrid">Madrid</b><small dir="ltr">UTC+1</small>');
    });

    test('draws now as a line at the hour of the clock\'s day', () => {
        // 22:05:06 is 92.02 % of the day.
        expect(draw(world, NIGHT, 4, 3, 'world')).toContain('<i class="nw" style="left:92.02%"></i>');
    });

    test('lights the day where the city is known, and marks the working hours of every zone', () => {
        const rows = draw(world, NIGHT, 4, 3, 'world').split('class="zr');
        expect(rows[1]).toContain('class="day"');
        expect(rows[2]).toContain('class="day"');
        expect(rows[3]).not.toContain('class="day"');
        // New York works 15:00 to 24:00 Madrid time; Tokyo from 01:00 to 10:00.
        expect(rows[2]).toContain('<i class="work" style="left:62.50%;width:37.50%"></i>');
        expect(rows[3]).toContain('<i class="work" style="left:4.17%;width:37.50%"></i>');
        expect(rows[1]).toContain('<i class="work" style="left:37.50%;width:37.50%"></i>');
    });

    test('says what its line is in the foot', () => {
        expect(draw(world, NIGHT, 4, 3, 'world')).toContain('Hours in Madrid');
    });
});

describe('the countdown', () => {
    const at = { ...MADRID, title: 'Holidays', countdown: { at: '2026-12-24T15:00', since: Date.UTC(2026, 11, 1) } };

    test('counts to a day and time in the clock\'s zone, from when it was set', () => {
        expect(countdownOf(NIGHT, at)).toEqual({ at: Date.UTC(2026, 11, 24, 14, 0), from: Date.UTC(2026, 11, 1) });
        expect(countdownOf(NIGHT, { ...MADRID, countdown: { at: 'soon' } })).toBeNull();
        expect(countdownOf(NIGHT, { ...MADRID, countdown: { at: '2026-13-01T00:00' } })).toBeNull();
        expect(countdownOf(NIGHT, { ...MADRID, countdown: { at: '2026-12-24T15:00', since: Date.UTC(2027, 0, 1) } })).toEqual({ at: Date.UTC(2026, 11, 24, 14, 0) });
    });

    test('comes back the next year when it repeats', () => {
        const c = countdownOf(NIGHT, { ...MADRID, countdown: { at: '2020-03-01T08:00', yearly: true } });
        expect(c).toEqual({ at: Date.UTC(2027, 2, 1, 7, 0), from: Date.UTC(2026, 2, 1, 7, 0) });
    });

    test('says days, hours and minutes, and under a day hours, minutes and seconds', () => {
        expect(clockFaceHtml(NIGHT, at, 'en', 'countdown')).toBe('<span class="u"><b>14</b><span>days</span></span><span class="u"><b>16</b><span>hr</span></span><span class="u"><b>54</b><span>min</span></span>');
        const close = clockFaceHtml(Date.UTC(2026, 11, 24, 13, 0, 30), at, 'en', 'countdown');
        expect(close).toBe('<span class="u"><b>00</b><span>hr</span></span><span class="u"><b>59</b><span>min</span></span><span class="u"><b>30</b><span>sec</span></span>');
    });

    test('shows how far it has come, until when, and whether it repeats', () => {
        const html = draw(at, NIGHT, 4, 2, 'countdown');
        expect(html).toContain('class="w cv v-countdown"');
        expect(html).toMatch(/<div class="cdbar"><i style="width:3[0-9]\.\d%"><\/i><\/div>/);
        expect(html).toContain('Until <bdi>Thursday, December 24 at 15:00</bdi>');
        expect(html).not.toContain('Repeats every year');
        expect(draw({ ...at, countdown: { at: '2026-12-24T15:00', yearly: true } }, NIGHT, 4, 2, 'countdown')).toContain('Repeats every year');
        expect(draw({ ...at, countdown: { at: '2026-12-24T15:00' } }, NIGHT, 4, 2, 'countdown')).not.toContain('cdbar');
    });

    test('says it is here once the day has come', () => {
        const html = draw(at, Date.UTC(2026, 11, 25), 4, 2, 'countdown');
        expect(html).toContain('<div class="cd done"><b>It&#039;s here</b><span>Thursday, December 24 at 15:00</span>');
        expect(clockFaceHtml(Date.UTC(2026, 11, 25), at, 'en', 'countdown')).toBe('');
    });

    test('is saved with the day typed, and counts from when that day was set', () => {
        expect(clockCountdown('', false, undefined, 5)).toBeUndefined();
        expect(clockCountdown('2026-12-24T15:00:00', false, undefined, 5)).toEqual({ at: '2026-12-24T15:00', since: 5 });
        expect(clockCountdown('2026-12-24T15:00', true, { at: '2026-12-24T15:00', since: 3 }, 5)).toEqual({ at: '2026-12-24T15:00', yearly: true, since: 3 });
        expect(clockCountdown('2026-12-25T15:00', false, { at: '2026-12-24T15:00', since: 3 }, 5)).toEqual({ at: '2026-12-25T15:00', since: 5 });
    });
});

describe('the face with hands', () => {
    test('has its sixty marks, its numbers, or four dots, lit from a gradient of its own', () => {
        const marks = faceHtml(NIGHT, MADRID, 'en', 'analog', 'c7');
        expect(marks.match(/class="tk( q)?"/g)).toHaveLength(60);
        expect(marks).toContain('<radialGradient id="c7-face"');
        expect(marks).toContain('fill="url(#c7-face)"');
        const numbers = faceHtml(NIGHT, { ...MADRID, face: 'numbers' }, 'en', 'analog');
        expect(numbers.match(/class="fnum"/g)).toHaveLength(12);
        expect(numbers).toContain('>12</text>');
        expect(faceHtml(NIGHT, { ...MADRID, face: 'numbers' }, 'ar-EG', 'analog')).toContain('>١٢</text>');
        expect(faceHtml(NIGHT, { ...MADRID, face: 'minimal' }, 'en', 'analog').match(/class="dt"/g)).toHaveLength(4);
    });

    test('has a second hand only when seconds are shown', () => {
        expect(faceHtml(NIGHT, MADRID, 'en', 'analog')).not.toContain('class="sh"');
        expect(faceHtml(NIGHT, { ...MADRID, showSeconds: true }, 'en', 'analog')).toContain('class="sh"');
    });
});
