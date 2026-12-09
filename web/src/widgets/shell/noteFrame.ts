import { escapeHtml as esc } from '../../services/escape';
import { CONTROLS_CSS } from './controls';

/**
 * The frame the two editors share, the notepad and Markdown: what their tile has room for, the foot that says
 * what state the text is in, how the text reads, and what their settings can choose.
 *
 * The text, its saving and its guard against overwriting another device's note are the editors' own and are
 * not here. This only decides what is drawn around them, so it is pure and a test can look at the answers.
 */

/* ------------------------------------------------------------------ the size */

/** The tile in pixels, and in the board's columns and rows; those are 0 away from a board. */
export interface NoteSize { width: number; height: number; cols: number; rows: number }

/** Away from a board, a tile under this many pixels high is one row. */
export const NOTE_FOOT_MIN_HEIGHT = 150;
/** On a narrow board even two rows can be this low: the foot would leave no text. */
export const NOTE_FOOT_LOWEST = 110;

/** A tile one row high has no foot: its lock button floats over the corner instead. */
export function noteRows({ height, rows }: NoteSize): 1 | 2 {
    if (rows > 0) return rows >= 2 && height >= NOTE_FOOT_LOWEST ? 2 : 1;
    return height < NOTE_FOOT_MIN_HEIGHT ? 1 : 2;
}

/** What the toolbar shows in its row: the four everyday tools, the usual ones, or all of them. */
export type NoteTier = 'compact' | 'essential' | 'full';

/** Under this many pixels wide the toolbar keeps only the everyday tools; the rest wait in the "More" menu. */
export const NOTE_ESSENTIAL_MIN_WIDTH = 430;
/** From this width every tool fits in one row. */
export const NOTE_FULL_MIN_WIDTH = 670;

export function noteTier(width: number): NoteTier {
    if (width < NOTE_ESSENTIAL_MIN_WIDTH) return 'compact';
    return width < NOTE_FULL_MIN_WIDTH ? 'essential' : 'full';
}

/** The tiers a tool is shown in, from the smallest: `c` is always there, `e` from essential, `f` only in full. */
export type ToolTier = 'c' | 'e' | 'f';

export function toolShown(tool: ToolTier, tier: NoteTier): boolean {
    if (tool === 'c') return true;
    if (tool === 'e') return tier !== 'compact';
    return tier === 'full';
}

/** From this many columns an open Markdown shows its source and its preview side by side... */
export const NOTE_SPLIT_COLS = 5;
/** ...unless the board is so narrow that neither could be read. */
export const NOTE_SPLIT_MIN_WIDTH = 440;

export function noteSplits(s: NoteSize): boolean {
    return (s.cols === 0 || s.cols >= NOTE_SPLIT_COLS) && s.width >= NOTE_SPLIT_MIN_WIDTH && noteRows(s) === 2;
}

/** Under this width the short toolbar needs its buttons closer together to stay in one row. */
export const NOTE_TIGHT_WIDTH = 190;

/* -------------------------------------------------------------- the settings */

/** The letter sizes a note offers, and what an unknown or missing value means: the usual one. */
export const NOTE_FONT_SIZES = ['small', 'medium', 'large'] as const;
export type NoteFontSize = (typeof NOTE_FONT_SIZES)[number];
export function noteFontSize(v: unknown): NoteFontSize {
    return NOTE_FONT_SIZES.find((s) => s === v) ?? 'medium';
}

/** How much of the toolbar a note shows: what its width allows, always the short one, every tool, or none. */
export const NOTE_TOOLBARS = ['auto', 'compact', 'full', 'hidden'] as const;
export type NoteToolbar = (typeof NOTE_TOOLBARS)[number];

/**
 * The toolbar a note has. Before it was a setting, folding it was remembered by each browser: a note that
 * has not been given one since keeps the way this browser left it.
 */
export function noteToolbar(v: unknown, folded = false): NoteToolbar {
    return NOTE_TOOLBARS.find((s) => s === v) ?? (folded ? 'hidden' : 'auto');
}

export function noteToolbarTier(mode: NoteToolbar, byWidth: NoteTier): NoteTier {
    if (mode === 'compact') return 'compact';
    if (mode === 'full') return 'full';
    return byWidth;
}

/** Whether this browser folded the toolbar of a note, back when that was how it was hidden. */
export function toolbarFolded(itemId: number): boolean {
    try {
        return localStorage.getItem(`lb-notepad-dock-${itemId}`) === 'minimized';
    } catch {
        return false;
    }
}

