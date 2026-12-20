/**
 * BookmarkGrid Component Template
 */

import { GridItem } from '../../../types';
import { i18n } from '../../../services/i18n';
import { escapeHtml as esc, safeBorderWidth, safeColor, safeUrl } from '../../../services/escape';
import { accessAllows, widgetAllowed } from '../../../services/access';
import { statusCorner } from '../../../services/bookmarkContent';
import { resolveIconUrl } from '../../../services/iconUrl';
import { userStore } from '../../../store/userStore';
import { insideStyle, itemStyle, readLook, tileClass, tileStyle } from '../../../services/widgetLook';
import { cleanWidgetTitle, widgetTakesPill } from '../../../services/widgetTitle';
import { chosenPlace, pillName, weatherPlaces } from '../../../services/weatherPlaces';

/** A bookmark's or a section's look: its border, then what else its owner chose. */
const itemLook = (data: any, isEditing: boolean) => {
    const look = readLook(data);
    return { css: `${borderStyle(data ?? {}, isEditing)} ${itemStyle(look, isEditing)}`, side: tileClass(look, isEditing) };
};

/**
 * The border an item was given, as the variables its edge is drawn from: its own border and its pill's read the
 * same ones, so the line goes round both. While editing, none is given.
 */
const borderStyle = (data: { borderColor?: unknown; borderWidth?: unknown }, isEditing: boolean) => {
    if (isEditing) return '';
    const color = safeColor(data.borderColor);
    const width = safeBorderWidth(data.borderWidth);
    return [
        color && color !== '#333333' ? `--edge: ${color};` : '',
        width !== undefined ? `--edge-w: ${width}px;` : '',
    ].join(' ');
};

