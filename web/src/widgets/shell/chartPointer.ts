import { chartPointAt, chartTipHtml, inColumns, type Words } from '../service/serviceView.template';
import type { Chart } from '../service/serviceTypes';

/** Reading a chart with the pointer: what is under it, the mark on its column and the tip beside it. */

/** The chart a pointer event is over, and how far along it, from 0 to 1. */
export function chartUnder(ev: PointerEvent): { key: string; fraction: number } | null {
    const plot = (ev.target as Element | null)?.closest?.('.plot') as HTMLElement | null;
    const box = plot?.getBoundingClientRect();
    if (!plot || !box?.width) return null;
    // The drawing runs left to right in every language, so the pointer is read in screen terms.
    return { key: plot.dataset.chart || '', fraction: (ev.clientX - box.left) / box.width };
}

/** Takes the mark and the tip away when the pointer leaves a chart; says whether it did. */
export function leaveChart(ev: Event): boolean {
    const plot = (ev.target as Element | null)?.closest?.('.plot');
    // Leaving a bar for the chart around it is still pointing at the chart.
    if (!plot || plot.contains((ev as PointerEvent).relatedTarget as Node | null)) return false;
    plot.querySelector('.tip')?.classList.remove('on');
    plot.querySelector('.cur')?.classList.remove('on');
    return true;
}

/** Marks the reading under a point of a chart and opens its tip. False when the chart is not drawn. */
export function pointAtChart(root: ShadowRoot, chart: Chart, fraction: number, words: Words): boolean {
    const plot = [...root.querySelectorAll<HTMLElement>('.plot')].find(p => p.dataset.chart === chart.key);
    const tip = plot?.querySelector('.tip') as HTMLElement | null;
    const cur = plot?.querySelector('.cur') as HTMLElement | null;
    if (!plot || !tip || !cur) return false;
    const { index, x } = chartPointAt(chart, fraction);
    const n = Math.max(chart.times.length, ...chart.series.map(s => s.points.length), 1);
    // A bar is marked as its whole column; a line's point by a thin line through it.
    const band = inColumns(chart) ? 100 / n : 0;
    cur.classList.toggle('band', band > 0);
    cur.style.left = `${x * 100 - band / 2}%`;
    cur.style.width = band ? `${band}%` : '';
    cur.classList.add('on');
    tip.innerHTML = chartTipHtml(chart, index, words);
    tip.dir = getComputedStyle(root.host).direction === 'rtl' ? 'rtl' : 'ltr';
    // Beside the mark, on whichever side has room, and never past the plot's edges.
    const width = plot.clientWidth;
    const px = x * width;
    const w = tip.offsetWidth;
    const left = px + 12 + w <= width ? px + 12 : px - 12 - w;
    tip.style.left = `${Math.max(0, Math.min(left, width - w))}px`;
    tip.classList.add('on');
    return true;
}
