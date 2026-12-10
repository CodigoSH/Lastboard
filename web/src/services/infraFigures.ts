import { byteUnit } from './dockerOverview';
import { i18n } from './i18n';

/** A figure as the infrastructure tiles write it: one decimal at most, in the numerals of the language. */
export const infraNumber = (n: number): string => i18n.formatNumber(n, { maximumFractionDigits: 1 });

/** A size in the largest unit it fills, with a decimal only while it is small enough to need it. */
export function infraBytes(n: number): string {
    const { value, unit } = byteUnit(n);
    return i18n.formatNumber(value, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: value < 10 && unit !== 'byte' ? 1 : 0 });
}
