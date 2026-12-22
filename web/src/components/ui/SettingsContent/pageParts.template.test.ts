import { describe, expect, test } from 'bun:test';
import { box, foldButton, headHtml, iconButton, rowHtml, switchHtml } from './pageParts.template';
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
        expect(headHtml({ section: 'docker', title: EVIL, note: EVIL })).not.toContain('<img');
    });
});

describe('a row', () => {
    test('escapes its words, and what its buttons are about', () => {
        const html = rowHtml({ title: EVIL, note: EVIL, more: [{ text: EVIL }], ctlHtml: iconButton('edit', 'x', 'Edit', '', EVIL) + switchHtml('y', true, EVIL) })
            + foldButton('f', false, { open: EVIL, close: EVIL, about: EVIL }) + box(EVIL, '');
        expect(html).not.toContain('<img');
    });
    test('has a fold only when it was given one, open or closed as told', () => {
        expect(rowHtml({ title: 'x' })).not.toContain('set-fold');
        expect(rowHtml({ title: 'x', fold: { id: 'a', open: false, html: 'z' } })).toContain('class="set-fold" id="fold-a"><div inert>');
        expect(rowHtml({ title: 'x', fold: { id: 'a', open: true, html: 'z' } })).toContain('class="set-fold is-open" id="fold-a"><div>');
    });
    test('the button of a fold says what it will do, on which row, and how it stands', () => {
        const words = { open: 'Change', close: 'Cancel', about: 'Name' };
        const shut = foldButton('a', false, words);
        expect(shut).toContain('aria-expanded="false"');
        expect(shut).toContain('aria-label="Change: Name"');
        const open = foldButton('a', true, words);
        expect(open).toContain('aria-expanded="true"');
        expect(open).toContain('aria-label="Cancel: Name"');
    });
});
