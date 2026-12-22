import { escapeHtml } from '../../../services/escape';
import { NOTE_KINDS, noteItemHtml, type NoteItem, type NoteKind, type ReleaseNotes } from '../../../services/releaseNotes';
import { markHtml, tilesHtml, type Focus, type PieceState } from '../brand/brandMark';

/**
 * Markup for the update window.
 *
 * Every string arrives already translated: the component resolves i18n and this
 * file stays a pure function of its input, so a test can read each view without
 * pulling the i18n singleton (and its fetch/localStorage) with it.
 *
 * The window is one size in every view. What changes between them is drawn
 * inside it, and the mark in the middle is the same element all along: it moves,
 * takes itself apart and fills in again as the update advances.
 */

export type StepStatus = 'pending' | 'running' | 'ok' | 'skipped' | 'error';
export type UpdatePhase = 'idle' | 'available' | 'running' | 'restarting' | 'done' | 'error';
export type UpdateView = 'new' | 'notes' | 'run' | 'done' | 'err';

export interface UpdateModalText {
    /** What the window is about, for a screen reader while a step is all there is to read. */
    title: string;
    close: string;
    back: string;
    install: string;
    retry: string;
    /** "You have v1": under the new version's name. */
    have: string;
    /** Said under the button: nothing is replaced before the copy is made. */
    backup: string;
    /** What stands for the headline of a release that has none. */
    changes: string;
    /** "What's new in v2". */
    whatsNew: string;
    changelog: string;
    keepOpen: string;
    done: string;
    doneBack: string;
    errorTitle: string;
    /** How an installation that cannot replace itself is updated. */
    outside: string;
    copy: string;
    copied: string;
}

export interface UpdateModalData {
    view: UpdateView;
    currentVersion: string;
    latestVersion: string;
    /** Updated from outside: there is no button here to do it. */
    outside: boolean;
    /** Whether there is a command that does it, which is so with Compose. */
    command: boolean;
    notes: ReleaseNotes;
    /** The names of the kinds this page knows, in the reader's language. */
    kindNames: Record<string, string>;
    /** Which kind the notes are open on. */
    tab: number;
    /** What is being done now, and how far along it is. */
    phrase: string;
    count: string;
    /** Translated failure message, empty when there is none. */
    errorText: string;
    /** That the old version still runs, or what is known when that is not certain. */
    safeText: string;
    /** Whether the version there was is known to be still running. */
    safe: boolean;
    changelogUrl: string;
    text: UpdateModalText;
}

/** What updates a container installed with Compose. Typed as it is in any language. */
export const DOCKER_COMMAND = 'docker compose pull && docker compose up -d';

/** The page of one release; the list of all of them when the version is not one that can be a page's name. */
export const releaseUrl = (base: string, version: string): string =>
    /^v\d[\w.-]*$/.test(version) ? `${base}/tag/${version}` : base;

export const viewOf = (phase: UpdatePhase, reading: boolean): UpdateView => {
    if (phase === 'running' || phase === 'restarting') return 'run';
    if (phase === 'done') return 'done';
    if (phase === 'error') return 'err';
    return reading ? 'notes' : 'new';
};

/** Which step the update is on: the one that runs or failed, or the first that has not been done. */
export const stepAt = (statuses: StepStatus[]): number => {
    const at = statuses.findIndex(s => s === 'running' || s === 'error');
    const next = at < 0 ? statuses.findIndex(s => s === 'pending') : at;
    return next < 0 ? statuses.length - 1 : next;
};

/** The piece of the mark each step fills: downloading, checking (two steps), putting in place (two), coming back. */
const PIECE_OF_STEP = [0, 1, 1, 2, 2, 3];

/** The three panels and the dot. On a failure the dot stays, to be lit red, beside what had been done. */
export function piecesOf(view: UpdateView, statuses: StepStatus[]): PieceState[] {
    if (view !== 'run' && view !== 'err') return ['on', 'on', 'on', 'on'];
    const now = PIECE_OF_STEP[stepAt(statuses)] ?? 3;
    return [0, 1, 2, 3].map(i => {
        if (view === 'err') return i < now || i === 3 ? 'on' : 'off';
        return i < now ? 'on' : i === now ? 'now' : 'off';
    });
}

