import { afterAll, beforeAll, expect, test } from 'bun:test';
import { install, type StandIns } from '../testing/standIns';

let browser: StandIns;
let sent: { url: string; account: string | undefined }[] = [];
let reloads = 0;
beforeAll(async () => {
    browser = install();
    (globalThis as any).location.reload = () => { reloads++; };
    await import('./apiService');
    await browser.settle();
});
afterAll(async () => {
    (await import('./accountHere')).setAccountHere(0);
    browser.restore();
});

test('every request says which account its page was drawn for, once the server has said it', async () => {
    const { apiService } = await import('./apiService');
    const { setAccountHere } = await import('./accountHere');
    sent = [];
    browser.setFetch(async (url, init) => {
        sent.push({ url, account: (init?.headers as Record<string, string>)['X-Lastboard-Account'] });
        return new Response('{}', { status: 200 });
    });
    setAccountHere(0);
    await apiService.get('/api/me');
    setAccountHere(7);
    await apiService.post('/api/user/preferences', {});
    await apiService.postForm('/api/icons', new FormData());
    expect(sent.map(s => s.account)).toEqual([undefined, '7', '7']);
});

test('when another account signed in at another tab the page is drawn again, and only then', async () => {
    const { apiService } = await import('./apiService');
    reloads = 0;
    browser.setFetch(async () => new Response('error.username_taken\n', { status: 409 }));
    await expect(apiService.post('/x', {})).rejects.toThrow('error.username_taken');
    expect(reloads).toBe(0);
    browser.setFetch(async () => new Response('auth.account_changed\n', { status: 409 }));
    await expect(apiService.post('/x', {})).rejects.toThrow();
    expect(reloads).toBe(1);
});

test('signing out leaves nothing of the account or its boards; the language and theme of the sign-in page stay', async () => {
    const { forgetAccountHere, forgetOtherAccountsHere } = await import('./accountHere');
    const fill = () => {
        browser.memory.clear();
        for (const k of ['lastboard_user_cache', 'lastboard-items', 'lastboard-items-1-4', 'lastboard-items-1-5', 'lastboard-items-12-6', 'lastboard_lang', 'lastboard_accent']) browser.memory.set(k, 'x');
    };
    fill();
    forgetAccountHere();
    expect([...browser.memory.keys()].sort()).toEqual(['lastboard_accent', 'lastboard_lang']);
    fill();
    forgetOtherAccountsHere(1);
    expect([...browser.memory.keys()].filter(k => k.startsWith('lastboard-items'))).toEqual(['lastboard-items-1-4', 'lastboard-items-1-5']);
    browser.memory.clear();
});
