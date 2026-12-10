import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// What the API widget's form keeps: the figures over a list, what to show, and how many rows.

let browser: StandIns;
let readApiForm: typeof import('./ApiForm').readApiForm;
let readFields: typeof import('./ApiForm').readFields;

beforeAll(async () => {
    browser = install();
    ({ readApiForm, readFields } = await import('./ApiForm'));
    await browser.updateCheckDone();
});
afterAll(() => browser.restore());

const BOXES = { figures: true, history: false, list: true, updated: true, link: true };

/** Saves the advanced form with these values over a widget already saved as `content`. */
function save(values: Record<string, string>, boxes: Partial<typeof BOXES> = {}, content: Record<string, any> = {}) {
    const all: Record<string, any> = { 'api-url': 'http://s.test/x', 'api-view': 'list', 'api-array': 'rows', 'api-rows': '50', ...values };
    const shown: Record<string, boolean> = { ...BOXES, ...boxes };
    const root: any = {
        getElementById: (id: string) => {
            const part = /^api-show-(\w+)$/.exec(id)?.[1];
            if (part && part in shown) return { checked: shown[part] };
            return id in all ? { value: all[id] } : null;
        },
        querySelectorAll: () => [],
        querySelector: () => null,
    };
    const out = structuredClone(content);
    readApiForm(root, out, []);
    return out;
}

describe('fields written one per line', () => {
    test('label, path and format; a line that is not one is left out', () => {
        expect(readFields('Total = a.total | number\n\nno path\n= name\nBad = \nPipe = a | b | bytes')).toEqual([
            { label: 'Total', path: 'a.total', format: 'number' },
            { label: '', path: 'name', format: undefined },
            { label: 'Pipe', path: 'a | b', format: 'bytes' },
        ]);
    });
});

describe('the figures over a list', () => {
    test('are kept for a list', () => {
        expect(save({ 'api-figures': 'Total = total | number' }).figures).toEqual([{ label: 'Total', path: 'total', format: 'number' }]);
    });
    test('and for nothing else', () => {
        const before = { figures: [{ label: 'Total', path: 'total' }] };
        expect(save({ 'api-figures': 'Total = total', 'api-view': 'metrics' }, {}, before)).not.toHaveProperty('figures');
        expect(save({ 'api-figures': '' }, {}, before)).not.toHaveProperty('figures');
        expect(save({ 'api-figures': 'T = t', 'api-preset': 'paperless', 'api-baseurl': 'http://p.test' }, {}, before)).not.toHaveProperty('figures');
    });
});

describe('what to show', () => {
    test('untouched is kept as nothing', () => {
        const out = save({});
        expect(out).not.toHaveProperty('show');
        expect(out).not.toHaveProperty('rows');
    });
    test('a change is kept, and turned back leaves nothing', () => {
        const out = save({ 'api-rows': '10' }, { link: false, history: true });
        expect(out.show).toEqual({ link: false, history: true });
        expect(out.rows).toBe(10);
        const back = save({}, {}, out);
        expect(back).not.toHaveProperty('show');
        expect(back).not.toHaveProperty('rows');
    });
    test('a preset keeps it too', () => {
        expect(save({ 'api-preset': 'paperless', 'api-baseurl': 'http://p.test' }, { history: true }).show).toEqual({ history: true });
    });
});
