import { describe, expect, test } from 'bun:test';
import { infraHtml, infraShows, infraStored, infraTier, type InfraFrame, type InfraRow, type InfraSpec } from './infraView';

const row = (over: Partial<InfraRow> = {}): InfraRow => ({ sel: 'h/a', face: '', name: 'a', tone: 'g', said: 'up', values: ['1', '2', '3'].map(text => ({ text: `v${text}`, title: 't' })), actions: [], ...over });
const spec = (over: Partial<InfraSpec> = {}): InfraSpec => ({
    figures: ['cpu', 'ram', 'disk', 'run'].map(label => ({ label, value: '1', miniLast: label === 'disk' })),
    nodes: [{ name: 'pve', text: '5 %', pct: 5 }], rows: [row()], foot: { text: 'all up', tone: '' }, buttons: [], link: true, ...over,
});
const draw = (w: number, h: number, s: Partial<InfraSpec> = {}, f: Partial<InfraFrame> = {}) => infraHtml(spec(s), { w, h, open: null, busy: null, t: k => k, ...f });
const count = (html: string, what: string) => html.split(what).length - 1;

const BUTTONS = [
    { id: 'start', label: 'Start', on: [{ sel: 'h/x', name: 'x' }] },
    { id: 'stop', label: 'Stop', on: [{ sel: 'h/a', name: 'a' }, { sel: 'h/b', name: 'b' }] },
];

describe('how much of it a tile draws', () => {
    test('the size decides', () => {
        expect([infraTier(6, 1), infraTier(3, 3), infraTier(4, 2), infraTier(4, 3)]).toEqual(['mini', 'mid', 'mid', 'full']);
    });
    test('one row high it is figures and nothing else, and the disk gives its place', () => {
        const html = draw(3, 1);
        expect([...html.matchAll(/<i>(\w+)<\/i>/g)].map(m => m[1])).toEqual(['cpu', 'ram', 'run']);
        expect(html).not.toContain('class="rows"');
        expect(html).not.toContain('class="foot"');
    });
    test('a row has the readings it has room for', () => {
        expect([1, 2, 3, 5].map(w => count(draw(w, 2), 'class="v"'))).toEqual([0, 1, 2, 3]);
    });
    test('the nodes take the place of the figures only where there is room for both columns', () => {
        expect(draw(4, 3)).toContain('class="kpis');
        expect(draw(5, 3)).toContain('pve');
        expect(draw(5, 3)).not.toContain('class="kpis');
        expect(draw(5, 3, { nodes: [] })).toContain('class="kpis');
    });
    test('no foot when it has nothing to say, to do or to open', () => {
        expect(draw(3, 2, { foot: null, link: false })).not.toContain('class="foot"');
    });
    test('a state is said instead of everything', () => {
        const html = draw(6, 3, { state: 'Loading' });
        expect(html).toContain('Loading');
        expect(html).not.toContain('class="foot"');
    });
});

describe('how full something is', () => {
    test('a figure and a node turn amber at 80 and red at 90, as the meters of the pages do', () => {
        const figure = (pct: number) => draw(3, 2, { figures: [{ label: 'cpu', key: 'cpu', value: `${pct}`, unit: '%', pct }] });
        expect([79, 80, 90].map(p => figure(p).match(/class="bar ?(\w*)"/)?.[1])).toEqual(['', 'warn', 'bad']);
        // One with no limits to change is coloured the same.
        const plain = (pct: number) => draw(3, 2, { figures: [{ label: 'cpu', value: `${pct}`, unit: '%', pct }] });
        expect([79, 80, 90].map(p => plain(p).match(/class="bar ?(\w*)"/)?.[1])).toEqual(['', 'warn', 'bad']);
        // The limits its owner may change start from the same two.
        expect(figure(50)).toContain('&quot;d&quot;:[80,90]');
        const node = (pct: number) => draw(5, 3, { nodes: [{ name: 'pve', text: `${pct} %`, pct }] });
        expect(node(79)).toContain('var(--accent)');
        expect(node(80)).toContain('var(--warn)');
        expect(node(90)).toContain('var(--danger)');
    });
});

describe('its buttons', () => {
    test('none in a narrow tile, only start in a middling one, all in a big one', () => {
        const ids = (w: number, h: number) => [...draw(w, h, { buttons: BUTTONS }).matchAll(/data-(?:do|menu)="(\w+)"/g)].map(m => m[1]);
        expect(ids(2, 2)).toEqual([]);
        expect(ids(3, 2)).toEqual(['start']);
        expect(ids(4, 3)).toEqual(['start', 'stop']);
    });
    test('one with a single thing to act on acts; one with several opens their list', () => {
        const html = draw(4, 3, { buttons: BUTTONS });
        expect(html).toContain('data-do="start" data-on="h/x"');
        expect(html).toContain('data-menu="stop"');
        expect(html).not.toContain('class="menu"');
        expect(draw(4, 3, { buttons: BUTTONS }, { open: 'stop' })).toContain('data-do="stop" data-on="h/b"');
    });
    test('one with nothing to act on is not drawn', () => {
        expect(draw(4, 3, { buttons: [{ id: 'start', label: 'Start', on: [] }] })).not.toContain('Start');
    });
    test('what a row offers itself is not offered again in the foot', () => {
        const rows = [row({ actions: [{ id: 'start', label: 'Start', icon: 'play' }] })];
        expect(count(draw(4, 3, { rows, buttons: BUTTONS }), 'data-do="start"')).toBe(1);
        expect(draw(3, 2, { rows, buttons: BUTTONS })).toContain('data-on="h/x"');
    });
    test('while one thing is being done nothing else can be, and the list closes', () => {
        const html = draw(4, 3, { buttons: BUTTONS }, { open: 'stop', busy: { action: 'stop', sel: 'h/b' } });
        expect(html).not.toContain('class="menu"');
        expect(count(html, ' disabled')).toBe(2);
        expect(count(html, 'class="spin"')).toBe(1);
    });
});

