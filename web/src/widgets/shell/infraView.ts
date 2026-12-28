import { icon, type IconName } from '../../components/ui/infra/infra.template';
import { escapeHtml as e } from '../../services/escape';
import { FALLBACK_ICON } from './rows';
import { figureHtml, type Shape } from './figure';

/**
 * How Docker and Proxmox are drawn on a tile: figures, the nodes, one row per container or machine, and a foot
 * with what is wrong and its buttons. Pure: each widget says what it knows as an InfraSpec, and the size of the
 * tile decides how much of it is drawn.
 */

type T = (key: string, params?: Record<string, string>) => string;

/** What its owner turned on or off. */
export interface InfraSettings {
    show?: Record<string, boolean>;
    /** Whether the foot leads to the page. */
    showAll?: boolean;
    /** One switch for the readings of the whole, and one per reading for the rows and the whole together: what there was before `show`. */
    showNode?: boolean;
    metrics?: Record<string, boolean>;
}

const READINGS = ['cpu', 'mem', 'disk'];

/** Whether a part is drawn when nobody has said: `off` names the ones that have to be asked for. */
export function infraDefault(s: InfraSettings, part: string, off: readonly string[], arranged: boolean): boolean {
    if (READINGS.includes(part)) return s.showNode !== false && s.metrics?.[part] !== false;
    if (part.startsWith('row_')) return s.metrics?.[part.slice(4)] !== false;
    // Things put in an order by hand stay in it, unless their owner asks for the stopped ones first as well.
    if (part === 'stopped_first') return !arranged;
    return !off.includes(part);
}

export function infraShows(s: InfraSettings, part: string, off: readonly string[], arranged: boolean): boolean {
    const said = s.show?.[part];
    return typeof said === 'boolean' ? said : infraDefault(s, part, off, arranged);
}

/** What to keep of a form's boxes: only what differs from how it is when nobody has said. */
export function infraStored(said: Record<string, boolean>, off: readonly string[], arranged: boolean): Record<string, boolean> | undefined {
    const out = Object.entries(said).filter(([part, on]) => on !== infraDefault({}, part, off, arranged));
    return out.length ? Object.fromEntries(out) : undefined;
}

/* ------------------------------------------------------------------ the spec */

export interface InfraFigure {
    label: string;
    value: string;
    unit?: string;
    /** 0–100, when it has a scale. */
    pct?: number;
    /** Its name in the look, for its owner to move where it turns amber and red. */
    key?: string;
    accent?: boolean;
    /** In a tile one row high it gives its place to the others. */
    miniLast?: boolean;
    /** Said on the figure when the pointer rests on it. */
    title?: string;
}

export interface InfraValue {
    text: string;
    /** What it is, said when the pointer rests on it. */
    title: string;
    bad?: boolean;
    /** A word before it, for a figure that could be taken for its neighbour. */
    tag?: string;
}

export interface InfraAction { id: string; label: string; icon: IconName; off?: boolean }

/** What can be done to a thing at the end of its row: a switch, on or off, or a button. */
export interface InfraControl { id: string; on: string; is?: boolean; label: string; icon?: string; off?: boolean; busy?: boolean }

export interface InfraRow {
    /** What a click asks the page for; '' for a row that is only said. */
    sel: string;
    face: string;
    name: string;
    /** What it belongs to: rows that follow one another with the same are drawn under it. */
    group?: string;
    /** Said at the side of the group's name, by its first row. */
    groupNote?: string;
    /** Said small before the name ("vm 100") or after it (its host). */
    before?: string;
    after?: string;
    /** Green, amber, red, or grey for a thing that is off. */
    tone: 'g' | 'w' | 'r' | 'o';
    /** Its state in words. */
    said: string;
    values: InfraValue[];
    /** Said in place of the readings. */
    note?: string;
    actions: InfraAction[];
    control?: InfraControl;
    /** What it uses of its memory, for a row drawn with a bar. */
    bar?: { pct: number; title: string;
        /** How far along it is, and not how much it takes: always drawn, and never a warning. */
        along?: boolean;
    };
}

export interface InfraNode { name: string; text: string; pct: number; bad?: boolean }

