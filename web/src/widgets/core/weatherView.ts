import { escapeHtml as e } from '../../services/escape';
import { chartHtml, type Words } from '../service/serviceView.template';
import type { Chart } from '../service/serviceTypes';
import { figureHtml, type FigureParts, type Shape } from '../shell/figure';

/**
 * How the weather widget draws a forecast. Pure: the widget hands in what the service answered, what its owner
 * chose, the size of the tile and the words, and gets markup back.
 *
 * Times are the place's own: the service writes them without an offset, so they are kept as if they were UTC and
 * the words are asked for in UTC. A board in Madrid shows the sunrise of Tokyo at Tokyo's time.
 */

/* ---------------------------------------------------------------- the reading */

export interface Day {
    at: number;
    code: number;
    hi: number;
    lo: number;
    sunrise: number | null;
    sunset: number | null;
    wind: number | null;
    rain: number | null;
    /** How much falls in the day, in mm. */
    rainMm: number | null;
}

export interface Hour {
    at: number;
    temp: number | null;
    /** The chance of rain. */
    rain: number | null;
    code: number;
    day: boolean | null;
    wind: number | null;
    gusts: number | null;
    pressure: number | null;
}

/** The index of the air, as each scale says it. */
export interface Air { eu: number | null; us: number | null }

/**
 * Degrees in Celsius, wind in km/h, pressure in hPa, visibility in metres; what the service did not say is null.
 */
export interface Forecast {
    temp: number;
    feels: number | null;
    humidity: number | null;
    wind: number | null;
    /** Where the wind comes from, in degrees from the north. */
    direction: number | null;
    gusts: number | null;
    pressure: number | null;
    uv: number | null;
    visibility: number | null;
    dew: number | null;
    /** Whether the sun is up in the place: null when the service did not say. */
    day: boolean | null;
    code: number;
    hours: Hour[];
    /** Today first. */
    days: Day[];
    /** What to add to a moment to get the place's own time, in ms. */
    offset: number;
    /** Read apart, and only when it is to be shown. */
    air?: Air;
}

const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** "2026-12-09T08:11" or "2026-12-09", as the place's own time. */
function placeTime(v: unknown): number | null {
    if (typeof v !== 'string') return null;
    const ms = Date.parse(v.length > 10 ? `${v.slice(0, 16)}:00Z` : `${v}T00:00:00Z`);
    return Number.isNaN(ms) ? null : ms;
}

/** Null when the answer has no current reading: there is nothing to show then, whatever its status was. */
export function readForecast(data: any): Forecast | null {
    const now = data?.current;
    const temp = number(now?.temperature_2m);
    if (temp === null) return null;
    const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
    const d = data.daily ?? {};
    const days: Day[] = [];
    list(d.time).forEach((time, i) => {
        const at = placeTime(time);
        const hi = number(list(d.temperature_2m_max)[i]);
        const lo = number(list(d.temperature_2m_min)[i]);
        if (at === null || hi === null || lo === null) return;
        days.push({
            at, hi, lo,
            code: number(list(d.weather_code)[i]) ?? -1,
            sunrise: placeTime(list(d.sunrise)[i]),
            sunset: placeTime(list(d.sunset)[i]),
            wind: number(list(d.wind_speed_10m_max)[i]),
            rain: number(list(d.precipitation_probability_max)[i]),
            rainMm: number(list(d.precipitation_sum)[i]),
        });
    });
    const hours: Hour[] = [];
    const h = data.hourly ?? {};
    list(h.time).forEach((time, i) => {
        const at = placeTime(time);
        if (at === null) return;
        hours.push({
            at, temp: number(list(h.temperature_2m)[i]), rain: number(list(h.precipitation_probability)[i]),
            code: number(list(h.weather_code)[i]) ?? -1, day: dayOf(list(h.is_day)[i]),
            wind: number(list(h.wind_speed_10m)[i]), gusts: number(list(h.wind_gusts_10m)[i]), pressure: number(list(h.pressure_msl)[i]),
        });
    });
    return {
        temp, days, hours,
        feels: number(now.apparent_temperature),
        humidity: number(now.relative_humidity_2m),
        wind: number(now.wind_speed_10m),
        direction: number(now.wind_direction_10m),
        gusts: number(now.wind_gusts_10m),
        pressure: number(now.pressure_msl),
        uv: number(now.uv_index),
        visibility: number(now.visibility),
        dew: number(now.dew_point_2m),
        day: dayOf(now.is_day),
        code: number(now.weather_code) ?? -1,
        offset: (number(data.utc_offset_seconds) ?? 0) * 1000,
    };
}

