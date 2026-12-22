import css from './brandMark.css' with { type: 'text' };

/**
 * The mark of Lastboard as pieces that can move, and the small board of tiles drawn behind it. The mark is the one of
 * public/images/brand/lastboard.svg, shape by shape: a test compares them. Pure: markup only.
 */
export const BRAND_CSS: string = css;

const CORNER = 'M7 33 V18 A11 11 0 0 1 18 7 H33 V16 H21 A5 5 0 0 0 16 21 V33 Z';
const CORNERS = [0, 90, 180, 270].map(a => `<path d="${CORNER}"${a ? ` transform="rotate(${a} 50 50)"` : ''}/>`).join('');

/** The four corners of the mark alone, to hold something else. */
export const cornersHtml = (cls: string): string => `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">${CORNERS}</svg>`;

export type PieceState = 'off' | 'now' | 'on';
/** The three panels and the dot. */
export const PIECES = 4;

export const markHtml = (): string => `<svg class="lb-mark" viewBox="0 0 100 100" aria-hidden="true">
    <g class="lb-mark__frame">${CORNERS}</g>
    <rect class="lb-mark__piece" x="24" y="24" width="25" height="25" rx="8"/>
    <rect class="lb-mark__piece" x="51" y="24" width="25" height="25" rx="8"/>
    <rect class="lb-mark__piece" x="24" y="51" width="25" height="25" rx="8"/>
    <circle class="lb-mark__ring" cx="63.5" cy="63.5" r="12.5"/>
    <circle class="lb-mark__piece lb-mark__dot" cx="63.5" cy="63.5" r="12.5"/>
</svg>`;

/** Where the tiles gather: a centre, how far they reach, the room left for the mark, and where words begin. */
export interface Focus {
    x: number;
    y: number;
    reach: number;
    hole: number;
    /** How far under the centre the tiles go before they fade away. */
    below?: number;
    /** How far past the centre, towards the text, before they fade away. */
    after?: number;
}

const SIZE = 25;
const PITCH = 32;
const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** How present a tile is for a focus, 0 to 1. */
export function presence(cx: number, cy: number, f: Focus): number {
    const dx = cx - f.x;
    const dy = cy - f.y;
    const far = Math.hypot(dx, dy);
    return clamp(1 - far / f.reach) ** 0.8 * clamp((far - f.hole) / 30)
        * (f.below === undefined ? 1 : clamp(1 - (dy - f.below) / 34))
        * (f.after === undefined ? 1 : clamp(1 - (dx - f.after) / 110));
}

/** The part of the tiles that light up where there is something new but nothing advancing. */
const SOME = 0.45;

/** The same scatter every time, so two drawings of the board are the same board. */
const scatter = (i: number, j: number) => Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5) % 1;

/**
 * The tiles around two places of the mark: --a is how present each one is for the first, --b for the second, --r the
 * order in which it lights up and --d its distance to the second, which times the wave at the end. Coordinates start
 * at the point the stylesheet puts the drawing on.
 */
export function tilesHtml(first: Focus, second: Focus): string {
    const left = Math.min(first.x - first.reach, second.x - second.reach);
    const top = Math.min(first.y - first.reach, second.y - second.reach);
    const right = Math.max(first.x + first.reach, second.x + second.reach);
    const bottom = Math.max(first.y + first.reach, second.y + second.reach);
    let out = '';
    for (let i = Math.floor(left / PITCH); i * PITCH < right; i++) {
        for (let j = Math.floor(top / PITCH); j * PITCH < bottom; j++) {
            const x = i * PITCH + (PITCH - SIZE) / 2;
            const y = j * PITCH + (PITCH - SIZE) / 2;
            const a = presence(x + SIZE / 2, y + SIZE / 2, first);
            const b = presence(x + SIZE / 2, y + SIZE / 2, second);
            if (a < 0.02 && b < 0.02) continue;
            const far = Math.round(Math.hypot(x + SIZE / 2 - second.x, y + SIZE / 2 - second.y));
            const order = scatter(i, j);
            out += `<rect${order < SOME ? ' class="lb-some"' : ''} x="${x}" y="${y}" width="${SIZE}" height="${SIZE}" rx="7" style="--a:${a.toFixed(2)};--b:${b.toFixed(2)};--r:${order.toFixed(2)};--d:${far}"/>`;
        }
    }
    return `<svg class="lb-tiles" width="1" height="1" aria-hidden="true">${out}</svg>`;
}
