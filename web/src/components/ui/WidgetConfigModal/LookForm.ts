import boardCss from '../../dashboard/BookmarkGrid/BookmarkGrid.css' with { type: 'text' };
import { escapeHtml as esc } from '../../../services/escape';
import { i18n } from '../../../services/i18n';
import { cleanWidgetTitle } from '../../../services/widgetTitle';
import { cellsLabel, clampCells, MAX_H, MAX_W, sameCells, SIZE_SHORTCUTS, sizeIcon, tilePixels, type Cells, type Metrics } from '../../../services/previewSize';
import { chosenPlace, PLACES_CHEVRON, pillName, weatherPlaces } from '../../../services/weatherPlaces';
import { userStore } from '../../../store/userStore';
import { noteFontSize, noteShows } from '../../../widgets/shell/noteFrame';
import { falling, marksIn, shownLimit, typedPair, type LimitMark } from '../../../widgets/shell/limits';
import {
    ALPHA_MAX, insideStyle, LOOK_COLOURS, lookParts, PLAIN_LOOK, presetLook, presetsOf, sameLook, styledLook, tileClass, tileStyle,
    TINT_MAX, TINT_MIN, VIEWS, type Look,
} from '../../../services/widgetLook';
import { colouredFields, type ApiConfig } from '../../../widgets/core/apiView';
import { askFirst } from '../../../services/askFirst';
import { openLookStyles } from '../LookStylesModal/LookStylesModal';

/**
 * The Personalize tab of a widget: one-click styles, colours, background, border and letters, with the widget
 * itself beside them, drawn with what is chosen. Nothing is saved from here: the window does it, with the rest.
 */

const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);

type Choice = 'bg' | 'width' | 'line' | 'corners' | 'text' | 'figures' | 'digits' | 'chart' | 'view' | 'pill' | 'shadow' | 'density';
type Colour = 'accent' | 'second' | 'bgColor' | 'edge' | 'ink' | 'pillColour';

const CHOICES: Record<Exclude<Choice, 'view'>, [value: string, label: string][]> = {
    bg: [['theme', 'widget.look.of_theme'], ['tint', 'widget.look.bg_tint'], ['solid', 'widget.look.bg_solid'], ['none', 'widget.look.bg_none']],
    width: [['0', 'widget.look.none'], ['1', 'general.thin'], ['2', 'general.regular'], ['3', 'general.thick']],
    line: [['solid', 'widget.look.line_solid'], ['dashed', 'widget.look.line_dashed'], ['side', 'widget.look.line_side']],
    corners: [['square', 'widget.look.corners_square'], ['theme', 'widget.look.corners_theme'], ['round', 'widget.look.corners_round']],
    text: [['small', 'widget.note.font_small'], ['normal', 'widget.note.font_medium'], ['large', 'widget.note.font_large']],
    figures: [['number', 'widget.look.fig_number'], ['bar', 'widget.look.fig_bar'], ['ring', 'widget.look.fig_ring'], ['gauge', 'widget.look.fig_gauge'], ['spark', 'widget.look.fig_spark']],
    digits: [['round', 'widget.look.digits_round'], ['mono', 'widget.look.digits_mono'], ['thin', 'widget.look.digits_thin']],
    chart: [['line', 'widget.look.chart_line'], ['area', 'widget.look.chart_area'], ['bars', 'widget.look.chart_bars'],
        ['steps', 'widget.look.chart_steps'], ['dots', 'widget.look.chart_dots'], ['heat', 'widget.look.chart_heat']],
    pill: [['', 'widget.look.pill_edge'], ['fill', 'widget.look.pill_fill'], ['bare', 'widget.look.pill_bare'], ['none', 'widget.look.pill_none']],
    shadow: [['none', 'widget.look.shadow_none'], ['', 'widget.look.shadow_soft'], ['strong', 'widget.look.shadow_strong']],
    density: [['tight', 'widget.look.density_tight'], ['', 'widget.look.density_normal'], ['loose', 'widget.look.density_loose']],
};

/** The same few readings in each way of drawing a chart, for its button. */
const CHART_ICONS: Record<string, string> = {
    line: '<polyline points="1,11 7,4 13,8 21,2"/>',
    area: '<path class="f" d="M1 13V10L7 4l6 4 8-6v11z"/><polyline points="1,10 7,4 13,8 21,2"/>',
    bars: '<path class="f" d="M2 13V8h3v5zM7 13V3h3v10zM12 13V6h3v7zM17 13V1h3v12z"/>',
    steps: '<polyline points="1,11 6,11 6,4 11,4 11,8 16,8 16,2 21,2"/>',
    dots: '<path class="d" d="M2 11h0M7 4h0M13 8h0M20 2h0"/>',
    heat: '<path class="f" opacity=".3" d="M1 2h4v10H1z"/><path class="f" d="M6 2h4v10H6z"/><path class="f" opacity=".55" d="M11 2h4v10h-4z"/><path class="f" d="M16 2h4v10h-4z"/>',
};
const drawing = (key: Choice, value: string) => (key === 'chart' ? `<svg viewBox="0 0 22 14" aria-hidden="true">${CHART_ICONS[value]}</svg>` : '');

/** The ways a widget can be drawn, its own first and kept as ''. */
const CLASSIC_NAME: Record<string, string> = { clock: 'digital', weather: 'summary' };

const viewsOf = (widgetId: unknown): [string, string][] =>
    // 'classic' is how the view is stored; each widget that has it names it by what it draws.
    (VIEWS[String(widgetId)] ?? []).map((v, i) => [i ? v : '', `widget.look.view_${v === 'classic' ? CLASSIC_NAME[String(widgetId)] : v}`]);

