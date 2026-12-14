import { describe, expect, test } from 'bun:test';
import type { Words } from '../service/serviceView.template';
import {
    cityInside, daysShown, degrees, hoursChart, rainAmount, rainUnit, readForecast, shownFrom, speed, tempUnit, unitsFrom, weatherFigures, weatherHtml,
    weatherShows, windUnit, type WeatherFrame, type WeatherSettings,
} from './weatherView';

const H = 3600_000;
const START = Date.UTC(2026, 11, 9);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const dates = Array.from({ length: 7 }, (_, i) => iso(START + i * 24 * H).slice(0, 10));
const each = <T>(f: (i: number) => T) => dates.map((_, i) => f(i));

const ANSWER = {
    utc_offset_seconds: 3600,
    current: { temperature_2m: 3.4, apparent_temperature: 1.2, relative_humidity_2m: 91, wind_speed_10m: 10, weather_code: 3 },
    hourly: { time: Array.from({ length: 72 }, (_, i) => iso(START + i * H)), temperature_2m: Array.from({ length: 72 }, (_, i) => i / 2) },
    daily: {
        time: dates, weather_code: each(() => 61), temperature_2m_max: each(i => 10 + i), temperature_2m_min: each(i => -i),
        sunrise: dates.map(d => `${d}T08:25`), sunset: dates.map(d => `${d}T17:48`),
        wind_speed_10m_max: each(() => 20), precipitation_probability_max: each(() => 40),
    },
};
const F = readForecast(ANSWER)!;
const NOW = START + 21.5 * H; // 22:30 in the place

const words: Words = {
    t: (k: string, p?: any) => (p ? `${k}(${Object.values(p)})` : k), num: (v: number, d?: number) => v.toFixed(d ?? 0),
    day: (ms: number) => `d${new Date(ms).getUTCDate()}`, date: (ms: number) => `D${new Date(ms).getUTCDate()}`,
    clock: (ms: number) => iso(ms).slice(11), span: (s: number) => `${Math.round(s / 60)}m`,
} as any;

const S: WeatherSettings = { city: 'Madrid', title: 'Madrid', forecastDays: 4 };
const frame = (w: number, h: number, more: Partial<WeatherFrame> = {}): WeatherFrame => ({ w, h, now: NOW, imperial: false, ...more });
const draw = (w: number, h: number, s: WeatherSettings = S, more: Partial<WeatherFrame> = {}) => weatherHtml(F, s, frame(w, h, more), words);

describe('the answer', () => {
    test('with no current reading is no forecast', () => {
        expect(readForecast({})).toBeNull();
        expect(readForecast({ current: { temperature_2m: null } })).toBeNull();
    });

    test('with parts missing keeps the rest', () => {
        const f = readForecast({ current: { temperature_2m: 5 } })!;
        expect(f.days).toEqual([]);
        for (const [w, h] of [[2, 1], [3, 2], [5, 3]]) expect(weatherHtml(f, S, frame(w, h), words)).toContain('5<small>°');
    });
});

describe('the figures', () => {
    test('grow with the width, and a small tile keeps the high and low', () => {
        expect(weatherFigures(F, S, { w: 2, h: 1 })).toEqual(['now', 'high_low']);
        expect(weatherFigures(F, S, { w: 3, h: 2 })).toEqual(['now', 'feels', 'wind']);
        expect(weatherFigures(F, S, { w: 5, h: 3 })).toEqual(['now', 'feels', 'wind', 'humidity', 'rain']);
        expect(weatherFigures(F, S, { w: 9, h: 3 })).toEqual(['now', 'feels', 'wind', 'humidity', 'rain', 'high_low']);
    });

    test('that are turned off leave their room to the next ones', () => {
        expect(weatherFigures(F, { ...S, show: { feels_wind: false } }, { w: 3, h: 2 })).toEqual(['now', 'humidity', 'rain']);
        expect(weatherFigures(F, { ...S, show: { high_low: false } }, { w: 2, h: 1 })).toEqual(['now', 'feels']);
    });

    test('follow the units of the account', () => {
        const html = draw(3, 2, S, { imperial: true });
        expect(html).toContain('38<small>°');
        expect(html).toContain('6<small>mph');
        expect(hoursChart(F, frame(3, 3, { imperial: true }))!.series[0].unit).toBe('°F');
    });

    test('name the city when the title does not', () => {
        expect(cityInside({ city: 'Madrid', title: 'The weather in madrid' })).toBe('');
        expect(cityInside({ city: 'Madrid', title: 'Home' })).toBe('Madrid');
    });
});