/** A button of the foot: it acts at once on the only thing it can act on, or opens a list of them. */
export interface InfraButton { id: string; label: string; on: { sel: string; name: string }[] }

export interface InfraSpec {
    figures: InfraFigure[];
    nodes: InfraNode[];
    /** Null when the list is turned off. */
    rows: InfraRow[] | null;
    /** What the foot says, in which colour; nothing said and no link means no foot. */
    foot: { text: string; tone: '' | 'warn' | 'off' } | null;
    buttons: InfraButton[];
    link: boolean;
    /** A foot its widget draws itself, in place of this one. */
    footer?: string;
    /** The ways its rows can be drawn, when they are not all of them. */
    views?: readonly string[];
    /** Said instead of everything: loading, an error, an empty list. */
    state?: string;
}

export interface InfraFrame {
    w: number;
    h: number;
    /** The button whose list is open. */
    open: string | null;
    /** What is being started or stopped. */
    busy: { action: string; sel: string } | null;
    shape?: Shape;
    t: T;
}

export type InfraTier = 'mini' | 'mid' | 'full';
export const infraTier = (w: number, h: number): InfraTier => (h <= 1 ? 'mini' : w >= 4 && h >= 3 ? 'full' : 'mid');

/** Amber from 80 and red from 90, as every meter of the product; below that the accent. */
const barColour = (pct: number) => (pct >= 90 ? 'var(--danger)' : pct >= 80 ? 'var(--warn)' : 'var(--accent)');
export const clampPct = (n: number): number => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);

/* ---------------------------------------------------------------- the pieces */

function figure(k: InfraFigure, shape?: Shape): string {
    return figureHtml({
        label: e(k.label), attrs: ` title="${e(k.title ?? k.label)}"`,
        value: `<span dir="ltr">${e(k.value)}${k.unit ? `<small>${e(k.unit)}</small>` : ''}</span>`,
        tone: k.accent ? 'acc' : '',
        share: k.pct === undefined ? undefined : Math.round(clampPct(k.pct)),
        level: k.pct === undefined ? '' : k.pct >= 90 ? 'bad' : k.pct >= 80 ? 'warn' : '',
        // Its bar is always coloured, from 80 and 90 as every meter of the product, or where its owner says.
        limit: k.key && k.pct !== undefined ? { k: k.key, n: k.label, d: [80, 90], u: '%', a: 1 } : undefined,
        bar: true, strains: true,
    }, shape);
}

/** The marks that keep words in their own direction take no room. */
const valueLength = (v: InfraValue) => (v.tag ? v.tag.length + 1 : 0) + v.text.replace(/[\u2066-\u2069]/g, '').length;

/** `col` is the length of the longest reading of that column, so that every row's bar is as long as the next. */
function valueHtml(v: InfraValue, col: number): string {
    return `<span class="v${v.bad ? ' bad' : ''}" title="${e(v.title)}" style="--col:${col}ch">${v.tag ? `<small>${e(v.tag)}</small> ` : ''}<bdi dir="ltr">${e(v.text)}</bdi></span>`;
}

/** The ways the list can be drawn besides a row of readings each. */
export const INFRA_VIEWS = ['bars', 'grid'] as const;
const viewOf = (f: InfraFrame): string => (INFRA_VIEWS as readonly string[]).includes(f.shape?.view ?? '') ? f.shape!.view! : '';

function cellHtml(r: InfraRow): string {
    const tone = r.tone === 'w' ? 'w-row' : r.tone;
    const full = [r.before, r.name, r.after].filter(Boolean).join(' · ');
    const inner = `<i></i><span>${e(r.name) || '—'}</span>`;
    const title = `${full} · ${r.note ?? r.said}`;
    return r.sel ? `<button type="button" class="cell ${tone}" data-sel="${e(r.sel)}" title="${e(title)}">${inner}</button>`
        : `<div class="cell ${tone}" title="${e(title)}">${inner}</div>`;
}

/** How many readings a row has room for beside its name. */
const valueCount = (w: number): number => (w <= 1 ? 0 : w === 2 ? 1 : w <= 4 ? 2 : 3);

