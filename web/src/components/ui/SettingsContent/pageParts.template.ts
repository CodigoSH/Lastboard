import { escapeHtml as esc } from '../../../services/escape';
import { cornersHtml, tilesHtml, type Focus } from '../brand/brandMark';
import { SECTION_ICONS, type Section } from './sectionIcons';

/**
 * What every page of the settings is made of: a head that says how its subject stands, always as tall, and boxes of
 * rows, each with what it is on one side and the one thing done to it on the other.
 *
 * Pure: words arrive already translated and are escaped here. The parameters named `Html` are markup and are not.
 */
export type Tone = 'ok' | 'bad' | 'warn' | 'accent' | 'idle';

const AROUND: Focus = { x: 78, y: 66, reach: 250, hole: 46 };
const TILES = tilesHtml({ ...AROUND, after: -10 }, AROUND);

export interface Head {
    section: Section;
    /** The subject, or its state when there is one to say. */
    title: string;
    note?: string;
    tone?: Tone;
    /** Stands inside the corners in place of the drawing of the section. */
    figureHtml?: string;
    actHtml?: string;
}

export const headHtml = (h: Head): string => `
        <header class="set-head" data-tone="${h.tone ?? 'idle'}">
            ${TILES}
            <div class="set-head__fig">${cornersHtml('set-head__frame')}${h.figureHtml ?? `<span class="set-head__icon" aria-hidden="true">${SECTION_ICONS[h.section]}</span>`}</div>
            <div class="set-head__text">
                <h2>${esc(h.title)}</h2>
                ${h.note ? `<p><span id="set-head-note">${esc(h.note)}</span></p>` : ''}
            </div>
            ${h.actHtml ? `<div class="set-head__act">${h.actHtml}</div>` : ''}
        </header>`;

export const pageHtml = (head: Head, bodyHtml = ''): string => `
    <div class="set-page">${headHtml(head)}
        ${bodyHtml}
    </div>`;

/** A subject: its name on the border, its rows from edge to edge. */
export const box = (title: string, bodyHtml: string, id = ''): string =>
    `<section class="bento-card set-box"${id ? ` id="${id}"` : ''}><h3 class="settings-content__title">${esc(title)}</h3>${bodyHtml}</section>`;

export interface Row {
    title: string;
    note?: string;
    noteTone?: 'bad' | 'ok';
    /** Lines under the note, each its own. */
    more?: Array<{ text: string; tone?: 'bad' | 'ok'; cls?: string }>;
    /** Beside the title: a label, a version, an explanation. */
    afterTitleHtml?: string;
    leadHtml?: string;
    ctlHtml?: string;
    /** Turned off by its owner: its name steps back. */
    off?: boolean;
    attrs?: string;
    noteId?: string;
    fold?: Fold;
}

/** What a row opens under itself. */
export interface Fold {
    id: string;
    open: boolean;
    html: string;
}

const line = (text: string, tone?: string, cls = '', id = '') =>
    `<span${id ? ` id="${id}"` : ''}${tone || cls ? ` class="${[tone ? `is-${tone}` : '', cls].filter(Boolean).join(' ')}"` : ''}>${esc(text)}</span>`;

export const rowHtml = (r: Row): string => `
            <div class="set-row${r.off ? ' is-off' : ''}"${r.attrs ? ` ${r.attrs}` : ''}>
                ${r.leadHtml ?? ''}
                <div class="set-row__text"><b>${esc(r.title)}${r.afterTitleHtml ?? ''}</b>${r.note ? line(r.note, r.noteTone, '', r.noteId) : ''}${(r.more ?? []).map(m => line(m.text, m.tone, m.cls)).join('')}</div>
                ${r.ctlHtml ? `<div class="set-row__ctl">${r.ctlHtml}</div>` : ''}
            </div>${r.fold ? `
            <div class="set-fold${r.fold.open ? ' is-open' : ''}" id="fold-${r.fold.id}"><div${r.fold.open ? '' : ' inert'}><div class="set-fold__in">${r.fold.html}</div></div></div>` : ''}`;

export const dotHtml = (tone: 'ok' | 'bad' | 'warn' | 'off' | 'idle'): string => `<i class="set-dot set-dot--${tone}" aria-hidden="true"></i>`;

/** Opens and closes a fold, and says which of the two it will do. `about` names the row for a screen reader. */
export const foldButton = (id: string, open: boolean, words: { open: string; close: string; about: string }): string =>
    `<app-button data-action="toggle-fold" data-fold="${id}" data-open="${esc(words.open)}" data-close="${esc(words.close)}" data-about="${esc(words.about)}"
                    aria-expanded="${open}" aria-label="${esc(`${open ? words.close : words.open}: ${words.about}`)}">${esc(open ? words.close : words.open)}</app-button>`;

const DRAW = {
    edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z"/>',
    remove: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
};

/** A small action known by its drawing. */
export const iconButton = (kind: keyof typeof DRAW, action: string, label: string, attrs = '', about = ''): string =>
    `<button type="button" class="set-icon set-icon--${kind}" data-action="${action}" ${attrs} title="${esc(label)}" aria-label="${esc(about ? `${label}: ${about}` : label)}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DRAW[kind]}</svg></button>`;

export const switchHtml = (change: string, on: boolean, label: string, attrs = ''): string =>
    `<label class="toggle-switch"><input type="checkbox" data-change="${change}" ${attrs} aria-label="${esc(label)}" ${on ? 'checked' : ''}><span class="slider"></span></label>`;
