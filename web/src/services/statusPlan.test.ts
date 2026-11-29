import { describe, expect, it } from 'bun:test';
import { CHUNK_SIZE, OneAtATime, mergeScope, planStatusCheck, statusFromAnswer, statusesFrom, type CheckableItem, type Scope, type StatusPlan } from './statusPlan';

const bm = (id: number, url: string | undefined, status?: CheckableItem['status'], statusCheck = true, extra = {}): CheckableItem => ({
    id, type: 'bookmark', status,
    content: JSON.stringify({ label: `b${id}`, url, statusCheck, ...extra }),
});

/** Every address the plan asks about, and the bookmarks waiting for each answer. */
const asked = (plan: StatusPlan) => plan.chunks.flatMap(c => c.urls);
const waiting = (plan: StatusPlan) => plan.chunks.flatMap(c => c.ids);

describe('planStatusCheck', () => {
    // The flicker: every check turned every dot yellow, the green ones included.
    it('turns yellow only the dots that have no answer yet', () => {
        const plan = planStatusCheck([bm(1, 'http://a', 'up'), bm(2, 'http://b', 'down'), bm(3, 'http://c')], 'all');
        expect(plan.pending).toEqual([3]);
        expect(asked(plan)).toHaveLength(3);   // all three are still asked about
    });

    it('asks only about the unknown ones when the board changed', () => {
        const plan = planStatusCheck([bm(1, 'http://a', 'up'), bm(2, 'http://b'), bm(3, 'http://c', 'pending')], 'unknown');
        expect(asked(plan)).toEqual(['http://b', 'http://c']);
        expect(plan.pending).toEqual([2]);     // 3 already shows yellow
    });

    it('asks about everything on the timer', () => {
        const plan = planStatusCheck([bm(1, 'http://a', 'up'), bm(2, 'http://b', 'down')], 'all');
        expect(asked(plan)).toEqual(['http://a', 'http://b']);
    });

    it('asks each address once, however many bookmarks point at it', () => {
        const plan = planStatusCheck([bm(1, 'http://same'), bm(2, 'http://same'), bm(3, 'http://other')], 'all');
        expect(asked(plan)).toEqual(['http://same', 'http://other']);
        expect(waiting(plan)).toEqual([[1, 2], [3]]);
    });

    // One address, two ways of checking it: each bookmark gets its own answer.
    it('asks apart for bookmarks that check one address differently', () => {
        const plan = planStatusCheck([
            bm(1, 'http://same'),
            bm(2, 'http://same', undefined, true, { checkType: 'tcp' }),
            bm(3, 'http://same', undefined, true, { checkType: 'http', okCodes: '200-299' }),
            bm(4, 'http://same', undefined, true, { checkType: 'http', okCodes: '401' }),
            bm(5, 'http://same'),
        ], 'all');
        // The answer is a list in the same order, so all four fit in one request.
        expect(plan.chunks).toEqual([{
            urls: ['http://same', 'http://same', 'http://same', 'http://same'],
            checks: [{ type: '', codes: '' }, { type: 'tcp', codes: '' }, { type: 'http', codes: '200-299' }, { type: 'http', codes: '401' }],
            ids: [[1, 5], [2], [3], [4]],
        }]);
    });

    // Sixty bookmarks on one address, each with codes of its own, used to be sixty
    // requests: past what the server takes at once, and what it turned away was
    // painted down.
    it('asks one address checked many ways in as few requests as distinct ones', () => {
        const items = Array.from({ length: 60 }, (_, i) =>
            bm(i + 1, 'http://same', undefined, true, { checkType: 'http', okCodes: String(200 + i) }));
        expect(planStatusCheck(items, 'all').chunks).toHaveLength(60 / CHUNK_SIZE);
    });

    it('reads what is not text in a bookmark as the automatic check', () => {
        const plan = planStatusCheck([bm(1, 'http://a', undefined, true, { checkType: 7, okCodes: [200] })], 'all');
        expect(plan.chunks[0]!.checks).toEqual([{ type: '', codes: '' }]);
    });

    it('takes no codes from a check of the port', () => {
        const plan = planStatusCheck([bm(1, 'http://a', undefined, true, { checkType: 'tcp', okCodes: '200' })], 'all');
        expect(plan.chunks[0]!.checks).toEqual([{ type: 'tcp', codes: '' }]);
    });

    // A request for each way of checking would be a request for each bookmark on
    // a board where every one has codes of its own, past what the server takes
    // at once, and what it turned away was painted down.
    it('asks no more times however many ways of checking there are', () => {
        const items = Array.from({ length: 60 }, (_, i) =>
            bm(i + 1, `http://s${i}`, undefined, true, { checkType: 'http', okCodes: String(200 + i) }));
        const plan = planStatusCheck(items, 'all');
        expect(plan.chunks).toHaveLength(60 / CHUNK_SIZE);
        for (const c of plan.chunks) expect(c.checks).toHaveLength(c.urls.length);
        expect(plan.chunks.flatMap(c => c.checks.map(k => k.codes))).toEqual(items.map((_, i) => String(200 + i)));
        expect(waiting(plan).flat()).toEqual(items.map(i => i.id));
    });

    it('ignores anything that is not a bookmark with the check switched on', () => {
        const plan = planStatusCheck([
            bm(1, 'http://a', undefined, false),
            { id: 2, type: 'section', content: '{"title":"x"}' },
            { id: 3, type: 'bookmark', content: 'not json' },
            bm(4, 'http://d'),
        ], 'all');
        expect(waiting(plan).flat()).toEqual([4]);
    });

    it('marks an address that cannot be asked about as down without asking', () => {
        const plan = planStatusCheck([bm(1, undefined), bm(2, '#'), bm(3, 'javascript:alert(1)'), bm(4, 'http://ok')], 'all');
        expect(plan.invalid).toEqual([1, 2, 3]);
        expect(asked(plan)).toEqual(['http://ok']);
    });

    // So that fast answers are shown at once instead of waiting for the slowest.
    it('splits the questions into groups the server answers together', () => {
        const items = Array.from({ length: CHUNK_SIZE * 2 + 3 }, (_, i) => bm(i + 1, `http://s${i}`));
        const plan = planStatusCheck(items, 'all');
        expect(plan.chunks.map(c => c.urls.length)).toEqual([CHUNK_SIZE, CHUNK_SIZE, 3]);
        expect(asked(plan)).toHaveLength(items.length);
        expect(waiting(plan).flat()).toEqual(items.map(i => i.id));
    });

    it('plans nothing for an empty board', () => {
        const plan = planStatusCheck([], 'all');
        expect(plan.chunks).toEqual([]);
        expect(plan.pending).toEqual([]);
    });
});

