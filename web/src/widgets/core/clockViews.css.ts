/** How the clock's new views look: a thin time with its colon in the colour, the sun's way, the world on one line. */
export const CLOCK_VIEWS_CSS = `
.cv { position: relative; isolation: isolate; container-type: size; }
.colon { color: var(--accent); font-weight: 300; }
/* The two dots blink by the second. The clock turns the class on and off: the time is written again every second,
   which would start an animation over before it ever got to its dim half. */
@media (prefers-reduced-motion: no-preference) { .blink-off .big :is(.colon, .tc) { opacity: .35; } }
.foot .mut { color: var(--text-dim); opacity: .85; overflow: hidden; text-overflow: ellipsis; min-width: 0; }

/* The day: the date over a thin time, the minute going by under it, and the sun's way. */
.cday { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 4px 22px 8px; overflow: hidden; }
.cdate { max-width: 100%; font: 500 calc(10.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .22em; text-transform: uppercase; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: none; }
.big.day { margin-top: clamp(4px, 2cqh, 8px); font: 200 calc(clamp(30px, min(24cqw, 32cqh), 120px) * var(--fs, 1))/.9 var(--font-sans); letter-spacing: -.06em; font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--text-main); flex: none; }
.big.day small { font-size: .32em; font-weight: 300; color: var(--text-dim); letter-spacing: 0; margin-inline-start: .14em; }
.big.day small.sec { margin-inline-start: .04em; }
.big.day small.sec + small.sec { margin-inline-start: 0; }
.csec { width: 62%; height: 2px; margin-top: clamp(6px, 3cqh, 14px); border-radius: 2px; background: var(--track); overflow: hidden; flex: none; }
.csec i { display: block; height: 100%; background: var(--accent); box-shadow: 0 0 6px color-mix(in srgb, var(--accent) 80%, transparent); }
.carc { display: grid; grid-template-columns: auto 1fr auto; align-items: end; gap: 10px; width: 100%; margin-top: clamp(8px, 4cqh, 18px); font: 400 calc(10.5px * var(--fs, 1))/1 var(--font-mono); color: var(--text-dim); flex: none; }
.carc > span:not(.arcw) { display: flex; align-items: center; gap: 5px; }
.ci { width: 12px; height: 12px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; }
.ci.sun { color: #f59e0b; }
.ci.moon { fill: currentColor; stroke: none; color: var(--cold-text); }
.arcw { position: relative; height: clamp(20px, 10cqh, 40px); }
.arcw svg { display: block; width: 100%; height: 100%; overflow: visible; }
.arc0 { fill: none; stroke: var(--text-dim); stroke-opacity: .5; stroke-width: 1.2; stroke-dasharray: 2 4; vector-effect: non-scaling-stroke; }
.arc1 { fill: none; stroke: #f59e0b; stroke-width: 1.8; vector-effect: non-scaling-stroke; }
.arcw b { position: absolute; width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; border-radius: 50%; background: #fbbf24; box-shadow: 0 0 10px #fbbf24; }
/* The sun rises where the day starts reading. */
:host(:dir(rtl)) .arcw { transform: scaleX(-1); }
.czs { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 14px; max-width: 100%; max-height: 2.7em; overflow: hidden; margin-top: clamp(6px, 3cqh, 12px); font-size: calc(11.5px * var(--fs, 1)); line-height: 1.3; color: var(--text-dim); flex: none; }
.czs > span { display: inline-flex; gap: 6px; min-width: 0; }
.czs i { font-style: normal; max-width: 9em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.czs b { font-weight: 500; color: var(--text-main); font-variant-numeric: tabular-nums; }
.zt em { display: none; font-style: normal; font-weight: 500; font-size: .5em; opacity: .75; margin-inline-start: 3px; letter-spacing: 0; }

/* Another zone's day, in a small pill, and how far off it is. */
.zd { display: flex; align-items: center; gap: 6px; min-width: 0; margin-top: 3px; font: 400 calc(10px * var(--fs, 1))/1.2 var(--font-sans); color: var(--text-dim); white-space: nowrap; }
.zd > span { overflow: hidden; text-overflow: ellipsis; }
.zday { flex: none; padding: 2px 6px; border-radius: var(--radius-pill); font: 600 calc(8.5px * var(--fs, 1))/1.2 var(--font-mono); font-style: normal; letter-spacing: .06em; text-transform: uppercase; color: var(--text-dim); background: color-mix(in srgb, var(--text-main) 8%, transparent); }
.zday.back { color: var(--cold-text); background: color-mix(in srgb, var(--cold-text) 16%, transparent); }
.zday.on { color: var(--warn, #f59e0b); background: color-mix(in srgb, var(--warn, #f59e0b) 16%, transparent); }

/* One row: the time, and the day beside it. */
.cmini { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: center; gap: 12px; padding: 0 12px; }
/* As wide as the tile allows too: the day beside it needs its own room. */
.cmini .big.day { margin: 0; font-size: calc(clamp(22px, min(62cqh, 17cqw), 46px) * var(--fs, 1)); }
.cmini .d { display: flex; flex-direction: column; gap: 5px; min-width: 0; padding-inline-start: 12px; border-inline-start: 1px solid var(--border); }
.cmini .d b, .cmini .d span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-transform: uppercase; }
.cmini .d b { font: 600 calc(10.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .12em; }
.cmini .d span { font: 400 calc(10px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .1em; color: var(--text-dim); }

/* The world: every zone on the same line of the clock's own day, its day lit, its working hours marked. */
.zw { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; padding: 10px 18px 6px; overflow: hidden; }
.zbody { display: flex; flex-direction: column; gap: clamp(8px, 4cqh, 16px); min-height: 0; }
.zr, .zax { display: grid; grid-template-columns: minmax(0, 9.5em) 4.6em minmax(0, 1fr); align-items: center; gap: 8px; }
.zn { min-width: 0; }
.zn b { display: block; font: 500 calc(13px * var(--fs, 1))/1.2 var(--font-sans); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.zn small { font: 400 calc(11px * var(--fs, 1))/1 var(--font-sans); font-variant-numeric: tabular-nums; color: var(--text-dim); }
.zt { font: 200 calc(24px * var(--fs, 1))/1 var(--font-sans); letter-spacing: -.04em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ztr { position: relative; height: 16px; border-radius: 6px; background: var(--night-band); }
.ztr .day { position: absolute; top: 0; bottom: 0; background: linear-gradient(180deg, rgba(253,224,71,.55), rgba(251,191,36,.30)); }
.ztr .work { position: absolute; bottom: 0; height: 3px; background: var(--accent); opacity: .85; }
.ztr .nw { position: absolute; top: -8px; bottom: -8px; width: 2px; margin-left: -1px; z-index: 1; border-radius: 2px; background: var(--accent); box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 80%, transparent); }
.zax { margin-top: 8px; font: 400 calc(9.5px * var(--fs, 1))/1 var(--font-mono); color: var(--text-dim); }
.zax > div { display: flex; justify-content: space-between; }
.lgw { display: inline-flex; align-items: center; gap: 6px; flex: none; }
.lgw i { width: 12px; height: 3px; border-radius: 2px; background: var(--accent); }

/* The countdown: what is left large, the way gone under it. */
.cd { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 4px 22px 14px; overflow: hidden; text-align: center; }
.big.cdn { display: flex; align-items: baseline; justify-content: center; flex-wrap: nowrap; font-size: calc(clamp(24px, min(13cqw, 36cqh), 64px) * var(--fs, 1)); white-space: nowrap; }
.cdn .u { display: inline-flex; align-items: baseline; gap: .12em; margin-inline-end: .32em; }
.cdn b { font: 200 1em/1 var(--font-sans); letter-spacing: -.05em; font-variant-numeric: tabular-nums; color: var(--text-main); }
.cdn .u > span { font-size: calc(13px * var(--fs, 1)); color: var(--text-dim); }
.cdbar { align-self: stretch; height: 3px; margin-top: clamp(8px, 5cqh, 16px); border-radius: 2px; background: var(--track); overflow: hidden; flex: none; }
.cdbar i { display: block; height: 100%; background: linear-gradient(to right, color-mix(in srgb, var(--accent) 40%, transparent), var(--accent)); box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 80%, transparent); }
:host(:dir(rtl)) .cdbar i { background: linear-gradient(to left, color-mix(in srgb, var(--accent) 40%, transparent), var(--accent)); }
.cdf { display: flex; justify-content: center; gap: 6px 12px; flex-wrap: wrap; margin-top: 10px; font: 400 calc(11px * var(--fs, 1))/1.3 var(--font-sans); color: var(--text-dim); }
.cd.done { align-items: center; text-align: center; gap: 8px; }
.cd.done b { font: 200 calc(clamp(24px, 10cqw, 48px) * var(--fs, 1))/1 var(--font-sans); letter-spacing: -.03em; color: var(--accent); }
.cd.done span { font-size: calc(12px * var(--fs, 1)); color: var(--text-dim); }
.one .cd { padding: 0 14px; }

/* Small tiles, in pixels as well as in cells: what matters least goes first. */
@container (max-height: 300px) { .zr:nth-child(n+5) { display: none; } }
@container (max-height: 230px) { .zr:nth-child(n+4), .czs { display: none; } }
@container (max-height: 180px) { .zr:nth-child(n+3), .carc, .zax { display: none; } }
@container (max-height: 130px) { .cdate, .cdf, .zr:nth-child(n+2) { display: none; } }
@container (max-width: 320px) {
    .zr, .zax { grid-template-columns: minmax(0, 5.4em) 3.8em minmax(0, 1fr); gap: 6px; }
    .zt { font-size: calc(18px * var(--fs, 1)); }
    .zn small, .zn .zd, .foot .lgw { display: none; }
    .zt em { display: inline; }
    .cd, .cday { padding-inline: 14px; }
    .cdate { letter-spacing: .12em; }
}
@container (max-width: 210px) { .cmini .d { display: none; } .carc > span:not(.arcw) { display: none; } .carc { grid-template-columns: 1fr; } }

/* One column: what is left goes on as many lines as it takes, never cut. */
@container (max-width: 150px) {
    .cd { padding-inline: 4px; }
    .big.cdn { flex-wrap: wrap; row-gap: 3px; white-space: normal; font-size: calc(clamp(17px, 19cqw, 26px) * var(--fs, 1)); }
    .cdn .u { margin-inline-end: .2em; white-space: nowrap; }
    .cdn .u > span { font-size: calc(10px * var(--fs, 1)); }
}

/* The countdown under another view: one quiet line. */
.cdnote { display: flex; align-items: center; justify-content: center; gap: 5px; max-width: 100%; margin-top: 6px; font: 400 calc(11.5px * var(--fs, 1))/1.2 var(--font-sans); font-variant-numeric: tabular-nums; color: var(--text-dim); white-space: nowrap; overflow: hidden; flex: none; }
.cdnote svg { width: 10px; height: 10px; flex: none; fill: none; stroke: var(--accent); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.cdnote bdi { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
@container (max-height: 120px) { .ctr .cdnote, .cday .cdnote { display: none; } }

`;
