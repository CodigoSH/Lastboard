import { describe, expect, test } from 'bun:test';
import { skippedTime } from './clockViews';

describe('a time the clock\'s zone jumps over', () => {
    test('says the time counted to instead', () => {
        expect(skippedTime('2027-03-28T02:30', 'Europe/Madrid')).toBe('03:30');
    });

    test('is nothing for a time that exists, or for none', () => {
        expect(skippedTime('2027-03-28T04:00', 'Europe/Madrid')).toBeNull();
        expect(skippedTime('2027-10-31T02:30', 'Europe/Madrid')).toBeNull();
        expect(skippedTime('', 'Europe/Madrid')).toBeNull();
    });
});
