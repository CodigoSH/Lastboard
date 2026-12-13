import { describe, expect, test } from 'bun:test';
import type { Words } from '../service/serviceView.template';
import {
    drawsProcesses, hourChart, metricsOf, nameOf, telemetryHtml, telemetryShows, wanted,
    type HealthPoint, type Readings, type TelemetryConfig, type TelemetryFrame,
    needsHistory,
} from './telemetryView';

const words: Words = {
    t: (key, params) => (params ? `${key}${JSON.stringify(params)}` : key),
    num: (v, d = 0) => v.toFixed(d),
    clock: ms => `c${ms}`, day: ms => `d${ms}`, date: ms => `D${ms}`, span: s => `${Math.round(s)}s`,
};

const ALL: Readings = {
    cpu: 41.4, ram: 63, temp: 45, disk: 71, load: 0.84, net_rx: 2048, net_tx: 512, uptime: 900, host: 'nas',
    processes: [{ name: 'db', cpu: 18 }, { name: '<b>x', cpu: 2.25 }],
};
const THREE: Readings = { cpu: 41, ram: 63, temp: 45 };
const MIN = 60;
const points = (...cpu: (number | null)[]): HealthPoint[] => cpu.map((v, i) => [i * MIN, v, v, v]);
const GLANCES: TelemetryConfig = { source: 'glances', url: 'http://mon.lan:61208' };
const EVERY = { net: true, processes: true };

const draw = (w: number, h: number, c: TelemetryConfig = {}, r: Readings = ALL, f: Partial<TelemetryFrame> = {}, p?: HealthPoint[]) =>
    telemetryHtml(c, r, p ?? points(10, 20, 30), { w, h, imperial: false, ...f }, words);
const labels = (html: string) => [...html.matchAll(/class="kpi"[^>]*><i title="([^"]*)"/g)].map(m => m[1].split('.').pop());
const count = (html: string, what: string) => html.split(what).length - 1;

describe('what each size shows', () => {
    test('one row: a figure a column, so the tiles there were look as they did', () => {
        expect(labels(draw(3, 1))).toEqual(['cpu', 'ram', 'temp']);
        expect(labels(draw(2, 1, { metrics: ['ram', 'temp'] }))).toEqual(['ram', 'temp']);
        expect(labels(draw(1, 1, { metrics: ['temp'] }))).toEqual(['temp']);
        expect(draw(3, 1)).not.toContain('class="foot"');
        expect(draw(3, 1)).not.toContain('class="chart"');
    });
    test('two rows: the last hour and the foot', () => {
        const html = draw(3, 2, { show: EVERY });
        expect(labels(html)).toEqual(['cpu', 'ram', 'temp']);
        expect(html).toContain('widget.telemetry.last_hour');
        expect(html).not.toContain('class="lst"');
        expect(html).not.toContain('up_for');
    });
    test('from four by three: every figure there is room for, the programs and how long it has been up', () => {
        expect(labels(draw(6, 3))).toEqual(['cpu', 'ram', 'temp', 'disk', 'load']);
        const html = draw(7, 3, { show: EVERY });
        expect(labels(html)).toEqual(['cpu', 'ram', 'temp', 'disk', 'load', 'network', 'network']);
        expect(html).toContain('2.0<small>KB/s</small>');
        expect(html).toContain('class="cols"');
        expect(html).toContain('widget.telemetry.up_for{&quot;time&quot;:&quot;900s&quot;}');
    });
    test('what comes in is not shown without what goes out', () => {
        expect(labels(draw(6, 1, { show: EVERY }))).toEqual(['cpu', 'ram', 'temp', 'disk', 'load']);
    });
    test('a column alone keeps one figure and drops what does not fit beside the name', () => {
        const html = draw(1, 2);
        expect(labels(html)).toEqual(['cpu']);
        expect(html).not.toContain('monitorpage.every');
    });
});

