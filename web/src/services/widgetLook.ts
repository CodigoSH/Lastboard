import { safeBorderWidth } from './escape';
import { validPair, type Pair } from '../widgets/shell/limits';

/**
 * How a widget's tile looks: what its owner chose, kept in the widget's content, and the variables it is drawn
 * with. The border's colour and width keep the two names they always had; the rest lives under `look`, and only
 * what differs from the theme is written, so a widget nobody has touched stores nothing and looks as it did.
 *
 * Pure: the board and the preview of the settings window draw from the same functions.
 */
export interface Look {
    /** The colour of the figures, bars and first line of a chart; '' is the account's accent. */
    accent: string;
    /** The second line of a chart; '' is the quiet grey. */
    second: string;
    bg: 'theme' | 'tint' | 'solid' | 'none';
    bgColor: string;
    /** How much of the colour a tinted background takes, in percent. */
    tint: number;
    /** The border's colour; '' is the theme's. */
    edge: string;
    /** 0 is no border. */
    width: number;
    line: 'solid' | 'dashed' | 'side';
    corners: 'square' | 'theme' | 'round';
    text: 'small' | 'normal' | 'large';
    /** The colour of the words; '' is the theme's, or what reads over a plain background. */
    ink: string;
    /** Where the name goes: '' on the top edge, filled with a colour there, inside the tile, or not shown. */
    pill: '' | 'fill' | 'bare' | 'none';
    /** The shape of the name on the border: '' is round, 'text' the name alone, 'tile' as the tile's corners are. */
    pillShape: '' | 'soft' | 'square' | 'text' | 'tile';
    /** The colour of the name; '' is the quiet grey, or the accent when it is filled. */
    pillColour: string;
    /** How much of the background lets the board through, in percent. */
    alpha: number;
    /** '' is the theme's soft shadow. */
    shadow: '' | 'none' | 'strong';
    /** How much air a widget leaves round its figures and rows; '' is its own. */
    density: '' | 'tight' | 'loose';
    /** What goes with each figure; '' is what its widget draws by itself. */
    figures: '' | 'number' | 'bar' | 'ring' | 'gauge' | 'spark';
    /** The letters a figure is written in; '' is its widget's own. */
    digits: '' | 'round' | 'mono' | 'thin';
    /** How a chart is drawn; '' is as its readings ask for. */
    chart: '' | 'line' | 'area' | 'bars' | 'steps' | 'dots' | 'heat';
    /** Whether a chart's lines bend through their readings instead of going straight; '' is its widget's own way. */
    smooth: Switch;
    /** The highest and the lowest reading of a chart, marked with their values. */
    extremes: boolean;
    /** Whether a line crosses the chart where a figure turns red; '' is its widget's own way. */
    threshold: Switch;
    /** The figures that are a share, told by colours. */
    levels: boolean;
    /** Another way of drawing the whole widget, of the ones it has (VIEWS); '' is its own. */
    view: string;
    /** The owner's [amber, red] of each figure that has them, by its key; the others keep their usual. */
    limits: Readonly<Record<string, Pair>>;
    /** A colour of its own for a figure, by its key; one without takes the tile's. */
    colours: Readonly<Record<string, string>>;
}

/**
 * The ways each widget can be drawn. The first is the one it has always had, and is kept as ''. A view of
 * another kind of widget means nothing to this one, which draws its own.
 */
export const VIEWS: Readonly<Record<string, readonly string[]>> = {
    clock: ['day', 'world', 'countdown', 'analog', 'stacked', 'date', 'classic'],
    weather: ['now', 'figures', 'rain', 'wind', 'ranges', 'classic'],
    telemetry: ['panel', 'rings', 'cores', 'disks', 'net'],
    monitor: ['list', 'grid', 'latency'],
    docker: ['list', 'bars', 'grid'],
    proxmox: ['list', 'bars', 'grid'],
    notepad: ['plain', 'lined'],
    markdown: ['plain', 'lined'],
};
const OTHER_VIEWS = [...new Set(Object.values(VIEWS).flatMap(v => v.slice(1)))];

