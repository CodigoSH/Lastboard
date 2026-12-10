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
.row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 4px 14px; font-size: calc(12px * var(--fs, 1)); min-width: 0; transition: background .15s; }
.row:hover { background: rgba(var(--accent-rgb), .07); }
.row:focus-visible, .open:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.row .n { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row.o .n { color: var(--text-dim); }
.row .v { flex: none; min-width: 48px; text-align: end; font: 600 calc(11px * var(--fs, 1))/1 var(--font-mono); color: var(--text-dim); font-variant-numeric: tabular-nums; }
.row .v.warn { color: var(--warn); } .row .v.bad { color: var(--danger); }
.ic { flex: none; width: 18px; height: 18px; display: grid; place-items: center; border-radius: 5px; overflow: hidden; border: 1px solid var(--border); background: var(--track); }
.ic img { width: 100%; height: 100%; object-fit: contain; }
.ic svg { width: 12px; height: 12px; fill: var(--text-dim); opacity: .7; }
.g .ic { border-color: rgba(var(--ok-rgb), .4); background: rgba(var(--ok-rgb), .16); }
.w-row .ic { border-color: rgba(var(--warn-rgb), .6); background: rgba(var(--warn-rgb), .16); }
.r .ic { border-color: rgba(var(--danger-rgb), .6); background: rgba(var(--danger-rgb), .16); }
.foot .open { flex: none; color: var(--accent); }
.foot .open:hover { text-decoration: underline; }
`;
