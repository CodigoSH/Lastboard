import { afterAll, describe, expect, test } from 'bun:test';

// The two windows take their words from the translation service, which on loading asks for a table and for the
// language of the browser. Here there is no browser: what is missing is stood in for, and taken away after.
const g = globalThis as { fetch: unknown; localStorage?: unknown };
const real = g.fetch;
const noStorage = g.localStorage === undefined;
const noLanguage = navigator.language === undefined;
g.fetch = async () => new Response('{}');
if (noStorage) g.localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
if (noLanguage) Object.defineProperty(navigator, 'language', { value: 'en', configurable: true });
afterAll(() => {
    g.fetch = real;
    if (noStorage) delete g.localStorage;
    if (noLanguage) delete (navigator as { language?: string }).language;
});
const { template: confirmation } = await import('./ConfirmationModal.template');
const { template: password } = await import('../PasswordConfirmModal/PasswordConfirmModal.template');

const SRC = new URL('../../../', import.meta.url).pathname;
const sources = Array.from(new Bun.Glob('**/*.ts').scanSync(SRC)).filter(f => !f.endsWith('.test.ts'));
const read = (f: string) => Bun.file(SRC + f).text();

describe('the button that deletes', () => {
    test('is red in the window that asks, and says what it does', () => {
        const html = confirmation({ title: 'Plex', message: 'm', destructive: true });
        expect(html).toContain('variant="danger"');
        expect(html).toContain('general.delete');
        expect(password({ title: 'Wipe', message: 'm', destructive: true })).toMatch(/variant="danger" id="btn-confirm">Wipe</);
    });

    test('any other question keeps the accent', () => {
        expect(confirmation({ title: 'Restart', message: 'm' })).toContain('variant="primary"');
        expect(password({ title: 'New codes', message: 'm' })).toContain('variant="primary"');
    });

    test('red is a colour of its own, not the accent', async () => {
        const css = await read('components/ui/Button/Button.css');
        const danger = css.slice(css.indexOf('.btn--danger {'));
        expect(danger).toContain('var(--danger-color)');
        expect(danger).not.toContain('--accent');
    });

    test('nothing outside those two windows is painted red', async () => {
        const own: string[] = [];
        for (const f of sources) if ((await read(f)).includes('variant="danger"')) own.push(f);
        expect(own).toEqual([]);
    });

    test('every question about deleting says that it deletes', async () => {
        const words = /delete_confirm|delete_section_message|clear_all_confirm|clear_data_confirm|remove_confirm'|style_delete_ask|confirm_reset_msg|title: i18n\.t\('action\.remove'\)/;
        const silent: string[] = [];
        let seen = 0;
        for (const f of sources) {
            const lines = (await read(f)).split('\n');
            lines.forEach((line, i) => {
                // Removing somebody's two-step sign-in deletes nothing of theirs.
                if (!words.test(line) || line.includes('admin_remove_confirm')) return;
                seen++;
                if (!/destructive: true|\btrue\b/.test(lines.slice(i, i + 5).join('\n'))) silent.push(`${f}:${i + 1}`);
            });
        }
        expect(silent).toEqual([]);
        expect(seen).toBeGreaterThanOrEqual(11);
    });
});
