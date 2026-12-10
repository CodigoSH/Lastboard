import { describe, expect, test } from 'bun:test';
import { proxmoxSpec, worstNode, type WGuest, type WidgetInput } from './proxmoxWidget';

const g = (over: Partial<WGuest> = {}): WGuest => ({ host: 'h1', vmid: 100, name: 'plex', kind: 'lxc', node: 'pve', running: true, cpu: 12.3, mem: 500, mem_total: 1000, disk: 2, disk_total: 10, power: true, ...over });
const input = (over: Partial<WidgetInput> = {}): WidgetInput => ({
    nodes: [{ name: 'pve', cpu: 30, mem: 60, disk: 20 }], guests: [g()], failed: [], settings: {}, canAct: true,
    faceOf: () => '', linked: () => false, t: k => `[${k}]`, num: n => String(n), bytes: n => `${n} B`, ...over,
});

describe('the rows of the Proxmox widget', () => {
    test('a running machine has its processor, its memory and its disk', () => {
        const row = proxmoxSpec(input()).rows![0]!;
        expect(row.values.map(v => v.text)).toEqual(['12.3 %', '500 B', '20 %']);
        expect([row.sel, row.before]).toEqual(['guest|h1|100', 'ct 100']);
    });
    test('one that does not say how big its disk is has a dash, not a zero, and no column when none says it', () => {
        const vm = g({ vmid: 101, kind: 'qemu', disk: 0, disk_total: 0 });
        expect(proxmoxSpec(input({ guests: [g(), vm] })).rows![1]!.values[2]!.text).toBe('—');
        expect(proxmoxSpec(input({ guests: [vm] })).rows![0]!.values).toHaveLength(2);
    });
    test('what is stopped comes first, and first of all what a bookmark depends on', () => {
        const rows = proxmoxSpec(input({
            guests: [g({ vmid: 1, name: 'a' }), g({ vmid: 2, name: 'b', running: false }), g({ vmid: 3, name: 'c', running: false })], linked: x => x.vmid === 3,
        })).rows!;
        expect(rows.map(r => [r.name, r.tone])).toEqual([['c', 'r'], ['b', 'o'], ['a', 'g']]);
        expect(rows[1]!.note).toBe('[docker.state_stopped]');
        expect(rows[1]!.values).toEqual([]);
    });
    test('once somebody arranged them that is the order, and a name given here is the name', () => {
        const rows = proxmoxSpec(input({
            guests: [g({ vmid: 1, name: 'a' }), g({ vmid: 2, name: 'b', running: false })],
            settings: { guestOrder: { h1: ['1', '2'] }, guestConfig: { 'h1/1': { label: 'Mine' } } },
        })).rows!;
        expect(rows.map(r => r.name)).toEqual(['Mine', 'b']);
    });
    test('a hidden machine is neither drawn nor counted', () => {
        const spec = proxmoxSpec(input({ guests: [g({ vmid: 1 }), g({ vmid: 2 })], settings: { guestConfig: { 'h1/2': { hidden: true } } } }));
        expect(spec.rows).toHaveLength(1);
        expect(spec.figures.at(-1)!.value).toBe('1/1');
    });
});

