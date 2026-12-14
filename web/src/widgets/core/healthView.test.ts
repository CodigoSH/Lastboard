import { describe, expect, test } from 'bun:test';
import type { Words } from '../service/serviceView.template';
import {
    across, drawnView, healthHtml, hostWants, minutes, netChart, panelChart, viewChart, viewNeedsHistory, viewsFor, viewWants,
} from './healthView';
import type { HealthPoint, Readings, TelemetryConfig, TelemetryFrame } from './telemetryView';

const words: Words = {
    t: (key, params) => (params ? `${key}${JSON.stringify(params)}` : key),
    num: (v, d = 0) => v.toFixed(d),
    clock: ms => `c${ms}`, day: ms => `d${ms}`, date: ms => `D${ms}`, span: s => `${Math.round(s)}s`,
};

const view = (v: string, more: TelemetryConfig = {}): TelemetryConfig => ({ widgetId: 'telemetry', look: { view: v }, ...more } as TelemetryConfig);
const frame = (w: number, h: number, f: Partial<TelemetryFrame> = {}): TelemetryFrame => ({ w, h, imperial: false, ...f });
const ALL: Readings = { cpu: 41.4, ram: 63, temp: 45, disk: 71, load: 0.84, net_rx: 2048, net_tx: 512, uptime: 900, host: 'nas' };
const hour = (n: number): HealthPoint[] => Array.from({ length: n }, (_, i) => [i * 60, 10 + i, 20 + i, 40, 1000 * i, 100 * i]);
const draw = (c: TelemetryConfig, w: number, h: number, r: Readings = ALL, p?: HealthPoint[], f: Partial<TelemetryFrame> = {}) =>
    healthHtml(c, r, p ?? hour(5), frame(w, h, f), words) ?? '';

describe('which view is drawn', () => {
    test('a widget nobody chose a view for is the panel: the new look reaches the widgets there were', () => {
        expect(drawnView({}, 3)).toBe('panel');
        expect(drawnView(view(''), 3)).toBe('panel');
        expect(draw({}, 4, 3)).toContain('v-panel');
    });
    test('a widget saved with a view that is gone is the panel', () => {
        expect(drawnView(view('classic'), 3)).toBe('panel');
        expect(draw(view('classic'), 4, 3)).toContain('v-panel');
    });
    test('a view the tile cannot have is the panel, and an unknown one too', () => {
        expect(drawnView(view('cores', { source: 'custom' }), 3)).toBe('panel');
        expect(drawnView(view('disks'), 1)).toBe('panel');
        expect(drawnView(view('nonsense'), 3)).toBe('panel');
        expect(drawnView(view('net'), 3)).toBe('net');
        expect(drawnView(view('panel'), 3, 'rings')).toBe('rings');
    });
    test('the views offered: all for a server that gives them, fewer by hand, two in one row', () => {
        expect(viewsFor({}, 3)).toEqual(['panel', 'rings', 'cores', 'disks', 'net']);
        expect(viewsFor({ source: 'custom' }, 3)).toEqual(['panel', 'rings']);
        expect(viewsFor({}, 1)).toEqual(['panel']);
        expect(draw(view('rings', { source: 'custom' }), 4, 3)).toContain('data-views="panel rings"');
    });
    test('one row high every view is a row of figures', () => {
        for (const v of ['panel', 'rings', 'cores', 'disks', 'net']) expect(draw(view(v), 3, 1)).toContain('v-row');
    });
});

