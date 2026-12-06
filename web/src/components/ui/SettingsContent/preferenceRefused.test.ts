import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// A preference the server refuses is taken back in the panel too, with the theme and the language it had already
// put on the page, and without taking away a change made after it.

/** The section's shadow root: nothing here is looked up, only what the section holds. */
class FakeHost {
    shadowRoot: any = null;
    getAttribute(name: string) { return name === 'section' ? 'theme' : null; }
    attachShadow() {
        this.shadowRoot = {
            adoptedStyleSheets: [], innerHTML: '',
            getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements', 'requestAnimationFrame'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);

let browser: StandIns;
let Section: new () => any;
let store: any;
let restoreSpies = () => {};
/** The themes and languages the page was told to wear, in order. */
let themes: string[] = [];
let languages: string[] = [];
let posts: Array<(refused: boolean) => Promise<void>> = [];

const settle = () => new Promise<void>(r => setTimeout(r, 20));

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    define('HTMLElement', FakeHost);
    define('customElements', { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) });
    define('requestAnimationFrame', (fn: () => void) => { queueMicrotask(fn); return 1; });
    // The name is new each time: a module is evaluated once in a run, and its element has to be defined here.
    await import(`./SettingsContent.ts?prefs-${Math.random()}`);
    Section = tags.get('settings-content')!;
    store = (await import('../../../store/userStore')).userStore;
    const { ThemeService } = await import('../../../services/ThemeService');
    const { i18n } = await import('../../../services/i18n');
    const applyTheme = ThemeService.apply;
    const setLanguage = i18n.setLanguage;
    ThemeService.apply = (choice: any) => { themes.push(choice); };
    i18n.setLanguage = (async (code: string) => { languages.push(code); }) as typeof i18n.setLanguage;
    restoreSpies = () => { ThemeService.apply = applyTheme; i18n.setLanguage = setLanguage; };
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
});
afterAll(() => {
    // The store is one for the whole run: a panel left listening would be drawn by the tests of other files.
    panel?.disconnectedCallback();
    restoreSpies();
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

let panel: any;

beforeEach(() => {
    themes = [];
    languages = [];
    posts = [];
    browser.setFetch((_url, init) => {
        if (init?.method !== 'POST') return Promise.resolve(new Response('{}', { status: 200 }));
        return new Promise<Response>((answer, fail) => {
            posts.push(async refused => {
                if (refused) fail(new TypeError('network down')); else answer(new Response('{}', { status: 200 }));
                await settle();
            });
        });
    });
    store.setUser({
        id: 1, username: 'u', role: 'user', accent_color: 'orange', language: 'en', theme: 'dark', grid_columns: 12,
        project_name: 'Lastboard', project_logo: 'old-logo', beta_updates: false, unit_system: 'metric',
        dashboard_background: '/bg.png',
    });
    panel?.disconnectedCallback();
    panel = new Section();
    panel.connectedCallback();
});

describe('a preference the server refuses', () => {
    test('leaves in the panel a change made after it and saved', async () => {
        void panel.savePrefs({ theme: 'light' });
        void panel.savePrefs({ accent_color: '#ff0000' });
        await settle();
        await posts[0]!(true);
        expect(panel.prefs).toMatchObject({ theme: 'dark', accent_color: '#ff0000' });
        await posts[1]!(false);
        expect(panel.prefs).toMatchObject({ theme: 'dark', accent_color: '#ff0000' });
    });

    test('takes the theme off the page again', async () => {
        void panel.savePrefs({ theme: 'light' });
        await settle();
        expect(themes).toEqual(['light']);
        await posts[0]!(true);
        expect(themes.at(-1)).toBe('dark');
    });

    test('leaves the theme chosen after it', async () => {
        void panel.savePrefs({ theme: 'light' });
        void panel.savePrefs({ theme: 'system' });
        await settle();
        await posts[0]!(true);
        expect(themes.at(-1)).toBe('system');
        expect(panel.prefs.theme).toBe('system');
        // Answered, or the changes of the tests that follow would wait behind it.
        await posts[1]!(false);
    });

    test('takes the language off the page again, and only the language it changed', async () => {
        void panel.savePrefs({ language: 'es' });
        await settle();
        await posts[0]!(true);
        expect(languages).toEqual(['es', 'en']);
        expect(themes).toEqual([]);
    });

    test('says nothing to the theme or the language when it was about something else', async () => {
        void panel.savePrefs({ unit_system: 'imperial' });
        await settle();
        await posts[0]!(true);
        expect(themes).toEqual([]);
        expect(languages).toEqual([]);
        expect(panel.prefs.unit_system).toBe('metric');
    });

    // The two are on screen before they are saved: what went before has to be what the panel had, not what it shows.
    test('puts the background back', async () => {
        void panel.removeBackground();
        await settle();
        expect(panel.prefs.dashboard_background).toBe('');
        await posts[0]!(true);
        expect(panel.prefs.dashboard_background).toBe('/bg.png');
    });
});
