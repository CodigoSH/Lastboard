import { describe, expect, test } from 'bun:test';
import { SECRET_MASK } from '../services/secretField';
import { planApiSecrets } from './apiSecrets';

const base = { url: 'http://s.test/x', rows: [], keyRaw: '', keySaved: false, previousHeaderNames: [] };

describe('the key', () => {
    test('typing one stores it; the dots change nothing; emptying removes it', () => {
        expect(planApiSecrets({ ...base, keyRaw: 'tok' }).patch).toEqual({ set: { key: 'tok' }, clear: [] });
        expect(planApiSecrets({ ...base, keyRaw: SECRET_MASK, keySaved: true }).patch).toBeNull();
        expect(planApiSecrets({ ...base, keyRaw: '', keySaved: true }).patch).toEqual({ set: {}, clear: ['key'] });
    });
});

describe('headers that name the key', () => {
    test('stay in the widget, in any of the three forms', () => {
        for (const value of ['Bearer {{key}}', 'Basic {{key|base64}}', '{{key|url}}']) {
            const p = planApiSecrets({ ...base, rows: [{ name: 'Authorization', raw: value, saved: false }] });
            expect(p.headers).toEqual({ Authorization: value });
            expect(p.headerNames).toEqual([]);
            expect(p.patch).toBeNull();
        }
    });
    test('typed over a secret value, the secret goes', () => {
        const p = planApiSecrets({ ...base, rows: [{ name: 'X-A', raw: '{{key}}', saved: true }], previousHeaderNames: ['X-A'] });
        expect(p.headers).toEqual({ 'X-A': '{{key}}' });
        expect(p.patch).toEqual({ set: {}, clear: ['header.x-a'] });
    });
    test('a constant the widget held stays while it is left alone, and becomes a secret when changed', () => {
        const row = { name: 'OCS-APIRequest', raw: 'true', saved: false, plain: 'true' };
        expect(planApiSecrets({ ...base, rows: [row] }).headers).toEqual({ 'OCS-APIRequest': 'true' });
        const changed = planApiSecrets({ ...base, rows: [{ ...row, raw: 'other' }] });
        expect(changed.headers).toEqual({});
        expect(changed.patch).toEqual({ set: { 'header.ocs-apirequest': 'other' }, clear: [] });
    });
});

describe('secret headers', () => {
    test('names go to the widget and values to the store, by lower-case name', () => {
        const p = planApiSecrets({ ...base, rows: [{ name: 'X-Api-Key', raw: 'abc', saved: false }, { name: '', raw: '', saved: false }] });
        expect(p.headerNames).toEqual(['X-Api-Key']);
        expect(p.patch).toEqual({ set: { 'header.x-api-key': 'abc' }, clear: [] });
    });
    test('a saved value left as dots is not sent', () => {
        const p = planApiSecrets({ ...base, rows: [{ name: 'Authorization', raw: SECRET_MASK, saved: true }], previousHeaderNames: ['Authorization'] });
        expect(p.headerNames).toEqual(['Authorization']);
        expect(p.patch).toBeNull();
    });
    test('emptying a saved value removes it; a removed row takes its value with it', () => {
        const p = planApiSecrets({ ...base, rows: [{ name: 'A', raw: '', saved: true }], previousHeaderNames: ['A', 'B'] });
        expect(p.patch).toEqual({ set: {}, clear: ['header.a', 'header.b'] });
    });
    test('names that are not header names, or repeat, are dropped', () => {
        const p = planApiSecrets({ ...base, rows: [
            { name: 'bad name', raw: 'x', saved: false }, { name: '1abc', raw: 'x', saved: false },
            { name: 'X-A', raw: 'one', saved: false }, { name: 'x-a', raw: 'two', saved: false },
        ] });
        expect(p.headerNames).toEqual(['X-A']);
        expect(p.patch).toEqual({ set: { 'header.x-a': 'one' }, clear: [] });
    });
});

// The server is told which saved secrets the form goes on using, so it can say
// that one belongs to another server than the address being saved.
describe('the saved secrets a form goes on using', () => {
    const saved = { ...base, keyRaw: SECRET_MASK, keySaved: true };
    test('the key, when the address or a header names it', () => {
        expect(planApiSecrets({ ...saved, url: 'http://s.test/a?apikey={{key|url}}' }).keep).toEqual(['key']);
        expect(planApiSecrets({ ...saved, rows: [{ name: 'A', raw: 'Token {{key}}', saved: false }] }).keep).toEqual(['key']);
        expect(planApiSecrets(saved).keep).toEqual([]);
    });
    test('not one typed again, emptied, or never saved', () => {
        for (const [keyRaw, keySaved] of [['new', true], ['', true], ['', false]] as const) {
            expect(planApiSecrets({ ...base, url: 'http://s.test/{{key}}', keyRaw, keySaved }).keep).toEqual([]);
        }
    });
    test('each saved header left as dots', () => {
        const p = planApiSecrets({ ...base, rows: [
            { name: 'X-A', raw: SECRET_MASK, saved: true }, { name: 'X-B', raw: 'new', saved: true },
            { name: 'X-C', raw: '', saved: false },
        ], previousHeaderNames: ['X-A', 'X-B'] });
        expect(p.keep).toEqual(['header.x-a']);
    });
});
