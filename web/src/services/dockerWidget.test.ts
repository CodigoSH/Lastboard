import { describe, expect, test } from 'bun:test';
import { dockerEntries, dockerSpec, splitUnit, type DockerWidgetInput, type WHost } from './dockerWidget';
import type { DockerContainer, DockerHost } from './dockerShared';

const host = (id = 'h1', name = 'Home'): DockerHost => ({ id, name, type: 'local', enabled: true } as unknown as DockerHost);
const ctr = (over: Partial<DockerContainer> & { Name: string }): DockerContainer => ({ ID: `id-${over.Name.slice(1)}`, Image: 'img:1', Status: 'running', State: 'running', Created: 0, Ports: [], ...over } as DockerContainer);
const off = (name: string) => ctr({ Name: name, Status: 'exited', State: 'exited' });
const hostRows = (containers: DockerContainer[], over: Partial<WHost> = {}): WHost => ({ host: host(), containers, failed: false, everLoaded: true, ...over });
const stat = (cpu: number, mem: number, used = 100) => ({ CPUPercent: cpu, MemPercent: mem, MemUsed: used, MemLimit: 1000 });
const input = (hosts: WHost[], over: Partial<DockerWidgetInput> = {}): DockerWidgetInput => ({
    hosts, stats: {}, sizes: {}, images: null, settings: {}, canAct: true, faceOf: () => '', linkOf: () => '', stoppedFor: () => undefined,
    t: (k, p) => (p ? `[${k} ${Object.values(p).join()}]` : `[${k}]`), num: n => String(n), bytes: n => `${n} B`, ...over,
});
const labels = (i: DockerWidgetInput) => dockerSpec(i).figures.map(f => f.label);

describe('the rows of the Docker widget', () => {
    test('a running container has its CPU and the memory it uses', () => {
        const row = dockerSpec(input([hostRows([ctr({ Name: '/plex' })])], { stats: { 'id-plex': stat(12.3, 40, 512) } })).rows![0]!;
        expect(row.values.map(v => v.text)).toEqual(['12.3 %', '512 B']);
        expect([row.sel, row.name, row.tone]).toEqual(['h1/plex', 'plex', 'g']);
    });
    test('one the host has said nothing of yet has dashes, not zeros', () => {
        expect(dockerSpec(input([hostRows([ctr({ Name: '/a' })])])).rows![0]!.values.map(v => v.text)).toEqual(['—', '—']);
    });
    test('memory is red only near its limit', () => {
        const bad = (pct: number) => dockerSpec(input([hostRows([ctr({ Name: '/a' })])], { stats: { 'id-a': stat(1, pct) } })).rows![0]!.values[1]!.bad;
        expect([bad(89), bad(90)]).toEqual([false, true]);
    });
    test('what needs attention comes first, then what is stopped, until somebody arranges them', () => {
        const sick = ctr({ Name: '/c', Health: 'unhealthy' } as Partial<DockerContainer> & { Name: string });
        const all = [hostRows([ctr({ Name: '/a' }), off('/b'), sick])];
        const order = (settings: DockerWidgetInput['settings']) => dockerEntries(input(all, { settings })).map(e => e.c.Name);
        expect(order({})).toEqual(['/c', '/b', '/a']);
        const containerOrder = { h1: ['a', 'b', 'c'] };
        expect(order({ containerOrder })).toEqual(['/a', '/b', '/c']);
        expect(order({ containerOrder, show: { stopped_first: true } })).toEqual(['/c', '/b', '/a']);
    });
    test('a stopped container a bookmark depends on is an outage; one nobody depends on is just off', () => {
        const rows = dockerSpec(input([hostRows([off('/dep'), off('/idle')])], { linkOf: (_h, n) => (n === 'dep' ? 'Plex' : '') })).rows!;
        expect(rows.map(r => [r.name, r.tone, r.note])).toEqual([['dep', 'r', '[docker.state_stopped]'], ['idle', 'o', '[docker.state_stopped]']]);
    });
    test('a name given here is the name, and a hidden one is neither drawn nor counted', () => {
        const spec = dockerSpec(input([hostRows([ctr({ Name: '/a' }), ctr({ Name: '/b' })])], { settings: { containerConfig: { 'h1/a': { label: 'Mine' }, 'h1/b': { hidden: true } } } }));
        expect(spec.rows!.map(r => r.name)).toEqual(['Mine']);
        expect(spec.figures[0]!.value).toBe('1/1');
    });
    test('the host is named on a row only when there is more than one', () => {
        const one = hostRows([ctr({ Name: '/a' })]);
        expect(dockerSpec(input([one])).rows![0]!.after).toBeUndefined();
        expect(dockerSpec(input([one, hostRows([], { host: host('h2', 'Lab') })])).rows![0]!.after).toBe('Home');
    });
});