describe('what each view asks for', () => {
    test('this server: each core, or every disk, and only for their views', () => {
        expect(hostWants(view('cores'), { w: 4, h: 3 })).toBe('cores');
        expect(hostWants(view('disks'), { w: 4, h: 3 })).toBe('disks');
        expect(hostWants(view('panel'), { w: 4, h: 3 })).toBe('');
        expect(hostWants(view('cores'), { w: 4, h: 1 })).toBe('');
    });
    test('another server: what the view draws', () => {
        expect(viewWants(view('cores'), { w: 4, h: 3 })).toContain('cores');
        expect(viewWants(view('disks'), { w: 4, h: 3 })).toContain('disks');
        expect(viewWants(view('net'), { w: 4, h: 3 })).toContain('net');
        expect(viewWants(view('panel'), { w: 4, h: 3 })).not.toContain('cores');
    });
    test('the last hour, for the panel and the network', () => {
        expect(viewNeedsHistory(view('panel'), { w: 4, h: 3 })).toBe(true);
        expect(viewNeedsHistory(view('net'), { w: 4, h: 3 })).toBe(true);
        expect(viewNeedsHistory(view('rings'), { w: 4, h: 3 })).toBe(false);
        expect(viewNeedsHistory(view('cores'), { w: 4, h: 3 })).toBe(false);
    });
    test('last hour off, the panel neither asks for it nor draws its small lines', () => {
        const off = view('panel', { show: { history: false } });
        expect(viewNeedsHistory(off, { w: 4, h: 3 })).toBe(false);
        expect(draw(off, 4, 3)).not.toContain('<svg class="spk"');
        expect(draw(view('panel'), 4, 3)).toContain('<svg class="spk"');
    });
});

describe('the charts', () => {
    test('a minute nobody read is a gap, and the last reading is the last minute', () => {
        const at = minutes([[0, 5, 0, 0], [120, 7, 0, 0]], 1);
        expect(at.length).toBe(61);
        expect(at[60]).toBe(7);
        expect(at[59]).toBeNull();
        expect(at[58]).toBe(5);
        expect(minutes(undefined, 1)).toEqual([]);
    });
    test('the panel draws a line for each figure chosen of CPU, RAM and TEMP, the temperature in its unit', () => {
        const chart = panelChart({ metrics: ['cpu', 'temp'] }, hour(5), true)!;
        expect(chart.series.map(s => s.tone)).toEqual(['cpu', 'temp']);
        expect(chart.series[1].unit).toBe('°F');
        expect(chart.series[1].points.at(-1)).toBe(104);
        expect(panelChart({}, hour(1), false)).toBeNull();
    });
    test('the network chart is in the unit of its busiest minute', () => {
        const chart = netChart([[0, 1, 1, 1, 2048, 1024], [60, 1, 1, 1, 4096, 0]], words)!;
        expect(chart.series.map(s => s.tone)).toEqual(['rx', 'tx']);
        expect(chart.series[0].unit).toBe('KB/s');
        expect(chart.series[0].points.at(-1)).toBe(4);
        expect(chart.series[1].points.at(-2)).toBe(1);
        // A server whose network was never read draws none.
        expect(netChart([[0, 1, 1, 1], [60, 1, 1, 1]], words)).toBeNull();
    });
    test('the chart the pointer reads is the one drawn', () => {
        expect(viewChart(view('panel'), hour(5), { w: 4, h: 3, imperial: false }, words)?.key).toBe('history');
        expect(viewChart(view('net'), hour(5), { w: 4, h: 3, imperial: false }, words)?.key).toBe('net');
        expect(viewChart(view('rings'), hour(5), { w: 4, h: 3, imperial: false }, words)).toBeNull();
        expect(viewChart(view('panel'), hour(5), { w: 3, h: 1, imperial: false }, words)).toBeNull();
        expect(viewChart(view('panel', { show: { history: false } }), hour(5), { w: 4, h: 3, imperial: false }, words)).toBeNull();
    });
});