const dayOf = (v: unknown): boolean | null => (v === 1 ? true : v === 0 ? false : null);

/** The air's index of each scale, or null when the answer says neither. */
export function readAir(data: any): Air | null {
    const air = { eu: number(data?.current?.european_aqi), us: number(data?.current?.us_aqi) };
    return air.eu === null && air.us === null ? null : air;
}

/** What the forecast asks the service for: what every view of the widget draws. */
export const FORECAST_FIELDS = {
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,'
        + 'pressure_msl,uv_index,visibility,dew_point_2m,is_day',
    hourly: 'temperature_2m,precipitation_probability,weather_code,is_day,wind_speed_10m,wind_gusts_10m,pressure_msl',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,wind_speed_10m_max,precipitation_probability_max,precipitation_sum',
};

/* --------------------------------------------------------------- the settings */

/** What can be turned on and off, apart from the forecast, which has had a setting of its own from the start. */
export const WEATHER_PARTS = ['high_low', 'feels', 'wind', 'humidity', 'rain', 'rain_mm', 'uv', 'pressure', 'visibility', 'dew', 'air',
    'hourly', 'backdrop', 'colour', 'foot', 'sky', 'sun'] as const;
export type WeatherPart = typeof WEATHER_PARTS[number];

/** What is off until its owner turns it on: the figures that came later than the first four. */
const OFF_FIRST: ReadonlySet<WeatherPart> = new Set(['rain_mm', 'uv', 'pressure', 'visibility', 'dew', 'air']);

/** The figures were turned on and off in pairs before each had its own box: a pair turned off still is. */
const PAIRED: Partial<Record<WeatherPart, string>> = { feels: 'feels_wind', wind: 'feels_wind', humidity: 'humidity_rain', rain: 'humidity_rain' };

export interface WeatherSettings {
    city?: string;
    title?: string;
    showForecast?: boolean;
    forecastDays?: number;
    show?: Partial<Record<WeatherPart | 'feels_wind' | 'humidity_rain', boolean>>;
    /** The scale of the air's index. */
    air_index?: 'eu' | 'us';
    /** Its own units; one not said follows the account. */
    units?: { temp?: string; wind?: string; rain?: string };
}

export function weatherShows(s: WeatherSettings, part: WeatherPart): boolean {
    const own = s.show?.[part];
    if (typeof own === 'boolean') return own;
    const pair = PAIRED[part];
    if (pair && s.show?.[pair as 'feels_wind'] === false) return false;
    return !OFF_FIRST.has(part);
}
export const showsForecast = (s: WeatherSettings): boolean => s.showForecast !== false;

/** What the boxes say, kept only where it differs from what a part does untouched: the old pairs go with it. */
export function shownFrom(checked: Partial<Record<WeatherPart, boolean>>): WeatherSettings['show'] | undefined {
    const kept = WEATHER_PARTS.filter(p => typeof checked[p] === 'boolean' && checked[p] !== !OFF_FIRST.has(p));
    return kept.length ? Object.fromEntries(kept.map(p => [p, checked[p]])) : undefined;
}

/** The units chosen, each only if it is one there is: none chosen is none kept. */
export function unitsFrom(chosen: { temp?: string; wind?: string; rain?: string }): WeatherSettings['units'] | undefined {
    const units = {
        ...(oneOf(chosen.temp, TEMP_UNITS) ? { temp: chosen.temp } : {}),
        ...(oneOf(chosen.wind, WIND_UNITS) ? { wind: chosen.wind } : {}),
        ...(oneOf(chosen.rain, RAIN_UNITS) ? { rain: chosen.rain } : {}),
    };
    return Object.keys(units).length ? units : undefined;
}

