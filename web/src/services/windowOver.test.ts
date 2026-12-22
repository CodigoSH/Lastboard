import { describe, expect, test } from 'bun:test';
import { windowOver } from './windowOver';

/** The document as the page sees it: what hangs from the body, each with a dialog inside or not. */
const body = (...items: { dialog?: boolean; page?: boolean }[]) => ({
    querySelectorAll: () => items.map(i => ({
        shadowRoot: { querySelector: () => (i.dialog ? {} : null) },
        hasAttribute: (a: string) => a === 'open' && !!i.page,
    })),
}) as unknown as ParentNode;

describe('whether a window is over a page', () => {
    test('any window counts, whatever it is called', () => {
        expect(windowOver(body({}, { dialog: true }))).toBe(true);
    });
    test('none open is none', () => {
        expect(windowOver(body({}, {}))).toBe(false);
    });
    test("the page's own window is the page's business", () => {
        expect(windowOver(body({ dialog: true, page: true }))).toBe(false);
    });
});
