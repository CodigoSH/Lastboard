import { describe, expect, test } from 'bun:test';
import { cellsLabel, clampCells, MAX_H, MAX_W, sameCells, SIZE_SHORTCUTS, sizeIcon, tilePixels } from './previewSize';

describe('previewSize', () => {
    test('a size stays among the sizes the board can have', () => {
        expect(clampCells({ w: 0, h: -3 })).toEqual({ w: 1, h: 1 });
        expect(clampCells({ w: 99, h: 99 })).toEqual({ w: MAX_W, h: MAX_H });
        expect(clampCells({ w: NaN, h: 2.6 })).toEqual({ w: 1, h: 3 });
    });

    test('every shortcut is a size that can exist', () => {
        for (const s of SIZE_SHORTCUTS) expect(clampCells(s)).toEqual(s);
        expect(new Set(SIZE_SHORTCUTS.map(cellsLabel)).size).toBe(SIZE_SHORTCUTS.length);
    });

    test('sizes are compared by their cells', () => {
        expect(sameCells({ w: 2, h: 1 }, { w: 2, h: 1 })).toBe(true);
        expect(sameCells({ w: 2, h: 1 }, { w: 1, h: 2 })).toBe(false);
        expect(sameCells(null, { w: 1, h: 1 })).toBe(false);
    });

    test('the pixels follow the cell of this board, gaps included', () => {
        // A 3 × 2 tile of 100px cells and 16px gaps: 3*100 + 2*16 wide, 2*100 + 16 tall.
        const m = { cols: 3, rows: 2, width: 332, height: 216, gap: 16 };
        expect(tilePixels({ w: 3, h: 2 }, m)).toEqual({ w: 332, h: 216 });
        expect(tilePixels({ w: 1, h: 1 }, m)).toEqual({ w: 100, h: 100 });
        expect(tilePixels({ w: 4, h: 3 }, m)).toEqual({ w: 448, h: 332 });
    });

    test('the drawing fills as many cells as the size takes', () => {
        const filled = (svg: string) => (svg.match(/fill="currentColor"/g) ?? []).length;
        expect(filled(sizeIcon({ w: 1, h: 1 }))).toBe(1);
        expect(filled(sizeIcon({ w: 3, h: 2 }))).toBe(6);
        expect(filled(sizeIcon({ w: 4, h: 3 }))).toBe(12);
        expect(sizeIcon({ w: 2, h: 2 })).toContain('aria-hidden="true"');
    });
});
