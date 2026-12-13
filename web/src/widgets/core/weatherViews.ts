import { escapeHtml as e } from '../../services/escape';
import type { Words } from '../service/serviceView.template';
import type { Chart } from '../service/serviceTypes';
import { curve } from '../shell/lines';
import {
    cityInside, daysShown, degrees, hoursChart, rainAmount, rainUnit, showsForecast, skyIcon, skyKey, speed, speedUnit, UNIT_SAID, tempUnit,
    weatherHtml, weatherShows, type Day, type Forecast, type Hour, type WeatherFrame, type WeatherSettings,
} from './weatherView';

/**
 * The weather drawn in its new ways: a sky behind the tile, icons with depth and colour, the next hours as a curve
 * from cold to warm. Pure, as the drawing of before, which stays as the view "as before".
 */

/** The ways it can be drawn; '' is Now. */
export const WEATHER_VIEWS = ['now', 'figures', 'rain', 'wind', 'ranges', 'classic'] as const;
export type WeatherView = (typeof WEATHER_VIEWS)[number];

export function viewOf(view: string | undefined): WeatherView {
    return (WEATHER_VIEWS as readonly string[]).includes(view ?? '') ? view as WeatherView : 'now';
}

/** The views it can be drawn in with what the service said: each wants its own readings. */
export function viewsFor(f: Forecast, s: WeatherSettings): WeatherView[] {
    return WEATHER_VIEWS.filter(v => v === 'now' || v === 'figures' || v === 'classic'
        || (v === 'rain' && f.hours.length > 1)
        || (v === 'wind' && f.wind !== null)
        || (v === 'ranges' && showsForecast(s) && f.days.length > 0));
}

/** Words the weather has beyond the others: an hour alone ("14"). */
export type WeatherWords = Words & { hour?(ms: number): string };

const hourOf = (ms: number, words: WeatherWords) => words.hour?.(ms) ?? String(new Date(ms).getUTCHours()).padStart(2, '0');
const whole = (v: number, words: Words) => words.num(Math.round(v) || 0);
const deg = (c: number, frame: WeatherFrame, words: Words) => `${whole(degrees(c, frame), words)}°`;

/* ------------------------------------------------------------------ the icons */

type Kind = 'sun' | 'moon' | 'part' | 'partn' | 'cloud' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm';

/** What a WMO code looks like, by day or by night. */
export function kindOf(code: number, day: boolean | null): Kind {
    const night = day === false;
    if (code === 0 || code === 1) return night ? 'moon' : 'sun';
    if (code === 2) return night ? 'partn' : 'part';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 51 && code <= 57) return 'drizzle';
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if (code >= 95) return 'storm';
    return 'cloud';
}

/** The gradients the icons are filled with, once in each tile. */
const iconDefs = (id: string) => `<svg class="defs" aria-hidden="true" width="0" height="0"><defs>`
    + `<radialGradient id="${id}-sun" cx=".38" cy=".35" r=".75"><stop offset="0" stop-color="#fde68a"/><stop offset=".55" stop-color="#fbbf24"/><stop offset="1" stop-color="#f59e0b"/></radialGradient>`
    + `<linearGradient id="${id}-cloud" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--cloud-hi)"/><stop offset="1" stop-color="var(--cloud-lo)"/></linearGradient>`
    + `<linearGradient id="${id}-wet" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e2e8f0"/><stop offset="1" stop-color="#94a3b8"/></linearGradient>`
    + `<linearGradient id="${id}-dark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#94a3b8"/><stop offset="1" stop-color="#475569"/></linearGradient>`
    + `<linearGradient id="${id}-moon" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e0e7ff"/><stop offset="1" stop-color="#a5b4fc"/></linearGradient>`
    + '</defs></svg>';

function sun(id: string, cx = 12, cy = 12, r = 4.4): string {
    const rays = Array.from({ length: 8 }, (_, k) => {
        const a = (k * Math.PI) / 4;
        const p = (d: number) => `${(cx + d * Math.cos(a)).toFixed(2)}`;
        const q = (d: number) => `${(cy + d * Math.sin(a)).toFixed(2)}`;
        return `<line x1="${p(r + 2.2)}" y1="${q(r + 2.2)}" x2="${p(r + 4.3)}" y2="${q(r + 4.3)}"/>`;
    }).join('');
    return `<circle cx="${cx}" cy="${cy}" r="${(r * 1.9).toFixed(1)}" fill="#fbbf24" opacity=".16"/>`
        + `<g stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round">${rays}</g><circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id}-sun)"/>`;
}

