import { describe, expect, test } from 'bun:test';
import { PLAIN_LOOK } from '../../services/widgetLook';
import { escapeHtml as e } from '../../services/escape';
import type { Words } from '../service/serviceView.template';
import {
    apiFailed, apiHtml, apiMissing, apiShows, figuresOf, footText, historyChart, linkOf, pathsOf, rowsOf, valueParts,
    type ApiConfig, type ApiFrame, type ApiReading, type Point,
} from './apiView';

const words: Words = {
    t: (key, params) => (params ? `${key}${JSON.stringify(params)}` : key),
    num: (v, d = 0) => v.toFixed(d),
    clock: ms => `c${ms}`, day: ms => `d${ms}`, date: ms => `D${ms}`, span: s => `${Math.round(s)}s`,
};

const NOW = 1_765_360_800_000;
const frame = (w: number, h: number, f: Partial<ApiFrame> = {}): ApiFrame => ({ w, h, now: NOW, stale: false, ...f });
const fields = (...paths: string[]) => paths.map(path => ({ label: path.toUpperCase(), path }));
const FIGURES: ApiConfig = { url: 'http://s.test:8000/api/x?key=1', viewMode: 'metrics', mappings: fields('docs', 'inbox') };
const LIST: ApiConfig = { ...FIGURES, viewMode: 'list', arrayPath: 'rows', mappings: fields('name', 'state') };
const read = (values: object, history?: Point[]): ApiReading => ({ values: values as any, at: NOW - 40_000, history });
const VALUES = { docs: 1284, inbox: 7, rows: [{ name: 'One', state: 'up' }, { name: 'Two', state: 'down' }, { name: 'Three', state: 'up' }] };
const HISTORY: Point[] = [[0, 10], [3600, 12], [4 * 3600, 20]];
const count = (html: string, what: string) => html.split(what).length - 1;

