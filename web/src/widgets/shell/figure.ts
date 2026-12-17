import type { Look } from '../../services/widgetLook';
import { curve } from './lines';
import { levelBy, limitAttr, ownPair, type LimitMark } from './limits';

/** The part of a look that says how readings are drawn, and not in which colours. */
export type Shape = Pick<Look, 'figures' | 'chart' | 'levels'> & Partial<Pick<Look, 'view' | 'limits' | 'colours' | 'smooth' | 'extremes' | 'threshold'>>;

/** One figure as its widget has it. The texts are markup, already escaped by who writes them. */
export interface FigureParts {
    label: string;
    value: string;
    /** Classes of the figure and of its value ("acc" for the one that stands out). */
    cls?: string;
    tone?: string;
    /** Attributes of the figure, its label and its value: what they say when pointed at. */
    attrs?: string;
    labelAttrs?: string;
    valueAttrs?: string;
    /** How much of a whole it is, from 0 to 100, where it is a share of something. */
    share?: number;
    /** What its widget warns about by itself. */
    level?: '' | 'warn' | 'bad';
    /** The higher its share the worse, so it can be told by colours. */
    strains?: boolean;
    /** Its level is its widget's own verdict, by limits its owner may have moved: colours tell that one. */
    judged?: boolean;
    /** Its limits, which its owner can move: judged by them, and marked for the settings to offer them. */
    limit?: LimitMark;
    /** A share of this widget has its bar while its owner chooses nothing. */
    bar?: boolean;
    /** Without a bar it keeps the place of one, so the figures of a row stand level. */
    spacer?: boolean;
    /** What it was until now; empty when it is still to be asked for. */
    past?: (number | null)[];
}

/** From which share a figure told by colours is amber, and red, while its widget gives no limits of its own. */
export const LEVELS = { warn: 70, bad: 90 } as const;

/** The size every drawing is made in; it is stretched to the room there is. */
export const W = 300;
export const H = 100;

/** A line broken where nobody read, so a missing reading is a gap and not a fall to zero. */
export function segments(points: (number | null)[], min: number, max: number, count: number): string[][] {
    // The chart's own width in readings, not this line's: a shorter series stops short, as the pointer reads it.
    const n = Math.max(count - 1, 1);
    const out: string[][] = [];
    let run: string[] = [];
    points.forEach((v, i) => {
        if (typeof v !== 'number') {
            if (run.length) out.push(run);
            run = [];
            return;
        }
        run.push(`${((i / n) * W).toFixed(1)},${(H - 2 - ((v - min) / (max - min)) * (H - 6)).toFixed(1)}`);
    });
    if (run.length) out.push(run);
    return out;
}

export const said = (points: (number | null)[]): number[] => points.filter((v): v is number => typeof v === 'number');

/** Room above and below, and never a flat day drawn as a cliff. */
export function fitted(values: number[]): [number, number] {
    const pad = Math.max(1, (Math.max(...values) - Math.min(...values)) * 0.12);
    return [Math.min(...values) - pad, Math.max(...values) + pad];
}

/** A run of points as a line: straight from one to the next, or bending through them. */
export function linePath(run: string[], smooth: boolean): string {
    if (!smooth || run.length < 3) return `<polyline points="${run.join(' ')}"/>`;
    return `<path d="${curve(run.map(p => p.split(',').map(Number) as [number, number]))}"/>`;
}

const sparkHtml = (points: (number | null)[], level: string, smooth: boolean): string => {
    const values = said(points);
    const lines = values.length < 2 ? '' : segments(points, ...fitted(values), points.length).map(s => linePath(s, smooth)).join('');
    return `<svg class="spk${level}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>`;
};

export const ringHtml = (share: number, level: string): string =>
    `<svg class="ring${level}" viewBox="0 0 40 40" aria-hidden="true"><circle class="t" cx="20" cy="20" r="17"/>`
    // Nothing is nothing: a round end would leave a dot.
    + `${share > 0 ? `<circle class="v" cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="${share} 100" style="--s:${share}" transform="rotate(-90 20 20)"/>` : ''}</svg>`;