/** Whether the tile has to say the city: not when the pill on its border already does. */
export function cityInside(s: { city?: string; title?: string }): string {
    const city = (s.city || '').trim();
    return (s.title || '').toLowerCase().includes(city.toLowerCase()) ? '' : city;
}

/* ---------------------------------------------------------------- the drawing */

const DESCRIPTIONS: Record<number, string> = {
    0: 'clear_sky', 1: 'mainly_clear', 2: 'partly_cloudy', 3: 'overcast',
    45: 'fog', 48: 'fog',
    51: 'light_drizzle', 53: 'drizzle', 55: 'heavy_drizzle',
    56: 'freezing_drizzle', 57: 'freezing_drizzle',
    61: 'light_rain', 63: 'rain', 65: 'heavy_rain',
    66: 'freezing_rain', 67: 'freezing_rain',
    71: 'light_snow', 73: 'snow', 75: 'heavy_snow', 77: 'snow_grains',
    80: 'light_showers', 81: 'showers', 82: 'heavy_showers',
    85: 'snow_showers', 86: 'heavy_snow_showers',
    95: 'thunderstorm', 96: 'thunderstorm_hail', 99: 'thunderstorm_hail',
};

export const skyKey = (code: number): string => `widget.weather.${DESCRIPTIONS[code] || 'unknown'}`;

export interface WeatherFrame {
    w: number;
    h: number;
    now: number;
    /** When it was read, if the last try failed: the tile says how old what it shows is. */
    staleSince?: number;
    /** The account's system, which the units the widget does not set follow. */
    imperial: boolean;
    units?: WeatherSettings['units'];
    shape?: Shape;
}

export const TEMP_UNITS = ['c', 'f'] as const;
export const WIND_UNITS = ['kmh', 'ms', 'mph', 'kn'] as const;
export const RAIN_UNITS = ['mm', 'in'] as const;

const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list as readonly unknown[]).includes(v) ? v as T : null;
export const tempUnit = (f: Pick<WeatherFrame, 'imperial' | 'units'>) => oneOf(f.units?.temp, TEMP_UNITS) ?? (f.imperial ? 'f' : 'c');
export const windUnit = (f: Pick<WeatherFrame, 'imperial' | 'units'>) => oneOf(f.units?.wind, WIND_UNITS) ?? (f.imperial ? 'mph' : 'kmh');
export const rainUnit = (f: Pick<WeatherFrame, 'imperial' | 'units'>) => oneOf(f.units?.rain, RAIN_UNITS) ?? (f.imperial ? 'in' : 'mm');

export const degrees = (c: number, f: Pick<WeatherFrame, 'imperial' | 'units'>) => (tempUnit(f) === 'f' ? c * 9 / 5 + 32 : c);
const WIND_FACTOR = { kmh: 1, ms: 1 / 3.6, mph: 0.621371, kn: 0.539957 };
export const UNIT_SAID = { c: '°C', f: '°F', kmh: 'km/h', ms: 'm/s', mph: 'mph', kn: 'kn', mm: 'mm', in: 'in' } as const;
export const speed = (kmh: number, f: Pick<WeatherFrame, 'imperial' | 'units'>) => kmh * WIND_FACTOR[windUnit(f)];
export const speedUnit = (f: Pick<WeatherFrame, 'imperial' | 'units'>) => UNIT_SAID[windUnit(f)];
export const rainAmount = (mm: number, f: Pick<WeatherFrame, 'imperial' | 'units'>) => (rainUnit(f) === 'in' ? mm / 25.4 : mm);

const whole = (v: number, words: Words) => words.num(Math.round(v) || 0);
/** A figure reads left to right in every language: its sign stays before it and its unit after. */
const ltr = (s: string) => `<span dir="ltr">${s}</span>`;

function figure(label: string, value: string, unit: string, shape: Shape | undefined, more: Partial<FigureParts> = {}): string {
    return figureHtml({ label: e(label), value: ltr(`${value}${unit ? `<small>${unit}</small>` : ''}`), ...more }, shape);
}

/** How many figures fit beside the icon: one a column, two at least and six at most. */
export const figureCount = (w: number): number => Math.min(6, Math.max(2, w));

