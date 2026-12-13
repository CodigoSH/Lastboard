import { escapeHtml } from '../../services/escape';

/**
 * From where a figure is amber and red, for every widget that colours by value. A pair is [amber, red]: amber
 * below red is worse as it climbs, amber above red is worse as it falls (a battery, the free space).
 */

export type Pair = readonly [number, number];
export type Level = '' | 'warn' | 'bad';

/** Whether a pair can be kept: two plain numbers that are not the same. */
export function validPair(pair: unknown): pair is [number, number] {
    return Array.isArray(pair) && pair.length === 2
        && pair.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e6) && pair[0] !== pair[1];
}

/** Whether the figure is worse as it falls. */
export const falling = (pair: Pair): boolean => pair[0] > pair[1];

/** Amber and red from where each starts, both included, whichever way the figure gets worse. */
export function levelBy(v: number | null | undefined, pair: Pair): Level {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '';
    const [warn, bad] = pair;
    if (falling(pair)) return v <= bad ? 'bad' : v <= warn ? 'warn' : '';
    return v >= bad ? 'bad' : v >= warn ? 'warn' : '';
}

/** The owner's pair for a figure, where there is one that can be kept. */
export const ownPair = (limits: Readonly<Record<string, Pair>> | undefined, key: string): Pair | null => {
    // What every object has, a key such as "constructor", is not a pair either.
    const pair: unknown = limits?.[key];
    return validPair(pair) ? pair : null;
};

/**
 * A figure whose limits can be moved, as its widget marks it for the settings: its key in the look, its name, its
 * usual pair, its unit, whether it is a temperature (kept in degrees Celsius) and whether its widget always
 * colours it, the box "colour by value" or not.
 */
export interface LimitMark {
    k: string;
    n: string;
    d: Pair;
    u: string;
    t?: 1;
    a?: 1;
}

export const limitAttr = (mark: LimitMark): string => ` data-limit="${escapeHtml(JSON.stringify(mark))}"`;

/** The marks a tile carries, each once, in the order they are drawn. */
export function marksIn(root: ParentNode | null | undefined): LimitMark[] {
    const out = new Map<string, LimitMark>();
    for (const el of root?.querySelectorAll<HTMLElement>('[data-limit]') ?? []) {
        try {
            const m = JSON.parse(el.dataset.limit!) as LimitMark;
            if (typeof m?.k === 'string' && typeof m.n === 'string' && validPair(m.d) && !out.has(m.k)) out.set(m.k, m);
        } catch { /* not a mark */ }
    }
    return [...out.values()];
}

/** The range a figure's limits can be in: a share from 0 to 100, a temperature from -50 to 150 °C. */
export const rangeOf = (mark: Pick<LimitMark, 'u' | 't'>): [number, number] | null =>
    mark.t ? [-50, 150] : mark.u === '%' ? [0, 100] : null;

const toF = (c: number) => Math.round((c * 9 / 5 + 32) * 10) / 10;
const toC = (f: number) => (f - 32) * 5 / 9;

/** A limit as the settings show it: a temperature in the account's unit. */
export const shownLimit = (mark: Pick<LimitMark, 't'>, v: number, imperial: boolean): number => (mark.t && imperial ? toF(v) : v);

/**
 * What was typed for a figure: null to keep its usual pair, a pair to keep, or 'wrong'. A box left empty is its usual
 * value, which is rising: falling, both are needed. A pair that is the usual one is not kept, so a later change of the
 * usual reaches it.
 */
export function typedPair(mark: LimitMark, typed: [string, string], down: boolean, imperial: boolean): Pair | null | 'wrong' {
    const [a, b] = typed.map(s => s.trim());
    if (!a && !b && !down) return null;
    const read = (s: string, usual: number) => {
        if (!s) return usual;
        const n = Number(s.replace(',', '.'));
        return mark.t && imperial ? toC(n) : n;
    };
    const pair: [number, number] = [read(a, mark.d[0]), read(b, mark.d[1])].map(v => Math.round(v * 10) / 10) as [number, number];
    const range = rangeOf(mark);
    if (!validPair(pair) || falling(pair) !== down || (range && pair.some(v => v < range[0] || v > range[1]))) return 'wrong';
    return pair[0] === mark.d[0] && pair[1] === mark.d[1] ? null : pair;
}
