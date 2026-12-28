import { escapeHtml as esc } from '../../../services/escape';
import { serviceLogoHtml } from '../../../services/serviceLogo';
import { CATEGORIES, grouped, search, type Entry } from '../../../widgets/catalogue';

/** Where a service that is not here is asked for. */
const SUPPORT_URL = 'https://support.codigosh.com/codigosh/lastboard';

type T = (key: string, params?: Record<string, string>) => string;

/** What the window shows now: what is searched, and the category chosen in the menu. */
export interface Look { query: string; category: string; menu: boolean }

const icon = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const DRAWINGS: Record<string, string> = {
    all: icon('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
    basic: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    infra: icon('<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01M6 17h.01"/>'),
    net: icon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>'),
    media: icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 9l5 3-5 3z"/>'),
    home: icon('<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M10 20v-6h4v6"/>'),
    other: icon('<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>'),
};

const askLink = (text: string, cls: string) => `<a class="${cls}" href="${SUPPORT_URL}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;

/** The window, with its list still to be filled. The stylesheet is injected by the caller. */
export const addWidgetTemplate = (css: string, entries: Entry[], menu: boolean, t: T): string => `
            <style>${css}</style>
            <dialog class="dialog-base${menu ? ' menu-on' : ''}" id="modal" aria-labelledby="add-widget-title">
                <div class="header">
                    <h3 class="modal-title" id="add-widget-title">${esc(t('action.add_widget'))}</h3>
                    <label class="search">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
                        <input type="text" id="search" placeholder="${esc(t('widget.add.search'))}" aria-label="${esc(t('widget.add.search'))}" autocomplete="off" spellcheck="false" autofocus>
                    </label>
                    <button class="modal-close" id="close-btn" aria-label="${esc(t('general.close'))}">
                        <svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: currentColor;"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
                    </button>
                </div>
                <div class="body">${menu ? menuHtml(entries, t) : ''}<div id="list"></div></div>
                <div class="foot"><span id="hint"></span>${askLink(t('widget.add.missing'), 'link')}</div>
            </dialog>`;

function menuHtml(entries: Entry[], t: T): string {
    const item = (category: string, name: string, count: number) => `<button type="button" data-category="${esc(category)}" aria-pressed="false">${DRAWINGS[category] ?? DRAWINGS.other}<span>${esc(name)}</span><small>${count}</small></button>`;
    return `<div class="menu" role="group" aria-label="${esc(t('action.add_widget'))}">${item('all', t('infra.filter_all'), entries.length)}`
        + `${grouped(entries, true).map(g => item(g.category, t(CATEGORIES[g.category]!), g.entries.length)).join('')}</div>`;
}

function cardHtml(x: Entry, first: boolean): string {
    const logo = x.service?.icon ?? x.widget.logo;
    return `<button type="button" class="card${first ? ' first' : ''}" data-id="${esc(x.id)}">`
        + (logo ? serviceLogoHtml(logo) : `<span class="icon-container">${x.widget.icon}</span>`)
        + `<span class="text"><span class="name">${esc(x.name)}</span><span class="desc">${esc(x.about)}</span></span></button>`;
}

const gridHtml = (entries: Entry[], first = false) => `<div class="grid">${entries.map((x, i) => cardHtml(x, first && i === 0)).join('')}</div>`;

/** The cards: what a search finds, a category, or all of them by group. */
export function listHtml(entries: Entry[], look: Look, t: T): string {
    if (look.query.trim()) {
        const found = search(entries, look.query, t);
        return found.length ? gridHtml(found, true) : nothingHtml(entries, look.query.trim(), t);
    }
    if (look.category !== 'all') return gridHtml(entries.filter(x => x.category === look.category));
    return grouped(entries, look.menu).map(g => `<section><h4>${esc(t(CATEGORIES[g.category]!))}</h4>${gridHtml(g.entries)}</section>`).join('');
}

/** Nothing by that name: the API widget may read it, for who has it, and it can be asked for. */
function nothingHtml(entries: Entry[], query: string, t: T): string {
    const api = entries.some(x => x.id === 'api');
    return `<div class="empty" role="status"><h4>${esc(t('widget.add.none', { query }))}</h4>${api ? `<p>${esc(t('widget.add.none_text'))}</p>` : ''}`
        + `<div>${askLink(t('widget.add.ask'), 'tool')}${api ? `<button type="button" class="tool main" data-id="api">${esc(t('widget.add.use_api'))}</button>` : ''}</div></div>`;
}
