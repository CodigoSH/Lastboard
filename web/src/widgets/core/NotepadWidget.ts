/**
 * NotepadWidget
 *
 * "Unified & Dynamic"
 * - Unified Icon System (Consistent 2px Stroke, Round Caps)
 * - Auto-Checklist Logic (Enter -> New Checkbox)
 * - Dynamic Spacing (40px Padding)
 */

import { dashboardStore } from '../../store/dashboardStore';
import { GuardedNote, storedNoteText } from './notepadSync';
import { boardNoteIO } from './boardNoteIO';
import { noteDrafts, type NoteDraft } from './noteDrafts';
import { saveErrorMessage } from '../../services/saveError';
import { adoptSharedStyles } from '../../services/sharedStyles';
import { i18n } from '../../services/i18n';
import { accessAllows } from '../../services/access';
import { userStore } from '../../store/userStore';
import { WidgetContentHelper } from '../../services/widgetContentHelper';
import { notepadSanitizer } from '../../services/htmlSanitizer';
import { escapeHtml } from '../../services/escape';
import { isEnter } from '../../services/imeKeys';
import {
    drawNoteFoot, noteFontSize, NOTE_FRAME_CSS, noteShows, noteToolbar, noteToolbarTier, saveKeys, toolbarFolded, toolShown, watchNoteSize,
    type NoteTier, type NoteToolbar, type ToolTier,
} from '../shell/noteFrame';
import { placeOverButton, raiseTile } from '../shell/controls';
import { shortSpan } from '../../services/serviceWidgets';

// ============================================================================
// ICONS (V14: Pro Minimalist - 1.5px Stroke, Lucide Style)
// ============================================================================
const ICONS = {
    // History
    undo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M5 12l6-6"/><path d="M5 12l6 6"/></svg>`, // Simpler arrow
    redo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="M19 12l-6-6"/><path d="M19 12l-6 6"/></svg>`,

    // Headings (Clean Sans-Serif Paths)
    h1: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M19 18V6l-2 2"/></svg>`,
    h2: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M21 18h-4c0-4 4-5 4-8a2 2 0 0 0-4 0"/></svg>`,
    h3: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M17.5 18a2.5 2.5 0 0 0 0-5 2.5 2.5 0 0 0 0-5H20"/></svg>`,

    // Styles
    bold: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 12a4 4 0 0 0 0-8H6v8"/><path d="M15 20a4 4 0 0 0 0-8H6v8Z"/></svg>`, // Keep bold slightly thicker (2px) for contrast
    italic: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/></svg>`,
    underline: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v7a6 6 0 0 0 6 6 6 6 0 0 0 6-6V3"/><line x1="4" y1="21" x2="20" y2="21"/></svg>`,
    strike: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17.3 19c-1.4 1.4-3.5 1.4-5.2-.2-1.9-1.9-1.9-5.2 0-7.2l.6-.6c2.2-2.2 6.6-2.2 9.1.5"/><line x1="4" y1="12" x2="20" y2="12"/><path d="M10.2 6c1.6-1.5 3.9-1.5 5.5.1"/></svg>`, // Stylized S with strike
    color: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>`, // Droplet

    // Alignment
    alignLeft: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="17" y1="10" x2="3" y2="10"/><line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="14" x2="3" y2="14"/><line x1="17" y1="18" x2="3" y2="18"/></svg>`,
    alignCenter: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="10" x2="6" y2="10"/><line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="14" x2="3" y2="14"/><line x1="18" y1="18" x2="6" y2="18"/></svg>`,
    alignRight: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="21" y1="10" x2="7" y2="10"/><line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="14" x2="3" y2="14"/><line x1="21" y1="18" x2="7" y2="18"/></svg>`,
    alignJustify: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,

    // Media
    link: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
    image: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,

    // Lists
    list: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,
    ordered: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 12l2 2 4-4"/></svg>`, // Custom Square Check

    // Extras
    quote: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/></svg>`,
    code: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
    eraser_clean: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20H7L3 16C2 15 2 13 3 12L13 2L22 11L20 20Z"/><path d="M11 3L20 12"/></svg>`,

    // System
    lock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
    unlock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`,
    resize: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 9V6a2 2 0 0 0-2-2h-3"/><path d="M3 15v3a2 2 0 0 0 2 2h3"/><path d="M16 20h3a2 2 0 0 0 2-2v-3"/><path d="M8 4H5a2 2 0 0 0-2 2v3"/></svg>`,
};

