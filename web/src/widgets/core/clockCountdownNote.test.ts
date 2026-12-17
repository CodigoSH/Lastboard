import { describe, expect, test } from 'bun:test';
import { countdownNote, clockViewHtml } from './clockViews';

const now = Date.UTC(2026, 11, 17, 12, 0);
const frame = { w: 2, h: 2, now, locale: 'en', t: (k: string) => k };
const set = (at: string, more = {}) => ({ city: 'London', timezone: 'Europe/London', countdown: { at, ...more } });

describe('the countdown under another view', () => {
    test('says days and hours, or under a day hours and minutes', () => {
        expect(countdownNote(set('2026-12-19T15:00'), frame)).toContain('2 days 3 hr');
        expect(countdownNote(set('2026-12-17T14:30'), frame)).toContain('2 hr 30 min');
    });

    test('is said for a day after it is over, and no longer', () => {
        expect(countdownNote(set('2026-12-17T11:00'), frame)).toContain('widget.clock.countdown_done');
        expect(countdownNote(set('2026-12-15T11:00'), frame)).toBe('');
    });

    test('is left out without a day, or where its owner turned it off', () => {
        expect(countdownNote({ city: 'London' }, frame)).toBe('');
        expect(countdownNote({ ...set('2026-12-19T15:00'), showCountdown: false }, frame)).toBe('');
    });

    test.each(['day', 'classic', 'analog', 'stacked', 'date'])('is in the %s view', view => {
        expect(clockViewHtml(set('2026-12-19T15:00'), { ...frame, view })).toContain('class="cdnote"');
    });

    test('is not repeated in the countdown view', () => {
        expect(clockViewHtml(set('2026-12-19T15:00'), { ...frame, view: 'countdown' })).not.toContain('cdnote');
    });
});
