import { describe, expect, test } from 'bun:test';
import { beyondUpdate, type AttentionItem } from './aboutPanel.template';

const items = [{ key: 'update' }, { key: 'channels' }] as unknown as AttentionItem[];

describe('what needs attention in About', () => {
    test('a new version is announced once: by its own card when there is one', () => {
        expect(beyondUpdate(items, { available: true }).map(i => i.key as string)).toEqual(['channels']);
    });
    test('and by the list when there is no card yet', () => {
        expect(beyondUpdate(items, null)).toHaveLength(2);
        expect(beyondUpdate(items, { available: false })).toHaveLength(2);
    });
    test('the card and the list are painted from the same filtered items', async () => {
        const source = await Bun.file(new URL('./SettingsContent.ts', import.meta.url)).text();
        expect(source).toContain('const items = beyondUpdate(this.attentionNow(), this.updateInfo);');
    });
    test('a check that could not be made is not announced as up to date, and gives the keyboard its button back', async () => {
        const source = await Bun.file(new URL('./SettingsContent.ts', import.meta.url)).text();
        expect(source).toContain('!this.updateInfo.available && !this.updateInfo.check_error)');
        expect(source).toContain('if (wasHere) button()?.focus();');
    });
});
