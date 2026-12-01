import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// A redraw keeps the cards that hold a widget and rewrites the rest. What is no longer where it was has to
// leave, and has to leave before its replacement arrives: a note hands its unsaved text from one to the other.

/** Which widgets came on and went off the page, in order. */
let log: string[] = [];

/** As much of an element tree as the redraw touches. */
class FakeNode {
    children: FakeNode[] = [];
    parent: FakeNode | null = null;
    private attrs = new Map<string, string>();

    constructor(public tagName: string, attrs: Record<string, string> = {}, children: FakeNode[] = []) {
        for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
        for (const child of children) { child.parent = this; this.children.push(child); }
    }
    get dataset() { return { id: this.attrs.get('data-id') }; }
    get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
    getAttribute(name: string) { return this.attrs.get(name) ?? null; }
    setAttribute(name: string, value: string) { this.attrs.set(name, value); }
    removeAttribute(name: string) { this.attrs.delete(name); }
    hasAttribute(name: string) { return this.attrs.has(name); }
    matches(selector: string) { return selector.split(',').some(s => s.trim() === this.tagName.toLowerCase()); }
    all(): FakeNode[] { return this.children.flatMap(c => [c, ...c.all()]); }
    querySelector(selector: string) { return this.all().find(n => n.matches(selector)) ?? null; }
    querySelectorAll(selector: string) { return this.all().filter(n => n.matches(selector)); }
    private onPage(): boolean { return this.tagName === 'ROOT' || !!this.parent?.onPage(); }
    private record(what: string) {
        for (const n of [this, ...this.all()]) if (n.tagName.startsWith('WIDGET-')) log.push(`${what} ${n.getAttribute('item-id')}`);
    }
    remove() {
        if (!this.parent) return;
        if (this.onPage()) this.record('off');
        this.parent.children = this.parent.children.filter(c => c !== this);
        this.parent = null;
    }
    appendChild(child: FakeNode) {
        child.remove();
        child.parent = this;
        this.children.push(child);
        if (this.onPage()) child.record('on');
    }
    /** Markup is stood in for by the elements it would build, handed over as a list. */
    get innerHTML(): any { return this.children; }
    set innerHTML(nodes: any) {
        const coming = [...nodes] as FakeNode[];
        for (const child of [...this.children]) child.remove();
        for (const node of coming) this.appendChild(node);
    }
}

const el = (tag: string, attrs: Record<string, string> = {}, children: FakeNode[] = []) =>
    new FakeNode(tag.toUpperCase(), attrs, children);
const note = (id: number) => el('widget-notepad', { 'item-id': String(id) });
const card = (id: number, ...inside: FakeNode[]) => el('div', { 'data-id': String(id) }, inside);
/** A section as the template draws it: what is inside sits in a box with no id. */
const section = (id: number, ...inside: FakeNode[]) =>
    el('fieldset', { 'data-id': String(id) }, [el('div', { class: 'nested' }, inside)]);
const board = (...cards: FakeNode[]) => el('root', {}, cards);

/** The sections on the board, and where each widget is as "section:item", "-" being the board itself. */
function placed(root: FakeNode) {
    const sections = root.all().filter(n => n.tagName === 'FIELDSET').map(n => n.getAttribute('data-id'));
    const widgets = root.all().filter(n => n.tagName.startsWith('WIDGET-')).map(n => {
        let up = n.parent;
        while (up && up.tagName !== 'FIELDSET') up = up.parent;
        return `${up?.getAttribute('data-id') ?? '-'}:${n.getAttribute('item-id')}`;
    });
    return { sections: sections.sort(), widgets: widgets.sort() };
}

const NAMES = ['HTMLElement', 'customElements'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
let browser: StandIns;
let patch: (live: FakeNode, next: FakeNode) => void;

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, any>();
    Object.defineProperty(globalThis, 'HTMLElement', { value: class {}, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'customElements', {
        value: { define: (tag: string, c: unknown) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) },
        configurable: true, writable: true,
    });
    // A module is evaluated once in a run, so the grid is asked for in a copy of its own: another file
    // importing it first would have defined it where this one cannot see it.
    // The name is new each time, for a run that repeats the file.
    const copy = `./BookmarkGrid.ts?redraw-${Math.random()}`;
    await import(copy);
    const grid = tags.get('bookmark-grid').prototype;
    patch = (live, next) => grid._patchChildren.call(Object.create(grid), live, next);
    // The stores schedule work on import that has to run while the stand-ins are in place.
    await new Promise(r => setTimeout(r, 2100));
});
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

