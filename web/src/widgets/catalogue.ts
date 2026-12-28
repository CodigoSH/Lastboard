import { foldText } from '../services/foldText';
import type { Schema } from './service/serviceTypes';
import type { WidgetDefinition } from './registry';

/**
 * What there is to add to a board: the widgets, and each service the Service
 * widget reads as one more of them. Nobody has to know that Jellyfin is drawn
 * by a widget called Service.
 */

export interface Entry {
    id: string;
    name: string;
    about: string;
    category: string;
    /** The widget that draws it. */
    widget: WidgetDefinition;
    /** The service it reads, when it is one. */
    service?: Schema;
}

/** The order of the groups, with each one's name. A service of another category is in the last one. */
export const CATEGORIES: Record<string, string> = {
    basic: 'widget.add.basic',
    infra: 'users.group.infra',
    services: 'monitor.services',
    net: 'widget.telemetry.network',
    media: 'widget.add.media',
    home: 'widget.add.home',
    other: 'widget.add.other',
};

/** From this many on, the window has a menu of categories and its cards are only an icon and a name. */
const MENU_FROM = 25;

export const hasMenu = (entries: Entry[]): boolean => entries.length >= MENU_FROM;

/** The widgets the account may add, with the Service widget as the services it reads. */
export function catalogue(offered: WidgetDefinition[], services: Schema[], t: (key: string) => string): Entry[] {
    const entries = offered.flatMap((widget): Entry[] => widget.id === 'service'
        ? services.map(s => ({ id: `service:${s.id}`, name: s.name, about: s.about ? t(s.about) : '', category: s.category && Object.hasOwn(CATEGORIES, s.category) ? s.category : 'other', widget, service: s }))
        : [{ id: widget.id, name: widget.name, about: widget.description, category: widget.category, widget }]);
    const order = Object.keys(CATEGORIES);
    // In a group, the order they came in.
    return entries.sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category));
}

/** The entries by group. With few of them a category would have one card, so all that is a service is in one group. */
export function grouped(entries: Entry[], menu: boolean): { category: string; entries: Entry[] }[] {
    const out = new Map<string, Entry[]>();
    for (const x of entries) {
        const c = menu || x.category === 'basic' || x.category === 'infra' ? x.category : 'services';
        out.set(c, [...(out.get(c) ?? []), x]);
    }
    return [...out].map(([category, list]) => ({ category, entries: list }));
}

/** Japanese and Chinese are written with no spaces: there a word starts anywhere. */
const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff]/;

/**
 * The entries a search finds, the closest first: by any part of the name, or by the start of a word of what
 * it shows or of its category, so that "son" is Sonarr and not whatever answers in JSON.
 */
export function search(entries: Entry[], query: string, t: (key: string) => string): Entry[] {
    const q = foldText(query.trim());
    if (!q) return entries;
    const says = (text: string) => {
        const folded = foldText(text);
        return UNSPACED.test(q) ? folded.includes(q) : folded.split(/[^\p{L}\p{M}\p{N}]+/u).some((_, i, words) => words.slice(i).join(' ').startsWith(q));
    };
    const rank = (x: Entry) => {
        const name = foldText(x.name);
        return name.startsWith(q) ? 0 : name.includes(q) ? 1 : says(`${x.about} ${t(CATEGORIES[x.category]!)}`) ? 2 : 3;
    };
    return entries.map(x => ({ x, at: rank(x) })).filter(r => r.at < 3).sort((a, b) => a.at - b.at).map(r => r.x);
}