const choice = (key: Choice, label: string, widgetId?: unknown) => `
    <div class="look-opt" data-choice="${key}"><span class="look-lab">${esc(t(label))}</span>
        <div class="svc-seg look-seg" role="radiogroup" aria-label="${esc(t(label))}">
            ${(key === 'view' ? viewsOf(widgetId) : CHOICES[key]).map(([v, l]) => `<button type="button" role="radio" data-look="${key}" data-value="${v}">${drawing(key, v)}${esc(t(l))}</button>`).join('')}
        </div>
    </div>`;

/** The marks of the face with hands, offered with that view. Its value is the window's to read, like any field. */
const clockFace = () => `
    <div class="look-opt" id="look-face" hidden><span class="look-lab">${esc(t('widget.clock.face'))}</span>
        <div class="svc-seg look-seg" role="radiogroup" aria-label="${esc(t('widget.clock.face'))}">
            ${(['', 'numbers', 'minimal'] as const).map(v => `<button type="button" role="radio" data-face="${v}">${esc(t(`widget.clock.face_${v || 'marks'}`))}</button>`).join('')}
        </div>
        <input type="hidden" id="clock-face">
    </div>`;

/** The face chosen: kept in the field the window saves, and its button lit. */
export function chooseFace(root: ParentNode, face: string) {
    const field = root.querySelector<HTMLInputElement>('#clock-face');
    if (!field) return;
    field.value = face;
    root.querySelectorAll<HTMLElement>('[data-face]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.face === face)));
}

/** A colour for each figure of an API widget: what was typed of its fields, each with the automatic one first. */
const eachColour = (label: string, i: number) => `
    <div class="look-opt"><span class="look-lab"><bdi>${esc(label)}</bdi></span>
        <div class="look-sws" role="radiogroup" aria-label="${esc(label)}">
            <button type="button" role="radio" class="look-sw look-sw--theme" data-each="${i}" data-value="" title="${esc(t('widget.look.theme_colour'))}" aria-label="${esc(t('widget.look.theme_colour'))}"></button>
            ${LOOK_COLOURS.map(c => `<button type="button" role="radio" class="look-sw" style="--s:${c}" data-each="${i}" data-value="${c}" aria-label="${c}"></button>`).join('')}
            <span class="look-sw look-sw--other" title="${esc(t('widget.look.other_colour'))}"><app-color-picker data-eachpick="${i}" trigger-opacity="0"></app-color-picker></span>
        </div>
    </div>`;

const colours = (key: Colour, label: string) => `
    <div class="look-opt" data-colour="${key}"><span class="look-lab">${esc(t(label))}</span>
        <div class="look-sws" role="radiogroup" aria-label="${esc(t(label))}">
            ${key === 'bgColor' ? '' : `<button type="button" role="radio" class="look-sw look-sw--theme" data-look="${key}" data-value="" title="${esc(t('widget.look.theme_colour'))}" aria-label="${esc(t('widget.look.theme_colour'))}"></button>`}
            ${LOOK_COLOURS.map(c => `<button type="button" role="radio" class="look-sw" style="--s:${c}" data-look="${key}" data-value="${c}" aria-label="${c}"></button>`).join('')}
            <span class="look-sw look-sw--other" title="${esc(t('widget.look.other_colour'))}"><app-color-picker data-pick="${key}" trigger-opacity="0"></app-color-picker></span>
        </div>
    </div>`;

/** What can be marked on a chart, each a box of its own. */
const MARKS = ['smooth', 'extremes', 'threshold'] as const;

const group = (title: string, body: string) => `<fieldset class="svc-grp"><legend>${esc(t(title))}</legend>${body}</fieldset>`;

/** A small tile in a style, for its button. */
const sample = (name: string) => {
    const look = presetLook(name, PLAIN_LOOK);
    return `<button type="button" class="look-pre" data-preset="${name}" aria-pressed="false">
        <i class="${tileClass(look, false).trim()}" style="${tileStyle(look, false)} ${insideStyle(look, false, 'service')}"></i>${esc(t(`widget.look.${name}`))}</button>`;
};

/** A bookmark or a section: it has no figures, and its accent is the colour of its name. */
const isItem = (widgetId: unknown) => widgetId === 'bookmark' || widgetId === 'section';

export function lookFormTemplate(widgetId: unknown): string {
    // What any of its views can colour: each is shown while the view on screen has a use for it.
    const parts = { accent: lookParts(widgetId, 'any').accent, second: lookParts(widgetId, 'rain').second, text: lookParts(widgetId).text };
    return `<div class="look">
        <div class="look-opts">
            ${group('widget.look.presets', `<div class="look-pres">${presetsOf(widgetId).map(sample).join('')}</div>`)}
            <div id="look-shape" hidden>${group('widget.look.shape', `${VIEWS[String(widgetId)] ? choice('view', 'widget.look.view', widgetId) : ''}${widgetId === 'clock' ? clockFace() : ''}${choice('figures', 'widget.look.figures')}
                <label class="svc-ck" id="look-levels-row"><input type="checkbox" class="tick" id="look-levels">${esc(t('widget.look.levels'))}</label>
                <div id="look-limits-box" hidden><div class="svc-limits" id="look-limits" role="group" aria-label="${esc(t('widget.look.limits'))}"></div>
                    <small class="svc-hint" id="look-limits-hint" role="alert">${esc(t('widget.look.limits_hint'))}</small></div>
                ${choice('chart', 'widget.look.chart')}
                <div class="look-cks" id="look-marks">
                    <label class="svc-ck" id="look-smooth-row"><input type="checkbox" class="tick" id="look-smooth">${esc(t('widget.look.smooth'))}</label>
                    <label class="svc-ck" id="look-extremes-row"><input type="checkbox" class="tick" id="look-extremes">${esc(t('widget.look.extremes'))}</label>
                    <label class="svc-ck" id="look-threshold-row"><input type="checkbox" class="tick" id="look-threshold">${esc(t('widget.look.threshold'))}</label>
                </div>
                ${parts.text ? choice('digits', 'widget.look.digits') : ''}`)}</div>
            ${group('widget.look.colours', (parts.accent ? colours('accent', isItem(widgetId) ? 'widget.look.name_colour' : 'widget.look.accent') : '')
                + (parts.second ? colours('second', 'widget.look.second') : '') + (isItem(widgetId) ? '' : colours('ink', 'widget.look.ink'))
                + (widgetId === 'api' ? '<div id="look-each"></div>' : ''))}
            ${widgetId === 'bookmark' ? '' : `<div id="look-name">${group('widget.title_label', choice('pill', 'widget.look.pill') + (isItem(widgetId) ? '' : colours('pillColour', 'widget.look.name_colour')))}</div>`}
            ${group('widget.look.background', `${choice('bg', 'widget.look.background')}${colours('bgColor', 'widget.look.bg_colour')}
                <label class="look-opt" id="look-tint-row"><span class="look-lab">${esc(t('widget.look.strength'))} <output id="look-tint-value" dir="ltr"></output></span>
                    <input type="range" id="look-tint" min="${TINT_MIN}" max="${TINT_MAX}"></label>
                <label class="look-opt" id="look-alpha-row"><span class="look-lab">${esc(t('widget.look.alpha'))} <output id="look-alpha-value" dir="ltr"></output></span>
                    <input type="range" id="look-alpha" min="0" max="${ALPHA_MAX}" step="5"></label>
                ${choice('shadow', 'widget.look.shadow')}`)}
            ${group('widget.look.border', colours('edge', 'bookmark.border_color') + choice('width', 'bookmark.border_width')
                + choice('line', 'widget.look.line_kind') + choice('corners', 'widget.look.corners')
                + (isItem(widgetId) ? '' : choice('density', 'widget.look.density'))
                + (parts.text ? choice('text', 'widget.note.font_size') : ''))}
        </div>
    </div>`;
}

const footButton = (id: string, label: string, drawing: string) =>
    `<button type="button" class="look-btn" id="${id}" title="${esc(t(label))}" aria-label="${esc(t(label))}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawing}</svg></button>`;

/**
 * The size the widget is tried at, above the preview: the sizes it is usually given, drawn as the cells they take, and
 * beside them every size the board allows as a grid of cells (the cell the widget has on the board is marked, and
 * going back to it is choosing it). Hidden until there is a widget to try it on.
 */
function sizeBar(): string {
    const cell = (w: number, h: number) =>
        `<button type="button" class="look-cell" data-w="${w}" data-h="${h}" tabindex="-1" title="${cellsLabel({ w, h })}" aria-label="${cellsLabel({ w, h })}"></button>`;
    let grid = '';
    for (let h = 1; h <= MAX_H; h++) for (let w = 1; w <= MAX_W; w++) grid += cell(w, h);
    return `<div class="look-size" id="look-size" role="group" aria-label="${esc(t('widget.preview.size'))}" hidden>
        <div class="look-size__row">
            <div class="look-size__sizes" id="look-size-sizes">${SIZE_SHORTCUTS.map(c =>
                `<button type="button" class="look-size__btn" data-w="${c.w}" data-h="${c.h}" aria-pressed="false" title="${cellsLabel(c)}" aria-label="${cellsLabel(c)}">${sizeIcon(c)}</button>`).join('')}</div>
            <div class="look-size__pick" id="look-size-pick" dir="ltr" style="--cols:${MAX_W}" title="${esc(t('widget.preview.size_reset'))}" hidden>${grid}</div>
            <button type="button" class="look-size__btn look-size__custom" id="look-size-custom" aria-pressed="false" title="${esc(t('widget.preview.size_custom'))}" aria-label="${esc(t('widget.preview.size_custom'))}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg></button>
        </div>
    </div>`;
}

/**
 * What stays beside the form on every tab: the widget drawn as it would be saved, and the buttons that act on its
 * whole look: save it as a style, open the saved ones, go back to the original.
 */
export function lookSideTemplate(): string {
    return `
        ${sizeBar()}
        <div class="look-stage" role="img" aria-label="${esc(t('widget.look.preview'))}"><div class="look-tile" id="look-tile" inert></div></div>
        <div class="look-foot">
            ${footButton('look-save', 'widget.look.styles_save', '<path d="M12 5v14M5 12h14"/>')}
            ${footButton('look-styles', 'widget.look.styles', '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.7-1.6h2c3 0 5.5-2.5 5.5-5.5C22 6 17.5 2 12 2z"/>')}
            ${footButton('look-reset', 'widget.look.reset', '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>')}
        </div>`;
}

interface LookForm {
    look(): Look;
    /** Whether every figure's limits can be kept; the ones that cannot are marked and said. */
    check(): boolean;
    /** Copies the board's widget again and draws it: on a tab change, so it carries what the widget reads now. */
    shown(): void;
    /** Draws the preview again with what the form holds now. */
    redraw(): void;
}

/** What is drawn beside the form, and what of it can be drawn otherwise; null for one with only its look. */
export interface LookPreview {
    take(): void;
    paint(look: Look, widgetId: unknown): void;
    can(widgetId: unknown): ReturnType<ReturnType<typeof tilePreview>['can']> | null;
    /** Whether the tile has a name on it to place and colour. */
    named(): boolean;
}

/** Wires the tab. */
export function initLookForm(root: ShadowRoot, itemId: number, widgetId: unknown, start: Look,
    draft: () => Record<string, unknown> | undefined = () => undefined,
    drawWith?: (host: HTMLElement) => LookPreview): LookForm {
    // A bookmark or a section has one colour for its name: one kept as the colour of its words is that one.
    const oneName = (l: Look): Look => (isItem(widgetId) && !l.accent && l.ink ? { ...l, accent: l.ink, ink: '' } : l);
    let look: Look = oneName({ ...start });
    const box = root.querySelector<HTMLElement>('.look');
    const form = { look: () => look, check: () => true, shown: () => {}, redraw: () => {} };
    if (!box) return form;
    const range = root.getElementById('look-tint') as HTMLInputElement;
    const alpha = root.getElementById('look-alpha') as HTMLInputElement;
    const kind = widgetId === 'bookmark' || widgetId === 'section' ? widgetId : 'widget';
    const levels = root.getElementById('look-levels') as HTMLInputElement;
    const host = root.getElementById('look-tile')!;
    const preview: LookPreview = drawWith?.(host) ?? tilePreview(host, itemId, draft);

    /** Only what would be seen on this tile is offered: a ring needs a share, and a small line, a past. */
    const offer = () => {
        const can = preview.can(widgetId);
        const air = box.querySelector<HTMLElement>('[data-choice="density"]');
        if (air) air.hidden = !can?.air;
        // A bookmark or a section has nothing drawn inside to choose a shape for.
        if (!can) {
            root.getElementById('look-shape')!.hidden = true;
            return;
        }
        const { share, spark, level, figures, shapes, chart, limit, ownSmooth, ownThreshold, smoothable, views, marks } = can;
        offerLimits(marks);
        const row = (key: Choice, on: boolean) => {
            const el = box.querySelector<HTMLElement>(`[data-choice="${key}"]`);
            if (el) el.hidden = !on;
        };
        // A view the tile cannot show now is not offered; the one chosen stays lit, to be undone.
        box.querySelectorAll<HTMLElement>('[data-look="view"]').forEach(b => { b.hidden = !!b.dataset.value && !views.includes(b.dataset.value) && look.view !== b.dataset.value; });
        const viewing = [...box.querySelectorAll<HTMLElement>('[data-look="view"]')].filter(b => !b.hidden).length > 1;
        row('view', viewing);
        const face = root.getElementById('look-face');
        if (face) face.hidden = look.view !== 'analog';
        row('figures', shapes ? shapes.length > 1 : share || spark);
        row('chart', !!chart);
        // A widget that draws its own says which shapes it takes; any other, by what its figures have.
        const takes = { number: true, bar: share, ring: share, gauge: share, spark };
        for (const [value, on] of Object.entries(takes)) {
            box.querySelector<HTMLElement>(`[data-look="figures"][data-value="${value}"]`)!.hidden = shapes ? !shapes.includes(value) : !on;
        }
        root.getElementById('look-levels-row')!.hidden = !level;
        // A line bends in a chart or a small one under a figure; its highest and lowest, and its red, are marked in a chart.
        root.getElementById('look-smooth-row')!.hidden = !smoothable;
        root.getElementById('look-extremes-row')!.hidden = !chart;
        root.getElementById('look-threshold-row')!.hidden = !limit;
        const parts = lookParts(widgetId, look.view);
        row('digits', parts.text);
        root.getElementById('look-shape')!.hidden = !share && !spark && !chart && !viewing && !marks.length && !parts.text;
        // The colours of a widget whose view on screen has none to take.
        for (const [key, on] of [['accent', parts.accent], ['second', parts.second]] as const) {
            const el = box.querySelector<HTMLElement>(`[data-colour="${key}"]`);
            if (el) el.hidden = !on;
        }
        own = { figures, shapes, chart, smooth: ownSmooth, threshold: ownThreshold };
        tickMarks();
    };
    /** How the widget draws them while nothing is chosen. */
    let own = { figures: '', shapes: undefined as string[] | undefined, chart: '', smooth: false, threshold: false };
    /** What is chosen, or what the widget does while nothing is. */
    const tickMarks = () => {
        for (const key of MARKS) {
            const value = look[key];
            (root.getElementById(`look-${key}`) as HTMLInputElement).checked = typeof value === 'boolean' ? value : value ? value === 'on' : own[key as 'smooth' | 'threshold'];
        }
    };
    const mark = (key: typeof MARKS[number], on: boolean) => {
        look = { ...look, [key]: key === 'extremes' ? on : on ? 'on' : 'off' };
    };

    /* The limits of each figure that has them: offered where colours tell them, the box on or always. */
    const limitsBox = root.getElementById('look-limits-box')!;
    const limitsGrid = root.getElementById('look-limits')!;
    const imperial = () => userStore.getUser()?.preferences?.unit_system === 'imperial';
    let shownMarks: LimitMark[] = [];
    const unitOf = (m: LimitMark) => (m.t && imperial() ? '°F' : m.u);
    const rowOf = (m: LimitMark) => {
        const pair = look.limits[m.k];
        const down = !!pair && falling(pair);
        const input = (i: 0 | 1, label: string) => `<input type="number" inputmode="decimal" step="any" data-limit-i="${i}"`
            + ` value="${pair ? shownLimit(m, pair[i], imperial()) : ''}" placeholder="${down ? '' : shownLimit(m, m.d[i], imperial())}"`
            + ` aria-label="${esc(`${m.n} · ${t(label)} (${unitOf(m)})`)}">`;
        return `<div class="lim-row" data-limit-k="${esc(m.k)}" data-down="${down}"><span title="${esc(m.n)}"><bdi>${esc(m.n)}</bdi> <small>${esc(unitOf(m))}</small></span>`
            + `${input(0, 'widget.look.limit_warn')}${input(1, 'widget.look.limit_bad')}`
            + `<button type="button" class="lim-dir" aria-pressed="${down}" title="${esc(t(down ? 'widget.look.limit_down' : 'widget.look.limit_up'))}"`
            + ` aria-label="${esc(`${m.n} · ${t(down ? 'widget.look.limit_down' : 'widget.look.limit_up')}`)}">${down ? '↓' : '↑'}</button></div>`;
    };
    const offerLimits = (marks: LimitMark[]) => {
        const on = marks.some(m => m.a) || look.levels;
        limitsBox.hidden = !marks.length || !on;
        // Drawn again only when the figures change, so a box being typed in keeps its place.
        if (marks.map(m => m.k + m.n).join() === shownMarks.map(m => m.k + m.n).join()) return;
        shownMarks = marks;
        limitsGrid.innerHTML = marks.length ? `<b></b><b class="warn">${esc(t('widget.look.limit_warn'))}</b><b class="bad">${esc(t('widget.look.limit_bad'))}</b><b></b>`
            + marks.map(rowOf).join('') : '';
    };
    /** What a row says: null to keep the usual pair, a pair, or 'wrong'. */
    const readRow = (row: HTMLElement) => {
        const mark = shownMarks.find(m => m.k === row.dataset.limitK);
        if (!mark) return null;
        const value = (i: number) => row.querySelector<HTMLInputElement>(`[data-limit-i="${i}"]`)!.value;
        return { mark, pair: typedPair(mark, [value(0), value(1)], row.dataset.down === 'true', imperial()) };
    };
    const takeRow = (row: HTMLElement) => {
        const read = readRow(row);
        if (!read) return;
        row.querySelectorAll('input').forEach(i => i.removeAttribute('aria-invalid'));
        // One that cannot be kept leaves the preview as it was, until it can.
        if (read.pair === 'wrong') return;
        const limits = { ...look.limits };
        if (read.pair) limits[read.mark.k] = read.pair;
        else delete limits[read.mark.k];
        look = { ...look, limits };
        draw();
    };
    const check = () => {
        if (limitsBox.hidden) return true;
        let first: HTMLInputElement | null = null;
        limitsGrid.querySelectorAll<HTMLElement>('.lim-row').forEach(row => {
            const wrong = readRow(row)?.pair === 'wrong';
            row.querySelectorAll('input').forEach(i => (wrong ? i.setAttribute('aria-invalid', 'true') : i.removeAttribute('aria-invalid')));
            if (wrong && !first) first = row.querySelector('input');
        });
        const hint = root.getElementById('look-limits-hint')!;
        hint.textContent = t(first ? 'widget.look.limits_wrong' : 'widget.look.limits_hint');
        hint.classList.toggle('svc-bad', !!first);
        (first as HTMLInputElement | null)?.focus();
        return !first;
    };
    limitsGrid.addEventListener('input', e => {
        const row = (e.target as HTMLElement).closest<HTMLElement>('.lim-row');
        if (row) takeRow(row);
    });

    /* The fields an API widget has now, as typed, each with its colour. */
    let fields: { path: string; label: string }[] = [];
    let fieldsKey = '';
    const offerEach = () => {
        const list = root.getElementById('look-each');
        if (!list) return;
        fields = colouredFields((draft() ?? {}) as ApiConfig).map(f => ({ path: f.path, label: f.label || f.path }));
        const key = JSON.stringify(fields);
        if (key !== fieldsKey) {
            fieldsKey = key;
            list.innerHTML = fields.length ? `<span class="look-lab">${esc(t('widget.look.each_colour'))}</span>` + fields.map((f, i) => eachColour(f.label, i)).join('') : '';
        }
        list.querySelectorAll<HTMLElement>('[data-each]').forEach(b => {
            b.setAttribute('aria-checked', String((look.colours[fields[Number(b.dataset.each)].path] ?? '') === b.dataset.value));
        });
        list.querySelectorAll<HTMLElement & { value: string }>('[data-eachpick]').forEach(p => {
            const now = look.colours[fields[Number(p.dataset.eachpick)].path] ?? '';
            const other = now !== '' && !LOOK_COLOURS.includes(now);
            p.parentElement!.classList.toggle('on', other);
            p.parentElement!.style.setProperty('--s', other ? now : '');
            if (now) p.value = now;
        });
    };
    const chooseEach = (index: string, value: string) => {
        const field = fields[Number(index)];
        if (!field) return;
        const next = { ...look.colours };
        if (value) next[field.path] = value; else delete next[field.path];
        look = { ...look, colours: next };
        draw();
    };

    const draw = () => {
        preview.paint(look, widgetId);
        offer();
        offerEach();
        const name = root.getElementById('look-name');
        if (name) {
            name.hidden = !preview.named();
            // A section's name is its frame's own label: it cannot go inside it.
            name.querySelector<HTMLElement>('[data-value="bare"]')!.hidden = widgetId === 'section';
            // A section has one colour for its title, under Colours.
            const colour = name.querySelector<HTMLElement>('[data-colour="pillColour"]');
            if (colour) colour.hidden = look.pill === 'none';
        }
        box.querySelectorAll<HTMLElement>('[data-look]').forEach(b => {
            const key = b.dataset.look as keyof Look;
            // A shape chosen in another view, which this one cannot draw, leaves its own lit.
            const chosen = key === 'figures' && own.shapes && !own.shapes.includes(look.figures) ? '' : String(look[key]);
            const now = chosen || (key === 'figures' || key === 'chart' ? own[key] : '');
            b.setAttribute('aria-checked', String(now === b.dataset.value));
        });
        levels.checked = look.levels;
        tickMarks();
        box.querySelectorAll<HTMLElement>('[data-preset]').forEach(b => b.setAttribute('aria-pressed', String(sameLook(look, presetLook(b.dataset.preset!, look)))));
        box.querySelectorAll<HTMLElement & { value: string }>('[data-pick]').forEach(p => {
            const now = look[p.dataset.pick as Colour];
            const own = now !== '' && !LOOK_COLOURS.includes(now);
            p.parentElement!.classList.toggle('on', own);
            p.parentElement!.style.setProperty('--s', own ? now : '');
            if (/^#[0-9a-f]{6}$/i.test(now)) p.value = now;
        });
        box.querySelector<HTMLElement>('[data-colour="bgColor"]')!.hidden = look.bg !== 'tint' && look.bg !== 'solid';
        root.getElementById('look-tint-row')!.hidden = look.bg !== 'tint';
        range.value = String(look.tint);
        root.getElementById('look-tint-value')!.textContent = `${look.tint} %`;
        root.getElementById('look-alpha-row')!.hidden = look.bg === 'none';
        alpha.value = String(look.alpha);
        root.getElementById('look-alpha-value')!.textContent = `${look.alpha} %`;
        // The filled part of a slider's groove follows its thumb.
        for (const slider of [range, alpha]) {
            slider.style.setProperty('--fill', `${(Number(slider.value) - Number(slider.min)) / (Number(slider.max) - Number(slider.min)) * 100}%`);
        }
    };
    const choose = (key: string, value: string) => {
        look = { ...look, [key]: key === 'width' || key === 'tint' || key === 'alpha' ? Number(value) : value };
        // A colour or a shape for a border that is not there would change nothing: it is wanted, so it is drawn.
        if ((key === 'edge' && value || key === 'line') && look.width === 0) look.width = 1;
        draw();
    };

    box.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('button');
        if (!b) return;
        if (b.classList.contains('lim-dir')) {
            // Worse as it falls has no usual pair: the boxes are emptied for both to be written.
            const row = b.closest<HTMLElement>('.lim-row')!;
            const down = row.dataset.down !== 'true';
            const mark = shownMarks.find(m => m.k === row.dataset.limitK)!;
            row.dataset.down = String(down);
            b.textContent = down ? '↓' : '↑';
            b.setAttribute('aria-pressed', String(down));
            b.title = t(down ? 'widget.look.limit_down' : 'widget.look.limit_up');
            b.setAttribute('aria-label', `${mark.n} · ${b.title}`);
            row.querySelectorAll<HTMLInputElement>('input').forEach(i => {
                i.value = '';
                i.placeholder = down ? '' : String(shownLimit(mark, mark.d[Number(i.dataset.limitI)], imperial()));
            });
            takeRow(row);
            return;
        }
        if (b.dataset.face !== undefined) chooseFace(box, b.dataset.face);
        else if (b.dataset.look) choose(b.dataset.look, b.dataset.value!);
        else if (b.dataset.each !== undefined) chooseEach(b.dataset.each, b.dataset.value!);
        else if (b.dataset.preset) { look = presetLook(b.dataset.preset, look); draw(); }
    });
    // These two stand under the preview, outside the tab.
    root.getElementById('look-reset')!.addEventListener('click', async () => {
        if (!await askFirst(t('widget.look.reset'), t('widget.look.reset_ask'), t('widget.look.reset'))) return;
        look = { ...PLAIN_LOOK };
        shownMarks = [];
        draw();
    });
    const styles = (adding: boolean) => openLookStyles({
        kind, adding, current: look,
        apply: style => { look = oneName(styledLook(style, look)); draw(); },
    });
    root.getElementById('look-save')!.addEventListener('click', () => styles(true));
    root.getElementById('look-styles')!.addEventListener('click', () => styles(false));
    box.addEventListener('input', e => {
        const el = e.target as HTMLInputElement;
        if (el.closest('#look-limits')) return;
        if (el === range) choose('tint', el.value);
        else if (el === alpha) choose('alpha', el.value);
        else if (el === levels) { look = { ...look, levels: levels.checked }; draw(); }
        else if (MARKS.includes(el.id.slice(5) as typeof MARKS[number])) { mark(el.id.slice(5) as typeof MARKS[number], el.checked); draw(); }
        else if (el.dataset.pick) choose(el.dataset.pick, el.value.toLowerCase());
        else if (el.dataset.eachpick !== undefined) chooseEach(el.dataset.eachpick, el.value.toLowerCase());
    });
    draw();
    const shown = () => { preview.take(); draw(); };
    // The preview takes the room there is: once the window has its size, and again when that changes.
    const stage = root.querySelector<HTMLElement>('.look-stage')!;
    new ResizeObserver(() => { if (stage.clientWidth) shown(); }).observe(stage);
    return { look: () => look, check, shown, redraw: draw };
}

