import { describe, expect, test } from 'bun:test';
import {
    actionsHtml, amount, amountOf, attentionRowsHtml, barHtml, bookmarkMarkHtml, boxHtml, chartHtml, chartIndexAt, chartLeft, chartSvg, figHtml, heroHtml, meterLevel, panelButtonHtml,
    panelHeadHtml, sortOptions, sparkHtml, tabsHtml, toolbarHtml, type T,
} from './infra.template';

const t: T = (key) => `[${key}]`;
const evil = '<img src=x onerror=alert(1)>';

describe('meterLevel', () => {
    test('green below 80, amber from 80, red from 90', () => {
        expect(meterLevel(0)).toBe('ok');
        expect(meterLevel(79.9)).toBe('ok');
        expect(meterLevel(80)).toBe('warn');
        expect(meterLevel(89.9)).toBe('warn');
        expect(meterLevel(90)).toBe('bad');
        expect(meterLevel(250)).toBe('bad');
    });
});

describe('meters', () => {
    test('a bar is clamped and never NaN', () => {
        expect(barHtml(150)).toContain('inline-size:100.0%');
        expect(barHtml(-5)).toContain('inline-size:0.0%');
        expect(barHtml(NaN)).toContain('inline-size:0.0%');
        expect(barHtml(95)).toContain('data-l="bad"');
        // Nearly full is bad for a disk and good for an availability: whoever knows which says so.
        expect(barHtml(95, 'ok')).toContain('data-l="ok"');
    });

    test('a sparkline needs two readings, and a flat one still draws a line', () => {
        expect(sparkHtml([1])).not.toContain('<path');
        expect(sparkHtml([])).not.toContain('<path');
        expect(sparkHtml([2, 2, 2])).toContain('<path');
        expect(sparkHtml([0, 0, 0])).not.toContain('NaN');
    });
});

describe('what a host says is escaped', () => {
    test('figures, the state of the page, what needs a look, the head of a panel, tabs, boxes', () => {
        const fig = figHtml({ label: evil, value: evil, unit: evil, sub: [evil, evil] });
        const hero = heroHtml({ icon: 'server', tone: 'bad', title: evil, note: evil, button: { label: evil, attrs: '' } }, []);
        const list = attentionRowsHtml([{ face: '', title: evil, note: evil, tone: 'bad', attrs: '' }], t);
        const head = panelHeadHtml({ face: '', name: evil, tone: 'ok', line: evil, bookmark: { url: evil, label: evil } }, t);
        const tabs = tabsHtml([{ id: 'a" onclick="x', label: evil, count: 3 }], 'a', n => String(n));
        const box = boxHtml(evil, '');
        for (const html of [fig, hero, list, head, tabs, box]) {
            expect(html).not.toContain(evil);
            expect(html).toContain('&lt;');
        }
        expect(tabs).not.toContain('" onclick="x');
    });

    test('the search box keeps what was typed without letting it out of its attribute', () => {
        const html = toolbarHtml({
            query: '"><script>', status: 'all', counts: { all: 1, up: 1, off: 0, warn: 0 }, sort: 'name', grouped: false, view: 'cards',
            searchLabel: 'q', groupLabel: 'g', groupShort: 'g', shortcut: 'Ctrl K',
        }, t, String);
        expect(html).not.toContain('"><script>');
    });
});

describe('the toolbar', () => {
    const o = { query: '', status: 'warn' as const, counts: { all: 9, up: 5, off: 3, warn: 1 }, sort: 'mem' as const, grouped: true, view: 'list' as const, searchLabel: 's', groupLabel: 'Group by node', groupShort: 'Node', shortcut: 'Ctrl K' };
    const html = toolbarHtml(o, t, n => `#${n}`);
    test('shows the counts on the chips and presses only the chosen ones', () => {
        expect(html).toContain('#9');
        expect(html).toContain('#1');
        expect(html).toMatch(/data-filter="warn" aria-pressed="true"/);
        expect(html).toMatch(/data-filter="all" aria-pressed="false"/);
        expect(html).toMatch(/data-view="list" aria-pressed="true"/);
        expect(html).toMatch(/id="inv-group" aria-pressed="true"/);
        // Its short word is what is written; what it does is what is said.
        expect(html).toContain('aria-label="Group by node"');
        expect(html).toContain('>Node</span>');
        expect(html).toContain('<app-select id="inv-sort"');
        expect(html).toContain('<kbd>Ctrl K</kbd>');
    });
});

describe('the sort options', () => {
    test('are the four the page sorts by, named through t', () => {
        expect(sortOptions(t)).toEqual([
            { value: 'name', label: '[infra.sort_name]' }, { value: 'state', label: '[infra.sort_state]' },
            { value: 'cpu', label: '[infra.sort_cpu]' }, { value: 'mem', label: '[infra.sort_mem]' },
        ]);
    });
});

