/**
 * A row of choices marked as a radio group answers the keyboard as one: Tab stops once, on the choice made (or the
 * first when none is), and the arrows move to the next choice and make it, Home and End to the first and the last.
 * Left and right follow the reading direction. Installed once on the root the groups are drawn in; groups drawn
 * later, or redrawn, are kept in step on their own.
 */

/** Where the arrows lead from `at` among `count` choices: round the ends, and backwards where the reading is. */
export function nextChoice(at: number, count: number, key: string, rtl: boolean): number | null {
    if (count < 1) return null;
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;
    const step = key === 'ArrowDown' || key === (rtl ? 'ArrowLeft' : 'ArrowRight') ? 1
        : key === 'ArrowUp' || key === (rtl ? 'ArrowRight' : 'ArrowLeft') ? -1 : 0;
    if (!step) return null;
    return (Math.max(at, 0) + step + count) % count;
}

const shown = (b: HTMLElement) => !b.hidden && !b.closest('[hidden]') && !(b as HTMLButtonElement).disabled;

/** The choices of a group that can be reached: drawn and not turned off. */
const choicesOf = (group: Element) => [...group.querySelectorAll<HTMLElement>('[role="radio"]')].filter(shown);

/** One stop for Tab in each group: the choice that is made, or the first. */
export function syncRadioTabs(root: ParentNode): void {
    root.querySelectorAll('[role="radiogroup"]').forEach(group => {
        const all = [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
        const reach = all.filter(shown);
        const stop = reach.find(b => b.getAttribute('aria-checked') === 'true') ?? reach[0];
        for (const b of all) {
            const want = b === stop ? '0' : '-1';
            if (b.getAttribute('tabindex') !== want) b.setAttribute('tabindex', want);
        }
    });
}

export function bindRadioKeys(root: Document | ShadowRoot): () => void {
    const onKey = (e: Event) => {
        const ev = e as KeyboardEvent;
        if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
        const radio = (ev.target as HTMLElement | null)?.closest?.('[role="radio"]') as HTMLElement | null;
        const group = radio?.closest('[role="radiogroup"]');
        if (!radio || !group) return;
        const choices = choicesOf(group);
        const rtl = getComputedStyle(group).direction === 'rtl';
        const to = nextChoice(choices.indexOf(radio), choices.length, ev.key, rtl);
        if (to === null) return;
        ev.preventDefault();
        const next = choices[to]!;
        next.focus();
        // Moving to a choice makes it, as a radio does: its own click handler decides what that means.
        if (next.getAttribute('aria-checked') !== 'true') next.click();
    };
    root.addEventListener('keydown', onKey);
    // Whatever draws the groups sets which choice is made; the stops follow it. (A page with no observer, in tests, keeps the keys.)
    const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => syncRadioTabs(root));
    watch?.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked', 'hidden', 'disabled'] });
    syncRadioTabs(root);
    return () => { root.removeEventListener('keydown', onKey); watch?.disconnect(); };
}