/**
 * The pill on the tile's border with the name being written: added, renamed or taken away. A weather widget with
 * several places always has one, with the arrow of its list, and the name of the place that is on show.
 */
function titled(card: HTMLElement, content: Record<string, unknown>, itemId: number): void {
    const written = typeof content.title === 'string' ? content.title : '';
    const places = content.widgetId === 'weather' ? weatherPlaces(content) : [];
    const choosing = places.length > 1;
    const name = choosing ? pillName(cleanWidgetTitle(written), places, chosenPlace(itemId, places.length)) : written;
    let pill = card.querySelector<HTMLElement>(':scope > .widget-title');
    if (!name && !pill) return;
    if (name && !pill) {
        pill = document.createElement('span');
        pill.className = 'widget-title';
        card.prepend(pill);
        card.dataset.top = '12px';
        card.dataset.kind = ' has-title';
    }
    if (!name) {
        pill!.remove();
        card.dataset.top = '0px';
        card.dataset.kind = '';
        return;
    }
    pill!.className = choosing ? 'widget-title widget-title--places' : 'widget-title';
    if (choosing) {
        pill!.innerHTML = `<span class="widget-title__name">${esc(name)}</span>${PLACES_CHEVRON}`;
        return;
    }
    const icon = pill!.querySelector('img');
    pill!.textContent = name;
    if (icon) pill!.prepend(icon);
}

