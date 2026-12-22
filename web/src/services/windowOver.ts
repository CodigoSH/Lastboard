/**
 * Whether a window of the app is open over a page. The windows a page opens hang from the document, each with its
 * dialog inside: a key pressed while one is up is for it. Asked of them all, so a window added later is not forgotten.
 */
export function windowOver(root: ParentNode = document): boolean {
    for (const el of root.querySelectorAll('body > *')) {
        if (el.shadowRoot?.querySelector('dialog[open]') && !el.hasAttribute('open')) return true;
    }
    return false;
}
