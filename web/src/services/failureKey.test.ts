import { afterAll, beforeAll, expect, test } from 'bun:test';
import { install, type StandIns } from '../testing/standIns';

let browser: StandIns;
let restore = () => {};
let failureKey: typeof import('./failureKey').failureKey;
beforeAll(async () => {
    browser = install();
    const { i18n } = await import('./i18n');
    const t = i18n.t;
    i18n.t = ((key: string) => key === 'auth.too_many_attempts' ? 'Too many attempts' : key) as typeof i18n.t;
    restore = () => { i18n.t = t; };
    ({ failureKey } = await import('./failureKey'));
    await browser.settle();
});
afterAll(() => { restore(); browser.restore(); });

// Somebody locked out for a while was told the password was wrong.
test('the reason the server gave is said when there is a text for it, and the general one otherwise', () => {
    expect(failureKey(new Error('auth.too_many_attempts'), 'x.general')).toBe('auth.too_many_attempts');
    expect(failureKey(new Error('error.nobody_translated'), 'x.general')).toBe('x.general');
    expect(failureKey(new Error('Failed to fetch'), 'x.general')).toBe('x.general');
    expect(failureKey(null, 'x.general')).toBe('x.general');
});