/** What each editor can show or hide, in the order its settings offer it. Everything is shown until it is turned off. */
export const NOTE_PARTS = {
    notepad: ['foot', 'tasks', 'fade'],
    markdown: ['foot', 'split', 'mono', 'fade'],
} as const;
export type NotePart = (typeof NOTE_PARTS)[keyof typeof NOTE_PARTS][number];

export function noteShows(content: unknown, part: NotePart): boolean {
    const show = (content as { show?: Record<string, unknown> } | null)?.show;
    return show?.[part] !== false;
}

/* ------------------------------------------------------------------ the foot */

export interface NoteFoot {
    locked: boolean;
    /** Open, with changes not yet stored. */
    dirty: boolean;
    /** The last save did not go through, and nothing was typed since. */
    failed: boolean;
    /** When the text was last saved, in epoch milliseconds; 0 for a note saved before that was kept. */
    savedAt: number;
    now: number;
    mayWrite: boolean;
    tasks?: { done: number; total: number };
    /** Markdown while it is open: what the switch leads to. Absent when there is nothing to switch. */
    view?: 'preview' | 'source';
    /** How the save keys are written here: ⌘S or Ctrl+S. */
    keys: string;
}

export interface NoteWords {
    t: (key: string, params?: Record<string, string>) => string;
    /** A length of time in its largest unit. */
    span: (seconds: number) => string;
}

/** How much the foot says, from everything to the least. The editor takes the first that fits its tile. */
export const FOOT_LEVELS = ['full', 'keys', 'words', 'icons', 'least'] as const;
export type FootLevel = (typeof FOOT_LEVELS)[number];

/** A save this recent is the news: the foot says "Saved" where it has no room to say when. */
const JUST_SAVED_MS = 60_000;

const ICON = {
    lock: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg>',
    unlock: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 5.8-1"/></svg>',
    preview: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8z"/><circle cx="8" cy="8" r="2"/></svg>',
    source: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5.5 4 1.5 8l4 4M10.5 4l4 4-4 4"/></svg>',
    retry: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.7-4"/><path d="M13.5 1.5V4.5H10.5"/></svg>',
    save: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.5 8.5 6 12l7.5-8"/></svg>',
} as const;

/** What the foot says on its leading side: the state, and the tone of its dot. */
export function noteState(s: NoteFoot, level: FootLevel, w: NoteWords): { text: string; tone: '' | 'ok' | 'un'; bad: boolean } {
    const full = level === 'full';
    if (!s.locked && s.failed) return { text: w.t('widget.note.state_failed'), tone: 'un', bad: true };
    if (!s.locked && s.dirty) {
        const text = w.t('widget.note.state_unsaved');
        return { text: full ? `${text} · ${w.t('widget.note.save_hint', { keys: s.keys })}` : text, tone: 'un', bad: false };
    }
    const base = w.t(s.locked ? 'widget.note.state_locked' : 'widget.note.state_editing');
    const tone = s.savedAt > 0 || !s.locked ? 'ok' : '';
    if (s.savedAt <= 0) return { text: base, tone, bad: false };
    // Negative when another device's clock runs ahead of this one's: that reads as just now.
    const ago = (s.now - s.savedAt) / 1000;
    if (full) {
        const when = ago < 60 ? w.t('widget.service.just_now') : w.t('widget.service.ago', { time: w.span(ago) });
        return { text: `${base} · ${w.t('widget.note.saved_when', { when })}`, tone, bad: false };
    }
    return { text: ago * 1000 < JUST_SAVED_MS ? w.t('widget.note.state_saved') : base, tone, bad: false };
}

function button(act: string, label: string, o: { icon?: string; only?: boolean; accent?: boolean; keys?: string; title?: string }): string {
    const title = o.title ?? (o.only ? label : '');
    return `<button type="button" class="act${o.accent ? ' acc' : ''}${o.only ? ' ico' : ''}" data-act="${act}"`
        + `${title ? ` title="${esc(title)}"` : ''}${o.only ? ` aria-label="${esc(label)}"` : ''}>`
        + `${o.icon ?? ''}${o.only ? '' : esc(label)}${o.keys ? ` <span dir="ltr">${esc(o.keys)}</span>` : ''}</button>`;
}