/**
 * Whether the version there was is certainly the one still running. Until the new one takes its place nothing has
 * changed; from there on (the install was under way when the answer was lost, or the restart did not come back) it
 * cannot be told from here, so it is not claimed.
 */
export const stillRunning = (install: StepStatus, restart: StepStatus): boolean =>
    restart === 'pending' && (install === 'pending' || install === 'error');

/** The kinds as the window names and colours them; one it does not know keeps its own name, in grey. */
const kindName = (kind: NoteKind, names: Record<string, string>) => escapeHtml(names[kind.id] ?? kind.name);
const kindTone = (kind: NoteKind) =>
    (NOTE_KINDS as readonly string[]).includes(kind.id) ? `var(--kind-${kind.id})` : 'var(--kind-removed)';

const line = (path: string, size: number) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const CHEVRON = line('<path d="M9 5l7 7-7 7"/>', 16);
const BACK = line('<path d="M15 5l-7 7 7 7"/>', 17);
const CROSS = line('<path d="M6 6l12 12M18 6L6 18"/>', 17);
const COPY = line('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/>', 16);
const CHECK = line('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 16);

/** Where the tiles gather while the window waits and while the update runs. Measured from its top centre. */
const REST: Focus = { x: 0, y: 94, reach: 178, hole: 40, below: 44 };
const RUN: Focus = { x: 0, y: 200, reach: 215, hole: 62, below: 66 };

/**
 * The window itself, drawn once. Only what is inside #modal-body is swapped as the update advances, so the window
 * keeps its open state and the mark is never born again halfway. It takes the focus of a click on nothing, so that a
 * key pressed next is still its own and not of what is behind.
 */
export const shell = () => `<dialog class="dialog-base" id="modal" tabindex="-1" aria-labelledby="um-title" data-view="new"><div class="stage">
    ${tilesHtml(REST, RUN)}
    <div class="mark">${markHtml()}</div>
    <div id="modal-body"></div>
</div></dialog>`;

/** A door for each kind the notes bring, from one to five or more, always in the same space. */
function strip(data: UpdateModalData): string {
    const kinds = data.notes.kinds;
    if (!kinds.length) {
        return `<div class="strip strip--one"><a href="${escapeHtml(data.changelogUrl)}" target="_blank" rel="noopener noreferrer"><span>${escapeHtml(data.text.changelog)}</span>${CHEVRON}</a></div>`;
    }
    const shape = kinds.length === 1 ? ' strip--one' : kinds.length > 4 ? ' strip--many strip--five' : kinds.length > 3 ? ' strip--many' : '';
    return `<div class="strip${shape}" style="--n:${kinds.length}">${kinds.map((k, i) =>
        `<button type="button" data-kind="${i}" style="--tone:${kindTone(k)}"><b>${k.items.length}</b><span><i aria-hidden="true"></i>${kindName(k, data.kindNames)}</span>${kinds.length === 1 ? CHEVRON : ''}</button>`).join('')}</div>`;
}

/** What is at the foot of the window before starting: the button, or how it is done from outside. */
function action(data: UpdateModalData): string {
    if (!data.outside) {
        return `<div class="act"><app-button variant="filled" id="btn-install">${escapeHtml(data.text.install)}</app-button><p class="fine">${escapeHtml(data.text.backup)}</p></div>`;
    }
    const command = data.command
        ? `<div class="cmd" dir="ltr"><code>${escapeHtml(DOCKER_COMMAND).replace('&amp;&amp; ', '&amp;&amp;<br>')}</code><button type="button" id="btn-copy" aria-label="${escapeHtml(data.text.copy)}" data-done="${escapeHtml(data.text.copied)}"><span class="cmd__copy">${COPY}</span><span class="cmd__done">${CHECK}</span></button></div>`
        : '';
    return `<div class="act">${command}<p class="fine">${escapeHtml(data.text.outside)}</p></div>`;
}

const noteItem = (item: NoteItem, i: number) =>
    `<li style="--i:${Math.min(i, 8)}">${noteItemHtml(item.text)}${item.sub.length ? `<ul>${item.sub.map(s => `<li>${noteItemHtml(s)}</li>`).join('')}</ul>` : ''}</li>`;

/** The changes of one kind. What the release says before its lists goes before the first of them. */
export function noteListHtml(notes: ReleaseNotes, tab: number): string {
    const intro = tab === 0 ? notes.intro.map(text => ({ text, sub: [] })) : [];
    return [...intro, ...(notes.kinds[tab]?.items ?? [])].map(noteItem).join('');
}

/** The version turning over from the one there was to the new one, from the first number that differs. */
export function rollHtml(sentence: string, from: string, to: string): string {
    const at = to ? sentence.indexOf(to) : -1;
    if (at < 0 || !from || from === to) return escapeHtml(sentence);
    let same = 0;
    while (same < to.length && to[same] === from[same]) same++;
    while (same > 0 && !/[.\-v]/.test(to[same - 1]!)) same--;
    return `${escapeHtml(sentence.slice(0, at) + to.slice(0, same))}<span class="roll"><span>${escapeHtml(from.slice(same)) || '&nbsp;'}</span><span>${escapeHtml(to.slice(same))}</span></span>${escapeHtml(sentence.slice(at + to.length))}`;
}

const view = (data: UpdateModalData): string => {
    const t = data.text;
    switch (data.view) {
        case 'new':
            return `
        <div class="view view--new${data.outside ? ' view--outside' : ''}">
            <h3 id="um-title">Lastboard ${escapeHtml(data.latestVersion)}</h3>
            <p class="sub">${escapeHtml(t.have)}</p>
            <p class="what" dir="auto"${data.notes.title ? ' lang="en"' : ''}>${escapeHtml(data.notes.title || t.changes)}</p>
            ${strip(data)}
        </div>
        ${action(data)}`;
        case 'notes':
            return `
        <div class="view view--notes">
            <h3 class="notes__name" id="um-title">${escapeHtml(t.whatsNew)}</h3>
            <div class="tabs" id="tabs" role="tablist" aria-labelledby="um-title">${data.notes.kinds.map((k, i) =>
                `<button type="button" role="tab" id="tab-${i}" data-kind="${i}" aria-controls="notes-list" aria-selected="${i === data.tab}" tabindex="${i === data.tab ? 0 : -1}">${kindName(k, data.kindNames)}<small>${k.items.length}</small></button>`).join('')}<span class="ink" id="ink" role="presentation"></span></div>
            <div class="list" id="notes-list" role="tabpanel" tabindex="0" aria-labelledby="tab-${data.tab}" lang="en" dir="ltr"><ul>${noteListHtml(data.notes, data.tab)}</ul></div>
        </div>
        ${action(data)}`;
        case 'run':
            return `
        <div class="view view--run" aria-busy="true">
            <h3 class="sr" id="um-title" tabindex="-1">${escapeHtml(t.title)}</h3>
            <div class="phase" id="phase" aria-live="polite"><span>${escapeHtml(data.phrase)}</span></div>
            <p class="sub" id="count">${escapeHtml(data.count)}</p>
            <p class="keep">${escapeHtml(t.keepOpen)}</p>
        </div>`;
        case 'done':
            return `
        <div class="view view--done">
            <h3 id="um-title" tabindex="-1" aria-label="${escapeHtml(t.done)}">${rollHtml(t.done, data.currentVersion, data.latestVersion)}</h3>
            <p class="sub">${escapeHtml(t.doneBack)}</p>
            <div class="load"></div>
        </div>`;
        case 'err':
            return `
        <div class="view view--err">
            <h3 id="um-title" tabindex="-1">${escapeHtml(t.errorTitle)}</h3>
            <p class="why" role="alert">${escapeHtml(data.errorText)}</p>
            ${data.safeText ? `<p class="safe${data.safe ? '' : ' safe--unsure'}">${escapeHtml(data.safeText)}</p>` : ''}
        </div>
        <div class="act"><app-button variant="filled" id="btn-retry">${escapeHtml(t.retry)}</app-button></div>`;
    }
};

export const body = (data: UpdateModalData): string => {
    // While the update runs there is no way back: there is no cancel endpoint,
    // and half a binary swap cannot be undone on request. Offering a way out
    // would be a lie, so it is not rendered.
    const closable = data.view !== 'run' && data.view !== 'done';
    return `
        ${data.view === 'notes' ? `<button type="button" class="corner corner--back" id="modal-back" aria-label="${escapeHtml(data.text.back)}">${BACK}</button>` : ''}
        ${closable ? `<button type="button" class="corner corner--close" id="modal-close" aria-label="${escapeHtml(data.text.close)}">${CROSS}</button>` : ''}
        ${view(data)}`;
};
