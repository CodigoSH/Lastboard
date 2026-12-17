import { escapeHtml as e } from '../../services/escape';
import { sunTimes } from '../../services/sunTimes';
import { dayPeriodLabel, resolveTimeZone } from '../../services/timeZone';
import { amount, clock, clockHtml, clockZones, dateIn, dateLine, daysAhead, faceHtml, format, handsAt, offsetMinutes, unitFormat, utcOffset, zoneNote, type ClockFrame, type ClockSettings, type ClockZone } from './clockView';
import { cityInside } from './weatherView';

export { amount, offsetMinutes };

/**
 * The clock's new views: the day with its sun, the world on one line of hours, and a countdown. Pure, like the
 * rest of the clock: handed the moment, the settings and the size, it gives markup back.
 */

export const CLOCK_VIEWS = ['day', 'world', 'countdown', 'analog', 'stacked', 'date', 'classic'] as const;
export type ClockView = (typeof CLOCK_VIEWS)[number];

/** Where a place is, for its sun. */
export interface Place { latitude: number; longitude: number }

/** The frame of the new views: what the clock found out about where its cities are, by `placeKey`. */
export interface ClockViewFrame extends ClockFrame { places?: ReadonlyMap<string, Place> }

export const placeKey = (city: string, timezone: string | undefined) => `${city}|${timezone ?? ''}`;

export function viewOf(view: string | undefined): ClockView {
    return (CLOCK_VIEWS as readonly string[]).includes(view ?? '') ? view as ClockView : 'day';
}

/** The views it can be drawn in: the world wants other zones, and the countdown a day to count to. */
export function viewsFor(s: ClockSettings): ClockView[] {
    return CLOCK_VIEWS.filter(v => (v !== 'world' || clockZones(s.zones).length > 0) && (v !== 'countdown' || !!countdownOf(0, s)));
}

export function drawnView(s: ClockSettings, view: string | undefined): ClockView {
    const chosen = viewOf(view);
    return viewsFor(s).includes(chosen) ? chosen : 'day';
}

/* ------------------------------------------------------------- times and places */

/** The moment a zone's clocks show a given day and time. */
export function zonedEpoch(y: number, month: number, d: number, h: number, min: number, timezone?: string): number {
    const guess = Date.UTC(y, month - 1, d, h, min);
    const first = guess - offsetMinutes(guess, timezone) * 60_000;
    return guess - offsetMinutes(first, timezone) * 60_000;
}

/** The week of the year, as ISO 8601 counts it: the one with the year's first Thursday is the first. */
export function isoWeek(y: number, month: number, d: number): number {
    const day = Date.UTC(y, month - 1, d);
    const thursday = day + (3 - (new Date(day).getUTCDay() + 6) % 7) * 86_400_000;
    const jan4 = Date.UTC(new Date(thursday).getUTCFullYear(), 0, 4);
    const first = jan4 + (3 - (new Date(jan4).getUTCDay() + 6) % 7) * 86_400_000;
    return 1 + Math.round((thursday - first) / (7 * 86_400_000));
}

const known = (p: { latitude?: number; longitude?: number }) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude);

/** Where the clock's own city is: saved with it, or found out since. */
export function homePlace(s: ClockSettings, f: ClockViewFrame): Place | null {
    if (known(s)) return { latitude: s.latitude!, longitude: s.longitude! };
    return f.places?.get(placeKey(s.city ?? '', s.timezone)) ?? null;
}

function zonePlace(z: ClockZone, f: ClockViewFrame): Place | null {
    if (known(z)) return { latitude: z.latitude!, longitude: z.longitude! };
    return f.places?.get(placeKey(z.city, z.timezone)) ?? null;
}

/** The places the view drawn needs and that were never saved, for the clock to find out. */
export function placesWanted(s: ClockSettings, view: string | undefined): { city: string; timezone: string }[] {
    const drawn = drawnView(s, view);
    const out: { city: string; timezone: string }[] = [];
    if (s.city && !known(s) && (drawn === 'day' || drawn === 'world')) out.push({ city: s.city, timezone: s.timezone ?? 'local' });
    if (drawn === 'world') for (const z of clockZones(s.zones)) if (!known(z)) out.push({ city: z.city, timezone: z.timezone });
    return out;
}

