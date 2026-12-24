import { describe, expect, test } from 'bun:test';
import { toastDuration, toastHtml } from './Notifier.template';

const words = { close: 'Close' };

describe('how long a notice stays', () => {
    test('an error waits to be closed, with or without a button', () => {
        expect(toastDuration('error', 'No', false)).toBeNull();
        expect(toastDuration('error', 'No', true)).toBeNull();
    });
    test('a short one goes soon, and one with a button leaves time to reach it', () => {
        expect(toastDuration('success', 'Saved', false)).toBe(3000);
        expect(toastDuration('success', 'Moved', true)).toBe(6000);
    });
    test('a long one stays as long as it takes to read', () => {
        expect(toastDuration('warning', 'x'.repeat(100), false)).toBe(6500);
    });
});

describe('what a notice shows', () => {
    test('without a picture, how it went is the picture', () => {
        const html = toastHtml({ message: 'Saved' }, words, true);
        expect(html).toContain('toast__pic--kind');
        expect(html).not.toContain('toast__badge');
        expect(html).not.toContain('toast__action');
    });
    test('with one, how it went is a badge on it', () => {
        const html = toastHtml({ title: 'Media', message: 'Moved', image: '/icons/a.png' }, words, true);
        expect(html).toContain('<img src="/icons/a.png"');
        expect(html).toContain('toast__badge');
        expect(html).toContain('<b>Media</b>');
        expect(toastHtml({ message: 'Saved', iconHtml: '<svg id="own"></svg>' }, words, true)).toContain('id="own"');
    });
    test('only what leaves by itself has the ring of its time', () => {
        expect(toastHtml({ message: 'a' }, words, true)).toContain('toast__ring');
        expect(toastHtml({ message: 'a', type: 'error' }, words, false)).not.toContain('toast__ring');
    });
    test('names, messages and addresses are never markup', () => {
        const html = toastHtml({ title: '<i>', message: '<b onclick=x>', image: 'javascript:alert(1)' }, { close: '"><i>', action: '<u>' }, true);
        for (const bad of ['<i>', '<b onclick', '<u>', 'javascript:']) expect(html).not.toContain(bad);
        expect(html).toContain('toast__pic--kind');
    });
});
