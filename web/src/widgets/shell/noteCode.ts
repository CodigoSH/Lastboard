import { copyText } from '../../services/copyText';

/**
 * The button that copies a block of code in a note. There is one, outside the text, and it goes to the block the
 * pointer (or a finger) is on: a button inside the block would be written into the note and saved with it.
 * From the keyboard, Tab reaches it, it goes to the first block and the arrows take it to the others.
 */

const SVG = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"';
const COPY = `<svg ${SVG}><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
const DONE = `<svg ${SVG}><polyline points="20 6 9 17 4 12"/></svg>`;

/** How long the tick stays, in milliseconds. */
const DONE_MS = 1500;
/** The button's side, and what it keeps from the block's edges, in pixels. */
const SIDE = 24;
const GAP = 5;

interface Box { left: number; right: number; top: number; bottom: number }

/** A block's text as it is to be pasted: plain spaces, and no empty line at the end. */
export function codeText(drawn: string): string {
    return drawn.replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(/\n+$/, '');
}

/** Where the button goes, from the tile's corner: the block's end corner, or beside the lock when that is there. */
export function copyPlace(block: Box, tile: Box, lock: Box | null, rtl: boolean): { left: number; top: number } {
    const top = Math.max(block.top, tile.top) + GAP;
    let left = rtl ? Math.max(block.left, tile.left) + GAP : Math.min(block.right, tile.right) - GAP - SIDE;
    if (lock && left < lock.right && left + SIDE > lock.left && top < lock.bottom && top + SIDE > lock.top) {
        left = rtl ? lock.right + GAP : lock.left - GAP - SIDE;
    }
    return { left: left - tile.left, top: top - tile.top };
}

/** Puts the button in a note, and returns what takes it out. The words are asked for each time, so they follow the language. */
export function watchCode(host: HTMLElement, root: ShadowRoot, words: () => { copy: string; copied: string }): () => void {
    const listening = new AbortController();
    const { signal } = listening;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'note-btn note-copy';
    button.innerHTML = COPY;
    root.appendChild(button);

    let block: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const say = (done: boolean) => {
        clearTimeout(timer);
        button.innerHTML = done ? DONE : COPY;
        button.classList.toggle('done', done);
        button.title = done ? words().copied : words().copy;
        button.setAttribute('aria-label', button.title);
        if (done) timer = setTimeout(() => say(false), DONE_MS);
    };
    const hide = () => { block = null; button.classList.remove('on'); };
    const aim = (pre: HTMLElement) => {
        if (pre !== block) say(false);
        block = pre;
        const { left, top } = copyPlace(pre.getBoundingClientRect(), host.getBoundingClientRect(),
            root.querySelector('.note-corner')?.getBoundingClientRect() ?? null, getComputedStyle(host).direction === 'rtl');
        button.style.left = `${left}px`;
        button.style.top = `${top}px`;
        button.classList.add('on');
    };
    /** The block `step` places from the one aimed at, among those drawn and with something to copy. */
    const reach = (step: number) => {
        const blocks = [...root.querySelectorAll<HTMLElement>('.prose pre')].filter(p => p.textContent?.trim() && p.getClientRects().length);
        const next = blocks[Math.max(0, Math.min(blocks.length - 1, (block ? blocks.indexOf(block) : -1) + step))];
        if (!next) return;
        next.scrollIntoView({ block: 'nearest' });
        aim(next);
    };

    const point = (ev: Event) => {
        const at = ev.target as Element;
        if (button.contains(at)) return;
        const pre = at.closest<HTMLElement>('.prose pre');
        if (!pre || !pre.textContent?.trim()) { hide(); return; }
        aim(pre);
    };
    root.addEventListener('pointerover', point, { signal });
    // A block made, or written in, under a pointer that was already there is not entered again.
    root.addEventListener('pointermove', point, { signal });
    // A finger leaves as soon as it is lifted: what it touched keeps its button until something else is.
    host.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') hide(); }, { signal });
    // Scrolled, the block is no longer where the button is.
    // Held by the keyboard, it follows its block instead.
    root.addEventListener('scroll', () => (root.activeElement === button && block?.isConnected ? aim(block) : hide()), { capture: true, signal });
    button.addEventListener('focus', () => (block?.isConnected ? aim(block) : reach(1)));
    button.addEventListener('blur', hide);
    button.addEventListener('keydown', ev => {
        if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
        ev.preventDefault();
        reach(ev.key === 'ArrowDown' ? 1 : -1);
    });
    // The text keeps its selection and its caret.
    button.addEventListener('mousedown', (ev) => ev.preventDefault());
    button.addEventListener('click', async () => {
        if (!block) return;
        // Over plain http copying takes the focus from the text: what was being written gets it back, caret and all.
        const writing = root.activeElement as HTMLElement | null;
        const selection = (root as unknown as { getSelection?(): Selection | null }).getSelection?.() ?? document.getSelection();
        const caret = writing?.isContentEditable && selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
        const copied = await copyText(codeText(block.innerText));
        if (writing && root.activeElement !== writing) {
            writing.focus({ preventScroll: true });
            if (caret) { selection?.removeAllRanges(); selection?.addRange(caret); }
        }
        if (copied) say(true);
    });
    return () => { listening.abort(); clearTimeout(timer); button.remove(); };
}
