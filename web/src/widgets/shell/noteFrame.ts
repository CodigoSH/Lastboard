/**
 * The frame the two editors share, the notepad and Markdown: how much room the tile has, and the foot that
 * says what state the text is in.
 *
 * The text, its saving and its guard against overwriting another device's note are the editors' own and are
 * not here. This only decides what is drawn around them, so it is pure and a test can look at the answers.
 */

/** A tile one row high has no room for a foot: its lock button floats over the corner instead. */
export const NOTE_FOOT_MIN_HEIGHT = 150;

/** What fits in the toolbar's row: the four everyday tools, the usual ones, or all of them. */
export type NoteTier = 'compact' | 'essential' | 'full';

/** Under this many pixels wide the toolbar keeps only the everyday tools; the rest wait in the "More" menu. */
export const NOTE_ESSENTIAL_MIN_WIDTH = 400;
/** From this width every tool fits in one row: measured, they need 675 pixels and wrap to a second row below that. */
export const NOTE_FULL_MIN_WIDTH = 680;

export function noteRows(height: number): 1 | 2 {
    return height < NOTE_FOOT_MIN_HEIGHT ? 1 : 2;
}

/** The letter sizes a note offers, and what an unknown or missing value means: the usual one. */
export const NOTE_FONT_SIZES = ['small', 'medium', 'large'] as const;
export type NoteFontSize = (typeof NOTE_FONT_SIZES)[number];
export function noteFontSize(v: unknown): NoteFontSize {
    return NOTE_FONT_SIZES.find((s) => s === v) ?? 'medium';
}

/** How much of the toolbar a note shows: what its width allows, or always the short one or the whole one. */
export const NOTE_TOOLBARS = ['auto', 'compact', 'full'] as const;
export type NoteToolbar = (typeof NOTE_TOOLBARS)[number];
export function noteToolbar(v: unknown): NoteToolbar {
    return NOTE_TOOLBARS.find((s) => s === v) ?? 'auto';
}
export function noteToolbarTier(mode: NoteToolbar, byWidth: NoteTier): NoteTier {
    if (mode === 'compact') return 'compact';
    if (mode === 'full') return 'full';
    return byWidth;
}

/** From this width, with the foot, an open Markdown shows its source and its preview side by side. */
export const NOTE_SPLIT_MIN_WIDTH = 560;
export function noteSplits(width: number, height: number): boolean {
    return width >= NOTE_SPLIT_MIN_WIDTH && noteRows(height) === 2;
}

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

export interface NoteState {
    locked: boolean;
    dirty: boolean;
}

export interface NoteStateLabel {
    /** The i18n key of what the foot says. */
    key: 'widget.note.state_locked' | 'widget.note.state_editing' | 'widget.note.state_unsaved';
    /** The colour of the dot: nothing for locked, green for open and saved, amber for unsaved. */
    tone: '' | 'ok' | 'un';
}

/** A note that is open with edits not stored is the only one that asks to be saved. */
export function noteStateLabel(s: NoteState): NoteStateLabel {
    if (s.locked) return { key: 'widget.note.state_locked', tone: '' };
    if (s.dirty) return { key: 'widget.note.state_unsaved', tone: 'un' };
    return { key: 'widget.note.state_editing', tone: 'ok' };
}

export interface NoteFooterState extends NoteState {
    /** May this account write? Without it the foot only reads. */
    mayWrite: boolean;
    /** Ticked and total boxes of a checklist; the foot says nothing when there are none. */
    tasks?: { done: number; total: number };
}

type Translate = (key: string, params?: Record<string, string>) => string;

/** What lives on the foot, with no state in it: {@link applyNoteFooter} fills it in. */
export function noteFooterHTML(t: Translate, withPreview: boolean): string {
    return `<div class="note-foot" id="note-foot">
        <span class="nf-dot" id="nf-dot"></span><span class="nf-state" id="nf-state"></span>
        <span class="nf-tasks" id="nf-tasks" hidden></span>
        <span class="nf-sp"></span>
        ${withPreview ? '<button class="nf-btn" id="nf-preview" type="button" hidden></button>' : ''}
        <button class="nf-btn nf-save" id="nf-save" type="button" hidden>${t('widget.note.save')}</button>
        <button class="nf-btn nf-lock" id="nf-lock" type="button" hidden></button>
    </div>`;
}

