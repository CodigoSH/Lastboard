import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path: string) => readFileSync(join(import.meta.dir, path), 'utf8');

describe('the settings menu with a keyboard', () => {
    const entries = read('RightDrawer.template.ts').match(/<\w+[^>]*data-section="[^"]*"/g) ?? [];

    test('every section is a button, so Tab stops on it', () => {
        expect(entries.length).toBeGreaterThanOrEqual(11);
        for (const entry of entries) expect(entry).toStartWith('<button type="button"');
    });

    test('the shared button shows where the focus is', () => {
        const css = read('../Button/Button.css');
        expect(css).not.toContain('outline: none');
        expect(css).toMatch(/\.btn:focus-visible\s*\{\s*outline: 2px solid/);
    });
});
