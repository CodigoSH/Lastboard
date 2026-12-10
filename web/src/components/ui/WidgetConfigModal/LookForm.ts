import boardCss from '../../dashboard/BookmarkGrid/BookmarkGrid.css' with { type: 'text' };
import { escapeHtml as esc } from '../../../services/escape';
import { i18n } from '../../../services/i18n';
import {
    insideStyle, LOOK_COLOURS, LOOK_PRESETS, lookParts, PLAIN_LOOK, presetLook, sameLook, tileClass, tileStyle, TINT_MAX, TINT_MIN,
    type Look,
} from '../../../services/widgetLook';

/**
 * The Personalize tab of a widget: one-click styles, colours, background, border and letters, with the widget
 * itself beside them, drawn with what is chosen. Nothing is saved from here: the window does it, with the rest.
 */

const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);

type Choice = 'bg' | 'width' | 'line' | 'corners' | 'text';
type Colour = 'accent' | 'second' | 'bgColor' | 'edge';

const CHOICES: Record<Choice, [value: string, label: string][]> = {
    bg: [['theme', 'widget.look.of_theme'], ['tint', 'widget.look.bg_tint'], ['solid', 'widget.look.bg_solid'], ['none', 'widget.look.bg_none']],
    width: [['0', 'widget.look.none'], ['1', 'general.thin'], ['2', 'general.regular'], ['3', 'general.thick']],
    line: [['solid', 'widget.look.line_solid'], ['dashed', 'widget.look.line_dashed'], ['side', 'widget.look.line_side']],
    corners: [['square', 'widget.look.corners_square'], ['theme', 'widget.look.corners_theme'], ['round', 'widget.look.corners_round']],
    text: [['small', 'widget.note.font_small'], ['normal', 'widget.note.font_medium'], ['large', 'widget.note.font_large']],
};

const choice = (key: Choice, label: string) => `
    <div class="look-opt"><span class="look-lab">${esc(t(label))}</span>
        <div class="svc-seg look-seg" role="radiogroup" aria-label="${esc(t(label))}">
            ${CHOICES[key].map(([v, l]) => `<button type="button" role="radio" data-look="${key}" data-value="${v}">${esc(t(l))}</button>`).join('')}
        </div>
    </div>`;

const colours = (key: Colour, label: string) => `
    <div class="look-opt" data-colour="${key}"><span class="look-lab">${esc(t(label))}</span>
        <div class="look-sws" role="radiogroup" aria-label="${esc(t(label))}">
            ${key === 'bgColor' ? '' : `<button type="button" role="radio" class="look-sw look-sw--theme" data-look="${key}" data-value="" title="${esc(t('widget.look.theme_colour'))}" aria-label="${esc(t('widget.look.theme_colour'))}"></button>`}
            ${LOOK_COLOURS.map(c => `<button type="button" role="radio" class="look-sw" style="--s:${c}" data-look="${key}" data-value="${c}" aria-label="${c}"></button>`).join('')}
            <span class="look-sw look-sw--other" title="${esc(t('widget.look.other_colour'))}"><app-color-picker data-pick="${key}" trigger-opacity="0"></app-color-picker></span>
        </div>
    </div>`;

const group = (title: string, body: string) => `<fieldset class="svc-grp"><legend>${esc(t(title))}</legend>${body}</fieldset>`;

/** A small tile in a style, for its button. */
const sample = (name: string) => {
    const look = presetLook(name, PLAIN_LOOK);
    return `<button type="button" class="look-pre" data-preset="${name}" aria-pressed="false">
        <i class="${tileClass(look, false).trim()}" style="${tileStyle(look, false)} ${insideStyle(look, false, 'service')}"></i>${esc(t(`widget.look.${name}`))}</button>`;
};

export function lookFormTemplate(widgetId: unknown): string {
    const parts = lookParts(widgetId);
    return `<div class="look">
        <div class="look-opts">
            ${group('widget.look.presets', `<div class="look-pres">${Object.keys(LOOK_PRESETS).map(sample).join('')}</div>`)}
            ${parts.accent ? group('widget.look.colours', colours('accent', 'widget.look.accent') + (parts.second ? colours('second', 'widget.look.second') : '')) : ''}
            ${group('widget.look.background', `${choice('bg', 'widget.look.background')}${colours('bgColor', 'widget.look.bg_colour')}
                <label class="look-opt" id="look-tint-row"><span class="look-lab">${esc(t('widget.look.strength'))} <output id="look-tint-value" dir="ltr"></output></span>
                    <input type="range" id="look-tint" min="${TINT_MIN}" max="${TINT_MAX}"></label>`)}
            ${group('widget.look.border', colours('edge', 'bookmark.border_color') + choice('width', 'bookmark.border_width')
                + choice('line', 'widget.look.line_kind') + choice('corners', 'widget.look.corners')
                + (parts.text ? choice('text', 'widget.note.font_size') : ''))}
            <div class="look-foot">
                <button type="button" class="look-btn" id="look-copy">${esc(t('widget.look.copy'))}</button>
                <button type="button" class="look-btn" id="look-reset">${esc(t('widget.look.reset'))}</button>
            </div>
        </div>
        <div class="look-stage" role="img" aria-label="${esc(t('widget.look.preview'))}"><div class="look-tile" id="look-tile" inert></div></div>
    </div>`;
}

interface LookForm {
    look(): Look;
    /** Called when the tab comes on screen: the preview takes the room there is. */
    shown(): void;
}

