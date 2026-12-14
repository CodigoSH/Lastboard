/** Smooth lines for the charts drawn in the tile's own way: the plot's size, its curve, and a line with a fill under it. */

export const PLOT_W = 300;
export const PLOT_H = 100;
export const PLOT_TOP = 6;
export const PLOT_BOTTOM = 4;
const W = PLOT_W;
const H = PLOT_H;
const TOP = PLOT_TOP;
const BOTTOM = PLOT_BOTTOM;

/** A smooth line through the points: each bend is a curve whose handles lie level with its ends. */
export function curve(xy: [number, number][]): string {
    let d = `M${xy[0][0].toFixed(1)},${xy[0][1].toFixed(1)}`;
    for (let i = 1; i < xy.length; i++) {
        const [x0, y0] = xy[i - 1];
        const [x1, y1] = xy[i];
        const cx = ((x0 + x1) / 2).toFixed(1);
        d += ` C${cx},${y0.toFixed(1)} ${cx},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
    }
    return d;
}

/** Runs of points that were read, so a minute nobody read is a gap and not a fall to zero. */
export function runs(points: (number | null)[], lo: number, hi: number, w = W, h = H): [number, number][][] {
    const n = Math.max(points.length - 1, 1);
    const out: [number, number][][] = [];
    let run: [number, number][] = [];
    points.forEach((v, i) => {
        if (typeof v !== 'number') {
            if (run.length) out.push(run);
            run = [];
            return;
        }
        const k = hi > lo ? (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) : 0.5;
        run.push([(i / n) * w, TOP / 2 + (1 - k) * (h - TOP / 2 - BOTTOM / 2)]);
    });
    if (run.length) out.push(run);
    return out;
}

/** Where a value stands up the plot, from its top, as a share of its height. */
export const heightOf = (v: number, lo: number, hi: number) => {
    const k = hi > lo ? (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) : 0.5;
    return ((TOP / 2 + (1 - k) * (H - TOP / 2 - BOTTOM / 2)) / H) * 100;
};

/** A line with a fading fill under it. `id` names the gradient, unique in the tile. */
export function lineSvg(points: (number | null)[], lo: number, hi: number, colour: string, id: string, opts: { w?: number; h?: number; fill?: number; width?: number; glow?: boolean; straight?: boolean } = {}): string {
    const w = opts.w ?? W;
    const h = opts.h ?? H;
    const parts = runs(points, lo, hi, w, h).filter(r => r.length > 1);
    if (!parts.length) return '';
    const grad = `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${colour}" stop-opacity="${opts.fill ?? 0.28}"/>`
        + `<stop offset="1" stop-color="${colour}" stop-opacity="0"/></linearGradient>`;
    let out = '';
    for (const r of parts) {
        const d = opts.straight ? `M${r.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L')}` : curve(r);
        out += `<path class="fill" d="${d} L${r[r.length - 1][0].toFixed(1)},${h} L${r[0][0].toFixed(1)},${h} Z" fill="url(#${id})"/>`
            + `<path class="draw${opts.glow ? ' glow' : ''}" d="${d}" style="stroke:${colour};stroke-width:${opts.width ?? 1.5}px"/>`;
    }
    return `<defs>${grad}</defs>${out}`;
}
