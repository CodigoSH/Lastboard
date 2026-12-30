import { describe, expect, test } from 'bun:test';
import { loginOutcome, profileOutcome, withoutOutcome } from './oidcOutcome';

describe('what the address says about a journey to the sign-in provider', () => {
    test('each page reads its own words', () => {
        expect(loginOutcome('?oidc=unknown')).toEqual({ key: 'oidc.err_unknown', type: 'error' });
        expect(profileOutcome('?view=settings&oidc=linked')).toEqual({ key: 'oidc.linked', type: 'success' });
        expect(profileOutcome('?oidc=taken')).toEqual({ key: 'oidc.err_taken', type: 'error' });
        expect(loginOutcome('?oidc=linked')).toBeNull();
    });

    test('a word it does not know says nothing', () => {
        for (const search of ['', '?oidc=', '?oidc=<b>', '?oidc=toString']) expect(loginOutcome(search)).toBeNull();
    });

    test('the word leaves the address and the rest stays', () => {
        expect(withoutOutcome('/', '?view=settings&tab=account&sel=oidc&oidc=linked', '')).toBe('/?view=settings&tab=account&sel=oidc');
        expect(withoutOutcome('/login', '?oidc=failed', '')).toBe('/login');
    });
});
