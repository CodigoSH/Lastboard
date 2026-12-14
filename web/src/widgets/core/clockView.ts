import { escapeHtml as e } from '../../services/escape';
import { sunTimes } from '../../services/sunTimes';
import { dayPeriodLabel, resolveTimeZone } from '../../services/timeZone';
import { cityInside } from './weatherView';

/**
 * How the clock draws the time. Pure: it is handed the moment, the settings, the size of the tile, the language
 * and the words, and gives markup back.
 */

/** Another zone, with where its city is when that is known, for its day and night. */
export interface ClockZone { city: string; timezone: string; latitude?: number; longitude?: number }

export interface ClockSettings {
    title?: string;
    city?: string;
    timezone?: string;
    /** Where the city is, for its sunrise: saved when it is picked. */
    latitude?: number;
    longitude?: number;
    hour12?: boolean;
    showDate?: boolean;
    showCity?: boolean;
    showSeconds?: boolean;
    showSun?: boolean;
    showFoot?: boolean;
    zones?: ClockZone[];
    /** The marks of the face with hands: '' its sixty marks, or its numbers, or four dots. */
    face?: '' | 'numbers' | 'minimal';
    /** How the date is said: '' in full, short (SUN 13 DEC) or in numbers, as the language writes them. */
    date_format?: '' | 'short' | 'numeric';
    /** The sky of the hour behind the clock, as the weather has it. Off unless asked for. */
    backdrop?: boolean;
    /** Where the countdown view counts to: a day and time in the clock's zone, and whether it comes back every year. */
    countdown?: { at?: string; yearly?: boolean; since?: number };
}

export interface ClockFrame { w: number; h: number; now: number; locale: string; t(key: string): string;
    /** How its owner wants the time drawn: digital, analog, stacked or date ('' is digital). */
    view?: string;
}

/** The faces a clock can have besides its own. */
export const CLOCK_VIEWS = ['analog', 'stacked', 'date'] as const;
const faceOf = (view: string | undefined) => (CLOCK_VIEWS as readonly string[]).includes(view ?? '') ? view! : '';

export const MAX_ZONES = 6;

/** The other zones as they can be drawn: whatever else was stored is left out. */
export function clockZones(v: unknown): ClockZone[] {
    if (!Array.isArray(v)) return [];
    return v.filter(z => typeof z?.city === 'string' && z.city.trim() && typeof z?.timezone === 'string')
        .map(z => ({ city: z.city, timezone: z.timezone,
            ...(Number.isFinite(z.latitude) && Number.isFinite(z.longitude) ? { latitude: z.latitude, longitude: z.longitude } : {}) }))
        .slice(0, MAX_ZONES);
}

/**
 * The countdown as it is saved: the day and time typed (to the minute), whether it comes back every year, and since
 * when it counts, kept while the day stays the one it was; undefined without a day.
 */
export function clockCountdown(typed: string, yearly: boolean, before: unknown, now: number): ClockSettings['countdown'] | undefined {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(typed)) return undefined;
    const at = typed.slice(0, 16);
    const old = before && typeof before === 'object' ? before as { at?: unknown; since?: unknown } : {};
    const since = old.at === at && typeof old.since === 'number' ? old.since : now;
    return { at, ...(yearly ? { yearly: true } : {}), since };
}

/* ------------------------------------------------------------------ the time */

// A clock asks for these every second, and making a formatter is not free.
const formats = new Map<string, Intl.DateTimeFormat>();
export function format(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    const key = `${locale}|${JSON.stringify(options)}`;
    let f = formats.get(key);
    if (!f) {
        f = new Intl.DateTimeFormat(locale, options);
        formats.set(key, f);
    }
    return f;
}

/** The hour and minute large; the seconds and the half of the day small, where the language puts them. */
export function timeHtml(now: number, s: ClockSettings, locale: string): string {
    const parts = format(locale, {
        hour: '2-digit', minute: '2-digit', hour12: !!s.hour12, timeZone: resolveTimeZone(s.timezone),
        ...(s.showSeconds === true ? { second: '2-digit' } : {}),
    }).formatToParts(now);
    let out = '';
    parts.forEach((p, i) => {
        const next = parts[i + 1]?.type;
        if (p.type === 'dayPeriod') out += `<small>${e(dayPeriodLabel(p.value))}</small>`;
        else if (p.type === 'second' || (p.type === 'literal' && next === 'second')) out += `<small class="sec">${e(p.value)}</small>`;
        // The space beside AM or PM is the small text's own margin.
        else if (p.type === 'literal' && !p.value.trim()) return;
        // The dots between hours and minutes wear the main colour.
        else out += p.type === 'literal' ? `<span class="tc">${e(p.value)}</span>` : e(p.value);
    });
    return out;
}

