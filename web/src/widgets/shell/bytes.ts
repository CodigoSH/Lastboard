export const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** The unit a size is written in: the largest it reaches `least` of. */
export function byteUnit(n: number, least = 1): number {
    let i = 0;
    for (let v = Math.abs(n); v >= 1024 * least && i < BYTE_UNITS.length - 1; v /= 1024) i++;
    return i;
}

/** A size as it is written, with its unit apart: one decimal while it has a single figure. */
export function byteParts(n: number, num: (value: number, decimals?: number) => string): { text: string; unit: string } {
    const i = byteUnit(n);
    const size = n / 1024 ** i;
    return { text: num(size, i > 0 && Math.abs(size) < 10 ? 1 : 0), unit: BYTE_UNITS[i]! };
}