export const TINT_MIN = 6;
export const TINT_MAX = 40;
/** All of it would be no background at all, which is a choice of its own. */
export const ALPHA_MAX = 90;

/** An option some widgets have on by themselves: its owner says 'on' or 'off', and '' leaves it to the widget. */
export type Switch = '' | 'on' | 'off';

/** True is how it was written before it could be turned off. */
const switched = (v: unknown): Switch => (v === true || v === 'on' ? 'on' : v === 'off' ? 'off' : '');

export const PLAIN_LOOK: Readonly<Look> = {
    accent: '', second: '', bg: 'theme', bgColor: '#60a5fa', tint: 14,
    edge: '', width: 1, line: 'solid', corners: 'theme', text: 'normal',
    ink: '', pill: '', pillShape: '', pillColour: '', alpha: 0, shadow: '', density: '',
    figures: '', digits: '', chart: '', smooth: '', extremes: false, threshold: '', levels: false, view: '', limits: {}, colours: {},
};

/** One click each. They leave the size of the letters and what is drawn as they are: that is about reading, not about style. */
export const LOOK_PRESETS: Readonly<Record<string, Partial<Look>>> = {
    plain: {},
    tinted: { bg: 'tint', bgColor: '#60a5fa', accent: '#60a5fa', second: '#4ade80', edge: '#60a5fa' },
    solid: { bg: 'solid', bgColor: '#1f2937', width: 0, accent: '#facc15', second: '#9ca3af' },
    line: { line: 'side', width: 3, edge: '#4ade80', accent: '#4ade80', second: '#a78bfa', corners: 'square' },
    clean: { bg: 'none', width: 0 },
};

/** Paper for a note: the colours a sheet of it has, with the letters that read on it. */
export const NOTE_PRESETS: Readonly<Record<string, Partial<Look>>> = {
    yellow: { bg: 'solid', bgColor: '#f7dd72', edge: '#e3c450' },
    blue: { bg: 'solid', bgColor: '#bfdcf5', edge: '#9dc3e3' },
};

/** The one-click styles a widget offers: a note has its paper too. */
export const presetsOf = (widgetId: unknown): string[] =>
    [...Object.keys(LOOK_PRESETS), ...(widgetId === 'notepad' || widgetId === 'markdown' ? Object.keys(NOTE_PRESETS) : [])];

export const LOOK_COLOURS = ['#e8520e', '#f87171', '#fb923c', '#facc15', '#4ade80', '#2dd4bf', '#60a5fa', '#a78bfa', '#f472b6', '#9ca3af'];

/** Both are written into a style attribute, so nothing but a plain colour gets through. */
const hex = (value: unknown): string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '';
/** A border's colour has been stored in the shorter and longer forms too. */
const edgeHex = (value: unknown): string => typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value) && value !== '#333333' ? value : '';
const oneOf = <T extends string, O extends string = T>(value: unknown, all: readonly T[], otherwise: O): T | O => all.includes(value as T) ? value as T : otherwise;

