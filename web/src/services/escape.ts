/**
 * Shared HTML-escaping helpers.
 *
 * Single source of truth for turning untrusted values into safe HTML text and
 * safe URL/attribute values. Previously each component shipped its own copy of
 * `esc()` (with subtle differences), and several templates had none — the root
 * cause of the scattered escaping issues. Import from here instead of inlining.
 */

/** Escapes a value for safe interpolation into HTML text or a quoted attribute. */
export const escapeHtml = (value: unknown): string =>
    String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');

/**
 * The scheme a browser would find in this address, in lower case, or null where it has none and is read as a
 * path of this site. A browser drops tabs and line breaks anywhere in an address and control characters at its
 * start, so `java<tab>script:` is `javascript:` to it and has to be here.
 */
export const urlScheme = (url: string): string | null =>
    /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\u0000-\u0020]/g, ''))?.[1]!.toLowerCase() ?? null;

/**
 * Sanitizes a URL destined for navigation (href). Only absolute http(s) links
 * or the in-page anchor '#' are allowed; anything else (javascript:, data:, …)
 * collapses to '#'. The result is HTML-escaped so it is safe inside an attribute.
 */
export const safeUrl = (url: string): string => {
    if (!url) return '#';
    const trimmed = String(url).trim();
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('http://') || lower.startsWith('https://') || trimmed === '#') {
        return escapeHtml(trimmed);
    }
    return '#';
};

/**
 * A stored colour destined for a style or an attribute: a hex colour, which is
 * all the pickers write, or ''. Escaping would not do here, since a style also
 * takes ';' and what follows it as further declarations.
 */
export const safeColor = (value: unknown): string =>
    typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value) ? value : '';

/**
 * A stored border width in pixels: a whole number from 0 to 10, written as a
 * number or as text, or undefined to leave the border as the theme draws it.
 */
export const safeBorderWidth = (value: unknown): number | undefined =>
    (typeof value === 'number' || typeof value === 'string') && /^([0-9]|10)$/.test(String(value))
        ? Number(value)
        : undefined;

/**
 * Sanitizes a URL destined for an <img src>. Allows absolute http(s) and inline
 * image data URIs only; anything else yields '' so the alt/placeholder shows
 * instead of executing an injected value. The result is HTML-escaped.
 */
export const safeImageSrc = (url: string): string => {
    if (!url) return '';
    const trimmed = String(url).trim();
    const lower = trimmed.toLowerCase();
    const scheme = lower.match(/^([a-z][a-z0-9+.-]*):/);
    if (!scheme) {
        // Relative path (e.g. /images/logo.png) — no scheme, safe.
        return escapeHtml(trimmed);
    }
    if (
        lower.startsWith('http://') ||
        lower.startsWith('https://') ||
        lower.startsWith('data:image/')
    ) {
        return escapeHtml(trimmed);
    }
    return '';
};