describe('mergeScope', () => {
    it('lets a request for everything win', () => {
        expect(mergeScope(null, 'unknown')).toBe('unknown');
        expect(mergeScope('unknown', 'all')).toBe('all');
        expect(mergeScope('all', 'unknown')).toBe('all');
    });
});

describe('OneAtATime', () => {
    function harness() {
        const calls: Scope[] = [];
        let release!: () => void;
        const gate = () => new Promise<void>(r => { release = r; });
        let current: Promise<void> | null = null;
        const runner = new OneAtATime(async scope => {
            calls.push(scope);
            current = gate();
            await current;
        });
        return { calls, runner, release: () => release() };
    }

    it('does not start a second check beside the first', async () => {
        const { calls, runner, release } = harness();
        const first = runner.request('all');
        await Promise.resolve();
        void runner.request('unknown');
        void runner.request('unknown');
        expect(calls).toEqual(['all']);            // still only the first
        release();
        await Promise.resolve(); await Promise.resolve();
        release();
        await first;
        // The two requests made meanwhile ran as one.
        expect(calls).toEqual(['all', 'unknown']);
    });

    it('widens the queued run to everything if anyone asked for everything', async () => {
        const { calls, runner, release } = harness();
        const first = runner.request('unknown');
        await Promise.resolve();
        void runner.request('unknown');
        void runner.request('all');
        release();
        await Promise.resolve(); await Promise.resolve();
        release();
        await first;
        expect(calls).toEqual(['unknown', 'all']);
    });

    it('does not narrow the queued run when a smaller request comes after', async () => {
        const { calls, runner, release } = harness();
        const first = runner.request('unknown');
        await Promise.resolve();
        void runner.request('all');
        void runner.request('unknown');
        release();
        await Promise.resolve(); await Promise.resolve();
        release();
        await first;
        expect(calls).toEqual(['unknown', 'all']);
    });

    it('is free again after a check, and after one that threw', async () => {
        const calls: Scope[] = [];
        let fail = true;
        const runner = new OneAtATime(async scope => { calls.push(scope); if (fail) throw new Error('boom'); });
        await expect(runner.request('all')).rejects.toThrow('boom');
        expect(runner.busy).toBe(false);
        fail = false;
        await runner.request('all');
        expect(calls).toEqual(['all', 'all']);
    });
});

describe('statusFromAnswer', () => {
    it('keeps up and down as the server said them', () => {
        expect(statusFromAnswer('up')).toBe('up');
        expect(statusFromAnswer('down')).toBe('down');
    });

    it('gives no dot to an address the account was not allowed to look at', () => {
        // A home service is not "down" for somebody who may only reach the internet:
        // nothing was asked, so it has no dot, as before its first check.
        expect(statusFromAnswer('blocked')).toBeUndefined();
    });

    it('treats a missing or unknown answer as down', () => {
        expect(statusFromAnswer(undefined)).toBe('down');
        expect(statusFromAnswer('???')).toBe('down');
    });
});

describe('statusesFrom', () => {
    const chunk = { urls: ['http://same', 'http://same', 'http://b'], checks: [], ids: [[1, 4], [2], [3]] };

    // The answer at each place goes to the bookmarks at that place, even for one
    // address asked twice: an answer by address could only have said one thing.
    it('gives each place its own answer', () => {
        expect(statusesFrom(chunk, ['up', 'down', 'blocked'])).toEqual([
            { id: 1, status: 'up' }, { id: 4, status: 'up' }, { id: 2, status: 'down' }, { id: 3, status: undefined },
        ]);
    });

    it('takes a short or broken answer as down where it says nothing', () => {
        expect(statusesFrom(chunk, ['up']).map(s => s.status)).toEqual(['up', 'up', 'down', 'down']);
        expect(statusesFrom(chunk, { 'http://same': 'up' }).map(s => s.status)).toEqual(['down', 'down', 'down', 'down']);
    });
});
