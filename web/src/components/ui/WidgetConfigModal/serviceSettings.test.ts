import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, type StandIns } from '../../../testing/standIns';
import pbs from '../../../services/demoServices/pbs.json';
import adguard from '../../../services/demoServices/adguard.json';
import type { Schema, ServiceContent } from '../../../widgets/service/serviceTypes';

let browser: StandIns;
let form: typeof import('./ServiceForm');
const connectionHtml: typeof form.connectionHtml = (...a) => form.connectionHtml(...a);
const inPickedOrder: typeof form.inPickedOrder = (...a) => form.inPickedOrder(...a);
const pickedFrom: typeof form.pickedFrom = (...a) => form.pickedFrom(...a);
const pickRowsHtml: typeof form.pickRowsHtml = (...a) => form.pickRowsHtml(...a);
const readPicked: typeof form.readPicked = (...a) => form.readPicked(...a);
const showHtml: typeof form.showHtml = (...a) => form.showHtml(...a);

// The form reads the page's language as it loads, so the page is put there first.
beforeAll(async () => {
    browser = install();
    form = await import('./ServiceForm');
    await browser.settle();
});
afterAll(() => browser.restore());

const backups = pbs.schema as unknown as Schema;
const content = (values: Record<string, string> = {}): ServiceContent => ({ widgetId: 'service', service: 'pbs', url: 'https://x', values });

describe('which service it is', () => {
    test('is said over the form once it is known, and is not asked again', () => {
        expect(form.serviceHeadHtml(backups)).toContain('<b>Proxmox Backup Server</b>');
        expect(connectionHtml([backups], backups, content())).not.toContain('svc-service');
    });
    test('is asked of a widget that has none', () => {
        expect(form.serviceHeadHtml(undefined)).toBe('');
        expect(connectionHtml([backups], undefined, { ...content(), service: undefined })).toContain('id="svc-service"');
    });
});

describe('the settings of a service with several views', () => {
    const boxes = (c: ServiceContent) => [...showHtml(backups, c).matchAll(/data-opt="([^"]+)"/g)].map(m => m[1]);
    test('ask only what is about the chosen one', () => {
        expect(boxes(content())).toContain('late_count');
        expect(boxes(content())).not.toContain('row_size');
        expect(boxes(content({ view: 'machines' }))).toContain('row_size');
        expect(boxes(content({ view: 'machines' }))).not.toContain('late_count');
        expect(boxes(content({ view: 'server' }))).toContain('status');
    });
    test('ask first which view it is, and how late is late only where it matters', () => {
        const html = showHtml(backups, content());
        expect(html.indexOf('data-seg="view"')).toBeGreaterThan(-1);
        expect(html.indexOf('data-seg="view"')).toBeLessThan(html.indexOf('data-opt='));
        expect(html).toContain('data-seg="late"');
        expect(showHtml(backups, content({ view: 'stores' }))).not.toContain('data-seg="late"');
    });
    test('a service with one view asks everything, as it did', () => {
        const one = adguard.schema as unknown as Schema;
        const html = showHtml(one, { ...content(), service: 'adguard' });
        for (const o of one.options!) expect(html).toContain(`data-opt="${o.key}"`);
    });
    test('what only the service can say is under the button that asks it', () => {
        const html = connectionHtml([backups], backups, content());
        const at = (s: string) => html.indexOf(s);
        expect(at('svc-f-token')).toBeGreaterThan(-1);
        expect(at('svc-f-token')).toBeLessThan(at('id="svc-test"'));
        for (const key of ['store', 'ns', 'machines']) expect(at(`svc-f-${key}`)).toBeGreaterThan(at('id="svc-test"'));
    });
});

