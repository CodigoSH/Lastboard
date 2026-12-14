/**
 * What the settings windows of a bookmark and of a section share: the preview beside the form, drawn with the
 * board's own template, and giving a look to every other one of its kind.
 */
import { template } from '../../dashboard/BookmarkGrid/BookmarkGrid.template';
import boardCss from '../../dashboard/BookmarkGrid/BookmarkGrid.css' with { type: 'text' };
import { dashboardStore } from '../../../store/dashboardStore';
import { i18n } from '../../../services/i18n';
import { readLook, sameLook, styledLook, writeLook, type Look } from '../../../services/widgetLook';
import type { GridItem } from '../../../types';
import type { LookPreview } from './LookForm';

export type ItemKind = 'bookmark' | 'section';

export const isItemKind = (value: unknown): value is ItemKind => value === 'bookmark' || value === 'section';

/** The size of one the board is not drawing now: a phone's list, or one not added yet. */
const SIZE: Record<ItemKind, [number, number]> = { bookmark: [110, 105], section: [330, 220] };

const parse = (content: unknown): Record<string, unknown> => {
    try {
        const value = typeof content === 'string' ? JSON.parse(content) : content;
        return value && typeof value === 'object' ? { ...value } : {};
    } catch {
        return {};
    }
};

/**
 * The item as it would be saved, drawn on its own: `item` gives it with what the form holds now, and its
 * children for a section.
 */
export function itemPreview(host: HTMLElement, kind: ItemKind, item: () => { item: GridItem; children?: GridItem[] } | null): LookPreview {
    let last: Look | null = null;
    const tile = `.bookmark-grid__${kind === 'section' ? 'section' : 'card'}`;

    const paint = (look: Look) => {
        last = look;
        const now = item();
        const stage = host.parentElement;
        if (!now || !stage) return;
        const { clientWidth, clientHeight } = stage;
        if (!clientWidth) return;

        const content = parse(now.item.content);
        writeLook(content, look);
        const onBoard = document.querySelector('bookmark-grid')?.shadowRoot?.querySelector<HTMLElement>(`${tile}[data-id="${now.item.id}"]`);
        const [w, h] = onBoard?.offsetWidth ? [onBoard.offsetWidth, onBoard.offsetHeight] : SIZE[kind];
        // A bookmark is small: it is shown larger, so that its border and its name can be judged.
        const scale = Math.min(kind === 'bookmark' ? 1.5 : 1, (clientWidth - 32) / w, (clientHeight - 32) / h);
        host.style.width = `${w * scale}px`;
        host.style.height = `${h * scale}px`;

        const bookmarks = [
            { ...now.item, x: 1, y: 1, parent_id: undefined, content: JSON.stringify(content) },
            ...(now.children ?? []),
        ] as GridItem[];
        const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
        root.innerHTML = `<style>${boardCss}
            :host { display: block; position: relative; padding: 0; }
            .stage-box > ${tile} { position: absolute !important; left: 0; top: 0; width: ${w}px !important; height: ${h}px !important;
                max-width: none !important; max-height: none !important; aspect-ratio: auto !important; margin: 0;
                transform: scale(${scale}); transform-origin: 0 0; animation: none !important; transition: none !important; }</style>
            <div class="stage-box">${template({ bookmarks, isEditing: false, isLoading: false, maxCols: 12 })}</div>`;
    };

    const named = () => kind === 'section' && !!String(parse(item()?.item.content).title ?? '').trim();
    return { take: () => { if (last) paint(last); }, paint, can: () => null, named };
}

/**
 * Gives a saved style to every bookmark, or every section, of the board, once the person has said so: it takes
 * the place of the one each had. Nothing else of theirs is touched. False when not done, or not to all.
 */
export async function copyItemLook(style: Look, kind: ItemKind): Promise<boolean> {
    const modal = document.querySelector('confirmation-modal') as
        { confirm(title: string, message: string, label?: string): Promise<boolean> } | null;
    const items = dashboardStore.getState().items.filter(i => i.type === kind);
    const many = kind === 'bookmark' ? 'bookmarks' : 'sections';
    if (!await modal?.confirm(i18n.t(`widget.look.copy_title_${many}`),
        i18n.t(`widget.look.copy_text_${many}`, { count: i18n.formatNumber(items.length) }), i18n.t('widget.look.copy_button'))) return false;
    let failed = false;
    for (const { id } of items) {
        // As the board has it now: one may have changed while the others were saved.
        const item = dashboardStore.getState().items.find(i => i.id === id);
        if (!item) continue;
        const content = parse(item.content);
        const theirs = readLook(content);
        const given = styledLook(style, theirs);
        if (sameLook(theirs, given)) continue;
        writeLook(content, given);
        try {
            await dashboardStore.updateItem({ id, content: JSON.stringify(content) });
        } catch {
            failed = true;
        }
    }
    if (!failed) window.notifier?.show(i18n.t('widget.look.copied'), 'success');
    return !failed;
}
