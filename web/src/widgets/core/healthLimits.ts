/**
 * From where a reading of Server Health is amber and red: the usual limits, or its owner's. Every view colours by
 * them, the classic one too. Pure, and with no other part of the widget, so both views can take it.
 */

export type Limited = 'cpu' | 'ram' | 'temp' | 'disk';
export const LIMITED: readonly Limited[] = ['cpu', 'ram', 'temp', 'disk'];

/** From where a reading is amber, and red. A temperature in degrees Celsius. */
export const DEFAULT_LIMITS: Readonly<Record<Limited, readonly [number, number]>> = {
    cpu: [60, 80], ram: [60, 80], temp: [50, 70], disk: [75, 90],
};

/** Whether a pair of limits can be kept: two numbers, the first below the second, a share at most a hundred. */
export function validLimits(k: Limited, pair: unknown): pair is [number, number] {
    return Array.isArray(pair) && pair.length === 2
        && pair.every(v => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= (k === 'temp' ? 150 : 100))
        && pair[0] < pair[1];
}

/** The owner's limits where they make sense, the usual ones where not. */
export function limitsOf(c: { limits?: Record<string, unknown> }): Record<Limited, [number, number]> {
    const out = {} as Record<Limited, [number, number]>;
    for (const k of LIMITED) {
        const pair = c.limits?.[k];
        out[k] = validLimits(k, pair) ? [pair[0], pair[1]] : [...DEFAULT_LIMITS[k]];
    }
    return out;
}

export type Level = '' | 'warn' | 'bad';

export const levelOf = (v: number | null | undefined, [warn, bad]: readonly [number, number]): Level =>
    typeof v !== 'number' ? '' : v >= bad ? 'bad' : v >= warn ? 'warn' : '';

/** A limit as the settings show it: a temperature in the account's unit. */
export const shownLimit = (k: Limited, v: number, imperial: boolean): number =>
    k === 'temp' && imperial ? Math.round(v * 9 / 5 + 32) : v;

/**
 * The limits typed in the settings, in the account's unit: the ones to keep, or the reading whose pair cannot be.
 * One left empty is the usual one; a pair that is the usual one is not kept, so a later change of the usual reaches it.
 */
export function typedLimits(typed: Record<Limited, [string, string]>, imperial: boolean): { limits: Partial<Record<Limited, [number, number]>>; wrong: Limited | null } {
    const limits: Partial<Record<Limited, [number, number]>> = {};
    for (const k of LIMITED) {
        const [a, b] = typed[k].map(s => s.trim());
        if (!a && !b) continue;
        const celsius = (s: string) => {
            const n = Number(s.replace(',', '.'));
            return k === 'temp' && imperial ? (n - 32) * 5 / 9 : n;
        };
        const pair = [a ? celsius(a) : DEFAULT_LIMITS[k][0], b ? celsius(b) : DEFAULT_LIMITS[k][1]].map(v => Math.round(v * 10) / 10);
        if (!validLimits(k, pair)) return { limits, wrong: k };
        if (pair[0] !== DEFAULT_LIMITS[k][0] || pair[1] !== DEFAULT_LIMITS[k][1]) limits[k] = pair;
    }
    return { limits, wrong: null };
}
