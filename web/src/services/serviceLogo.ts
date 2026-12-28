import { escapeHtml } from './escape';
import { resolveIconUrl } from './iconUrl';

/** A service's logo in the frame the icons of the widgets have. */
export function serviceLogoHtml(icon: string, name: string): string {
    return `<span class="icon-container logo"><img src="${escapeHtml(resolveIconUrl(icon))}" alt="" data-letter="${escapeHtml([...name][0] ?? '')}" draggable="false"></span>`;
}

/** The logos come from the icon library: with no way to it, the service's first letter stands in. */
export function lettersForLostLogos(root: ShadowRoot): void {
    // One listener for as long as the window lives, however often what is in it is drawn. "error" does not bubble.
    root.addEventListener('error', letterInstead, true);
}

function letterInstead(e: Event) {
    const img = e.target as HTMLElement | null;
    if (img?.dataset?.letter) img.replaceWith(img.dataset.letter);
}