/** The look kept in a widget's content, with anything unreadable in it left at the theme's. */
export function readLook(content: object | null | undefined): Look {
    const c = (content ?? {}) as Record<string, unknown>;
    const l = (c.look && typeof c.look === 'object' ? c.look : {}) as Record<string, unknown>;
    const tint = Number(l.tint);
    const alpha = Number(l.alpha);
    return {
        accent: hex(l.accent),
        second: hex(l.second),
        bg: oneOf(l.bg, ['theme', 'tint', 'solid', 'none'], 'theme'),
        bgColor: hex(l.bgColor) || PLAIN_LOOK.bgColor,
        tint: Number.isInteger(tint) && tint >= TINT_MIN && tint <= TINT_MAX ? tint : PLAIN_LOOK.tint,
        edge: edgeHex(c.borderColor),
        width: safeBorderWidth(c.borderWidth) ?? PLAIN_LOOK.width,
        line: oneOf(l.line, ['solid', 'dashed', 'side'], 'solid'),
        corners: oneOf(l.corners, ['square', 'theme', 'round'], 'theme'),
        text: oneOf(l.text, ['small', 'normal', 'large'], 'normal'),
        ink: hex(l.ink),
        pill: oneOf(l.pill, ['fill', 'bare', 'none'], ''),
        pillColour: hex(l.pillColour),
        pillShape: oneOf(l.pillShape, ['soft', 'square', 'text', 'tile'], ''),
        alpha: Number.isInteger(alpha) && alpha > 0 && alpha <= ALPHA_MAX ? alpha : 0,
        shadow: oneOf(l.shadow, ['none', 'strong'], ''),
        density: oneOf(l.density, ['tight', 'loose'], ''),
        figures: oneOf(l.figures, ['number', 'bar', 'ring', 'gauge', 'spark'], ''),
        digits: oneOf(l.digits, ['round', 'mono', 'thin'], ''),
        chart: oneOf(l.chart, ['line', 'area', 'bars', 'steps', 'dots', 'heat'], ''),
        smooth: switched(l.smooth),
        extremes: l.extremes === true,
        threshold: switched(l.threshold),
        levels: l.levels === true,
        view: oneOf(l.view, OTHER_VIEWS, ''),
        limits: readLimits(l.limits),
        colours: readColours(l.colours),
    };
}

/** At most this many figures keep limits of their own: no widget has more. */
const LIMITS_MAX = 32;

function readLimits(value: unknown): Record<string, Pair> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: Record<string, Pair> = {};
    for (const [key, pair] of Object.entries(value).slice(0, LIMITS_MAX)) {
        if (key.length <= 200 && validPair(pair)) out[key] = [pair[0], pair[1]];
    }
    return out;
}

function readColours(value: unknown): Record<string, string> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: Record<string, string> = {};
    for (const [key, colour] of Object.entries(value).slice(0, LIMITS_MAX)) {
        if (key.length <= 200 && hex(colour)) out[key] = hex(colour);
    }
    return out;
}

/** Puts a look into a widget's content: the border under its two names, the rest under `look` or not at all. */
export function writeLook(content: Record<string, unknown>, look: Look): void {
    content.borderColor = look.edge;
    content.borderWidth = look.width;
    const kept: Record<string, unknown> = {};
    for (const key of ['accent', 'second', 'bg', 'line', 'corners', 'text', 'ink', 'pill', 'pillShape', 'pillColour', 'alpha', 'shadow', 'density', 'figures', 'digits', 'chart', 'smooth', 'extremes', 'threshold', 'levels', 'view'] as const) {
        if (look[key] !== PLAIN_LOOK[key]) kept[key] = look[key];
    }
    if (Object.keys(look.limits).length) kept.limits = look.limits;
    if (Object.keys(look.colours).length) kept.colours = look.colours;
    if (look.bg === 'tint' || look.bg === 'solid') kept.bgColor = look.bgColor;
    if (look.bg === 'tint') kept.tint = look.tint;
    if (Object.keys(kept).length) content.look = kept; else delete content.look;
}

/** A saved style over a tile's look: all of it, but what the tile shows and what was chosen for its own figures. */
export const styledLook = (style: Look, now: Look): Look => ({ ...style, view: now.view, limits: now.limits, colours: now.colours });

/** A preset over the size of letters and the drawings there are. */
export const presetLook = (name: string, now: Look): Look => ({
    ...PLAIN_LOOK, ...(LOOK_PRESETS[name] ?? NOTE_PRESETS[name]), text: now.text, density: now.density, figures: now.figures, digits: now.digits, chart: now.chart,
    smooth: now.smooth, extremes: now.extremes, threshold: now.threshold, levels: now.levels, view: now.view, limits: now.limits, colours: now.colours,
});