type FigureKey = 'now' | 'high_low' | 'feels' | 'wind' | 'humidity' | 'rain';

/** The figures of a tile, the ones that matter most first; a small one keeps today's high and low before the rest. */
export function weatherFigures(f: Forecast, s: WeatherSettings, frame: Pick<WeatherFrame, 'w' | 'h'>): FigureKey[] {
    const today = f.days[0];
    const highLow: FigureKey[] = weatherShows(s, 'high_low') && today ? ['high_low'] : [];
    const details: FigureKey[] = [];
    if (weatherShows(s, 'feels') && f.feels !== null) details.push('feels');
    if (weatherShows(s, 'wind') && f.wind !== null) details.push('wind');
    if (weatherShows(s, 'humidity') && f.humidity !== null) details.push('humidity');
    if (weatherShows(s, 'rain') && today && today.rain !== null) details.push('rain');
    const small = frame.h <= 1 || frame.w <= 2;
    const all: FigureKey[] = small ? ['now', ...highLow, ...details] : ['now', ...details, ...highLow];
    return all.slice(0, figureCount(frame.w));
}

function figuresHtml(keys: FigureKey[], f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: Words): string {
    const today = f.days[0];
    const t = words.t;
    return keys.map(k => {
        switch (k) {
            case 'now': return figure(cityInside(s) || t('widget.service.now'), whole(degrees(f.temp, frame), words), '°', frame.shape, { tone: 'acc' });
            case 'high_low': return figure(t('widget.weather.max_min'),
                `${whole(degrees(today.hi, frame), words)} / ${whole(degrees(today.lo, frame), words)}`, '°', frame.shape, { cls: 'pair' });
            case 'feels': return figure(t('widget.weather.feels'), whole(degrees(f.feels!, frame), words), '°', frame.shape);
            case 'wind': return figure(t('widget.weather.wind'), whole(speed(f.wind!, frame), words), speedUnit(frame), frame.shape);
            case 'humidity': return figure(t('widget.weather.humidity'), whole(f.humidity!, words), '%', frame.shape, { share: f.humidity! });
            case 'rain': return figure(t('widget.weather.rain'), whole(today.rain!, words), '%', frame.shape, { share: today.rain! });
        }
    }).join('');
}

/** The next 24 hours, from the one that is running. Null when there are not two to draw a line between. */
export function hoursChart(f: Forecast, frame: Pick<WeatherFrame, 'now' | 'imperial' | 'units' | 'shape'>): Chart | null {
    const here = frame.now + f.offset;
    const from = f.hours.findIndex(h => h.at + 3600_000 > here);
    if (from < 0) return null;
    const hours = f.hours.slice(from, from + 25);
    if (hours.length < 2) return null;
    return {
        key: 'hours', kind: 'lines', title: 'widget.weather.next_24h', fit: true, ahead: true,
        times: hours.map(h => h.at),
        series: [{
            label: 'widget.weather.temperature', tone: 'accent', unit: UNIT_SAID[tempUnit(frame)],
            points: hours.map(h => (h.temp === null ? null : degrees(h.temp, frame))),
        }],
    };
}

/** The days of the row, from tomorrow: as many as were asked for and fit, two a column. */
export function daysShown(f: Forecast, s: WeatherSettings, w: number): Day[] {
    return f.days.slice(1, 1 + Math.min(s.forecastDays || 5, w * 2));
}