describe('what each view draws', () => {
    test("a figure past its owner's limits is coloured, in every view", () => {
        expect(draw({ widgetId: 'telemetry', look: { view: 'panel', limits: { cpu: [10, 40] } } }, 4, 3)).toContain('style="color:var(--danger)"');
        expect(draw(view('panel'), 4, 3)).not.toContain('style="color:var(--danger)"');
        expect(draw({ widgetId: 'telemetry', look: { view: 'rings', limits: { ram: [10, 20] } } }, 4, 3)).toContain('var(--danger)');
    });
    test('the dashed red line has its band on the side that is too much, falling too', () => {
        const band = (limits: object) => draw({ widgetId: 'telemetry', look: { view: 'panel', limits } }, 4, 3).match(/<rect class="hot" x="0" y="([\d.]+)"/)?.[1];
        expect(band({ cpu: [60, 80] })).toBe('0.0');
        expect(Number(band({ cpu: [80, 40] }))).toBeGreaterThan(0);
    });
    test('cores: a bar each, said by its number, in rows as even as they can be', () => {
        const html = draw(view('cores'), 4, 3, { ...ALL, cores: [5, 95, 50], loads: [1, 2, 3] });
        expect(html.split('class="core"').length - 1).toBe(3);
        expect(html).toContain('core_n{&quot;n&quot;:&quot;2&quot;}: 95%" style="--v:95%;--k:var(--danger)"');
        expect(html).toContain('cores_count{&quot;count&quot;:&quot;3&quot;}');
        expect(html).toContain('3.00');
        expect(across(16)).toBe(16);
        expect(across(20)).toBe(10);
        expect(across(33)).toBe(11);
    });
    test('cores: none to read is said, and not taken for still reading', () => {
        expect(draw(view('cores'), 4, 3, { ...ALL, cores: null })).toContain('widget.telemetry.cores_none');
        expect(draw(view('cores'), 4, 3, ALL)).toContain('widget.telemetry.reading');
    });
    test('disks: as many as the height has room for, and how many more there are', () => {
        const disk = (i: number) => ({ mount: `/d${i}`, device: `/dev/sd${i}`, used: 1, size: 2, pct: 50 });
        const list = Array.from({ length: 5 }, (_, i) => disk(i));
        const two = draw(view('disks'), 4, 2, { ...ALL, disks: list });
        expect(two.split('class="dk"').length - 1).toBe(2);
        expect(two).toContain('disks_more{&quot;count&quot;:&quot;3&quot;}');
        expect(draw(view('disks'), 4, 3, { ...ALL, disks: list }).split('class="dk"').length - 1).toBe(4);
        expect(draw(view('disks'), 4, 4, { ...ALL, disks: list })).not.toContain('disks_more');
        expect(draw(view('disks'), 4, 3, { ...ALL, disks: [] })).toContain('widget.telemetry.disks_none');
    });
    test('a mount point is escaped', () => {
        const html = draw(view('disks'), 4, 3, { ...ALL, disks: [{ mount: '/mnt/<b>x', used: 1, size: 2, pct: 1 }] });
        expect(html).not.toContain('<b>x');
        expect(html).toContain('&lt;b&gt;x');
    });
    test('network: what comes in and goes out, with the highest of the hour', () => {
        const html = draw(view('net'), 4, 3);
        expect(html).toContain('widget.telemetry.net_in');
        expect(html).toContain('widget.telemetry.peak');
        expect(draw(view('net'), 4, 3, ALL, hour(1))).toContain('widget.telemetry.history_wait');
    });
});

const shaped = (figures: string, more: Record<string, unknown> = {}) => ({ shape: { figures, chart: '', levels: false, ...more } }) as Partial<TelemetryFrame>;
const count = (html: string, what: string | RegExp) => html.split(what).length - 1;
const EVERY = { show: { net: true, processes: true } } as TelemetryConfig;
const BUSY: Readings = { ...ALL, processes: [{ name: 'db', cpu: 18 }], cores: [10, 95], disks: [{ mount: '/', pct: 82, used: 82e9, size: 100e9 }] };

