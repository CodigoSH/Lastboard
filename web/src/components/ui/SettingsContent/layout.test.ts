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

    it('the head of a page gives its button a line of its own, and what says how it stands is never one line cut short', () => {
        const css = readFileSync(join(import.meta.dir, 'SettingsContent.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const narrow = css.slice(css.indexOf('@container (max-width: 560px) {\n    .set-head'));
        expect(narrow).toMatch(/\.set-head \{[^}]*flex-wrap: wrap;[^}]*height: auto;/);
        expect(narrow).toMatch(/\.set-head__act \{ width: 100%; \}/);
        for (const line of css.match(/^\.set-(?:head|row)[^{\n]*\{[^}]*\}/gm) ?? []) {
            if (!line.startsWith('.set-row[data-action]')) expect(line).not.toContain('nowrap');
        }
    });

    it('the head of a page is as tall on every page', () => {
        // Going from one page to another must move nothing: a height that followed its text would.
        const css = readFileSync(join(import.meta.dir, 'SettingsContent.css'), 'utf8');
        expect(css).toMatch(/\n\.set-head \{[^}]*[; ]height: 132px;/);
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