describe('a list of things to hide, name and order', () => {
    const three = ['a', 'b', 'c'];
    const row = (key: string, shown = true, name = '') => ({ key, shown, name });
    test('nothing done is nothing kept, so what is new shows', () => {
        expect(pickedFrom(three.map(k => row(k)), three, {})).toBe('');
    });
    test('keeps what is hidden and named, and the order only when it was moved', () => {
        expect(JSON.parse(pickedFrom([row('a', false), row('b', true, 'Bee'), row('c')], three, {}))).toEqual({ hidden: ['a'], names: { b: 'Bee' } });
        expect(JSON.parse(pickedFrom([row('c'), row('a'), row('b')], three, {}))).toEqual({ order: ['c', 'a', 'b'] });
        // Put back as they came, there is no order to keep.
        expect(pickedFrom(three.map(k => row(k)), three, { order: ['c', 'a', 'b'] })).toBe('');
    });
    test('what was chosen for things that are not on the list now stays', () => {
        const before = { hidden: ['a', 'z'], names: { z: 'Zed', b: 'Old' }, order: ['z', 'c', 'a', 'b'] };
        expect(JSON.parse(pickedFrom([row('c'), row('a'), row('b')], three, before)))
            .toEqual({ hidden: ['z'], names: { z: 'Zed' }, order: ['c', 'a', 'b', 'z'] });
    });
    test('a new thing goes after the ones that were placed', () => {
        const choices = ['a', 'n', 'b'].map(value => ({ value, label: value }));
        expect(inPickedOrder(choices, { order: ['b', 'a'] }).map(c => c.value)).toEqual(['b', 'a', 'n']);
    });
    test('of a few to choose, none is ticked to begin with and the ones that are make the order', () => {
        const choices = three.map(value => ({ value, label: value.toUpperCase() }));
        const ticked = (html: string) => (html.match(/ checked/g) ?? []).length;
        expect(ticked(pickRowsHtml(choices, {}, true))).toBe(0);
        expect(ticked(pickRowsHtml(choices, { order: ['c'] }, true))).toBe(1);
        expect(ticked(pickRowsHtml(choices, {}))).toBe(3);
        // A plain one has only the tick.
        const plain = pickRowsHtml(choices, { hidden: ['b'] }, false, true);
        expect([ticked(plain), plain.includes('row-grip'), (plain.match(/ readonly /g) ?? []).length]).toEqual([2, false, 3]);
        expect(pickRowsHtml(choices, {})).not.toContain('readonly');
        const none = three.map(k => row(k, false));
        expect(pickedFrom(none, three, {}, true)).toBe('');
        // Chosen in the order they came in is chosen all the same.
        expect(JSON.parse(pickedFrom([row('a'), row('b', true, 'Bee'), row('c', false)], three, {}, true))).toEqual({ names: { b: 'Bee' }, order: ['a', 'b'] });
        // What does not answer today, and is not on the list, stays chosen.
        expect(JSON.parse(pickedFrom([row('c'), row('a', false), row('b', false)], three, { order: ['z', 'a'] }, true))).toEqual({ order: ['c', 'z'] });
        expect(pickedFrom(none, three, { order: ['a'] }, true)).toBe('');
    });
    test('a thing says how it is, and is found by its id', () => {
        const html = pickRowsHtml([{ value: 'light.hall', label: 'Hall', note: 'Downstairs', says: { title: '', value: 21.4, unit: '°C', decimals: 1 } }], {}, true);
        expect(html).toMatch(/title="Downstairs · 21[.,]4 °C"/);
        expect(html).toMatch(/data-search="[^"]*light[. ]?hall[^"]*"/);
    });
    test('what the service calls its things is text', () => {
        const html = pickRowsHtml([{ value: '"><i>', label: '<img src=x>', note: '<u>' }], { hidden: ['"><i>'], names: { '"><i>': '"<s>' } });
        for (const tag of ['<i>', '<img', '<u>', '<s>']) expect(html).not.toContain(tag);
        expect(html).not.toContain(' checked');
    });
    test('what cannot be read is nothing chosen', () => {
        for (const text of [undefined, '', 'nope', '[1]', 'null', '7']) expect(readPicked(text)).toEqual({});
    });
});
