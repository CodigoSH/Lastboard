import { escapeHtml as e } from '../../services/escape';
import { sunTimes } from '../../services/sunTimes';
import { dayPeriodLabel, resolveTimeZone } from '../../services/timeZone';
import { cityInside } from './weatherView';

/**
 * How the clock draws the time. Pure: it is handed the moment, the settings, the size of the tile, the language
 * and the words, and gives markup back.
 */

export interface ClockZone { city: string; timezone: string }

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
}

export interface ClockFrame { w: number; h: number; now: number; locale: string; t(key: string): string }

export const MAX_ZONES = 6;

/** The other zones as they can be drawn: whatever else was stored is left out. */
export function clockZones(v: unknown): ClockZone[] {
    if (!Array.isArray(v)) return [];
    return v.filter(z => typeof z?.city === 'string' && z.city.trim() && typeof z?.timezone === 'string')
        .map(z => ({ city: z.city, timezone: z.timezone })).slice(0, MAX_ZONES);
}

/* ------------------------------------------------------------------ the time */

// A clock asks for these every second, and making a formatter is not free.
const formats = new Map<string, Intl.DateTimeFormat>();
function format(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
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
        else out += e(p.value);
    });
    return out;
}

const clock = (ms: number, timezone: string | undefined, hour12: boolean | undefined, locale: string) =>
    format(locale, { hour: '2-digit', minute: '2-digit', hour12: !!hour12, timeZone: resolveTimeZone(timezone) })
        .formatToParts(ms).map(p => (p.type === 'dayPeriod' ? dayPeriodLabel(p.value) : p.value)).join('');

/** The date a zone is on, as year, month and day. */
function dateIn(ms: number, timezone?: string): [number, number, number] {
    const parts = format('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: resolveTimeZone(timezone) }).formatToParts(ms);
    const of = (type: string) => Number(parts.find(p => p.type === type)?.value);
    return [of('year'), of('month'), of('day')];
}

/** How many days a zone is ahead of another: 1 when it is already tomorrow there. */
export function daysAhead(ms: number, there: string, here?: string): number {
    const [a, b] = [dateIn(ms, there), dateIn(ms, here)].map(([y, m, d]) => Date.UTC(y, m - 1, d));
    return Math.round((a - b) / 86400_000);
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
export function clockHtml(s: ClockSettings, f: ClockFrame): string {
    const city = s.showCity !== false ? cityInside(s) : '';
    const date = s.showDate !== false
        ? format(f.locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: resolveTimeZone(s.timezone) }).format(f.now) : '';
    const time = `<div class="ctr">${city ? `<div class="sub city">${e(city)}</div>` : ''}<div class="big" dir="ltr"></div>`
        + `${date ? `<div class="sub">${e(date)}</div>` : ''}</div>`;

    const zones = clockZones(s.zones);
    const place = zones.length ? zonesPlace(f.w, f.h) : '';
    const rows = place ? zones.map(z => {
        const days = daysAhead(f.now, z.timezone, s.timezone);
        return `<li><span title="${e(z.city)}">${e(z.city)}</span><b dir="ltr">${e(clock(f.now, z.timezone, s.hour12, f.locale))}`
            + `${days ? ` <em>${days > 0 ? '+' : '−'}${Math.abs(days)}</em>` : ''}</b></li>`;
    }).join('') : '';
    const list = place ? `<div class="lst zones"><h4>${e(f.t('widget.clock.other_zones'))}</h4><ol>${rows}</ol></div>` : '';

    const body = place === 'beside' ? `<div class="cols beside">${time}${list}</div>` : place ? `${time}<div class="sep"></div>${list}` : time;
    return `<div class="w${f.h <= 1 ? ' one' : ''}">${body}${f.h >= 2 && s.showFoot !== false ? footHtml(s, f) : ''}</div>`;
}
