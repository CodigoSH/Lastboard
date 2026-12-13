/** The sky of the hour behind a tile: by the weather in the weather, by the sun in the clock. */
export const SKY_CSS = `
.wsky { position: absolute; inset: 0; z-index: -1; pointer-events: none; border-radius: inherit; opacity: var(--sky-opacity, 1); }
.wsky.clear { background: radial-gradient(90% 80% at 10% 0%, rgba(251,191,36,.24), transparent 62%), linear-gradient(180deg, rgba(56,189,248,.10), transparent 70%); }
.wsky.part { background: radial-gradient(90% 80% at 12% 0%, rgba(251,191,36,.20), transparent 60%), linear-gradient(180deg, rgba(148,163,184,.10), transparent 70%); }
.wsky.cloud { background: linear-gradient(180deg, rgba(148,163,184,.18), transparent 75%); }
.wsky.night { background: radial-gradient(90% 90% at 15% 0%, rgba(129,140,248,.28), transparent 65%), linear-gradient(180deg, var(--sky-shade), transparent); }
.wsky.rain { background: radial-gradient(90% 80% at 15% 0%, rgba(96,165,250,.20), transparent 62%), linear-gradient(180deg, color-mix(in srgb, var(--sky-shade) 70%, rgba(100,116,139,.12)), transparent 75%); }
.wsky.snow { background: radial-gradient(90% 80% at 15% 0%, rgba(224,242,254,.22), transparent 62%), linear-gradient(180deg, rgba(148,163,184,.16), transparent 75%); }
.wsky.cloud.night, .wsky.rain.night { background: radial-gradient(90% 90% at 15% 0%, rgba(99,102,241,.18), transparent 65%), linear-gradient(180deg, var(--sky-shade), transparent 80%); }
:host(:dir(rtl)) .wsky { transform: scaleX(-1); }
`;

