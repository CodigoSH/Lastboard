import { describe, expect, test } from 'bun:test';
import { DEFAULT_AVATAR, template } from './Avatar.template';

describe('the picture of an account', () => {
    test('without one of its own it is the default drawing, never its initials', () => {
        for (const src of [undefined, '', 'javascript:alert(1)']) {
            const html = template({ src, alt: 'Ana' });
            expect(html).toContain(`<img src="${DEFAULT_AVATAR}"`);
            expect(html.replace(/<[^>]*>/g, '').trim()).toBe('');
        }
    });
    test('its own is shown when it has one', () => {
        expect(template({ src: '/images/ana.png', alt: 'Ana' })).toContain('<img src="/images/ana.png"');
    });
});
