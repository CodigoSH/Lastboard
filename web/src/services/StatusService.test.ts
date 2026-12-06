import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// A dot says what the server found at an address. A request to the server that fails says nothing about any
// address: the limiter, a session that ran out or a proxy in front can refuse it while every service is up.

let browser: StandIns;
let store: any;
let service: any;
let users: any;
const originalError = console.error;

beforeAll(async () => {
    browser = install();
    (navigator as any).onLine = true;
    ({ dashboardStore: store } = await import('../store/dashboardStore'));
    ({ statusService: service } = await import('./StatusService'));
    ({ userStore: users } = await import('../store/userStore'));
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    users.getUser = () => ({ role: 'admin' });
    // Each refused request is written to the console.
    console.error = () => {};
});
afterEach(() => {
    (navigator as any).onLine = true;
    Object.assign(store.state, { items: [], currentDashboardId: null });
});
afterAll(() => {
    // The stub was set on the store itself, over the class's own method.
    delete users.getUser;
    console.error = originalError;
    browser.restore();
});

type Dot = 'up' | 'down' | 'pending' | undefined;

const bookmark = (id: number, status?: Dot, url = `http://s${id}.test`) => ({
    id, type: 'bookmark', x: 1, y: 1, w: 1, h: 1, status,
    content: JSON.stringify({ label: `s${id}`, url, statusCheck: true }),
});
const board = (items: unknown[]) => { Object.assign(store.state, { items, currentDashboardId: 2 }); };
const dots = (): Dot[] => store.state.items.map((i: { status: Dot }) => i.status);

const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
const text = (body: string, status: number) => async () => new Response(body, { status });

const FAILURES: Array<[string, () => Promise<Response>]> = [
    ['the rate limiter', text('Too Many Requests', 429)],
    ['a session that ran out', json({ error: 'error.unauthorized' }, 401)],
    ['a proxy with nothing behind it', text('<html>Bad Gateway</html>', 502)],
    ['a server error', text('general.internal_error', 500)],
    ['a request the server will not read', text('general.invalid_input', 400)],
    ['a token that no longer matches', text('error.csrf', 403)],
    ['a missing permission', text('error.forbidden', 403)],
    ["a proxy's sign-in page", text('<!doctype html><title>Sign in</title>', 200)],
    ['an empty success', text('', 200)],
    ['a success that is not a list', json({ message: 'maintenance' })],
    ['a list with nothing in it', json([])],
    ['a list shorter than the question', json(['up'])],
    ['no network', async () => { throw new TypeError('Failed to fetch'); }],
];

describe('a status check the server does not answer', () => {
    for (const [what, answer] of FAILURES) {
        test(`${what}: known dots keep their colour and the others have none`, async () => {
            board([bookmark(1, 'up'), bookmark(2, 'down'), bookmark(3), bookmark(4, 'pending')]);
            browser.setFetch(answer);
            await service.checkAll();
            expect(dots()).toEqual(['up', 'down', undefined, undefined]);
        });
    }

    test('shows a new dot as being checked while the question is out', async () => {
        board([bookmark(1)]);
        let during: Dot[] = [];
        browser.setFetch(async () => { during = dots(); return new Response('', { status: 502 }); });
        await service.checkAll();
        expect(during).toEqual(['pending']);
        expect(dots()).toEqual([undefined]);
    });

    test('does not take the verdict from an address that cannot be asked about', async () => {
        board([bookmark(1, undefined, '#'), bookmark(2)]);
        browser.setFetch(text('', 502));
        await service.checkAll();
        expect(dots()).toEqual(['down', undefined]);
    });

    test('leaves the answers of the other groups as they came', async () => {
        // Ten addresses make a group: the eleventh is asked on its own.
        board(Array.from({ length: 11 }, (_, i) => bookmark(i + 1)));
        browser.setFetch(async (_url, init) => {
            const { urls } = JSON.parse(String(init?.body));
            return urls.length === 10
                ? new Response(JSON.stringify(urls.map(() => 'up')), { status: 200 })
                : new Response('', { status: 429 });
        });
        await service.checkAll();
        expect(dots()).toEqual([...Array(10).fill('up'), undefined]);
    });

    test('leaves another group, still waiting for its own answer, as being checked', async () => {
        board(Array.from({ length: 11 }, (_, i) => bookmark(i + 1)));
        let answerTen!: () => void;
        browser.setFetch(async (_url, init) => {
            const { urls } = JSON.parse(String(init?.body));
            if (urls.length !== 10) return new Response('', { status: 429 });
            await new Promise<void>(r => { answerTen = r; });
            return new Response(JSON.stringify(urls.map(() => 'up')), { status: 200 });
        });
        const check = service.checkAll();
        await new Promise(r => setTimeout(r, 20));
        const meanwhile = dots();
        // Released before anything is expected: a check left out would keep the service busy.
        answerTen();
        await check;
        expect(meanwhile).toEqual([...Array(10).fill('pending'), undefined]);
    });
});

describe('a status check the server answers', () => {
    test('paints what it found', async () => {
        board([bookmark(1, 'down'), bookmark(2, 'up'), bookmark(3), bookmark(4, 'up')]);
        browser.setFetch(json(['up', 'down', 'up', 'blocked']));
        await service.checkAll();
        expect(dots()).toEqual(['up', 'down', 'up', undefined]);
    });
});
