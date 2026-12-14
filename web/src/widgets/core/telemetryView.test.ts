import { describe, expect, test } from 'bun:test';
import type { Words } from '../service/serviceView.template';
import {
    drawsProcesses, metricsOf, nameOf, processesHtml, telemetryShows, type Readings, type TelemetryConfig,
} from './telemetryView';

const ALL: Readings = {
    cpu: 41.4, ram: 63, temp: 45, disk: 71, load: 0.84, net_rx: 2048, net_tx: 512, uptime: 900, host: 'nas',
    processes: [{ name: 'db', cpu: 18 }, { name: '<b>x', cpu: 2.25 }],
};
const THREE: Readings = { cpu: 41, ram: 63, temp: 45 };
const words: Words = {
    t: key => key, num: (v, d = 0) => v.toFixed(d),
    clock: ms => `c${ms}`, day: ms => `d${ms}`, date: ms => `D${ms}`, span: s => `${Math.round(s)}s`,
};
const GLANCES: TelemetryConfig = { source: 'glances', url: 'http://mon.lan:61208' };
const EVERY = { net: true, processes: true };
const count = (html: string, what: string) => html.split(what).length - 1;

test('a widget that has none of the three chosen has them all', () => {
    expect(metricsOf({ metrics: [] })).toEqual(['cpu', 'ram', 'temp']);
    expect(metricsOf({ metrics: ['temp', 'nonsense', 'cpu'] })).toEqual(['cpu', 'temp']);
});

describe('the programs', () => {
    const list = (h: number, l = ALL.processes) => processesHtml(l, h, words);
    test('are escaped, longest first against the busiest', () => {
        const html = list(3);
        expect(html).toContain('&lt;b&gt;x');
        expect(html).not.toContain('<b>x');
        expect(html).toContain('>18%</b>');
        expect(html).toContain('>2.3%</b>');
        expect(html).toContain('width:100.0%');
    });
    test('as many as fit whole', () => {
        const many = Array.from({ length: 8 }, (_, i) => ({ name: `p${i}`, cpu: 9 - i }));
        expect(count(list(3, many), '<li>')).toBe(6);
        expect(count(list(4, many), '<li>')).toBe(8);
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
        expect(processesHtml(null, 3, words)).toContain('processes_none');
        expect(processesHtml(undefined, 3, words)).not.toContain('processes_none');
    });
});

describe('the foot', () => {
    test('names the machine: its own name, the host of its address, or that it is this one', () => {
        expect(nameOf({}, ALL, words)).toBe('nas');
        expect(nameOf({}, THREE, words)).toBe('widget.telemetry.remote.source_local');
        expect(nameOf({ ...GLANCES, url: 'http://u:p@mon.lan:1/x?key=1' }, THREE, words)).toBe('mon.lan');
        expect(nameOf({ source: 'custom', url: 'nonsense' }, THREE, words)).toBe('');
    });
});