describe('the figures of the Proxmox widget', () => {
    const nodes = [{ name: 'quiet', cpu: 5, mem: 10, disk: 10 }, { name: 'busy', cpu: 40, mem: 92, disk: 30 }];
    test('speak for the node under most pressure, named when there are several', () => {
        expect(worstNode(nodes)?.name).toBe('busy');
        const f = proxmoxSpec(input({ nodes })).figures;
        expect(f.map(k => k.value)).toEqual(['40', '92', '30', '1/1']);
        expect(f[1]!.title).toBe('[widget.telemetry.ram] · busy');
        expect(proxmoxSpec(input()).figures[1]!.title).toBeUndefined();
    });
    test('each node has its own line, and one that is down says so', () => {
        const got = proxmoxSpec(input({ nodes: [nodes[0]!, { ...nodes[1]!, status: 'offline' }] })).nodes;
        expect(got.map(n => [n.name, n.text, !!n.bad])).toEqual([['quiet', '5 % · 10 %', false], ['busy', '[status.offline]', true]]);
    });
    test('nodes of two hypervisors carry its name', () => {
        const got = proxmoxSpec(input({ nodes: [{ ...nodes[0]!, name: 'pve', hostName: 'Home' }, { ...nodes[1]!, name: 'pve', hostName: 'Lab' }] })).nodes;
        expect(got.map(n => n.name)).toEqual(['pve · Home', 'pve · Lab']);
    });
    test('the totals and readings switched off before there was a list of parts stay off', () => {
        expect(proxmoxSpec(input({ settings: { showNode: false } })).figures.map(f => f.value)).toEqual(['1/1']);
        const spec = proxmoxSpec(input({ settings: { metrics: { cpu: true, mem: false, disk: false } } }));
        expect(spec.figures.map(f => f.value)).toEqual(['30', '1/1']);
        expect(spec.rows![0]!.values).toHaveLength(1);
    });
});

describe('the foot of the Proxmox widget', () => {
    const foot = (over: Partial<WidgetInput>) => proxmoxSpec(input(over)).foot;
    test('names the only stopped one, counts several, and warns when a bookmark depends on one', () => {
        const down = g({ name: 'a', running: false });
        expect(foot({ guests: [down] })).toEqual({ text: 'a · [docker.state_stopped]', tone: 'off' });
        expect(foot({ guests: [down, g({ vmid: 2, running: false })], linked: x => x.vmid === 2 })).toEqual({ text: '[proxmox.stopped_count]: 2', tone: 'warn' });
    });
    test('a hypervisor that could not be read is named, with the reason when it is one', () => {
        expect(foot({ failed: [{ name: 'Lab', error: 'proxmox.bad_token' }] })).toEqual({ text: 'Lab · [proxmox.bad_token]', tone: 'warn' });
        expect(foot({ failed: [{ name: 'A', error: 'x.y' }, { name: 'B', error: 'x.z' }] })!.text).toBe('A, B · [proxmox.connection_error]');
    });
    test('says how many run when nothing is stopped, and nothing at all with the link off', () => {
        expect(foot({})!.text).toBe('[widget.running_label]: 1/1');
        expect(foot({ settings: { showAll: false } })).toBeNull();
    });
    test('with no foot wanted there is nothing in it, but for a hypervisor that could not be read', () => {
        const settings = { show: { foot: false } };
        const guests = [g({ running: false })];
        expect(proxmoxSpec(input({ guests, settings }))).toMatchObject({ foot: null, buttons: [], link: false });
        const failed = [{ name: 'Lab', error: 'proxmox.bad_token' }];
        expect(proxmoxSpec(input({ guests, settings, failed }))).toMatchObject({ foot: { tone: 'warn' }, buttons: [], link: false });
    });
});

describe('the buttons of the Proxmox widget', () => {
    const guests = [g({ vmid: 1, name: 'up' }), g({ vmid: 2, name: 'down', running: false }), g({ vmid: 3, name: 'kept', power: false })];
    const buttons = (over: Partial<WidgetInput> = {}) => proxmoxSpec(input({ guests, ...over })).buttons.map(b => [b.id, ...b.on.map(o => o.name)]);
    test('start what is stopped and shut down what runs, where the token may', () => {
        expect(buttons()).toEqual([['start', 'down'], ['shutdown', 'up']]);
    });
    test('restart has to be asked for', () => {
        expect(buttons({ settings: { show: { restart: true, start_stop: false } } })).toEqual([['reboot', 'up']]);
    });
    test('an account that may not has none', () => {
        expect(buttons({ canAct: false })).toEqual([]);
    });
});

test('a state or an empty list replaces everything, and the list can be turned off', () => {
    expect(proxmoxSpec(input({ state: 'Loading' })).state).toBe('Loading');
    expect(proxmoxSpec(input({ guests: [] })).state).toBe('[widget.proxmox.empty]');
    expect(proxmoxSpec(input({ settings: { show: { machines: false } } })).rows).toBeNull();
});
