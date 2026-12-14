import { describe, expect, test } from 'bun:test';
import type { Shape } from '../shell/figure';
import { readForecast, type Forecast, type WeatherFrame, type WeatherSettings } from './weatherView';
import {
    airWord, cellsOf, curveChart, drawnView, hourCount, iconHtml, kindOf, nextHours, pointOf, pressureTrend, rainWindow, skyOf, uvWord,
    viewChart, viewsFor, warmth, weatherViewHtml, weekCount, windChart, type WeatherWords,
} from './weatherViews';

const H = 3600_000;
const START = Date.UTC(2026, 11, 9);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const dates = Array.from({ length: 7 }, (_, i) => iso(START + i * 24 * H).slice(0, 10));
const each = <T>(f: (i: number) => T) => dates.map((_, i) => f(i));
const hourly = <T>(f: (i: number) => T) => Array.from({ length: 72 }, (_, i) => f(i));

const ANSWER = {
    utc_offset_seconds: 3600,
    current: {
        temperature_2m: 3.4, apparent_temperature: 1.2, relative_humidity_2m: 91, wind_speed_10m: 10, weather_code: 3,
        wind_direction_10m: 270, wind_gusts_10m: 25, pressure_msl: 1013, uv_index: 6.4, visibility: 8500, dew_point_2m: 2.1, is_day: 0,
    },
    hourly: {
        time: hourly(i => iso(START + i * H)), temperature_2m: hourly(i => i / 2),
        // Rain likely from 01:00 to the end of 03:00 the next morning, and dry before and after.
        precipitation_probability: hourly(i => (i >= 25 && i <= 27 ? 80 : 10)),
        weather_code: hourly(i => (i >= 25 && i <= 27 ? 63 : 1)), is_day: hourly(i => (i % 24 >= 8 && i % 24 < 18 ? 1 : 0)),
        wind_speed_10m: hourly(i => 10 + (i % 5)), wind_gusts_10m: hourly(i => 20 + (i % 5)), pressure_msl: hourly(i => 1013 + (i - 22) * 0.2),
    },
    daily: {
        time: dates, weather_code: each(() => 61), temperature_2m_max: each(i => 10 + i), temperature_2m_min: each(i => -i),
        sunrise: dates.map(d => `${d}T08:25`), sunset: dates.map(d => `${d}T17:48`),
        wind_speed_10m_max: each(() => 20), precipitation_probability_max: each(i => (i % 2 ? 10 : 40)), precipitation_sum: each(() => 2.4),
    },
};
const F = readForecast(ANSWER)!;
const NOW = START + 21.5 * H; // 22:30 in the place

const words: WeatherWords = {
    t: (k: string, p?: any) => (p ? `${k}(${Object.values(p)})` : k), num: (v: number, d?: number) => v.toFixed(d ?? 0),
    day: (ms: number) => `d${new Date(ms).getUTCDate()}`, date: (ms: number) => `D${new Date(ms).getUTCDate()}`,
    clock: (ms: number) => iso(ms).slice(11), span: (s: number) => `${Math.round(s / 60)}m`,
    hour: (ms: number) => `h${new Date(ms).getUTCHours()}`,
} as any;

const S: WeatherSettings = { city: 'Madrid', title: 'Madrid', forecastDays: 6 };
const look = (view: string): Shape => ({ figures: '', chart: '', levels: false, view, limits: {} } as Shape);
const frame = (w: number, h: number, view = '', more: Partial<WeatherFrame> = {}): WeatherFrame => ({ w, h, now: NOW, imperial: false, shape: look(view), ...more });
const draw = (w: number, h: number, view = '', s: WeatherSettings = S, more: Partial<WeatherFrame> = {}, f: Forecast = F) =>
    weatherViewHtml(f, s, frame(w, h, view, more), words, 't');