/** Wires the tab. `copy` takes the look to the rest of the board. */
export function initLookForm(root: ShadowRoot, itemId: number, widgetId: unknown, start: Look, copy: (look: Look) => void): LookForm {
    let look: Look = { ...start };
    const box = root.querySelector<HTMLElement>('.look');
    const form = { look: () => look, shown: () => {} };
    if (!box) return form;
    const range = root.getElementById('look-tint') as HTMLInputElement;
    const preview = tilePreview(root.getElementById('look-tile')!, itemId);

    const draw = () => {
        box.querySelectorAll<HTMLElement>('[data-look]').forEach(b => b.setAttribute('aria-checked', String(String(look[b.dataset.look as keyof Look]) === b.dataset.value)));
        box.querySelectorAll<HTMLElement>('[data-preset]').forEach(b => b.setAttribute('aria-pressed', String(sameLook(look, presetLook(b.dataset.preset!, look)))));
        box.querySelectorAll<HTMLElement & { value: string }>('[data-pick]').forEach(p => {
            const now = look[p.dataset.pick as Colour];
            const own = now !== '' && !LOOK_COLOURS.includes(now);
            p.parentElement!.classList.toggle('on', own);
            p.parentElement!.style.setProperty('--s', own ? now : '');
            if (/^#[0-9a-f]{6}$/i.test(now)) p.value = now;
        });
        box.querySelector<HTMLElement>('[data-colour="bgColor"]')!.hidden = look.bg !== 'tint' && look.bg !== 'solid';
        root.getElementById('look-tint-row')!.hidden = look.bg !== 'tint';
        range.value = String(look.tint);
        root.getElementById('look-tint-value')!.textContent = `${look.tint} %`;
        preview.paint(look, widgetId);
    };
    const choose = (key: string, value: string) => {
        look = { ...look, [key]: key === 'width' || key === 'tint' ? Number(value) : value };
        // A colour or a shape for a border that is not there would change nothing: it is wanted, so it is drawn.
        if ((key === 'edge' && value || key === 'line') && look.width === 0) look.width = 1;
        draw();
    };

    box.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('button');
        if (!b) return;
        if (b.dataset.look) choose(b.dataset.look, b.dataset.value!);
        else if (b.dataset.preset) { look = presetLook(b.dataset.preset, look); draw(); }
        else if (b.id === 'look-reset') { look = { ...PLAIN_LOOK }; draw(); }
        else if (b.id === 'look-copy') copy(look);
    });
    box.addEventListener('input', e => {
        const el = e.target as HTMLInputElement;
        if (el === range) choose('tint', el.value);
        else if (el.dataset.pick) choose(el.dataset.pick, el.value.toLowerCase());
    });
    draw();
    return { look: () => look, shown: () => { preview.take(); preview.paint(look, widgetId); } };
}

/**
 * The widget as the board has it now, copied: its markup and its styles, not a second widget, which would read
 * its data again and, in a note, open a second editor of the same text. It is drawn with the board's own rules.
 */
function tilePreview(host: HTMLElement, itemId: number) {
    let card: HTMLElement | null = null;
    let inside: HTMLElement | null = null;

    const take = () => {
        const tile = document.querySelector('bookmark-grid')?.shadowRoot?.querySelector<HTMLElement>(`.bookmark-grid__card[data-id="${itemId}"]`);
        const widget = tile?.querySelector<HTMLElement>(':scope > [item-id]');
        if (!tile || !widget?.shadowRoot) return;
        const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
        const { offsetWidth: w, offsetHeight: h } = tile;
        root.innerHTML = `<style>${boardCss}
            :host { display: block; position: relative; padding: 0; }
            .bookmark-grid__card { width: ${w}px; height: ${h}px !important; max-width: none; max-height: none; aspect-ratio: auto !important; transition: none; }</style>
            <div data-type="widget"><div item-id="${itemId}"></div></div>`;
        card = root.querySelector<HTMLElement>('[data-type]')!;
        inside = card.firstElementChild as HTMLElement;
        const title = tile.querySelector(':scope > .widget-title');
        if (title) card.prepend(title.cloneNode(true));
        for (const a of widget.attributes) if (!['style', 'data-editing', 'content'].includes(a.name)) inside.setAttribute(a.name, a.value);
        const copy = inside.attachShadow({ mode: 'open' });
        copy.adoptedStyleSheets = [...widget.shadowRoot.adoptedStyleSheets];
        copy.innerHTML = widget.shadowRoot.innerHTML;
        card.dataset.top = getComputedStyle(tile).paddingTop;
        card.dataset.kind = title ? ' has-title' : '';

        // The tile at its own size, or smaller when it does not fit.
        const room = host.parentElement!.getBoundingClientRect().width - 32;
        const scale = Math.min(1, room / w, 360 / h);
        host.style.width = `${w * scale}px`;
        host.style.height = `${h * scale}px`;
        card.dataset.scale = String(scale);
    };

    const paint = (look: Look, widgetId: unknown) => {
        if (!card || !inside) return;
        card.className = `bookmark-grid__card${card.dataset.kind}${tileClass(look, false)}`;
        card.style.cssText = `padding: ${card.dataset.top} 0 0 !important; position: absolute; left: 0; top: 0; transform-origin: 0 0; transform: scale(${card.dataset.scale}); ${tileStyle(look, false)}`;
        inside.style.cssText = insideStyle(look, false, widgetId);
    };
    return { take, paint };
}
