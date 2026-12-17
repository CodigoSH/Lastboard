/**
 * The content of a bookmark, written one way.
 *
 * The editor and the service detector both create bookmarks; if each wrote the
 * JSON by hand, a bookmark made by one would differ from one made by the other
 * the day somebody added a field to only one of them. The defaults here are the
 * editor's, so what the detector creates is what a person would have made by
 * opening the editor and pressing save.
 */

import { writeLook, type Look } from './widgetLook';

export interface BookmarkContentInput {
    label: string;
    url: string;
    /** What an import said about it. The editor has no field for it: it passes on the one it opened. */
    description?: string;
    /** The address of the stored image, or ''. */
    icon?: string;
    /** The library name the icon was picked by, if any. */
    iconName?: string | null;
    statusCheck?: boolean;
    /** How the status is checked: '' automatic, 'http' only an HTTP answer, 'tcp' only the port. */
    checkType?: '' | 'http' | 'tcp';
    /** The HTTP codes that count as up, as written; '' for any below 500. */
    okCodes?: string;
    noRedirect?: boolean;
    /** The machine that serves it, if its owner said so. */
    proxmox?: { host: string; node: string; kind: string; vmid: number } | null;
    /** The container it serves: its host and its name, never its id. */
    docker?: { host: string; name: string } | null;
    statusPos?: string;
    visibleTouch?: boolean;
    labelPos?: string;
    color?: string;
    borderWidth?: number;
    /** How its tile looks, when its owner chose; it has the border's colour and width too. */
    look?: Look;
}

const STATUS_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** The stored corner of a status dot, or '' for anything that is not one of the four. */
export const statusCorner = (value: unknown): string =>
    STATUS_CORNERS.find(corner => corner === value) ?? '';

/**
 * The status dot a bookmark has, as the editor shows it. The board draws it from
 * statusCheck alone, and a bookmark can carry that without statusPos (an
 * imported one does): reading it as off would make saving turn the dot off.
 */
export function statusDot(content: { statusCheck?: boolean; statusPos?: string }): { on: boolean; position: string } {
    const corner = statusCorner(content.statusPos);
    const off = content.statusPos === 'off';
    return {
        on: !off && (corner !== '' || content.statusCheck === true),
        position: corner || 'top-right',
    };
}

/** How many codes or ranges one bookmark may list: the server's own limit. */
const MAX_CODE_ENTRIES = 20;

/** "200-299, 401": codes and ranges from 100 to 599, as the server reads them. Empty is no list. */
export function validCodes(text: string): boolean {
    if (!text.trim()) return true;
    const parts = text.split(',');
    if (parts.length > MAX_CODE_ENTRIES) return false;
    return parts.every(p => {
        const m = /^\s*(\d{3})\s*(?:-\s*(\d{3})\s*)?$/.exec(p);
        if (!m) return false;
        const from = Number(m[1]), to = Number(m[2] ?? m[1]);
        return from >= 100 && to <= 599 && from <= to;
    });
}

export function bookmarkContent(i: BookmarkContentInput): string {
    const checks = i.statusCheck ?? false;
    const kind = checks ? (i.checkType ?? '') : '';
    // A port check asks for no HTTP answer, so it has no codes to accept.
    const codes = checks && kind !== 'tcp' ? (i.okCodes ?? '').trim() : '';
    const content: Record<string, unknown> = {
        label: i.label,
        url: i.url,
        description: i.description ?? '',
        icon: i.icon ?? '',
        iconName: i.iconName ?? null,
        statusCheck: checks,
        // Only written when they say something other than the default.
        ...(kind ? { checkType: kind } : {}),
        ...(codes ? { okCodes: codes } : {}),
        ...(checks && kind !== 'tcp' && i.noRedirect ? { noRedirect: true } : {}),
        // Only written when there is one, so a board without Proxmox or Docker
        // keeps exactly the content it had before they existed.
        ...(i.proxmox ? { proxmox: i.proxmox } : {}),
        ...(i.docker ? { docker: i.docker } : {}),
        statusPos: checks ? (i.statusPos ?? 'top-right') : 'off',
        visibleTouch: i.visibleTouch ?? true,
        openInNewTab: true,
        labelPos: i.labelPos ?? 'bottom',
        borderColor: i.color ?? '',
        borderWidth: i.borderWidth ?? 1,
    };
    if (i.look) writeLook(content, i.look);
    return JSON.stringify(content);
}