function daysHtml(days: Day[], frame: WeatherFrame, words: Words): string {
    const t = words.t;
    // The low goes beside the high once a day has most of a column to itself.
    const roomy = frame.w / days.length >= 0.75;
    const row = (label: string, value: string) => `<div class="tt-row"><span class="tt-label">${e(t(label))}</span><span dir="ltr">${e(value)}</span></div>`;
    const cells = days.map(d => {
        const hi = `${whole(degrees(d.hi, frame), words)}°`;
        const lo = `${whole(degrees(d.lo, frame), words)}°`;
        return `<div class="day"><span>${e(words.day(d.at))}</span><span class="sky">${skyIcon(d.code)}</span>`
            + `<b>${ltr(`${hi}${roomy ? `<small> / ${lo}</small>` : ''}`)}</b>`
            + `<div class="fc-tooltip" role="tooltip"><div class="tt-date">${e(words.date(d.at))}</div><div class="tt-desc">${e(t(skyKey(d.code)))}</div>`
            + row('widget.weather.max_min', `${hi} / ${lo}`)
            + (d.rain !== null ? row('widget.weather.rain', `${whole(d.rain, words)} %`) : '')
            + (d.sunrise !== null ? row('widget.weather.sunrise', words.clock(d.sunrise)) : '')
            + (d.sunset !== null ? row('widget.weather.sunset', words.clock(d.sunset)) : '')
            + (d.wind !== null ? row('widget.weather.wind', `${whole(speed(d.wind, frame), words)} ${speedUnit(frame)}`) : '')
            + '</div></div>';
    }).join('');
    return `<div class="days sep">${cells}</div>`;
}

function footHtml(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: Words, figures: FigureKey[]): string {
    // Without a foot, one comes back only while the forecast cannot be read again.
    if (frame.staleSince === undefined && !weatherShows(s, 'foot')) return '';
    const t = words.t;
    const today = f.days[0];
    const said: string[] = [];
    if (frame.staleSince !== undefined) {
        said.push(t('widget.service.ago', { time: words.span(Math.max(60, (frame.now - frame.staleSince) / 1000)) }));
    }
    if (weatherShows(s, 'sky')) said.push(t(skyKey(f.code)));
    if (weatherShows(s, 'sun') && frame.w >= 4 && today && today.sunrise !== null && today.sunset !== null) {
        said.push(`${t('widget.weather.sunrise')} ${words.clock(today.sunrise)}`, `${t('widget.weather.sunset')} ${words.clock(today.sunset)}`);
    }
    // Today's high and low, when there was no room for them above.
    const highLow = weatherShows(s, 'high_low') && today && !figures.includes('high_low')
        ? `<span class="hl" dir="ltr" title="${e(t('widget.weather.max_min'))}">↑${whole(degrees(today.hi, frame), words)}° ↓${whole(degrees(today.lo, frame), words)}°</span>`
        : '';
    if (!said.length && !highLow) return '';
    return `<div class="foot"><span class="dot${frame.staleSince !== undefined ? ' warn' : ''}"></span>`
        + `<span class="st">${e(said.join(' · '))}</span><span class="sp"></span>${highLow}</div>`;
}

/** The view "Summary": the figures, the coming hours and the days together. */
export function weatherHtml(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: Words, views = ''): string {
    const keys = weatherFigures(f, s, frame);
    const figures = `<span class="sky now" title="${e(words.t(skyKey(f.code)))}">${skyIcon(f.code)}</span>${figuresHtml(keys, f, s, frame, words)}`;
    const offered = views ? ` data-views="${views}"` : '';
    if (frame.h <= 1) return `<div class="w"${offered}><div class="mini">${figures}</div></div>`;

    const days = showsForecast(s) ? daysShown(f, s, frame.w) : [];
    // Two rows have room for one of them: the days, when they are wanted.
    const chart = weatherShows(s, 'hourly') && (frame.h >= 3 || !days.length) ? hoursChart(f, frame) : null;
    return `<div class="w"${offered}><div class="kpis">${figures}</div>`
        + (chart ? `<div class="sep"></div>${chartHtml(chart, words, true, frame.shape)}` : '')
        + (days.length ? daysHtml(days, frame, words) : '')
        + `${footHtml(f, s, frame, words, keys)}</div>`;
}

/* ------------------------------------------------------------------ the icons */