/** The inside of the foot. Reading: the state, the count of tasks and the way in. Writing: the state, Save and the way out. */
export function noteFootHtml(s: NoteFoot, level: FootLevel, w: NoteWords): string {
    const state = noteState(s, level, w);
    const only = level === 'icons' || level === 'least';
    const out = [
        `<span class="dot ${state.tone || 'off'}"></span>`,
        `<span class="st${state.bad ? ' bad' : ''}" role="status">${esc(state.text)}</span><span class="sp"></span>`,
    ];
    if (s.locked && s.tasks && s.tasks.total > 0) {
        const n = { done: String(s.tasks.done), total: String(s.tasks.total) };
        out.push(`<span class="nt">${esc(level === 'least' ? `${n.done}/${n.total}` : w.t('widget.note.tasks', n))}</span>`);
    }
    if (!s.locked && s.view) {
        out.push(button('view', w.t(s.view === 'preview' ? 'widget.markdown.show_preview' : 'widget.markdown.show_source'), { icon: only ? ICON[s.view] : '', only }));
    }
    if (!s.mayWrite) return out.join('');
    if (!s.locked && s.dirty) {
        const least = level === 'least';
        const keys = level === 'full' || level === 'keys' ? s.keys : '';
        out.push(s.failed
            ? button('save', w.t('general.retry'), { accent: true, only: least, icon: least ? ICON.retry : '' })
            : button('save', w.t('widget.note.save'), { accent: true, only: least, icon: least ? ICON.save : '', keys, title: least ? `${w.t('widget.note.save')} (${s.keys})` : s.keys }));
    }
    out.push(s.locked
        ? button('lock', w.t('widget.note.unlock'), { icon: ICON.lock, only })
        : button('lock', w.t('widget.note.lock'), { icon: ICON.unlock, only }));
    return out.join('');
}

/** How the save keys are written on this device. */
export function saveKeys(platform = typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent): string {
    return /mac|iphone|ipad/i.test(platform) ? '⌘S' : 'Ctrl+S';
}

/**
 * Writes the foot, with as much as its width takes: the first level whose words are not cut. Drawn again only
 * when it says something else, and the button that had the keyboard's focus keeps it.
 */
export function drawNoteFoot(foot: HTMLElement | null, s: NoteFoot, w: NoteWords): void {
    if (!foot) return;
    const focused = (foot.getRootNode?.() as ShadowRoot | undefined)?.activeElement as HTMLElement | null | undefined;
    const act = focused && foot.contains(focused) ? focused.dataset.act : undefined;
    for (const level of FOOT_LEVELS) {
        const html = noteFootHtml(s, level, w);
        if (foot.dataset.html !== html) {
            foot.innerHTML = html;
            foot.dataset.html = html;
        }
        const text = foot.querySelector('.st') as HTMLElement | null;
        if (!text || (text.scrollWidth <= text.clientWidth && foot.scrollWidth <= foot.clientWidth)) break;
    }
    if (act) (foot.querySelector(`[data-act="${act}"]`) as HTMLElement | null)?.focus({ preventScroll: true });
}

/* --------------------------------------------------------------- the preview */

/**
 * The parser turns every end of line into a line break, so a block followed by a blank line was drawn with its
 * own margin and two empty lines under it. Next to a block the break goes: the block's margin is the space.
 */
export function tightBlocks(html: string): string {
    return html
        .replace(/(<\/(?:h[1-6]|ul|ol|blockquote|pre|div)>|<hr ?\/?>)(?:\s*<br ?\/?>)+/gi, '$1')
        .replace(/(?:<br ?\/?>\s*)+(?=<(?:h[1-6]|ul|ol|blockquote|pre|div|hr)[ >/])/gi, '');
}

/* ------------------------------------------------------------------ the tile */

/**
 * Keeps on the host what its tile has room for as it changes size, so the stylesheet can answer: `data-rows`,
 * `data-tier`, `data-wide` and `data-tight`. Returns what stops it. A page with no ResizeObserver (a test) keeps the first answer.
 */
export function watchNoteSize(host: HTMLElement, onChange?: () => void): () => void {
    const apply = (width: number, height: number) => {
        const style = (host.closest?.('.bookmark-grid__card') as HTMLElement | null | undefined)?.style;
        const size = { width, height, cols: Number(style?.getPropertyValue('--w')) || 0, rows: Number(style?.getPropertyValue('--h')) || 0 };
        host.setAttribute('data-rows', String(noteRows(size)));
        host.setAttribute('data-tier', noteTier(width));
        host.toggleAttribute('data-wide', noteSplits(size));
        host.toggleAttribute('data-tight', width < NOTE_TIGHT_WIDTH);
        onChange?.();
    };
    const box = host.getBoundingClientRect();
    apply(box.width, box.height);
    if (typeof ResizeObserver === 'undefined') return () => {};
    const ro = new ResizeObserver((entries) => {
        const r = entries[0]?.contentRect;
        if (r) apply(r.width, r.height);
    });
    ro.observe(host);
    return () => ro.disconnect();
}