describe('what each size shows', () => {
    test('one row: its figures alone', () => {
        const html = apiHtml(FIGURES, read(VALUES), frame(2, 1), words);
        expect(count(html, 'class="kpi"')).toBe(2);
        expect(html).not.toContain('class="foot"');
    });
    test('the figures are all alike, and one given a colour takes it along', () => {
        const plain = apiHtml(FIGURES, read(VALUES), frame(3, 2), words);
        expect(plain).not.toContain('class="acc"');
        expect(plain).not.toContain('--accent');
        const path = FIGURES.mappings![1].path;
        const own = apiHtml(FIGURES, read(VALUES), { ...frame(3, 2), shape: { ...PLAIN_LOOK, colours: { [path]: '#40c057' } } }, words);
        expect(count(own, 'class="kpi own" style="--accent: ')).toBe(1);
        expect(own).toMatch(/--accent: [^"]+"><i title="INBOX">INBOX/);
    });
    test('figures there is no column for are rows, and none is left out', () => {
        const c = { ...FIGURES, mappings: fields('a', 'b', 'c', 'd', 'e') };
        const r = read({ a: 1, b: 2, c: 3, d: 4, e: 5 });
        for (const [w, h, kpis, rows] of [[2, 1, 0, 5], [1, 1, 0, 5], [2, 2, 2, 3], [3, 2, 3, 2], [4, 2, 5, 0], [6, 3, 5, 0]]) {
            const html = apiHtml(c, r, frame(w, h), words);
            expect([w, h, count(html, 'class="kpi"'), count(html, 'class="row"')]).toEqual([w, h, kpis, rows]);
        }
    });
    test('a list under its figures, with the foot', () => {
        const html = apiHtml({ ...LIST, figures: fields('docs') }, read(VALUES), frame(3, 2), words);
        expect(count(html, 'class="kpi"')).toBe(1);
        expect(count(html, 'class="row"')).toBe(3);
        expect(html).toContain(e('widget.api.updated{"time":"40s"}'));
        expect(html).toContain('href="http://s.test:8000"');
    });
    test('a list with no figures is still a list in one row', () => {
        expect(count(apiHtml(LIST, read(VALUES), frame(2, 1), words), 'class="row"')).toBe(3);
    });
    test('a list keeps to the rows it was given', () => {
        expect(count(apiHtml({ ...LIST, rows: 5 }, read({ rows: Array(9).fill({ name: 'x' }) }), frame(3, 3), words), 'class="row"')).toBe(5);
        expect(rowsOf({})).toBe(50);
        expect(rowsOf({ rows: 7 })).toBe(50);
    });
    test('an empty list says so, and its figures stay', () => {
        const html = apiHtml({ ...LIST, figures: fields('docs') }, read({ docs: 3, rows: [] }), frame(3, 2), words);
        expect(html).toContain('widget.api.empty_list');
        expect(html).toContain('>3<');
    });
    test('what came from the service is escaped', () => {
        const html = apiHtml(LIST, read({ rows: [{ name: '<img src=x>', state: '"><b>' }] }), frame(3, 2), words);
        expect(html).not.toContain('<img');
        expect(html).not.toContain('"><b>"');
    });
});

describe('the chart', () => {
    const on = { ...FIGURES, show: { history: true } };
    test('off until it is asked for', () => {
        expect(apiShows(FIGURES, 'history')).toBe(false);
        expect(apiHtml(FIGURES, read(VALUES, HISTORY), frame(5, 3), words)).not.toContain('class="plot"');
        expect(apiHtml(on, read(VALUES, HISTORY), frame(5, 3), words)).toContain('class="plot"');
        expect(apiHtml(on, read(VALUES, HISTORY), frame(5, 1), words)).not.toContain('class="plot"');
    });
    test('beside a list where there is room, and after it where there is not', () => {
        const c = { ...LIST, figures: fields('docs'), show: { history: true } };
        const wide = apiHtml(c, read(VALUES, HISTORY), frame(5, 3), words);
        expect(wide).toContain('class="plot"');
        expect(count(wide, 'class="row"')).toBe(3);
        const mid = apiHtml(c, read(VALUES, HISTORY), frame(3, 2), words);
        expect(mid).not.toContain('class="plot"');
        expect(count(mid, 'class="row"')).toBe(3);
    });
    test('an hour nobody read is a gap, on an even scale', () => {
        const chart = historyChart(on, HISTORY)!;
        expect(chart.series[0].points).toEqual([10, 12, null, null, 20]);
        expect(chart.times).toEqual([0, 1, 2, 3, 4].map(h => h * 3600_000));
        expect(chart.series[0].label).toBe('DOCS');
    });
    test('with fewer than two readings it says when it starts', () => {
        expect(historyChart(on, [[0, 1]])).toBeNull();
        expect(apiHtml(on, read(VALUES, [[0, 1]]), frame(5, 3), words)).toContain('widget.api.history_wait');
    });
    test('sizes are drawn in one unit, shares against the whole', () => {
        const of = (format: string, points: Point[]) => historyChart({ ...on, mappings: [{ label: 'x', path: 'x', format }] }, points)!;
        const gb = 1024 ** 3;
        const bytes = of('bytes', [[0, 1200 * gb], [3600, 1300 * gb]]);
        expect(bytes.series[0].unit).toBe('GB');
        // A share has limits for its red line, its owner's or the usual ones; a size has none.
        expect(bytes.limit).toBeUndefined();
        const share = (limits?: object) => historyChart({ ...on, mappings: [{ label: 'x', path: 'x', format: 'percent' }] }, [[0, 1], [3600, 2]], limits && { figures: '', chart: '', levels: false, limits } as any)!.limit;
        expect(share()).toEqual([70, 90]);
        expect(share({ x: [20, 10] })).toEqual([20, 10]);
        expect(bytes.series[0].points).toEqual([1200, 1300]);
        expect(of('percent', HISTORY).fit).toBe(false);
        expect(of('number', HISTORY).fit).toBe(true);
    });
});

describe('what its owner turns off', () => {
    const html = (show: Record<string, boolean>, c: ApiConfig = { ...LIST, figures: fields('docs') }) =>
        apiHtml({ ...c, show }, read(VALUES, HISTORY), frame(3, 2), words);
    test('each part goes', () => {
        expect(html({ figures: false })).not.toContain('class="kpi"');
        expect(html({ list: false })).not.toContain('class="row"');
        expect(html({ link: false })).not.toContain('href=');
        expect(html({ updated: false })).not.toContain('widget.api.updated');
        expect(html({ updated: false, link: false })).not.toContain('class="foot"');
        expect(html({ foot: false })).not.toContain('class="foot"');
    });
    test('figures with nothing else to show stay', () => {
        expect(html({ figures: false }, FIGURES)).toContain('class="kpi"');
        // One row has no chart to show instead of them.
        expect(apiHtml({ ...FIGURES, show: { figures: false, history: true } }, read(VALUES, HISTORY), frame(3, 1), words)).toContain('class="kpi"');
    });
    test('a reading that failed is said all the same', () => {
        for (const show of [{ updated: false, link: false }, { foot: false }] as Record<string, boolean>[]) {
            expect(apiHtml({ ...FIGURES, show }, read(VALUES), frame(3, 2, { stale: true }), words)).toContain('widget.api.unreachable');
        }
    });
});

describe('the foot', () => {
    test('counts to the ten seconds, and a failed try says since when', () => {
        const at = (s: number, stale = false) => footText({ values: {}, at: NOW - s * 1000 }, frame(3, 2, { stale }), words);
        expect(at(4)).toBe('widget.api.updated_now');
        expect(at(47)).toBe('widget.api.updated{"time":"40s"}');
        expect(at(3, true)).toBe('widget.api.unreachable · widget.service.ago{"time":"10s"}');
    });
    test('leads to what was typed of a preset, and to the server alone of a whole address', () => {
        expect(linkOf({ preset: 'p', baseUrl: 'http://s.test/app', url: 'http://s.test/app/api?apikey={{key|url}}' })).toBe('http://s.test/app');
        expect(linkOf(FIGURES)).toBe('http://s.test:8000');
        expect(linkOf({ url: 'javascript:alert(1)' })).toBe('');
        expect(linkOf({ preset: 'p', baseUrl: 'http://user:pass@s.test/' })).toBe('http://s.test/');
        expect(linkOf({})).toBe('');
    });
});

describe('what is read', () => {
    test('the figures of a figures widget; the array and the figures over it of a list', () => {
        expect(pathsOf(FIGURES)).toEqual(['docs', 'inbox']);
        expect(pathsOf(LIST)).toEqual(['rows']);
        expect(pathsOf({ ...LIST, figures: fields('docs') })).toEqual(['rows', 'docs']);
    });
    test('a widget saved before the view was a choice keeps the one it had', () => {
        expect(figuresOf({ arrayPath: 'rows', mappings: fields('a') })).toEqual([]);
        expect(figuresOf({ mappings: fields('a') })).toHaveLength(1);
    });
    test('values by their format', () => {
        const v = (x: any, f?: string) => Object.values(valueParts(x, f, words)).join('|');
        expect([v(1536, 'bytes'), v(0, 'bytes'), v(72.6, 'percent'), v(12.5, 'number'), v(1284, 'number')]).toEqual(['1.5|KB', '0|B', '73|%', '12.5|', '1284|']);
        expect([v(null), v('online'), v('online', 'number'), v([1, 2]), v('', 'number')]).toEqual(['—|', 'online|', 'online|', '2|', '|']);
    });
});

describe('what it says instead of a reading', () => {
    test('what is missing from its settings', () => {
        expect(apiMissing({}, words)).toContain('widget.api.needs_config');
        expect(apiMissing({ url: 'http://a' }, words)).toContain('widget.api.no_fields');
        expect(apiMissing({ ...LIST, arrayPath: '' }, words)).toContain('widget.api.needs_array');
        expect(apiMissing(LIST, words)).toBeNull();
    });
    test('why: the credential, the code, or no answer and since when', () => {
        expect(apiFailed('', 401, words, 0, NOW)).toContain('auth_rejected_title');
        expect(apiFailed('secret_again', 0, words, 0, NOW)).toContain('error.secret_again');
        expect(apiFailed('', 302, words, 0, NOW)).toContain('HTTP 302');
        expect(apiFailed('unreachable', 0, words, NOW - 120_000, NOW)).toContain(e('down_text{"time":"120s"}'));
    });
});
