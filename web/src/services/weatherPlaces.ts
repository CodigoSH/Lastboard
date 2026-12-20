/**
 * The places a weather widget can show.
 *
 * Saved as the widget always saved one: `city`, `latitude` and `longitude` are the first place (the one shown
 * until another is chosen), and `places` holds the others. A widget saved before there were several is a widget
 * with one place, and needs no migration. Kept free of the i18n singleton so the pure card template can use it.
 */

export interface WeatherPlace { city: string; latitude: number; longitude: number }

/** The first place and up to five more. */
export const MAX_PLACES = 6;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A place as it can be drawn: it has somewhere to look up, and a name (its coordinates when it never had one). */
function readPlace(v: unknown): WeatherPlace | null {
    const p = v as { city?: unknown; latitude?: unknown; longitude?: unknown } | null;
    if (!p || !finite(p.latitude) || !finite(p.longitude) || (!p.latitude && !p.longitude)) return null;
    const city = typeof p.city === 'string' ? p.city.trim() : '';
    return { city: city || `${p.latitude.toFixed(2)}, ${p.longitude.toFixed(2)}`, latitude: p.latitude, longitude: p.longitude };
}

/** Every place the widget has, the first one first. */
export function weatherPlaces(content: unknown): WeatherPlace[] {
    const c = (content ?? {}) as { places?: unknown };
    const out: WeatherPlace[] = [];
    const first = readPlace(content);
    if (first) out.push(first);
    if (Array.isArray(c.places)) for (const v of c.places) { const p = readPlace(v); if (p) out.push(p); }
    return out.slice(0, MAX_PLACES);
}

/** Writes the places into a widget's content: the first as the widget's own place, the rest after it. */
export function storePlaces(content: Record<string, any>, places: WeatherPlace[]): void {
    const [first, ...rest] = places.slice(0, MAX_PLACES);
    content.city = first?.city ?? '';
    content.latitude = first?.latitude ?? 0;
    content.longitude = first?.longitude ?? 0;
    if (rest.length) content.places = rest.map(p => ({ city: p.city, latitude: p.latitude, longitude: p.longitude }));
    else delete content.places;
}

/**
 * The name on the pill. A tile named after one of its places (or not named) wears the name of the place on show;
 * a tile with a name of its own keeps it and says the place after it.
 */
export function pillName(title: string, places: WeatherPlace[], index: number): string {
    const shown = places[index]?.city ?? '';
    if (!title || places.some(p => p.city === title)) return shown;
    return `${title} · ${shown}`;
}

/** The arrow on the pill of a tile with several places. */
export const PLACES_CHEVRON = `<svg class="widget-title__chevron" viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;

/* ------------------------------------------------------------ the one on show */

const KEY = (itemId: number) => `lastboard.weather.place.${itemId}`;
/** What was chosen in this page, for a browser that keeps nothing. */
const memory = new Map<number, number>();
const listeners = new Set<(itemId: number) => void>();

/** Which place a widget shows in this browser: the first until another is chosen, and always one that exists. */
export function chosenPlace(itemId: number, count: number): number {
    let n = memory.get(itemId) ?? 0;
    if (!memory.has(itemId)) try { n = parseInt(localStorage.getItem(KEY(itemId)) ?? '', 10) || 0; } catch { /* storage refused: the first */ }
    return n >= 0 && n < count ? n : 0;
}

/** The choice is this browser's, not the board's: it is not written to the server. */
export function choosePlace(itemId: number, index: number): void {
    memory.set(itemId, index);
    try {
        if (index > 0) localStorage.setItem(KEY(itemId), String(index)); else localStorage.removeItem(KEY(itemId));
    } catch { /* storage refused: the choice lasts until the page is left */ }
    for (const fn of listeners) fn(itemId);
}

export function onPlaceChosen(fn: (itemId: number) => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}
