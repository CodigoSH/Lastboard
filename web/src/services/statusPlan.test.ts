import { describe, expect, it } from 'bun:test';
import { CHUNK_SIZE, OneAtATime, planStatusCheck, questionsKey, statusFromAnswer, statusesFrom, type CheckableItem, type StatusPlan } from './statusPlan';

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
        const plan = planStatusCheck([bm(1, 'http://a', 'up'), bm(2, 'http://b', 'down'), bm(3, 'http://c')]);
        expect(plan.pending).toEqual([3]);
        expect(asked(plan)).toHaveLength(3);   // all three are still asked about
    });

    // One left yellow by a check that never finished is asked about, and stays yellow.
    it('asks about every checked bookmark, whatever it shows', () => {
        const plan = planStatusCheck([bm(1, 'http://a', 'up'), bm(2, 'http://b', 'down'), bm(3, 'http://c', 'pending')]);
        expect(asked(plan)).toEqual(['http://a', 'http://b', 'http://c']);
        expect(plan.pending).toEqual([]);
    });

    it('asks each address once, however many bookmarks point at it', () => {
        const plan = planStatusCheck([bm(1, 'http://same'), bm(2, 'http://same'), bm(3, 'http://other')]);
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
        ]);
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
        expect(planStatusCheck(items).chunks).toHaveLength(60 / CHUNK_SIZE);
    });

    it('reads what is not text in a bookmark as the automatic check', () => {
        const plan = planStatusCheck([bm(1, 'http://a', undefined, true, { checkType: 7, okCodes: [200] })]);
        expect(plan.chunks[0]!.checks).toEqual([{ type: '', codes: '' }]);
    });

    it('takes no codes from a check of the port', () => {
        const plan = planStatusCheck([bm(1, 'http://a', undefined, true, { checkType: 'tcp', okCodes: '200' })]);
        expect(plan.chunks[0]!.checks).toEqual([{ type: 'tcp', codes: '' }]);
    });

    // A request for each way of checking would be a request for each bookmark on
    // a board where every one has codes of its own, past what the server takes
    // at once, and what it turned away was painted down.
    it('asks no more times however many ways of checking there are', () => {
        const items = Array.from({ length: 60 }, (_, i) =>
            bm(i + 1, `http://s${i}`, undefined, true, { checkType: 'http', okCodes: String(200 + i) }));
        const plan = planStatusCheck(items);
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
        ]);
        expect(waiting(plan).flat()).toEqual([4]);
    });

    it('marks an address that cannot be asked about as down without asking', () => {
        const plan = planStatusCheck([bm(1, undefined), bm(2, '#'), bm(3, 'javascript:alert(1)'), bm(4, 'http://ok')]);
        expect(plan.invalid).toEqual([1, 2, 3]);
        expect(asked(plan)).toEqual(['http://ok']);
    });

    // So that fast answers are shown at once instead of waiting for the slowest.
    it('splits the questions into groups the server answers together', () => {
        const items = Array.from({ length: CHUNK_SIZE * 2 + 3 }, (_, i) => bm(i + 1, `http://s${i}`));
        const plan = planStatusCheck(items);
        expect(plan.chunks.map(c => c.urls.length)).toEqual([CHUNK_SIZE, CHUNK_SIZE, 3]);
        expect(asked(plan)).toHaveLength(items.length);
        expect(waiting(plan).flat()).toEqual(items.map(i => i.id));
    });

    it('plans nothing for an empty board', () => {
        const plan = planStatusCheck([]);
        expect(plan.chunks).toEqual([]);
        expect(plan.pending).toEqual([]);
    });
});

// The dot of an edited bookmark kept the old answer until the timer, five
// minutes later: what is asked says when to ask again.
describe('questionsKey', () => {
    const before = [bm(1, 'http://a', 'down'), bm(2, 'http://b', 'up')];
    const key = questionsKey(before);

    it('changes when an address, the way of checking or the codes change', () => {
        for (const edited of [
            bm(1, 'http://other', 'down'),
            bm(1, 'http://a', 'down', true, { checkType: 'tcp' }),
            bm(1, 'http://a', 'down', true, { okCodes: '502' }),
        ]) {
            expect(questionsKey([edited, before[1]!])).not.toBe(key);
        }
    });

    it('changes when a check is added or switched off', () => {
        expect(questionsKey([...before, bm(3, 'http://c')])).not.toBe(key);
        expect(questionsKey([bm(1, 'http://a', 'down', false), before[1]!])).not.toBe(key);
    });

    // Otherwise the answers themselves, or dragging a tile, would ask again for ever.
    it('does not change with an answer, a new name or another order', () => {
        expect(questionsKey([bm(2, 'http://b'), bm(1, 'http://a', 'up', true, { label: 'renamed' })])).toBe(key);
    });
});

describe('OneAtATime', () => {
    function harness() {
        let calls = 0;
        let release!: () => void;
        const runner = new OneAtATime(async () => {
            calls++;
            await new Promise<void>(r => { release = r; });
        });
        return { calls: () => calls, runner, release: () => release() };
    }

    it('does not start a second check beside the first, and runs once more for any number asked meanwhile', async () => {
        const { calls, runner, release } = harness();
        const first = runner.request();
        await Promise.resolve();
        void runner.request();
        void runner.request();
        expect(calls()).toBe(1);                   // still only the first
        release();
        await Promise.resolve(); await Promise.resolve();
        release();
        await first;
        expect(calls()).toBe(2);
    });

    it('is free again after a check, and after one that threw', async () => {
        let calls = 0;
        let fail = true;
        const runner = new OneAtATime(async () => { calls++; if (fail) throw new Error('boom'); });
        await expect(runner.request()).rejects.toThrow('boom');
        expect(runner.busy).toBe(false);
        fail = false;
        await runner.request();
        expect(calls).toBe(2);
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

    it('takes a list that is not one answer for each place as no answer', () => {
        expect(statusesFrom(chunk, [])).toBeNull();
        expect(statusesFrom(chunk, ['up'])).toBeNull();
        expect(statusesFrom(chunk, ['up', 'up', 'up', 'up'])).toBeNull();
        expect(statusesFrom(chunk, { 'http://same': 'up' })).toBeNull();
    });

    it('takes a place whose answer is not a word as down', () => {
        expect(statusesFrom(chunk, ['up', 7, null])!.map(s => s.status)).toEqual(['up', 'up', 'down', 'down']);
    });
});