describe('the figures', () => {
    test('the bars and the temperature change colour from the usual limits, as the settings say them', () => {
        const bar = (r: Partial<Readings>) => (draw(5, 2, {}, { ...THREE, ram: 50, ...r }).match(/class="bar (warn|bad)"/g) ?? []).join();
        expect(bar({ cpu: 59, ram: 59 })).toBe('');
        expect(bar({ cpu: 60 })).toContain('warn');
        expect(bar({ ram: 80 })).toContain('bad');
        expect(bar({ disk: 74 })).toBe('');
        expect(bar({ disk: 75 })).toContain('warn');
        expect(bar({ disk: 90 })).toContain('bad');
        expect(draw(3, 1, {}, { ...THREE, temp: 49 })).not.toContain('<b class="warn">');
        expect(draw(3, 1, {}, { ...THREE, temp: 50 })).toContain('<b class="warn">');
        expect(draw(3, 1, {}, { ...THREE, temp: 70 })).toContain('<b class="bad">');
    });
    test("the owner's limits colour the view as before too", () => {
        const c: TelemetryConfig = { look: { limits: { cpu: [10, 20], temp: [30, 40] } } };
        expect(draw(5, 2, c, { ...THREE, cpu: 15, ram: 50 })).toContain('class="bar warn"');
        expect(draw(3, 1, c, { ...THREE, temp: 41 })).toContain('<b class="bad">');
    });
    test('colour by value follows them too, not 70 and 90', () => {
        const told = { shape: { figures: '', chart: '', levels: true } } as Partial<TelemetryFrame>;
        expect(draw(5, 2, { look: { limits: { cpu: [10, 20] } } }, { ...THREE, cpu: 15, ram: 50 }, told)).toContain('class="bar warn"');
        // Those being tried in the settings, before they are saved.
        const trying = { shape: { figures: '', chart: '', levels: false, limits: { cpu: [10, 20] as const } } } as Partial<TelemetryFrame>;
        expect(draw(5, 2, {}, { ...THREE, cpu: 15, ram: 50 }, trying)).toContain('class="bar warn"');
        expect(draw(5, 2, {}, { ...THREE, cpu: 65, ram: 50 }, told)).toContain('class="bar warn"');
        expect(draw(5, 2, {}, { ...THREE, cpu: 55, ram: 50 }, told)).not.toContain('class="bar warn"');
    });
    test('degrees as the account reads them, judged in Celsius all the same', () => {
        const html = draw(3, 1, {}, { ...THREE, temp: 45 }, { imperial: true });
        expect(html).toContain('113<small>°F</small>');
        expect(html).not.toMatch(/class="(warn|bad)"/);
    });
    test('what the machine does not give has no place; the three there always were say why', () => {
        const html = draw(7, 3, { show: EVERY }, { cpu: 4, ram: null, temp: null });
        expect(labels(html)).toEqual(['cpu', 'ram', 'temp']);
        expect(html).toContain('title="widget.telemetry.remote.no_metric"');
        expect(html).toContain('title="widget.telemetry.remote.no_sensor"');
    });
    test('a widget that has none of the three chosen has them all', () => {
        expect(metricsOf({ metrics: [] })).toEqual(['cpu', 'ram', 'temp']);
        expect(metricsOf({ metrics: ['temp', 'nonsense', 'cpu'] })).toEqual(['cpu', 'temp']);
    });
});

describe('a machine that does not answer', () => {
    const down: Readings = { cpu: null, ram: null, temp: null, disk: null };
    test('dashes in the places there were, and the reason', () => {
        const html = draw(6, 3, GLANCES, down, { reason: 'why not' });
        expect(labels(html)).toEqual(['cpu', 'ram', 'temp', 'disk']);
        expect(html).toContain('dot bad');
        expect(html).toContain('mon.lan · why not');
        expect(draw(3, 1, GLANCES, down, { reason: 'why not' })).toContain('title="why not"');
    });
    test('is said though its owner wanted no foot', () => {
        expect(draw(3, 2, { show: { name: false } })).not.toContain('class="foot"');
        expect(draw(3, 2, { show: { name: false } }, down, { reason: 'why not' })).toContain('class="foot"');
    });
    test('one lost reading is a warning', () => {
        expect(draw(3, 2, GLANCES, THREE, { stale: true })).toContain('dot warn');
    });
});

describe('the last hour', () => {
    test('on an even scale that ends at the last point, with a gap where nobody read', () => {
        const chart = hourChart({}, [[0, 10, 1, 1], [60, 20, 1, 1], [240, 40, 1, 1]], false)!;
        const v = chart.series[0].points;
        expect(v).toHaveLength(61);
        expect(v.slice(-5)).toEqual([10, 20, null, null, 40]);
        expect(chart.times[60]).toBe(240_000);
        expect(chart.fit).toBe(false);
    });
    test('its end is empty while the machine is down', () => {
        expect(hourChart({}, points(10, 20, null), false)!.series[0].points.slice(-3)).toEqual([10, 20, null]);
    });
    test('follows the first figure shown', () => {
        const chart = hourChart({ metrics: ['temp'] }, [[0, 1, 2, 10], [60, 1, 2, 20]], true)!;
        expect(chart.series[0]).toMatchObject({ label: 'widget.telemetry.temp', unit: '°F' });
        expect(chart.series[0].points.slice(-2)).toEqual([50, 68]);
        expect(chart.fit).toBe(true);
        // Its red line in the degrees it is drawn in, by the limits its owner chose.
        expect(chart.limit).toEqual([122, 158]);
        expect(hourChart({ metrics: ['temp'], look: { limits: { temp: [50, 60] } } } as any, [[0, 1, 2, 10], [60, 1, 2, 20]], false)!.limit).toEqual([50, 60]);
        expect(hourChart({}, [[0, 10, 1, 1], [60, 20, 1, 1]], false)!.limit).toEqual([60, 80]);
    });
    test('says when it starts, and gives its place to the rest when it is off', () => {
        expect(draw(3, 2, {}, ALL, {}, points(10, null))).toContain('widget.telemetry.history_wait');
        expect(draw(3, 2, { show: { history: false } })).toContain('class="kpis mid"');
    });
});