describe('the figures in the shape its owner chose', () => {
    test('each view says which it takes, its own first, and that it bends its lines and marks its red by itself', () => {
        const shapes = (v: string, w = 4, h = 3) => /data-shapes="([^"]*)" data-own-smooth data-own-threshold/.exec(draw(view(v), w, h))![1];
        expect(shapes('panel')).toBe('spark number bar ring gauge');
        expect(shapes('rings')).toBe('gauge ring number bar spark');
        expect(shapes('cores')).toBe('bar ring gauge number');
        expect(shapes('disks')).toBe('bar ring gauge number');
        expect(shapes('net')).toBe('number spark');
        expect(shapes('rings', 3, 1)).toBe('spark number bar ring gauge');
    });
    test('the panel and the single row: bars, rings, gauges and bare numbers, each in its colour', () => {
        for (const [w, h] of [[4, 3], [3, 1]]) {
            const own = draw(view('panel'), w, h, BUSY);
            expect(own).toContain('class="mc"');
            expect(own).not.toContain('class="kpi');
            const bars = draw(view('panel'), w, h, BUSY, undefined, shaped('bar'));
            expect(bars).toContain('class="kpis hk');
            expect(bars).not.toContain('class="mc"');
            expect(bars).toContain('style="--accent:var(--series-3)"');
            expect(count(bars, 'class="bar')).toBe(h > 1 ? 4 : 3);
            expect(draw(view('panel'), w, h, BUSY, undefined, shaped('ring'))).toContain('class="ring');
            expect(draw(view('panel'), w, h, BUSY, undefined, shaped('gauge'))).toContain('class="meter');
            expect(draw(view('panel'), w, h, BUSY, undefined, shaped('number'))).not.toMatch(/class="(bar|ring|meter)/);
        }
    });
    test('rings: whole circles, or the three as numbers, bars or small lines', () => {
        const dash = (html: string) => Number(/class="tr" [^>]*stroke-dasharray="([\d.]+)/.exec(html)![1]);
        expect(dash(draw(view('rings'), 4, 3, ALL, undefined, shaped('ring')))).toBeCloseTo(2 * Math.PI * 42, 0);
        expect(dash(draw(view('rings'), 4, 3, ALL, undefined, shaped('gauge')))).toBeCloseTo(2 * Math.PI * 42 * 0.75, 0);
        const bars = draw(view('rings'), 4, 3, ALL, undefined, shaped('bar'));
        expect(bars).toContain('class="big"');
        expect(bars).not.toContain('class="gauges"');
        expect(draw(view('rings'), 4, 3, ALL, undefined, shaped('spark'))).toContain('<svg class="spk"');
        expect(viewNeedsHistory(view('rings', { look: { view: 'rings', figures: 'spark' } } as any), { w: 4, h: 3 })).toBe(true);
    });
    test('cores and disks: each one as a ring, a gauge or a number', () => {
        const cores = (kind: string) => draw(view('cores'), 4, 3, BUSY, undefined, shaped(kind));
        expect(count(cores(''), '<i></i></div>')).toBe(2);
        expect(count(cores('ring'), 'class="ring')).toBe(2);
        expect(count(cores('gauge'), 'class="meter')).toBe(2);
        expect(cores('gauge')).toContain('class="meter bad"');
        expect(cores('number')).toContain('<b style="color:var(--danger)" dir="ltr">95%</b>');
        expect(cores('ring')).toContain('cores round');
        // A cell is not called as the dial of the Rings is, whose size it would take.
        expect(cores('gauge')).toContain('class="core as-gauge"');
        const many = { ...BUSY, cores: Array.from({ length: 20 }, () => 5) };
        expect(draw(view('cores'), 2, 2, many, undefined, shaped('ring'))).not.toContain('class="ring');
        expect(draw(view('cores'), 4, 3, many, undefined, shaped('ring'))).toContain('class="ring');
        const disks = (kind: string) => draw(view('disks'), 4, 3, BUSY, undefined, shaped(kind));
        expect(disks('')).toContain('class="lbar"');
        for (const kind of ['ring', 'gauge', 'number']) expect(disks(kind)).not.toContain('class="lbar"');
        expect(disks('ring')).toContain('class="ring warn"');
        expect(disks('gauge')).toContain('class="meter warn"');
    });
    test('the network: its two figures with their own small lines', () => {
        expect(count(draw(view('net'), 4, 3, ALL, undefined, shaped('spark')), '<svg class="spk"')).toBe(2);
        expect(draw(view('net'), 4, 3)).not.toContain('<svg class="spk"');
    });
    test('a shape a view cannot draw leaves its own', () => {
        expect(draw(view('cores'), 4, 3, BUSY, undefined, shaped('spark'))).toBe(draw(view('cores'), 4, 3, BUSY));
    });
});