/** The hour (0–23), minute and second in the zone. */
export function handsAt(now: number, timezone?: string): [number, number, number] {
    const parts = format('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: resolveTimeZone(timezone) }).formatToParts(now);
    const of = (type: string) => Number(parts.find(p => p.type === type)?.value) || 0;
    return [of('hour') % 24, of('minute'), of('second')];
}

const at = (r: number, k: number, of: number) => [50 + r * Math.sin((k / of) * 2 * Math.PI), 50 - r * Math.cos((k / of) * 2 * Math.PI)].map(v => v.toFixed(2));
const MARKS = Array.from({ length: 60 }, (_, k) => {
    const [x1, y1] = at(k % 5 ? 42.5 : 39.5, k, 60);
    const [x2, y2] = at(44, k, 60);
    return `<line class="${k % 5 ? 'tk' : 'tk q'}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
}).join('');
const DOTS = [0, 1, 2, 3].map(k => { const [x, y] = at(41, k, 4); return `<circle class="dt" cx="${x}" cy="${y}" r="1.5"/>`; }).join('');
const numbers = new Map<string, string>();
function numbersOf(locale: string): string {
    let n = numbers.get(locale);
    if (!n) {
        const say = new Intl.NumberFormat(locale);
        n = Array.from({ length: 12 }, (_, i) => { const [x, y] = at(36, i + 1, 12); return `<text class="fnum" x="${x}" y="${(Number(y) + 3.2).toFixed(2)}" text-anchor="middle">${say.format(i + 1)}</text>`; }).join('');
        numbers.set(locale, n);
    }
    return n;
}

/** A face with volume and hands that cast a shadow; the second one, in the colour, only when seconds are shown. */
function analogHtml(now: number, s: ClockSettings, locale: string, id: string): string {
    const [h, m, sec] = handsAt(now, s.timezone);
    const seconds = s.showSeconds === true;
    const hand = (cls: string, deg: number, from: number, to: number) => `<line class="${cls}" x1="50" y1="${from}" x2="50" y2="${to}" transform="rotate(${deg.toFixed(1)} 50 50)"/>`;
    const marks = s.face === 'numbers' ? numbersOf(locale) : s.face === 'minimal' ? DOTS : MARKS;
    return `<svg class="face" viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="${id}-face" cx=".5" cy=".38" r=".66">`
        + `<stop offset="0" stop-color="var(--face-hi)"/><stop offset="1" stop-color="var(--face-lo)"/></radialGradient></defs>`
        + `<circle class="rim" cx="50" cy="50" r="48" fill="url(#${id}-face)"/>${marks}`
        + `<g class="hands">${hand('hh', (h % 12) * 30 + m / 2, 50, 27)}${hand('mh', m * 6 + (seconds ? sec / 10 : 0), 50, 15)}</g>`
        + (seconds ? hand('sh', sec * 6, 59, 10) : '') + '<circle class="pin" cx="50" cy="50" r="2.4"/><circle class="pin2" cx="50" cy="50" r="1"/></svg>';
}

/** The hours over the minutes, both large; the half of the day and the seconds small beside them. */
function stackedHtml(now: number, s: ClockSettings, locale: string): string {
    const parts = format(locale, {
        hour: '2-digit', minute: '2-digit', hour12: !!s.hour12, timeZone: resolveTimeZone(s.timezone),
        ...(s.showSeconds === true ? { second: '2-digit' } : {}),
    }).formatToParts(now);
    const of = (type: string) => e(parts.find(p => p.type === type)?.value ?? '');
    const period = parts.find(p => p.type === 'dayPeriod')?.value;
    const sec = of('second');
    return `<b>${of('hour')}${period ? `<small>${e(dayPeriodLabel(period))}</small>` : ''}</b>`
        + `<b class="acc">${of('minute')}${sec ? `<small>${sec}</small>` : ''}</b>`;
}

/** The day of the month large, its month over it and the weekday with the time under it. */
function dateFaceHtml(now: number, s: ClockSettings, locale: string): string {
    const zone = resolveTimeZone(s.timezone);
    return `<i>${e(format(locale, { month: 'long', timeZone: zone }).format(now))}</i>`
        + `<b>${e(format(locale, { day: 'numeric', timeZone: zone }).format(now))}</b>`
        + `<span>${e(format(locale, { weekday: 'long', timeZone: zone }).format(now))} · <bdi dir="ltr">${e(clock(now, s.timezone, s.hour12, locale))}</bdi></span>`;
}

/** The date as its owner wants it said: in full, short, or in numbers. */
export function dateLine(now: number, s: ClockSettings, locale: string): string {
    const timeZone = resolveTimeZone(s.timezone);
    const options: Intl.DateTimeFormatOptions = s.date_format === 'short' ? { weekday: 'short', day: 'numeric', month: 'short', timeZone }
        : s.date_format === 'numeric' ? { day: 'numeric', month: 'numeric', year: 'numeric', timeZone }
            : { weekday: 'long', day: 'numeric', month: 'long', timeZone };
    return format(locale, options).format(now);
}

/** What goes into the face, written every second: the time, drawn as its owner chose. */
export function faceHtml(now: number, s: ClockSettings, locale: string, view?: string, id = 'c'): string {
    switch (faceOf(view)) {
        case 'analog': return analogHtml(now, s, locale, id);
        case 'stacked': return stackedHtml(now, s, locale);
        case 'date': return dateFaceHtml(now, s, locale);
        default: return timeHtml(now, s, locale);
    }
}

export const clock = (ms: number, timezone: string | undefined, hour12: boolean | undefined, locale: string) =>
    format(locale, { hour: '2-digit', minute: '2-digit', hour12: !!hour12, timeZone: resolveTimeZone(timezone) })
        .formatToParts(ms).map(p => (p.type === 'dayPeriod' ? dayPeriodLabel(p.value) : p.value)).join('');

/** The date a zone is on, as year, month and day. */
export function dateIn(ms: number, timezone?: string): [number, number, number] {
    const parts = format('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: resolveTimeZone(timezone) }).formatToParts(ms);
    const of = (type: string) => Number(parts.find(p => p.type === type)?.value);
    return [of('year'), of('month'), of('day')];
}

/** How many days a zone is ahead of another: 1 when it is already tomorrow there. */
export function daysAhead(ms: number, there: string, here?: string): number {
    const [a, b] = [dateIn(ms, there), dateIn(ms, here)].map(([y, m, d]) => Date.UTC(y, m - 1, d));
    return Math.round((a - b) / 86400_000);
}

/** How far a zone is ahead of UTC, in minutes. */
export function offsetMinutes(ms: number, timezone?: string): number {
    const name = format('en-US', { timeZone: resolveTimeZone(timezone), timeZoneName: 'longOffset' }).formatToParts(ms)
        .find(p => p.type === 'timeZoneName')?.value ?? '';
    const m = /([+\-−])(\d{1,2}):?(\d{2})?/.exec(name);
    if (!m) return 0;
    return (m[1] === '+' ? 1 : -1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

const units = new Map<string, Intl.NumberFormat>();
export function unitFormat(locale: string, unit: string, long: boolean, pad: boolean): Intl.NumberFormat {
    const key = `${locale}|${unit}|${long}|${pad}`;
    let f = units.get(key);
    if (!f) {
        f = new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: long ? 'long' : 'short', ...(pad ? { minimumIntegerDigits: 2 } : {}) });
        units.set(key, f);
    }
    return f;
}

/** A number with its unit, said and agreed as the language does it: "12 days", "4 hr". */
export function amount(locale: string, unit: string, n: number, long = false): string {
    return unitFormat(locale, unit, long, false).format(n);
}

/**
 * What sets a zone apart from the clock: the day it is there, and how many hours before or after. `brief`
 * leaves out today and the hours, for where only another day is worth saying.
 */
export function zoneNote(now: number, there: string, here: string | undefined, f: Pick<ClockFrame, 'locale' | 't'>, brief = false): string {
    const days = daysAhead(now, there, here);
    if (brief && !days) return '';
    const day = `<i class="zday${days < 0 ? ' back' : days > 0 ? ' on' : ''}">`
        + `${e(dayWord(f.locale, days))}</i>`;
    if (brief) return day;
    const apart = offsetMinutes(now, there) - offsetMinutes(now, here);
    const h = Math.floor(Math.abs(apart) / 60);
    const m = Math.abs(apart) % 60;
    const length = [h ? amount(f.locale, 'hour', h) : '', m ? amount(f.locale, 'minute', m) : ''].filter(Boolean).join(' ');
    const hours = apart ? f.t(apart < 0 ? 'widget.clock.behind' : 'widget.clock.ahead').replace('{time}', length) : f.t('widget.clock.same_time');
    return `<span class="zd">${day}<span>${e(hours)}</span></span>`;
}

const dayWords = new Map<string, Intl.RelativeTimeFormat>();
/** "yesterday", "today", "tomorrow", as the language says them. */
function dayWord(locale: string, days: number): string {
    let f = dayWords.get(locale);
    if (!f) {
        f = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
        dayWords.set(locale, f);
    }
    return f.format(days, 'day');
}

/** The zone's distance from UTC: "UTC+1". */
export function utcOffset(ms: number, timezone?: string): string {
    const name = format('en-US', { timeZone: resolveTimeZone(timezone), timeZoneName: 'shortOffset' }).formatToParts(ms)
        .find(p => p.type === 'timeZoneName')?.value ?? '';
    return name.replace('GMT', 'UTC');
}

/* ---------------------------------------------------------------- the drawing */

/** Beside the time from four columns, under it from three rows; anything smaller is for the time. */
export function zonesPlace(w: number, h: number): 'beside' | 'under' | '' {
    if (h >= 2 && w >= 4) return 'beside';
    return h >= 3 ? 'under' : '';
}

const SUN = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.1 1.1M11.9 11.9L13 13M3 13l1.1-1.1M11.9 4.1L13 3"/></svg>';

function footHtml(s: ClockSettings, f: ClockFrame): string {
    let sun = '';
    if (s.showSun && typeof s.latitude === 'number' && typeof s.longitude === 'number') {
        const times = sunTimes(...dateIn(f.now, s.timezone), s.latitude, s.longitude);
        if (times) {
            const at = (ms: number) => e(clock(ms, s.timezone, s.hour12, f.locale));
            sun = `<span class="sun">${SUN}<span title="${e(f.t('widget.weather.sunrise'))}" dir="ltr">↑${at(times.rise)}</span>`
                + `<span title="${e(f.t('widget.weather.sunset'))}" dir="ltr">↓${at(times.set)}</span></span>`;
        }
    }
    return `<div class="foot"><span class="dot"></span><span class="st" dir="ltr">${e(utcOffset(f.now, s.timezone))}</span><span class="sp"></span>${sun}</div>`;
}

/** Everything but the time itself, which is written into `.big` every second. */
export function clockHtml(s: ClockSettings, f: ClockFrame, views: readonly string[] = CLOCK_VIEWS, sky = ''): string {
    const face = faceOf(f.view);
    const city = s.showCity !== false ? cityInside(s) : '';
    // The date face says the date itself.
    const date = s.showDate !== false && face !== 'date' ? dateLine(f.now, s, f.locale) : '';
    const time = `<div class="ctr">${city ? `<div class="sub city">${e(city)}</div>` : ''}<div class="big${face ? ` ${face}` : ''}"${face === 'date' ? '' : ' dir="ltr"'}></div>`
        + `${date ? `<div class="sub">${e(date)}</div>` : ''}</div>`;

    const zones = clockZones(s.zones);
    const place = zones.length ? zonesPlace(f.w, f.h) : '';
    // Two lines a zone where the tile has the height for them; one line and only another day where it has not.
    const full = zones.length * 40 + 30 <= f.h * (place === 'under' ? 50 : 85);
    const rows = place ? zones.map(z => {
        const name = `<span class="zc">${e(z.city)}</span>`;
        return `<li><span title="${e(z.city)}">${name}${zoneNote(f.now, z.timezone, s.timezone, f, !full)}</span>`
            + `<b dir="ltr">${e(clock(f.now, z.timezone, s.hour12, f.locale))}</b></li>`;
    }).join('') : '';
    const list = place ? `<div class="lst zones${full ? ' full' : ''}"><h4>${e(f.t('widget.clock.other_zones'))}</h4><ol>${rows}</ol></div>` : '';

    const body = place === 'beside' ? `<div class="cols beside">${time}${list}</div>` : place ? `${time}<div class="sep"></div>${list}` : time;
    return `<div class="w${f.h <= 1 ? ' one' : ''}${sky ? ' cv' : ''}" data-views="${views.join(' ')}">${sky}${body}${f.h >= 2 && s.showFoot !== false ? footHtml(s, f) : ''}</div>`;
}