/** The part of a shadow root the foot is written into. */
export interface FooterRoot {
    getElementById(id: string): HTMLElement | null;
}

export function applyNoteFooter(root: FooterRoot, s: NoteFooterState, t: Translate): void {
    const label = noteStateLabel(s);
    const dot = root.getElementById('nf-dot');
    if (dot) dot.className = `nf-dot${label.tone ? ' ' + label.tone : ''}`;
    const state = root.getElementById('nf-state');
    if (state) state.textContent = t(label.key);
    const tasks = root.getElementById('nf-tasks');
    if (tasks) {
        const has = !!s.tasks && s.tasks.total > 0;
        tasks.hidden = !has;
        tasks.textContent = has ? t('widget.note.tasks', { done: String(s.tasks!.done), total: String(s.tasks!.total) }) : '';
    }
    const save = root.getElementById('nf-save');
    if (save) save.hidden = s.locked || !s.mayWrite || !s.dirty;
    const lock = root.getElementById('nf-lock');
    if (lock) lock.hidden = !s.mayWrite;
}

/**
 * Keeps `data-rows` and `data-tier` on the host as its tile changes size, so the stylesheet can answer.
 * Returns what stops it. A page with no ResizeObserver (a test) keeps the first answer.
 */
export function watchNoteSize(host: HTMLElement, onChange?: () => void, mode: () => NoteToolbar = () => 'auto'): () => void {
    const apply = (w: number, h: number) => {
        host.setAttribute('data-rows', String(noteRows(h)));
        host.setAttribute('data-tier', noteToolbarTier(mode(), noteTier(w)));
        host.toggleAttribute('data-wide', noteSplits(w, h));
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

/** The foot and the rules that follow the tile's size. Both editors adopt it inside their own stylesheet. */
export const NOTE_FRAME_CSS = `
.note-foot {
    display: none;
    flex: none;
    align-items: center;
    gap: 8px;
    min-height: 30px;
    padding-block: 4px;
    padding-inline: 12px 8px;
    border-top: 1px solid var(--lb-border, rgba(255,255,255,0.08));
    font: 400 10.5px/1 'JetBrains Mono', 'Fira Code', ui-monospace, monospace;
    color: var(--lb-text-dim);
    white-space: nowrap;
    overflow: hidden;
}
:host([data-rows="2"]) .note-foot { display: flex; }
.nf-sp { flex: 1; }
.nf-state { overflow: hidden; text-overflow: ellipsis; }
.nf-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--lb-text-dim); }
.nf-dot.ok { background: #4ade80; box-shadow: 0 0 0 3px rgba(74,222,128,0.15); }
.nf-dot.un { background: #fb923c; box-shadow: 0 0 0 3px rgba(251,146,60,0.18); }
.nf-tasks { opacity: 0.8; }
.nf-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    height: 22px; min-width: 22px; padding: 0 8px; flex: none;
    border: 1px solid rgba(255,255,255,0.12); border-radius: 6px;
    background: transparent; color: var(--lb-text, #fff); cursor: pointer;
    font: 500 10.5px/1 'Inter', system-ui, sans-serif; letter-spacing: 0.04em; text-transform: uppercase;
}
.nf-btn[hidden] { display: none; }
.nf-btn:hover { background: rgba(255,255,255,0.08); }
.nf-btn svg { width: 12px; height: 12px; }
.nf-save { color: var(--lb-accent); border-color: var(--lb-accent); }
.nf-lock { padding: 0 6px; color: var(--lb-text-dim); }
:host(:not([writing])) .nf-lock { background: rgba(0,0,0,0.2); }
:host([writing]) .nf-lock { color: #ff453a; background: rgba(255,69,58,0.15); border-color: rgba(255,69,58,0.3); }
:host([data-editing="true"]) .nf-lock { display: none; }
/* Where the foot is, the lock button that floats over the corner is not needed. */
:host([data-rows="2"]) .top-lock-btn, :host([data-rows="2"]) .header-actions { display: none !important; }
/* More text below than the tile shows: the last lines fade out. */
:host([data-more]) .fade-box { -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent); }
`;