// ============================================================================
// CSS — Theme
// ============================================================================
const CSS = `
:host {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: visible;
    position: relative;
    
    --lb-bg: var(--bg-card, #1a1a1a);
    --lb-text: var(--text-main, #ffffff);
    --lb-text-dim: var(--text-dim, rgba(255,255,255,0.5));
    --lb-accent: var(--accent, #e8520e);
    --lb-accent-rgb: var(--accent-rgb, 0, 120, 212);
    --lb-border: var(--border, rgba(255,255,255,0.1));

    /* Clean fix - remove redundant host padding hack */
    color: var(--lb-text);
    font-family: 'Inter', system-ui, sans-serif;
}

/* While the note is open for writing the whole tile wears a thicker accent
   border, so nobody walks away from an editor that has not saved yet. An
   outline, not a border: it paints over the content and takes no space. */
:host([writing]) {
    outline: 3px solid var(--lb-accent);
    outline-offset: -3px;
    border-radius: var(--radius, 12px);
}

/* ── Editor Container ──────────────────────────────────────────────── */
.editor-container {
    flex: 1;
    overflow-y: auto;
    padding: 0 !important;
    margin: 0 !important;
    background: transparent !important;
    outline: none;
    position: relative;
    min-height: 0;
    overflow-x: hidden;
}

.editor-container.locked {
    overflow-y: hidden;
}

.editor-container.locked:hover {
    overflow-y: auto;
}

/* ── ContentEditable ───────────────────────────────────────────────── */
.editor {
    background: transparent !important;
    border: none !important;
    outline: none !important;
    box-shadow: none !important;

    padding: 8px 14px !important;

    min-height: 100%;
    box-sizing: border-box;
    caret-color: var(--lb-accent);
    position: relative; /* Context for absolute placeholder */
}

.editor:empty::before,
.editor.is-empty::before {
    content: attr(data-placeholder);
    color: var(--lb-text-dim);
    opacity: 0.6;
    pointer-events: none;
    position: absolute;
    top: 8px;
    inset-inline-start: 14px;
}

/* Hide placeholder when locked */
.editor-container.locked .editor::before {
    display: none !important;
}

.editor[contenteditable="false"] { cursor: default; }
.editor a { cursor: pointer; }

/* The box is drawn, not typed. It used to be the ☐ character at 1.1em, and
   that glyph comes from whichever fallback font the system has: measured on
   Linux, its ink was 9px beside text whose capitals are 11 - the size of a
   lowercase x. Scaling the glyph up would give a different box on every OS.
   So the character stays (the click handler reads ☐/☑ from it, and it is what
   gets saved) but is transparent, and the box around it is CSS: one em square,
   so it follows the text size, with the tick drawn when .checked is set. */
.checkbox-char {
    display: inline-block;
    vertical-align: middle;
    margin-inline-end: 0.3em;
    margin-top: -0.15em;
    color: transparent;
    font-size: inherit;
    line-height: 1;
    overflow: hidden;
    cursor: pointer;
    user-select: none;
    transition: background 0.12s, border-color 0.12s;
}
/* A row with a box is a list row whatever element the browser made it from.
   Measured: rows in a <div> sat 24.3px apart and rows in a <p> (a note pasted
   in, or one that went through "clear formatting") 31.9, because <p> carries a
   margin the <div> does not. One rhythm for every checklist. */
.editor :is(div, p):has(> .checkbox-char) { margin-block: 0; }
.checkbox-char:hover { border-color: var(--lb-accent); }

/* ── Toolbar: a box of its own over the foot, one row in Automatic ──── */
.glass-dock {
    flex-shrink: 0;
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 0;
    margin: 0 8px 8px;
    padding: 4px;
    background: var(--surface-solid);
    border: 1px solid var(--card-border, var(--lb-border));
    border-radius: 10px;
}
.glass-dock.hidden { display: none; }

.dock-group {
    display: flex; align-items: center; gap: 1px;
    padding: 0 4px;
    border-inline-end: 1px solid var(--lb-border);
    flex-shrink: 0;
}
.dock-group.last { border-inline-end: 0; }

.dock-btn {
    background: transparent; border: none; color: var(--lb-text-dim);
    width: 24px; height: 22px;
    border-radius: 6px;
    cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: background 0.1s, color 0.1s;
    flex-shrink: 0;
    position: relative;
    padding: 0;
}
.dock-btn svg { width: 14px; height: 14px; }
.dock-btn:hover, .dock-btn.open { background: rgba(var(--accent-rgb), 0.10); color: var(--lb-text); }
.dock-btn:focus-visible { outline: 2px solid var(--lb-accent); outline-offset: -1px; }
/* Opened by its tool, from the row or from the menu: only the browser's picker is ever seen. */
#color-picker { position: absolute; inset-inline-end: 12px; bottom: 4px; width: 1px; height: 1px; padding: 0; border: 0; opacity: 0; pointer-events: none; }
.dock-more { width: auto; padding: 0 7px; gap: 4px; font: 600 10px/1 var(--font-sans); letter-spacing: 0.04em; text-transform: uppercase; }
.dock-more::after { content: ""; border: 3.5px solid transparent; border-top-color: currentColor; border-bottom: 0; }

/* ── Glass Modal ────────────────────────────────────────────────── */
.glass-modal {
    position: absolute; top:0; left:0; width:100%; height:100%;
    background: rgba(0,0,0,0.6); backdrop-filter: blur(5px);
    display: flex; align-items: center; justify-content: center;
    z-index: 500; opacity: 0; pointer-events: none; transition: opacity 0.2s;
}
.glass-modal.visible { opacity: 1; pointer-events: all; }
.modal-content {
    background: #1a1a1a; border: 1px solid var(--lb-border);
    border-radius: 10px; padding: 14px; width: 260px;
    box-shadow: 0 10px 40px rgba(0,0,0,0.7);
    display: flex; flex-direction: column; gap: 10px;
}
.modal-title { font-weight: 600; font-size: 0.85em; margin-bottom: 2px; letter-spacing: 0.02em; text-transform: uppercase; opacity: 0.7; }
.modal-input {
    background: rgba(20,20,20,0.5); border: 1px solid var(--lb-border);
    border-radius: 6px; padding: 8px; color: var(--lb-text);
    font-family: inherit; outline: none; font-size: 0.9em;
}
.modal-input:focus { border-color: var(--lb-accent); background: rgba(0,0,0,0.2); }
.modal-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px; }
.modal-btn {
    padding: 6px 12px; border-radius: 6px; border: none; cursor: pointer;
    font-size: 0.8em; font-weight: 600;
}
.modal-btn.cancel { background: transparent; color: var(--lb-text-dim); }
.modal-btn.confirm { background: var(--lb-accent); color: white; }

/* ── Lock Button ──────────────────────────────────────────────────── */
.top-lock-btn {
    position: absolute; top: 8px; right: 16px;
    width: 28px; height: 28px;
    border: none; background: rgba(0,0,0,0.2); 
    backdrop-filter: blur(4px); border-radius: 6px;
    color: var(--lb-text-dim); cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: all 0.2s; z-index: 200;
    border: 1px solid rgba(255,255,255,0.05); opacity: 0; 
}
:host(:hover) .top-lock-btn { opacity: 1; }
.top-lock-btn:hover { background: rgba(255,255,255,0.2); color: var(--lb-text); transform:scale(1.05); }
.top-lock-btn.locked { color: #ff453a; background: rgba(255, 69, 58, 0.15); border-color: rgba(255, 69, 58, 0.3); }


/* ── Image Resizer Button ────────────────────────────────────────── */
.img-resizer {
    position: absolute;
    width: 28px; height: 28px;
    background: rgba(var(--lb-accent-rgb), 0.95);
    backdrop-filter: blur(4px);
    border: 1px solid rgba(255,255,255,0.2);
    border-radius: 6px;
    color: white; cursor: pointer;
    display: none; align-items: center; justify-content: center;
    transition: all 0.2s var(--ease-standard);
    z-index: 400;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
}
.img-resizer.visible { display: flex; }
.img-resizer:hover { transform: scale(1.1); background: var(--lb-accent); }
.img-resizer svg { width: 14px; height: 14px; }

/* ── The frame that follows the tile's size (foot, toolbar tiers, fade) ───────── */
${NOTE_FRAME_CSS}
:host([data-bar="full"]) .dock-more { display: none; }
:host([data-bar="compact"]) .dock-btn:is([data-t="e"], [data-t="f"]),
:host([data-bar="essential"]) .dock-btn[data-t="f"] { display: none; }
:host([data-bar="compact"]) .dock-group:not(.last):not(:has([data-t="c"])),
:host([data-bar="essential"]) .dock-group:not(.last):not(:has([data-t="c"], [data-t="e"])) { display: none; }
:host([data-tight]) .glass-dock { margin: 0 4px 4px; padding: 3px 1px; }
:host([data-tight]) .dock-group { padding: 0 1px; gap: 0; }
:host([data-tight]) .dock-btn:not(.dock-more) { width: 21px; }
/* Only its arrow: the name is in its title. */
:host([data-tight]) .dock-more { padding: 0 6px; font-size: 0; }
/* An open menu leaves the tile. */
:host([data-menu]) { overflow: visible !important; }
:host([data-bar="full"]) .dock-group:has(+ .last) { border-inline-end: 0; }
`;