describe('the figures of the Docker widget', () => {
    const two = [hostRows([ctr({ Name: '/a' })]), hostRows([ctr({ Name: '/b' })], { host: host('h2', 'Lab') })];
    test('CPU is of everything the host has, and of the busiest host', () => {
        const f = dockerSpec(input(two, { stats: { 'id-a': stat(80, 1), 'id-b': stat(200, 1) }, sizes: { h1: { cores: 8, mem_total: 1 }, h2: { cores: 4, mem_total: 1 } } })).figures[1]!;
        expect([f.value, f.unit, f.title]).toEqual(['50', '%', '[widget.telemetry.cpu] · Lab']);
    });
    test('there is no CPU figure while no host has said how big it is', () => {
        expect(labels(input(two, { stats: { 'id-a': stat(80, 1) } }))).toEqual(['[widget.running_label]', '[widget.telemetry.ram]']);
    });
    test('memory is what all of them use', () => {
        const f = dockerSpec(input(two, { stats: { 'id-a': stat(1, 1, 300), 'id-b': stat(1, 1, 200) } })).figures[1]!;
        expect([f.value, f.unit]).toEqual(['500', 'B']);
    });
    test('images are counted only when they are asked for and known', () => {
        expect(labels(input(two, { images: 9 }))).not.toContain('[dockerpage.storage_images]');
        expect(labels(input(two, { images: 9, settings: { show: { images: true } } }))).toContain('[dockerpage.storage_images]');
        expect(labels(input(two, { settings: { show: { images: true } } }))).not.toContain('[dockerpage.storage_images]');
    });
    test('the totals and readings switched off before there was a list of parts stay off', () => {
        const over = { stats: { 'id-a': stat(5, 5) }, sizes: { h1: { cores: 1, mem_total: 1 } } };
        expect(labels(input(two, { ...over, settings: { showNode: false } }))).toEqual(['[widget.running_label]']);
        const spec = dockerSpec(input(two, { ...over, settings: { metrics: { cpu: false, mem: true } } }));
        expect(spec.figures.map(f => f.label)).toEqual(['[widget.running_label]', '[widget.telemetry.ram]']);
        expect(spec.rows![0]!.values).toHaveLength(1);
    });
    test('a unit is split off whatever the digits and the mark are', () => {
        expect(splitUnit('4.7 GB')).toEqual(['4.7', 'GB']);
        expect(splitUnit('٤٫٧ غ.ب')).toEqual(['٤٫٧', 'غ.ب']);
        expect(splitUnit('odd')).toEqual(['odd', undefined]);
    });
});

