import { describe, expect, test } from 'bun:test';
import { addWidgetTemplate, listHtml } from './AddWidgetModal.template';
import type { Entry } from '../../../widgets/catalogue';

const t = (key: string, params?: Record<string, string>) => key + (params ? JSON.stringify(params) : '');
const entry = (id: string, category: string, extra: Partial<Entry> = {}): Entry =>
    ({ id, name: id, about: '', category, widget: { id, name: id, icon: '<svg></svg>', description: '', category: 'basic', defaultW: 1, defaultH: 1, componentTag: '' }, ...extra });
const some = [entry('clock', 'basic'), entry('docker', 'infra'), entry('api', 'other')];
const look = { query: '', category: 'all', menu: false };
const cards = (html: string) => [...html.matchAll(/class="card[^"]*" data-id="([^"]+)"/g)].map(m => m[1]);

describe('the list', () => {
    test('is every card by group, none of them the one Enter adds', () => {
        const html = listHtml(some, look, t);
        expect(cards(html)).toEqual(['clock', 'docker', 'api']);
        expect(html.match(/<h4>/g)).toHaveLength(3);
        expect(html).not.toContain('card first');
    });
    test('is only the category chosen, or what is searched in all of them', () => {
        expect(cards(listHtml(some, { ...look, menu: true, category: 'infra' }, t))).toEqual(['docker']);
        const html = listHtml(some, { query: 'c', category: 'infra', menu: true }, t);
        expect(cards(html)).toEqual(['clock', 'docker']);
        expect(html.match(/card first/g)).toHaveLength(1);
    });
    test('says when there is nothing, and offers the API widget only to who has it', () => {
        const html = listHtml(some, { ...look, query: '<b>plex' }, t);
        expect(html).toContain('&lt;b&gt;plex');
        expect(html).not.toContain('<b>');
        expect(html).toContain('data-id="api"');
        const without = listHtml(some.slice(0, 2), { ...look, query: 'plex' }, t);
        expect(without).not.toContain('widget.add.none_text');
        expect(without).not.toContain('data-id="api"');
        expect(without).toContain('widget.add.ask');
    });
    test('escapes what a service says of itself', () => {
        const odd = entry('service:x', 'net', { name: '"<i>', about: '<script>', service: { icon: '"><x' } as Entry['service'] });
        const html = listHtml([odd], look, t);
        for (const bad of ['<i>', '<script>', '"><x']) expect(html).not.toContain(bad);
    });
});

test('the window has a menu with how many there are only when it is asked for', () => {
    expect(addWidgetTemplate('', some, false, t)).not.toContain('data-category');
    const html = addWidgetTemplate('', some, true, t);
    expect([...html.matchAll(/data-category="([^"]+)".*?<small>(\d+)</g)].map(m => [m[1], m[2]])).toEqual([['all', '3'], ['basic', '1'], ['infra', '1'], ['other', '1']]);
});
