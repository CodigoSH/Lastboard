import { describe, expect, test } from 'bun:test';
import { parentPage, splitPath } from './pagePath';

describe('where a page of the settings is', () => {
    test('a path is its section and what hangs from it', () => {
        expect(splitPath('users')).toEqual({ section: 'users', page: '' });
        expect(splitPath('users/new/perms')).toEqual({ section: 'users', page: 'new/perms' });
    });
    test('up is one level, and from the first one the main page', () => {
        expect(parentPage('new/perms')).toBe('new');
        expect(parentPage('new')).toBe('');
        expect(parentPage('')).toBe('');
    });
});