const ICON_EDIT = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>`;
const ICON_TRASH = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>`;
const ICON_MOVE = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path><polyline points="10 17 15 12 10 7"></polyline><line x1="15" y1="12" x2="3" y2="12"></line></svg>`;
const ICON_CHEVRON = `<svg class="widget-title__chevron" viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
const ICON_KEBAB = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><circle cx="12" cy="5" r="1.7"></circle><circle cx="12" cy="12" r="1.7"></circle><circle cx="12" cy="19" r="1.7"></circle></svg>`;

/** Selection checkbox shown on each card in selection mode (top-left corner). */
const selectBox = (id: number, selected: boolean) =>
    `<button class="select-box tick${selected ? ' checked' : ''}" data-id="${id}" aria-pressed="${selected}" title="${i18n.t('bookmark.select') || 'Select'}"></button>`;

/** The per-card control in edit mode: a kebab (opens the actions menu) in normal
 *  edit, or a selection checkbox in selection mode. */
const cardControl = (id: number, isEditing: boolean, selecting: boolean, selected: boolean) => {
    if (!isEditing) return '';
    if (selecting) return selectBox(id, selected);
    return `<button class="kebab-btn" data-id="${id}" aria-label="${i18n.t('general.edit')}" title="${i18n.t('general.edit')}">${ICON_KEBAB}</button>`;
};

/** A service widget wears its service's icon on its pill, before the name: a provider icon name or an
 *  address the board loads images from; anything else draws no icon. */
const pillIcon = (widgetId: string, data: any) => {
    const icon = resolveIconUrl(widgetId === 'service' && typeof data?.icon === 'string' ? data.icon : '');
    // A path on this board, or https: a "//host" address would be another site's, whatever scheme the page has.
    return /^(https:\/\/|\/(?!\/))/.test(icon) ? `<img class="widget-title__icon" src="${esc(icon)}" alt="" draggable="false">` : '';
};

/**
 * The custom element each widget is drawn with.
 *
 * The grid reads this too, to know which elements a re-render must leave
 * alone, so a widget added here is picked up by both. Two hand-written copies
 * of this list would disagree the first time one of them is forgotten, and
 * the symptom — a widget quietly reloading itself — doesn't look like a
 * missing map entry.
 */
export const WIDGET_TAGS: Record<string, string> = {
    'clock': 'widget-clock',
    'notepad': 'widget-notepad',
    'telemetry': 'widget-telemetry',
    'weather': 'widget-weather',
    'markdown': 'widget-markdown',
    'docker': 'widget-docker',
    'api': 'widget-api',
    'monitor': 'widget-monitor',
    'proxmox': 'widget-proxmox',
    'service': 'widget-service',
};

export const template = ({ bookmarks, isEditing, isLoading, isSearching, isTouchDevice, maxCols = 12, selectedIds, selectMode }: { bookmarks: GridItem[], isEditing: boolean, isLoading: boolean, isSearching?: boolean, isTouchDevice?: boolean, maxCols?: number, selectedIds?: Set<number>, selectMode?: boolean }) => {
    const safeBookmarks = Array.isArray(bookmarks) ? bookmarks : [];
    const sel = selectedIds ?? new Set<number>();
    const selecting = !!selectMode;

    if (isLoading && safeBookmarks.length === 0) {
        return renderSkeletons(maxCols);
    }

    const getChildren = (parentId: number) => safeBookmarks.filter(b => b.parent_id === parentId);

    const rootItems = isTouchDevice
        ? safeBookmarks  // Filtered to type=bookmark only by applyFilters()
        : (isSearching ? safeBookmarks : safeBookmarks.filter(b => !b.parent_id));

    return `
    ${rootItems.map(b => {
        let data: any = {};
        try {
            data = typeof b.content === 'string' ? JSON.parse(b.content) : b.content;
        } catch (e) {
            console.error('Failed to parse content for item', b.id, e);
        }
        const isSection = b.type === 'section';

        // STRICT COORDINATE RENDERING
        const vPos = { x: b.x || 1, y: b.y || 1 };
        const clampedW = Math.min(b.w || 1, maxCols);
        let displayH = b.h || 1;

        if (isSection) {
            const children = getChildren(b.id);
            const title = (data.title || '').trim();
            const look = itemLook(data, isEditing);

            return `
            <fieldset class="bookmark-grid__section${look.side}${sel.has(b.id) ? ' is-selected' : ''}"
               data-id="${b.id}"
               data-orig-x="${b.x}" data-orig-y="${b.y}"
               draggable="${isEditing && !isTouchDevice}"
               style="--x: ${vPos.x}; --y: ${vPos.y}; --w: ${clampedW}; --h: ${displayH}; ${look.css}">
               ${cardControl(b.id, isEditing, selecting, sel.has(b.id))}
               ${title ? `<legend class="section-title">${esc(title)}</legend>` : ''}
               <div class="bookmark-grid__nested-content" style="width: 100%; height: 100%;">
                   ${renderBookmarks(children, isEditing, true, clampedW, isTouchDevice, selecting, sel)}
               </div>
               ${isEditing && !selecting ? `<div class="resize-handle"></div>` : ''}
            </fieldset>`;
        }

        return renderBookmarkCard(b, data, isEditing, vPos, clampedW, displayH, isTouchDevice, sel.has(b.id), selecting);
    }).join('')}

    <div id="ghost-element" class="bookmark-grid__ghost" style="display: none;"></div>

    <div class="kebab-menu place-menu" id="place-menu" role="menu" hidden></div>
    ${isEditing && !selecting ? `
    <div class="kebab-menu" id="kebab-menu" role="menu" hidden>
        <button class="kebab-item menu-edit" role="menuitem">${ICON_EDIT}<span>${i18n.t('general.edit')}</span></button>
        <button class="kebab-item menu-move" role="menuitem">${ICON_MOVE}<span>${i18n.t('bookmark.move')}</span></button>
        <button class="kebab-item menu-delete" role="menuitem">${ICON_TRASH}<span>${i18n.t('general.delete')}</span></button>
    </div>` : ''}
    `;
};

function renderBookmarkCard(b: GridItem, data: any, isEditing: boolean, vPos: { x: number; y: number }, clampedW: number, displayH: number = 0, isTouchDevice: boolean = false, selected: boolean = false, selecting: boolean = false) {
    const finalH = displayH || b.h || 1;

    if (b.type === 'widget') {
        const widgetId = data.widgetId;
        const tagName = WIDGET_TAGS[widgetId] || 'div';
        const rawContent = data.text || '';
        const dataContent = rawContent.replace(/"/g, '&quot;');

        // A name makes the tile wear a pill on its border, the way a section does;
        // no name, no pill.
        let title = widgetTakesPill(widgetId) ? cleanWidgetTitle(data.title) : '';
        // A weather tile with several places always wears a pill: it is where the place is chosen.
        const places = widgetId === 'weather' ? weatherPlaces(data) : [];
        const choosing = places.length > 1;
        if (choosing) title = pillName(title, places, chosenPlace(b.id, places.length));
        const look = readLook(data);
        // Written even when empty: a redraw keeps the widget's element and only brings its attributes up to date.
        const inside = insideStyle(look, isEditing, widgetId);

        return `
        <div class="bookmark-grid__card${title ? ' has-title' : ''}${tileClass(look, isEditing)}${selected ? ' is-selected' : ''}"
            draggable="${isEditing && !isTouchDevice}"
            data-id="${b.id}"
            data-type="${b.type}"
            data-orig-x="${b.x}" data-orig-y="${b.y}"
            ${!isTouchDevice ? `style="--x: ${vPos.x}; --y: ${vPos.y}; --w: ${clampedW}; --h: ${finalH}; ${tileStyle(look, isEditing)}"` : ''}>

            ${cardControl(b.id, isEditing, selecting, selected)}
            ${title && choosing && !isEditing ? `<button type="button" class="widget-title widget-title--places" data-places="${b.id}" aria-haspopup="menu" title="${esc(title)}"><span class="widget-title__name">${esc(title)}</span>${ICON_CHEVRON}</button>`
                : title ? `<span class="widget-title" title="${esc(title)}">${pillIcon(widgetId, data)}${esc(title)}</span>` : ''}
            ${widgetAllowed(userStore.getUser(), widgetId, data.source || 'local') ? `<${tagName}
                item-id="${b.id}"
                data-editing="${isEditing}"
                style="${inside}"
                ${widgetId === 'notepad' ? `content="${dataContent}"` : ''}
            ></${tagName}>` : `<div class="widget-locked"${inside ? ` style="${inside}"` : ''}>${i18n.t('access.not_enabled')}</div>`}

            ${isEditing && !selecting ? '<div class="resize-handle"></div>' : ''}
        </div>
    `;
    }

    const icon = data.icon || '';
    const isIconUrl = icon.startsWith('http') || icon.startsWith('/') || icon.startsWith('data:');
    const iconHtml = isIconUrl
        ? `<img src="${esc(icon)}" alt="${esc(data.label)}" class="bookmark-grid__icon-img" draggable="false" />`
        : (icon ? esc(icon) : `<svg class="bookmark-grid__icon-svg" viewBox="0 0 24 24"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>`);

    const hrefAttr = isEditing ? 'role="button"' : `href="${safeUrl(data.url)}" target="_blank" rel="noopener noreferrer"`;

    const vPosStyle = !isTouchDevice ? `--x: ${vPos.x}; --y: ${vPos.y}; --w: ${clampedW}; --h: ${finalH};` : '';
    const dotCorner = statusCorner(data.statusPos);
    const labelPosClass = data.labelPos === 'top' ? 'label-top' : (data.labelPos === 'section' ? 'label-section' : (data.labelPos === 'off' ? 'label-off' : ''));

    const look = itemLook(data, isEditing);

    return `
        <a ${hrefAttr} class="bookmark-grid__card ${labelPosClass}${look.side}${selected ? ' is-selected' : ''}"
           draggable="${isEditing && !isTouchDevice}"
           data-id="${b.id}"
           data-type="${b.type}"
           data-orig-x="${b.x}" data-orig-y="${b.y}"
           ${data.labelPos === 'off' && data.label ? `aria-label="${esc(data.label)}"` : ''}
           style="${vPosStyle} ${look.css}">

            ${cardControl(b.id, isEditing, selecting, selected)}

            <div class="bookmark-grid__icon-container">
                ${iconHtml}
            </div>
            <span class="bookmark-grid__label">${esc(data.label) || 'Bookmark'}</span>
            
            ${isEditing && b.type === 'section' ? '<div class="resize-handle"></div>' : ''}
            
            ${data.statusCheck && accessAllows(userStore.getUser(), 'watch_status') ? `
                <div class="status-indicator ${b.status ? `status-${b.status}` : ''} ${dotCorner ? `status-pos-${dotCorner}` : ''}"
                     aria-label="${b.status === 'up' ? i18n.t('status.online') : (b.status === 'down' ? i18n.t('status.unreachable') : (b.status === 'pending' ? i18n.t('status.checking') : i18n.t('monitor.status_unknown')))}">
                </div>
            ` : ''}
        </a>
    `;
}

function renderBookmarks(bookmarks: GridItem[], isEditing: boolean, _isNested: boolean = false, parentCols: number = 12, isTouchDevice: boolean = false, selecting: boolean = false, selectedIds?: Set<number>) {
    // Strictly render children at their relative coordinates
    return bookmarks.map(b => {
        let data: any = {};
        try {
            data = typeof b.content === 'string' ? JSON.parse(b.content) : b.content;
        } catch (e) {
            console.error('Failed to parse content for item (nested)', b.id, e);
        }

        const vPos = { x: b.x || 1, y: b.y || 1 };
        const displayH = b.h || 1;
        const clampedW = Math.min(b.w || 1, parentCols);

        return renderBookmarkCard(b, data, isEditing, vPos, clampedW, displayH, isTouchDevice, selectedIds?.has(b.id) ?? false, selecting);
    }).join('');
}

function renderSkeletons(maxCols: number) {
    const skeletons = Array(8).fill(null);
    return `
        <style>
            .skeleton {
                background: var(--surface);
                pointer-events: none;
                animation: skeleton-shimmer 1.5s infinite linear;
                background: linear-gradient(
                    90deg,
                    var(--surface) 25%,
                    var(--border) 50%,
                    var(--surface) 75%
                );
                background-size: 200% 100%;
            }
            .skeleton-icon {
                width: 40px;
                height: 40px;
                background: var(--border);
                border-radius: 50%;
                margin-bottom: 12px;
            }
            .skeleton-text {
                width: 60%;
                height: 8px;
                background: var(--border);
                border-radius: 4px;
            }
            @keyframes skeleton-shimmer {
                0% { background-position: 200% 0; }
                100% { background-position: -200% 0; }
            }
        </style>
        ${skeletons.map((_, i) => `
            <div class="bookmark-grid__card skeleton" style="--x: ${(i % maxCols) + 1}; --y: ${Math.floor(i / maxCols) + 1}; --w: 1; --h: 1;">
                <div class="skeleton-icon"></div>
                <div class="skeleton-text"></div>
            </div>
        `).join('')}
    `;
}