/** The sunrise and sunset of the place's day, or null when it is not known or the sun does not rise or set. */
function sunOf(now: number, timezone: string | undefined, place: Place | null): { rise: number; set: number } | null {
    return place ? sunTimes(...dateIn(now, timezone), place.latitude, place.longitude) : null;
}

/* --------------------------------------------------------------------- words */

/** The same, the number large and the unit small, in the order the language puts them. */
function amountHtml(locale: string, unit: string, n: number, long: boolean, pad: boolean): string {
    return unitFormat(locale, unit, long, pad).formatToParts(n).map(p => p.type === 'unit' ? `<span>${e(p.value)}</span>`
        : p.type === 'literal' ? '' : `<b>${e(p.value)}</b>`).join('');
}

/** A length of time in hours and minutes: "6 hr 39 min". */
export function duration(ms: number, locale: string): string {
    const minutes = Math.max(0, Math.round(ms / 60_000));
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h ? `${amount(locale, 'hour', h)} ${amount(locale, 'minute', m)}` : amount(locale, 'minute', m);
}

const SUN = '<svg class="ci sun" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.1 1.1M11.9 11.9L13 13M3 13l1.1-1.1M11.9 4.1L13 3"/></svg>';
const MOON = '<svg class="ci moon" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 9.6A5.6 5.6 0 0 1 6.4 3a5.6 5.6 0 1 0 6.6 6.6z"/></svg>';
const ahead = (days: number) => days ? `<em>${days > 0 ? '+' : '−'}${Math.abs(days)}</em>` : '';

/* ---------------------------------------------------------------------- day */

/** The time of the day view, written every second: thin, its two dots in the colour. */
function dayTime(now: number, s: ClockSettings, locale: string): string {
    const parts = format(locale, {
        hour: '2-digit', minute: '2-digit', hour12: !!s.hour12, timeZone: resolveTimeZone(s.timezone),
        ...(s.showSeconds === true ? { second: '2-digit' } : {}),
    }).formatToParts(now);
    let out = '';
    parts.forEach((p, i) => {
        const next = parts[i + 1]?.type;
        if (p.type === 'dayPeriod') out += `<small>${e(dayPeriodLabel(p.value))}</small>`;
        else if (p.type === 'second' || (p.type === 'literal' && next === 'second')) out += `<small class="sec">${e(p.value)}</small>`;
        else if (p.type === 'literal' && next === 'minute') out += `<span class="colon">${e(p.value)}</span>`;
        else if (p.type === 'literal' && !p.value.trim()) return;
        else out += e(p.value);
    });
    return out;
}

/** How far the minute has gone, as a share: the line under the time, which the clock moves every second. */
export const secondsGone = (now: number, timezone?: string) => (handsAt(now, timezone)[2] / 60) * 100;

/** A point of the sun's way, from sunrise (0) to sunset (1), on the arc drawn from (4,38) to (196,38). */
export function arcPoint(k: number): [number, number] {
    const q = 1 - k;
    return [q * q * 4 + 2 * q * k * 100 + k * k * 196, q * q * 38 + 2 * q * k * -18 + k * k * 38];
}

function arcHtml(now: number, s: ClockSettings, sun: { rise: number; set: number }, locale: string): string {
    const k = (now - sun.rise) / (sun.set - sun.rise);
    const up = k >= 0 && k <= 1;
    const way = 'M4 38 Q100 -18 196 38';
    const [x, y] = arcPoint(Math.min(1, Math.max(0, k)));
    const at = (ms: number) => e(clock(ms, s.timezone, s.hour12, locale));
    return `<div class="carc"><span dir="ltr">${SUN}${at(sun.rise)}</span><span class="arcw"><svg viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true">`
        + `<path class="arc0" d="${way}"/>${up ? `<path class="arc1" d="${way}" pathLength="100" stroke-dasharray="${(k * 100).toFixed(1)} 1000"/>` : ''}</svg>`
        + `${up ? `<b style="left:${(x / 2).toFixed(1)}%;top:${(y / 0.4).toFixed(1)}%"></b>` : ''}</span><span dir="ltr">${MOON}${at(sun.set)}</span></div>`;
}

