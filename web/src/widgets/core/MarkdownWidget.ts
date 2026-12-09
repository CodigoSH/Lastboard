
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
import { drawNoteFoot, noteFontSize, NOTE_FRAME_CSS, noteShows, saveKeys, tightBlocks, watchNoteSize } from '../shell/noteFrame';
import { shortSpan } from '../../services/serviceWidgets';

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
    private set _isDirty(v: boolean) { this._dirty = v; this._failed = false; this.updateFooter(); }
    /** The last save did not go through: the foot offers to try again until something else is typed. */
    private _failed = false;
    private _clock: ReturnType<typeof setInterval> | undefined;
    private _unsubscribeI18n: (() => void) | undefined;
    private _lastLockTime = 0;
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
        this._stopSize = watchNoteSize(this, () => { this.updateView(); this.updateFooter(); });
        // "Saved 2 min ago" gets older on its own.
        this._clock = setInterval(() => this.updateFooter(), 30_000);
        this._unsubscribeI18n = i18n.subscribe(() => this.applyWords());
        // Drawn from the copy this browser kept; the real one arrives afterwards.
        this._unsubscribeStore = dashboardStore.subscribe(() => this.syncFromStore());
        window.addEventListener('beforeunload', this._boundBeforeUnload);
    }

    disconnectedCallback() {
        window.removeEventListener('beforeunload', this._boundBeforeUnload);
        this._stopSize?.();
        clearInterval(this._clock);
        this._unsubscribeI18n?.();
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
                    border-radius: var(--radius, 8px);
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

                /* One pane at a time, or the source and the preview side by side: data-view says which. */
                .editor-container {
                    flex: 1;
                    min-height: 0;
                    display: grid;
                    grid-template-columns: minmax(0, 1fr);
                    grid-template-rows: minmax(0, 1fr);
                }
                :host([data-view="split"]) .editor-container { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
                .pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
                :host([data-view="preview"]) .pane.source, :host([data-view="source"]) .pane.drawn { display: none; }
                :host([data-view="split"]) .pane.drawn { border-inline-start: 1px solid var(--border); }
                .pane h4 { display: none; margin: 0; padding: 7px 14px 0; font: 400 9px/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--text-dim); }
                :host([data-view="split"]) .pane h4 { display: block; }

                textarea.editor {
                    flex: 1;
                    min-height: 0;
                    width: 100%;
                    margin: 0;
                    padding: 8px 14px;
                    box-sizing: border-box;
                    background: transparent !important;
                    border: none !important;
                    outline: none !important;
                    box-shadow: none !important;
                    resize: none;
                    color: var(--text-main);
                    caret-color: var(--lb-accent);
                    font-family: var(--font-mono);
                    font-size: calc(var(--note-fs) - 1px);
                    line-height: 1.6;
                }
                :host([data-sans]) textarea.editor { font-family: var(--font-sans); font-size: var(--note-fs); }

                .preview {
                    flex: 1;
                    min-height: 0;
                    padding: 8px 14px;
                    box-sizing: border-box;
                    overflow-y: auto;
                }
                .preview.locked { overflow-y: hidden; }
                .preview.locked:hover { overflow-y: auto; }
                .preview .checklist-item { display: flex; align-items: center; gap: 8px; margin: 1px 0; }

                /* The frame that follows the tile's size (foot and fade), and how the text reads. */
                ${NOTE_FRAME_CSS}
            </style>

            <div class="header-actions float-lock">
                <button class="action-btn toggle-preview" style="${this._isLocked ? 'display:none' : ''}">
                    ${ICONS.preview}
                </button>
                ${accessAllows(userStore.getUser(), 'board_edit') ? `<button class="action-btn lock-btn ${lockClass}" title="${this._isLocked ? i18n.t('widget.markdown.tool.unlock') : i18n.t('widget.markdown.tool.lock')}">
                    ${this._isLocked ? ICONS.lock : ICONS.unlock}
                </button>` : ''}
            </div>

            <div class="editor-container">
                <div class="pane source"><h4 data-word="widget.markdown.show_source"></h4>
                    <textarea class="editor" name="markdown-source" autocomplete="off"></textarea></div>
                <div class="pane drawn"><h4 data-word="widget.markdown.show_preview"></h4>
                    <div class="preview prose fade-box"></div></div>
            </div>

            <div class="foot" id="note-foot"></div>
        `;

        this._editor = this.shadowRoot.querySelector('.editor');
        this._preview = this.shadowRoot.querySelector('.preview');
        this._headerActions = this.shadowRoot.querySelector('.header-actions');
        this._lockBtn = this.shadowRoot.querySelector('.lock-btn');
        this._togglePreviewBtn = this.shadowRoot.querySelector('.toggle-preview');

        this.bindEvents();
        this.applyWords();
    }

    private bindEvents() {
        this._editor?.addEventListener('input', () => this.handleInput());
        this._preview?.addEventListener('scroll', () => this.updateMore());
        const foot = this.shadowRoot?.querySelector('#note-foot');
        foot?.addEventListener('click', (e) => {
            const act = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
            if (act === 'lock') this.pressLock();
            else if (act === 'view' && !this._isLocked) this.togglePreview();
            else if (act === 'save' && !this._isLocked) void this.save();
        });
        this._editor?.addEventListener('keydown', (e) => this.handleKeydown(e));

        this._headerActions?.addEventListener('click', (e) => {
            const btn = (e.target as Element).closest('.action-btn');
            if (!btn) return;

            if (btn.classList.contains('toggle-preview')) {
                this.togglePreview();
            } else if (btn.classList.contains('lock-btn')) {
                this.pressLock();
            }
        });
    }

    private handleInput() {
        if (this._isLocked) return;
        this._isDirty = true;
        // No auto-save. Only save on lock.

        if (this._view() !== 'source') this.updatePreview();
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
                this._preview.innerHTML = htmlSanitizer.sanitize(tightBlocks(MarkdownParser.parse(this._editor.value)));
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

        this.applyLook();
        if (this._view() !== 'source') this.updatePreview();
        this.updateMore();
    }

    /** What is on screen: the text as it reads, its source, or both when it is open and there is room. */
    private _view(): 'preview' | 'source' | 'split' {
        if (!this._isLocked && this.hasAttribute('data-wide') && !this.hasAttribute('data-nofoot') && noteShows(this.settings(), 'split')) return 'split';
        return this._isPreviewMode ? 'preview' : 'source';
    }

    private updateView() {
        const view = this._view();
        const before = this.getAttribute('data-view');
        this.setAttribute('data-view', view);
        if (view !== 'source' && view !== before) this.updatePreview();
        this.updateMore();
    }

    /** One press is one change: a double click does not open the text and lock it again. */
    private pressLock() {
        const now = Date.now();
        if (now - this._lastLockTime < 300) return;
        this._lastLockTime = now;
        this.toggleLock();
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
        if (this._view() !== 'source') this.updatePreview();
        this.updateFooter();
        this.updateMore();
    }

    /** What the widget's settings hold, and when the text was last saved. */
    private settings(): Record<string, unknown> {
        return WidgetContentHelper.parse(this.currentItem()?.content ?? {});
    }

    private mayWrite(): boolean {
        return accessAllows(userStore.getUser(), 'board_edit');
    }

    /** The foot says what state the text is in, and offers the preview, the save and the lock. */
    private updateFooter() {
        const content = this.settings();
        drawNoteFoot(this.shadowRoot?.querySelector('#note-foot') ?? null, {
            locked: this._isLocked, dirty: this._dirty, failed: this._failed, mayWrite: this.mayWrite(),
            savedAt: Number(content.savedAt) || 0, now: Date.now(), keys: saveKeys(),
            view: this._isLocked || this._view() === 'split' ? undefined : this._isPreviewMode ? 'source' : 'preview',
        }, { t: (key, params) => i18n.t(key, params), span: shortSpan });
    }

    /** The letter and the parts of the frame the settings ask for. */
    private applyLook() {
        const content = this.settings();
        this.setAttribute('data-font', noteFontSize(content.fontSize));
        this.toggleAttribute('data-nofoot', !noteShows(content, 'foot'));
        this.toggleAttribute('data-sans', !noteShows(content, 'mono'));
        this.updateView();
        this.updateFooter();
    }

    /** More text than the tile shows, with the text read-only: the last lines fade. */
    private updateMore() {
        const p = this._preview;
        if (!p) return;
        this.toggleAttribute('data-more', this._isLocked && noteShows(this.settings(), 'fade') && p.scrollHeight - p.scrollTop - p.clientHeight > 2);
    }

    /** The words of the frame, in the language the board is in now. The text is the person's and stays. */
    private applyWords() {
        const root = this.shadowRoot;
        if (!root) return;
        if (this._editor) this._editor.placeholder = i18n.t('widget.markdown.placeholder');
        root.querySelectorAll<HTMLElement>('h4[data-word]').forEach((h) => { h.textContent = i18n.t(h.dataset.word!); });
        if (this._togglePreviewBtn) this._togglePreviewBtn.title = i18n.t('widget.markdown.tool.toggle_preview');
        if (this._lockBtn) this._lockBtn.title = i18n.t(this._isLocked ? 'widget.markdown.tool.unlock' : 'widget.markdown.tool.lock');
        this.updateFooter();
    }

    private async save() {
        if (!this._itemId || !this._editor || !this.currentItem()) return;
        const text = this._editor.value;

        try {
            const saved = await this._note.save(text, boardNoteIO(this._itemId, (content, next) => WidgetContentHelper.merge(WidgetContentHelper.setMarkdownText(content, next), { savedAt: Date.now() })));
            if (saved) noteDrafts.saved(this._itemId, text);
            // What was typed while the save was on its way is still unsaved.
            if (saved && this._editor.value === text) this._isDirty = false;
        } catch (err) {
            this._failed = true;
            window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error');
            // Locked would read as saved.
            if (this._isLocked) this.toggleLock();
            this.updateFooter();
        }
    }
}

customElements.define('widget-markdown', MarkdownWidget);
