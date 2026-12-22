import { CONTROLS_CSS } from './controls';

/**
 * The frame the two editors share, the notepad and Markdown: what their tile has room for, what their lock says
 * of the text, how it reads, and what their settings can choose. The tile is for the text: nothing here takes a
 * line of it.
 *
 * The text, its saving and its guard against overwriting another device's note are the editors' own and are
 * not here. This only decides what is drawn around them, so it is pure and a test can look at the answers.
 */

/* ------------------------------------------------------------------ the size */

/** The tile in pixels, and in the board's columns and rows; those are 0 away from a board. */
export interface NoteSize { width: number; height: number; cols: number; rows: number }

/** Away from a board, a tile under this many pixels high is one row. */
export const NOTE_TWO_ROWS_HEIGHT = 150;

export function noteRows({ height, rows }: NoteSize): 1 | 2 {
    if (rows > 0) return rows >= 2 ? 2 : 1;
    return height < NOTE_TWO_ROWS_HEIGHT ? 1 : 2;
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

/** What a Markdown can turn off, in the order its settings offer it. Everything is on until then. */
export const MARKDOWN_PARTS = ['split', 'mono'] as const;

export function noteShows(content: unknown, part: (typeof MARKDOWN_PARTS)[number]): boolean {
    const show = (content as { show?: Record<string, unknown> } | null)?.show;
    return show?.[part] !== false;
}

/* ------------------------------------------------------------------ the lock */

export interface NoteState {
    locked: boolean;
    /** Open, with changes not yet stored. */
    dirty: boolean;
    /** The last save did not go through, and nothing was typed since. */
    failed: boolean;
}

/**
 * The lock is all the frame a note has, so it is also where its state is told: a dot on it while there is
 * something to save, red when saving failed, and in its tooltip what that means and the keys that save.
 */
export function markLock(button: HTMLElement | null, s: NoteState, t: (key: string, params?: Record<string, string>) => string): void {
    if (!button) return;
    const pending = !s.locked && (s.failed || s.dirty);
    const action = t(s.locked ? 'widget.notepad.tool.unlock' : 'widget.notepad.tool.lock');
    const title = pending
        ? `${t(s.failed ? 'widget.note.state_failed' : 'widget.note.state_unsaved')} · ${t('widget.note.save_hint', { keys: saveKeys() })}`
        : action;
    button.title = title;
    button.setAttribute('aria-label', pending ? `${action}. ${title}` : action);
    button.classList.toggle('locked', s.locked);
    button.classList.toggle('unsaved', pending && !s.failed);
    button.classList.toggle('failed', pending && s.failed);
}

/** How the save keys are written on this device. */
export function saveKeys(platform = typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent): string {
    return /mac|iphone|ipad/i.test(platform) ? '⌘S' : 'Ctrl+S';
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

/** The frame's own rules, over the buttons and menus every widget shares. Both editors adopt it in their stylesheet. */
export const NOTE_FRAME_CSS = `
:host {
    --note-fs: 13px;
}
:host([data-font="small"]) { --note-fs: 12px; }
:host([data-font="large"]) { --note-fs: 15px; }
${CONTROLS_CSS}
/* One lock, an icon, in the same corner at every size. It comes with the pointer and stays while the note is open. */
.note-corner { position: absolute; top: max(8px, var(--note-top, 0px)); inset-inline-end: 14px; z-index: 10; display: flex; gap: 6px; opacity: 0; transition: opacity .2s ease; }
:host(:hover) .note-corner, :host([writing]) .note-corner, .note-corner:focus-within { opacity: 1; }
/* Open, the text goes round the corner's buttons instead of under them. (A textarea cannot.) */
:host([writing]) :is(.editor-container.fade-box, .preview)::before { content: ""; float: inline-end; width: 44px; height: 34px; }
:host([writing]:not([data-view="split"])) .preview::before { width: 72px; }
/* While the board is being arranged a click on a tile moves it: the way into the text waits. */
:host([data-editing="true"]) :is(.note-corner, .note-copy) { display: none; }
.note-btn {
    position: relative; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0;
    border: 1px solid var(--border); border-radius: var(--radius-pill); background: var(--surface-solid); color: var(--text-dim); cursor: pointer; transition: color .2s, border-color .2s;
}
.note-btn svg { width: 14px; height: 14px; }
.note-btn:hover { color: var(--text-main); border-color: rgba(var(--accent-rgb), .5); }
.note-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.note-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
.note-btn.lock:not(.locked) { color: var(--danger-color); border-color: var(--danger-color); }
.note-btn:is(.unsaved, .failed)::after {
    content: ""; position: absolute; top: -4px; inset-inline-end: -4px; width: 8px; height: 8px; border-radius: 50%;
    background: var(--warning-color); box-shadow: 0 0 0 2px var(--surface-solid);
}
.note-btn.failed::after { background: var(--danger-color); }
/* The one that copies a block of code, over the block that is pointed at. */
.note-copy { position: absolute; z-index: 9; width: 24px; height: 24px; opacity: 0; visibility: hidden; transition: opacity .15s, color .2s, border-color .2s; }
/* With a block to copy it can be reached with Tab, unseen until then. */
:where(.prose:has(pre), :has(.prose pre)) ~ .note-copy { visibility: visible; pointer-events: none; }
.note-copy.on { opacity: 1; visibility: visible; pointer-events: auto; }
.note-btn.note-copy.done { color: var(--success-color); }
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
.prose code { font-family: var(--font-mono); font-size: .92em; background: var(--input-bg, rgba(128, 128, 128, .15)); padding: 1px 5px; border-radius: var(--radius-detail); }
.prose pre { margin: .5em 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--input-bg, rgba(128, 128, 128, .15)); font-family: var(--font-mono); font-size: .92em; line-height: 1.5; overflow-x: auto; }
.prose pre code { background: none; padding: 0; font-size: 1em; }
.prose a { color: var(--accent-text); }
.prose hr { border: 0; border-top: 1px solid var(--border); margin: .8em 0; }
.prose img { max-width: 100%; height: auto; border-radius: var(--radius); margin: 4px 0; }

/* Ruled paper: a line under each line of text, so every block keeps to one rhythm, a heading taking two. */
:host([data-lined]) { --rule: calc(var(--note-fs) * 1.6); }
:host([data-lined]) :is(.prose, textarea.editor) {
    background-image: repeating-linear-gradient(to bottom, transparent 0 calc(var(--rule) - 1px), var(--border) calc(var(--rule) - 1px) var(--rule)) !important;
    background-attachment: local !important;
    background-origin: content-box !important;
}
:host([data-lined]) textarea.editor, :host([data-lined]) .prose :is(p, ul, ol, li, blockquote, pre, h3, div) { margin-block: 0 !important; line-height: var(--rule); }
:host([data-lined]) .prose :is(h1, h2) { margin-block: 0 !important; line-height: calc(var(--rule) * 2); }
:host([data-lined]) .prose :is(blockquote, pre) { padding-block: 0; border-block-width: 0; }
:host([data-lined]) .prose hr { margin: calc(var(--rule) / 2 - .5px) 0; }

/* A task's box is the one every ticked thing has, at the size of the letter. */
:host { --tick: 1em; }
.checklist-item input { cursor: default; }
.prose :is(div, p, li):has(> .checkbox-char.checked):not(:has(> .checkbox-char:not(.checked))), .checklist-item:has(input:checked) { color: var(--text-dim); text-decoration: line-through; }
`;