function zonesStrip(s: ClockSettings, f: ClockViewFrame): string {
    const zones = clockZones(s.zones);
    if (!zones.length) return '';
    return `<div class="czs">${zones.map(z => `<span><i title="${e(z.city)}">${e(z.city)}</i><b dir="ltr">${e(clock(f.now, z.timezone, s.hour12, f.locale))}</b>`
        + `${zoneNote(f.now, z.timezone, s.timezone, f, true)}</span>`).join('')}</div>`;
}

function dayFoot(now: number, s: ClockSettings, f: ClockViewFrame, sun: { rise: number; set: number } | null): string {
    const city = s.showCity !== false ? cityInside(s) : '';
    const week = f.t('widget.clock.week').replace('{n}', String(isoWeek(...dateIn(now, s.timezone))));
    let light = '';
    if (sun) {
        light = now >= sun.rise && now < sun.set
            ? f.t('widget.clock.sun_left').replace('{time}', duration(sun.set - now, f.locale))
            : f.t('widget.clock.daylight').replace('{time}', duration(sun.set - sun.rise, f.locale));
    }
    return `<div class="foot"><span class="dot"></span>${city ? `<span class="st">${e(city)}</span>` : ''}`
        + `<span class="mut"><bdi dir="ltr">${e(utcOffset(now, s.timezone))}</bdi> · ${e(week)}</span><span class="sp"></span>${light ? `<span class="st">${e(light)}</span>` : ''}</div>`;
}

function dayHtml(s: ClockSettings, f: ClockViewFrame, place: Place | null): string {
    const sun = sunOf(f.now, s.timezone, place);
    const date = s.showDate !== false ? `<span class="cdate">${e(dateLine(f.now, s, f.locale))}</span>` : '';
    return `<div class="cday">${date}<div class="big day" dir="ltr"></div><div class="csec"><i></i></div>`
        + `${countdownNote(s, f)}${sun ? arcHtml(f.now, s, sun, f.locale) : ''}${zonesStrip(s, f)}</div>${s.showFoot !== false ? dayFoot(f.now, s, f, sun) : ''}`;
}

/** One row: the time large, the day and the city beside it. */
function miniHtml(s: ClockSettings, f: ClockViewFrame): string {
    const zone = resolveTimeZone(s.timezone);
    const city = s.showCity !== false ? cityInside(s) : '';
    const day = s.showDate !== false ? format(f.locale, { weekday: 'long', timeZone: zone }).format(f.now) : '';
    const date = s.showDate !== false ? format(f.locale, { day: 'numeric', month: 'short', timeZone: zone }).format(f.now) : '';
    // A line each, so that neither is cut short for sharing it with the other.
    const under = [date, city].filter(Boolean).map(x => `<span>${e(x)}</span>`).join('') + countdownNote(s, f);
    return `<div class="cmini"><div class="big day" dir="ltr"></div>${day || under ? `<div class="d">${day ? `<b>${e(day)}</b>` : ''}${under}</div>` : ''}</div>`;
}

/* -------------------------------------------------------------------- world */

/** The piece of a run of time that falls on the line of the day, as shares of it. */
function onAxis(from: number, to: number, start: number, length: number): [number, number] | null {
    const a = Math.max(0, (from - start) / length);
    const b = Math.min(1, (to - start) / length);
    return b > a ? [a * 100, b * 100] : null;
}

/** The days a zone goes through while the clock's own day lasts, with half a day either side. */
function zoneDates(start: number, end: number, timezone: string): [number, number, number][] {
    const seen = new Map<string, [number, number, number]>();
    for (let t = start - 43_200_000; t <= end + 43_200_000; t += 21_600_000) {
        const d = dateIn(t, timezone);
        seen.set(d.join('-'), d);
    }
    return [...seen.values()];
}

