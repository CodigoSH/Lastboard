/**
 * Deciding what a status check does, apart from doing it.
 *
 * The dots used to flash back to yellow, one after another, on a board whose
 * services were all up. Every check began by marking every dot "checking" —
 * including the ones already green — and then waited for one request that
 * answers only when the slowest service has (a dead host costs five seconds, ten
 * at a time). Checks were started by three things at once, so they overlapped.
 *
 * What is decided here, with no browser and no network:
 *   - which dots go yellow: only the ones with nothing known yet;
 *   - which bookmarks are asked about: all of them on the timer, only the
 *     unknown ones when the board's contents changed;
 *   - how the question is split, so that fast answers are shown at once;
 *   - that one check runs at a time, and a request made meanwhile runs once after.
 */

export type Scope = 'all' | 'unknown';
export type Known = 'up' | 'down' | 'pending';

export interface CheckableItem {
    id: number;
    type: string;
    content: unknown;
    status?: Known;
}

/** How a bookmark asks to be checked; both empty is the automatic check. */
export interface Check {
    type: string;
    codes: string;
}

/**
 * One question to the server. The three lists go together, place by place: an
 * address, how to check it, and the bookmarks waiting for that answer. The
 * server answers with a list in the same order, so one address can be in it
 * twice, checked two ways.
 */
export interface Chunk {
    urls: string[];
    checks: Check[];
    ids: number[][];
}

export interface StatusPlan {
    /** Dots to turn yellow: those with no answer to show yet. */
    pending: number[];
    /** Bookmarks with no usable address: down at once, nothing to ask. */
    invalid: number[];
    /**
     * The questions, in groups the server probes together. An address is asked
     * once for each way of checking it, however many bookmarks share both, and
     * the groups are only ever as many as the questions need.
     */
    chunks: Chunk[];
}

/** What the server probes at once (healthBatchConcurrency): a group this size answers as one. */
export const CHUNK_SIZE = 10;

interface Checked {
    url?: string;
    statusCheck?: boolean;
    checkType?: string;
    okCodes?: string;
}

function parse(content: unknown): Checked | null {
    if (typeof content === 'string') {
        try { return JSON.parse(content); } catch { return null; }
    }
    return (content as Checked) ?? null;
}

function checkOf(content: Checked): Check {
    // What a bookmark holds was written by a hand or a file too: anything that
    // is not text reads as the automatic check, as the server reads it.
    const type = typeof content.checkType === 'string' ? content.checkType : '';
    const codes = typeof content.okCodes === 'string' ? content.okCodes.trim() : '';
    // A look at the port asks for no HTTP answer, so no code can matter to it.
    return { type, codes: type === 'tcp' ? '' : codes };
}

export function planStatusCheck(items: CheckableItem[], scope: Scope, chunkSize = CHUNK_SIZE): StatusPlan {
    const plan: StatusPlan = { pending: [], invalid: [], chunks: [] };
    // One question for each address and way of checking it.
    const questions = new Map<string, { url: string; check: Check; ids: number[] }>();

    for (const item of items) {
        if (item.type !== 'bookmark') continue;
        const content = parse(item.content);
        if (!content || content.statusCheck !== true) continue;

        // 'pending' left over from a check that never finished is as unknown as nothing.
        const unknown = item.status === undefined || item.status === 'pending';
        if (scope === 'unknown' && !unknown) continue;
        if (item.status === undefined) plan.pending.push(item.id);

        const url = content.url;
        if (!url || url === '#' || url.startsWith('javascript:')) {
            plan.invalid.push(item.id);
            continue;
        }
        const check = checkOf(content);
        const key = JSON.stringify([url, check]);
        const question = questions.get(key) ?? { url, check, ids: [] };
        question.ids.push(item.id);
        questions.set(key, question);
    }

    const all = [...questions.values()];
    for (let i = 0; i < all.length; i += chunkSize) {
        const part = all.slice(i, i + chunkSize);
        plan.chunks.push({ urls: part.map(q => q.url), checks: part.map(q => q.check), ids: part.map(q => q.ids) });
    }
    return plan;
}

/**
 * What one group's answer means for its bookmarks: the answer at each place is
 * the one for the bookmarks at that place. An answer that is missing or short
 * leaves those places down, as an answer that is not "up" always has.
 */
export function statusesFrom(chunk: Chunk, answers: unknown): { id: number; status: 'up' | 'down' | undefined }[] {
    const list = Array.isArray(answers) ? answers : [];
    return chunk.ids.flatMap((ids, i) => {
        const status = statusFromAnswer(typeof list[i] === 'string' ? list[i] : undefined);
        return ids.map(id => ({ id, status }));
    });
}

/** 'all' wins over 'unknown': a request for everything includes the rest. */
export function mergeScope(a: Scope | null, b: Scope): Scope {
    return a === 'all' || b === 'all' ? 'all' : 'unknown';
}

/**
 * Runs one check at a time. A request that arrives while one is running does
 * not start another beside it (the older answer could land after the newer);
 * it is remembered, merged with any others, and runs once when the first is done.
 */
export class OneAtATime {
    private running = false;
    private queued: Scope | null = null;

    constructor(private readonly exec: (scope: Scope) => Promise<void>) {}

    get busy(): boolean { return this.running; }

    async request(scope: Scope): Promise<void> {
        if (this.running) {
            this.queued = mergeScope(this.queued, scope);
            return;
        }
        this.running = true;
        try {
            await this.exec(scope);
        } finally {
            this.running = false;
        }
        const next = this.queued;
        this.queued = null;
        if (next) await this.request(next);
    }
}

/**
 * What the batch answer for one address means for its bookmark's dot. "blocked" is
 * the server saying it was not allowed to ask (the account may only reach the
 * internet and the address is on the local network): that is no verdict, so the
 * bookmark has no dot, as before its first check. Anything else that is not "up"
 * is down.
 */
export function statusFromAnswer(answer: string | undefined): 'up' | 'down' | undefined {
    if (answer === 'up') return 'up';
    if (answer === 'blocked') return undefined;
    return 'down';
}
