import { describe, expect, test } from 'bun:test';
import { nextChoice, syncRadioTabs } from './radioKeys';

describe('the arrows in a group of choices', () => {
    test('move to the next and the previous choice, round the ends', () => {
        expect(nextChoice(0, 3, 'ArrowRight', false)).toBe(1);
        expect(nextChoice(2, 3, 'ArrowRight', false)).toBe(0);
        expect(nextChoice(0, 3, 'ArrowLeft', false)).toBe(2);
        expect(nextChoice(1, 3, 'ArrowDown', false)).toBe(2);
        expect(nextChoice(1, 3, 'ArrowUp', false)).toBe(0);
    });

    test('follow the reading direction from right to left', () => {
        expect(nextChoice(0, 3, 'ArrowLeft', true)).toBe(1);
        expect(nextChoice(0, 3, 'ArrowRight', true)).toBe(2);
        // Up and down do not turn round.
        expect(nextChoice(0, 3, 'ArrowDown', true)).toBe(1);
    });

    test('Home and End go to the first and the last; other keys are left alone', () => {
        expect(nextChoice(1, 4, 'Home', false)).toBe(0);
        expect(nextChoice(1, 4, 'End', false)).toBe(3);
        expect(nextChoice(1, 4, 'Enter', false)).toBeNull();
        expect(nextChoice(0, 0, 'ArrowRight', false)).toBeNull();
    });
});

/** Just enough of a radio button for the stops: its attributes, whether it is hidden. */
class Radio {
    attrs = new Map<string, string>();
    hidden = false;
    disabled = false;
    constructor(checked: boolean, hidden = false) { this.attrs.set('aria-checked', String(checked)); this.hidden = hidden; }
    getAttribute(n: string) { return this.attrs.get(n) ?? null; }
    setAttribute(n: string, v: string) { this.attrs.set(n, v); }
    closest() { return null; }
}
const rootOf = (...groups: Radio[][]) => ({
    querySelectorAll: () => groups.map(radios => ({ querySelectorAll: () => radios })),
}) as unknown as ParentNode;

describe('Tab in a group of choices', () => {
    test('stops once, on the choice that is made', () => {
        const radios = [new Radio(false), new Radio(true), new Radio(false)];
        syncRadioTabs(rootOf(radios));
        expect(radios.map(r => r.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    });

    test('stops on the first choice that can be reached when none is made', () => {
        const radios = [new Radio(false, true), new Radio(false), new Radio(false)];
        syncRadioTabs(rootOf(radios));
        expect(radios.map(r => r.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    });

    test('does not stop on a made choice that is hidden', () => {
        const radios = [new Radio(false), new Radio(true, true)];
        syncRadioTabs(rootOf(radios));
        expect(radios.map(r => r.getAttribute('tabindex'))).toEqual(['0', '-1']);
    });
});