/** The sky of a WMO code, drawn. */
export function skyIcon(code: number): string {
    if (code === 0) {
        // Clear sky
        return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <circle cx="32" cy="32" r="11"/>
            <line x1="32" y1="6" x2="32" y2="14"/><line x1="32" y1="50" x2="32" y2="58"/>
            <line x1="6" y1="32" x2="14" y2="32"/><line x1="50" y1="32" x2="58" y2="32"/>
            <line x1="13.6" y1="13.6" x2="19.3" y2="19.3"/><line x1="44.7" y1="44.7" x2="50.4" y2="50.4"/>
            <line x1="13.6" y1="50.4" x2="19.3" y2="44.7"/><line x1="44.7" y1="19.3" x2="50.4" y2="13.6"/>
        </svg>`;
    }
    if (code <= 2) {
        // Partly cloudy
        return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <circle cx="24" cy="20" r="8"/>
            <line x1="24" y1="5" x2="24" y2="9"/><line x1="9" y1="20" x2="13" y2="20"/>
            <line x1="13.3" y1="9.3" x2="16.2" y2="12.2"/><line x1="34.7" y1="9.3" x2="31.8" y2="12.2"/>
            <line x1="13.3" y1="30.7" x2="16.2" y2="27.8"/>
            <path d="M22 46 Q22 38 30 38 Q30 30 40 30 Q50 30 50 38 Q56 38 56 44 Q56 50 50 50 L26 50 Q22 50 22 46Z"/>
        </svg>`;
    }
    if (code === 3) {
        // Overcast
        return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M14 42 Q14 34 22 34 Q22 24 34 24 Q46 24 46 34 Q54 34 54 42 Q54 48 46 48 L20 48 Q14 48 14 42Z"/>
            <path d="M10 36 Q10 30 16 30 Q16 24 24 24" opacity="0.35"/>
        </svg>`;
    }
    if (code === 45 || code === 48) {
        // Fog
        return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M16 30 Q16 22 24 22 Q24 14 36 14 Q48 14 48 22 Q54 22 54 30 Q54 36 48 36 L22 36 Q16 36 16 30Z"/>
            <line x1="14" y1="42" x2="50" y2="42" opacity="0.5"/>
            <line x1="18" y1="48" x2="46" y2="48" opacity="0.35"/>
            <line x1="22" y1="54" x2="42" y2="54" opacity="0.2"/>
        </svg>`;
    }
    if (code >= 51 && code <= 57) {
        // Drizzle
        return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M14 34 Q14 26 22 26 Q22 18 34 18 Q46 18 46 26 Q54 26 54 34 Q54 40 46 40 L20 40 Q14 40 14 34Z"/>
            <line x1="24" y1="46" x2="22" y2="52" opacity="0.6"/><line x1="34" y1="46" x2="32" y2="52" opacity="0.6"/>
            <line x1="44" y1="46" x2="42" y2="52" opacity="0.6"/>
        </svg>`;
    }
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
        // Rain
        return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M14 32 Q14 24 22 24 Q22 16 34 16 Q46 16 46 24 Q54 24 54 32 Q54 38 46 38 L20 38 Q14 38 14 32Z"/>
            <line x1="22" y1="44" x2="18" y2="54"/><line x1="32" y1="44" x2="28" y2="54"/>
            <line x1="42" y1="44" x2="38" y2="54"/><line x1="50" y1="44" x2="48" y2="50" opacity="0.5"/>
        </svg>`;
    }
    if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) {
        // Snow
        return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M14 32 Q14 24 22 24 Q22 16 34 16 Q46 16 46 24 Q54 24 54 32 Q54 38 46 38 L20 38 Q14 38 14 32Z"/>
            <circle cx="24" cy="48" r="2" fill="currentColor" stroke="none"/>
            <circle cx="34" cy="46" r="2" fill="currentColor" stroke="none"/>
            <circle cx="44" cy="50" r="2" fill="currentColor" stroke="none"/>
            <circle cx="30" cy="54" r="2" fill="currentColor" stroke="none"/>
        </svg>`;
    }
    if (code >= 95) {
        // Thunderstorm
        return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 30 Q14 22 22 22 Q22 14 34 14 Q46 14 46 22 Q54 22 54 30 Q54 36 46 36 L20 36 Q14 36 14 30Z"/>
            <polyline points="35,38 28,48 36,48 29,58" stroke-width="2.5"/>
        </svg>`;
    }
    // Fallback
    return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
        <path d="M14 40 Q14 32 22 32 Q22 22 34 22 Q46 22 46 32 Q54 32 54 40 Q54 46 46 46 L20 46 Q14 46 14 40Z"/>
    </svg>`;
}
