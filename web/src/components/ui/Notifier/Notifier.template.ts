import { escapeHtml, safeImageSrc } from '../../../services/escape';

/**
 * Notifier Component Template
 *
 * The container is anchored bottom-center (see Notifier.css) so it is never
 * occluded by the right-side preferences drawer and keeps a single, constant
 * position on both desktop and mobile. Toasts are appended here at runtime.
 */
export const template = () => `
    <div class="toast-container" popover="manual" role="region" aria-live="polite" aria-atomic="false"></div>
`;

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface ToastContent {
    message: string;
    /** What the message is about, by name: it goes above the message. */
    title?: string;
    type?: ToastType;
    /** The picture of what changed: the address of an image, or one of our own drawings as markup. */
    image?: string;
    iconHtml?: string;
}

const GLYPHS: Record<ToastType, string> = {
    success: '<path d="M20 6 9 17l-5-5"/>',
    error: '<path d="M12 5v9M12 19h.01"/>',
    warning: '<path d="M12 5v9M12 19h.01"/>',
    info: '<path d="M12 10v9M12 5h.01"/>',
};

const glyph = (type: ToastType, size: number, stroke: number) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[type]}</svg>`;

/** What is inside a toast. With a picture the kind is a badge on its corner; without one it is the picture. */
export const toastHtml = (toast: ToastContent, words: { close: string; action?: string }, timed: boolean): string => {
    const type = toast.type ?? 'success';
    const src = toast.image ? safeImageSrc(toast.image) : '';
    const picture = src ? `<img src="${src}" alt="">` : toast.iconHtml ?? '';
    return `
        <span class="toast__pic${picture ? '' : ' toast__pic--kind'}" aria-hidden="true">${picture
            ? `${picture}<span class="toast__badge">${glyph(type, 10, 3.4)}</span>`
            : glyph(type, 20, 2.2)}</span>
        <span class="toast__msg">${toast.title ? `<b>${escapeHtml(toast.title)}</b>` : ''}<span>${escapeHtml(toast.message)}</span></span>
        ${words.action ? `<button class="toast__action" type="button">${escapeHtml(words.action)}</button>` : ''}
        <button class="toast__close" type="button" aria-label="${escapeHtml(words.close)}">
            ${timed ? '<svg class="toast__ring" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="11.5" pathLength="100"/></svg>' : ''}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>`;
};

const SHORTEST = 3000;
const WITH_ACTION = 6000; // long enough to reach the button

/** How long a toast stays, by how much there is to read. An error has no time: it waits to be closed. */
export const toastDuration = (type: ToastType, text: string, hasAction: boolean): number | null =>
    type === 'error' ? null : Math.max(hasAction ? WITH_ACTION : SHORTEST, 1500 + text.length * 50);
