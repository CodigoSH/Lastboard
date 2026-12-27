import { escapeHtml as esc } from '../../../services/escape';
import { icon, tabsHtml } from '../infra/infra.template';
import { box, rowHtml, switchHtml } from '../SettingsContent/pageParts.template';
import { rowIcon } from '../SettingsContent/rowIcons';

type T = (key: string, params?: Record<string, string>) => string;

const sized = (svg: string, size: number) => svg.replace('<svg ', `<svg class="ic" width="${size}" height="${size}" `);
const lock = (size: number) => sized(rowIcon('password'), size);

/** People: what is shared, wherever it is said. */
export const peopleIcon = (size: number): string => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;

const eyeIcon = (size: number) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" style="fill:currentColor;stroke:none" aria-hidden="true"><path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/></svg>`;

export const shellHtml = (t: T): string => `
    <div class="pg">
        <header class="phead">
            <h1 class="ptitle">${peopleIcon(18)}<span>${esc(t('share.title'))} <em id="board"></em></span></h1>
            <nav class="tabs" id="tabs" role="tablist" aria-label="${esc(t('share.title'))}"></nav>
            <div class="acts">
                <span class="unsaved" id="unsaved" role="status"></span>
                <app-button id="save" variant="primary" disabled>${esc(t('general.save_short'))}</app-button>
                <button type="button" class="ibtn" id="hp-close" aria-label="${esc(t('general.close'))}" title="${esc(t('general.close'))}">${icon('x', 15)}</button>
            </div>
        </header>
        <div class="pstage"><div class="cut2">
            <aside class="who">
                <div class="who__l" id="people"></div>
                <div class="who__f only-m">${sized(rowIcon('sessions'), 15)}<span>${esc(t('share.phone_hint'))}</span></div>
                <div class="who__f">${lock(15)}<span>${esc(t('share.read_only'))}</span></div>
            </aside>
            <section class="stage" id="stage"></section>
        </div></div>
    </div>`;

export interface PersonRow {
    id: number;
    name: string;
    avatar: string;
    active: boolean;
    seen: number;
    total: number;
    undecided: number;
    changed: boolean;
    chosen: boolean;
}

export function peopleHtml(people: PersonRow[], t: T, num: (n: number) => string): string {
    if (!people.length) return `<div class="empty"><b>${esc(t('share.nobody'))}</b><p>${esc(t('share.nobody_hint'))}</p></div>`;
    const row = (p: PersonRow) => rowHtml({
        title: p.name,
        note: !p.active ? t('share.people_no')
            : [t('share.sees', { n: num(p.seen), total: num(p.total) }), p.undecided ? t('share.undecided', { count: num(p.undecided) }) : ''].filter(Boolean).join(' · '),
        leadHtml: `<app-avatar class="set-avatar" alt="${esc(p.name)}"${p.avatar ? ` src="${esc(p.avatar)}"` : ''}></app-avatar>`,
        afterTitleHtml: p.changed ? `<i class="mod" title="${esc(t('share.unsaved'))}"></i>` : '',
        to: String(p.id),
        ctlHtml: switchHtml('share', p.active, t('share.share_with', { person: p.name }), `data-person="${p.id}"`),
        attrs: p.chosen ? 'data-sel aria-current="true"' : '',
    });
    const some = (title: string, list: PersonRow[]) => (list.length ? box(title, list.map(row).join('')) : '');
    return some(t('share.people_yes'), people.filter(p => p.active)) + some(t('share.people_no'), people.filter(p => !p.active));
}

export type Tab = 'pick' | 'as';

export const pageTabsHtml = (tab: Tab, person: string, t: T): string =>
    tabsHtml([{ id: 'pick', label: t('share.choose') }, { id: 'as', label: t('share.see_as', { person }) }], tab, String);

/** Somebody the board is not shared with. */
export const zeroHtml = (id: number, person: string, t: T): string => `
    <div class="zero"><div class="empty">${peopleIcon(30)}<b>${esc(t('share.zero_title', { person }))}</b>
        <p>${esc(t('share.zero_text'))}</p>
        <app-button data-share="${id}">${esc(t('share.share_with', { person }))}</app-button></div></div>`;

export const stageHtml = `
    <div class="st__h"><div class="st__t"><b id="st-title"></b><span id="st-count"></span></div><div class="menu" id="copy"></div></div>
    <div id="st-note"></div>
    <div class="view" id="view"><div class="fit" id="fit"></div></div>`;

export const copyHtml = (open: boolean, others: { id: number; name: string; seen: number; total: number }[], t: T, num: (n: number) => string): string =>
    !others.length ? '' : `<button type="button" class="ibtn" data-act="copy-menu" aria-expanded="${open}">${icon('copy', 14)}${esc(t('share.copy'))}</button>`
        + (open ? `<div class="mmenu">${others.map(p => `<button type="button" class="mmenu__i" data-copy="${p.id}">${esc(p.name)}<span>${esc(t('share.of', { n: num(p.seen), total: num(p.total) }))}</span></button>`).join('')}</div>` : '');

export type Note =
    | { kind: 'as' }
    | { kind: 'new'; count: number }
    /** What was touched last: `says` is what they will see of it. */
    | { kind: 'item'; name: string; hidden: boolean; says?: string }
    | { kind: 'idle' };

export function noteHtml(n: Note, person: string, t: T, num: (n: number) => string): string {
    const line = (svg: string, bold: string, text: string, cls = '', after = '') =>
        `<div class="st__n${cls}" role="status">${svg}<span>${bold ? `<b>${esc(bold)}</b> ` : ''}${esc(text)}</span>${after}</div>`;
    switch (n.kind) {
        case 'as': return line(eyeIcon(15), '', t('share.hint_as', { person }));
        case 'new': return line(icon('alert', 15), t('share.new_items', { count: num(n.count) }), t('share.new_items_hint', { person }), ' is-new',
            `<button type="button" class="lnk" data-act="keep">${esc(t('share.keep_hidden'))}</button>`);
        case 'item': return n.hidden ? line(lock(15), `${n.name}:`, t('share.hint_hidden', { person }))
            : line(eyeIcon(15), n.says ? `${n.name}:` : '', n.says ? t(n.says, { person }) : t('share.hint_pick'));
        case 'idle': return line(eyeIcon(15), '', t('share.hint_pick'));
    }
}