/** While something is being done it is only said to be off, and keeps the keyboard's focus. */
function controlHtml(c: InfraControl, name: string): string {
    const isSwitch = c.is !== undefined;
    const inner = c.busy ? '<span class="spin"></span>' : isSwitch ? `<span class="sw${c.is ? ' on' : ''}"></span>` : `<span class="act ico">${c.icon ?? ''}</span>`;
    return `<button type="button" class="ctl"${isSwitch ? ` role="switch" aria-checked="${c.is}"` : ''} data-act="${e(c.id)}" data-on="${e(c.on)}" data-value="${isSwitch ? (c.is ? 'off' : 'on') : ''}"`
        + ` title="${e(c.label)}" aria-label="${e(`${c.label}: ${name}`)}"${c.off ? ' aria-disabled="true"' : ''}>${inner}</button>`;
}

/** `controls`: some row of the list has one, so the others keep its room and the readings stay in line. */
function rowHtml(r: InfraRow, f: InfraFrame, acts: boolean, cols: number[], bars: boolean, controls = false): string {
    const barred = f.w >= 3 && (!!r.bar?.along || (bars && viewOf(f) === 'bars'));
    // The bar takes the room of one reading, and so does a control where there is room for no more.
    const room = r.control && f.w <= 2 ? 0 : Math.max(0, valueCount(f.w) - (barred ? 1 : 0));
    // In a narrow tile a switch says by itself what the first reading says in words.
    const unsaid = r.control?.is !== undefined && f.w <= 3 ? 1 : 0;
    const bar = !barred ? '' : r.bar
        ? `<span class="rb" title="${e(r.bar.title)}"><i style="width:${clampPct(r.bar.pct).toFixed(1)}%;--c:${r.bar.along ? 'var(--accent)' : barColour(r.bar.pct)}"></i></span>`
        : '<span class="rb"></span>';
    const shown = bar + (r.note !== undefined
        ? (room ? `<span class="v note" title="${e(r.note)}">${e(r.note)}</span>` : '')
        : r.values.slice(0, room).map((v, n) => (n < unsaid ? '' : valueHtml(v, cols[n]!))).join(''));
    const face = r.face ? `<img src="${e(r.face)}" alt="" loading="lazy">` : FALLBACK_ICON;
    const before = r.before && f.w >= 3 ? `<small>${e(r.before)} · </small>` : '';
    const after = r.after && f.w >= 3 ? `<small> · ${e(r.after)}</small>` : '';
    const full = [r.before, r.name, r.after].filter(Boolean).join(' · ');
    const tone = `${r.tone === 'w' ? 'w-row' : r.tone}${barred ? ' barred' : ''}`;
    const inner = `<span class="ic" title="${e(r.said)}">${face}</span><span class="n" title="${e(full)}">${before}${e(r.name) || '—'}${after}</span>${shown}`;
    const line = r.sel ? `<button type="button" class="row ${tone}" data-sel="${e(r.sel)}">${inner}</button>` : `<div class="row ${tone}">${inner}</div>`;
    if (r.control) return `<div class="line">${line}${controlHtml(r.control, r.name)}</div>`;
    if (controls && f.w > 2) return `<div class="line">${line}<span class="ctl"></span></div>`;
    if (!acts) return line;
    const buttons = r.actions.map(a => `<button type="button" class="act ico" data-do="${e(a.id)}" data-on="${e(r.sel)}" title="${e(a.label)}" aria-label="${e(`${a.label}: ${r.name}`)}"${a.off || f.busy ? ' disabled' : ''}>`
        + `${f.busy?.sel === r.sel && f.busy.action === a.id ? '<span class="spin"></span>' : icon(a.icon, 10)}</button>`).join('');
    return `<div class="line">${line}<span class="acts">${buttons}</span></div>`;
}

function nodesHtml(nodes: InfraNode[], t: T): string {
    return `<div class="lst nodes"><h4>${e(t('proxmox.nodes'))}</h4><ol>${nodes.map(n =>
        `<li><span title="${e(n.name)}">${e(n.name)}</span><b${n.bad ? ' class="bad"' : ''}><bdi dir="ltr">${e(n.text)}</bdi></b><span class="bar"><i style="width:${Math.round(clampPct(n.pct))}%;--c:${barColour(n.pct)}"></i></span></li>`).join('')}</ol></div>`;
}