test('nothing a host or a person wrote reaches the page as markup', () => {
    const x = '"><img src=x onerror=1>';
    const html = draw(6, 3, {
        figures: [{ label: x, value: x, unit: x, title: x }], nodes: [{ name: x, text: x, pct: 1 }], foot: { text: x, tone: 'warn' },
        rows: [row({ sel: x, face: x, name: x, before: x, after: x, said: x, values: [{ text: x, title: x, tag: x }], actions: [{ id: x, label: x, icon: 'play' }] }), row({ note: x })],
        buttons: [{ id: 'm', label: x, on: [{ sel: x, name: x }, { sel: x, name: x }] }],
    }, { open: 'm' }) + draw(4, 2, { figures: [{ label: x, value: x, unit: x, title: x }] }) + draw(4, 2, { state: x });
    expect(html).not.toContain('<img src=x');
});

describe('what is on when nobody has said', () => {
    const off = ['images'];
    test('everything but what has to be asked for', () => {
        expect([infraShows({}, 'cpu', off, false), infraShows({}, 'images', off, false), infraShows({ show: { images: true, cpu: false } }, 'images', off, false)]).toEqual([true, false, true]);
    });
    test('the stopped ones first, unless they were put in an order', () => {
        expect([infraShows({}, 'stopped_first', off, false), infraShows({}, 'stopped_first', off, true)]).toEqual([true, false]);
    });
    test('the switches there were before are still read: one for the totals, one per reading for both', () => {
        const s = { showNode: false, metrics: { mem: false } };
        expect(['cpu', 'row_cpu', 'row_mem'].map(p => infraShows(s, p, off, false))).toEqual([false, true, false]);
        expect(infraShows({ ...s, show: { cpu: true } }, 'cpu', off, false)).toBe(true);
    });
    test('only what differs is kept', () => {
        expect(infraStored({ cpu: true, images: false, stopped_first: true }, off, false)).toBeUndefined();
        expect(infraStored({ cpu: false, images: true, stopped_first: true }, off, true)).toEqual({ cpu: false, images: true, stopped_first: true });
    });
});

describe('the views', () => {
    const shape = (view: string) => ({ figures: '' as const, chart: '' as const, levels: false, view });

    test('with bars gives each row its share, coloured by how full, in the place of one reading', () => {
        const rows = [row({ bar: { pct: 95, title: 'RAM: 95 %' } }), row({ sel: 'h/b', name: 'b' })];
        const html = draw(5, 3, { rows }, { shape: shape('bars') });
        expect(html).toContain('<span class="rb" title="RAM: 95 %"><i style="width:95.0%;--c:var(--danger)"></i></span>');
        expect(html).toContain('<span class="rb"></span>');
        expect(count(html, 'class="v"')).toBe(count(draw(5, 3, { rows }), 'class="v"') - 2);
    });

    test('as a grid has a cell a row, and what the rows would do is done from the foot', () => {
        const rows = [row({ actions: [{ id: 'stop', label: 'Stop', icon: 'stop' }] }), row({ sel: 'h/b', name: 'b', tone: 'r' })];
        const html = draw(5, 3, { rows, buttons: BUTTONS }, { shape: shape('grid') });
        expect(html).toContain('data-menu="stop"');
        expect(draw(5, 3, { rows, buttons: BUTTONS })).not.toContain('data-menu="stop"');
        expect([...html.matchAll(/class="cell (\w)" data-sel="([^"]+)"/g)].map(m => m[1] + m[2])).toEqual(['gh/a', 'rh/b']);
        expect(html).not.toContain('data-act="stop"');
        expect(html).toContain('data-views="bars grid"');
    });
});

test('every column of readings is as wide as its longest one, so the bars of all the rows are as long', () => {
    const reading = (text: string, tag?: string) => ({ text, title: 't', tag });
    const rows = [row({ values: [reading('3 %'), reading('512 MB')] }), row({ sel: 'h/b', values: [reading('100 %'), reading('1,023 MB', 'mem')] })];
    const cols = [...draw(5, 3, { rows }).matchAll(/style="--col:(\d+)ch">/g)].map(m => m[1]);
    expect(cols).toEqual(['5', '12', '5', '12']);
});