/** A tool of the bar: what it does, its icon, what it is called, and from which bar on it has a place in the row. */
interface Tool { act: string; t: ToolTier; icon: keyof typeof ICONS; word: string }

/** The bar's tools by group, in the order both the row and the "More" menu have them. */
const TOOLS: Tool[][] = [
    [{ act: 'undo', t: 'f', icon: 'undo', word: 'undo' }, { act: 'redo', t: 'f', icon: 'redo', word: 'redo' }],
    [{ act: 'formatBlock:H1', t: 'e', icon: 'h1', word: 'h1' }, { act: 'formatBlock:H2', t: 'e', icon: 'h2', word: 'h2' }, { act: 'formatBlock:H3', t: 'f', icon: 'h3', word: 'h3' }],
    [{ act: 'bold', t: 'c', icon: 'bold', word: 'bold' }, { act: 'italic', t: 'c', icon: 'italic', word: 'italic' }, { act: 'underline', t: 'e', icon: 'underline', word: 'underline' },
        { act: 'strikeThrough', t: 'e', icon: 'strike', word: 'strike' }, { act: 'color', t: 'f', icon: 'color', word: 'color' }],
    [{ act: 'insertUnorderedList', t: 'c', icon: 'list', word: 'bullet' }, { act: 'insertOrderedList', t: 'e', icon: 'ordered', word: 'number' }, { act: 'insertChecklist', t: 'c', icon: 'check', word: 'check' }],
    [{ act: 'link', t: 'e', icon: 'link', word: 'link' }, { act: 'image', t: 'e', icon: 'image', word: 'image' }],
    [{ act: 'justifyLeft', t: 'f', icon: 'alignLeft', word: 'left' }, { act: 'justifyCenter', t: 'f', icon: 'alignCenter', word: 'center' },
        { act: 'justifyRight', t: 'f', icon: 'alignRight', word: 'right' }, { act: 'justifyFull', t: 'f', icon: 'alignJustify', word: 'justify' }],
    [{ act: 'formatBlock:BLOCKQUOTE', t: 'f', icon: 'quote', word: 'quote' }, { act: 'formatBlock:PRE', t: 'f', icon: 'code', word: 'code' }, { act: 'removeFormat', t: 'f', icon: 'eraser_clean', word: 'clear' }],
];
const toolName = (tool: Tool) => i18n.t(`widget.notepad.tool.${tool.word}`);

/** More tools than this do not fit one under the other over a small tile: the menu takes two columns. */
const MENU_ONE_COLUMN = 8;

export class NotepadWidget extends HTMLElement {
    private _itemId: number = 0;
    private _dirty: boolean = false;
    /** Every change of it also redraws the foot, so what that says cannot lag behind the note. */
    private get _isDirty(): boolean { return this._dirty; }
    private set _isDirty(v: boolean) { this._dirty = v; this._failed = false; this.updateFooter(); }
    private _isLocked: boolean = true;
    private _lastLockTime: number = 0;

    private _editor: HTMLDivElement | null = null;
    private _dock: HTMLDivElement | null = null;
    private _editorContainer: HTMLDivElement | null = null;
    private _modal: HTMLDivElement | null = null;
    private _imgResizer: HTMLButtonElement | null = null;
    private _activeImage: HTMLImageElement | null = null;
    private _pendingAction: 'link' | 'image' | 'image-edit' | null = null;
    private _boundBeforeUnload: (e: BeforeUnloadEvent) => void;
    private _unsubscribeI18n: (() => void) | undefined;
    private _unsubscribeStore: (() => void) | undefined;
    private _note = new GuardedNote();
    private _stopSize: (() => void) | undefined;
    private _toolbar: NoteToolbar = 'auto';
    private _menu: HTMLElement | null = null;
    /** The last save did not go through: the foot offers to try again until something else is typed. */
    private _failed = false;
    private _clock: ReturnType<typeof setInterval> | undefined;
    private _onOutside = (e: Event) => {
        if (!this._menu) return;
        const path = e.composedPath();
        if (!path.includes(this._menu) && !path.some((n) => (n as HTMLElement).id === 'dock-more')) this.closeMenu();
    };

