/**
 * From where a reading of Server Health is amber and red: the usual limits, or its owner's, kept in its look as
 * every widget keeps them. Every view colours by them, the classic one too, whether "colour by value" is on or not.
 */
import { readLook } from '../../services/widgetLook';
import { levelBy, limitAttr, rangeOf, validPair, type Level, type LimitMark, type Pair } from '../shell/limits';

export type { Level };
export type Limited = 'cpu' | 'ram' | 'temp' | 'disk';
export const LIMITED: readonly Limited[] = ['cpu', 'ram', 'temp', 'disk'];

/** From where a reading is amber, and red. A temperature in degrees Celsius. */
export const DEFAULT_LIMITS: Readonly<Record<Limited, Pair>> = {
    cpu: [60, 80], ram: [60, 80], temp: [50, 70], disk: [75, 90],
};

const LABELS: Record<Limited, string> = { cpu: 'widget.telemetry.cpu', ram: 'widget.telemetry.ram', temp: 'widget.telemetry.temp', disk: 'server_info.disk' };

const markOf = (k: Limited, name: string): LimitMark =>
    ({ k, n: name, d: DEFAULT_LIMITS[k], u: k === 'temp' ? '°C' : '%', ...(k === 'temp' ? { t: 1 as const } : {}), a: 1 });

/** Whether a pair can be kept for a reading: within what the reading can be. */
export function validLimits(k: Limited, pair: unknown): pair is [number, number] {
    const range = rangeOf(markOf(k, ''))!;
    return validPair(pair) && pair.every(v => v >= range[0] && v <= range[1]);
}

/** The owner's limits where they make sense, the usual ones where not: those being tried in the settings first. */
export function limitsOf(c: object, shape?: { limits?: Readonly<Record<string, Pair>> }): Record<Limited, Pair> {
    const own = shape?.limits ?? readLook(c).limits;
    const out = {} as Record<Limited, Pair>;
    for (const k of LIMITED) {
        const pair = Object.prototype.hasOwnProperty.call(own, k) ? own[k] : undefined;
        out[k] = validLimits(k, pair) ? pair : DEFAULT_LIMITS[k];
    }
    return out;
}

export const levelOf = levelBy;

/** The four readings, marked for the settings to offer their limits: they are there in every view, drawn or not. */
export const limitMarks = (t: (key: string) => string): string =>
    LIMITED.map(k => `<template${limitAttr(markOf(k, t(LABELS[k])))}></template>`).join('');
