
import { htmlSanitizer } from '../../services/htmlSanitizer';
import { adoptSharedStyles } from '../../services/sharedStyles';
import { dashboardStore } from '../../store/dashboardStore';
import { WidgetContentHelper } from '../../services/widgetContentHelper';
import { MarkdownParser } from '../../services/MarkdownParser';
import { i18n } from '../../services/i18n';
import { accessAllows } from '../../services/access';
import { userStore } from '../../store/userStore';
import { GuardedNote, storedNoteText } from './notepadSync';
import { boardNoteIO } from './boardNoteIO';
import { noteDrafts, type NoteDraft } from './noteDrafts';
import { saveErrorMessage } from '../../services/saveError';
import { applyNoteFooter, noteFontSize, noteFooterHTML, NOTE_FRAME_CSS, watchNoteSize } from '../shell/noteFrame';

// ============================================================================
// ICONS
// ============================================================================
const ICONS = {
    lock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
    unlock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`,
    preview: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`,
    edit: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`
};

export class MarkdownWidget extends HTMLElement {
    private _itemId: number = 0;
    private _isPreviewMode: boolean = true;
    private _isLocked: boolean = true; // Default to locked (read-only)
    private _dirty: boolean = false;
    /** Every change of it also redraws the foot, so what that says cannot lag behind the text. */
    private get _isDirty(): boolean { return this._dirty; }
    private set _isDirty(v: boolean) { this._dirty = v; this.updateFooter(); }
    private _stopSize: (() => void) | undefined;
    private _note = new GuardedNote();
    private _unsubscribeStore: (() => void) | undefined;
    private _boundBeforeUnload = (e: BeforeUnloadEvent) => {
        if (this._isDirty) { e.preventDefault(); e.returnValue = ''; }
    };

    private _editor: HTMLTextAreaElement | null = null;
    private _preview: HTMLDivElement | null = null;
    private _headerActions: HTMLDivElement | null = null;
    private _lockBtn: HTMLButtonElement | null = null;
    private _togglePreviewBtn: HTMLButtonElement | null = null;

    static get observedAttributes() { return ['item-id']; }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
    }

    connectedCallback() {
        this.render();
        this.loadContent();
        this._stopSize = watchNoteSize(this, () => { this.updateSplit(); this.updateMore(); });
        // Drawn from the copy this browser kept; the real one arrives afterwards.
        this._unsubscribeStore = dashboardStore.subscribe(() => this.syncFromStore());
        window.addEventListener('beforeunload', this._boundBeforeUnload);
    }

    disconnectedCallback() {
        window.removeEventListener('beforeunload', this._boundBeforeUnload);
        this._stopSize?.();
        this._unsubscribeStore?.();
        if (this._isDirty && this._editor) noteDrafts.hold(this._itemId, { text: this._editor.value, note: this._note });
    }

    attributeChangedCallback(name: string, oldValue: string, newValue: string) {
        if (name === 'item-id' && oldValue !== newValue) {
            this._itemId = parseInt(newValue, 10);
            this.loadContent();
        }
    }

    private render() {
        if (!this.shadowRoot) return;

        const lockClass = this._isLocked ? 'locked' : 'unlocked';

        this.shadowRoot.innerHTML = `
            <style>
                :host {
                    display: flex;
                    flex-direction: column;
                    height: 100%;
                    width: 100%;
                    background: var(--lb-bg-card);
                    color: var(--lb-text-main);
                    border-radius: 12px;
                    overflow: hidden;
                    position: relative;
                    --lb-accent: var(--accent, #e8520e);
                    --lb-border: var(--border, rgba(255,255,255,0.1));
                    --lb-text-dim: var(--text-dim, rgba(255,255,255,0.5));
                }

                /* While the text is open for writing the whole tile wears a thicker
                   accent border, so nobody walks away from an editor that has not
                   saved yet. An outline, not a border: it paints over the content. */
                :host([writing]) {
                    outline: 3px solid var(--lb-accent);
                    outline-offset: -3px;
                    border-radius: var(--radius, 12px);
                }

                /* Header Actions (Top Right) */
                .header-actions {
                    position: absolute;
                    top: 8px;
                    right: 16px;
                    display: flex;
                    gap: 6px; /* Closer gap */
                    z-index: 10;
                    opacity: 0;
                    transition: opacity 0.2s ease;
                }

                :host(:hover) .header-actions {
                    opacity: 1;
                }
                
                :host(.locked) .header-actions {
                    opacity: 1;
                }

                .action-btn {
                    /* Match Notepad .dock-btn / .top-lock-btn style base */
                    background: rgba(0, 0, 0, 0.2);
                    border: 1px solid rgba(255, 255, 255, 0.05);
                    color: var(--lb-text-dim);
                    cursor: pointer;
                    width: 28px; /* Match Notepad 28px */
                    height: 28px;
                    border-radius: 6px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    transition: all 0.2s ease;
                    backdrop-filter: blur(4px);
                }

                .action-btn:hover {
                    background: rgba(255, 255, 255, 0.2);
                    color: var(--lb-text-main);
                    transform: scale(1.05); /* Match Notepad hover effect */
                }

                .action-btn.active {
                    background: var(--lb-accent);
                    color: #fff;
                    border-color: var(--lb-accent);
                }

                /* Lock Button Specifics - Match Notepad .top-lock-btn */
                .action-btn.lock-btn {
                    /* Default (Unlocked/Edit Mode) -> Red/Alert hint */
                    color: #ff453a; 
                    background: rgba(255, 69, 58, 0.15); 
                    border-color: rgba(255, 69, 58, 0.3);
                }
                .action-btn.lock-btn.locked {
                    /* Locked (Safe Mode) -> Dim/Gray */
                    color: var(--lb-text-dim); 
                    background: rgba(0,0,0,0.2); 
                    border-color: rgba(255,255,255,0.05);
                }
                .action-btn.lock-btn.locked:hover {
                    background: rgba(255,255,255,0.1);
                    color: var(--lb-text-main);
                }

                .action-btn svg {
                    width: 14px; /* Match Notepad icon size */
                    height: 14px;
                }

                /* Hide Lock Button in Edit Mode (Grid Editing) */
                :host([data-editing="true"]) .action-btn.lock-btn {
                    display: none !important;
                }

                .editor-container {
                    flex-grow: 1;
                    position: relative;
                    overflow: hidden;
                    display: flex;
                    flex-direction: column;
                    padding-top: 20px; 
                }

                textarea.editor {
                    flex-grow: 1;
                    width: 100%;
                    height: 100%;
                    background: transparent !important;
                    background-color: transparent !important;
                    border: none !important;
                    color: var(--lb-text-main);
                    caret-color: var(--lb-accent);
                    font-family: 'JetBrains Mono', 'Fira Code', monospace;
                    font-size: 14px;
                    padding: 16px;
                    resize: none;
                    outline: none !important;
                    box-shadow: none !important;
                    box-sizing: border-box;
                    line-height: 1.6;
                }

                textarea.editor:disabled {
                    opacity: 0.7; 
                    cursor: default;
                }

                .preview {
                    position: absolute;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    padding: 12px 14px;
                    overflow-y: auto;
                    box-sizing: border-box;
                    display: none;
                    font-family: var(--lb-font-sans, system-ui, sans-serif);
                    line-height: 1.6;
                    background: var(--lb-bg-card); 
                    z-index: 5;
                }

                .preview.locked {
                    overflow-y: hidden;
                }

                .preview.locked:hover {
                    overflow-y: auto;
                }

                /* Markdown Styles for Preview */
                .preview h1, .preview h2, .preview h3 { margin-top: 1em; margin-bottom: 0.5em; color: var(--lb-text-header); font-weight: 600; }
                /* Hug the top: no dead space above the first block (the lock button floats over the corner). */
                .preview > *:first-child { margin-top: 0; }
                .preview h1 { font-size: 1.6em; border-bottom: 1px solid var(--lb-border); padding-bottom: 0.3em; }
                .preview h2 { font-size: 1.4em; }
                .preview h3 { font-size: 1.2em; }
                .preview p { margin-bottom: 1em; }
                .preview ul, .preview ol { padding-left: 24px; margin-bottom: 1em; }
                .preview li { margin-bottom: 4px; }
                .preview blockquote { border-left: 3px solid var(--lb-accent); margin: 0 0 1em 0; padding-left: 12px; color: var(--lb-text-dim); font-style: italic; }
                .preview code { background: rgba(255,255,255,0.1); padding: 2px 5px; border-radius: 4px; font-family: 'JetBrains Mono', monospace; font-size: 0.9em; }
                .preview pre { background: rgba(0,0,0,0.3); padding: 12px; border-radius: 6px; overflow-x: auto; margin-bottom: 1em; }
                .preview pre code { background: transparent; padding: 0; }
                .preview img { max-width: 100%; border-radius: 6px; margin: 8px 0; }
                .preview a { color: var(--lb-accent); text-decoration: none; }
                .preview a:hover { text-decoration: underline; }
                .preview hr { border: none; border-top: 1px solid var(--lb-border); margin: 16px 0; }
                .preview .checklist-item { display: flex; align-items: start; gap: 8px; margin-bottom: 6px; }
                .preview .checklist-item input { margin-top: 5px; cursor: default; }

                @keyframes pulse { 0% { opacity: 0.6; } 50% { opacity: 1; } 100% { opacity: 0.6; } }

                /* The frame that follows the tile's size (foot and fade). */
                ${NOTE_FRAME_CSS}
                :host([data-rows="2"]) .editor-container { padding-top: 0; }
                :host([data-font="small"]) textarea.editor, :host([data-font="small"]) .preview { font-size: 12px; }
                :host([data-font="large"]) textarea.editor, :host([data-font="large"]) .preview { font-size: 17px; }
                :host([data-split]) textarea.editor { display: block !important; visibility: visible !important; width: 50%; }
                :host([data-split]) .preview { display: block !important; left: auto; inset-inline-start: 50%; width: 50%; border-inline-start: 1px solid var(--lb-border); }
                :host([data-split]) #nf-preview { display: none; }
            </style>

            <div class="header-actions">
                <button class="action-btn toggle-preview" title="${i18n.t('widget.markdown.tool.toggle_preview')}" style="${this._isLocked ? 'display:none' : ''}">
                    ${ICONS.preview}
                </button>
                ${accessAllows(userStore.getUser(), 'board_edit') ? `<button class="action-btn lock-btn ${lockClass}" title="${this._isLocked ? i18n.t('widget.markdown.tool.unlock') : i18n.t('widget.markdown.tool.lock')}">
                    ${this._isLocked ? ICONS.lock : ICONS.unlock}
                </button>` : ''}
            </div>

            <div class="editor-container">
                <textarea class="editor" name="markdown-source" autocomplete="off" placeholder="${i18n.t('widget.markdown.placeholder')}" style="${this._isLocked ? 'display:none' : ''}"></textarea>
                <div class="preview fade-box ${this._isLocked ? 'visible' : ''}"></div>
            </div>
            ${noteFooterHTML((k, p) => i18n.t(k, p), true)}
        `;

        this._editor = this.shadowRoot.querySelector('.editor');
        this._preview = this.shadowRoot.querySelector('.preview');
        this._headerActions = this.shadowRoot.querySelector('.header-actions');
        this._lockBtn = this.shadowRoot.querySelector('.lock-btn');
        this._togglePreviewBtn = this.shadowRoot.querySelector('.toggle-preview');

        this.bindEvents();
    }

    private bindEvents() {
        this._editor?.addEventListener('input', () => this.handleInput());
        this._preview?.addEventListener('scroll', () => this.updateMore());
        this.bindFrame();
        this._editor?.addEventListener('keydown', (e) => this.handleKeydown(e));

        this._headerActions?.addEventListener('click', (e) => {
            const btn = (e.target as Element).closest('.action-btn');
            if (!btn) return;

            if (btn.classList.contains('toggle-preview')) {
                this.togglePreview();
            } else if (btn.classList.contains('lock-btn')) {
                this.toggleLock();
            }
        });
    }

    private handleInput() {
        if (this._isLocked) return;
        this._isDirty = true;
        // No auto-save. Only save on lock.

        // Live update preview if visible (optional, keeping it manual toggle mostly for perf)
        if (this._isPreviewMode || this.hasAttribute('data-split')) {
            this.updatePreview();
        }
    }

    private handleKeydown(e: KeyboardEvent) {
        if (this._isLocked) return;

        if (e.key === 'Tab') {
            e.preventDefault();
            this.insertText('  ');
        }

        if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault();
            this.save();
        }
    }

    private insertText(text: string) {
        if (!this._editor) return;
        const start = this._editor.selectionStart;
        const end = this._editor.selectionEnd;
        const val = this._editor.value;

        this._editor.value = val.substring(0, start) + text + val.substring(end);
        this._editor.selectionStart = this._editor.selectionEnd = start + text.length;

        this.handleInput();
    }

    private togglePreview() {
        this._isPreviewMode = !this._isPreviewMode;

        if (this._togglePreviewBtn) {
            this._togglePreviewBtn.classList.toggle('active', this._isPreviewMode);
        }

        // Apply View State
        this.applyViewState();
    }

    private updatePreview() {
        if (this._editor && this._preview) {
            try {
                this._preview.innerHTML = htmlSanitizer.sanitize(MarkdownParser.parse(this._editor.value));
            } catch (e) {
                console.error('Markdown parsing failed', e);
                this._preview.innerHTML = `<div class="error">${i18n.t('widget.markdown.error.preview')}</div>`;
            }
        }
    }

    private applyViewState() {
        if (this._preview) {
            this._preview.classList.toggle('locked', this._isLocked);
        }

        if (this._isPreviewMode) {
            this.updatePreview();
            if (this._preview) {
                this._preview.classList.add('visible');
                this._preview.style.display = 'block';
            }
            if (this._editor) {
                this._editor.style.display = 'none';
                this._editor.style.visibility = 'hidden';
            }
        } else {
            if (this._preview) {
                this._preview.classList.remove('visible');
                this._preview.style.display = 'none';
            }
            if (this._editor) {
                this._editor.style.display = 'block';
                this._editor.style.visibility = 'visible';
            }
        }
        this.applyLook();
        this.updateSplit();
        this.updateFooter();
        this.updateMore();
    }

    private toggleLock() {
        this._isLocked = !this._isLocked;
        this.showLockState(true);

        // Save if locking
        if (this._isLocked && this._isDirty) {
            this.save();
        }
    }

    private showLockState(takeFocus: boolean) {
        this.toggleAttribute('writing', !this._isLocked);

        // Update Editor State
        if (this._editor) {
            this._editor.disabled = this._isLocked;
        }

        // Update Button UI
        if (this._lockBtn) {
            this._lockBtn.innerHTML = this._isLocked ? ICONS.lock : ICONS.unlock;
            this._lockBtn.title = this._isLocked ? i18n.t('widget.markdown.tool.unlock') : i18n.t('widget.markdown.tool.lock');

            if (this._isLocked) {
                this._lockBtn.classList.add('locked');
                this._lockBtn.classList.remove('unlocked');
            } else {
                this._lockBtn.classList.remove('locked');
                this._lockBtn.classList.add('unlocked');
            }
        }

        // Handle Mode Switching
        if (this._isLocked) {
            // Locked = Preview Mode Force
            this._isPreviewMode = true;
            if (this._togglePreviewBtn) this._togglePreviewBtn.style.display = 'none';
        } else {
            // Unlocked = Edit Mode Force
            this._isPreviewMode = false;
            if (this._togglePreviewBtn) {
                this._togglePreviewBtn.style.display = 'flex';
                this._togglePreviewBtn.classList.remove('active');
            }
            // Auto focus
            if (takeFocus) this._editor?.focus();
        }

        // Apply visual changes
        this.applyViewState();
    }

    private currentItem() {
        return dashboardStore.getState().items.find((i) => i.id === this._itemId);
    }

    private loadContent() {
        if (!this._itemId) return;
        // Only an editor with somewhere to show it: the grid also makes copies it never draws.
        const draft = this._editor ? noteDrafts.take(this._itemId) : undefined;
        if (draft) {
            this.restore(draft);
            return;
        }
        const item = this.currentItem();

        // Not drawn yet: connectedCallback reads it again once there is an editor.
        if (item && this._editor) {
            const stored = storedNoteText(item.content);
            this._note.load(stored);
            this._editor.value = stored ?? '';
        }

        // Apply visibility state initially based on the lock defaults
        this.applyViewState();
    }

    /**
     * Back as it was left: open, because locked would read as saved. It does not
     * take the focus, as the person may be typing somewhere else.
     */
    private restore(draft: NoteDraft) {
        if (!this._editor) return;
        this._note = draft.note;
        this._editor.value = draft.text;
        this._isDirty = true;
        this._isLocked = false;
        this.showLockState(false);
        // A save that was on its way when the tile was moved is the old editor's, and it finishes for the note
        // this one now holds: if it stored what is shown, there is nothing left unsaved.
        const shown = this._editor.value;
        void this._note.settled().then(() => {
            if (this._editor && this._editor.value === shown && this._note.stores(draft.text)) this._isDirty = false;
        });
    }

    /** Follows the stored text, and never replaces unsaved edits. */
    private syncFromStore() {
        if (!this._editor || !this._itemId) return;
        const item = this.currentItem();
        if (!item) return;
        // The settings change while the text does not.
        this.applyLook();
        const newer = this._note.follow(storedNoteText(item.content), this._isDirty);
        if (!newer) return;
        this._editor.value = newer.text ?? '';
        if (this._isPreviewMode) this.updatePreview();
        this.updateMore();
    }

    /** The foot says what state the text is in, and offers the preview, the save and the lock. */
    private updateFooter() {
        const root = this.shadowRoot;
        if (!root) return;
        applyNoteFooter(root, { locked: this._isLocked, dirty: this._dirty, mayWrite: accessAllows(userStore.getUser(), 'board_edit') }, (k, p) => i18n.t(k, p));
        const lock = root.getElementById('nf-lock');
        if (lock) {
            lock.innerHTML = this._isLocked ? ICONS.lock : ICONS.unlock;
            lock.title = this._isLocked ? i18n.t('widget.markdown.tool.unlock') : i18n.t('widget.markdown.tool.lock');
        }
        const preview = root.getElementById('nf-preview');
        if (preview) {
            preview.hidden = this._isLocked;
            preview.textContent = i18n.t(this._isPreviewMode ? 'widget.markdown.show_source' : 'widget.markdown.show_preview');
            preview.title = i18n.t('widget.markdown.tool.toggle_preview');
        }
    }

    /** The letter size the settings ask for. */
    private applyLook() {
        const content = WidgetContentHelper.parse(this.currentItem()?.content) as Record<string, unknown>;
        const font = noteFontSize(content.fontSize);
        if (font === 'medium') this.removeAttribute('data-font'); else this.setAttribute('data-font', font);
    }

    /** Open and wide enough: the source and the preview side by side, the preview following every key. */
    private updateSplit() {
        const on = !this._isLocked && this.hasAttribute('data-wide');
        this.toggleAttribute('data-split', on);
        if (on) this.updatePreview();
    }

    /** More text than the tile shows, with the text read-only: the last lines fade. */
    private updateMore() {
        const p = this._preview;
        if (!p) return;
        this.toggleAttribute('data-more', this._isLocked && p.scrollHeight - p.scrollTop - p.clientHeight > 2);
    }

    /** The foot's own buttons. */
    private bindFrame() {
        const root = this.shadowRoot;
        if (!root) return;
        let last = 0;
        root.getElementById('nf-lock')?.addEventListener('click', (e) => {
            e.preventDefault();
            const now = Date.now();
            if (now - last < 300) return;
            last = now;
            this.toggleLock();
        });
        root.getElementById('nf-preview')?.addEventListener('click', () => { if (!this._isLocked) this.togglePreview(); });
        root.getElementById('nf-save')?.addEventListener('click', () => { if (!this._isLocked) void this.save(); });
    }

    private async save() {
        if (!this._itemId || !this._editor || !this.currentItem()) return;
        const text = this._editor.value;

        try {
            const saved = await this._note.save(text, boardNoteIO(this._itemId, (content, next) => WidgetContentHelper.setMarkdownText(content, next)));
            if (saved) noteDrafts.saved(this._itemId, text);
            // What was typed while the save was on its way is still unsaved.
            if (saved && this._editor.value === text) this._isDirty = false;
        } catch (err) {
            window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error');
            // Locked would read as saved.
            if (this._isLocked) this.toggleLock();
        }
    }
}

customElements.define('widget-markdown', MarkdownWidget);
