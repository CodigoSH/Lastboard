import { describe, expect, test } from 'bun:test';
import { providerOff, providerPage, providerRow, type ProviderView } from './providerPage.template';
import type { Field } from './pageParts.template';

const password = (f: Field) => `<input type="password" id="${f.id}">`;
const view = (over: Partial<ProviderView>): ProviderView => ({
    ...providerOff, status: 'ready', redirectUrl: 'https://panel.example/api/login/oidc/callback', ...over,
});
const saved = view({ source: 'settings', name: 'Casa', issuer: 'https://auth.example/o/', clientId: 'abcdefghijklmnop', hasSecret: true });

describe('the page of the sign-in provider', () => {
    test('says nothing before the server has answered', () => {
        expect(providerRow(providerOff)).toBe('');
        expect(providerPage(providerOff, password)).not.toContain('data-form');
    });

    test('offers to save, and to remove only what was saved here', () => {
        expect(providerPage(view({}), password)).not.toContain('provider-remove');
        expect(providerPage(saved, password)).toContain('provider-remove');
    });

    test('is read only when the server names the provider', () => {
        const html = providerPage({ ...saved, source: 'server' }, password);
        expect(html).not.toContain('data-form');
        expect(html).not.toContain('provider-save');
        expect(html).toContain('abcd…mnop');
    });

    test('draws the form anew only when what it was drawn from changes', () => {
        const key = (v: ProviderView) => /data-form="([^"]*)"/.exec(providerPage(v, password))![1];
        expect(key(saved)).toBe(key({ ...saved }));
        expect(key(saved)).not.toBe(key({ ...saved, issuer: 'https://other.example/' }));
    });

    test('escapes what was typed', () => {
        const html = providerPage({ ...saved, name: '"><img>' }, password);
        expect(html).not.toContain('<img>');
    });
});