describe('which view', () => {
    test('is Now when none or one there is not was chosen', () => {
        expect(drawnView(F, S, '')).toBe('now');
        expect(drawnView(F, S, 'days')).toBe('now');
        expect(draw(4, 3)).toContain('class="w wv v-now"');
    });

    test('is Now while the readings a view wants have not come', () => {
        const bare = readForecast({ current: { temperature_2m: 5 } })!;
        expect(viewsFor(bare, S)).toEqual(['now', 'figures', 'classic']);
        expect(drawnView(bare, S, 'wind')).toBe('now');
        expect(drawnView(F, { ...S, showForecast: false }, 'ranges')).toBe('now');
        expect(draw(4, 3, 'rain', S, {}, bare)).toContain('v-now');
    });

    test('marks the views it can be drawn in, Now apart, as it has always been kept', () => {
        expect(draw(4, 3)).toContain('data-views="figures rain wind ranges classic"');
    });

    test('the summary is drawn by its own template, with the other views offered', () => {
        const html = draw(4, 3, 'classic');
        expect(html).not.toContain('wv');
        expect(html).toContain('data-views="figures rain wind ranges classic"');
    });

    test('one row high is the small one, whatever was chosen', () => {
        for (const view of ['', 'figures', 'rain', 'wind', 'ranges']) expect(draw(2, 1, view)).toContain('class="w wv v-mini"');
        expect(draw(2, 1)).toContain('↑10 ↓0');
    });
});

