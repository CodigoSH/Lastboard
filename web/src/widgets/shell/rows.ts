/**
 * The list a tile draws its things in, one line each with its icon, its name and its readings, and the link to
 * the page at its foot. Monitoring, Docker and Proxmox draw them from here.
 */

/** The fallback a bookmark with no icon wears, so a row and a tile are the same kind of thing. */
export const FALLBACK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>';

export const ROWS_CSS = `
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: start; }
.kpis.under { border-bottom: 1px solid var(--border); }
.kpis.mid { flex: 1; align-items: center; }
.rows { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--border) transparent; padding-block: 2px; }
/* With no foot under it, off the edge of the tile. */
.w > .rows:last-child, .w > .cols:last-child .rows { padding-bottom: 8px; }
.row { display: flex; align-items: center; gap: 10px; width: 100%; padding: calc(4px * var(--air, 1)) 14px; font-size: calc(12px * var(--fs, 1)); min-width: 0; transition: background .15s; }
.row:hover { background: rgba(var(--accent-rgb), .07); }
.row:focus-visible, .open:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.row .n { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row.o .n { color: var(--text-dim); }
.row .v { flex: none; min-width: max(48px, var(--col, 0ch)); text-align: end; font: 600 calc(11.5px * var(--fs, 1))/1 var(--font-sans); color: var(--text-dim); font-variant-numeric: tabular-nums; }
.row .v.warn { color: var(--warn-text); } .row .v.bad { color: var(--danger-text); }
.ic { flex: none; width: 18px; height: 18px; display: grid; place-items: center; border-radius: var(--radius-detail); overflow: hidden; border: 1px solid var(--border); background: var(--track); }
.ic img { width: 100%; height: 100%; object-fit: contain; }
.ic svg { width: 12px; height: 12px; fill: var(--text-dim); opacity: .7; }
.g .ic { border-color: rgba(var(--ok-rgb), .4); background: rgba(var(--ok-rgb), .16); }
.w-row .ic { border-color: rgba(var(--warn-rgb), .6); background: rgba(var(--warn-rgb), .16); }
.r .ic { border-color: rgba(var(--danger-rgb), .6); background: rgba(var(--danger-rgb), .16); }
/* Many things in little room: a cell each, its state the colour of the strip at its side. */
.cells { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); align-content: start; gap: calc(6px * var(--air, 1)); padding: calc(8px * var(--air, 1)) 14px; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.cell { display: flex; align-items: center; gap: 7px; min-width: 0; padding: calc(6px * var(--air, 1)) 8px; border: 1px solid var(--border); border-radius: var(--radius-pill); font-size: calc(11.5px * var(--fs, 1)); line-height: 1.2; background: rgba(var(--ok-rgb), .06); transition: border-color .15s; }
.cell i { flex: none; width: 3px; align-self: stretch; min-height: 13px; border-radius: 2px; background: var(--ok); }
.cell span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cell.r { border-color: rgba(var(--danger-rgb), .5); background: rgba(var(--danger-rgb), .08); } .cell.r i { background: var(--danger); }
.cell.w-row i { background: var(--warn); }
.cell.o { background: none; } .cell.o i { background: var(--text-dim); opacity: .5; } .cell.o span { color: var(--text-dim); }
button.cell:hover { border-color: rgba(var(--accent-rgb), .55); }
.cell:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
/* Pictures, as many as there is room for: whole ones, never one cut in half. Their height gives their width. */
.posters { flex: 1; min-height: 0; container-type: size; margin: 12px 14px 8px; overflow: hidden; }
.posters > div { --ph: calc((100cqh - (var(--lines) - 1) * 10px) / var(--lines) - var(--cap)); display: grid; grid-template-columns: repeat(auto-fill, minmax(calc(var(--ph) * .55), 1fr)); grid-template-rows: repeat(var(--lines), auto); grid-auto-rows: 0; gap: 10px; }
.po { display: block; min-width: 0; overflow: hidden; color: inherit; text-decoration: none; }
.po .pic { display: grid; place-items: center; width: 100%; aspect-ratio: 2 / 3; max-height: var(--ph); overflow: hidden; box-sizing: border-box; border: 1px solid var(--border); border-radius: var(--radius-detail); background: var(--track); }
.po .pic img { width: 100%; height: 100%; min-height: 0; object-fit: cover; }
.po .pic span { padding: 6px; font-size: calc(11px * var(--fs, 1)); line-height: 1.25; text-align: center; overflow-wrap: anywhere; color: var(--text-dim); }
.posters.sq > div { grid-template-columns: repeat(auto-fill, minmax(calc(var(--ph) * .88), 1fr)); }
.posters.sq .pic { aspect-ratio: 1; }
a.po:hover .pic { border-color: rgba(var(--accent-rgb), .7); }
a.po:focus-visible { outline: none; } a.po:focus-visible .pic { outline: 2px solid var(--accent); outline-offset: -2px; }
.po b, .po small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 calc(11px * var(--fs, 1))/calc(15px * var(--fs, 1)) var(--font-sans); }
.po b { margin-top: 5px; } .po bdi { display: block; overflow: hidden; text-overflow: ellipsis; } .po small { color: var(--text-dim); font-weight: 400; }
/* A reading of each row drawn as a bar. */
.row .rb { flex: 1 1 0; min-width: 24px; height: 5px; border-radius: 3px; background: var(--track); overflow: hidden; }
.row .rb i { display: block; height: 100%; border-radius: 3px; background: var(--c, var(--accent)); }
.row.barred .n { flex: 0 1 40%; }
.foot .open { flex: none; color: var(--accent-text); }
.foot .open:hover { text-decoration: underline; }
`;