function worldHtml(s: ClockSettings, f: ClockViewFrame, place: Place | null): string {
    const home = { city: cityInside(s) || (s.city ?? ''), timezone: s.timezone ?? 'local', place };
    const rows = [home, ...clockZones(s.zones).map(z => ({ city: z.city, timezone: z.timezone, place: zonePlace(z, f) }))];
    const start = zonedEpoch(...dateIn(f.now, s.timezone), 0, 0, s.timezone);
    const end = zonedEpoch(...dateIn(start + 36 * 3_600_000, s.timezone), 0, 0, s.timezone);
    const length = end - start;
    const now = ((f.now - start) / length) * 100;
    const band = (cls: string, span: [number, number] | null) => span ? `<i class="${cls}" style="left:${span[0].toFixed(2)}%;width:${(span[1] - span[0]).toFixed(2)}%"></i>` : '';
    const html = rows.map((r, i) => {
        let bands = '';
        for (const [zy, zm, zd] of zoneDates(start, end, r.timezone)) {
            const sun = r.place ? sunTimes(zy, zm, zd, r.place.latitude, r.place.longitude) : null;
            if (sun) bands += band('day', onAxis(sun.rise, sun.set, start, length));
            bands += band('work', onAxis(zonedEpoch(zy, zm, zd, 9, 0, r.timezone), zonedEpoch(zy, zm, zd, 18, 0, r.timezone), start, length));
        }
        return `<div class="zr${i ? '' : ' home'}"><div class="zn"><b title="${e(r.city)}">${e(r.city)}</b>${i ? zoneNote(f.now, r.timezone, s.timezone, f) : `<small dir="ltr">${e(utcOffset(f.now, r.timezone))}</small>`}</div>`
            + `<b class="zt" dir="ltr">${e(clock(f.now, r.timezone, s.hour12, f.locale))}${ahead(i ? daysAhead(f.now, r.timezone, s.timezone) : 0)}</b>`
            + `<div class="ztr" dir="ltr">${bands}<i class="nw" style="left:${now.toFixed(2)}%"></i></div></div>`;
    }).join('');
    const axis = '<div class="zax"><span></span><span></span><div dir="ltr"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>';
    const foot = s.showFoot !== false
        ? `<div class="foot"><span class="dot"></span><span class="st">${e(f.t('widget.clock.world_axis').replace('{city}', home.city))}</span>`
        + `<span class="mut">· ${e(f.t('widget.clock.world_now'))}</span><span class="sp"></span><span class="lgw"><i></i>${e(f.t('widget.clock.world_work'))}</span></div>` : '';
    return `<div class="zw"><div class="zbody">${html}</div>${axis}${countdownNote(s, f)}</div>${foot}`;
}

/* ---------------------------------------------------------------- countdown */

/** The moment counted to, and the one it was counted from when that is known; null without a day to count to. */
export function countdownOf(now: number, s: ClockSettings): { at: number; from?: number } | null {
    const c = s.countdown;
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(c?.at ?? '');
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(1).map(Number);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
    if (c?.yearly) {
        let year = y;
        let at = zonedEpoch(year, mo, d, h, mi, s.timezone);
        // A day that has passed comes back the next year: a year at a time from the one saved, never for long.
        for (let i = 0; at <= now && i < 400; i++) at = zonedEpoch(++year, mo, d, h, mi, s.timezone);
        return { at, from: zonedEpoch(year - 1, mo, d, h, mi, s.timezone) };
    }
    const at = zonedEpoch(y, mo, d, h, mi, s.timezone);
    return { at, ...(typeof c?.since === 'number' && c.since < at ? { from: c.since } : {}) };
}

/** When a typed time is one the clock's zone jumps over (the night summer time begins), the time counted to
 *  instead, as "HH:mm"; null for a time that exists. */
export function skippedTime(at: string, timezone?: string): string | null {
    const c = countdownOf(0, { countdown: { at }, timezone } as ClockSettings);
    if (!c) return null;
    const there = new Date(c.at + offsetMinutes(c.at, timezone) * 60_000).toISOString().slice(11, 16);
    return there === at.slice(11) ? null : there;
}

/** What is left, written every second: days, hours and minutes, or under a day hours, minutes and seconds. */
function countdownTime(now: number, s: ClockSettings, locale: string): string {
    const c = countdownOf(now, s);
    if (!c || c.at <= now) return '';
    const left = Math.floor((c.at - now) / 1000);
    const days = Math.floor(left / 86_400);
    const h = Math.floor((left % 86_400) / 3600);
    const m = Math.floor((left % 3600) / 60);
    const parts: [string, number, boolean, boolean][] = days
        ? [['day', days, true, false], ['hour', h, false, true], ['minute', m, false, true]]
        : [['hour', h, false, true], ['minute', m, false, true], ['second', left % 60, false, true]];
    return parts.map(([unit, n, long, pad]) => `<span class="u">${amountHtml(locale, unit, n, long, pad)}</span>`).join('');
}

