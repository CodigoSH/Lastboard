/**
 * The blocks a tile is made of: figures, a chart, lists, a table and the state it says instead of them. Every
 * widget that shows readings draws them from here, so they read as one family. The colours they take (`--ok`,
 * `--warn`, `--danger`, `--track`) and the tile's own box come with BLOCK_HOST_CSS.
 */
export const BLOCK_HOST_CSS = `
:host {
    --ok: var(--success-color); --ok-rgb: var(--success-rgb);
    --warn: var(--warning-color); --warn-rgb: var(--warning-rgb);
    --danger: var(--danger-color);
    /* The same as words, and the accent as words: --accent-text. */
    --ok-text: var(--success-text); --warn-text: var(--warning-text);
    --track: color-mix(in srgb, var(--text-main) 9%, transparent);
    /* The card leaves room for the pill above (its padding-top with a title), as for every widget. */
    display: block; position: relative; width: 100%; height: 100%; box-sizing: border-box;
    font-family: var(--font-sans); color: var(--text-main);
    /* The board clips what is inside a tile with a name; here .w clips itself, and a menu or a tip has to get out. */
    overflow: visible !important;
}
`;

export const BLOCKS_CSS = `
*, *::before, *::after { box-sizing: border-box; }
.root { height: 100%; }
.w { height: 100%; display: flex; flex-direction: column; overflow: hidden; border-radius: 0 0 var(--radius) var(--radius); }

.kpis { display: flex; gap: 12px; padding: calc(8px * var(--air, 1)) 14px calc(10px * var(--air, 1)); }
.kpi { flex: 1; min-width: 0; }
/* In a narrow tile equal shares cut the long figures: each takes the width of its value, and its label is cut first. */
:is(.kpis, .mini) { container-type: inline-size; }
@container (max-width: 400px) { .kpis:not(:has(.ringed)) .kpi, .mini:not(:has(.ringed)) .kpi { flex: 1 1 auto; } .kpi:not(.ringed) i { contain: inline-size; } }
/* What is cut with an ellipsis runs the way its own words do, or an English name in a right-to-left page loses its beginning.
   It stays on the side the page starts from. */
.kpi i, .row .n, .cell span, .foot .st, .rows.grouped h4 span { unicode-bidi: plaintext; text-align: -webkit-match-parent; text-align: match-parent; }
.kpi i { display: block; font: 400 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; font-style: normal; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi b { display: block; font-family: var(--fig-font, inherit); font-size: calc(19px * var(--fs, 1)); font-weight: var(--fig-weight, 650); letter-spacing: var(--fig-spacing, -.02em); margin-top: calc(5px * var(--air, 1)); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi b small { font-size: calc(11px * var(--fs, 1)); font-weight: 500; color: var(--text-dim); margin-inline-start: 2px; }
.kpi b.acc { color: var(--accent-text); }
.kpi .bar { height: 4px; border-radius: 99px; background: var(--track); margin-top: 6px; overflow: hidden; }
.kpi .bar > span { display: block; height: 100%; background: var(--accent); border-radius: inherit; }
.kpi .bar.none { background: none; }
.kpi .bar.good > span { background: var(--ok); } .kpi .bar.warn > span { background: var(--warn); } .kpi .bar.bad > span { background: var(--danger); }
.kpi b.good { color: var(--ok-text); } .kpi b.warn { color: var(--warn-text); } .kpi b.bad { color: var(--danger-text); }
/* The ring gives way to the value: smaller where the two are tight, and away where they do not fit. */
.kpi.ringed { display: flex; align-items: center; gap: 8px; flex: 1.2; container-type: inline-size; }
.kpi.ringed .tx { min-width: 0; flex: 1; }
.ring { width: 36px; height: 36px; flex: none; fill: none; stroke: var(--accent); stroke-width: 4; }
@container (max-width: 94px) { .ring { width: 26px; height: 26px; margin-inline-end: -2px; stroke-width: 5; } }
@container (max-width: 82px) { .ring { display: none; } }
.ring .t { stroke: var(--track); }
.ring .v { stroke-linecap: round; }
/* The gauge: three quarters of a circle, its colour how far it has gone. */
.meter { width: 38px; height: 38px; flex: none; fill: none; stroke-width: 3.6; stroke-linecap: round; }
@container (max-width: 94px) { .meter { width: 28px; height: 28px; margin-inline-end: -2px; } }
@container (max-width: 82px) { .meter { display: none; } }
.meter .t { stroke: var(--track); }
.meter .v { filter: drop-shadow(0 0 3px currentColor); stroke: currentColor; }
.meter.good { color: var(--ok); } .meter.warn { color: var(--warn); } .meter.bad { color: var(--danger); }
.spk { display: block; width: 100%; height: 16px; margin-top: 5px; fill: none; stroke: var(--accent); stroke-width: 1.5; }
.spk :is(polyline, path) { vector-effect: non-scaling-stroke; }
:is(.ring, .spk).good { stroke: var(--ok); } :is(.ring, .spk).warn { stroke: var(--warn); } :is(.ring, .spk).bad { stroke: var(--danger); }
/* The place kept for a bar or a line is only needed beside one. */
:is(.kpis, .mini):not(:has(svg.spk, .bar > span)) .gap { display: none; }
/* Rings are taller than the figures beside them that have none. */
.kpis:has(.ringed) { align-items: center; }
.mini { flex: 1; display: flex; align-items: center; gap: 12px; padding: 0 14px 6px; }
.mini .kpi b { font-size: calc(17px * var(--fs, 1)); line-height: 1.4; margin-top: 4px; }
.arrow-dn { color: var(--ok-text); } .arrow-up { color: var(--accent-text); }
.sep { border-top: 1px solid var(--border); }

.chart { padding: calc(8px * var(--air, 1)) 14px calc(4px * var(--air, 1)); flex: 1; min-height: 0; display: flex; flex-direction: column; min-width: 0; }
/* With no foot under it, off the edge of the tile. */
.w > .chart:last-child, .w > .cols:last-child .chart { padding-bottom: calc(12px * var(--air, 1)); }
.chart .head { display: flex; justify-content: space-between; gap: 10px; font: 400 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim); margin-bottom: 6px; white-space: nowrap; }
.chart .head > span:first-child { flex: none; }
.chart .head > span:last-child { display: flex; gap: 10px; min-width: 0; }
/* Names that do not fit are shortened, each with its colour. The padding is room for the accents of a line this tight. */
.chart .head .lg { min-width: 2em; overflow: hidden; text-overflow: ellipsis; padding-block: 3px; margin-block: -3px; }
.lg::before { content: ""; display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-inline-end: 4px; vertical-align: -1px; background: var(--c); }
.chart .plot { flex: 1; min-height: 0; position: relative; display: flex; direction: ltr; }
.chart svg { flex: 1; min-height: 0; width: 100%; display: block; }
/* What follows the pointer over a chart: a dashed line through a point, or a soft band over a bar's column. */
.chart .plot:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: var(--radius-detail); }
.plot .cur { position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px dashed var(--text-dim); opacity: 0; pointer-events: none; }
.plot .cur.band { border: 0; background: var(--text-main); }
.plot .cur.on { opacity: .55; }
.plot .cur.band.on { opacity: .07; }
.plot .tip { position: absolute; top: 2px; z-index: 4; pointer-events: none; padding: 6px 9px; border-radius: var(--radius); background: var(--surface-solid);
    border: 1px solid var(--border); box-shadow: 0 10px 30px rgba(0, 0, 0, .45); font: 400 calc(11.5px * var(--fs, 1))/1.5 var(--font-sans); font-variant-numeric: tabular-nums; color: var(--text-main);
    white-space: nowrap; opacity: 0; transition: opacity .1s; }
.plot .tip.on { opacity: 1; }
.tip .tt-when { color: var(--text-dim); font-size: 10.5px; margin-bottom: 2px; }
.tip .tt-row { display: flex; align-items: center; gap: 6px; }
.tip .tt-row b { margin-inline-start: auto; padding-inline-start: 12px; font-weight: 600; }
.tip .k { width: 7px; height: 7px; border-radius: 2px; background: var(--c); flex: none; }
.chart svg .s-mut { opacity: .45; }
.chart svg .under { opacity: .5; }
.chart svg .area { opacity: .10; stroke: none; }
.chart svg .area.full { opacity: .28; }
/* The first and the last sit on the edges, whole. */
.chart svg:has(.dotted) { overflow: visible; }
.chart svg .dotted { fill: none; stroke-width: 5; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.chart svg .line { fill: none; stroke-width: 1.6; vector-effect: non-scaling-stroke; }
/* Where a reading turns red: a dashed line, and a faint band on the side that is too much. */
.chart svg .thr { stroke: var(--danger); stroke-opacity: .55; stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
.chart svg .hot { fill: var(--danger); opacity: .06; }
/* The highest and the lowest: a point on the line, its value above or below it. */
.plot .ext { position: absolute; width: 0; height: 0; pointer-events: none; z-index: 1; }
.plot .ext::before { content: ""; position: absolute; left: -3.5px; top: -3.5px; width: 7px; height: 7px; border-radius: 50%; background: var(--c);
    box-shadow: 0 0 0 2px var(--surface-solid, var(--surface)); }
.plot .ext b { position: absolute; left: 0; transform: translateX(-50%); font: 600 calc(9.5px * var(--fs, 1))/1 var(--font-mono); color: var(--text-main); white-space: nowrap;
    padding: 2px 4px; border-radius: var(--radius-detail); background: color-mix(in srgb, var(--surface-solid, var(--surface)) 80%, transparent); }
.plot .ext.hi b { bottom: 6px; } .plot .ext.lo b { top: 6px; }
.plot .ext.start b { transform: none; } .plot .ext.end b { transform: translateX(-100%); }
/* As the tile arrives, the lines draw themselves and the rings, gauges and bars fill, and not at every reading after. */
:host([data-enter]) .chart svg .line { stroke-dasharray: 3000; stroke-dashoffset: 3000; animation: bdraw 1.4s cubic-bezier(.16, 1, .3, 1) .1s forwards; }
:host([data-enter]) :is(.ring, .meter) .v { animation: bfill 1.1s cubic-bezier(.16, 1, .3, 1) both; }
:host([data-enter]) .kpi .bar > span { animation: bgrow 1s cubic-bezier(.16, 1, .3, 1) both; }
@keyframes bdraw { to { stroke-dashoffset: 0; } }
@keyframes bfill { from { stroke-dashoffset: var(--s); } }
@keyframes bgrow { from { width: 0; } }
@media (prefers-reduced-motion: reduce) {
    :host([data-enter]) :is(.chart svg .line, .ring .v, .meter .v, .kpi .bar > span) { animation: none; stroke-dashoffset: 0; }
}
.chart .axis { display: flex; justify-content: space-between; font: 400 calc(9px * var(--fs, 1))/1 var(--font-mono); color: var(--text-dim); opacity: .7; padding-top: 4px; }
/* Time runs left to right in every language, as the chart above it is drawn: oldest first, now last. */
.chart .axis, .runs { direction: ltr; }
.runs-head { flex: none; padding-bottom: 0; }

.cols { display: grid; flex: 1; min-height: 0; }
.cols > div + div { border-inline-start: 1px solid var(--border); }
.lst { padding: 8px 14px; min-width: 0; overflow: hidden; }
.lst h4 { margin: 0 0 6px; font: 400 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim); }
.lst ol { list-style: none; margin: 0; padding: 0; }
.lst li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 10px; padding: 3px 0 5px; font-size: calc(12px * var(--fs, 1)); }
.lst li > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lst li b { font: 600 calc(11.5px * var(--fs, 1))/1.2 var(--font-sans); color: var(--text-dim); font-variant-numeric: tabular-nums; align-self: center; }
.lst li .bar { display: block; grid-column: 1 / -1; height: 3px; border-radius: 99px; background: var(--track); overflow: hidden; }
.lst li .bar > i { display: block; height: 100%; background: var(--c, var(--danger)); opacity: .8; border-radius: inherit; }

.minmax { display: grid; gap: 4px 12px; padding: 8px 14px 6px; font: 500 calc(11.5px * var(--fs, 1))/1.3 var(--font-sans); font-variant-numeric: tabular-nums; }
.minmax .h { color: var(--text-dim); font-family: var(--font-mono); font-size: calc(9.5px * var(--fs, 1)); letter-spacing: .08em; text-transform: uppercase; }
.minmax .r { color: var(--text-dim); white-space: nowrap; }
.runs { display: flex; gap: 2px; padding: 2px 14px 8px; }
.runs i { flex: 1; height: 8px; border-radius: 1px; background: var(--ok); opacity: .85; }
.runs i.f { background: var(--danger); }

.state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 4px 14px 10px; text-align: center; font-size: calc(12px * var(--fs, 1)); color: var(--text-dim); line-height: 1.4; }
.state b { color: var(--text-main); font-size: calc(12.5px * var(--fs, 1)); font-weight: 600; }
.state.err b { color: var(--danger-text); }
`;
