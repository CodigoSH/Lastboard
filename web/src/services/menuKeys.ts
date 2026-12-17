/** Where the arrows, Home and End go in a list of choices; null for any other key. Enter and Escape are the list's own. */
export function arrowTarget<T>(key: string, items: readonly T[], current: T | null): T | null {
    if (!items.length) return null;
    const at = current === null ? -1 : items.indexOf(current);
    if (key === 'ArrowDown') return items[(at + 1) % items.length];
    if (key === 'ArrowUp') return items[at <= 0 ? items.length - 1 : at - 1];
    if (key === 'Home') return items[0];
    if (key === 'End') return items[items.length - 1];
    return null;
}