function countdownHtml(s: ClockSettings, f: ClockViewFrame): string {
    const c = countdownOf(f.now, s);
    if (!c) return '';
    const when = format(f.locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: !!s.hour12, timeZone: resolveTimeZone(s.timezone) }).format(c.at);
    if (c.at <= f.now) return `<div class="cd done"><b>${e(f.t('widget.clock.countdown_done'))}</b><span>${e(when)}</span></div>`;
    const gone = c.from !== undefined ? Math.min(100, Math.max(0, ((f.now - c.from) / (c.at - c.from)) * 100)) : null;
    const until = e(f.t('widget.clock.until')).replace('{date}', `<bdi>${e(when)}</bdi>`);
    return `<div class="cd"><div class="big cdn"></div>${gone !== null ? `<div class="cdbar"><i style="width:${gone.toFixed(1)}%"></i></div>` : ''}`
        + `<div class="cdf"><span>${until}</span>${s.countdown?.yearly ? `<span>${e(f.t('widget.clock.yearly_note'))}</span>` : ''}</div></div>`;
}

const HOURGLASS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2h8M4 14h8M5 2v2.5L8 8l3-3.5V2M5 14v-2.5L8 8l3 3.5V14"/></svg>';
/** How long a countdown that is over is still said under another view. */
const DONE_FOR_MS = 86_400_000;

/** What is left, in a line under the views that are not the countdown, unless its owner turned it off. */
export function countdownNote(s: ClockSettings, f: ClockViewFrame): string {
    const c = s.showCountdown === false ? null : countdownOf(f.now, s);
    if (!c || f.now - c.at > DONE_FOR_MS) return '';
    let text = f.t('widget.clock.countdown_done');
    if (c.at > f.now) {
        const left = Math.ceil((c.at - f.now) / 60_000);
        const days = Math.floor(left / 1440);
        const hours = Math.floor((left % 1440) / 60);
        text = (days ? [amount(f.locale, 'day', days, true), hours ? amount(f.locale, 'hour', hours) : '']
            : [hours ? amount(f.locale, 'hour', hours) : '', amount(f.locale, 'minute', left % 60)]).filter(Boolean).join(' ');
    }
    return `<div class="cdnote">${HOURGLASS}<bdi>${e(text)}</bdi></div>`;
}

/* ---------------------------------------------------------------- the clock */

/** What goes into `.big`, written every second, for the view drawn. */
export function clockFaceHtml(now: number, s: ClockSettings, locale: string, view: string | undefined, id = 'c'): string {
    const drawn = drawnView(s, view);
    if (drawn === 'day' || drawn === 'world') return dayTime(now, s, locale);
    if (drawn === 'countdown') return countdownTime(now, s, locale);
    return faceHtml(now, s, locale, drawn === 'classic' ? '' : drawn, id);
}

/** Everything but what `clockFaceHtml` writes, for the view its owner chose and the size of its tile. */
export function clockViewHtml(s: ClockSettings, f: ClockViewFrame): string {
    const drawn = drawnView(s, f.view);
    const views = viewsFor(s).filter(v => v !== 'day');
    const place = homePlace(s, f);
    if (drawn === 'classic' || drawn === 'analog' || drawn === 'stacked' || drawn === 'date') {
        return clockHtml(s, { ...f, view: drawn === 'classic' ? '' : drawn }, views, countdownNote(s, f));
    }
    const mini = f.h <= 1 && drawn !== 'countdown';
    const body = mini ? miniHtml(s, f) : drawn === 'world' ? worldHtml(s, f, place) : drawn === 'countdown' ? countdownHtml(s, f) : dayHtml(s, f, place);
    return `<div class="w cv v-${mini ? 'mini' : drawn}${f.h <= 1 ? ' one' : ''}" data-views="${views.join(' ')}">${body}</div>`;
}
