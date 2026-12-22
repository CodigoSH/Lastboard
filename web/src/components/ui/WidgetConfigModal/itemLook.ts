/**
 * What the settings windows of a bookmark and of a section share: the preview beside the form, drawn with the
 * board's own template.
 */
import { template } from '../../dashboard/BookmarkGrid/BookmarkGrid.template';
import boardCss from '../../dashboard/BookmarkGrid/BookmarkGrid.css' with { type: 'text' };
import { fitNameGaps } from '../../../services/nameGap';
import { writeLook, type Look } from '../../../services/widgetLook';
import type { GridItem } from '../../../types';
import type { LookPreview } from './LookForm';
import { sizePicker, stageRoom } from './sizePicker';
import { noteFor } from './sizeOnBoard';
import { collisionService } from '../../../services/collisionService';
import { i18n } from '../../../services/i18n';

export type ItemKind = 'bookmark' | 'section';

export const isItemKind = (value: unknown): value is ItemKind => value === 'bookmark' || value === 'section';

/** The height of the strip under a section for what leaves it, without its margin. */
const STRIP = 56;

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
        ? sizePicker(host.getRootNode() as ShadowRoot, () => { if (last) paint(last); }, to => { const id = item()?.item.id; return id ? noteFor(id, to) : null; })
        : null;
    const tile = `.bookmark-grid__${kind === 'section' ? 'section' : 'card'}`;

    const paint = (look: Look) => {
        last = look;
        const now = item();
        const stage = host.parentElement;
        if (!now || !stage) return;
        if (!stage.clientWidth) return;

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
        // A section that gets smaller keeps what fits, each where it would stand, and what does not leaves it: it is shown
        // apart, in a strip under the section, which takes its room.
        let inside = now.children ?? [];
        let out: GridItem[] = [];
        if (sizes && sizes.cells()) {
            const plan = collisionService.planSectionResize(inside, drawn.w, drawn.h);
            inside = plan.layout;
            out = plan.eject;
        }
        const strip = out.length ? STRIP + 8 : 0;
        const { width: clientWidth, height: clientHeight } = stageRoom(stage, sizes?.room() ?? 0, strip);
        const scale = Math.min(kind === 'bookmark' ? 1.5 : 1, (clientWidth - 32) / w, (clientHeight - 32) / h);
        ejected(stage, out);
        host.style.width = `${w * scale}px`;
        host.style.height = `${h * scale}px`;

        const bookmarks = [
            { ...drawn, x: 1, y: 1, parent_id: undefined, content: JSON.stringify(content) },
            ...inside,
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
        fitNameGaps(root);
    };

    /** The strip of what leaves the section: each as the board draws a bookmark, smaller, with an arrow to the board. */
    const ejected = (stage: HTMLElement, out: GridItem[]) => {
        let box = stage.querySelector<HTMLElement>(':scope > .look-ejected');
        if (!out.length) { box?.remove(); return; }
        if (!box) {
            box = document.createElement('div');
            box.className = 'look-ejected';
            box.dir = 'ltr';
            box.attachShadow({ mode: 'open' });
            stage.append(box);
        }
        box.title = i18n.t('widget.preview.eject_note', { count: i18n.formatNumber(out.length) });
        const k = (STRIP - 8) / 105;
        const shown = out.slice(0, 8);
        const cards = shown.map(child => {
            const html = template({ bookmarks: [{ ...child, x: 1, y: 1, parent_id: undefined } as GridItem], isEditing: false, isLoading: false, maxCols: 12 });
            return `<div class="mini"><div class="stage-box">${html}</div></div>`;
        }).join('');
        const more = out.length > shown.length ? `<span class="more">+${out.length - shown.length}</span>` : '';
        box.shadowRoot!.innerHTML = `<style>${boardCss}
            :host { display: flex; align-items: center; gap: 6px; padding: 0; width: auto; }
            svg { flex: none; width: 14px; height: 14px; color: var(--accent); }
            .mini { position: relative; flex: none; width: ${110 * k}px; height: ${105 * k}px; }
            .mini .stage-box > .bookmark-grid__card { position: absolute !important; left: 0; top: 0; width: 110px !important; height: 105px !important;
                max-width: none !important; max-height: none !important; aspect-ratio: auto !important; margin: 0;
                transform: scale(${k}); transform-origin: 0 0; animation: none !important; transition: none !important; }
            .more { flex: none; font-size: 12px; color: var(--text-dim); }</style>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg>${cards}${more}`;
    };

    // Only a name on the border has a place and a shape to choose: a section's, or a bookmark's put there.
    const named = () => {
        const content = parse(item()?.item.content);
        return kind === 'section' ? !!String(content.title ?? '').trim() : content.labelPos === 'section';
    };
    return { take: () => { if (last) paint(last); }, paint, can: () => null, named, size: () => sizes?.cells() ?? null };
}