describe('the chart', () => {
    const spec = { series: [{ name: 'n', color: 'red', data: [0, 1, 2, 1, 0] }], max: 2, x: ['a', 'm', 'b'], fmt: (v: number) => `${v}u` };
    test('its place says why it is empty until there is something to draw', () => {
        const wait = chartHtml('c', [{ name: evil, color: 'red' }], '', false, 'soon');
        expect(wait).toContain('soon');
        expect(wait).not.toContain('data-chart');
        expect(wait).not.toContain(evil);
        expect(chartHtml('c', [], '', true, 'soon')).toContain('data-chart="c"');
    });
    test('draws nothing with fewer than two points', () => {
        expect(chartSvg('c', { ...spec, series: [{ name: 'n', color: 'red', data: [1] }] }, 600, 200)).toBe('');
    });
    test('has a line per series, what is written under it and the cursor', () => {
        const svg = chartSvg('c', { ...spec, series: [...spec.series, { name: 'o', color: 'blue', data: [1, 1, 1, 1, 1] }] }, 600, 200);
        expect(svg.match(/fill="none" stroke="(red|blue)"/g)?.length).toBe(2);
        for (const x of spec.x) expect(svg).toContain(`>${x}<`);
        expect(svg).toContain('class="cur"');
        expect(svg).not.toContain('NaN');
    });
    test('the cursor snaps to the nearest point and stays inside the drawing', () => {
        const left = chartLeft(spec);
        expect(chartIndexAt(spec, 600, 0)).toEqual({ index: 0, x: left });
        expect(chartIndexAt(spec, 600, 9999)).toEqual({ index: 4, x: 596 });
        expect(chartIndexAt(spec, 600, (left + 596) / 2 + 3)).toEqual({ index: 2, x: (left + 596) / 2 });
        expect(chartIndexAt({ ...spec, series: [] }, 600, 300)).toEqual({ index: 0, x: left });
    });
});

describe('an amount', () => {
    const of = (s: string) => `of ${s}`;
    test('is its number, with its unit in small; one written without a space is left whole', () => {
        expect(amount('2.1 GB')).toEqual({ value: '2.1', unit: 'GB' });
        expect(amount('99%')).toEqual({ value: '99%' });
        expect(amount('3 months 2 days')).toEqual({ value: '3 months 2 days' });
    });
    test('of a total says the unit once when it is the same, and both when it is not', () => {
        expect(amountOf('20 TB', '32 TB', of)).toEqual({ value: '20', unit: 'of 32 TB' });
        expect(amountOf('900 GB', '2 TB', of)).toEqual({ value: '900 GB', unit: 'of 2 TB' });
    });
});

describe('what needs a look', () => {
    test('nothing is said once, as good news', () => {
        const calm = attentionRowsHtml([], t);
        expect(calm).toContain('[infra.all_ok]');
        expect(calm).not.toContain('class="row"');
    });
});

describe('the end of the bar', () => {
    const hosts = (n: number) => ({ list: Array.from({ length: n }, (_, i) => ({ id: `h${i}`, name: `Host ${i}` })), chosen: 'all', label: 'l' });
    test('one host is nothing to choose; two are buttons, with the selector a phone uses; more are the selector alone', () => {
        const [one, two, three] = [1, 2, 3].map(n => actionsHtml({ hosts: hosts(n), refresh: 'r' }, t));
        expect(one).not.toContain('hp-host');
        expect(two).toContain('data-hostf="h1"');
        expect(two).toContain('id="hp-host" class="is-narrow"');
        expect(three).not.toContain('data-hostf');
        expect(three).toContain('<app-select id="hp-host">');
    });
    test('the services without a bookmark are offered only where the page asks for it, with their number when there are some', () => {
        expect(actionsHtml({ refresh: 'r' }, t)).not.toContain('hp-detect');
        expect(actionsHtml({ pending: 0, refresh: 'r' }, t)).not.toContain('class="pend"');
        expect(actionsHtml({ pending: 3, refresh: 'r' }, t)).toContain('<span class="pend">3</span>');
    });
});

describe('a button of the panel', () => {
    test('a square one keeps its name for the pointer and for screen readers', () => {
        const html = panelButtonHtml({ label: 'Clear', icon: 'trash', attrs: 'data-act="clear"', square: true, bad: true });
        expect(html).toContain('title="Clear" aria-label="Clear"');
        expect(html).not.toContain('<span>Clear</span>');
        expect(html).toContain('btn--bad');
    });
    test('one that is off cannot be pressed', () => {
        expect(panelButtonHtml({ label: 'a', icon: 'play', attrs: '', off: true })).toContain(' disabled');
    });
});

describe('the bookmark mark', () => {
    test('names the bookmark for the pointer and for screen readers; without one there is nothing', () => {
        const html = bookmarkMarkHtml('Plex', t);
        expect(html).toContain('title="[proxmox.bookmark]: Plex"');
        expect(html).toContain('aria-label="[proxmox.bookmark]: Plex"');
        expect(bookmarkMarkHtml('', t)).toBe('');
        expect(bookmarkMarkHtml(evil, t)).not.toContain('<img');
    });
});