/**
 * The widget as the board has it now, copied: its markup and its styles, not a second widget, which would read
 * its data again and, in a note, open a second editor of the same text. It is drawn with the board's own rules.
 */
function tilePreview(host: HTMLElement, itemId: number, draft: () => Record<string, unknown> | undefined) {
    let card: HTMLElement | null = null;
    let inside: HTMLElement | null = null;
    let source: (HTMLElement & { drawnWith?(look: Look, content?: object, size?: Cells): string }) | null = null;
    /** The size tried, in cells; null while it is the one the tile has on the board. */
    let cells: Cells | null = null;
    /** The tile as the board has it: how many cells it takes and how big they are. */
    let board: Metrics | null = null;
    const bar = (host.getRootNode() as ShadowRoot).getElementById?.('look-size') ?? null;
    const shownCells = (): Cells => cells ?? (board ? { w: board.cols, h: board.rows } : { w: 1, h: 1 });

    const pick = bar?.querySelector<HTMLElement>('#look-size-pick') ?? null;
    const pickCells = pick ? [...pick.querySelectorAll<HTMLButtonElement>('.look-cell')] : [];
    const at = (b: HTMLElement): Cells => ({ w: Number(b.dataset.w), h: Number(b.dataset.h) });
    /** What the cells light up as: the size under the pointer or the focus, else the one tried. */
    const light = (over: Cells | null) => {
        const now = shownCells();
        for (const b of pickCells) {
            const c = at(b);
            b.classList.toggle('on', c.w <= now.w && c.h <= now.h);
            b.classList.toggle('hot', !!over && c.w <= over.w && c.h <= over.h);
            b.classList.toggle('home', !!board && c.w === board.cols && c.h === board.rows);
            b.tabIndex = sameCells(c, now) ? 0 : -1;
        }
    };

    /** Whether the grid of every size is shown in place of the usual sizes. */
    let custom = false;
    const showCustom = (on: boolean) => {
        custom = on;
        bar!.querySelector<HTMLElement>('#look-size-sizes')!.hidden = on;
        pick!.hidden = !on;
        bar!.querySelector('#look-size-custom')!.setAttribute('aria-pressed', String(on));
    };

    const syncBar = () => {
        if (!bar || !board) return;
        const now = shownCells();
        bar.hidden = false;
        for (const b of bar.querySelectorAll<HTMLButtonElement>('.look-size__sizes .look-size__btn')) {
            b.setAttribute('aria-pressed', String(sameCells(now, at(b))));
        }
        light(null);
    };

    /** Tries another size: the board's own again when it is the one the tile has. */
    const choose = (next: Cells | null) => {
        const c = next && clampCells(next);
        cells = c && board && c.w === board.cols && c.h === board.rows ? null : c;
        take();
        if (last) paint(...last);
    };
    bar?.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.look-size__btn, .look-cell');
        if (!b) return;
        if (b.id === 'look-size-custom') showCustom(!custom);
        else choose(at(b));
    });
    pick?.addEventListener('pointerover', e => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('.look-cell');
        if (b) light(at(b));
    });
    pick?.addEventListener('pointerleave', () => light(null));
    pick?.addEventListener('focusin', e => light(at(e.target as HTMLElement)));
    pick?.addEventListener('focusout', () => light(null));
    // One stop for the tab key, and the arrows move between the cells.
    pick?.addEventListener('keydown', e => {
        const from = at(e.target as HTMLElement);
        const step: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
        const d = step[e.key];
        if (!d) return;
        e.preventDefault();
        const to = clampCells({ w: from.w + d[0], h: from.h + d[1] });
        pickCells.find(b => sameCells(at(b), to))?.focus();
    });

    const take = () => {
        const tile = document.querySelector('bookmark-grid')?.shadowRoot?.querySelector<HTMLElement>(`.bookmark-grid__card[data-id="${itemId}"]`);
        const widget = tile?.querySelector<HTMLElement>(':scope > [item-id]');
        // A board drawn as a phone's list has no widgets to copy: no empty box in its place.
        host.parentElement?.classList.toggle('look-stage--none', !tile);
        if (!tile || !widget?.shadowRoot) {
            if (bar) bar.hidden = true;
            return;
        }
        const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
        // The cells of the board it stands on: the size of one is read from this tile, which takes whole cells and gaps.
        const style = getComputedStyle(tile);
        board = {
            cols: parseInt(style.getPropertyValue('--w')) || 1, rows: parseInt(style.getPropertyValue('--h')) || 1,
            width: tile.offsetWidth, height: tile.offsetHeight,
            gap: parseFloat(getComputedStyle((tile.getRootNode() as ShadowRoot).host).columnGap) || 0,
        };
        const { w, h } = cells ? tilePixels(cells, board) : { w: tile.offsetWidth, h: tile.offsetHeight };
        syncBar();
        root.innerHTML = `<style>${boardCss}
            :host { display: block; position: relative; padding: 0; }
            .bookmark-grid__card { width: ${w}px; height: ${h}px !important; max-width: none; max-height: none; aspect-ratio: auto !important; transition: none; }</style>
            <div data-type="widget"><div item-id="${itemId}"></div></div>`;
        // A widget that went to read what a tried view needs says when it has it.
        if (source !== widget) {
            const again = () => {
                // A settings window closed since: it lets go.
                if (!host.isConnected || source !== widget) { widget.removeEventListener('redrawn', again); return; }
                if (last) paint(...last);
            };
            widget.addEventListener('redrawn', again);
        }
        source = widget;
        card = root.querySelector<HTMLElement>('[data-type]')!;
        inside = card.firstElementChild as HTMLElement;
        const title = tile.querySelector(':scope > .widget-title');
        if (title) card.prepend(title.cloneNode(true));
        for (const a of widget.attributes) if (!['style', 'data-editing', 'content'].includes(a.name)) inside.setAttribute(a.name, a.value);
        const copy = inside.attachShadow({ mode: 'open' });
        copy.adoptedStyleSheets = [...widget.shadowRoot.adoptedStyleSheets];
        copy.innerHTML = widget.shadowRoot.innerHTML;
        card.dataset.top = getComputedStyle(tile).paddingTop;
        card.dataset.kind = title ? ' has-title' : '';

        // The tile at its own size, or smaller when it does not fit. Measured without the window's opening motion.
        const { clientWidth, clientHeight } = host.parentElement!;
        const scale = Math.min(1, (clientWidth - 32) / w, (clientHeight - 32) / h);
        host.style.width = `${w * scale}px`;
        host.style.height = `${h * scale}px`;
        card.dataset.scale = String(scale);
    };

    let last: [Look, unknown] | null = null;
    const paint = (look: Look, widgetId: unknown) => {
        last = [look, widgetId];
        if (!card || !inside) return;
        // The preview is of the widget as it would be saved: what the other tabs hold, not only the look.
        const content = draft();
        if (content) {
            titled(card, content, itemId);
            if (widgetId === 'notepad' || widgetId === 'markdown') {
                inside.setAttribute('data-font', noteFontSize(content.fontSize));
                if (widgetId === 'markdown') inside.toggleAttribute('data-sans', !noteShows(content, 'mono'));
            }
        }
        card.className = `bookmark-grid__card${card.dataset.kind}${tileClass(look, false)}`;
        // A name inside the tile, or none, leaves no room for a pill above.
        const top = look.pill === 'bare' || look.pill === 'none' ? '0px' : card.dataset.top;
        card.style.cssText = `padding: ${top} 0 0 !important; position: absolute; left: 0; top: 0; transform-origin: 0 0; transform: scale(${card.dataset.scale}); ${tileStyle(look, false)}`;
        inside.style.cssText = insideStyle(look, false, widgetId);
        inside.toggleAttribute('data-lined', look.view === 'lined');
        // What is drawn changes too, so the widget itself is asked for it: it has the readings.
        const body = source?.drawnWith && inside.shadowRoot!.querySelector('.root');
        if (body) body.innerHTML = source!.drawnWith!(look, content, cells ?? undefined);
    };

    /** What of this tile can be drawn otherwise, as its widget marks it. */
    const can = (widgetId: unknown) => {
        const tile = inside?.shadowRoot;
        const figures = [...tile?.querySelectorAll<HTMLElement>('.kpi[data-can]') ?? []];
        const any = (what: string) => figures.some(f => f.dataset.can!.split(' ').includes(what));
        // A widget marks the views it can be drawn in now; a note can always have lines.
        const marked = tile?.querySelector<HTMLElement>('[data-views]')?.dataset.views;
        const views = marked !== undefined ? marked.split(' ').filter(Boolean) : widgetId === 'notepad' || widgetId === 'markdown' ? ['lined'] : [];
        // A widget with its own drawings lists the shapes of the view on screen, its own first.
        const drawn = tile?.querySelector<HTMLElement>('[data-shapes]');
        const shapes = drawn?.dataset.shapes!.split(' ');
        const chart = tile?.querySelector<HTMLElement>('.plot')?.dataset.own ?? '';
        return {
            views,
            share: any('share'), spark: any('spark'), level: !drawn && any('level'),
            figures: shapes?.[0] ?? (figures.some(f => f.dataset.own === 'bar') ? 'bar' : 'number'),
            shapes, chart,
            limit: !!tile?.querySelector('.plot[data-limit]'),
            ownSmooth: !!drawn?.hasAttribute('data-own-smooth'),
            ownThreshold: !!drawn?.hasAttribute('data-own-threshold'),
            smoothable: !!chart || (shapes ? !!tile?.querySelector('.spk') : any('spark')),
            marks: marksIn(tile),
            air: !!tile?.querySelector('.kpis, .chart, .rows, .cells, .mcs, .gauges, .cores, .dks'),
        };
    };
    const named = () => (card ? !!card.querySelector(':scope > .widget-title') : !!draft()?.title);
    return { take, paint, can, named };
}