describe('the programs', () => {
    test('are escaped, longest first against the busiest', () => {
        const html = draw(4, 3, { show: EVERY });
        expect(html).toContain('&lt;b&gt;x');
        expect(html).not.toContain('<b>x');
        expect(html).toContain('>18%</b>');
        expect(html).toContain('>2.3%</b>');
        expect(html).toContain('width:100.0%');
    });
    test('as many as fit whole', () => {
        const many = { ...ALL, processes: Array.from({ length: 8 }, (_, i) => ({ name: `p${i}`, cpu: 9 - i })) };
        expect(count(draw(6, 3, { show: EVERY }, many), '<li>')).toBe(6);
        expect(count(draw(6, 4, { show: EVERY }, many), '<li>')).toBe(8);
    });
    test('off until they are asked for, and only of what can list them', () => {
        expect(telemetryShows({}, 'processes')).toBe(false);
        const size = { w: 4, h: 3 };
        expect(drawsProcesses({ show: EVERY }, size)).toBe(true);
        expect(drawsProcesses({ ...GLANCES, show: EVERY }, size)).toBe(true);
        expect(drawsProcesses({ source: 'netdata', show: EVERY }, size)).toBe(false);
        expect(drawsProcesses({ show: EVERY }, { w: 3, h: 3 })).toBe(false);
    });
    test('a machine that does not list them says so', () => {
        expect(draw(4, 3, { show: EVERY }, { ...ALL, processes: null })).toContain('processes_none');
        expect(draw(4, 3, { show: EVERY }, { ...ALL, processes: undefined })).not.toContain('processes_none');
    });
});

describe('what another server is asked for', () => {
    test('only what this size of tile shows', () => {
        expect(wanted(GLANCES, { w: 3, h: 1 })).toBe('');
        expect(wanted(GLANCES, { w: 4, h: 1 })).toBe('disk,load');
        expect(wanted({ ...GLANCES, show: EVERY }, { w: 7, h: 3 })).toBe('disk,load,net,uptime,processes');
        expect(wanted({ ...GLANCES, show: { disk: false, load: false, name: false } }, { w: 7, h: 3 })).toBe('');
    });
});

describe('the foot', () => {
    test('names the machine: its own name, the host of its address, or that it is this one', () => {
        expect(nameOf({}, ALL, words)).toBe('nas');
        expect(nameOf({}, THREE, words)).toBe('widget.telemetry.remote.source_local');
        expect(nameOf({ ...GLANCES, url: 'http://u:p@mon.lan:1/x?key=1' }, THREE, words)).toBe('mon.lan');
        expect(nameOf({ source: 'custom', url: 'nonsense' }, THREE, words)).toBe('');
    });
    test('leads to the server\'s page, or says how often it is read', () => {
        expect(draw(3, 2, GLANCES)).toContain('href="http://mon.lan:61208/"');
        expect(draw(3, 2, GLANCES)).not.toContain('monitorpage.every');
        expect(draw(3, 2, { interval: 10000 })).toContain('monitorpage.every{&quot;time&quot;:&quot;10s&quot;}');
        expect(count(draw(3, 2, { source: 'custom', url: 'http://x/api', link: 'javascript:alert(1)' }), '<a ')).toBe(0);
    });
});

test('the last hour is asked for by the small line under each figure too, with the chart off or in a single row', () => {
    const off = { widgetId: 'telemetry', show: { history: false } } as TelemetryConfig;
    expect(needsHistory(off, { w: 3, h: 1 })).toBe(false);
    expect(needsHistory({ ...off, look: { figures: 'spark' } } as TelemetryConfig, { w: 3, h: 1 })).toBe(true);
    expect(needsHistory({ widgetId: 'telemetry' } as TelemetryConfig, { w: 3, h: 2 })).toBe(true);
});
