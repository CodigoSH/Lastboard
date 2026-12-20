/**
 * The size a widget is tried at in the settings window, in the board's own cells.
 *
 * A widget draws what its size has room for, and it counts that in cells (columns and rows of the board), so the
 * preview is sized the same way: a size that cannot exist on the board is never shown. Pure, so it can be tested.
 */

export interface Cells { w: number; h: number }

export const MAX_W = 6;
export const MAX_H = 4;

/** The sizes offered as buttons, each drawn as the cells it takes. */
export const SIZE_SHORTCUTS: readonly Cells[] = [
    { w: 1, h: 1 }, { w: 2, h: 1 }, { w: 2, h: 2 }, { w: 3, h: 2 }, { w: 4, h: 2 }, { w: 4, h: 3 },
];

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(n) || lo));

export const clampCells = (c: Cells): Cells => ({ w: clamp(c.w, 1, MAX_W), h: clamp(c.h, 1, MAX_H) });

export const sameCells = (a: Cells | null, b: Cells | null): boolean => !!a && !!b && a.w === b.w && a.h === b.h;

export const cellsLabel = (c: Cells): string => `${c.w} × ${c.h}`;

/** A tile of the board as measured: the cells it takes, its size in pixels, and the board's gap between cells. */
export interface Metrics { cols: number; rows: number; width: number; height: number; gap: number }

/** The pixels a tile of `c` cells takes, from how big one cell is on this board. */
export function tilePixels(c: Cells, m: Metrics): { w: number; h: number } {
    const cellW = (m.width - (m.cols - 1) * m.gap) / m.cols;
    const cellH = (m.height - (m.rows - 1) * m.gap) / m.rows;
    return { w: c.w * cellW + (c.w - 1) * m.gap, h: c.h * cellH + (c.h - 1) * m.gap };
}

/** The button's drawing: a grid of cells with the ones the size takes filled, so no word is needed. */
export function sizeIcon(c: Cells): string {
    const cell = 4.5, gap = 1.5;
    let out = '';
    for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 4; x++) {
            const on = x < c.w && y < c.h;
            out += `<rect x="${(1 + x * (cell + gap)).toFixed(1)}" y="${(3.75 + y * (cell + gap)).toFixed(1)}" width="${cell}" height="${cell}" rx="1"`
                + (on ? ' fill="currentColor"' : ' fill="none" stroke="currentColor" stroke-width="0.9" opacity=".35"') + '/>';
        }
    }
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${out}</svg>`;
}
