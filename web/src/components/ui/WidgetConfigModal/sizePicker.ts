/**
 * The size a preview is tried at: the bar above it, with the usual sizes, the grid of every size, and the button that
 * swaps one for the other. It holds the size tried and says when it changes; what is drawn at it is the preview's.
 */
import { clampCells, sameCells, tilePixels, type Cells, type Metrics } from '../../../services/previewSize';

export interface SizePicker {
    /** The size tried, in cells; null while it is the one the tile has on the board. */
    cells(): Cells | null;
    /** The tile as the board has it, or null when there is none to try it on (the bar is hidden). */
    board(metrics: Metrics | null): void;
    /** The pixels the tile takes at the size tried. */
    pixels(): { w: number; h: number } | null;
}

const NONE: SizePicker = { cells: () => null, board: () => {}, pixels: () => null };

/** `why` says what stops a size from being given to the tile, in words, or null when nothing does. */
export function sizePicker(root: ShadowRoot, onChange: () => void, why?: (to: Cells) => string | null): SizePicker {
    const bar = root.getElementById('look-size');
    const pick = bar?.querySelector<HTMLElement>('#look-size-pick') ?? null;
    if (!bar || !pick) return NONE;
    const sizes = bar.querySelector<HTMLElement>('#look-size-sizes')!;
    const custom = bar.querySelector<HTMLElement>('#look-size-custom')!;
    /** In the corner of the preview: back to the size the tile has on the board, shown only when another is tried. */
    const back = root.getElementById('look-size-back');
    const rest = back?.title ?? '';
    const cellButtons = [...pick.querySelectorAll<HTMLButtonElement>('.look-cell')];
    const at = (b: HTMLElement): Cells => ({ w: Number(b.dataset.w), h: Number(b.dataset.h) });

    let tried: Cells | null = null;
    let metrics: Metrics | null = null;
    let grid = false;
    const now = (): Cells => tried ?? (metrics ? { w: metrics.cols, h: metrics.rows } : { w: 1, h: 1 });

    /** What the cells light up as: the size under the pointer or the focus, else the one tried. */
    const light = (over: Cells | null) => {
        const shown = now();
        for (const b of cellButtons) {
            const c = at(b);
            b.classList.toggle('on', c.w <= shown.w && c.h <= shown.h);
            b.classList.toggle('hot', !!over && c.w <= over.w && c.h <= over.h);
            b.classList.toggle('home', !!metrics && c.w === metrics.cols && c.h === metrics.rows);
            b.tabIndex = sameCells(c, shown) ? 0 : -1;
        }
    };

    const sync = () => {
        if (back) {
            back.hidden = tried === null;
            // A size that cannot be given is tried all the same, to look at it: the arrow says so.
            const stop = tried && why ? why(tried) : null;
            back.classList.toggle('look-size__back--warn', !!stop);
            back.title = stop ?? rest;
            back.setAttribute('aria-label', stop ?? rest);
        }
        const shown = now();
        for (const b of sizes.querySelectorAll<HTMLButtonElement>('.look-size__btn')) {
            b.setAttribute('aria-pressed', String(sameCells(shown, at(b))));
        }
        light(null);
    };

    /** Tries another size: the board's own again when it is the one the tile has. */
    const choose = (next: Cells) => {
        const c = clampCells(next);
        tried = metrics && c.w === metrics.cols && c.h === metrics.rows ? null : c;
        onChange();
    };

    const showGrid = (on: boolean) => {
        grid = on;
        sizes.hidden = on;
        pick.hidden = !on;
        custom.setAttribute('aria-pressed', String(on));
        // The bar changes height, and with it the room the preview has.
        onChange();
    };

    back?.addEventListener('click', () => { tried = null; onChange(); });
    bar.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.look-size__btn, .look-cell');
        if (!b) return;
        if (b === custom) showGrid(!grid);
        else choose(at(b));
    });

    // A press on a cell starts a drag: the cells light up under the pointer and the one it is let go on is chosen.
    // A click is only sent when the press and the release are on the same cell, so a drag is read here.
    const under = (e: PointerEvent): HTMLElement | null =>
        root.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.look-cell') ?? null;
    pick.addEventListener('pointerdown', e => {
        const from = (e.target as HTMLElement).closest<HTMLElement>('.look-cell');
        if (!from || e.button !== 0) return;
        // A finger keeps the events to the cell it touched, which would hide the ones it drags over.
        if (pick.hasPointerCapture?.(e.pointerId)) pick.releasePointerCapture(e.pointerId);
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
        const start = at(from);
        const release = (up: PointerEvent) => {
            window.removeEventListener('pointerup', release);
            window.removeEventListener('pointercancel', cancel);
            const to = up.type === 'pointerup' ? under(up) : null;
            // Released on the cell it began on, the click that follows chooses it.
            if (to && !sameCells(at(to), start)) choose(at(to));
            else light(null);
        };
        const cancel = () => { window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', cancel); light(null); };
        window.addEventListener('pointerup', release);
        window.addEventListener('pointercancel', cancel);
    });
    // Dragging from a button starts the browser's own drag, which ends the pointer's events before it is let go.
    pick.addEventListener('dragstart', e => e.preventDefault());
    pick.addEventListener('pointermove', e => {
        const b = under(e);
        light(b ? at(b) : null);
    });
    pick.addEventListener('pointerleave', e => { if (e.buttons === 0) light(null); });
    pick.addEventListener('focusin', e => light(at(e.target as HTMLElement)));
    pick.addEventListener('focusout', () => light(null));
    // One stop for the tab key, and the arrows move between the cells.
    pick.addEventListener('keydown', e => {
        const from = at(e.target as HTMLElement);
        const step: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
        const d = step[e.key];
        if (!d) return;
        e.preventDefault();
        const to = clampCells({ w: from.w + d[0], h: from.h + d[1] });
        cellButtons.find(b => sameCells(at(b), to))?.focus();
    });

    return {
        cells: () => tried,
        board(m) {
            metrics = m;
            bar.hidden = !m;
            if (back && !m) back.hidden = true;
            if (m) sync();
        },
        pixels: () => (metrics ? (tried ? tilePixels(tried, metrics) : { w: metrics.width, h: metrics.height }) : null),
    };
}