    private _onEscape = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || !this._menu) return;
        e.stopPropagation();
        this.closeMenu();
        this._editor?.focus();
    };

    static get observedAttributes() { return ['item-id']; }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
        this._boundBeforeUnload = this.handleBeforeUnload.bind(this);
    }

    connectedCallback() {
        this.render();
        this.loadContent();
        this._stopSize = watchNoteSize(this, () => this.relayout());
        // "Saved 2 min ago" gets older on its own.
        this._clock = setInterval(() => this.updateFooter(), 30_000);
        document.addEventListener('mousedown', this._onOutside);
        document.addEventListener('keydown', this._onEscape, true);
        // The note is read once when drawn, from the copy this browser kept, and
        // the real one arrives a moment later. Without listening, the widget kept
        // showing the old text until the next reload.
        this._unsubscribeStore = dashboardStore.subscribe(() => this.syncFromStore());
        window.addEventListener('beforeunload', this._boundBeforeUnload);
        this._unsubscribeI18n = i18n.subscribe(() => this.applyWords());
    }

    disconnectedCallback() {
        window.removeEventListener('beforeunload', this._boundBeforeUnload);
        document.removeEventListener('mousedown', this._onOutside);
        document.removeEventListener('keydown', this._onEscape, true);
        this._stopSize?.();
        clearInterval(this._clock);
        this.closeMenu();
        if (this._unsubscribeI18n) this._unsubscribeI18n();
        if (this._unsubscribeStore) this._unsubscribeStore();
        if (this._isDirty && this._editor) noteDrafts.hold(this._itemId, { text: this._editor.innerHTML, note: this._note });
    }

    attributeChangedCallback(name: string, _old: string, val: string) {
        if (name === 'item-id') {
            this._itemId = parseInt(val);
            this.loadContent();
        }
    }

    private handleBeforeUnload(e: BeforeUnloadEvent) {
        if (this._isDirty) { e.preventDefault(); e.returnValue = ''; }
    }

    private render() {
        if (!this.shadowRoot) return;

        // Inverted Lock Colors (Locked = Quiet, Unlocked = Alert)
        const lockClass = this._isLocked ? 'locked' : 'unlocked';
        const containerClass = this._isLocked ? 'locked' : '';

        this.shadowRoot.innerHTML = `
            <style>
                ${CSS}
                /* V13: Override colors for inverted logic */
                .top-lock-btn {
                    /* Default (Unlocked/Edit Mode) -> Red/Alert */
                    color: #ff453a; 
                    background: rgba(255, 69, 58, 0.15); 
                    border-color: rgba(255, 69, 58, 0.3);
                }
                .top-lock-btn.locked {
                    /* Locked (Safe Mode) -> Dim/Gray */
                    color: var(--lb-text-dim); 
                    background: rgba(0,0,0,0.2); 
                    border-color: rgba(255,255,255,0.05);
                }
                .top-lock-btn.locked:hover {
                    background: rgba(255,255,255,0.1);
                    color: var(--lb-text);
                }

                /* Hide Lock Button in Edit Mode (Grid Editing) */
                :host([data-editing="true"]) .float-lock {
                    display: none !important;
                }
            </style>
            
             ${this.mayWrite() ? `<button class="top-lock-btn float-lock ${lockClass}" id="lock-btn" title="${this._isLocked ? i18n.t('widget.notepad.tool.unlock') : i18n.t('widget.notepad.tool.lock')}">
                ${this._isLocked ? ICONS.lock : ICONS.unlock}
            </button>` : ''}

            <div class="editor-container fade-box ${containerClass}">
                <div class="editor prose" contenteditable="${!this._isLocked}" data-placeholder="${i18n.t('widget.notepad.placeholder')}"></div>
            </div>

            <div class="glass-dock hidden" id="glass-dock" role="toolbar">
                ${TOOLS.map((group) => `<div class="dock-group">${group.map((tool) =>
            `<button type="button" class="dock-btn" data-tool="${tool.act}" data-t="${tool.t}" data-word="${tool.word}">${ICONS[tool.icon]}</button>`).join('')}</div>`).join('')}
                <div class="dock-group last"><button type="button" class="dock-btn dock-more" id="dock-more" aria-haspopup="true" aria-expanded="false"></button></div>
                <input type="color" id="color-picker" tabindex="-1" aria-hidden="true">
            </div>

            <div class="foot" id="note-foot"></div>

            <div class="glass-modal" id="glass-modal">
                <div class="modal-content">
                    <div class="modal-title" id="modal-title">${i18n.t('widget.notepad.modal.title')}</div>
                    <input type="text" class="modal-input" id="modal-input-1">
                    <input type="text" class="modal-input" id="modal-input-2" style="display:none">
                    <div class="modal-actions">
                        <button class="modal-btn cancel" id="modal-cancel">${i18n.t('general.cancel')}</button>
                        <button class="modal-btn confirm" id="modal-confirm">${i18n.t('general.confirm')}</button>
                    </div>
                </div>
            </div>

             <button class="img-resizer" id="img-resizer" title="${i18n.t('widget.notepad.tool.update_image')}">
                ${ICONS.resize}
             </button>
        `;

        this._editor = this.shadowRoot.querySelector('.editor');
        this._editorContainer = this.shadowRoot.querySelector('.editor-container');
        this._dock = this.shadowRoot.querySelector('#glass-dock');
        this._modal = this.shadowRoot.querySelector('#glass-modal');
        this._imgResizer = this.shadowRoot.querySelector('#img-resizer');

        this.bindEvents();
        this.applyWords();
    }

    private bindEvents() {
        if (!this._editor) return;

        this._editor.addEventListener('input', () => this.handleInput());
        this._editor.addEventListener('keydown', (e) => this.handleKeydown(e));
        this._editor.addEventListener('paste', (e) => this.handlePaste(e));
        this._editor.addEventListener('click', (e) => this.handleEditorClick(e));

        const lockBtn = this.shadowRoot?.querySelector('#lock-btn');
        if (lockBtn) {
            lockBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopImmediatePropagation();

                this.pressLock();
            });
            lockBtn.addEventListener('mousedown', (e) => e.stopPropagation());
        }

        // The press is refused so the text keeps its selection; the click is what acts, and the keyboard has one too.
        this._dock?.addEventListener('mousedown', (e) => e.preventDefault());
        this._dock?.addEventListener('click', (e) => {
            const btn = (e.target as Element).closest<HTMLElement>('.dock-btn');
            if (!btn || this._isLocked) return;
            if (btn.id === 'dock-more') { if (this._menu) this.closeMenu(); else this.openMenu(); return; }
            this.closeMenu();
            this.useTool(btn.dataset.tool || '');
        });

        const colorPicker = this.shadowRoot?.querySelector('#color-picker');
        if (colorPicker) {
            colorPicker.addEventListener('input', (e: Event) => {
                const color = (e.target as HTMLInputElement).value;
                this.executeFormat('foreColor', color);
            });
        }

        this.shadowRoot?.querySelector('#modal-cancel')?.addEventListener('click', () => this.closeModal());
        this.shadowRoot?.querySelector('#modal-confirm')?.addEventListener('click', () => this.handleModalConfirm());
        this._imgResizer?.addEventListener('click', () => this.openModal('image-edit'));

        this._editorContainer?.addEventListener('scroll', () => { this.hideResizer(); this.updateMore(); });
        const foot = this.shadowRoot?.querySelector('#note-foot');
        foot?.addEventListener('mousedown', (e) => { if ((e.target as Element).closest('[data-act="save"]')) e.preventDefault(); });
        foot?.addEventListener('click', (e) => {
            const act = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
            if (act === 'lock') this.pressLock();
            else if (act === 'save' && !this._isLocked) void this.save();
        });
    }

    private openModal(type: 'link' | 'image' | 'image-edit') {
        if (!this._modal || this._isLocked) return;
        this._pendingAction = type;

        const title = this.shadowRoot?.querySelector('#modal-title');
        const input1 = this.shadowRoot?.querySelector('#modal-input-1') as HTMLInputElement;
        const input2 = this.shadowRoot?.querySelector('#modal-input-2') as HTMLInputElement;

        if (input1) input1.value = '';
        if (input2) input2.value = '';

        if (type === 'link') {
            if (title) title.textContent = i18n.t('widget.notepad.modal.link_title');
            if (input1) input1.placeholder = i18n.t('widget.notepad.modal.placeholder_url');
            if (input2) input2.style.display = 'none';
        } else if (type === 'image') {
            if (title) title.textContent = i18n.t('widget.notepad.modal.image_title');
            if (input1) input1.placeholder = i18n.t('widget.notepad.modal.placeholder_img');
            if (input2) {
                input2.style.display = 'block';
                input2.placeholder = i18n.t('widget.notepad.modal.placeholder_width');
            }
        } else if (type === 'image-edit' && this._activeImage) {
            if (title) title.textContent = i18n.t('widget.notepad.modal.image_edit_title');
            if (input1) {
                input1.placeholder = i18n.t('widget.notepad.modal.placeholder_img');
                input1.value = this._activeImage.src;
            }
            if (input2) {
                input2.style.display = 'block';
                input2.placeholder = i18n.t('widget.notepad.modal.placeholder_width');
                input2.value = this._activeImage.style.width || '';
            }
        }

        this._modal.classList.add('visible');
        setTimeout(() => input1?.focus(), 50);
    }

    private closeModal() {
        if (this._modal) this._modal.classList.remove('visible');
        this._pendingAction = null;
        this._editor?.focus();
    }

    private handleModalConfirm() {
        const input1 = this.shadowRoot?.querySelector('#modal-input-1') as HTMLInputElement;
        const input2 = this.shadowRoot?.querySelector('#modal-input-2') as HTMLInputElement;
        const val1 = input1?.value;
        const val2 = input2?.value;

        if (!val1) {
            this.closeModal();
            return;
        }

        // Must restore focus to editor to execute command
        this._editor?.focus();

        if (this._pendingAction === 'link') {
            document.execCommand('createLink', false, val1);
        } else if (this._pendingAction === 'image') {
            // V14.2 Fix: Use insertHTML for reliable image insertion
            const style = val2 ? ` style="width:${val2}; max-width:100%;"` : ' style="max-width:100%;"';
            const html = `<img src="${val1}"${style} />`;
            document.execCommand('insertHTML', false, html);
        } else if (this._pendingAction === 'image-edit' && this._activeImage) {
            this._activeImage.src = val1;
            if (val2) this._activeImage.style.width = val2;
            else this._activeImage.style.width = '';
            this._isDirty = true;
        }

        this.closeModal();
        this.hideResizer();
    }

    private executeFormat(cmd: string, val?: string) {
        this._editor?.focus();

        if (cmd === 'insertChecklist') {
            const span = `<span class="checkbox-char" contenteditable="false">☐</span>&nbsp;`;
            const had = new Set(this._editor?.querySelectorAll('.checkbox-char') ?? []);
            document.execCommand('insertHTML', false, span);
            this.placeCaretAfterNewBox(had);
        } else if (cmd === 'removeFormat') {
            // V14.2 Fix: Hard Clear (Strip Block Tags + Inline Styles)
            document.execCommand('removeFormat');
            document.execCommand('formatBlock', false, 'p'); // Reset to paragraph
            document.execCommand('unlink'); // Remove links
        } else {
            document.execCommand(cmd, false, val);
        }
    }

    /**
     * Puts the caret after the box that was just inserted. Left to itself the
     * browser leaves it in front of a non-editable inline at the start of a
     * line, so the first thing typed went before the box and the next Enter
     * took the fallback path that builds a different structure.
     */
    private placeCaretAfterNewBox(had: Set<Element>) {
        const box = [...(this._editor?.querySelectorAll('.checkbox-char') ?? [])].find(c => !had.has(c));
        if (!box) return;
        const range = document.createRange();
        const after = box.nextSibling;
        if (after && after.nodeType === Node.TEXT_NODE && /^[\u00A0 ]/.test((after as Text).data)) {
            range.setStart(after, 1);
        } else {
            range.setStartAfter(box);
        }
        range.collapse(true);
        const sel = this.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    }

    /** The bar is there while the note is open, unless its settings take it away. */
    private applyDockVisibility() {
        this._dock?.classList.toggle('hidden', this._isLocked || this._toolbar === 'hidden');
    }

    /** One press is one change: a double click does not open the note and lock it again. */
    private pressLock() {
        const now = Date.now();
        if (now - this._lastLockTime < 300) return;
        this._lastLockTime = now;
        this.toggleLock();
    }

    /** Writing a note is editing the board: without that permission the note stays read-only. */
    private mayWrite(): boolean {
        return accessAllows(userStore.getUser(), 'board_edit');
    }

    private toggleLock() {
        if (this._isLocked && !this.mayWrite()) return;
        this._isLocked = !this._isLocked;
        if (this._isLocked) this.wrapLooseTasks();
        this.updateLockState();
        if (this._isLocked && this._isDirty) this.save();
    }

    private updateLockState(takeFocus = true) {
        if (this._editor) this._editor.contentEditable = this._isLocked ? 'false' : 'true';

        const lockBtn = this.shadowRoot?.querySelector('#lock-btn');
        if (lockBtn) {
            lockBtn.classList.toggle('locked', this._isLocked);
            lockBtn.innerHTML = this._isLocked ? ICONS.lock : ICONS.unlock;
            lockBtn.setAttribute('title', this._isLocked ? i18n.t('widget.notepad.tool.unlock') : i18n.t('widget.notepad.tool.lock'));
        }

        this.toggleAttribute('writing', !this._isLocked);
        this.applyDockVisibility();
        this.closeMenu();
        this.updateFooter();
        this.updateMore();

        if (this._editorContainer) this._editorContainer.classList.toggle('locked', this._isLocked);

        // Auto-focus when unlocking
        if (takeFocus && !this._isLocked && this._editor) {
            setTimeout(() => {
                this._editor?.focus();
                // Ensure caret is at the end or start? standard focus usually puts it at start or selects all. 
                // For empty content, it will just place caret.
            }, 10);
        }
    }

    private handleInput() {
        if (this._isLocked) return;
        this.hideResizer();
        this.checkPlaceholder();
        this._isDirty = true;
        this.checkInputRules();
    }

    private handleEditorClick(e: MouseEvent) {
        if (this._isLocked) return;

        let target = e.target as HTMLElement;

        // Image Selection (V15)
        if (target instanceof HTMLImageElement) {
            this._activeImage = target;
            this.showResizer(target);
            return;
        } else if (!target.closest('#img-resizer')) {
            this.hideResizer();
            this._activeImage = null;
        }

        if (target.classList.contains('checkbox-char')) {
            e.preventDefault(); e.stopPropagation();
            if (target.textContent === '☐') {
                target.textContent = '☑'; target.classList.add('checked');
            } else {
                target.textContent = '☐'; target.classList.remove('checked');
            }
            this._isDirty = true;
        }
    }

    private showResizer(img: HTMLImageElement) {
        if (!this._imgResizer) return;
        const rect = img.getBoundingClientRect();
        const hostRect = this.getBoundingClientRect();

        // Calculate position relative to host
        const top = rect.top - hostRect.top;
        const right = rect.right - hostRect.left;

        this._imgResizer.style.top = `${top + 8}px`;
        this._imgResizer.style.left = `${right - 36}px`;
        this._imgResizer.classList.add('visible');
    }

    private hideResizer() {
        this._imgResizer?.classList.remove('visible');
    }

    private handleKeydown(e: KeyboardEvent) {
        if (this._isLocked) return;

        if (e.key === 'Tab') {
            e.preventDefault();
            document.execCommand('insertText', false, '  ');
        }

        // Robust Checklist Logic (Enter & Backspace)
        const isChecklist = (text: string) => /^[☐☑]/.test(text.trim());
        const isEmptyChecklist = (text: string) => text.replace(/[☐☑\s\u00A0\u200B]/g, '').length === 0;

        if (isEnter(e)) {
            const sel = this.getSelection();
            if (sel && sel.anchorNode) {
                const node = sel.anchorNode;
                const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node as HTMLElement;
                const textContent = element?.textContent || "";

                if (isChecklist(textContent)) {
                    // Check if line is empty (just the checkbox) -> Remove it (end list)
                    if (isEmptyChecklist(textContent)) {
                        e.preventDefault();
                        // Clear the line completely
                        document.execCommand('delete');
                        // Force a clean break (exit list mode)
                        // If we are in a block, replace it with <br>
                        if (element.tagName === 'DIV' || element.tagName === 'P') {
                            element.innerHTML = '<br>';
                        } else {
                            document.execCommand('insertHTML', false, '<br>');
                        }
                    } else {
                        // Non-empty line: Insert new line with checkbox
                        e.preventDefault();

                        // Strategy: Create a new block element instead of using <br> which causes spacing issues
                        // Find the closest block parent
                        let block = element;
                        while (block && block !== this._editor && block.tagName !== 'DIV' && block.tagName !== 'P') {
                            block = block.parentElement as HTMLElement;
                        }

                        // If we are strictly inside the editor but no block, we wrap in div? 
                        // Or just use insertHTML with div?
                        if (!block || block === this._editor) {
                            // Fallback for messy HTML
                            const span = `<br><span class="checkbox-char" contenteditable="false">☐</span>&nbsp;`;
                            document.execCommand('insertHTML', false, span);
                        } else {
                            // Clean block insertion
                            const newBlock = document.createElement(block.tagName);
                            // V14.2: Copy alignment styles to new checklist item
                            if (block instanceof HTMLElement) {
                                newBlock.style.textAlign = block.style.textAlign;
                            }
                            newBlock.innerHTML = `<span class="checkbox-char" contenteditable="false">☐</span>&nbsp;`;

                            if (block.nextSibling) {
                                block.parentNode?.insertBefore(newBlock, block.nextSibling);
                            } else {
                                block.parentNode?.appendChild(newBlock);
                            }

                            // Move cursor to new block
                            const range = document.createRange();
                            range.selectNodeContents(newBlock);
                            range.collapse(false);

                            const sel = this.getSelection();
                            sel.removeAllRanges();
                            sel.addRange(range);
                        }
                    }
                    return;
                }
            }
        }

        if (e.key === 'Backspace') {
            const sel = this.getSelection();
            if (sel && sel.isCollapsed && sel.anchorNode) {
                const node = sel.anchorNode;
                const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node as HTMLElement;
                const textContent = element?.textContent || "";

                // Case 1: Standard Check (Empty Line)
                if (isChecklist(textContent) && isEmptyChecklist(textContent)) {
                    e.preventDefault();
                    if (element.tagName === 'DIV' || element.tagName === 'P') {
                        element.innerHTML = '<br>';
                    } else {
                        document.execCommand('delete');
                    }
                    return;
                }

                // Case 2: Zombie Check (Cursor after contenteditable=false span)
                if (sel.anchorOffset === 0) {
                    // Start of Text Node -> Check previous sibling
                    if (node.nodeType === Node.TEXT_NODE) {
                        const prev = node.previousSibling;
                        if (prev && prev.nodeType === Node.ELEMENT_NODE && (prev as Element).classList.contains('checkbox-char')) {
                            e.preventDefault();
                            prev.remove();
                            return;
                        }
                    }
                    // Start of Element -> Check previous element in childNodes?
                    // Usually if offset is 0 in element, we are at start of element content.
                }

                // Case 3: Cursor in Element after the span (offset > 0)
                if (node.nodeType === Node.ELEMENT_NODE && sel.anchorOffset > 0) {
                    const child = (node as Element).childNodes[sel.anchorOffset - 1];
                    if (child && child.nodeType === Node.ELEMENT_NODE && (child as Element).classList.contains('checkbox-char')) {
                        e.preventDefault();
                        child.remove();
                        return;
                    }
                }
            }
        }

        if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault();
            this.save();
        }
    }

    private handlePaste(e: ClipboardEvent) {
        if (this._isLocked) return;
        e.preventDefault();
        const text = e.clipboardData?.getData('text/plain') ?? '';
        document.execCommand('insertText', false, text);
    }

    private checkInputRules() {
        const sel = this.getSelection();
        if (!sel || !sel.isCollapsed) return;
        const anchorNode = sel.anchorNode;
        if (!anchorNode || anchorNode.nodeType !== Node.TEXT_NODE) return;
        const text = anchorNode.textContent || '';
        const offset = sel.anchorOffset;
        const textBefore = text.slice(0, offset);

        const rules = [
            { match: /^#\s$/, cmd: 'formatBlock', val: 'H1' },
            { match: /^##\s$/, cmd: 'formatBlock', val: 'H2' },
            { match: /^###\s$/, cmd: 'formatBlock', val: 'H3' },
            { match: /^>\s$/, cmd: 'formatBlock', val: 'BLOCKQUOTE' },
            { match: /^-\s$/, cmd: 'insertUnorderedList', val: null },
            { match: /^\*\s$/, cmd: 'insertUnorderedList', val: null },
            { match: /^1\.\s$/, cmd: 'insertOrderedList', val: null },
            { match: /^\[\]\s$/, cmd: 'insertChecklist', val: null },
            { match: /^---\s$/, cmd: 'insertHorizontalRule', val: null }
        ];

        for (const rule of rules) {
            if (rule.match.test(textBefore)) {
                const range = document.createRange();
                range.setStart(anchorNode, 0);
                range.setEnd(anchorNode, offset);
                range.deleteContents();

                if (rule.cmd === 'insertChecklist') {
                    const span = `<span class="checkbox-char" contenteditable="false">☐</span>&nbsp;`;
                    document.execCommand('insertHTML', false, span);
                } else if (rule.cmd === 'insertHorizontalRule') {
                    document.execCommand('insertHorizontalRule');
                } else {
                    document.execCommand(rule.cmd, false, rule.val as string);
                }
                return;
            }
        }
    }

    private checkPlaceholder() {
        if (!this._editor) return;
        // Check if content is empty or just <br>
        const text = this._editor.innerText.trim();
        const isEmpty = text === '' && this._editor.querySelectorAll('img').length === 0;

        if (isEmpty) {
            this._editor.classList.add('is-empty');
        } else {
            this._editor.classList.remove('is-empty');
        }
    }

    private currentItem() {
        return dashboardStore.getState().items.find((i) => i.id === this._itemId);
    }

    private async loadContent() {
        if (!this._itemId) return;
        // Only an editor with somewhere to show it: the grid also makes copies it never draws.
        const draft = this._editor ? noteDrafts.take(this._itemId) : undefined;
        if (draft) {
            this.restore(draft);
            return;
        }
        const item = this.currentItem();
        if (!item) return;
        const stored = storedNoteText(item.content);
        this._note.load(stored);
        const html = notepadSanitizer.sanitize(stored ?? '');
        if (this._editor && this._editor.innerHTML !== html) {
            this._editor.innerHTML = html;
        }
        this.wrapLooseTasks();
        this.checkPlaceholder();
        this.applyLook();
        this.updateFooter();
        this.updateMore();
    }

    /**
     * Back as it was left: open, because locked would read as saved. It does not
     * take the focus, as the person may be typing somewhere else.
     */
    private restore(draft: NoteDraft) {
        if (!this._editor) return;
        this._note = draft.note;
        this._editor.innerHTML = notepadSanitizer.sanitize(draft.text);
        this._isDirty = true;
        this._isLocked = false;
        this.applyLook();
        this.updateLockState(false);
        this.checkPlaceholder();
        // A save that was on its way when the tile was moved is the old editor's, and it finishes for the note
        // this one now holds: if it stored what is shown, there is nothing left unsaved.
        const shown = this._editor.innerHTML;
        void this._note.settled().then(() => {
            if (this._editor && this._editor.innerHTML === shown && this._note.stores(draft.text)) this._isDirty = false;
        });
    }

    /**
     * Follows the stored note while this widget is on screen.
     *
     * A newer note is shown as soon as it is known — unless there are unsaved
     * edits here, which are never replaced from under the person typing them.
     */
    private syncFromStore() {
        if (!this._editor || !this._itemId) return;
        const item = this.currentItem();
        if (!item) return;
        // The settings change while the text does not.
        this.applyLook();
        const newer = this._note.follow(storedNoteText(item.content), this._isDirty);
        if (!newer) return;
        this._editor.innerHTML = notepadSanitizer.sanitize(newer.text ?? '');
        this.wrapLooseTasks();
        this.checkPlaceholder();
        this.updateFooter();
        this.updateMore();
    }

    private async save() {
        if (!this._itemId || !this._editor || !this.currentItem()) return;
        const html = this._editor.innerHTML;

        try {
            const saved = await this._note.save(html, boardNoteIO(this._itemId, (content, text) => WidgetContentHelper.merge(WidgetContentHelper.setNotepadText(content, text), { savedAt: Date.now() })));
            if (saved) noteDrafts.saved(this._itemId, html);
            // What was typed while the save was on its way is still unsaved.
            if (saved && this._editor.innerHTML === html) this._isDirty = false;
        } catch (err) {
            this._failed = true;
            window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error');
            // Locked would read as saved.
            if (this._isLocked) this.toggleLock();
            this.updateFooter();
        }
    }

    /** The foot says what state the note is in, and how many boxes of its checklist are ticked. */
    private updateFooter() {
        const boxes = this._editor?.querySelectorAll('.checkbox-char') ?? [];
        let done = 0;
        boxes.forEach((b) => { if (b.classList.contains('checked') || b.textContent === '☑') done++; });
        const content = this.settings();
        drawNoteFoot(this.shadowRoot?.querySelector('#note-foot') ?? null, {
            locked: this._isLocked, dirty: this._dirty, failed: this._failed, mayWrite: this.mayWrite(),
            savedAt: Number(content.savedAt) || 0, now: Date.now(), keys: saveKeys(),
            tasks: noteShows(content, 'tasks') ? { done, total: boxes.length } : undefined,
        }, { t: (key, params) => i18n.t(key, params), span: shortSpan });
    }

    /**
     * The browser leaves the first line of a note loose in the editor, and only the next ones in a block of their
     * own. A task there is given one too, so a ticked first line is crossed out like the rest.
     */
    private wrapLooseTasks() {
        const editor = this._editor;
        if (!editor) return;
        const BLOCK = /^(DIV|P|H[1-6]|UL|OL|BLOCKQUOTE|PRE|HR|TABLE)$/;
        let line: Node[] = [];
        const close = (end: Node | null) => {
            if (line.some((n) => n instanceof Element && n.matches('.checkbox-char'))) {
                const row = document.createElement('div');
                editor.insertBefore(row, line[0]!);
                row.append(...line);
                if (end?.nodeName === 'BR') end.parentNode?.removeChild(end);
            }
            line = [];
        };
        for (const node of [...editor.childNodes]) {
            if (node.nodeName === 'BR' || BLOCK.test(node.nodeName)) close(node);
            else line.push(node);
        }
        close(null);
    }

    /** What the note's settings hold, and when it was last saved. */
    private settings(): Record<string, unknown> {
        return WidgetContentHelper.parse(this.currentItem()?.content ?? {});
    }

    /** The letter size, the bar and the parts of the frame the settings ask for. */
    private applyLook() {
        const content = this.settings();
        this.setAttribute('data-font', noteFontSize(content.fontSize));
        this.toggleAttribute('data-nofoot', !noteShows(content, 'foot'));
        this._toolbar = noteToolbar(content.toolbar, toolbarFolded(this._itemId));
        this.applyDockVisibility();
        this.relayout();
    }

    /** What depends on the tile's size, after it or the settings change. */
    private relayout() {
        const bar = noteToolbarTier(this._toolbar, (this.getAttribute('data-tier') || 'full') as NoteTier);
        if (bar !== this.getAttribute('data-bar')) {
            this.setAttribute('data-bar', bar);
            this.closeMenu();
        }
        this.updateFooter();
        this.updateMore();
    }

    /** More text than the tile shows, with the note read-only: the last lines fade. */
    private updateMore() {
        const c = this._editorContainer;
        if (!c) return;
        this.toggleAttribute('data-more', this._isLocked && noteShows(this.settings(), 'fade') && c.scrollHeight - c.scrollTop - c.clientHeight > 2);
    }

    /** The words of the frame, in the language the board is in now. The text is the person's and stays. */
    private applyWords() {
        const root = this.shadowRoot;
        if (!root) return;
        if (this._editor) this._editor.dataset.placeholder = i18n.t('widget.notepad.placeholder');
        root.querySelectorAll<HTMLElement>('.dock-btn[data-word]').forEach((btn) => {
            btn.title = i18n.t(`widget.notepad.tool.${btn.dataset.word}`);
            btn.setAttribute('aria-label', btn.title);
        });
        const more = root.querySelector<HTMLElement>('#dock-more');
        if (more) { more.textContent = i18n.t('widget.note.more'); more.title = i18n.t('widget.note.more_tools'); }
        this.closeMenu();
        this.updateFooter();
    }

    /** The tools that have no place in the row at this size, by name. */
    private openMenu() {
        const root = this.shadowRoot;
        const button = root?.querySelector<HTMLElement>('#dock-more');
        if (!root || !button) return;
        const bar = (this.getAttribute('data-bar') || 'full') as NoteTier;
        const rest = TOOLS.flat().filter((tool) => !toolShown(tool.t, bar));
        if (!rest.length) return;
        const menu = document.createElement('div');
        menu.className = `menu${rest.length > MENU_ONE_COLUMN ? ' g2' : ''}`;
        menu.innerHTML = `<h5>${escapeHtml(i18n.t('widget.note.more_tools'))}</h5>`
            + rest.map((tool) => `<button type="button" data-tool="${tool.act}">${escapeHtml(toolName(tool))}</button>`).join('');
        menu.addEventListener('mousedown', (e) => e.preventDefault());
        menu.addEventListener('click', (e) => {
            const act = (e.target as Element).closest<HTMLElement>('[data-tool]')?.dataset.tool;
            if (!act) return;
            this.closeMenu();
            this.useTool(act);
        });
        root.appendChild(menu);
        this.setAttribute('data-menu', '');
        this._menu = menu;
        button.classList.add('open');
        button.setAttribute('aria-expanded', 'true');
        raiseTile(this, true);
        placeOverButton(this, menu, button);
    }

    private closeMenu() {
        if (!this._menu) return;
        this._menu.remove();
        this._menu = null;
        this.removeAttribute('data-menu');
        const button = this.shadowRoot?.querySelector<HTMLElement>('#dock-more');
        button?.classList.remove('open');
        button?.setAttribute('aria-expanded', 'false');
        raiseTile(this, false);
    }

    private useTool(act: string) {
        if (this._isLocked || !act) return;
        if (act === 'link' || act === 'image') this.openModal(act);
        else if (act === 'color') this.shadowRoot?.querySelector<HTMLInputElement>('#color-picker')?.click();
        else {
            const [cmd, val] = act.split(':');
            this.executeFormat(cmd!, val);
        }
    }

    private getSelection() {
        const root = this.shadowRoot as any;
        return root.getSelection ? root.getSelection() : document.getSelection();
    }
}

customElements.define('widget-notepad', NotepadWidget);