/** Redraws `live` as `next` and says which widgets came and went. */
function redraw(live: FakeNode, next: FakeNode) {
    log = [];
    // The new markup is built aside, as the grid does it: nothing in it is on the page yet.
    next.tagName = 'DIV';
    patch(live, next);
    return log;
}

describe('redrawing the board', () => {
    test('leaves a widget that stays where it is alone', () => {
        const live = board(card(3, note(3)), card(9));
        expect(redraw(live, board(card(3, note(3)), card(9)))).toEqual([]);
        expect(placed(live)).toEqual({ sections: [], widgets: ['-:3'] });
    });

    // A widget marks its own element: a note open for writing wears a border, Server Health says it is offline.
    test('keeps what a widget has put on its own element, and brings up to date what the board puts there', () => {
        const widget = (editing: string, own: Record<string, string> = {}) =>
            el('widget-notepad', { 'item-id': '3', 'data-editing': editing, ...own });
        const there = widget('false', { writing: '', 'data-offline': '' });
        const live = board(card(3, there));
        redraw(live, board(card(3, widget('true'))));
        expect(live.querySelector('widget-notepad')).toBe(there);
        expect(there.attributes.map(a => a.name).sort()).toEqual(['data-editing', 'data-offline', 'item-id', 'writing']);
        expect(there.getAttribute('data-editing')).toBe('true');
    });

    test('takes off a card what the new markup no longer says', () => {
        const live = board(el('div', { 'data-id': '3', style: 'border-color: red' }, [note(3)]));
        redraw(live, board(card(3, note(3))));
        expect(live.children[0]!.hasAttribute('style')).toBe(false);
    });

    test('takes a widget out of its section, and the section it had does not stay behind', () => {
        const live = board(section(70, card(3, note(3))));
        const order = redraw(live, board(card(3, note(3)), section(70)));
        expect(placed(live)).toEqual({ sections: ['70'], widgets: ['-:3'] });
        expect(order).toEqual(['off 3', 'on 3']);
    });

    test('puts a widget into a section', () => {
        const live = board(card(3, note(3)), section(70));
        const order = redraw(live, board(section(70, card(3, note(3)))));
        expect(placed(live)).toEqual({ sections: ['70'], widgets: ['70:3'] });
        expect(order).toEqual(['off 3', 'on 3']);
    });

    test('moves a widget between sections, whichever comes first', () => {
        for (const reversed of [false, true]) {
            const both = (a: FakeNode, b: FakeNode) => board(...(reversed ? [b, a] : [a, b]));
            const live = both(section(70, card(3, note(3))), section(71));
            const order = redraw(live, both(section(70), section(71, card(3, note(3)))));
            expect(placed(live)).toEqual({ sections: ['70', '71'], widgets: ['71:3'] });
            expect(order).toEqual(['off 3', 'on 3']);
        }
    });

    // As when the same two moves are read at once, made on another device.
    test('swaps two notes between a section and the board', () => {
        const live = board(card(4, note(4)), section(70, card(3, note(3))));
        const order = redraw(live, board(card(3, note(3)), section(70, card(4, note(4)))));
        expect(placed(live)).toEqual({ sections: ['70'], widgets: ['-:3', '70:4'] });
        expect(order.indexOf('off 3')).toBeLessThan(order.indexOf('on 3'));
        expect(order.indexOf('off 4')).toBeLessThan(order.indexOf('on 4'));
    });

    test('takes one of two widgets out of a section before it arrives outside', () => {
        const live = board(section(70, card(3, note(3)), card(4, note(4))));
        const order = redraw(live, board(card(4, note(4)), section(70, card(3, note(3)))));
        expect(placed(live)).toEqual({ sections: ['70'], widgets: ['-:4', '70:3'] });
        expect(order.indexOf('off 4')).toBeLessThan(order.indexOf('on 4'));
    });
});
