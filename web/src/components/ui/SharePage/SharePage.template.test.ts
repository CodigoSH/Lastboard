import { describe, expect, test } from 'bun:test';
import en from '../../../../public/locales/en.json';
import { copyHtml, noteHtml, peopleHtml, zeroHtml } from './SharePage.template';

const words = en as Record<string, string>;
const t = (key: string, params: Record<string, string> = {}) => {
    if (!words[key]) throw new Error(`no text for ${key}`);
    return words[key].replace(/\{(\w+)\}/g, (_, name) => params[name] ?? `{${name}}`);
};
const person = (id: number, over = {}) => ({ id, name: 'Ana', avatar: '', active: true, seen: 2, total: 5, undecided: 0, changed: false, chosen: false, ...over });
const EVIL = '"><img src=x onerror=1>';

describe('the page where a board is shared', () => {
    test('a name is text wherever it is written', () => {
        for (const html of [peopleHtml([person(1, { name: EVIL, avatar: EVIL })], t, String), zeroHtml(1, EVIL, t),
            noteHtml({ kind: 'item', name: EVIL, hidden: true }, EVIL, t, String), copyHtml(true, [{ id: 1, name: EVIL, seen: 1, total: 2 }], t, String)]) {
            expect(html).not.toContain('<img');
        }
    });
    test('a person is under the box of whether they see it', () => {
        const html = peopleHtml([person(1), person(2, { active: false })], t, String);
        const [yes, no] = [html.indexOf('They see it'), html.indexOf('No access')];
        expect(yes).toBeLessThan(html.indexOf('data-person="1"'));
        expect(html.indexOf('data-person="1"')).toBeLessThan(no);
        expect(no).toBeLessThan(html.indexOf('data-person="2"'));
    });
    test('says how much each one sees, and what waits only when something does', () => {
        expect(peopleHtml([person(1)], t, String)).toMatch(/<b[^>]*>Ana/);
        expect(peopleHtml([person(1)], t, String)).toContain('Sees 2 of 5');
        expect(peopleHtml([person(1)], t, String)).not.toContain('Undecided');
        expect(peopleHtml([person(1, { undecided: 3 })], t, String)).toContain('Undecided: 3');
    });
    test('with no other account it says where to make one', () => expect(peopleHtml([], t, String)).toContain('Settings'));
    test('every kind of widget with data has its line', () => {
        for (const kind of ['telemetry', 'monitor', 'proxmox', 'docker', 'service', 'api', 'bookmark']) {
            expect(noteHtml({ kind: 'item', name: 'X', hidden: false, says: `share.hint_${kind}` }, 'Ana', t, String)).toContain('Ana will see');
        }
    });
    test('nobody to copy from, no button', () => expect(copyHtml(false, [], t, String)).toBe(''));
});