describe('the chart in the shape its owner chose', () => {
    test('its own lines, smooth and with its red line, until told otherwise', () => {
        const own = draw(view('panel'), 4, 3);
        expect(own).toContain('data-own="line" data-limit');
        expect(own).toContain('class="thr"');
        expect(own).toMatch(/class="draw"[^>]*d="M[^"]*C/);
        const off = draw(view('panel'), 4, 3, ALL, undefined, shaped('', { smooth: 'off', threshold: 'off' }));
        expect(off).not.toContain('class="thr"');
        expect(off).not.toMatch(/d="M[^"]*C/);
    });
    test('bars, areas, steps, dots and heat are drawn as every widget draws them', () => {
        for (const chart of ['bars', 'area', 'steps', 'dots', 'heat']) {
            const html = draw(view('panel'), 4, 3, ALL, undefined, shaped('', { chart }));
            expect(html).toContain('class="plot"');
            expect(html).not.toContain('class="mchart"');
        }
        expect(draw(view('net'), 4, 3, ALL, undefined, shaped('', { chart: 'bars' }))).not.toContain('class="mchart"');
    });
    test('the highest and the lowest, when asked', () => {
        expect(draw(view('panel'), 4, 3)).not.toContain('class="ext ');
        const html = draw(view('panel'), 4, 3, ALL, undefined, shaped('', { extremes: true }));
        expect(html).toContain('class="ext hi');
        expect(html).toContain('>14 %</b>');
        expect(html).toContain('>10 %</b>');
    });
});

describe('the panel carries what the widget showed before', () => {
    test('the network among its figures, never half of it', () => {
        expect(draw(view('panel', EVERY), 7, 3)).toContain('↑ widget.telemetry.network');
        const five = draw(view('panel', { show: { net: true, disk: true, load: true } }), 5, 3);
        expect(five).not.toContain('widget.telemetry.network');
        expect(draw(view('panel', { show: { net: true, load: false } }), 5, 3)).not.toContain('widget.telemetry.network');
    });
    test('the load too, once there is a column for it, and then not again in the foot', () => {
        const wide = draw(view('panel'), 5, 3);
        expect(wide).toContain('title="widget.telemetry.load"');
        expect(wide).toContain('>0.84</bdi>');
        expect(wide).not.toContain('widget.telemetry.load 0.84');
        const narrow = draw(view('panel'), 4, 3);
        expect(narrow).not.toContain('title="widget.telemetry.load"');
        expect(narrow).toContain('widget.telemetry.load 0.84');
        expect(draw(view('panel', { show: { load: false } }), 5, 3)).not.toContain('title="widget.telemetry.load"');
    });
    test('one row as wide as they need: every figure there was', () => {
        const html = draw(view('panel', EVERY), 7, 1);
        for (const label of ['server_info.disk', 'widget.telemetry.load', '↑ widget.telemetry.network']) expect(html).toContain(`title="${label}"`);
    });
    test('another server is asked for what a single row shows', () => {
        expect(viewWants(view('panel', { source: 'glances' }), { w: 5, h: 1 })).toEqual(['uptime', 'disk', 'load']);
        expect(viewWants(view('panel', { source: 'glances', ...EVERY }), { w: 7, h: 1 })).toEqual(['uptime', 'disk', 'load', 'net']);
        expect(viewWants(view('panel', { source: 'glances' }), { w: 3, h: 1 })).toEqual(['uptime']);
        expect(viewWants(view('panel', { source: 'glances', show: { name: false } }), { w: 3, h: 1 })).toEqual([]);
    });
    test('one row has the foot too, unless its owner wanted none', () => {
        expect(draw(view('panel'), 3, 1)).toContain('class="foot"');
        expect(draw(view('panel', { show: { name: false } }), 3, 1)).not.toContain('class="foot"');
    });
    test('the list of programs beside the chart, on a tile with room for it', () => {
        const html = draw(view('panel', EVERY), 5, 3, BUSY);
        expect(html).toContain('class="cols"');
        expect(html).toContain('class="lst"');
        expect(draw(view('panel', EVERY), 3, 3, BUSY)).not.toContain('class="lst"');
        expect(draw(view('panel'), 5, 3, BUSY)).not.toContain('class="lst"');
        expect(draw(view('rings', EVERY), 5, 3, BUSY)).not.toContain('class="lst"');
    });
    test('and it asks for both', () => {
        const wants = viewWants(view('panel', { source: 'glances', ...EVERY }), { w: 5, h: 3 });
        expect(wants).toContain('net');
        expect(wants).toContain('processes');
        expect(viewWants(view('panel', { source: 'glances' }), { w: 5, h: 3 })).not.toContain('processes');
    });
});
