import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// A change of preference sends what changed and nothing else: sending them all wrote this tab's copy over what
// another device had changed since the page was loaded. Changes go one at a time, and one that is refused is the
// only thing taken back.

interface Post {
    body: Record<string, unknown>;
    accept: () => Promise<void>;
    refuse: () => Promise<void>;
}

let browser: StandIns;
let store: any;
let posts: Post[] = [];

const settle = () => new Promise<void>(r => setTimeout(r, 0));

beforeAll(async () => {
    browser = install();
    browser.setFetch((_url, init) => new Promise<Response>((answer, fail) => {
        posts.push({
            body: JSON.parse(String(init?.body)),
            accept: async () => { answer(new Response('{}', { status: 200 })); await settle(); await settle(); },
            refuse: async () => { fail(new TypeError('network down')); await settle(); await settle(); },
        });
    }));
    store = (await import('./userStore')).userStore;
});
afterAll(() => { browser.restore(); });

const account = () => ({
    id: 1, username: 'u', role: 'user',
    accent_color: 'orange', language: 'en', theme: 'dark', grid_columns: 12, project_name: 'Lastboard',
    project_logo: 'old-logo', beta_updates: false, unit_system: 'metric', dashboard_background: '/bg.png',
});

beforeEach(() => {
    posts = [];
    store.setUser(account());
});

const shown = () => store.getUser();
/** Starts a change and keeps its end, so that a refusal is never left unhandled. */
const change = (patch: Record<string, unknown>) => {
    const done: Promise<'saved' | 'refused'> = store.updatePreferences(patch).then(() => 'saved' as const, () => 'refused' as const);
    return done;
};

describe('what a change of preference sends', () => {
    for (const patch of [
        { theme: 'light' }, { accent_color: 'red' }, { language: 'es' }, { grid_columns: 8 }, { beta_updates: true },
        { unit_system: 'imperial' }, { project_name: 'Mine' }, { project_logo: '' }, { dashboard_background: '' },
        { beta_updates: false },
    ]) {
        test(`only ${JSON.stringify(patch)}`, async () => {
            const done = change(patch);
            await settle();
            expect(posts.map(p => p.body)).toEqual([patch]);
            await posts[0]!.accept();
            expect(await done).toBe('saved');
        });
    }

    test('is on screen before the server answers, flat copies included', async () => {
        const done = change({ accent_color: 'red', language: 'es', project_name: 'Mine', project_logo: '' });
        expect(shown()).toMatchObject({ accent_color: 'red', language: 'es', project_name: 'Mine', project_logo: '' });
        expect(shown().preferences).toMatchObject({ accent_color: 'red', language: 'es', project_name: 'Mine', project_logo: '' });
        await settle();
        await posts[0]!.accept();
        await done;
        expect(shown().preferences.accent_color).toBe('red');
    });
});

describe('two changes at once', () => {
    test('go one at a time, in the order they were made', async () => {
        const first = change({ theme: 'light' });
        const second = change({ theme: 'dark' });
        await settle();
        expect(posts.map(p => p.body)).toEqual([{ theme: 'light' }]);
        await posts[0]!.accept();
        expect(posts.map(p => p.body)).toEqual([{ theme: 'light' }, { theme: 'dark' }]);
        await posts[1]!.accept();
        expect([await first, await second]).toEqual(['saved', 'saved']);
        expect(shown().preferences.theme).toBe('dark');
    });

    test('the first refused leaves the second on screen, and the second is still sent', async () => {
        const first = change({ theme: 'light', language: 'es' });
        const second = change({ accent_color: 'red' });
        await settle();
        await posts[0]!.refuse();
        expect(await first).toBe('refused');
        expect(shown().accent_color).toBe('red');
        expect(shown().preferences).toMatchObject({ accent_color: 'red', theme: 'dark', language: 'en' });
        expect(shown().language).toBe('en');
        expect(posts.map(p => p.body)).toEqual([{ theme: 'light', language: 'es' }, { accent_color: 'red' }]);
        await posts[1]!.accept();
        expect(await second).toBe('saved');
        expect(shown().accent_color).toBe('red');
    });

    test('both refused leave what there was before either', async () => {
        const first = change({ project_name: 'One' });
        const second = change({ project_name: 'Two' });
        await settle();
        await posts[0]!.refuse();
        expect(shown().project_name).toBe('Two');
        await posts[1]!.refuse();
        expect([await first, await second]).toEqual(['refused', 'refused']);
        expect(shown().project_name).toBe('Lastboard');
        expect(shown().preferences.project_name).toBe('Lastboard');
    });

    test('a refusal goes back to what the change before it saved', async () => {
        const first = change({ accent_color: 'red' });
        const second = change({ accent_color: 'blue' });
        await settle();
        await posts[0]!.accept();
        await posts[1]!.refuse();
        expect([await first, await second]).toEqual(['saved', 'refused']);
        expect(shown().accent_color).toBe('red');
        expect(shown().preferences.accent_color).toBe('red');
    });

    test('a refused one is not carried by anything sent later', async () => {
        const first = change({ unit_system: 'imperial' });
        await settle();
        await posts[0]!.refuse();
        await first;
        const next = change({ grid_columns: 8 });
        await settle();
        expect(posts[1]!.body).toEqual({ grid_columns: 8 });
        await posts[1]!.accept();
        await next;
        expect(shown().preferences.unit_system).toBe('metric');
    });
});

describe('the account read again while a change is on its way', () => {
    test('keeps that change on screen, over what was read', async () => {
        const done = change({ theme: 'light' });
        await settle();
        store.setUser({ ...account(), language: 'fr' });
        expect(shown().preferences).toMatchObject({ theme: 'light', language: 'fr' });
        await posts[0]!.accept();
        await done;
        expect(shown().preferences.theme).toBe('light');
    });

    test('and a refusal then shows what was read, not what there was before', async () => {
        const done = change({ accent_color: 'red' });
        await settle();
        store.setUser({ ...account(), accent_color: 'teal' });
        expect(shown().accent_color).toBe('red');
        await posts[0]!.refuse();
        await done;
        expect(shown().accent_color).toBe('teal');
        expect(shown().preferences.accent_color).toBe('teal');
    });
});
