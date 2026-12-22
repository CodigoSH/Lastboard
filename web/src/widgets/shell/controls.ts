import { placeMenu } from '../service/serviceView.template';

/**
 * The foot of a tile, its small buttons and the menu one of them opens. Every widget that has them draws them
 * from here, so a service and a note read as one family.
 */
export const CONTROLS_CSS = `
.foot { display: flex; align-items: center; gap: 8px; padding: 7px 12px; border-top: 1px solid var(--border); font: 400 calc(11.5px * var(--fs, 1))/1 var(--font-sans); font-variant-numeric: tabular-nums; color: var(--text-dim); white-space: nowrap; overflow: hidden; margin-top: auto; }
/* It clips at its own edge: a little more of it, given back, so the tail of a letter is not cut. */
.foot .st { overflow: hidden; text-overflow: ellipsis; min-width: 0; padding-block: 3px; margin-block: -3px; }
.foot .sp { flex: 1; }
.foot a { color: var(--accent-text); text-decoration: none; flex: none; }
.foot a:hover { text-decoration: underline; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 3px rgba(var(--ok-rgb), .15); flex: none; }
.dot.warn { background: var(--warn); box-shadow: 0 0 0 3px rgba(var(--warn-rgb), .15); }
.act { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border: 1px solid var(--border); border-radius: var(--radius-pill);
    font: 600 calc(11.5px * var(--fs, 1))/1 var(--font-sans); color: var(--text-main); background: transparent;
    white-space: nowrap; flex: none; cursor: pointer; }
.act:hover:not(:disabled) { border-color: rgba(var(--accent-rgb), .5); }
.act:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.act svg { width: 10px; height: 10px; }
.act.acc { color: var(--accent-text); border: 1px solid var(--accent); }
.act.dis, .act:disabled { opacity: .45; cursor: default; }
.act.ico { padding: 0 6px; }
.spin { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--text-dim); border-top-color: transparent; flex: none; animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
.act.open { background: rgba(var(--accent-rgb), .10); border-color: rgba(var(--accent-rgb), .5); }

.menu { position: absolute; z-index: 5; inset-inline-end: 10px; background: var(--surface-solid); border: 1px solid var(--border); border-radius: var(--radius);
    box-shadow: 0 10px 30px rgba(0, 0, 0, .45); padding: 6px; min-width: 170px; }
.menu::after { content: ""; position: absolute; top: 100%; left: var(--ax, 50%); transform: translateX(-50%); border: 6px solid transparent; border-top-color: var(--border); }
.menu.below::after { top: auto; bottom: 100%; border-top-color: transparent; border-bottom-color: var(--border); }
.menu h5 { margin: 2px 8px 6px; font: 400 9.5px/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim); }
.menu button { all: unset; box-sizing: border-box; padding: 4px 8px; font-size: 12px; border-radius: var(--radius-pill); display: flex; align-items: center; gap: 10px; cursor: pointer; color: var(--text-main); white-space: nowrap; }
.menu button:hover, .menu button:focus-visible { background: rgba(var(--accent-rgb), .10); }
.menu.g2 { display: grid; grid-template-columns: 1fr 1fr; min-width: 200px; }
.menu.g2 h5, .menu.g2 hr, .menu.g2 .full { grid-column: 1 / -1; }
.menu hr { border: 0; border-top: 1px solid var(--border); margin: 4px 2px; }
`;

/** What clips the board: the nearest scrolling ancestor, or the window. */
export function clipRect(host: HTMLElement): DOMRect {
    let node: Element = host;
    while (node) {
        const parent = node.parentElement ?? ((node.getRootNode() as ShadowRoot).host as Element | undefined);
        if (!parent) break;
        const overflowY = getComputedStyle(parent).overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'hidden') return parent.getBoundingClientRect();
        node = parent;
    }
    return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

/** An open menu leaves its tile: the tile goes over its neighbours while it is open. */
export function raiseTile(host: HTMLElement, on: boolean): void {
    const card = host.closest('.bookmark-grid__card') as HTMLElement | null;
    if (card) card.style.zIndex = on ? '30' : '';
}

/**
 * Puts a menu of `host` over `button`, or under it when there is no room above, with its point over the
 * button's middle and neither of its sides past what clips the board.
 */
export function placeOverButton(host: HTMLElement, menu: HTMLElement, button: HTMLElement): void {
    menu.style.top = '';
    menu.style.bottom = '0px';
    menu.style.transform = '';
    const clip = clipRect(host);
    const b = button.getBoundingClientRect();
    const place = placeMenu(host.getBoundingClientRect(), b, { left: menu.getBoundingClientRect().left, height: menu.offsetHeight }, clip);
    menu.classList.toggle('below', place.below);
    if (place.below) { menu.style.bottom = ''; menu.style.top = `${place.offset}px`; }
    else menu.style.bottom = `${place.offset}px`;
    const box = menu.getBoundingClientRect();
    const shift = sideShift(box, clip);
    if (shift) menu.style.transform = `translateX(${shift}px)`;
    // The point is measured once the menu sits where it will stay.
    menu.style.setProperty('--ax', `${b.left + b.width / 2 - box.left - shift}px`);
}

/** How far a box has to move sideways to keep a margin from what clips it. */
export function sideShift(box: { left: number; right: number }, clip: { left: number; right: number }): number {
    const MARGIN = 6;
    if (box.left < clip.left + MARGIN) return clip.left + MARGIN - box.left;
    if (box.right > clip.right - MARGIN) return clip.right - MARGIN - box.right;
    return 0;
}