/** How the weather's new views look: a sky behind, icons that float, a thin big temperature. */
export const WEATHER_CSS = `
.wv { position: relative; isolation: isolate; overflow: visible; container-type: size; }
.defs { position: absolute; width: 0; height: 0; }
${SKY_CSS}
.wv .ico { display: block; flex: none; width: 20px; height: 20px; overflow: visible; }
.wv .ico.grey { color: var(--text-dim); }
.wv .ico.grey svg { display: block; width: 100%; height: 100%; }
.wbig .ico, .whead .ico, .wtop .ico, .wmini .ico { filter: drop-shadow(0 6px 12px rgba(0,0,0,.22)); }

.whero { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 16px 18px 0; flex: none; min-width: 0; }
.wbig { display: flex; align-items: center; gap: 10px; flex: none; }
.wbig .ico { width: 64px; height: 64px; }
.wbig b { font: 200 calc(68px * var(--fs, 1))/1 var(--font-sans); font-family: var(--fig-font, var(--font-sans)); font-weight: var(--fig-weight, 200); letter-spacing: -.05em; color: var(--text-main); font-variant-numeric: tabular-nums; }
.wbig sup { font-size: .42em; font-weight: 300; vertical-align: top; position: relative; top: .15em; color: var(--text-dim); }
.whero.sm { padding-top: 14px; }
.whero.sm .wbig .ico { width: 50px; height: 50px; }
.whero.sm .wbig b { font-size: calc(54px * var(--fs, 1)); }
.wside { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; text-align: end; min-width: 0; }
.wside > span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wside .city { font: 500 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); }
.wside .cond { font-size: calc(14px * var(--fs, 1)); font-weight: 500; color: var(--text-main); }
.mm { display: flex; gap: 10px; font: 400 calc(12px * var(--fs, 1))/1 var(--font-sans); }
.mm em { font-style: normal; }
.mm .hi { color: var(--warm-text); }
.mm .lo { color: var(--cold-text); }
.wside .fl { font-size: calc(11.5px * var(--fs, 1)); color: var(--text-dim); }

.tcw { position: relative; flex: 1; min-height: 44px; margin: 4px 16px 0; display: flex; flex-direction: column; }
.tcw .plot { flex: 1; min-height: 0; position: relative; display: flex; }
.tcw .plot:focus-visible, .wpw .plot:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
.wv .mchart { width: 100%; height: 100%; display: block; overflow: visible; }
.wv path.draw { fill: none; vector-effect: non-scaling-stroke; stroke-linecap: round; stroke-linejoin: round; }
.rainr { fill: var(--second, #60a5fa); opacity: .45; }
.hp { position: absolute; transform: translate(-50%, -160%); font: 500 calc(11px * var(--fs, 1))/1 var(--font-sans); color: var(--text-main); white-space: nowrap; pointer-events: none; }
.hp.first { transform: translate(0, -160%); }
.hp.last { transform: translate(-100%, -160%); }
.hrs { position: relative; height: 14px; flex: none; }
.hrs span { position: absolute; bottom: 0; transform: translateX(-50%); font: 400 calc(9.5px * var(--fs, 1))/1 var(--font-mono); color: var(--text-dim); white-space: nowrap; }
.hrs span.first { transform: none; }
.hrs span.last { transform: translateX(-100%); }

.wdays { display: flex; margin-top: auto; padding: 8px 8px 10px; border-top: 1px solid var(--border); flex: none; }
.wdays > .day { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 5px; font: 500 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .06em; color: var(--text-dim); text-transform: uppercase; }
.wdays > .day > span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wdays b { font: 500 calc(13px * var(--fs, 1))/1 var(--font-sans); color: var(--text-main); letter-spacing: 0; }
.wdays em { font: 400 calc(11px * var(--fs, 1))/1 var(--font-sans); font-style: normal; color: var(--text-dim); letter-spacing: 0; }
.wv .fc-tooltip { text-transform: none; letter-spacing: 0; font-family: var(--font-sans); text-align: start; }

.wfig { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); grid-auto-rows: minmax(0, 1fr); margin: 12px 16px 10px; border: 1px solid var(--border); border-radius: 10px; background: color-mix(in srgb, var(--text-main) 2.5%, transparent); }
.wfig > div { position: relative; padding: 8px 12px; display: flex; flex-direction: column; justify-content: center; gap: 6px; min-width: 0; }
.wfig > div:nth-child(n+4) { border-top: 1px solid var(--border); }
.wfig > div:not(:nth-child(3n+1)) { border-inline-start: 1px solid var(--border); }
.wfig i { font: 500 calc(9px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); font-style: normal; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wfig b { font: 300 calc(22px * var(--fs, 1))/1 var(--font-sans); letter-spacing: -.03em; color: var(--text-main); white-space: nowrap; }
.wfig b small { font-size: calc(11px * var(--fs, 1)); color: var(--text-dim); margin-inline-start: 2px; letter-spacing: 0; font-weight: 400; }
.wfig .arr, .wfig .trend { display: inline-block; font-size: calc(13px * var(--fs, 1)); color: var(--series-4); letter-spacing: 0; }
.wfig .arr { transform: rotate(var(--d)); }
.chip { align-self: flex-start; font: 500 calc(10px * var(--fs, 1))/1 var(--font-sans); padding: 4px 7px; border-radius: 99px; white-space: nowrap; }
.chip.ok { background: rgba(var(--ok-rgb), .14); color: var(--ok); }
.chip.warn { background: rgba(var(--warning-rgb), .14); color: var(--warn); }
.chip.bad { background: rgba(var(--danger-rgb), .14); color: var(--danger); }

.whead { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 16px 4px; flex: none; min-width: 0; }
.whead > div { display: flex; align-items: center; gap: 10px; min-width: 0; }
.whead .ico { width: 34px; height: 34px; }
.whead b { font: 200 calc(38px * var(--fs, 1))/1 var(--font-sans); letter-spacing: -.05em; color: var(--text-main); }
.whead > div > span { font-size: calc(12.5px * var(--fs, 1)); color: var(--text-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pill { font: 500 calc(11px * var(--fs, 1))/1 var(--font-sans); padding: 6px 10px; border-radius: 99px; white-space: nowrap; flex: none; }
.pill.rainy { background: rgba(96,165,250,.14); color: var(--cold-text); }
.pill.dry { background: color-mix(in srgb, var(--text-main) 6%, transparent); color: var(--text-dim); }
.hcols { flex: 1; min-height: 0; display: flex; padding: 6px 10px 12px; gap: 2px; }
.hc { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 8px 0; border-radius: 10px; font: 400 calc(10px * var(--fs, 1))/1 var(--font-mono); color: var(--text-dim); }
.hc > span:first-child { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hc.now { background: color-mix(in srgb, var(--text-main) 6%, transparent); color: var(--text-main); }
.hc .ico { width: 22px; height: 22px; }
.hc b { font: 500 calc(14px * var(--fs, 1))/1 var(--font-sans); color: var(--text-main); }
.pb { position: relative; flex: 1; width: 6px; min-height: 16px; border-radius: 99px; background: var(--track); }
.pb i { position: absolute; inset-inline: 0; bottom: 0; border-radius: 99px; background: linear-gradient(to top, rgba(96,165,250,.45), var(--second, #60a5fa)); }
.hc em { font: 500 calc(10px * var(--fs, 1))/1 var(--font-sans); font-style: normal; color: var(--cold-text); }

.wind { display: flex; align-items: center; gap: 22px; padding: 14px 20px 0; flex: none; min-width: 0; }
.v-wind .wind { flex: 1; }
.cmpw { flex: none; width: 104px; height: 104px; }
.cmp { display: block; width: 100%; height: 100%; }
.cmp .cl { font: 600 6px var(--font-mono); fill: var(--text-dim); }
.cmp .needle { fill: var(--series-4); filter: drop-shadow(0 0 3px var(--series-4)); }
.cmp .needle-line { stroke: var(--series-4); stroke-width: 1.4; stroke-linecap: round; opacity: .5; }
.wnum { min-width: 0; }
.wnum i { display: block; font: 500 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--text-dim); font-style: normal; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wnum b { display: block; margin: 8px 0 10px; font: 200 calc(56px * var(--fs, 1))/1 var(--font-sans); letter-spacing: -.05em; color: var(--text-main); }
.wnum b small { font-size: calc(14px * var(--fs, 1)); color: var(--text-dim); margin-inline-start: 4px; letter-spacing: 0; font-weight: 400; }
.wnum span { display: block; font-size: calc(12px * var(--fs, 1)); color: var(--text-dim); margin-top: 4px; white-space: nowrap; }
.wnum em { font-style: normal; color: var(--text-main); }
.wchart { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 8px 16px 6px; }
.wchart .head { margin-bottom: 4px; }
.wpw { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.wpw .plot { flex: 1; min-height: 0; position: relative; display: flex; }
.wv path.gust { fill: none; stroke: var(--series-4); stroke-width: 1.4px; stroke-dasharray: 4 4; opacity: .75; vector-effect: non-scaling-stroke; }
.lg.dash::before { background: none; border-top: 1.5px dashed var(--c); height: 0; width: 10px; border-radius: 0; vertical-align: 2px; }

.wtop { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 16px 16px 6px; flex: none; }
.wtop > div { display: flex; align-items: center; gap: 10px; }
.wtop .ico { width: 42px; height: 42px; }
.wtop b { font: 200 calc(46px * var(--fs, 1))/1 var(--font-sans); letter-spacing: -.05em; color: var(--text-main); }
.wtop > span { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; text-align: end; font-size: calc(13px * var(--fs, 1)); font-weight: 500; line-height: 1.2; color: var(--text-main); min-width: 0; }
.wrows { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: space-around; padding: 2px 16px 12px; }
.wr { display: grid; grid-template-columns: minmax(2.4em, 3.4em) 20px 30px 2.4em minmax(24px, 1fr) 2.4em; align-items: center; gap: 8px; font-size: calc(12.5px * var(--fs, 1)); color: var(--text-main); position: relative; }
.wr .dn { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: capitalize; }
.wr em { font-style: normal; color: var(--text-dim); text-align: end; font-variant-numeric: tabular-nums; }
.wr b { font-weight: 500; font-variant-numeric: tabular-nums; }
.wr .rp { font: 500 calc(10px * var(--fs, 1))/1 var(--font-sans); color: var(--cold-text); }
.rb { position: relative; height: 5px; border-radius: 99px; background: var(--track); }
.rb i { position: absolute; inset-block: 0; inset-inline-start: var(--a); inset-inline-end: var(--b); border-radius: 99px; min-width: 5px; }
:host(:dir(rtl)) .rb i { transform: scaleX(-1); }

.wmini { flex: 1; display: flex; align-items: center; gap: 12px; padding: 0 16px; min-width: 0; }
.wmini .ico { width: 40px; height: 40px; }
.wmini b { display: block; font: 200 calc(34px * var(--fs, 1))/1 var(--font-sans); letter-spacing: -.04em; color: var(--text-main); }
.wmini span { display: block; font-size: calc(11px * var(--fs, 1)); color: var(--text-dim); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wmini > div { min-width: 0; }

/* A tile is small in pixels as well as in cells (a narrow window shrinks every cell): what matters least goes first. */
@container (max-width: 340px) {
    .wbig b { font-size: calc(46px * var(--fs, 1)); }
    .wbig .ico { width: 40px; height: 40px; }
    .whero { gap: 8px; padding-inline: 12px; }
    .whero .fl { display: none; }
    .wnum b { font-size: calc(40px * var(--fs, 1)); margin: 6px 0; }
    .cmpw { width: 80px; height: 80px; }
    .wind { gap: 14px; padding-inline: 14px; }
    .wr { grid-template-columns: minmax(2.4em, 3.4em) 20px 2.4em minmax(16px, 1fr) 2.4em; gap: 6px; }
    .wr .rp { display: none; }
    /* Every other hour and value, so the first two do not touch. */
    .hrs span:nth-child(even), .tcw .hp:nth-of-type(even) { display: none; }
}
@container (max-width: 230px) {
    .wbig .ico, .wr .ico { display: none; }
    .wr { grid-template-columns: minmax(2.4em, 3.4em) 2.4em minmax(12px, 1fr) 2.4em; }
    .wtop .ico { width: 32px; height: 32px; }
    .wtop b { font-size: calc(36px * var(--fs, 1)); }
    .cmpw { display: none; }
}
@container (max-height: 250px) { .v-now .wdays { display: none; } }
@container (max-height: 215px) { .v-wind .wchart { display: none; } }
@container (max-height: 300px) {
    .wr:nth-child(n+6) { display: none; }
    .wfig > div:nth-child(n+7) { display: none; }
}
@container (max-height: 230px) {
    .wr:nth-child(n+5), .wfig > div:nth-child(n+4) { display: none; }
    .whead { padding-top: 10px; }
}
@container (max-height: 200px) {
    .wr:nth-child(n+4), .hc .pb, .hc em { display: none; }
    .hcols { padding-bottom: 6px; }
}
@container (max-height: 140px) { .v-now .tcw { display: none; } }
@container (max-width: 170px) { .wmini .ico { display: none; } }
@container (max-height: 56px) {
    .wmini { padding-inline: 10px; }
    .wmini b { font-size: calc(24px * var(--fs, 1)); }
    .wmini span { display: none; }
}

/* Arriving: the curve draws itself once, when the tile comes on the board. */
:host([data-enter]) .wv path.draw { stroke-dasharray: 3000; stroke-dashoffset: 3000; animation: wdraw 1.4s cubic-bezier(.16, 1, .3, 1) .15s forwards; }
@keyframes wdraw { to { stroke-dashoffset: 0; } }
@media (prefers-reduced-motion: reduce) {
    :host([data-enter]) .wv path.draw { animation: none; stroke-dashoffset: 0; }
}
`;
