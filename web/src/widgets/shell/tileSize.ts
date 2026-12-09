/** A tile's size in cells: the board's own numbers when it gives them, else measured. */
export function tileSize(host: HTMLElement): { w: number; h: number } {
    const card = host.closest('.bookmark-grid__card') as HTMLElement | null;
    const style = card ? getComputedStyle(card) : null;
    const w = parseInt(style?.getPropertyValue('--w') || '');
    const h = parseInt(style?.getPropertyValue('--h') || '');
    if (w && h) return { w, h };
    const r = host.getBoundingClientRect();
    return { w: Math.max(1, Math.round((r.width + 16) / 116)), h: Math.max(1, Math.round((r.height + 16) / 116)) };
}
