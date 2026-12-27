import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// One tick box in the whole interface, drawn in styles/shared.css. A new one that forgets the class would show
// the browser's own, and nothing else would say so.

const src = `${import.meta.dir}/..`;
const shared = readFileSync(`${src}/styles/shared.css`, 'utf8');
const login = readFileSync(`${src}/../login.html`, 'utf8');

/** The switches, which turn something on at once and are another thing. */
const SWITCH = /class="(toggle-switch|modal-switch|where__switch)"/;

describe('the tick box', () => {
    test('is the house\'s in every form, list and window', () => {
        const plain: string[] = [];
        let seen = 0;
        for (const file of new Bun.Glob('**/*.ts').scanSync(src)) {
            // The text of a Markdown is drawn from its own element, which the shared rule names.
            if (file.endsWith('.test.ts') || file === 'services/MarkdownParser.ts') continue;
            const lines = readFileSync(`${src}/${file}`, 'utf8').split('\n');
            lines.forEach((line, i) => {
                for (const m of line.matchAll(/<input type="checkbox"[^>]*/g)) {
                    seen++;
                    const before = (lines[i - 1] ?? '') + line.slice(0, m.index);
                    if (!/class="([^"]* )?tick"/.test(m[0]) && !SWITCH.test(before)) plain.push(`${file}:${i + 1}`);
                }
            });
        }
        expect(seen).toBeGreaterThan(15);
        expect(plain).toEqual([]);
    });

    test('no sheet of its own asks the browser for another', () => {
        const own: string[] = [];
        for (const file of new Bun.Glob('**/*.css').scanSync(src)) {
            const css = readFileSync(`${src}/${file}`, 'utf8');
            for (const m of css.matchAll(/([^{}]*)\{[^{}]*(?<!-)accent-color:/g)) if (!m[1]!.includes('range')) own.push(file);
        }
        expect(own).toEqual([]);
    });

    test('keeps its ring when chosen, wherever it sits', () => {
        const ringless: string[] = [];
        for (const file of new Bun.Glob('**/*.css').scanSync(src)) {
            if (file === 'styles/shared.css') continue;
            const css = readFileSync(`${src}/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
            for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
                // The plain rule scores no more than the shared one, which comes after it.
                const selector = m[1]!.trim();
                if (/\.tick\b/.test(selector) && /box-shadow:/.test(m[2]!)
                    && selector !== '.select-box.tick' && !selector.endsWith(':not(.checked)')) ringless.push(`${file}: ${selector}`);
            }
        }
        expect(ringless).toEqual([]);
    });

    test('is drawn the same on the sign-in page, which loads its own styles', () => {
        for (const line of ['border: 1px solid var(--text-dim);', 'border-radius: 4px;', 'box-shadow: inset 0 0 0 3px var(--surface-solid);']) {
            expect(shared).toContain(line);
            expect(login).toContain(line);
        }
        expect(login).toContain('id="remember_me" name="remember_me" class="tick"');
    });
});
