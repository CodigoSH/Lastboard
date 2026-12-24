/**
 * Avatar Component Template
 */

import { escapeHtml, safeImageSrc } from '../../../services/escape';

/** What an account without a picture of its own wears: the same drawing every new account is given. */
export const DEFAULT_AVATAR = '/images/default-avatar.svg';

export const template = ({ src, alt }: { src?: string, alt: string }) => `
    <div class="avatar" title="${escapeHtml(alt)}">
        <img src="${safeImageSrc(src || '') || DEFAULT_AVATAR}" alt="${escapeHtml(alt)}" class="avatar__img">
    </div>
`;
