/**
 * The size a preview is tried at: the bar above it, with the usual sizes, the grid of every size, and the button that
 * swaps one for the other. It holds the size tried and says when it changes; what is drawn at it is the preview's.
 */
import { cellsLabel, clampCells, sameCells, tilePixels, type Cells, type Metrics } from '../../../services/previewSize';
import type { SizeNote } from './sizeOnBoard';

export interface SizePicker {
    /** The size tried, in cells; null while it is the one the tile has on the board. */
    cells(): Cells | null;
    /** The tile as the board has it, or null when there is none to try it on (the bar is hidden). */
    board(metrics: Metrics | null): void;
    /** The pixels the tile takes at the size tried. */
    pixels(): { w: number; h: number } | null;
    /** The height the preview keeps at its top for the buttons and the line under them; 0 where there are none. */
    room(): number;
}

const NONE: SizePicker = { cells: () => null, board: () => {}, pixels: () => null, room: () => 0 };

/** The height kept at the top of the preview for its buttons and the line under them, so the tile does not move when they show. */
const HEAD = 104;

/**
 * Keeps room in the preview's box, above and below the tile, and gives what is left to draw it in. The box's own size
 * does not change with its padding, so this can be asked again on every drawing.
 */
export function stageRoom(stage: HTMLElement, top: number, bottom = 0): { width: number; height: number } {
    stage.style.paddingTop = top ? `${top}px` : '';
    stage.style.paddingBottom = bottom ? `${bottom}px` : '';
    return { width: stage.clientWidth, height: stage.clientHeight - top - bottom };
}

const ICONS: Record<string, string> = {
    warn: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
};

/** The card's parts: a badge with the sign of the tone, and the title with what is behind it. */
function noteParts(note: SizeNote): HTMLElement[] {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[note.tone]}</svg>`;
    const body = document.createElement('span');
    body.className = 'body';
    const title = document.createElement('b');
    title.textContent = note.title;
    body.append(title);
    if (note.detail) {
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.textContent = note.detail;
        body.append(detail);
    }
    return [badge, body];
}

/**
 * `note` says what there is to know about a size before it is saved: what stops it from being given to the tile, or
 * what it would take out of a section. The sizes tried are remembered, so a step can be taken back and taken again.
 */
export function sizePicker(root: ShadowRoot, onChange: () => void, note?: (to: Cells) => SizeNote | null): SizePicker {
    const bar = root.getElementById('look-size');
    const pick = bar?.querySelector<HTMLElement>('#look-size-pick') ?? null;
    if (!bar || !pick) return NONE;
    const sizes = bar.querySelector<HTMLElement>('#look-size-sizes')!;
    const custom = bar.querySelector<HTMLElement>('#look-size-custom')!;
    // Inside the preview's box, over its top: they show only when there is something to undo, redo or go back to.
    const head = root.getElementById('look-size-head');
    const undo = root.getElementById('look-size-undo') as HTMLButtonElement | null;
    const redo = root.getElementById('look-size-redo') as HTMLButtonElement | null;
    /** Back to the size the tile has on the board now (the preview only: nothing on the board is touched). */
    const reset = root.getElementById('look-size-reset') as HTMLButtonElement | null;
    const noteEl = root.getElementById('look-size-note');
    /** The change of size, on the row of the buttons: sizes read the same in every language, left to right. */
    const changeEl = root.getElementById('look-size-change');
    const cellButtons = [...pick.querySelectorAll<HTMLButtonElement>('.look-cell')];
    const at = (b: HTMLElement): Cells => ({ w: Number(b.dataset.w), h: Number(b.dataset.h) });

    let tried: Cells | null = null;
    // The sizes tried before this one and the ones taken back, null being the board's own.
    let past: (Cells | null)[] = [];
    let future: (Cells | null)[] = [];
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
        if (undo) undo.hidden = past.length === 0;
        if (redo) redo.hidden = future.length === 0;
        if (reset) reset.hidden = tried === null;
        // A size that cannot be given is tried all the same, to look at it: the note says so.
        const said = tried && note ? note(tried) : null;
        if (noteEl) {
            noteEl.replaceChildren();
            if (said) noteEl.append(...noteParts(said));
            noteEl.title = said ? [said.title, said.detail].filter(Boolean).join('. ') : '';
            noteEl.dataset.tone = said?.tone ?? '';
        }
        if (changeEl) {
            changeEl.hidden = !said;
            changeEl.dataset.tone = said?.tone ?? '';
            changeEl.textContent = said ? `${cellsLabel(said.from)} → ${cellsLabel(said.to)}` : '';
        }
        const shown = now();
        for (const b of sizes.querySelectorAll<HTMLButtonElement>('.look-size__btn')) {
            b.setAttribute('aria-pressed', String(sameCells(shown, at(b))));
        }
        light(null);
    };

    /** Tries another size: the board's own again when it is the one the tile has. */
    const go = (next: Cells | null) => {
        if (next === tried || (next && tried && sameCells(next, tried))) return;
        past.push(tried);
        future = [];
        tried = next;
        onChange();
    };
    const choose = (next: Cells) => {
        const c = clampCells(next);
        go(metrics && c.w === metrics.cols && c.h === metrics.rows ? null : c);
    };

    const showGrid = (on: boolean) => {
        grid = on;
        sizes.hidden = on;
        pick.hidden = !on;
        custom.setAttribute('aria-pressed', String(on));
        // The bar changes height, and with it the room the preview has.
        onChange();
    };

    undo?.addEventListener('click', () => {
        if (!past.length) return;
        future.push(tried);
        tried = past.pop()!;
        onChange();
    });
    redo?.addEventListener('click', () => {
        if (!future.length) return;
        past.push(tried);
        tried = future.pop()!;
        onChange();
    });
    reset?.addEventListener('click', () => go(null));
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
            if (head) head.hidden = !m;
            if (m) sync();
        },
        room: () => (metrics ? HEAD : 0),
        pixels: () => (metrics ? (tried ? tilePixels(tried, metrics) : { w: metrics.width, h: metrics.height }) : null),
    };
}
