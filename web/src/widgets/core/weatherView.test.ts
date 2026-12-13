import { describe, expect, test } from 'bun:test';
import type { Words } from '../service/serviceView.template';
import { cityInside, daysShown, hoursChart, rangeCount, readForecast, weatherFigures, weatherHtml, type WeatherFrame, type WeatherSettings } from './weatherView';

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

describe('the views', () => {
    const RAINY = readForecast({ ...ANSWER, hourly: { ...ANSWER.hourly, precipitation_probability: Array.from({ length: 72 }, (_, i) => i % 10 * 10) } })!;
    const rows = (html: string) => html.split('class="day rng"').length - 1;

    test('in ranges has a row for today and each day asked for, on one scale for all', () => {
        const html = weatherHtml(F, { ...S, forecastDays: 6 }, frame(3, 4, { shape: { figures: '', chart: '', levels: false, view: 'ranges' } }), words);
        expect(rows(html)).toBe(7);
        expect(html).toContain('widget.service.today');
        // Today runs 0° to 10°, the week -6° to 16°.
        expect(html).toContain('--a:27.3%;--b:27.3%');
    });

    test('in ranges keeps to four rows where there is room for no more', () => {
        expect(rangeCount(2, false)).toBe(4);
        expect(rangeCount(3, true)).toBe(4);
        expect(rangeCount(3, false)).toBe(7);
        const html = weatherHtml(F, { ...S, forecastDays: 6 }, frame(3, 2, { shape: { figures: '', chart: '', levels: false, view: 'ranges' } }), words);
        expect(rows(html)).toBe(4);
    });

    test('with rain has the chance of it behind the hours, and the hours before the days', () => {
        const rain = { figures: '', chart: '', levels: false, view: 'rain' } as const;
        const chart = hoursChart(RAINY, frame(3, 2, { shape: rain }))!;
        expect(chart.under?.points.slice(0, 3)).toEqual([0, 10, 20].map(v => (v + 20) % 100));
        expect(hoursChart(RAINY, frame(3, 2))!.under).toBeUndefined();
        const two = weatherHtml(RAINY, S, frame(3, 2, { shape: rain }), words);
        expect(two).toContain('class="under"');
        expect(two).not.toContain('class="day');
    });

    test('with rain the service did not say is the line alone', () => {
        expect(hoursChart(F, frame(3, 2, { shape: { figures: '', chart: '', levels: false, view: 'rain' } }))!.under).toBeUndefined();
    });
});
