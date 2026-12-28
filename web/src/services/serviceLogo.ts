import { escapeHtml } from './escape';
import { resolveIconUrl } from './iconUrl';

/**
 * The logos of the services the Service widget reads and, in the window that
 * adds a widget, of what the Proxmox and Docker ones connect to. They ship with the board,
 * so neither the window that adds a widget nor a widget's pill asks anybody else
 * for them. The files are named as the icon a widget stores, so the widgets that
 * were already on a board have them too.
 */
export const SERVICE_LOGO_BASE = '/images/services/';

/** Each logo, and whether it is partly black and has a light one for a dark board. */
export const SERVICE_LOGOS: Record<string, { light?: true }> = {
    'adguard-home': {},
    docker: {},
    'home-assistant': {},
    immich: {},
    jellyfin: {},
    myspeed: {},
    'pi-hole': {},
    'proxmox-backup-server': { light: true },
    qbittorrent: {},
    radarr: { light: true },
    sonarr: {},
};

/** Where a service widget's icon is: a logo that ships with the board, or whatever else was stored. */
export function serviceIconUrl(icon: string): string {
    return Object.hasOwn(SERVICE_LOGOS, icon) ? `${SERVICE_LOGO_BASE}${icon}.webp` : resolveIconUrl(icon);
}

/**
 * The image, or the two of a logo with a light one: the theme's variables show
 * one or the other, so it follows a change of theme with nothing drawn again.
 */
export function serviceIconHtml(icon: string, cls = ''): string {
    const img = (url: string, style = '') => `<img${cls ? ` class="${cls}"` : ''} src="${escapeHtml(url)}"${style} alt="" draggable="false">`;
    const url = serviceIconUrl(icon);
    if (!Object.hasOwn(SERVICE_LOGOS, icon) || !SERVICE_LOGOS[icon]!.light) return img(url);
    return img(url, ' style="display: var(--logo-by-day)"') + img(`${SERVICE_LOGO_BASE}${icon}-light.webp`, ' style="display: var(--logo-by-night)"');
}

/** A service's logo in the frame the icons of the widgets have. */
export function serviceLogoHtml(icon: string): string {
    return `<span class="icon-container logo">${serviceIconHtml(icon)}</span>`;
}
