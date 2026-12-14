/**
 * What the settings windows of a bookmark and of a section share: the preview beside the form, drawn with the
 * board's own template.
 */
import { template } from '../../dashboard/BookmarkGrid/BookmarkGrid.template';
import boardCss from '../../dashboard/BookmarkGrid/BookmarkGrid.css' with { type: 'text' };
import { writeLook, type Look } from '../../../services/widgetLook';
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