describe('the sky', () => {
    test('is the night when the sun is down, and the rain over both', () => {
        expect([skyOf(0, true), skyOf(0, false), skyOf(2, true), skyOf(2, false)]).toEqual(['clear', 'night', 'part', 'night']);
        expect([skyOf(63, true), skyOf(63, false), skyOf(95, null), skyOf(73, true), skyOf(3, false)]).toEqual(['rain', 'rain night', 'rain', 'snow', 'cloud night']);
    });

    test('is behind the tile only when wanted', () => {
        expect(draw(4, 3)).toContain('class="wsky cloud night"');
        expect(draw(4, 3, '', { ...S, show: { backdrop: false } })).not.toContain('wsky');
    });

    test('is drawn in colour, or in grey', () => {
        expect(kindOf(1, false)).toBe('moon');
        expect(kindOf(56, true)).toBe('drizzle');
        expect(kindOf(86, true)).toBe('snow');
        expect(iconHtml(0, true, true, 'x')).toContain('url(#x-sun)');
        expect(iconHtml(0, true, false, 'x')).toContain('ico grey');
        const grey = draw(4, 3, '', { ...S, show: { colour: false } });
        expect(grey).toContain('ico grey');
        expect(grey).not.toMatch(/url\(#t-(sun|cloud|wet|dark|moon)\)|class="defs"/);
    });
});

describe('the warmth', () => {
    test('runs from the blue of the cold to the red of the heat', () => {
        expect(warmth(-10)).toBe('rgb(96,165,250)');
        expect(warmth(13)).toBe('rgb(251,191,36)');
        expect(warmth(17.5)).toBe('rgb(250,153,29)');
        expect(warmth(45)).toBe('rgb(239,68,68)');
    });
});

describe('Now', () => {
    test('has the next twelve hours from the one running in the place, with their rain under them', () => {
        const chart = curveChart(F, frame(4, 3))!;
        expect(iso(chart.times[0])).toBe('2026-12-09T22:00');
        expect(chart.times).toHaveLength(13);
        expect(chart.under?.points.slice(2, 6)).toEqual([10, 80, 80, 80]);
        expect(nextHours(F, NOW + 90 * 24 * H, 13)).toEqual([]);
    });

    test('says the temperature in the unit of the widget', () => {
        const chart = curveChart(F, frame(4, 3, '', { units: { temp: 'f' } }))!;
        expect(chart.series[0].unit).toBe('°F');
        expect(chart.series[0].points[0]).toBe(51.8);
        expect(draw(4, 3, '', S, { units: { temp: 'f' } })).toContain('38<sup>°</sup>');
    });

    test('has the curve from three rows, the days from two, and what it feels like beside', () => {
        expect(draw(4, 3)).toContain('data-chart="curve"');
        expect(draw(4, 2)).not.toContain('data-chart');
        expect(draw(4, 2)).toContain('class="wdays"');
        expect(draw(4, 3, '', { ...S, show: { hourly: false } })).not.toContain('data-chart');
        expect(draw(4, 3)).toContain('widget.weather.feels 1° · widget.weather.wind 10 km/h');
        expect(draw(4, 3, '', { ...S, show: { feels: false } })).not.toContain('widget.weather.feels');
    });

    test('names the city only when the title does not', () => {
        expect(draw(4, 3)).not.toContain('class="city"');
        expect(draw(4, 3, '', { ...S, title: 'Home' })).toContain('<span class="city">Madrid</span>');
    });
});

describe('the figures', () => {
    test('are the ones chosen, in their order, the later ones off until turned on', () => {
        expect(cellsOf(F, S, frame(4, 3), words).map(c => c.key)).toEqual(['feels', 'wind', 'humidity', 'rain']);
        const all = { ...S, show: { rain_mm: true, uv: true, pressure: true, visibility: true, dew: true, air: true } };
        expect(cellsOf(F, all, frame(4, 3), words).map(c => c.key)).toEqual(['feels', 'wind', 'humidity', 'rain', 'rain_mm', 'uv', 'pressure', 'visibility', 'dew']);
        expect(cellsOf({ ...F, air: { eu: 35, us: 120 } }, all, frame(4, 3), words).at(-1)).toMatchObject({ key: 'air', value: '35', chip: ['widget.weather.air_fair', 'ok'] });
        expect(cellsOf({ ...F, air: { eu: 35, us: 120 } }, { ...all, air_index: 'us' }, frame(4, 3), words).at(-1)?.chip).toEqual(['widget.weather.air_sensitive', 'warn']);
    });

    test('are said in the units of the account or the widget', () => {
        const all = { ...S, show: { pressure: true, visibility: true, rain_mm: true } };
        const metric = Object.fromEntries(cellsOf(F, all, frame(4, 3), words).map(c => [c.key, `${c.value} ${c.unit}`]));
        expect([metric.pressure, metric.visibility, metric.rain_mm]).toEqual(['1013 hPa', '8.5 km', '2.4 mm']);
        const imperial = Object.fromEntries(cellsOf(F, all, frame(4, 3, '', { imperial: true }), words).map(c => [c.key, `${c.value} ${c.unit}`]));
        expect([imperial.pressure, imperial.visibility, imperial.rain_mm]).toEqual(['29.91 inHg', '5.3 mi', '0.09 in']);
    });

    test('are three a row, as many rows as there is room for', () => {
        const all = { ...S, show: { rain_mm: true, uv: true, pressure: true, visibility: true, dew: true } };
        const cells = (h: number) => draw(4, h, 'figures', all).split('<div><i>').length - 1;
        expect([cells(2), cells(3), cells(4)]).toEqual([3, 6, 9]);
    });

    test('name the UV and the air in words, with their colour', () => {
        expect([uvWord(2.9), uvWord(3), uvWord(7.9), uvWord(10.9), uvWord(11)].map(([k]) => k.split('_').slice(1).join('_')))
            .toEqual(['low', 'moderate', 'high', 'very_high', 'extreme']);
        expect([airWord(20, 'eu'), airWord(21, 'eu'), airWord(101, 'eu')]).toEqual([
            ['widget.weather.air_good', 'ok'], ['widget.weather.air_fair', 'ok'], ['widget.weather.air_extremely_poor', 'bad']]);
        expect([airWord(50, 'us')[0], airWord(301, 'us')[0]]).toEqual(['widget.weather.air_good', 'widget.weather.air_hazardous']);
    });

    test('point the wind where it goes, and say where the pressure is going', () => {
        expect(draw(4, 3, 'figures')).toContain('--d:90deg');
        expect(pressureTrend(F, NOW)).toBe('→');
        expect(pressureTrend({ ...F, pressure: 1010 }, NOW)).toBe('↗');
        expect(pressureTrend({ ...F, pressure: 1020 }, NOW)).toBe('↘');
        expect(pressureTrend({ ...F, pressure: null }, NOW)).toBe('');
    });

    test('with none chosen leave the days in their place', () => {
        const none = { ...S, show: { feels: false, wind: false, humidity: false, rain: false } };
        expect(draw(4, 3, 'figures', none)).toContain('class="wdays"');
    });
});

describe('the hours', () => {
    test('fit two a column and one more, from five to thirteen', () => {
        expect([hourCount(1), hourCount(3), hourCount(6), hourCount(9)]).toEqual([5, 7, 13, 13]);
        expect(draw(3, 3, 'rain').match(/class="hc( now)?"/g)).toHaveLength(7);
    });

    test('say when the rain is likely, from its first hour to the end of its last', () => {
        const window = rainWindow(nextHours(F, NOW, 13))!;
        expect(window.map(iso)).toEqual(['2026-12-10T01:00', '2026-12-10T04:00']);
        expect(draw(4, 3, 'rain')).toContain('widget.weather.rain_likely(01:00,04:00)');
        const dry = readForecast({ ...ANSWER, hourly: { ...ANSWER.hourly, precipitation_probability: hourly(() => 10) } })!;
        expect(draw(4, 3, 'rain', S, {}, dry)).toContain('widget.weather.no_rain');
    });

    test('are drawn by day or night, the first one as now', () => {
        const html = draw(4, 3, 'rain');
        expect(html).toContain('<div class="hc now"><span>widget.service.now</span>');
        expect(html).toContain('<span>h23</span>');
    });
});

describe('the wind', () => {
    test('says where it comes from, its gusts and the pressure', () => {
        const html = draw(4, 3, 'wind');
        expect(html).toContain('widget.weather.wind · widget.weather.from_w');
        expect(html).toContain('25 km/h');
        expect(html).toContain('1013 hPa →');
        // From the west it goes east: the arrow is turned a quarter.
        expect(html).toContain('rotate(90 50 50)');
    });

    test('points in eight', () => {
        expect([0, 44, 46, 180, 337, 338, -90].map(pointOf)).toEqual(['n', 'ne', 'ne', 's', 'nw', 'n', 'w']);
    });

    test('has the next hours of wind and gusts, the gusts apart', () => {
        const chart = windChart(F, frame(4, 3, 'wind', { units: { wind: 'ms' } }))!;
        expect(chart.series.map(s => s.label)).toEqual(['widget.weather.wind', 'widget.weather.gusts']);
        expect(chart.series[0].unit).toBe('m/s');
        expect(draw(4, 3, 'wind')).toContain('class="gust"');
        expect(draw(4, 2, 'wind')).not.toContain('data-chart');
    });
});

describe('the week', () => {
    test('has today and the days asked for, as many as fit', () => {
        const rows = (h: number, s = S) => draw(3, h, 'ranges', s).split('class="day wr"').length - 1;
        expect([weekCount(2), weekCount(3), weekCount(4)]).toEqual([3, 5, 7]);
        expect([rows(2), rows(3), rows(4)]).toEqual([3, 5, 7]);
        expect(rows(4, { ...S, forecastDays: 2 })).toBe(3);
        expect(draw(3, 4, 'ranges')).toContain('<span class="dn">widget.service.today</span>');
    });

    test('puts every day on one scale, and says the rain from one in five', () => {
        const html = draw(3, 4, 'ranges');
        // Today runs 0° to 10°, the week -6° to 16°.
        expect(html).toContain('--a:27.3%;--b:27.3%');
        expect(html.split('<span class="rp" dir="ltr">40%</span>').length - 1).toBe(4);
        expect(html).toContain('<span class="rp" dir="ltr"></span>');
    });
});

describe('the pointer', () => {
    test('reads the chart of the view on screen', () => {
        expect(viewChart(F, S, frame(4, 3))?.key).toBe('curve');
        expect(viewChart(F, S, frame(4, 3, 'wind'))?.key).toBe('wind');
        expect(viewChart(F, S, frame(4, 3, 'classic'))?.key).toBe('hours');
        expect(viewChart(F, S, frame(4, 3, 'ranges'))).toBeNull();
        expect(viewChart(F, S, frame(4, 2))).toBeNull();
        expect(viewChart(F, { ...S, show: { hourly: false } }, frame(4, 3))).toBeNull();
    });
});

describe('the foot', () => {
    test('says when the sun rises and sets, as wanted', () => {
        expect(draw(4, 3)).toContain('widget.weather.sunrise 08:25 · widget.weather.sunset 17:48');
        expect(draw(4, 3, '', { ...S, show: { foot: false } })).not.toContain('class="foot"');
    });

    test('says how old a reading that could not be renewed is, wanted or not', () => {
        const html = draw(4, 3, 'ranges', { ...S, show: { foot: false } }, { staleSince: NOW - 40 * 60_000 });
        expect(html).toContain('dot warn');
        expect(html).toContain('widget.service.ago(40m)');
    });
});