const CLOUD = 'M6.5 19h11a4.2 4.2 0 0 0 .6-8.35A6 6 0 0 0 6.6 12.1 3.5 3.5 0 0 0 6.5 19z';
const cloud = (id: string, fill: 'cloud' | 'wet' | 'dark', dx = 0, dy = 0, s = 1) =>
    `<path transform="translate(${dx},${dy}) scale(${s})" d="${CLOUD}" fill="url(#${id}-${fill})"/>`;
const moon = (id: string, cx = 12, cy = 12, s = 1) => `<g transform="translate(${cx - 12 * s},${cy - 12 * s}) scale(${s})">`
    + `<circle cx="12" cy="12" r="9" fill="#a5b4fc" opacity=".12"/><path d="M15.2 4.6a7.6 7.6 0 1 0 4.3 13.6A8.2 8.2 0 0 1 15.2 4.6z" fill="url(#${id}-moon)"/></g>`;
const drops = (n: number) => `<g stroke="#60a5fa" stroke-width="1.6" stroke-linecap="round">${[9, 13, 17].slice(0, n).map(x => `<line x1="${x}" y1="19.5" x2="${x - 1}" y2="22"/>`).join('')}</g>`;

/** A sky drawn with depth and colour, or in the grey of before. */
export function iconHtml(code: number, day: boolean | null, colour: boolean, id: string): string {
    if (!colour) return `<span class="ico grey">${skyIcon(code)}</span>`;
    const body: Record<Kind, () => string> = {
        sun: () => sun(id),
        moon: () => moon(id),
        part: () => sun(id, 9, 9, 3.6) + cloud(id, 'cloud', 1.5, 1.2, 0.92),
        partn: () => moon(id, 9, 9, 0.62) + cloud(id, 'cloud', 1.5, 1.2, 0.92),
        cloud: () => cloud(id, 'cloud', 0, -1),
        fog: () => cloud(id, 'cloud', 0, -3) + '<g stroke="var(--cloud-lo)" stroke-width="1.4" stroke-linecap="round"><line x1="5" y1="19.5" x2="19" y2="19.5"/><line x1="7" y1="22" x2="17" y2="22" opacity=".6"/></g>',
        drizzle: () => cloud(id, 'wet', 0, -3) + drops(2),
        rain: () => cloud(id, 'wet', 0, -3) + drops(3),
        snow: () => cloud(id, 'wet', 0, -3) + '<g fill="#e0f2fe">' + [[8, 20.5], [12, 22], [16, 20.5]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.2"/>`).join('') + '</g>',
        storm: () => cloud(id, 'dark', 0, -3) + '<path d="M12.6 15.5 10 19.6h2.6l-1.5 3.4 4.1-5h-2.6l1.4-2.5z" fill="#facc15"/>',
    };
    return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${body[kindOf(code, day)]()}</svg>`;
}

/** The sky behind the tile: by the weather, and the night when the sun is down. */
export function skyOf(code: number, day: boolean | null): string {
    const kind = kindOf(code, day);
    if (kind === 'moon' || kind === 'partn') return 'night';
    if (kind === 'sun') return 'clear';
    if (kind === 'part') return 'part';
    if (kind === 'rain' || kind === 'drizzle' || kind === 'storm') return day === false ? 'rain night' : 'rain';
    if (kind === 'snow') return 'snow';
    return day === false ? 'cloud night' : 'cloud';
}

/** A temperature's colour, from the blue of the cold to the red of the heat (in degrees Celsius). */
export function warmth(c: number): string {
    const stops: [number, number[]][] = [[0, [96, 165, 250]], [8, [125, 211, 252]], [13, [251, 191, 36]], [22, [249, 115, 22]], [30, [239, 68, 68]]];
    if (c <= stops[0][0]) return `rgb(${stops[0][1].join(',')})`;
    for (let i = 1; i < stops.length; i++) {
        const [b, cb] = stops[i];
        if (c > b) continue;
        const [a, ca] = stops[i - 1];
        const k = (c - a) / (b - a);
        return `rgb(${ca.map((v, j) => Math.round(v + (cb[j] - v) * k)).join(',')})`;
    }
    return 'rgb(239,68,68)';
}

/* ------------------------------------------------------------ the next hours */

/** The hours from the one that is running, as many as asked. */
export function nextHours(f: Forecast, now: number, n: number): Hour[] {
    const here = now + f.offset;
    const from = f.hours.findIndex(h => h.at + 3600_000 > here);
    return from < 0 ? [] : f.hours.slice(from, from + n);
}

/** The next 12 hours of temperature, with the chance of rain under it: the curve of Now, as the pointer reads it. */
export function curveChart(f: Forecast, frame: Pick<WeatherFrame, 'now' | 'imperial' | 'units'>): Chart | null {
    const hours = nextHours(f, frame.now, 13);
    if (hours.filter(h => h.temp !== null).length < 2) return null;
    return {
        key: 'curve', kind: 'lines', title: 'widget.weather.next_12h', fit: true, ahead: true,
        times: hours.map(h => h.at),
        series: [{ label: 'widget.weather.temperature', tone: 'warm', unit: UNIT_SAID[tempUnit(frame)], points: hours.map(h => (h.temp === null ? null : degrees(h.temp, frame))) }],
        ...(hours.some(h => h.rain !== null) ? { under: { label: 'widget.weather.rain', tone: 'rain', unit: '%', points: hours.map(h => h.rain) } } : {}),
    };
}

/** The next 12 hours of wind and its gusts. */
export function windChart(f: Forecast, frame: Pick<WeatherFrame, 'now' | 'imperial' | 'units'>): Chart | null {
    const hours = nextHours(f, frame.now, 13);
    if (hours.filter(h => h.wind !== null).length < 2) return null;
    const unit = speedUnit(frame);
    const of = (v: number | null) => (v === null ? null : speed(v, frame));
    return {
        key: 'wind', kind: 'lines', title: 'widget.weather.next_12h', ahead: true,
        times: hours.map(h => h.at),
        series: [
            { label: 'widget.weather.wind', tone: 'wind', unit, points: hours.map(h => of(h.wind)) },
            ...(hours.some(h => h.gusts !== null) ? [{ label: 'widget.weather.gusts', tone: 'gust', unit, points: hours.map(h => of(h.gusts)) }] : []),
        ],
    };
}

const W = 300;
const H = 100;

/** Where each point of a series stands in the plot, between a margin above for its value and one below for the rain. */
function placed(points: (number | null)[], lo: number, hi: number, top: number, bottom: number): ([number, number] | null)[] {
    const n = Math.max(points.length - 1, 1);
    return points.map((v, i) => {
        if (v === null) return null;
        const k = hi > lo ? (v - lo) / (hi - lo) : 0.5;
        return [(i / n) * W, top + (1 - k) * (H - top - bottom)];
    });
}

const plotOpen = (chart: Chart, words: Words, cls: string) =>
    `<div class="plot ${cls}" data-chart="${chart.key}" tabindex="0" role="group" aria-label="${e(words.t(chart.title))}">`;
const plotClose = '<i class="cur"></i><div class="tip" role="tooltip"></div></div>';

/** The hours under a plot, every other one: "now" first. */
function hourLabels(times: number[], words: WeatherWords, every = 2): string {
    const n = Math.max(times.length - 1, 1);
    return `<div class="hrs">${times.map((at, i) => (i % every ? '' : `<span class="${i === 0 ? 'first' : i === times.length - 1 ? 'last' : ''}" style="left:${((i / n) * 100).toFixed(2)}%">`
        + `${e(i === 0 ? words.t('widget.service.now') : hourOf(at, words))}</span>`)).join('')}</div>`;
}

function curveHtml(chart: Chart, frame: WeatherFrame, words: WeatherWords, id: string): string {
    const temps = chart.series[0].points;
    const said = temps.filter((v): v is number => v !== null);
    const lo = Math.min(...said) - 1;
    const hi = Math.max(...said) + 1;
    const xy = placed(temps, lo, hi, 22, 30);
    const run = xy.filter((p): p is [number, number] => p !== null);
    const d = curve(run);
    // The colour of each hour, by how warm it is in degrees Celsius whatever the unit it is said in.
    const c = (v: number) => (tempUnit(frame) === 'f' ? (v - 32) * 5 / 9 : v);
    const n = Math.max(temps.length - 1, 1);
    const stops = temps.map((v, i) => (v === null ? '' : `<stop offset="${(i / n).toFixed(3)}" stop-color="${warmth(c(v))}"/>`)).join('');
    const base = H - 22;
    const rain = (chart.under?.points ?? []).map((p, i) => (p ? `<rect class="rainr" x="${((i / n) * W - 3).toFixed(1)}" y="${(base - (p / 100) * 18).toFixed(1)}" width="6" height="${((p / 100) * 18).toFixed(1)}" rx="1.5"/>` : '')).join('');
    const svg = `<svg class="mchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs>`
        + `<linearGradient id="${id}-warm" x1="0" y1="0" x2="1" y2="0">${stops}</linearGradient>`
        + `<linearGradient id="${id}-under" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--text-main)" stop-opacity=".09"/><stop offset="1" stop-color="var(--text-main)" stop-opacity="0"/></linearGradient></defs>`
        + `<path d="${d} L${run[run.length - 1][0].toFixed(1)},${base} L${run[0][0].toFixed(1)},${base} Z" fill="url(#${id}-under)"/>${rain}`
        + `<path class="draw" d="${d}" style="stroke:url(#${id}-warm);stroke-width:2.4px"/></svg>`;
    const values = xy.map((p, i) => (p && i % 2 === 0 ? `<span class="hp${i === 0 ? ' first' : i === temps.length - 1 ? ' last' : ''}" style="left:${((p[0] / W) * 100).toFixed(2)}%;top:${((p[1] / H) * 100).toFixed(2)}%">${whole(temps[i]!, words)}°</span>` : '')).join('');
    return `<div class="tcw" dir="ltr">${plotOpen(chart, words, 'curve')}${svg}${values}${plotClose}${hourLabels(chart.times, words)}</div>`;
}

function windPlotHtml(chart: Chart, words: WeatherWords, id: string): string {
    const all = chart.series.flatMap(s => s.points).filter((v): v is number => v !== null);
    const hi = Math.max(...all, 1) * 1.15;
    const lines = chart.series.map((s, i) => {
        const run = placed(s.points, 0, hi, 8, 4).filter((p): p is [number, number] => p !== null);
        if (run.length < 2) return '';
        const d = curve(run);
        return i
            ? `<path class="gust" d="${d}"/>`
            : `<path d="${d} L${run[run.length - 1][0].toFixed(1)},${H} L${run[0][0].toFixed(1)},${H} Z" fill="url(#${id}-wind)"/><path class="draw" d="${d}" style="stroke:var(--series-4);stroke-width:1.8px"/>`;
    }).join('');
    const legend = chart.series.map((s, i) => `<span class="lg${i ? ' dash' : ''}" style="--c:var(--series-4)">${e(words.t(s.label))}</span>`).join('');
    return `<div class="chart el wchart"><div class="head"><span>${e(words.t(chart.title))}</span><span>${legend}</span></div><div class="wpw" dir="ltr">${plotOpen(chart, words, 'wplot')}`
        + `<svg class="mchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}-wind" x1="0" y1="0" x2="0" y2="1">`
        + '<stop offset="0" stop-color="var(--series-4)" stop-opacity=".28"/><stop offset="1" stop-color="var(--series-4)" stop-opacity="0"/></linearGradient></defs>'
        + `${lines}</svg>${plotClose}${hourLabels(chart.times, words, 3)}</div></div>`;
}

/* ------------------------------------------------------------------ the parts */

const coloured = (s: WeatherSettings) => weatherShows(s, 'colour');

/** The day's tooltip, as the row of days of before has it. */
function tipHtml(d: Day, frame: WeatherFrame, words: Words): string {
    const t = words.t;
    const row = (label: string, value: string) => `<div class="tt-row"><span class="tt-label">${e(t(label))}</span><span dir="ltr">${e(value)}</span></div>`;
    return `<div class="fc-tooltip" role="tooltip"><div class="tt-date">${e(words.date(d.at))}</div><div class="tt-desc">${e(t(skyKey(d.code)))}</div>`
        + row('widget.weather.max_min', `${deg(d.hi, frame, words)} / ${deg(d.lo, frame, words)}`)
        + (d.rain !== null ? row('widget.weather.rain', `${whole(d.rain, words)} %`) : '')
        + (d.rainMm !== null && d.rainMm > 0 ? row('widget.weather.rain_mm', `${words.num(rainAmount(d.rainMm, frame), rainUnit(frame) === 'in' ? 2 : 1)} ${UNIT_SAID[rainUnit(frame)]}`) : '')
        + (d.sunrise !== null ? row('widget.weather.sunrise', words.clock(d.sunrise)) : '')
        + (d.sunset !== null ? row('widget.weather.sunset', words.clock(d.sunset)) : '')
        + (d.wind !== null ? row('widget.weather.wind', `${whole(speed(d.wind, frame), words)} ${speedUnit(frame)}`) : '')
        + '</div>';
}

function highLow(f: Forecast, frame: WeatherFrame, words: Words): string {
    const today = f.days[0];
    return today ? `<span class="mm" dir="ltr"><em class="hi">↑ ${deg(today.hi, frame, words)}</em><em class="lo">↓ ${deg(today.lo, frame, words)}</em></span>` : '';
}

/** The big icon and temperature, and beside them how the sky is, today's high and low, and what it feels like. */
function heroHtml(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: Words, id: string, small: boolean): string {
    const t = words.t;
    const more: string[] = [];
    if (weatherShows(s, 'feels') && f.feels !== null) more.push(`${t('widget.weather.feels')} ${deg(f.feels, frame, words)}`);
    if (weatherShows(s, 'wind') && f.wind !== null) more.push(`${t('widget.weather.wind')} ${whole(speed(f.wind, frame), words)} ${speedUnit(frame)}`);
    const city = cityInside(s);
    return `<div class="whero${small ? ' sm' : ''}"><div class="wbig">${iconHtml(f.code, f.day, coloured(s), id)}`
        + `<b dir="ltr">${whole(degrees(f.temp, frame), words)}<sup>°</sup></b></div>`
        + `<div class="wside">${city ? `<span class="city">${e(city)}</span>` : ''}<span class="cond">${e(t(skyKey(f.code)))}</span>`
        + `${weatherShows(s, 'high_low') ? highLow(f, frame, words) : ''}`
        + `${more.length ? `<span class="fl">${e(more.join(' · '))}</span>` : ''}</div></div>`;
}

function daysRowHtml(days: Day[], s: WeatherSettings, frame: WeatherFrame, words: Words, id: string): string {
    // The low goes under the high once a day has most of a column to itself.
    const roomy = frame.w / days.length >= 0.6;
    return `<div class="wdays">${days.map(d => `<div class="day"><span>${e(words.day(d.at))}</span>${iconHtml(d.code, true, coloured(s), id)}`
        + `<b dir="ltr">${deg(d.hi, frame, words)}</b>${roomy ? `<em dir="ltr">${deg(d.lo, frame, words)}</em>` : ''}${tipHtml(d, frame, words)}</div>`).join('')}</div>`;
}

type Tone = 'ok' | 'warn' | 'bad';

export function uvWord(uv: number): [string, Tone] {
    if (uv < 3) return ['widget.weather.uv_low', 'ok'];
    if (uv < 6) return ['widget.weather.uv_moderate', 'warn'];
    if (uv < 8) return ['widget.weather.uv_high', 'warn'];
    if (uv < 11) return ['widget.weather.uv_very_high', 'bad'];
    return ['widget.weather.uv_extreme', 'bad'];
}

/** The word for the air's index on its own scale: the European goes to 100 and past it, the American to 500. */
export function airWord(v: number, scale: 'eu' | 'us'): [string, Tone] {
    const bands: [number, string, Tone][] = scale === 'us'
        ? [[50, 'good', 'ok'], [100, 'moderate', 'warn'], [150, 'sensitive', 'warn'], [200, 'unhealthy', 'bad'], [300, 'very_unhealthy', 'bad'], [Infinity, 'hazardous', 'bad']]
        : [[20, 'good', 'ok'], [40, 'fair', 'ok'], [60, 'moderate', 'warn'], [80, 'poor', 'warn'], [100, 'very_poor', 'bad'], [Infinity, 'extremely_poor', 'bad']];
    const [, word, tone] = bands.find(([top]) => v <= top)!;
    return [`widget.weather.air_${word}`, tone];
}

/** Where the wind comes from, in eight: 0 is the north. */
export const pointOf = (deg: number): string => ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'][Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/** Whether the pressure goes up or down in the next three hours. */
export function pressureTrend(f: Forecast, now: number): '' | '↗' | '↘' | '→' {
    const later = nextHours(f, now, 4)[3]?.pressure;
    if (f.pressure === null || later === null || later === undefined) return '';
    return later - f.pressure > 1 ? '↗' : later - f.pressure < -1 ? '↘' : '→';
}

interface Cell { key: string; label: string; value: string; unit: string; chip?: [string, Tone]; arrow?: number }

/** The figures chosen, in the order they are offered, each where the service said it. */
export function cellsOf(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: Words): Cell[] {
    const t = words.t;
    const today = f.days[0];
    const out: Cell[] = [];
    const add = (key: Parameters<typeof weatherShows>[1], value: number | null | undefined, cell: (v: number) => Omit<Cell, 'key' | 'label'>) => {
        if (weatherShows(s, key) && typeof value === 'number') out.push({ key, label: t(`widget.weather.${key}`), ...cell(value) });
    };
    add('feels', f.feels, v => ({ value: whole(degrees(v, frame), words), unit: '°' }));
    add('wind', f.wind, v => ({ value: whole(speed(v, frame), words), unit: speedUnit(frame), arrow: f.direction ?? undefined }));
    add('humidity', f.humidity, v => ({ value: whole(v, words), unit: '%' }));
    add('rain', today?.rain, v => ({ value: whole(v, words), unit: '%' }));
    add('rain_mm', today?.rainMm, v => ({ value: words.num(rainAmount(v, frame), rainUnit(frame) === 'in' ? 2 : 1), unit: UNIT_SAID[rainUnit(frame)] }));
    add('uv', f.uv, v => ({ value: whole(v, words), unit: '', chip: uvWord(v) }));
    add('pressure', f.pressure, v => (frame.imperial ? { value: words.num(v * 0.02953, 2), unit: 'inHg' } : { value: whole(v, words), unit: 'hPa' }));
    add('visibility', f.visibility, v => (frame.imperial ? { value: words.num(v / 1609.34, 1), unit: 'mi' } : { value: words.num(v / 1000, v < 10000 ? 1 : 0), unit: 'km' }));
    add('dew', f.dew, v => ({ value: whole(degrees(v, frame), words), unit: '°' }));
    const scale = s.air_index === 'us' ? 'us' : 'eu';
    add('air', f.air?.[scale], v => ({ value: whole(v, words), unit: '', chip: airWord(v, scale) }));
    return out;
}

function cellHtml(c: Cell, words: Words, trend: string): string {
    const arrow = c.arrow !== undefined ? ` <span class="arr" style="--d:${((c.arrow + 180) % 360).toFixed(0)}deg" aria-hidden="true">↑</span>` : '';
    const after = c.key === 'pressure' && trend ? ` <span class="trend">${trend}</span>` : '';
    return `<div><i>${e(c.label)}</i><b dir="ltr">${e(c.value)}${c.unit ? `<small>${e(c.unit)}</small>` : ''}${after}${arrow}</b>`
        + `${c.chip ? `<span class="chip ${c.chip[1]}">${e(words.t(c.chip[0]))}</span>` : ''}</div>`;
}

/** The foot: always while the forecast cannot be read again, and as its owner chose when the sun rises and sets. */
function footHtml(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: Words): string {
    const stale = frame.staleSince !== undefined;
    if (!stale && !weatherShows(s, 'foot')) return '';
    const t = words.t;
    const said: string[] = [];
    if (stale) said.push(t('widget.service.ago', { time: words.span(Math.max(60, (frame.now - frame.staleSince!) / 1000)) }));
    const today = f.days[0];
    if (weatherShows(s, 'sun') && today && today.sunrise !== null && today.sunset !== null) {
        said.push(`${t('widget.weather.sunrise')} ${words.clock(today.sunrise)}`, `${t('widget.weather.sunset')} ${words.clock(today.sunset)}`);
    }
    if (!said.length) return '';
    return `<div class="foot"><span class="dot${stale ? ' warn' : ' live'}"></span><span class="st">${e(said.join(' · '))}</span></div>`;
}

/* ------------------------------------------------------------------ the views */

function now(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: WeatherWords, id: string): string {
    const chart = weatherShows(s, 'hourly') && frame.h >= 3 ? curveChart(f, frame) : null;
    const days = showsForecast(s) ? daysShown(f, s, frame.w) : [];
    return heroHtml(f, s, frame, words, id, frame.h <= 2)
        + (chart ? curveHtml(chart, frame, words, id) : '')
        + (days.length ? daysRowHtml(days, s, frame, words, id) : '')
        + footHtml(f, s, frame, words);
}

/** As many cells as there are rows for: three a row. */
export const cellCount = (h: number): number => (h <= 2 ? 3 : h === 3 ? 6 : 9);

function figures(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: WeatherWords, id: string): string {
    const cells = cellsOf(f, s, frame, words).slice(0, cellCount(frame.h));
    const trend = pressureTrend(f, frame.now);
    const grid = cells.length
        ? `<div class="wfig" style="--n:${Math.min(3, cells.length)}">${cells.map(c => cellHtml(c, words, trend)).join('')}</div>`
        : showsForecast(s) ? daysRowHtml(daysShown(f, s, frame.w), s, frame, words, id) : '';
    return heroHtml(f, s, frame, words, id, true) + grid + footHtml(f, s, frame, words);
}

/** The first run of hours where rain is more likely than not, from its first hour to the end of its last. */
export function rainWindow(hours: Hour[]): [number, number] | null {
    const i = hours.findIndex(h => (h.rain ?? 0) >= 50);
    if (i < 0) return null;
    let j = i;
    while (j + 1 < hours.length && (hours[j + 1].rain ?? 0) >= 50) j++;
    return [hours[i].at, hours[j].at + 3600_000];
}

/** How many hours fit: two a column and one more, from five to thirteen. */
export const hourCount = (w: number): number => Math.min(13, Math.max(5, w * 2 + 1));

function hoursView(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: WeatherWords, id: string): string {
    const t = words.t;
    const hours = nextHours(f, frame.now, hourCount(frame.w));
    const window = rainWindow(nextHours(f, frame.now, 13));
    const pill = window
        ? `<span class="pill rainy">${e(t('widget.weather.rain_likely', { from: words.clock(window[0]), to: words.clock(window[1]) }))}</span>`
        : hours.some(h => h.rain !== null) ? `<span class="pill dry">${e(t('widget.weather.no_rain'))}</span>` : '';
    const cols = hours.map((h, i) => `<div class="hc${i ? '' : ' now'}"><span>${e(i ? hourOf(h.at, words) : t('widget.service.now'))}</span>`
        + `${iconHtml(h.code, h.day, coloured(s), id)}<b dir="ltr">${h.temp === null ? '—' : deg(h.temp, frame, words)}</b>`
        + `<span class="pb"><i style="height:${Math.max(h.rain ?? 0, 3)}%"></i></span><em dir="ltr">${h.rain ? `${whole(h.rain, words)}%` : '–'}</em></div>`).join('');
    return `<div class="whead"><div>${iconHtml(f.code, f.day, coloured(s), id)}<b dir="ltr">${whole(degrees(f.temp, frame), words)}°</b>`
        + `<span>${e(t(skyKey(f.code)))}</span></div>${pill}</div><div class="hcols">${cols}</div>${footHtml(f, s, frame, words)}`;
}

function compassHtml(direction: number | null, words: Words): string {
    let s = '<svg viewBox="0 0 100 100" class="cmp" aria-hidden="true"><circle cx="50" cy="50" r="44" fill="none" stroke="var(--track)" stroke-width="1"/>';
    for (let k = 0; k < 72; k++) {
        const a = (k * Math.PI) / 36;
        const r1 = k % 9 === 0 ? 40 : 42;
        s += `<line x1="${(50 + r1 * Math.sin(a)).toFixed(2)}" y1="${(50 - r1 * Math.cos(a)).toFixed(2)}" x2="${(50 + 44 * Math.sin(a)).toFixed(2)}" y2="${(50 - 44 * Math.cos(a)).toFixed(2)}" stroke="var(--text-dim)" stroke-width="${k % 9 === 0 ? 0.9 : 0.4}" opacity=".7"/>`;
    }
    for (const [l, a] of [['n', 0], ['e', 90], ['s', 180], ['w', 270]] as const) {
        const r = (a * Math.PI) / 180;
        s += `<text x="${(50 + 32 * Math.sin(r)).toFixed(1)}" y="${(50 - 32 * Math.cos(r) + 2.2).toFixed(1)}" text-anchor="middle" class="cl">${e(words.t(`widget.weather.compass_${l}`))}</text>`;
    }
    // The arrow points where the wind goes: from where it comes, turned round.
    if (direction !== null) {
        s += `<g transform="rotate(${((direction + 180) % 360).toFixed(0)} 50 50)"><path d="M50 14 L55.5 27 L50 24 L44.5 27 Z" class="needle"/>`
            + '<line x1="50" y1="25" x2="50" y2="78" class="needle-line"/></g>';
    }
    return `${s}<circle cx="50" cy="50" r="2.2" class="needle"/></svg>`;
}

function wind(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: WeatherWords, id: string): string {
    const t = words.t;
    const from = f.direction === null ? '' : ` · ${t(`widget.weather.from_${pointOf(f.direction)}`)}`;
    const trend = pressureTrend(f, frame.now);
    const lines = [
        f.gusts !== null ? `<span>${e(t('widget.weather.gusts'))} <em dir="ltr">${whole(speed(f.gusts, frame), words)} ${speedUnit(frame)}</em></span>` : '',
        f.pressure !== null ? `<span>${e(t('widget.weather.pressure'))} <em dir="ltr">${frame.imperial ? `${words.num(f.pressure * 0.02953, 2)} inHg` : `${whole(f.pressure, words)} hPa`} ${trend}</em></span>` : '',
    ].join('');
    const chart = frame.h >= 3 ? windChart(f, frame) : null;
    return `<div class="wind"><div class="cmpw">${compassHtml(f.direction, words)}</div><div class="wnum"><i>${e(`${t('widget.weather.wind')}${from}`)}</i>`
        + `<b dir="ltr">${whole(speed(f.wind ?? 0, frame), words)}<small>${speedUnit(frame)}</small></b>${lines}</div></div>`
        + (chart ? windPlotHtml(chart, words, id) : '') + footHtml(f, s, frame, words);
}

/** How many days the rows have room for, today included. */
export const weekCount = (h: number): number => (h <= 2 ? 3 : h === 3 ? 5 : 7);

function week(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: WeatherWords, id: string): string {
    const t = words.t;
    const days = f.days.slice(0, Math.min(1 + (s.forecastDays || 5), weekCount(frame.h)));
    const low = Math.min(...days.map(d => d.lo));
    const span = Math.max(1, Math.max(...days.map(d => d.hi)) - low);
    const at = (v: number) => ((v - low) / span) * 100;
    const rows = days.map((d, i) => `<div class="day wr"><span class="dn">${e(i ? words.day(d.at) : t('widget.service.today'))}</span>`
        + `${iconHtml(d.code, true, coloured(s), id)}<span class="rp" dir="ltr">${d.rain !== null && d.rain >= 20 ? `${whole(d.rain, words)}%` : ''}</span>`
        + `<em dir="ltr">${deg(d.lo, frame, words)}</em><span class="rb"><i style="--a:${at(d.lo).toFixed(1)}%;--b:${(100 - at(d.hi)).toFixed(1)}%;`
        + `background:linear-gradient(90deg,${warmth(d.lo)},${warmth(d.hi)})"></i></span><b dir="ltr">${deg(d.hi, frame, words)}</b>${tipHtml(d, frame, words)}</div>`).join('');
    return `<div class="wtop"><div>${iconHtml(f.code, f.day, coloured(s), id)}<b dir="ltr">${whole(degrees(f.temp, frame), words)}°</b></div>`
        + `<span>${e(t(skyKey(f.code)))}${weatherShows(s, 'high_low') ? highLow(f, frame, words) : ''}</span></div><div class="wrows">${rows}</div>`
        + footHtml(f, s, frame, words);
}

/** One row high: the icon, the temperature, and how the sky is. */
function mini(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: WeatherWords, id: string): string {
    const today = f.days[0];
    const hl = weatherShows(s, 'high_low') && today ? ` · ↑${whole(degrees(today.hi, frame), words)} ↓${whole(degrees(today.lo, frame), words)}` : '';
    return `<div class="wmini">${iconHtml(f.code, f.day, coloured(s), id)}<div><b dir="ltr">${whole(degrees(f.temp, frame), words)}°</b>`
        + `<span>${e(words.t(skyKey(f.code)))}<bdi dir="ltr">${e(hl)}</bdi></span></div></div>`;
}

/** The view drawn: the one chosen, or Now while the readings it wants have not come. */
export function drawnView(f: Forecast, s: WeatherSettings, view: string | undefined): WeatherView {
    const chosen = viewOf(view);
    return viewsFor(f, s).includes(chosen) ? chosen : 'now';
}

/** The chart the pointer reads in the view on screen, if it has one. */
export function viewChart(f: Forecast, s: WeatherSettings, frame: WeatherFrame): Chart | null {
    const view = drawnView(f, s, frame.shape?.view);
    if (view === 'classic') return hoursChart(f, frame);
    if (frame.h < 3) return null;
    if (view === 'now') return weatherShows(s, 'hourly') ? curveChart(f, frame) : null;
    if (view === 'wind') return windChart(f, frame);
    return null;
}

/** The tile in the view chosen: the drawing of before for "as before". */
export function weatherViewHtml(f: Forecast, s: WeatherSettings, frame: WeatherFrame, words: WeatherWords, id = 'w'): string {
    const offered = viewsFor(f, s).filter(v => v !== 'now').join(' ');
    const view = drawnView(f, s, frame.shape?.view);
    if (view === 'classic') return weatherHtml(f, s, frame, words, offered);
    const body = frame.h <= 1 ? mini(f, s, frame, words, id)
        : view === 'figures' ? figures(f, s, frame, words, id)
            : view === 'rain' ? hoursView(f, s, frame, words, id)
                : view === 'wind' ? wind(f, s, frame, words, id)
                    : view === 'ranges' ? week(f, s, frame, words, id)
                        : now(f, s, frame, words, id);
    const sky = weatherShows(s, 'backdrop') ? `<div class="wsky ${skyOf(f.code, f.day)}"></div>` : '';
    return `<div class="w wv v-${frame.h <= 1 ? 'mini' : view}" data-views="${offered}">${coloured(s) ? iconDefs(id) : ''}${sky}${body}</div>`;
}
