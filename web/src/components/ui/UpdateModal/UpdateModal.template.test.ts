import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UPDATE_STEPS } from '../../../services/UpdateService';
import { parseReleaseNotes } from '../../../services/releaseNotes';
import {
    body, piecesOf, releaseUrl, rollHtml, shell, stepAt, stillRunning, viewOf, DOCKER_COMMAND,
    type StepStatus, type UpdateModalData,
} from './UpdateModal.template';

const NOTES = `**More at a glance**\n\nA word before.\n\n### Fixed\n- One.\n\n### Added\n- **Weather**: up to six places.\n- Two.`;

const data = (over: Partial<UpdateModalData> = {}): UpdateModalData => ({
    view: 'new',
    currentVersion: 'v1.6.2',
    latestVersion: 'v1.7.0',
    outside: false,
    command: false,
    notes: parseReleaseNotes(NOTES),
    kindNames: { added: 'Añadido', changed: 'Cambiado', fixed: 'Corregido', security: 'Seguridad', removed: 'Eliminado' },
    tab: 0,
    phrase: 'Downloading…',
    count: 'Step 1 of 6',
    errorText: '',
    safeText: '',
    safe: true,
    changelogUrl: 'https://example.test/releases',
    text: {
        title: 'Software update', close: 'Close', back: 'Back', install: 'Update', retry: 'Retry',
        have: 'You have v1.6.2', backup: 'A copy is made first.', changes: 'Changes: 3', whatsNew: "What's new in v1.7.0",
        changelog: 'Changelog', keepOpen: "Don't close this window.", done: 'You now have v1.7.0', doneBack: 'Going back…',
        errorTitle: 'Update failed', outside: 'Updated from outside.', copy: 'Copy', copied: 'Copied',
    },
    ...over,
});

/** The first `n` steps done, and what the next one is. */
const steps = (n: number, next: StepStatus = 'running'): StepStatus[] =>
    UPDATE_STEPS.map((_, i) => (i < n ? 'ok' : i === n ? next : 'pending'));

describe('before starting', () => {
    it('says both versions, what the new one is about and that a copy is made first', () => {
        const out = body(data());
        for (const said of ['Lastboard v1.7.0', 'You have v1.6.2', 'More at a glance', 'A copy is made first.', 'id="btn-install"', 'id="modal-close"']) {
            expect(out).toContain(said);
        }
    });

    it('has a door for each kind of change, with how many there are', () => {
        const out = body(data());
        expect(out.match(/<button type="button" data-kind=/g)).toHaveLength(2);
        expect(out).toMatch(/data-kind="0"[^>]*--kind-added[^>]*><b>2<\/b>.*?Añadido/);
        expect(out).toMatch(/data-kind="1"[^>]*--kind-fixed[^>]*><b>1<\/b>.*?Corregido/);
    });

    it('lays out from one kind to more than the known five', () => {
        const kinds = ['Added', 'Changed', 'Fixed', 'Security', 'Removed', 'Known issues'];
        const strip = (n: number) => body(data({ notes: parseReleaseNotes(kinds.slice(0, n).map(k => `### ${k}\n- x`).join('\n')) })).match(/class="(strip[^"]*)"/)?.[1];
        expect([1, 2, 3, 4, 5].map(strip)).toEqual(['strip strip--one', 'strip', 'strip', 'strip strip--many', 'strip strip--many strip--five']);
        // One it does not know keeps its own name.
        expect(body(data({ notes: parseReleaseNotes('### Known issues\n- x') }))).toContain('Known issues');
    });

    it('without a headline says how many changes there are, and without notes leads to the page of the release', () => {
        expect(body(data({ notes: parseReleaseNotes('### Fixed\n- x') }))).toContain('Changes: 3');
        const none = body(data({ notes: parseReleaseNotes('') }));
        expect(none).toContain('href="https://example.test/releases"');
        expect(none).not.toContain('data-kind');
    });

    it('offers no button where the program cannot replace itself: how it is done, with the command if there is one', () => {
        const docker = body(data({ outside: true, command: true }));
        expect(docker).not.toContain('id="btn-install"');
        expect(docker).toContain('Updated from outside.');
        expect(docker.replace(/<br>/g, ' ')).toContain(DOCKER_COMMAND.replace('&&', '&amp;&amp;'));
        const image = body(data({ outside: true }));
        expect(image).toContain('Updated from outside.');
        expect(image).not.toContain('docker compose');
        expect(body(data({ view: 'notes', outside: true }))).not.toContain('id="btn-install"');
    });

    it('leads to the page of that version', () => {
        expect(releaseUrl('https://x.test/releases', 'v2.0.0-Beta.01')).toBe('https://x.test/releases/tag/v2.0.0-Beta.01');
        expect(releaseUrl('https://x.test/releases', '')).toBe('https://x.test/releases');
        expect(releaseUrl('https://x.test/releases', '../../evil')).toBe('https://x.test/releases');
    });
});

describe('what is new', () => {
    it('shows one kind at a time, with a way back', () => {
        const out = body(data({ view: 'notes', tab: 1 }));
        expect(out).toContain('id="modal-back"');
        expect(out.match(/role="tab"/g)).toHaveLength(2);
        expect(out).toMatch(/id="tab-1"[^>]*aria-selected="true" tabindex="0"/);
        expect(out).toContain('One.');
        expect(out).not.toContain('up to six');
    });

    it('what the release says before its lists goes with the first of them', () => {
        expect(body(data({ view: 'notes', tab: 0 }))).toContain('A word before.');
        expect(body(data({ view: 'notes', tab: 1 }))).not.toContain('A word before.');
    });
});

