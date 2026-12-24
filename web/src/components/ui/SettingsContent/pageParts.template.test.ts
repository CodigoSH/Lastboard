import { describe, expect, test } from 'bun:test';
import { box, fieldHtml, footHtml, headHtml, iconButton, rowHtml, switchHtml } from './pageParts.template';
import { rowIcon } from './rowIcons';
import { SECTION_ICONS } from './sectionIcons';

const EVIL = '"><img src=x onerror=alert(1)>';

describe('the head of a page', () => {
    test('says no state it was not given', () => {
        const html = headHtml({ section: 'docker', title: 'Docker' });
        expect(html).toContain('data-tone="idle"');
        expect(html).not.toContain('set-head-note');
        expect(html).not.toContain('set-head__act');
    });
    test('draws its own section, unless something stands in its place', () => {
        expect(headHtml({ section: 'users', title: 'x' })).toContain(SECTION_ICONS.users);
        const own = headHtml({ section: 'users', title: 'x', figureHtml: '<b>AB</b>' });
        expect(own).toContain('<b>AB</b>');
        expect(own).not.toContain(SECTION_ICONS.users);
    });
    test('escapes the names of others', () => {
        expect(headHtml({ section: 'docker', title: EVIL, note: EVIL, back: { label: EVIL, to: EVIL } })).not.toContain('<img');
    });
    test('an inner page draws its row and has a way back that says where to; a main page has none', () => {
        const inner = headHtml({ section: 'account', title: 'x', icon: 'password', back: { label: 'Back', to: 'My profile' } });
        expect(inner).toContain(rowIcon('password'));
        expect(inner).not.toContain(SECTION_ICONS.account);
        expect(inner).toContain('data-action="page-back" aria-label="Back: My profile"');
        expect(headHtml({ section: 'account', title: 'x' })).not.toContain('page-back');
    });
});

describe('a row', () => {
    test('escapes its words, and what its buttons are about', () => {
        const html = rowHtml({ title: EVIL, note: EVIL, more: [{ text: EVIL }], ctlHtml: iconButton('remove', 'x', 'Remove', '', EVIL) + switchHtml('y', true, EVIL) })
            + rowHtml({ title: EVIL, to: EVIL }) + fieldHtml({ id: 'f', label: EVIL, value: EVIL, placeholder: EVIL, note: EVIL }) + box(EVIL, '');
        expect(html).not.toContain('<img');
    });
    test('that leads somewhere is one button, with its arrow', () => {
        const html = rowHtml({ title: 'x', icon: 'user', to: 'account/user' });
        expect(html.match(/<button/g)).toHaveLength(1);
        expect(html).toContain('<button type="button" class="set-row set-row--to" data-to="account/user">');
        expect(html).toContain('set-row__go');
        expect(rowHtml({ title: 'x' })).not.toContain('data-to');
    });
    test('with a control as well, the control is outside the button that leads', () => {
        const html = rowHtml({ title: 'x', to: 'notifications/a', ctlHtml: switchHtml('y', true, 'on') });
        expect(html.indexOf('</button>')).toBeLessThan(html.indexOf('<input'));
        expect(html).toContain('set-row--both');
    });
});

describe('a form', () => {
    test('a label names its box, and a note is there only when given', () => {
        const html = fieldHtml({ id: 'a', label: 'Name', value: 'v' });
        expect(html).toContain('for="a"');
        expect(html).toContain('id="a"');
        expect(html).not.toContain('set-field__note');
        expect(fieldHtml({ id: 'a', label: 'Name', note: '' })).toContain('set-field__note');
        expect(fieldHtml({ id: 'a', label: 'Name', password: true })).toContain('type="password"');
    });
    test('what takes away stands before what saves', () => {
        const html = footHtml('SAVE', 'REMOVE');
        expect(html.indexOf('REMOVE')).toBeLessThan(html.indexOf('SAVE'));
    });
});
