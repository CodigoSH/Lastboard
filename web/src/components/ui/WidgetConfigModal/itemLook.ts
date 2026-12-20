/**
 * What the settings windows of a bookmark and of a section share: the preview beside the form, drawn with the
 * board's own template.
 */
import { template } from '../../dashboard/BookmarkGrid/BookmarkGrid.template';
import boardCss from '../../dashboard/BookmarkGrid/BookmarkGrid.css' with { type: 'text' };
import { writeLook, type Look } from '../../../services/widgetLook';
import type { GridItem } from '../../../types';
import type { LookPreview } from './LookForm';
import { sizePicker } from './sizePicker';
import { checkOnBoard, whyNot } from './sizeOnBoard';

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
    // A section can be tried at other sizes: what is inside it is placed by the cells it takes. A bookmark has one.
    const sizes = kind === 'section'
        ? sizePicker(host.getRootNode() as ShadowRoot, () => { if (last) paint(last); }, to => { const id = item()?.item.id; return id ? whyNot(checkOnBoard(id, to)) : null; })
        : null;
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
        const [boardW, boardH] = onBoard?.offsetWidth ? [onBoard.offsetWidth, onBoard.offsetHeight] : SIZE[kind];
        // The cells it takes on the board, and the size of one: read from the section as the board draws it.
        let drawn = now.item;
        let [w, h] = [boardW, boardH];
        if (sizes) {
            const cols = Math.max(1, Math.min(drawn.w || 1, 12)), rows = Math.max(1, drawn.h || 1);
            sizes.board({ cols, rows, width: boardW, height: boardH, gap: parseFloat(getComputedStyle(document.querySelector('bookmark-grid')!).columnGap) || 16 });
            const tried = sizes.cells();
            if (tried) drawn = { ...drawn, w: tried.w, h: tried.h };
            ({ w, h } = sizes.pixels()!);
        }
        // A bookmark is small: it is shown larger, so that its border and its name can be judged.
        const scale = Math.min(kind === 'bookmark' ? 1.5 : 1, (clientWidth - 32) / w, (clientHeight - 32) / h);
        host.style.width = `${w * scale}px`;
        host.style.height = `${h * scale}px`;

        const bookmarks = [
            { ...drawn, x: 1, y: 1, parent_id: undefined, content: JSON.stringify(content) },
            ...(now.children ?? []),
        ] as GridItem[];
        const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
        // A bookmark inside a section is drawn compact there, by rules that hang on the box it stands in: it keeps that box,
        // so what is judged here is what the board shows, name included.
        const nested = kind === 'bookmark' && !!now.item.parent_id;
        const html = template({ bookmarks, isEditing: false, isLoading: false, maxCols: 12 });
        root.innerHTML = `<style>${boardCss}
            :host { display: block; position: relative; padding: 0; }
            .stage-box > .bookmark-grid__nested-content { position: absolute; left: 0; top: 0; width: ${w}px; height: ${h}px; gap: 0;
                --w: ${Math.max(1, now.item.w || 1)}; --h: ${Math.max(1, now.item.h || 1)};
                transform: scale(${scale}); transform-origin: 0 0; }
            .stage-box > ${tile} { position: absolute !important; left: 0; top: 0; width: ${w}px !important; height: ${h}px !important;
                max-width: none !important; max-height: none !important; aspect-ratio: auto !important; margin: 0;
                transform: scale(${scale}); transform-origin: 0 0; animation: none !important; transition: none !important; }</style>
            <div class="stage-box">${nested ? `<div class="bookmark-grid__nested-content">${html}</div>` : html}</div>`;
    };

    const named = () => kind === 'section' && !!String(parse(item()?.item.content).title ?? '').trim();
    return { take: () => { if (last) paint(last); }, paint, can: () => null, named, size: () => sizes?.cells() ?? null };
}