describe('while it runs', () => {
    // While it runs there is no cancel endpoint and no way to undo half a binary
    // swap, so nothing that abandons it may be offered.
    it('offers no way out', () => {
        const out = body(data({ view: 'run' }));
        expect(out).toContain('Downloading…');
        expect(out).toContain('Step 1 of 6');
        expect(out).toContain('aria-busy="true"');
        expect(out).not.toMatch(/<button|<app-button|<a /);
    });

    it('running and restarting are the same view', () => {
        expect(viewOf('running', true)).toBe('run');
        expect(viewOf('restarting', false)).toBe('run');
        expect(viewOf('available', true)).toBe('notes');
        expect(viewOf('idle', false)).toBe('new');
    });

    it('counts the step that runs, or the next one while none does', () => {
        expect(stepAt(steps(0, 'pending'))).toBe(0);
        expect(stepAt(steps(3))).toBe(3);
        expect(stepAt(['ok', 'skipped', 'pending', 'pending', 'pending', 'pending'])).toBe(2);
        expect(stepAt(['ok', 'ok', 'ok', 'error', 'pending', 'pending'])).toBe(3);
        expect(stepAt(steps(6))).toBe(5);
    });

    // A piece must never look filled in unless the server said that part was done.
    it('fills the mark with what is done, and only that', () => {
        expect(piecesOf('run', steps(0))).toEqual(['now', 'off', 'off', 'off']);
        expect(piecesOf('run', steps(2))).toEqual(['on', 'now', 'off', 'off']);
        expect(piecesOf('run', steps(4))).toEqual(['on', 'on', 'now', 'off']);
        expect(piecesOf('run', steps(5))).toEqual(['on', 'on', 'on', 'now']);
        expect(piecesOf('err', steps(2, 'error'))).toEqual(['on', 'off', 'off', 'on']);
        expect(piecesOf('new', steps(0, 'pending'))).toEqual(['on', 'on', 'on', 'on']);
    });
});

describe('how it ends', () => {
    it('the number turns over from the one there was, whole numbers at a time', () => {
        expect(rollHtml('You have v1.12.2 now', 'v1.12.1', 'v1.12.2')).toBe('You have v1.12.<span class="roll"><span>1</span><span>2</span></span> now');
        expect(rollHtml('v1.12.10', 'v1.12.9', 'v1.12.10')).toBe('v1.12.<span class="roll"><span>9</span><span>10</span></span>');
        expect(rollHtml('v2.0.0-Beta.02', 'v1.12.2', 'v2.0.0-Beta.02')).toBe('v<span class="roll"><span>1.12.2</span><span>2.0.0-Beta.02</span></span>');
        expect(rollHtml('No version', 'v1', '')).toBe('No version');
    });

    it('a failure says why, that the old version still runs, and can be tried again or closed', () => {
        const out = body(data({ view: 'err', errorText: 'Integrity check failed', safeText: 'Still on v1.6.2' }));
        for (const said of ['Update failed', 'Integrity check failed', 'Still on v1.6.2', 'id="btn-retry"', 'id="modal-close"']) expect(out).toContain(said);
        expect(out).not.toContain('safe--unsure');
    });

    it('does not claim the old version is running once the new one may be in its place', () => {
        expect(stillRunning('pending', 'pending')).toBe(true);
        expect(stillRunning('error', 'pending')).toBe(true);
        expect(stillRunning('running', 'pending')).toBe(false);
        expect(stillRunning('ok', 'error')).toBe(false);
        expect(body(data({ view: 'err', safeText: '' }))).not.toContain('class="safe');
    });
});

describe('the window', () => {
    it('escapes what comes from the server, in every view', () => {
        const evil = '<img src=x onerror=alert(1)>';
        for (const view of ['new', 'notes', 'run', 'done', 'err'] as const) {
            const out = body(data({
                view, latestVersion: evil, currentVersion: evil, errorText: evil, safeText: evil, phrase: evil,
                notes: parseReleaseNotes(`**${evil}**\n\n### ${evil}\n- **${evil}**: ${evil}`),
                text: { ...data().text, done: `Now ${evil}`, have: evil, whatsNew: evil },
            }));
            expect(out).not.toContain('<img');
        }
    });

    it('is one size, whatever it shows', () => {
        const css = readFileSync(join(import.meta.dir, 'UpdateModal.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const dialog = css.match(/dialog\.dialog-base \{([^}]*)\}/)?.[1] ?? '';
        expect(dialog).toMatch(/\n\s*height: min\(520px/);
        // No rule for one view gives the window or its strip of kinds another size.
        const sized = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel = '', rule = '']) =>
            /(\.stage|\.dialog-base|\.strip(--\w+)?)\s*$/.test(sel.trim()) && /(^|[\s;])height:/.test(rule)).map(m => m[1]!.trim());
        expect(sized).toEqual(['dialog.dialog-base', '.stage', '.strip']);
    });

    it('keeps one mark all along: it is not in what is drawn again', () => {
        expect(shell()).toContain('class="lb-mark"');
        expect(shell()).toContain('tabindex="-1"');
        expect(body(data())).not.toContain('lb-mark');
    });
});