/** The frame's own rules, over the foot, buttons and menus every widget shares. Both editors adopt it in their stylesheet. */
export const NOTE_FRAME_CSS = `
:host {
    --ok: var(--success-color); --ok-rgb: var(--success-rgb);
    --warn: var(--warning-color); --warn-rgb: var(--warning-rgb);
    --danger: var(--danger-color);
    --note-fs: 13px;
}
:host([data-font="small"]) { --note-fs: 12px; }
:host([data-font="large"]) { --note-fs: 15px; }
${CONTROLS_CSS}
.foot { flex: none; min-height: 37px; border-radius: 0 0 var(--radius) var(--radius); }
.foot .act + .act { margin-inline-start: -2px; }
.foot .st.bad { color: var(--danger); }
.foot .nt { opacity: .7; flex: none; }
.dot.un { background: var(--warn); box-shadow: 0 0 0 3px rgba(var(--warn-rgb), .18); }
.dot.off { background: var(--text-dim); box-shadow: none; }
/* The foot is there from two rows up, unless the settings take it away. Where it is, nothing floats over the text. */
:host(:not([data-rows="2"])) .foot, :host([data-nofoot]) .foot { display: none; }
:host([data-rows="2"]:not([data-nofoot])) .float-lock { display: none !important; }
/* While the board is being arranged a click on a tile moves it: the way into the text waits. */
:host([data-editing="true"]) .foot [data-act="lock"] { display: none; }
:host([data-more]) .fade-box {
    -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 34px), transparent);
    mask-image: linear-gradient(to bottom, #000 calc(100% - 34px), transparent);
}

/* How a note reads, written in place or drawn from its Markdown: one scale for both. */
.prose { font-family: var(--font-sans); font-size: var(--note-fs); line-height: 1.6; color: var(--text-main); overflow-wrap: anywhere; }
.prose > :first-child { margin-top: 0 !important; }
.prose > :last-child { margin-bottom: 0; }
.prose h1 { font-size: 1.46em; font-weight: 700; line-height: 1.2; letter-spacing: 0; margin: .6em 0 .25em; color: var(--text-main); }
.prose h2 { font-size: 1.15em; font-weight: 600; line-height: 1.35; margin: .5em 0 .2em; color: var(--text-main); }
.prose h3 { font-size: 1.04em; font-weight: 600; line-height: 1.35; margin: .45em 0 .2em; color: var(--text-main); }
:host([data-rows="1"]) .prose h1 { font-size: 1.12em; }
.prose p { margin: .25em 0; }
.prose ul, .prose ol { margin: .25em 0; padding-inline-start: 1.5em; color: var(--text-dim); }
.prose li { margin: 0 0 .1em; color: var(--text-main); }
.prose blockquote { margin: .5em 0; padding: .3em .9em; border-inline-start: 3px solid var(--accent); background: rgba(var(--accent-rgb), .06); color: var(--text-dim); border-radius: 0; }
.prose code { font-family: var(--font-mono); font-size: .92em; background: var(--input-bg, rgba(128, 128, 128, .15)); padding: 1px 5px; border-radius: 4px; }
.prose pre { margin: .5em 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--input-bg, rgba(128, 128, 128, .15)); font-family: var(--font-mono); font-size: .92em; line-height: 1.5; overflow-x: auto; }
.prose pre code { background: none; padding: 0; font-size: 1em; }
.prose a { color: var(--accent); }
.prose hr { border: 0; border-top: 1px solid var(--border); margin: .8em 0; }
.prose img { max-width: 100%; height: auto; border-radius: 8px; margin: 4px 0; }

.checklist-item input { margin: 0; }
/* One box for every task, the one the settings of the board use: filled with the accent, ringed inside. */
.checkbox-char, .checklist-item input {
    -webkit-appearance: none; appearance: none; box-sizing: border-box; flex: none; width: 1em; height: 1em;
    border: 1px solid var(--text-dim); border-radius: 4px; background: transparent;
}
.checkbox-char.checked, .checklist-item input:checked { background: var(--accent); border-color: var(--accent); box-shadow: inset 0 0 0 3px var(--surface-solid); }
.prose :is(div, p, li):has(> .checkbox-char.checked):not(:has(> .checkbox-char:not(.checked))), .checklist-item:has(input:checked) { color: var(--text-dim); text-decoration: line-through; }
`;
