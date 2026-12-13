/** How long a tile counts as arriving: as long as its lines take to draw themselves. */
export const ARRIVING_MS = 1800;

/**
 * A tile arriving on the board: for a moment its lines draw themselves and its rings and bars fill, and not at
 * every reading after, which draws the tile again.
 */
export function arrive(host: HTMLElement): void {
    host.toggleAttribute('data-enter', true);
    setTimeout(() => host.toggleAttribute('data-enter', false), ARRIVING_MS);
}
