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
 * address, how to check it, and the bookmarks waiting for that answer. An
 * address is in it once, because the answer names only the address.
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
     * once for each way of checking it, however many bookmarks share both. The
     * ways of checking do not make more groups, only the bookmarks do.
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
    const type = content.checkType ?? '';
    // A look at the port asks for no HTTP answer, so no code can matter to it.
    return { type, codes: type === 'tcp' ? '' : (content.okCodes ?? '').trim() };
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

    for (const { url, check, ids } of questions.values()) {
        let chunk = plan.chunks.find(c => c.urls.length < chunkSize && !c.urls.includes(url));
        if (!chunk) {
            chunk = { urls: [], checks: [], ids: [] };
            plan.chunks.push(chunk);
        }
        chunk.urls.push(url);
        chunk.checks.push(check);
        chunk.ids.push(ids);
    }
    return plan;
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