/** Whether two looks draw the same: the colour of a background that is not shown does not count. */
export function sameLook(a: Look, b: Look): boolean {
    const drawn = (l: Look) => { const c: Record<string, unknown> = {}; writeLook(c, l); return JSON.stringify(c); };
    return drawn(a) === drawn(b);
}

/**
 * Which colours mean something to a widget: one with no figures has no use for them, and a note has a size of
 * letters of its own. The weather has a second colour where it draws rain.
 */
export function lookParts(widgetId: unknown, view = ''): { accent: boolean; second: boolean; text: boolean } {
    const note = widgetId === 'notepad' || widgetId === 'markdown';
    return { accent: !note, second: widgetId === 'service' || (widgetId === 'weather' && (view === '' || view === 'rain'))
        // Server Health draws its memory and what goes out in it.
        || widgetId === 'telemetry', text: !note };
}

const channels = (colour: string): number[] => [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));

/** Relative luminance, as WCAG defines it. */
function luminance(colour: string): number {
    const [r, g, b] = channels(colour).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Whether white reads better than the near-black of the light theme over a colour. */
export const takesLightInk = (colour: string): boolean => {
    const l = luminance(colour);
    return 1.05 / (l + 0.05) >= (l + 0.05) / (luminance('#0f172a') + 0.05);
};

/**
 * What is written over a plain colour, whatever the theme: the two themes' own words for it. The surface is the
 * colour too, so a menu of the widget opens on what its text was chosen for.
 */
const INK = {
    light: '--text-main: #ffffff; --text-dim: rgba(255, 255, 255, 0.74); --border: rgba(255, 255, 255, 0.18); --input-bg: rgba(0, 0, 0, 0.2); --bright: 100%;'
        + ' --success-color: #4ade80; --success-rgb: 74, 222, 128; --warning-color: #fb923c; --warning-rgb: 251, 146, 60; --danger-color: #f87171; --danger-rgb: 248, 113, 113;'
        + ' --success-text: #4ade80; --warning-text: #fb923c; --danger-text: #f87171;',
    dark: '--text-main: #0f172a; --text-dim: rgba(15, 23, 42, 0.74); --border: rgba(0, 0, 0, 0.14); --input-bg: rgba(255, 255, 255, 0.4); --bright: 70%;'
        + ' --success-color: #15803d; --success-rgb: 21, 128, 61; --warning-color: #c2410c; --warning-rgb: 194, 65, 12; --danger-color: #b91c1c; --danger-rgb: 185, 28, 28;'
        + ' --success-text: #15803d; --warning-text: #c2410c; --danger-text: #b91c1c;',
};

/**
 * Over a colour that is neither dark nor pale, an accent nobody chose for it is not read: there it is written as
 * the rest. The account's is not known here; a mid tone such as the product's own stands for it.
 */
const ACCENT_LUMINANCE = 0.22;
const hidesAccent = (ground: string): boolean => {
    const l = luminance(ground);
    return (Math.max(l, ACCENT_LUMINANCE) + 0.05) / (Math.min(l, ACCENT_LUMINANCE) + 0.05) < 3;
};

/** A pale colour is deepened on a light ground (`--bright`, the theme's), where as it is nobody would read it. */
export const legible = (colour: string): string => luminance(colour) > 0.3 ? `color-mix(in srgb, ${colour} var(--bright, 100%), black)` : colour;

/** What the background and the shadow come to, for a widget's tile and for an item alike. */
function groundOf(look: Look): string {
    if (look.bg === 'none') return 'transparent';
    const own = look.bg === 'tint' ? `color-mix(in srgb, ${look.bgColor} ${look.tint}%, var(--surface))`
        : look.bg === 'solid' ? look.bgColor : '';
    return look.alpha ? `color-mix(in srgb, ${own || 'var(--surface)'} ${100 - look.alpha}%, transparent)` : own;
}

/** A tile with no background casts no shadow, unless one was asked for. */
const shadowOf = (look: Look): string => look.shadow === 'strong' ? '0 14px 32px rgba(0, 0, 0, 0.45)'
    : look.shadow === 'none' || look.bg === 'none' ? '0 0 #0000' : '';

/** The name's colour, and what a filled one is filled with and written in. */
function pillOf(look: Look): string {
    const colour = look.pillColour ? legible(look.pillColour) : '';
    const fill = look.pillColour || look.accent;
    return [
        colour ? `--pill-ink: ${colour};` : '',
        look.pill === 'fill' && fill ? `--pill-fill: ${fill}; --pill-on: ${takesLightInk(fill) ? '#ffffff' : '#0f172a'};` : '',
    ].filter(Boolean).join(' ');
}

/** The words in a colour of their own; the quiet ones are a fainter shade of it. */
const wordsOf = (ink: string): string => ink ? `--text-main: ${ink}; --text-dim: color-mix(in srgb, ${ink} 72%, transparent);` : '';

/** What each theme puts behind a tile that lets the board through. */
const BEHIND = { light: '#f8fafc', dark: '#1b1716' };
const lightTheme = (): boolean => typeof document !== 'undefined' && !!document.documentElement?.classList?.contains('light-theme');

/**
 * The colour the words are chosen for, or '' where the theme's own read: a plain background that is mostly itself,
 * or one seen through enough to mix with the theme and still ask for the other ink.
 */
function inkGround(look: Look): string {
    if (look.bg !== 'solid') return '';
    if (look.alpha < 30) return look.bgColor;
    const light = lightTheme();
    const behind = channels(light ? BEHIND.light : BEHIND.dark);
    const seen = '#' + channels(look.bgColor)
        .map((v, i) => Math.round(v * (1 - look.alpha / 100) + behind[i] * (look.alpha / 100)).toString(16).padStart(2, '0')).join('');
    return takesLightInk(seen) === !light ? '' : seen;
}

const inkOver = (ground: string): string => `${INK[takesLightInk(ground) ? 'light' : 'dark']} --surface-solid: ${ground};`;

/** The tile's own variables: its ground, its edge and its corners. None while the board is being edited. */
export function tileStyle(look: Look, isEditing: boolean): string {
    if (isEditing) return '';
    const ground = groundOf(look);
    const shadow = shadowOf(look);
    return [
        look.edge ? `--edge: ${look.edge};` : '',
        `--edge-w: ${look.width}px;`,
        look.line === 'dashed' ? '--edge-style: dashed;' : '',
        ground ? `--tile-bg: ${ground};` : '',
        shadow ? `--card-shadow: ${shadow};` : '',
        look.corners === 'square' ? '--tile-r: 0px;' : look.corners === 'round' ? '--tile-r: 16px;' : '',
        pillOf(look),
    ].filter(Boolean).join(' ');
}

/**
 * What a bookmark or a section has on top of its border: its ground, the line of its edge, its corners, and the
 * colour and size of its name. Only what was chosen is written, so one nobody has touched is drawn by the sheet.
 * The border's colour and width are read by the board itself, as they always were.
 */
export function itemStyle(look: Look, isEditing: boolean): string {
    if (isEditing) return '';
    const bare = look.bg === 'none';
    const ground = groundOf(look);
    const shadow = shadowOf(look);
    // Over a colour of its own, the words take the ink that reads on it.
    const under = inkGround(look);
    const ink = under ? inkOver(under) : look.bg === 'tint' ? '--text-dim: color-mix(in srgb, var(--text-main) 74%, transparent);' : '';
    return [
        look.line === 'dashed' ? '--edge-style: dashed;' : '',
        ground ? `--tile-bg: ${ground};` : '',
        shadow ? `--item-shadow: ${shadow};` : '',
        bare ? '--tile-blur: none;' : '',
        look.corners === 'square' ? '--tile-r: 0px;' : look.corners === 'round' ? '--tile-r: 16px;' : '',
        ink,
        wordsOf(look.ink),
        // An item has one colour for its name; a style made on a widget brings the pill's, used when there is no other.
        pillOf(look.accent ? { ...look, pillColour: '' } : look),
        // One kept from before as the colour of its words is the colour of its name, and as full.
        look.accent || look.ink ? `--name: ${legible(look.accent || look.ink)};` : '',
        look.text !== 'normal' ? `--name-size: ${look.text === 'small' ? 0.9 : 1.15};` : '',
    ].filter(Boolean).join(' ');
}

/** The letters of a figure: the round one most widgets have, the one of fixed width, or a thin one. */
const DIGITS: Record<Exclude<Look['digits'], ''>, string> = {
    round: '--fig-font: var(--font-sans); --fig-weight: 600; --fig-spacing: -.02em;',
    mono: '--fig-font: var(--font-mono); --fig-weight: 500; --fig-spacing: -.04em;',
    thin: '--fig-font: var(--font-sans); --fig-weight: 200; --fig-spacing: -.03em;',
};

/**
 * The shape the name takes on the border, '' for the round one. A name inside the tile or hidden has none, and a
 * filled one cannot be its letters alone: there would be nothing to fill.
 */
function nameShape(look: Look): '' | 'soft' | 'square' | 'text' {
    if (look.pill === 'bare' || look.pill === 'none') return '';
    if (look.pillShape === 'tile') return look.corners === 'square' ? 'square' : look.corners === 'theme' ? 'soft' : '';
    return look.pillShape === 'text' && look.pill === 'fill' ? '' : look.pillShape;
}

/** What a tile's look says that no variable can: a border on the side a line starts from, and where the name goes. */
export function tileClass(look: Look, isEditing: boolean): string {
    if (isEditing) return '';
    const shape = nameShape(look);
    return `${look.line === 'side' ? ' edge-side' : ''}${look.pill ? ` pill-${look.pill}` : ''}${shape ? ` name-${shape}` : ''}`;
}

/**
 * What the widget inside is drawn with. Not on the tile: its edit and writing borders take the account's accent,
 * and its name sits on the theme's own surface.
 */
export function insideStyle(look: Look, isEditing: boolean, widgetId: unknown): string {
    const parts = lookParts(widgetId, look.view);
    const under = inkGround(look);
    const ink = isEditing ? '' : under ? inkOver(under) : look.bg === 'tint' ? '--text-dim: color-mix(in srgb, var(--text-main) 74%, transparent);' : '';
    const unseen = !isEditing && parts.accent && !look.accent && !!under && hidesAccent(under);
    return [
        ink,
        isEditing ? '' : wordsOf(look.ink),
        unseen ? `--accent: var(--text-main); --accent-rgb: ${takesLightInk(under) ? '255, 255, 255' : '15, 23, 42'};` : '',
        parts.accent && look.accent ? `--accent: ${legible(look.accent)}; --accent-rgb: ${channels(look.accent).join(', ')};` : '',
        // The accent as words is worked out for the theme's cards: over another ground, or with an accent of its own, it is the accent here.
        (!isEditing && under) || (parts.accent && look.accent) ? '--accent-text: var(--accent);' : '',
        // The figures of an API are all alike: a main colour chosen for them reaches every one.
        widgetId === 'api' && look.accent ? `--fig-ink: ${legible(look.accent)};` : '',
        parts.second && look.second ? `--second: ${legible(look.second)};` : '',
        parts.text && look.text !== 'normal' ? `--fs: ${look.text === 'small' ? 0.9 : 1.15};` : '',
        parts.text && look.digits ? DIGITS[look.digits] : '',
        look.density ? `--air: ${look.density === 'tight' ? 0.4 : 1.5};` : '',
    ].filter(Boolean).join(' ');
}
