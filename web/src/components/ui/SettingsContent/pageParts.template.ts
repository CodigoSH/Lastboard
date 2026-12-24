import { escapeHtml as esc } from '../../../services/escape';
import { cornersHtml, tilesHtml, type Focus } from '../brand/brandMark';
import { rowIcon, type RowIcon } from './rowIcons';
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
    /** An inner page shows the drawing of its row in place of the one of the section. */
    icon?: RowIcon;
    /** Stands inside the corners in place of the drawing. */
    figureHtml?: string;
    actHtml?: string;
    /** An inner page has a way back, in one of the tiles behind the figure: this is what it says. */
    back?: { label: string; to: string };
}

const backHtml = ({ label, to }: { label: string; to: string }): string =>
    `<button type="button" class="set-back" data-action="page-back" aria-label="${esc(`${label}: ${to}`)}" title="${esc(label)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>`;

export const headHtml = (h: Head): string => `
        <header class="set-head" data-tone="${h.tone ?? 'idle'}">
            ${TILES}
            ${h.back ? backHtml(h.back) : ''}
            <div class="set-head__fig">${cornersHtml('set-head__frame')}${h.figureHtml ?? `<span class="set-head__icon" aria-hidden="true">${h.icon ? rowIcon(h.icon) : SECTION_ICONS[h.section]}</span>`}</div>
            <div class="set-head__text">
                <h2 tabindex="-1">${esc(h.title)}</h2>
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
    icon?: RowIcon;
    /** In place of the drawing: a dot, a picture. */
    leadHtml?: string;
    ctlHtml?: string;
    /** The page this row leads to, "account/user". With a control as well, both are there. */
    to?: string;
    /** Turned off by its owner: its name steps back. */
    off?: boolean;
    attrs?: string;
}

const line = (text: string, tone?: string, cls = '') =>
    `<span${tone || cls ? ` class="${[tone ? `is-${tone}` : '', cls].filter(Boolean).join(' ')}"` : ''}>${esc(text)}</span>`;

const chevron = (to: string) => `<svg class="set-row__go" data-to="${esc(to)}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;

/** The one row of every page: what it is, how it stands, and either the way in, the control itself, or both. */
export const rowHtml = (r: Row): string => {
    const lead = r.icon ? `<span class="set-row__lead">${rowIcon(r.icon)}</span>` : r.leadHtml ? `<span class="set-row__lead">${r.leadHtml}</span>` : '';
    const words = `${lead}
                <span class="set-row__text"><b>${esc(r.title)}${r.afterTitleHtml ?? ''}</b>${r.note ? line(r.note, r.noteTone) : ''}${(r.more ?? []).map(m => line(m.text, m.tone, m.cls)).join('')}</span>`;
    const ctl = r.ctlHtml ? `<div class="set-row__ctl">${r.ctlHtml}</div>` : '';
    const attrs = r.attrs ? ` ${r.attrs}` : '';
    const off = r.off ? ' is-off' : '';
    if (r.to && !ctl) return `
            <button type="button" class="set-row set-row--to${off}" data-to="${esc(r.to)}"${attrs}>${words}${chevron(r.to)}</button>`;
    if (r.to) return `
            <div class="set-row set-row--to set-row--both${off}"${attrs}><button type="button" class="set-row__in" data-to="${esc(r.to)}">${words}</button>${ctl}${chevron(r.to)}</div>`;
    return `
            <div class="set-row${off}"${attrs}>${words}${ctl}</div>`;
};

export interface Field {
    id: string;
    label: string;
    value?: string;
    password?: boolean;
    /** The button that shows what a password box holds. */
    eyeHtml?: string;
    placeholder?: string;
    /** More attributes of the box, as markup. */
    attrs?: string;
    /** Beside the label: an explanation. */
    tipHtml?: string;
    /** Under the box. */
    note?: string;
    noteId?: string;
    /** The id of the whole field, to hide it. */
    boxId?: string;
}

export const fieldHtml = (f: Field): string => {
    const box = `<input type="${f.password ? 'password' : 'text'}" id="${f.id}" class="settings-content__input" value="${esc(f.value ?? '')}"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''} spellcheck="false" ${f.attrs ?? 'autocomplete="off"'}>`;
    return `
                <div class="set-field"${f.boxId ? ` id="${f.boxId}"` : ''}>
                    <div class="set-field__head"><label class="settings-content__label" for="${f.id}">${esc(f.label)}</label>${f.tipHtml ?? ''}</div>
                    ${f.eyeHtml ? `<div class="pw-wrap">${box}${f.eyeHtml}</div>` : box}
                    ${f.note !== undefined ? `<p class="set-field__note"${f.noteId ? ` id="${f.noteId}"` : ''}>${esc(f.note)}</p>` : ''}
                </div>`;
};

/** Room around what is not a row: fields, a paragraph. */
export const padHtml = (html: string): string => `<div class="set-pad">${html}</div>`;

/** The end of a form: what saves it at the end of the line, what takes the thing away at the start. */
export const footHtml = (endHtml: string, startHtml = ''): string =>
    `<div class="set-foot">${startHtml || '<span></span>'}${endHtml}</div>`;

export const dotHtml = (tone: 'ok' | 'bad' | 'warn' | 'off' | 'idle'): string => `<i class="set-dot set-dot--${tone}" aria-hidden="true"></i>`;

const DRAW = {
    remove: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
};

/** A small action known by its drawing. */
export const iconButton = (kind: keyof typeof DRAW, action: string, label: string, attrs = '', about = ''): string =>
    `<button type="button" class="set-icon set-icon--${kind}" data-action="${action}" ${attrs} title="${esc(label)}" aria-label="${esc(about ? `${label}: ${about}` : label)}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DRAW[kind]}</svg></button>`;

export const switchHtml = (change: string, on: boolean, label: string, attrs = ''): string =>
    `<label class="toggle-switch"><input type="checkbox" data-change="${change}" ${attrs} aria-label="${esc(label)}" ${on ? 'checked' : ''}><span class="slider"></span></label>`;
