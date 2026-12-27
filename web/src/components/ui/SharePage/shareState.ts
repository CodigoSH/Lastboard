import type { Choices } from '../../../services/board';
import type { GridItem } from '../../../types';
import { WidgetContentHelper } from '../../../services/widgetContentHelper';

/** An account a board can be shared with, and what was decided for it. */
export interface Person {
    id: number;
    name: string;
    avatar: string;
    active: boolean;
    /** It was shared with them at some time: what is on the board since then is new to them. */
    shared: boolean;
    items: Choices;
}

/** The widgets that read nothing of the owner's services: seen until somebody hides them. The server has the same list. */
const SEEN_UNLESS_HIDDEN = new Set(['clock', 'weather', 'notepad', 'markdown']);

export const widgetKind = (i: GridItem): string => (i.type === 'widget' ? String(WidgetContentHelper.parse(i.content).widgetId ?? '') : '');

/** A widget with the owner's data, which nobody sees until its owner says so. */
export const holdsData = (i: GridItem): boolean => i.type === 'widget' && !SEEN_UNLESS_HIDDEN.has(widgetKind(i));

/** What a person sees, by the rules of the server: a section and what is in it are seen or hidden together. */
export function visibleItems(items: GridItem[], chosen: Choices): Set<number> {
    const says = (i: GridItem) => chosen[i.id] ?? !holdsData(i);
    const sections = new Map(items.filter(i => !i.parent_id).map(i => [i.id, says(i)]));
    const seen = new Set<number>();
    const holds = new Set<number>(), shows = new Set<number>();
    for (const i of items) {
        if (!i.parent_id) continue;
        holds.add(i.parent_id);
        if (!says(i) || !sections.get(i.parent_id)) continue;
        seen.add(i.id);
        shows.add(i.parent_id);
    }
    for (const [id, says] of sections) if (says && (!holds.has(id) || shows.has(id))) seen.add(id);
    return seen;
}

/** What is counted: everything but the sections, which are only where the rest stands. */
export const countSeen = (items: GridItem[], chosen: Choices): { seen: number; total: number } => {
    const seen = visibleItems(items, chosen);
    const things = items.filter(i => i.type !== 'section');
    return { seen: things.filter(i => seen.has(i.id)).length, total: things.length };
};

/** The widgets with data that came to the board since it is shared with them, and wait for an answer. */
export const undecided = (items: GridItem[], p: Person): Set<number> =>
    new Set(p.active && p.shared ? items.filter(i => holdsData(i) && p.items[i.id] === undefined).map(i => i.id) : []);

/** Shows what is hidden or hides what is shown. A section takes what is in it along. */
export function toggled(items: GridItem[], chosen: Choices, id: number): Choices {
    const item = items.find(i => i.id === id);
    if (!item) return chosen;
    const seen = visibleItems(items, chosen);
    const show = !seen.has(id);
    const next = { ...chosen, [id]: show };
    const inside = (section: number) => items.filter(i => i.parent_id === section);
    for (const child of inside(id)) next[child.id] = show;
    if (item.parent_id) {
        const rest = inside(item.parent_id).filter(i => i.id !== id);
        // The section comes back for this one alone: the rest that was hidden with it stays so.
        if (show) for (const i of rest) if (!seen.has(i.id) && (i.parent_id && !seen.has(i.parent_id))) next[i.id] = false;
        next[item.parent_id] = show || rest.some(i => seen.has(i.id));
    }
    return next;
}

/** Every widget nobody decided about, left hidden by decision. */
export const keptHidden = (items: GridItem[], chosen: Choices): Choices =>
    ({ ...Object.fromEntries(items.filter(holdsData).map(i => [i.id, false])), ...chosen });

/** What is sent of a person. Sharing for the first time answers for every widget: only what comes later is new. */
export const toSave = (items: GridItem[], p: Person) =>
    ({ id: p.id, active: p.active, items: p.active && !p.shared ? keptHidden(items, p.items) : p.items });

export const samePerson = (a: Person, b: Person): boolean => {
    const ids = new Set([...Object.keys(a.items), ...Object.keys(b.items)].map(Number));
    return a.active === b.active && [...ids].every(id => a.items[id] === b.items[id]);
};
