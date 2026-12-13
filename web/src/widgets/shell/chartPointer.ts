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

/* ------------------------------------------------------------- the keyboard */

/**
 * Where the keys lead on a chart: left and right one column, Home and End to the first and the last. The drawing runs
 * left to right in every language, so the arrows are read in screen terms, as the pointer is. Null for any other key.
 */
export function chartStep(chart: Chart, fraction: number | null, key: string): number | null {
    const n = Math.max(chart.times.length, ...chart.series.map(s => s.points.length), 1);
    const columns = inColumns(chart);
    const at = fraction === null ? n - 1 : chartPointAt(chart, fraction).index;
    const to = key === 'Home' ? 0 : key === 'End' ? n - 1
        : key === 'ArrowRight' ? Math.min(n - 1, at + 1) : key === 'ArrowLeft' ? Math.max(0, at - 1) : null;
    if (to === null) return null;
    return columns ? (to + 0.5) / n : n < 2 ? 0 : to / (n - 1);
}

export interface ChartKeys {
    /** The chart drawn under a key, as drawn. */
    chart(key: string): Chart | null | undefined;
    /** Where the reading being shown is, or null when none is. */
    at(key: string): number | null;
    point(key: string, fraction: number): void;
    leave(): void;
}

const plotOf = (ev: Event) => (ev.target as Element | null)?.closest?.('.plot') as HTMLElement | null;

/**
 * A chart answers the keyboard as it answers the pointer: Tab stops on it and shows its latest reading, the arrows
 * walk the readings, Escape or leaving it hides the tip. While it has the keyboard, what the tip says is read aloud.
 */
export function bindChartKeys(root: ShadowRoot, keys: ChartKeys): () => void {
    const onKey = (e: Event) => {
        const ev = e as KeyboardEvent;
        const plot = plotOf(ev);
        if (!plot || ev.altKey || ev.ctrlKey || ev.metaKey) return;
        const key = plot.dataset.chart || '';
        if (ev.key === 'Escape') { keys.leave(); hide(plot); return; }
        const chart = keys.chart(key);
        const to = chart ? chartStep(chart, keys.at(key), ev.key) : null;
        if (to === null) return;
        ev.preventDefault();
        keys.point(key, to);
    };
    const onFocus = (e: Event) => {
        const plot = plotOf(e);
        if (!plot || e.target !== plot) return;
        plot.querySelector('.tip')?.setAttribute('aria-live', 'polite');
        const key = plot.dataset.chart || '';
        const chart = keys.chart(key);
        const to = chart ? chartStep(chart, keys.at(key), 'End') : null;
        if (to !== null && keys.at(key) === null) keys.point(key, to);
    };
    const onBlur = (e: Event) => {
        const plot = plotOf(e);
        if (!plot || e.target !== plot) return;
        const key = plot.dataset.chart || '';
        // A redraw takes the chart away under the keyboard and gives it back at once: only a real leaving hides the tip.
        queueMicrotask(() => {
            if (focusedChart(root) === key) return;
            const now = [...root.querySelectorAll('.plot')].find(p => (p as HTMLElement).dataset.chart === key) ?? plot;
            now.querySelector('.tip')?.removeAttribute('aria-live');
            keys.leave();
            hide(now);
        });
    };
    root.addEventListener('keydown', onKey);
    root.addEventListener('focusin', onFocus);
    root.addEventListener('focusout', onBlur);
    return () => {
        root.removeEventListener('keydown', onKey);
        root.removeEventListener('focusin', onFocus);
        root.removeEventListener('focusout', onBlur);
    };
}

function hide(plot: Element) {
    plot.querySelector('.tip')?.classList.remove('on');
    plot.querySelector('.cur')?.classList.remove('on');
}

/** The chart that has the keyboard, before a redraw replaces it. */
export function focusedChart(root: ShadowRoot): string | null {
    const el = root.activeElement as HTMLElement | null;
    return el?.classList?.contains('plot') ? el.dataset.chart ?? '' : null;
}

/** Gives the keyboard back to the same chart after a redraw, and keeps its tip read aloud. */
export function refocusChart(root: ShadowRoot, key: string | null): void {
    if (key === null) return;
    const plot = [...root.querySelectorAll<HTMLElement>('.plot')].find(p => (p.dataset.chart ?? '') === key);
    if (!plot) return;
    plot.focus({ preventScroll: true });
    plot.querySelector('.tip')?.setAttribute('aria-live', 'polite');
}
