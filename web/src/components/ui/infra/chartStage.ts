import { escapeHtml } from '../../../services/escape';
import { chartIndexAt, chartSvg, type ChartSpec } from './infra.template';

/**
 * The charts on screen in one of the infrastructure pages. The markup only leaves their place: each is drawn here at
 * the size it is seen, so its words always measure the same, and drawn again when that size changes. The cursor that
 * reads a point out is here too.
 */
export class ChartStage {
    private readonly specs = new Map<string, { spec: ChartSpec; at: number[] }>();
    private readonly sizes: ResizeObserver | null;

    constructor(private readonly root: ShadowRoot, private readonly when: (ms: number) => string) {
        this.sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
            for (const en of entries) this.drawOne(en.target as HTMLElement, true);
        });
    }

    /** Once, when the page is put in the document. */
    listen() {
        this.root.addEventListener('mousemove', this.onMove as EventListener);
        this.root.addEventListener('mouseout', this.onLeave);
    }

    /** What a chart draws, and the moment of each of its points. */
    set(id: string, spec: ChartSpec, at: number[]) { this.specs.set(id, { spec, at }); }

    delete(id: string) { this.specs.delete(id); }

    clear() { this.specs.clear(); }

    /** Draws every chart on the page with what it says now, and stops watching those that are gone. */
    draw() {
        this.sizes?.disconnect();
        for (const plot of this.root.querySelectorAll<HTMLElement>('.plot[data-chart]')) {
            this.drawOne(plot);
            this.sizes?.observe(plot);
        }
    }

    private drawOne(plot: HTMLElement, onlyIfResized = false) {
        const c = this.specs.get(plot.dataset.chart || '');
        const svg = plot.querySelector('svg');
        const w = plot.clientWidth, h = plot.clientHeight;
        if (!c || !svg || w < 60 || h < 40) return;
        const size = `${w}x${h}`;
        if (onlyIfResized && svg.dataset.size === size) return;
        svg.dataset.size = size;
        svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        svg.innerHTML = chartSvg(plot.dataset.chart || '', c.spec, w, h);
    }

    private readonly onMove = (e: MouseEvent) => {
        const plot = (e.target as HTMLElement).closest<HTMLElement>('.plot');
        if (!plot) return;
        const c = this.specs.get(plot.dataset.chart || '');
        const tip = plot.querySelector<HTMLElement>('.tip');
        const cur = plot.querySelector('.cur');
        const box = plot.getBoundingClientRect();
        if (!c || !tip || !cur || !box.width) return;
        const { index, x } = chartIndexAt(c.spec, box.width, e.clientX - box.left);
        cur.setAttribute('x1', String(x));
        cur.setAttribute('x2', String(x));
        cur.setAttribute('opacity', '.6');
        tip.innerHTML = `<div class="dim">${escapeHtml(c.at[index] ? this.when(c.at[index]) : '')}</div>` + c.spec.series.map(s =>
            `<div><span style="color:${s.color}">●</span> ${escapeHtml(s.name)} <b>${escapeHtml(s.labels?.[index] ?? c.spec.fmt(s.data[index]))}</b></div>`).join('');
        // The drawing is left-to-right in every language, so the tip is placed in screen terms; past the middle it goes to the other side of the cursor.
        tip.style.left = `${Math.max(0, x > box.width / 2 ? x - tip.offsetWidth - 12 : x + 12)}px`;
        tip.classList.add('on');
    };

    private readonly onLeave = (e: Event) => {
        const plot = (e.target as HTMLElement).closest<HTMLElement>('.plot');
        plot?.querySelector('.tip')?.classList.remove('on');
        plot?.querySelector('.cur')?.setAttribute('opacity', '0');
    };
}

/**
 * What is written under a history, evenly from its first moment to now: hours for a day or less, days beyond that.
 * `format` is the translator's.
 */
export function axisTimes(sec: number, now: string, format: (d: Date, o: Intl.DateTimeFormatOptions) => string, count = 5): string[] {
    const end = Date.now();
    const opts: Intl.DateTimeFormatOptions = sec <= 86400 ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' };
    return Array.from({ length: count }, (_, i) => (i === count - 1 ? now : format(new Date(end - (sec * 1000 * (count - 1 - i)) / (count - 1)), opts)));
}
