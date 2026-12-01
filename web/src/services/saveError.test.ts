import { describe, expect, it } from 'bun:test';
import { saveErrorMessage } from './saveError';

const words: Record<string, string> = {
    'error.save_offline': 'Not saved: no server.',
    'error.save_refused': 'Not saved: {reason}',
    'error.item_limit_reached': 'Too many items',
};
const t = (key: string, params?: Record<string, string>) =>
    (words[key] ?? key).replace('{reason}', params?.reason ?? '{reason}');
const refused = (message: string, status: number) => Object.assign(new Error(message), { status });

describe('saveErrorMessage', () => {
    it('says the server could not be reached when nothing answered', () => {
        expect(saveErrorMessage(new TypeError('Failed to fetch'), t)).toBe('Not saved: no server.');
        expect(saveErrorMessage(undefined, t)).toBe('Not saved: no server.');
    });

    it('gives the reason the server answered with, in words', () => {
        expect(saveErrorMessage(refused('error.item_limit_reached', 429), t)).toBe('Not saved: Too many items');
    });

    // A proxy answers with a page of its own, and a key this language lacks is not a sentence.
    it('gives the status instead of anything that is not a known reason', () => {
        expect(saveErrorMessage(refused('<html>Bad gateway</html>', 502), t)).toBe('Not saved: HTTP 502');
        expect(saveErrorMessage(refused('error.brand_new', 400), t)).toBe('Not saved: HTTP 400');
        expect(saveErrorMessage(refused('error.save_offline and more', 400), t)).toBe('Not saved: HTTP 400');
    });
});
