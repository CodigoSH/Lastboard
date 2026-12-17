import { describe, expect, test } from 'bun:test';
import { bookmarkContent } from './bookmarkContent';
import { planStatusCheck } from './statusPlan';

describe('a check that does not follow redirects', () => {
    const base = { label: 'x', url: 'https://a.example', statusCheck: true, noRedirect: true };

    test('is kept with the bookmark and asked of the server', () => {
        const content = bookmarkContent({ ...base, okCodes: '200' });
        expect(JSON.parse(content).noRedirect).toBe(true);
        const plan = planStatusCheck([{ id: 1, type: 'bookmark', content }]);
        expect(plan.chunks[0].checks[0]).toEqual({ type: '', codes: '200', noRedirect: true });
    });

    test('means nothing to a look at the port', () => {
        const content = bookmarkContent({ ...base, checkType: 'tcp' });
        expect(JSON.parse(content).noRedirect).toBeUndefined();
    });
});
