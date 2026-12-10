import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { codeText, copyPlace, watchCode } from './noteCode';

describe('what is copied from a block of code', () => {
    test('its lines and their spaces, with no empty line at the end', () => {
        expect(codeText('if x:\n    run()\n\n')).toBe('if x:\n    run()');
    });
    test('the spaces an editor writes as non-breaking are plain again', () => {
        expect(codeText('a\u00A0 b')).toBe('a  b');
    });
    test('a block with nothing in it has nothing', () => {
        expect(codeText('\n')).toBe('');
    });
});

describe('where the button goes', () => {
    const tile = { left: 100, right: 400, top: 50, bottom: 250 };
    const block = { left: 114, right: 386, top: 150, bottom: 200 };
    const lock = { left: 358, right: 386, top: 58, bottom: 86 };

    test('the end corner of the block, from the tile\'s own', () => {
        expect(copyPlace(block, tile, lock, false)).toEqual({ left: 257, top: 105 });
        expect(copyPlace(block, tile, lock, true)).toEqual({ left: 19, top: 105 });
    });
    test('beside the lock when the block is under it', () => {
        const first = { ...block, top: 58, bottom: 90 };
        expect(copyPlace(first, tile, lock, false).left).toBe(229);
        expect(copyPlace(first, tile, null, false).left).toBe(257);
        expect(copyPlace(first, tile, { ...lock, left: 114, right: 142 }, true).left).toBe(47);
    });
    test('inside the tile when the block goes on past it', () => {
        expect(copyPlace({ left: 90, right: 900, top: 20, bottom: 200 }, tile, null, false)).toEqual({ left: 271, top: 5 });
    });
});

describe('when there is a button', () => {
    const NAMES = ['document', 'getComputedStyle'] as const;
    const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
    const box = (over = {}) => ({ left: 0, right: 300, top: 0, bottom: 200, ...over });

    /** As much of an element as the button, the tile and its root are asked for. */
    function part(extra = {}) {
        const classes = new Set<string>();
        const heard = new Map<string, ((ev: unknown) => void)[]>();
        return {
            style: {} as Record<string, string>, innerHTML: '', title: '', removed: false,
            classList: {
                add: (c: string) => { classes.add(c); }, remove: (c: string) => { classes.delete(c); }, contains: (c: string) => classes.has(c),
                toggle: (c: string, on: boolean) => { if (on) classes.add(c); else classes.delete(c); },
            },
            addEventListener(type: string, fn: (ev: unknown) => void, how?: { signal?: AbortSignal }) {
                heard.set(type, [...heard.get(type) ?? [], ev => { if (!how?.signal?.aborted) fn(ev); }]);
            },
            fire(type: string, ev: unknown = {}) { heard.get(type)?.forEach(fn => fn(ev)); },
            setAttribute() {}, contains: () => false, remove() { this.removed = true; }, getBoundingClientRect: () => box(),
            ...extra,
        };
    }
    const block = (text: string) => ({ textContent: text, innerText: text, getBoundingClientRect: () => box({ left: 14, right: 286, top: 60, bottom: 100 }) });
    const on = (pre: unknown) => ({ target: { closest: () => pre } });

    function tile() {
        const button = part();
        (document as any).createElement = () => button;
        const host = part();
        const root = part({ appendChild() {}, querySelector: () => null });
        const stop = watchCode(host as any, root as any, () => ({ copy: 'Copy', copied: 'Copied' }));
        return { button, host, root, stop, shown: () => button.classList.contains('on') };
    }
    beforeEach(() => {
        Object.defineProperty(globalThis, 'document', { value: {}, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'getComputedStyle', { value: () => ({ direction: 'ltr' }), configurable: true, writable: true });
    });
    afterEach(() => {
        for (const [name, d] of before) { if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name]; }
    });

    test('over a block of code, and nowhere else', () => {
        const t = tile();
        t.root.fire('pointerover', on(block('ls')));
        expect(t.shown()).toBe(true);
        expect(t.button.title).toBe('Copy');
        t.root.fire('pointerover', on(null));
        expect(t.shown()).toBe(false);
    });
    test('a block written in under a pointer that was already there has it on the next move', () => {
        const t = tile();
        const pre = block('');
        t.root.fire('pointerover', on(pre));
        expect(t.shown()).toBe(false);
        pre.textContent = 'ls';
        t.root.fire('pointermove', on(pre));
        expect(t.shown()).toBe(true);
    });
    test('it goes with the pointer and with a scroll, and stays when a finger is lifted', () => {
        const t = tile();
        const point = () => t.root.fire('pointerover', on(block('ls')));
        point(); t.host.fire('pointerleave', { pointerType: 'touch' });
        expect(t.shown()).toBe(true);
        t.host.fire('pointerleave', { pointerType: 'mouse' });
        expect(t.shown()).toBe(false);
        point(); t.root.fire('scroll');
        expect(t.shown()).toBe(false);
    });
    test('taken off the board, it goes and nothing is listened to', () => {
        const t = tile();
        t.stop();
        expect(t.button.removed).toBe(true);
        t.root.fire('pointerover', on(block('ls')));
        expect(t.shown()).toBe(false);
    });
});
