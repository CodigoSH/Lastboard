/**
 * The break a name written without a pill makes in its tile's border.
 *
 * The line is drawn by the sheet and cut between `--gap-from` and `--gap-to`, which only the drawn name can say:
 * how wide it is depends on its letters, and where it starts on the direction of the page. Painting a patch behind
 * the name instead would show on every background that is not one plain colour.
 */

const NAME = ':scope > .widget-title, :scope > .section-title, :scope > .bookmark-grid__label';

function measure(tile: HTMLElement): void {
    const name = tile.querySelector<HTMLElement>(NAME);
    if (!name?.offsetWidth) return;
    // From the outer edge of the border, where the line is drawn; offsetLeft counts from inside it.
    const from = name.offsetLeft + tile.clientLeft;
    tile.style.setProperty('--gap-from', `${from}px`);
    tile.style.setProperty('--gap-to', `${from + name.offsetWidth}px`);
}

// A name changes width when its font arrives, and its place when its tile is resized.
const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
    for (const { target } of entries) {
        const tile = (target as HTMLElement).closest<HTMLElement>('.name-text');
        if (tile) measure(tile);
    }
});

/** To be called whenever tiles were drawn or written again under `root`. */
export function fitNameGaps(root: ParentNode): void {
    root.querySelectorAll<HTMLElement>('.name-text').forEach(tile => {
        const name = tile.querySelector<HTMLElement>(NAME);
        if (!name) return;
        observer?.observe(tile);
        observer?.observe(name);
        measure(tile);
    });
}
