import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// What the head of each page says of its subject. It is the first thing read, so it may only say what the server said.

let browser: StandIns;
let page: typeof import('./SettingsContent.template');

beforeAll(async () => {
    browser = install();
    page = await import('./SettingsContent.template');
    await browser.updateCheckDone();
});
afterAll(() => browser.restore());

const EVIL = '"><img src=x onerror=alert(1)>';
const tone = (html: string) => /class="set-head" data-tone="(\w+)"/.exec(html)?.[1];
const note = (html: string) => /id="set-head-note">([^<]*)</.exec(html)?.[1];
const on = { mode: 'background', interval_sec: 60 };

describe('the head of Monitoring', () => {
    const draw = (s: Partial<import('./SettingsContent.template').ServicesView>, m = on) =>
        page.monitoringTemplate(m, true, false, { status: 'ready', total: 0, up: 0, down: [], ...s });

    test('says all is well only when every service answered', () => {
        expect(tone(draw({ total: 2, up: 2 }))).toBe('ok');
        expect(tone(draw({ total: 2, up: 1, down: ['a'] }))).toBe('bad');
        expect(tone(draw({ total: 2, up: 1 }))).toBe('idle');
        expect(note(draw({ total: 2, up: 1 }))).toBe('monitor.status_unknown: 1');
        expect(tone(draw({ total: 0 }))).toBe('idle');
    });
    test('claims nothing while it has not been told, or could not be, or is off', () => {
        for (const html of [draw({ status: 'idle' }), draw({ status: 'error' }), draw({ total: 2, up: 2 }, { mode: 'off', interval_sec: 60 }), page.monitoringTemplate(on, false, false)]) {
            expect(tone(html)).toBe('idle');
            expect(html).not.toContain('settings.all_responding');
            expect(html).not.toContain('monitor.overview_empty');
        }
    });
    test('draws no switch until the settings are known', () => {
        expect(page.monitoringTemplate(on, false, false)).not.toContain('data-change');
        expect(page.monitoringTemplate(on, false, true)).toContain('settings.monitoring_unavailable');
    });
});

describe('the head of the hypervisors and the Docker hosts', () => {
    const host = (id: string, o = {}) => ({ id, name: id, url: 'https://x', token_id: '', insecure: false, enabled: true, has_secret: true, ...o });
    const px = (hosts: ReturnType<typeof host>[], status: Record<string, any>) => page.proxmoxTemplate({ enabled: true, hosts }, true, false, status);

    test('is good only when all that are on have answered', () => {
        expect(tone(px([host('a'), host('b')], { a: { state: 'ok' }, b: { state: 'ok' } }))).toBe('ok');
        expect(tone(px([host('a'), host('b', { enabled: false })], { a: { state: 'ok' } }))).toBe('ok');
        expect(tone(px([host('a'), host('b')], { a: { state: 'ok' }, b: { state: 'testing' } }))).toBe('idle');
        expect(tone(px([host('a'), host('b')], { a: { state: 'ok' }, b: { state: 'error' } }))).toBe('bad');
        expect(tone(px([host('a', { enabled: false })], {}))).toBe('idle');
        expect(tone(px([], {}))).toBe('idle');
    });
    test('escapes the names people give', () => {
        expect(px([host(EVIL)], { [EVIL]: { state: 'error' } })).not.toContain('<img src=x');
    });
    test('explains what they are for only while there are none', () => {
        expect(px([], {})).toContain('settings.proxmox_desc');
        expect(px([host('a')], {})).not.toContain('settings.proxmox_desc');
    });
});

describe('the head of Users', () => {
    const me = { username: 'me', role: 'admin' } as any;
    const user = { id: 2, username: EVIL, role: 'user', profile: 'viewer' } as any;

    test('counts nobody until the list has come', () => {
        for (const status of ['idle', 'error'] as const) {
            const html = page.usersTemplate([], me, status);
            expect(html).not.toContain('users.count');
            expect(html).not.toContain('settings.no_users');
        }
        expect(page.usersTemplate([], me, 'error')).toContain('users.load_error');
    });
    test('puts whoever looks first, with nothing to edit or delete on that row', () => {
        const alone = page.usersTemplate([], me);
        expect(alone).toContain('users.you');
        expect(alone).not.toContain('data-action="delete-user"');
        expect(page.usersTemplate([user], me)).not.toContain('<img src=x');
    });
});

describe('the head of Data', () => {
    const icons = { known: true, pending: 0, local: 4, storing: false };
    test('says nothing of the icons until it knows, and warns when one is still asked for outside', () => {
        expect(tone(page.dataTemplate({ ...icons, known: false }))).toBe('idle');
        expect(tone(page.dataTemplate(icons))).toBe('ok');
        const outside = page.dataTemplate({ ...icons, pending: 2 });
        expect(tone(outside)).toBe('warn');
        expect(outside).toContain('data-action="localize-icons"');
        expect(page.dataTemplate(icons)).not.toContain('data-action="localize-icons"');
    });
    test('shows an account only the parts that are its own', () => {
        const html = page.dataTemplate(icons, { backup: false, reset: false, icons: false, transfer: true });
        expect(tone(html)).toBe('idle');
        expect(html).toContain('data-to="data/export"');
        expect(html).not.toContain('data-to="data/save"');
        expect(html).not.toContain('data-to="data/reset"');
        // And the administrator ends with starting over, on a page of its own.
        expect(page.dataTemplate(icons)).toContain('data-to="data/reset"');
        expect(page.dataTemplate(icons, undefined, 'reset')).toContain('data-action="factory-reset"');
    });
});

describe('the accent', () => {
    test('a stored colour is known by its name or by its value', () => {
        expect(page.accentName('blue')).toBe('blue');
        expect(page.accentName('#E8520E')).toBe('orange');
        expect(page.accentName('#123456')).toBeUndefined();
    });
});