function footHtml(s: InfraSpec, f: InfraFrame, buttons: InfraButton[]): string {
    if (!s.foot && !s.link && !buttons.length) return '';
    const text = s.foot?.text ?? '';
    const drawn = buttons.map(b => {
        const one = b.on.length === 1;
        const act = one ? `data-do="${e(b.id)}" data-on="${e(b.on[0]!.sel)}" title="${e(`${b.label}: ${b.on[0]!.name}`)}"` : `data-menu="${e(b.id)}" aria-haspopup="true" aria-expanded="${f.open === b.id}"`;
        const busy = f.busy?.action === b.id && b.on.some(o => o.sel === f.busy!.sel);
        return `<button type="button" class="act${f.open === b.id ? ' open' : ''}" ${act}${f.busy ? ' disabled' : ''}>${busy ? '<span class="spin"></span>' : ''}${e(b.label)}${one ? '' : ' ▾'}</button>`;
    }).join('');
    return `<div class="foot">${text ? `<span class="dot${s.foot!.tone ? ` ${s.foot!.tone}` : ''}"></span><span class="st" title="${e(text)}">${e(text)}</span>` : ''}<span class="sp"></span>${drawn}`
        + `${s.link ? `<button type="button" class="open" data-act="all">${e(f.t('widget.service.open'))}</button>` : ''}</div>`;
}

function menuHtml(buttons: InfraButton[], f: InfraFrame): string {
    const b = f.busy ? undefined : buttons.find(x => x.id === f.open && x.on.length > 1);
    if (!b) return '';
    return `<div class="menu"><h5>${e(b.label)}</h5><div class="pick">${b.on.map(o =>
        `<button type="button" data-do="${e(b.id)}" data-on="${e(o.sel)}" title="${e(o.name)}"><span>${e(o.name)}</span></button>`).join('')}</div></div>`;
}

/* ------------------------------------------------------------------ the tile */

/** Rows under what they belong to, in as many columns as there is room for: a name and one reading is what fits in one. */
function groupsHtml(rows: InfraRow[], f: InfraFrame, cols: number[]): string {
    const groups: InfraRow[][] = [];
    for (const r of rows) {
        const last = groups[groups.length - 1];
        if (last && last[0]!.group === r.group) last.push(r);
        else groups.push([r]);
    }
    return `<div class="rows grouped"><div style="column-count:${groups.length}">${groups.map(g => `<section><h4><span title="${e(g[0]!.group ?? '')}">${e(g[0]!.group ?? '')}</span>${g[0]!.groupNote ? `<b><bdi dir="ltr">${e(g[0]!.groupNote)}</bdi></b>` : ''}</h4>`
        + `${g.map(r => rowHtml(r, { ...f, w: Math.min(f.w, 2) }, false, cols, false)).join('')}</section>`).join('')}</div></div>`;
}

