import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { PROFILES, PROFILE_IDS, setBool } from '../../../services/accountAccess';
import { userPageHtml, userPermsPageHtml, userPermsTemplate, userProfilesTemplate, type UserPageView } from './userPage.template';

const view = (o: Partial<UserPageView> = {}): UserPageView => ({
    path: 'users/7', isNew: false, isAdmin: false, twoFactor: false, draft: { username: 'ana', password: '', label: '' }, profile: 'standard', ...o,
});

const LOCALES = new URL('../../../../public/locales/', import.meta.url);

/** Every key the page asks for, for every profile and for a state with everything off. */
function keysAsked(): Set<string> {
    const asked = new Set<string>();
    const t = (k: string) => { asked.add(k); return k; };
    userPageHtml(t, view({ path: 'users/new', isNew: true, profile: 'custom' }), '');
    userPageHtml(t, view({ twoFactor: true }), '');
    userPageHtml(t, view({ isAdmin: true }), '');
    for (const g of [...PROFILE_IDS.map(id => PROFILES[id]), setBool(PROFILES.homelab, 'watch_monitor', false)]) {
        userPermsPageHtml(t, g);
    }
    return asked;
}

describe('the page of an account speaks every language it is drawn in', () => {
    // The scanner cannot see keys built from the catalogue (`users.perm.${key}`),
    // so this asks the templates what they use and looks each one up.
    const asked = keysAsked();
    const files = readdirSync(LOCALES).filter(f => f.endsWith('.json'));

    test('reads the catalogue, not nothing', () => {
        expect(asked.size).toBeGreaterThan(50);
        expect(files.length).toBe(20);
    });

    for (const f of files) {
        test(`${f} has them all, translated`, () => {
            const d = JSON.parse(readFileSync(new URL(f, LOCALES), 'utf8')) as Record<string, string>;
            const missing = [...asked].filter(k => !d[k]);
            expect(missing).toEqual([]);
            if (f !== 'en.json') {
                const en = JSON.parse(readFileSync(new URL('en.json', LOCALES), 'utf8')) as Record<string, string>;
                // A word that is the same in every language (Proxmox, Homelab) is fine; a sentence is not.
                const copied = [...asked].filter(k => d[k] === en[k] && en[k].includes(' '));
                expect(copied).toEqual([]);
            }
        });
    }
});

describe('the permissions panel', () => {
    const t = (k: string) => k;
    const switchFor = (html: string, perm: string) => html.match(new RegExp(`<input[^>]*data-perm="${perm}"[^>]*>`))?.[0] ?? '';

    test('draws a switch for every plain permission and three levels for each integration', () => {
        const html = userPermsTemplate(t, PROFILES.standard);
        expect((html.match(/data-change="user-perm"/g) || []).length).toBe(12);
        expect((html.match(/data-action="user-level"/g) || []).length).toBe(6);
    });
    test('a switch whose parent is off is disabled and unchecked', () => {
        const html = userPermsTemplate(t, setBool(PROFILES.standard, 'board_edit', false));
        const sw = switchFor(html, 'board_multiple');
        expect(sw).toContain('disabled');
        expect(sw).not.toContain('checked');
        expect(switchFor(html, 'board_transfer')).not.toContain('disabled');
    });
    test('alerts follow monitoring', () => {
        expect(switchFor(userPermsTemplate(t, PROFILES.standard), 'watch_alerts')).toContain('disabled');
        expect(switchFor(userPermsTemplate(t, PROFILES.homelab), 'watch_alerts')).not.toContain('disabled');
    });
    test('service buttons follow the widgets they are on', () => {
        expect(switchFor(userPermsTemplate(t, PROFILES.viewer), 'service_control')).toContain('disabled');
        expect(switchFor(userPermsTemplate(t, PROFILES.homelab), 'service_control')).not.toContain('disabled');
    });
    test('marks the level the account has', () => {
        const html = userPermsTemplate(t, PROFILES.homelab);
        expect(html).toMatch(/aria-checked="true"\s+data-action="user-level" data-perm="docker" data-level="2"/);
    });
});

describe('the profile cards', () => {
    test('one for each, the chosen one marked, and none once the permissions were chosen one by one', () => {
        const html = userProfilesTemplate(k => k, 'homelab');
        expect((html.match(/data-action="user-profile"/g) || []).length).toBe(PROFILE_IDS.length);
        expect(html).toMatch(/aria-checked="true" data-action="user-profile" data-profile="homelab"/);
        expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
        expect(userProfilesTemplate(k => k, 'custom')).not.toContain('aria-checked="true"');
    });
});

describe('the page of an account', () => {
    const t = (k: string) => k;
    test('a new one has nothing to remove; one that exists has what was typed and its way to the permissions', () => {
        const fresh = userPageHtml(t, view({ path: 'users/new', isNew: true }), '');
        expect(fresh).not.toContain('delete-user');
        expect(fresh).toContain('data-to="users/new/perms"');
        const html = userPageHtml(t, view({ draft: { username: 'ana', password: 'typed', label: 'Home' } }), '');
        for (const said of ['value="ana"', 'value="typed"', 'value="Home"', 'data-action="delete-user"', 'data-to="users/7/perms"', 'data-form="users/7"']) {
            expect(html).toContain(said);
        }
    });
    test('another administrator can be removed, and nothing else', () => {
        const html = userPageHtml(t, view({ isAdmin: true }), '');
        expect(html).toContain('data-action="delete-user"');
        expect(html).not.toMatch(/<input|save-user|perms/);
    });
    test('its two-step verification can be taken off only when it is on', () => {
        expect(userPageHtml(t, view({ twoFactor: true }), '')).toContain('remove-user-two-factor');
        expect(userPageHtml(t, view(), '')).not.toContain('remove-user-two-factor');
    });
    test('what was typed is written as text', () => {
        expect(userPageHtml(t, view({ draft: { username: '"><img src=x>', password: '', label: '"><img src=x>' } }), '')).not.toContain('<img');
    });
    test('the permissions say what is never given to anyone', () => {
        expect(userPermsPageHtml(t, PROFILES.viewer)).toContain('users.summary_never');
    });
});