describe('what fits', () => {
    test('one row is only figures', () => {
        expect(draw(4, 1)).not.toMatch(/class="(days|plot|foot)/);
    });

    test('two rows have the days, or the hours when the forecast is off', () => {
        expect(draw(3, 2)).toContain('class="days');
        expect(draw(3, 2)).not.toContain('class="plot"');
        const off = draw(3, 2, { ...S, showForecast: false });
        expect(off).toContain('class="plot"');
        expect(off).not.toContain('class="days');
    });

    test('three rows have both', () => {
        expect(draw(3, 3)).toContain('class="plot"');
        expect(draw(3, 3)).toContain('class="days');
        expect(draw(3, 3, { ...S, show: { hourly: false } })).not.toContain('class="plot"');
    });

    test('the days start tomorrow, as many as were asked for and fit', () => {
        expect(daysShown(F, S, 5).map(d => new Date(d.at).getUTCDate())).toEqual([10, 11, 12, 13]);
        expect(daysShown(F, { ...S, forecastDays: 6 }, 2)).toHaveLength(4);
    });

    test('the sun is in the foot from four columns, and today’s high and low when they are not above', () => {
        expect(draw(4, 2)).toContain('widget.weather.sunrise 08:25');
        expect(draw(3, 2)).not.toContain('widget.weather.sunrise 08:25');
        expect(draw(3, 2)).toContain('↑10° ↓0°');
        expect(draw(2, 2)).not.toContain('class="hl"');
        expect(draw(4, 2, { ...S, show: { sky: false, sun: false, high_low: false } })).not.toContain('class="foot"');
    });

    test('a reading that could not be renewed says how old it is', () => {
        const html = draw(3, 2, S, { staleSince: NOW - 40 * 60_000 });
        expect(html).toContain('dot warn');
        expect(html).toContain('widget.service.ago(40m)');
    });

    test('with no foot wanted, has one only while it could not be renewed', () => {
        const none = { ...S, show: { foot: false } };
        expect(draw(4, 3, none)).not.toContain('class="foot"');
        expect(draw(4, 3, none, { staleSince: NOW - 40 * 60_000 })).toContain('widget.service.ago(40m)');
    });
});

test('the hours start at the one running in the place, not here', () => {
    const chart = hoursChart(F, frame(5, 3))!;
    expect(iso(chart.times[0])).toBe('2026-12-09T22:00');
    expect(chart.times).toHaveLength(25);
    expect(hoursChart(F, frame(5, 3, { now: NOW + 90 * 24 * H }))).toBeNull();
});

describe('the summary', () => {
    test('says the views it can be drawn in, when it is one', () => {
        expect(weatherHtml(F, S, frame(3, 2), words, 'figures rain')).toContain('data-views="figures rain"');
        expect(draw(3, 2)).not.toContain('data-views');
    });

    test('has no rain under its hours: that is the view of the hours now', () => {
        const RAINY = readForecast({ ...ANSWER, hourly: { ...ANSWER.hourly, precipitation_probability: Array.from({ length: 72 }, () => 50) } })!;
        expect(hoursChart(RAINY, frame(3, 3))!.under).toBeUndefined();
    });
});

describe('the boxes', () => {
    test('keep only what differs from a part untouched', () => {
        expect(shownFrom({ feels: true, uv: false, high_low: true })).toBeUndefined();
        expect(shownFrom({ feels: false, uv: true, air: false })).toEqual({ feels: false, uv: true });
    });

    test('of the old pairs still turn both off, until each has its own', () => {
        const old: WeatherSettings = { show: { feels_wind: false } };
        expect([weatherShows(old, 'feels'), weatherShows(old, 'wind'), weatherShows(old, 'humidity')]).toEqual([false, false, true]);
        expect(weatherShows({ show: { feels_wind: false, wind: true } }, 'wind')).toBe(true);
        expect(['rain_mm', 'uv', 'pressure', 'visibility', 'dew', 'air'].some(p => weatherShows({}, p as any))).toBe(false);
    });
});

describe('the units', () => {
    test('chosen are kept only when they are units there are', () => {
        expect(unitsFrom({ temp: '', wind: '', rain: '' })).toBeUndefined();
        expect(unitsFrom({ temp: 'f', wind: 'knots', rain: 'in' })).toEqual({ temp: 'f', rain: 'in' });
    });

    test('of the widget go before those of the account', () => {
        const metric = { imperial: false, units: { temp: 'f', wind: 'ms' } };
        expect([tempUnit(metric), windUnit(metric), rainUnit(metric)]).toEqual(['f', 'ms', 'mm']);
        expect([tempUnit({ imperial: true }), windUnit({ imperial: true }), rainUnit({ imperial: true })]).toEqual(['f', 'mph', 'in']);
        expect(degrees(100, { imperial: false, units: { temp: 'f' } })).toBe(212);
        expect(speed(36, { imperial: false, units: { wind: 'ms' } })).toBeCloseTo(10);
        expect(speed(1.852, { imperial: false, units: { wind: 'kn' } })).toBeCloseTo(1);
        expect(rainAmount(25.4, { imperial: false, units: { rain: 'in' } })).toBeCloseTo(1);
    });
});