/** Three quarters of a circle, open at the bottom: its track, and as much of it as the share is. */
export const GAUGE_SWEEP = 270;
export const gaugeHtml = (share: number, level: string): string => {
    const on = (share * GAUGE_SWEEP) / 360;
    const turn = `transform="rotate(${90 + (360 - GAUGE_SWEEP) / 2} 20 20)"`;
    return `<svg class="meter${level}" viewBox="0 0 40 40" aria-hidden="true">`
        + `<circle class="t" cx="20" cy="20" r="16" pathLength="100" stroke-dasharray="${GAUGE_SWEEP / 3.6} 100" ${turn}/>`
        + `${share > 0 ? `<circle class="v" cx="20" cy="20" r="16" pathLength="100" stroke-dasharray="${on.toFixed(1)} 100" style="--s:${on.toFixed(1)}" ${turn}/>` : ''}</svg>`;
};

/**
 * A figure: its name, its value and, beside or under them, how much of the whole it is or how it has gone. Every
 * widget draws its figures here, so what their owner chooses reaches them all.
 */
export function figureHtml(p: FigureParts, shape?: Shape): string {
    const share = p.share === undefined ? undefined : Number(Math.min(100, Math.max(0, p.share)).toFixed(1));
    const kind = shape?.figures || (p.bar || p.spacer ? 'bar' : 'number');
    const told = !!shape?.levels && !!p.strains && share !== undefined;
    // By the owner's limits or the usual ones; a widget that always colours a figure does so without being told.
    const pair = p.limit ? ownPair(shape?.limits, p.limit.k) ?? p.limit.d : [LEVELS.warn, LEVELS.bad] as const;
    const judged = p.judged ? p.level || '' : share === undefined ? '' : levelBy(share, pair);
    const level = told ? judged || 'good' : p.judged || p.limit?.a ? judged : p.level || '';
    const mark = level && ` ${level}`;
    // A share its widget warns about by itself says so on its bar; told by colours, on its value too.
    const tone = told || share === undefined ? level || p.tone || '' : p.tone || '';

    let under = '';
    if (kind === 'bar' && share !== undefined) under = `<div class="bar${mark}"><span style="width:${share}%"></span></div>`;
    else if (kind === 'bar' && (p.spacer || shape?.figures)) under = `<div class="bar none${p.spacer ? '' : ' gap'}"></div>`;
    else if (kind === 'spark') under = p.past ? sparkHtml(p.past, mark, shape?.smooth === 'on') : '<div class="spk gap"></div>';

    const ring = (kind === 'ring' || kind === 'gauge') && share !== undefined;
    // A gauge always says by its colour how far it has gone: by its widget's limits, or the usual ones.
    const gauged = kind === 'gauge' && share !== undefined ? ` ${judged || 'good'}` : '';
    // What can be chosen for it, which the settings offer only where it would be seen.
    const can = [share !== undefined ? 'share' : '', p.past ? 'spark' : '', p.strains && share !== undefined ? 'level' : ''].filter(Boolean).join(' ');
    const text = `<i${p.labelAttrs ?? ''}>${p.label}</i><b${tone ? ` class="${tone}"` : ''}${p.valueAttrs ?? ''}>${p.value}</b>${under}`;
    const marked = p.limit && (share !== undefined || p.judged) ? limitAttr(p.limit) : '';
    return `<div class="kpi${p.cls ? ` ${p.cls}` : ''}${ring ? ' ringed' : ''}"${p.attrs ?? ''}${can ? ` data-can="${can}" data-own="${p.bar ? 'bar' : 'number'}"` : ''}${marked}>`
        + `${ring ? `${gauged ? gaugeHtml(share, gauged) : ringHtml(share, mark)}<div class="tx">${text}</div>` : text}</div>`;
}
