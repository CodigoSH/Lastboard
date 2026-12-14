import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The section templates import the i18n singleton and cannot be rendered here, so what keeps
// Preferences inside a phone's width is read from their source.
const sources = ['SettingsContent.template.ts', 'notifyChannels.template.ts'].map(f => ({
    file: f,
    code: readFileSync(join(import.meta.dir, f), 'utf8'),
}));

describe('Preferences on a narrow screen', () => {
    it('no grid of cards is given a bare 1fr column inline', () => {
        // The stylesheet's minmax(0, 1fr) lets a card narrow to the panel. An inline "1fr" means
        // minmax(auto, 1fr): a line that will not wrap, such as a channel's last error, widened the
        // card past the panel, 604px in a 357px drawer.
        for (const { file, code } of sources) {
            expect({ file, found: code.match(/grid-template-columns:\s*1fr/g) ?? [] }).toEqual({ file, found: [] });
        }
    });

    it('the name of a card with an add button sits on its border, leaving the button a row of its own', () => {
        // "Notificaciones" and its button did not fit side by side at 375px.
        const headers = sources.flatMap(({ code }) =>
            code.match(/<div class="settings-content__card-head"[^>]*>\s*<h3 class="settings-content__title">[^\n]*\n[^\n]*<app-button[^>]*data-action="(?:add-|open-add-)[^"]*"/g) ?? []);
        // Users, Proxmox, Docker and the alert channels: finding fewer means the pattern stopped matching.
        expect(headers.length).toBe(4);
        const css = readFileSync(join(import.meta.dir, 'SettingsContent.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        expect(css).toMatch(/\.bento-card \.settings-content__title \{[^}]*position: absolute;/);
        expect(css).toMatch(/\.settings-content__card-head \{[^}]*flex-wrap: wrap;/);
    });
});

describe('a row of Preferences that is hidden', () => {
    it('is not shown again by the rule that lays rows out', () => {
        // Both are a class on the same element: the more specific rule wins, and between equals the later one.
        const css = readFileSync(join(import.meta.dir, 'SettingsContent.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const hiddenRow = ['.settings-content__action-row', '.settings-content__action-row--hidden'];
        const matching: Array<{ weight: number; display: string }> = [];
        for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            const display = body!.match(/(?:^|;)\s*display\s*:\s*([\w-]+)/)?.[1];
            if (!display) continue;
            for (const selector of selectors!.split(',').map(s => s.trim())) {
                const classes = selector.match(/\.[\w-]+/g) ?? [];
                if (classes.join('') !== selector || !classes.every(c => hiddenRow.includes(c))) continue;
                matching.push({ weight: classes.length, display });
            }
        }
        // The row's own layout and the rule that hides it: finding fewer means the reading stopped matching.
        expect(matching.length).toBeGreaterThanOrEqual(2);
        const winner = matching.reduce((a, b) => (b.weight >= a.weight ? b : a));
        expect(winner.display).toBe('none');
    });

    it('leaves the row above it ending like a last one', () => {
        // :last-child still points at the hidden row, so the one above kept its line, doubled by the next group's.
        const css = readFileSync(join(import.meta.dir, 'SettingsContent.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const body = css.match(/\.settings-content__action-row:has\(\+ \.settings-content__action-row--hidden\)\s*\{([^{}]*)\}/)?.[1] ?? '';
        expect(body).toMatch(/border-bottom:\s*none/);
        expect(body).toMatch(/padding-bottom:\s*0\b/);
    });
});

describe('Preferences for a screen reader', () => {
    it('every slider has a label that points at it', () => {
        // A range input with only a visible caption beside it is announced as "slider" and nothing else.
        for (const { file, code } of sources) {
            for (const input of code.match(/<input type="range"[^>]*/g) ?? []) {
                const id = input.match(/id="([^"]+)"/)?.[1];
                expect({ file, input: input.slice(0, 40), id: !!id }).toEqual({ file, input: input.slice(0, 40), id: true });
                expect({ file, id, labelled: code.includes(`for="${id}"`) }).toEqual({ file, id, labelled: true });
            }
        }
    });
});