export function infraHtml(s: InfraSpec, f: InfraFrame): string {
    if (s.state !== undefined) return `<div class="w"><div class="state">${e(s.state)}</div></div>`;
    const tier = infraTier(f.w, f.h);
    const ordered = tier === 'mini' ? [...s.figures.filter(k => !k.miniLast), ...s.figures.filter(k => k.miniLast)] : s.figures;
    const figures = ordered.slice(0, Math.max(1, f.w)).map(k => figure(k, f.shape)).join('');
    if (tier === 'mini') return `<div class="w"><div class="mini">${figures}</div></div>`;

    const rows = s.rows;
    const views = s.views ?? INFRA_VIEWS;
    const nodes = tier === 'full' && f.w >= 5 && s.nodes.length > 0;
    // In a tile with room for them the buttons of a thing are on its own row, when it has any there.
    const grid = viewOf(f) === 'grid';
    const acts = tier === 'full' && !grid && !!rows?.some(r => r.actions.length);
    const inRows = new Set(acts ? rows!.flatMap(r => r.actions.map(a => a.id)) : []);
    const buttons = f.w < 3 ? [] : s.buttons.filter(b => b.on.length && !inRows.has(b.id) && (tier === 'full' || b.id === 'start'));
    const cols: number[] = [];
    for (const r of rows ?? []) r.values.forEach((v, n) => { cols[n] = Math.max(cols[n] ?? 0, valueLength(v)); });
    const list = !rows ? '' : grid ? `<div class="cells">${rows.map(cellHtml).join('')}</div>`
        : rows.some(r => r.group) ? groupsHtml(rows, f, cols)
        : `<div class="rows">${rows.map(r => rowHtml(r, f, acts, cols, views.includes('bars'), rows.some(x => x.control))).join('')}</div>`;
    // The nodes say what the figures would, one by one.
    const head = nodes || !figures ? '' : `<div class="kpis${list ? ' under' : ' mid'}">${figures}</div>`;
    const body = nodes ? `<div class="cols${list ? ' split' : ''}"><div class="side">${nodesHtml(s.nodes, f.t)}</div>${list ? `<div class="side">${list}</div>` : ''}</div>` : list;
    return `<div class="w"${rows ? ` data-views="${views.join(' ')}"` : ''}>${head}${body}${s.footer ?? footHtml(s, f, buttons)}</div>${menuHtml(buttons, f)}`;
}

export const INFRA_CSS = `
.row .n small { font-size: calc(11px * var(--fs, 1)); color: var(--text-dim); }
.row .v small { font: 400 calc(9.5px * var(--fs, 1))/1 var(--font-mono); letter-spacing: .04em; text-transform: uppercase; opacity: .8; }
.row .v.note { flex: 0 1 auto; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.3; }
.row.r .v.note { color: var(--danger-text); } .row.w-row .v.note { color: var(--warn-text); }
div.row:hover { background: none; }
.line { display: flex; align-items: center; padding-inline-end: 12px; transition: background .15s; }
.line:hover { background: rgba(var(--accent-rgb), .07); }
.line .row { flex: 1; width: auto; } .line .row:hover { background: none; }
/* Where the cells of the board are small (a tablet), the name keeps its room and the first reading is the one that stays. */
.rows { container-type: inline-size; }
@container (max-width: 320px) { .row .n small, .row .v + .v { display: none; } }
/* The icons of the pages wear the class a row's box has here. */
.act.ico .ic { display: block; width: 12px; height: 12px; border: 0; border-radius: 0; background: none; opacity: 1; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.acts { display: flex; gap: 6px; flex: none; min-width: 54px; justify-content: flex-end; }
.ctl { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 38px; min-height: 24px; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; }
span.ctl, .ctl[aria-disabled] { cursor: default; }
.ctl[aria-disabled] :is(.sw, .act) { opacity: .45; }
.ctl:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: var(--radius-detail); }
.ctl .sw { margin: 0; }
.ctl .sw:not(.on) { background: var(--track); border-color: var(--text-dim); }
.line:has(.ctl) { padding-inline-end: 8px; }
.line:has(.ctl) .row { padding-inline-end: 6px; }
.cols.split { grid-template-columns: 1fr 1.6fr; }
/* Rows by what they belong to, side by side where there is room. */
.rows.grouped { padding: 0; }
.rows.grouped > div { columns: 250px; column-gap: 0; column-rule: 1px solid var(--border); }
.rows.grouped section { break-inside: avoid; padding-block: 8px 4px; }
.rows.grouped h4 { display: flex; justify-content: space-between; gap: 10px; margin: 0; padding: 0 14px 3px; font: 400 calc(10px * var(--fs, 1))/1.4 var(--font-mono); letter-spacing: .06em; text-transform: uppercase; color: var(--text-dim); }
.rows.grouped h4 span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rows.grouped h4 b { flex: none; font-weight: 400; text-transform: none; }
.side { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.nodes { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.nodes li b.bad { color: var(--danger-text); }
.dot.off { background: var(--text-dim); box-shadow: 0 0 0 3px var(--track); }
.menu .pick { max-height: 190px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.menu .pick button { display: block; width: 100%; max-width: 240px; overflow: hidden; text-overflow: ellipsis; }
`;