describe('the foot of the Docker widget', () => {
    const foot = (hosts: WHost[], over: Partial<DockerWidgetInput> = {}) => dockerSpec(input(hosts, over)).foot;
    test('with no foot wanted there is nothing in it, but for a host that does not answer, and the rows keep their buttons', () => {
        const settings = { show: { foot: false } };
        const spec = dockerSpec(input([hostRows([off('/a')])], { settings }));
        expect(spec).toMatchObject({ foot: null, buttons: [], link: false });
        expect(spec.rows![0]!.actions.map(a => a.id)).toContain('start');
        expect(dockerSpec(input([hostRows([off('/a')], { failed: true })], { settings }))).toMatchObject({ foot: { tone: 'warn' }, buttons: [], link: false });
    });
    test('names the only stopped one and since when; counts them when there are more', () => {
        expect(foot([hostRows([off('/a')])], { stoppedFor: () => '2 d' })).toEqual({ text: 'a · [docker.state_stopped] · [widget.service.ago 2 d]', tone: 'off' });
        expect(foot([hostRows([off('/a')])])!.text).toBe('a · [docker.state_stopped]');
        expect(foot([hostRows([off('/a'), off('/b')])])!.text).toBe('[widget.docker.stopped_count]: 2');
    });
    test('warns when a bookmark depends on it, and only then', () => {
        expect(foot([hostRows([off('/a')])], { linkOf: () => 'Plex' })!.tone).toBe('warn');
    });
    test('a host that does not answer is named before anything else, with a reason when it gave one', () => {
        const dead = (errorKey?: string) => hostRows([ctr({ Name: '/a' })], { failed: true, errorKey });
        expect(foot([dead()])!.text).toBe('Home · [docker.host_unreachable]');
        expect(foot([dead('docker.not_agent')])!.text).toBe('Home · [docker.not_agent]');
    });
    test('says how many run when nothing is stopped, and nothing at all with the link off', () => {
        const ok = [hostRows([ctr({ Name: '/a' })])];
        expect(foot(ok)).toEqual({ text: '[widget.running_label]: 1/1', tone: '' });
        expect(foot(ok, { settings: { showAll: false } })).toBeNull();
        expect(dockerSpec(input(ok, { settings: { showAll: false } })).link).toBe(false);
    });
});

describe('the buttons of the Docker widget', () => {
    const acts = (c: DockerContainer, over: Partial<DockerWidgetInput> = {}) => dockerSpec(input([hostRows([c])], over)).rows![0]!.actions.map(a => a.id + (a.off ? ' off' : ''));
    test('a running one restarts and stops, a stopped one starts', () => {
        expect(acts(ctr({ Name: '/a' }))).toEqual(['restart', 'stop']);
        expect(acts(off('/a'))).toEqual(['start']);
    });
    test('an account that may not has none, but may read the logs', () => {
        const settings = { show: { logs: true } };
        expect(acts(ctr({ Name: '/a' }), { canAct: false, settings })).toEqual(['logs']);
        expect(dockerSpec(input([hostRows([off('/a')])], { canAct: false })).buttons).toEqual([]);
    });
    test('the agent that answers for its host cannot be stopped from here', () => {
        expect(acts(ctr({ Name: '/lastboard-agent' }))).toEqual(['restart', 'stop off']);
    });
    test('nothing is offered on a host that does not answer', () => {
        const spec = dockerSpec(input([hostRows([off('/a')], { failed: true })]));
        expect(spec.rows![0]!.actions).toEqual([]);
        expect(spec.buttons[0]!.on).toEqual([]);
    });
});

test('a host that never answered has a line of its own, with its reason', () => {
    const rows = dockerSpec(input([hostRows([], { failed: true, everLoaded: false, errorKey: 'docker.unauthorized' })])).rows!;
    expect(rows.map(r => [r.name, r.note, r.sel])).toEqual([['Home', '[docker.unauthorized]', '']]);
});
test('a state or an empty list replaces everything, and the list can be turned off', () => {
    expect(dockerSpec(input([hostRows([ctr({ Name: '/a' })])], { state: 'Loading' })).state).toBe('Loading');
    expect(dockerSpec(input([hostRows([])])).state).toBe('[docker.no_containers]');
    expect(dockerSpec(input([hostRows([ctr({ Name: '/a' })])], { settings: { show: { containers: false } } })).rows).toBeNull();
});
