import { describe, expect, test } from 'bun:test';
import {
    cardHtml, guestFooterHtml, guestHeadHtml, guestSummaryHtml, inventoryHtml, nodeRowHtml, nodeSummaryHtml, overviewHtml, reasonText,
    rowHtml, storageTabHtml, storeRowHtml, storeSummaryHtml, storeWideHtml, type Fmt, type GuestDrawer, type GuestView, type OverviewData, type T,
} from './ProxmoxPage.template';
import { attentionList, fleetNodes, fleetStores, fleetTotals, type LinkOf } from '../../../services/proxmoxOverview';
import type { PxGuest, PxHost, PxNode, PxStore } from '../../../services/proxmoxApi';

const t: T = (key, params) => `[${key}${params ? ':' + JSON.stringify(params) : ''}]`;
const fmt: Fmt = { num: n => `N(${n})`, pct: n => `P(${n})`, bytes: n => `B(${n})`, dec: n => `D(${n})`, uptime: s => ({ long: `L(${s})`, short: `S(${s})` }) };
const evil = '<img src=x onerror=alert(1)>';

const node = (o: Partial<PxNode> = {}): PxNode => ({ name: 'pve1', status: 'online', cpu: 10, mem: 40, disk: 20, threads: 8, cores: 4, mem_used: 4, mem_total: 10, disk_used: 2, disk_total: 10, uptime: 5, loadavg: null, guests: 1, ...o });
const guest = (o: Partial<PxGuest> = {}): PxGuest => ({ vmid: 100, name: 'web', kind: 'lxc', node: 'pve1', running: true, cpu: 5, mem: 100, mem_total: 1000, uptime: 10, ...o });
const store = (o: Partial<PxStore> = {}): PxStore => ({ name: 'local', node: 'pve1', kind: 'dir', used: 50, total: 100, percent: 50, shared: false, ...o });
const host = (o: Partial<PxHost> = {}): PxHost => ({ id: 'h1', name: 'Home', cluster: false, caps: { read: true, power: true, syslog: true }, nodes: [node()], guests: [guest()], stores: [store()], ...o });
const view = (g: PxGuest, o: Partial<GuestView> = {}): GuestView => ({ hostId: 'h1', hostName: 'Home', showHost: false, guest: g, link: '', face: '', selected: false, ...o });
const drawer = (v: GuestView, o: Partial<GuestDrawer> = {}): GuestDrawer => ({ view: v, hostName: 'Home', chart: '', canPower: true, busy: false, bookmarkUrl: '', hasChosenIcon: false, uptime: 86400, ...o });
const noLinks: LinkOf = () => '';
const overview = (hosts: PxHost[], links = noLinks, o: Partial<OverviewData> = {}): string => overviewHtml({
    totals: fleetTotals(hosts, links), attention: attentionList(hosts, links), nodes: fleetNodes(hosts), stores: fleetStores(hosts), hosts,
    cpuSpark: [], memSpark: [], chart: false, ranges: '', tasks: false, faceOf: () => '', ...o,
}, t, fmt);

describe('what a hypervisor says is escaped', () => {
    test('a machine in a card, a row and the drawer', () => {
        const g = guest({ name: evil, node: evil });
        const v = view(g, { link: evil, face: 'x" onerror="y', hostName: evil, showHost: true });
        for (const html of [cardHtml(v, t, fmt), rowHtml(v, t, fmt), guestHeadHtml(drawer(v, { hostName: evil }), t), guestSummaryHtml(drawer(v), t, fmt)]) {
            expect(html).not.toContain(evil);
            expect(html).not.toContain('" onerror="y');
        }
    });
    test('a node, a store and the attention list', () => {
        const h = host({ name: evil, nodes: [node({ name: evil, mem: 99 })], stores: [store({ name: evil, kind: evil, percent: 99 })], guests: [guest({ name: evil, running: false })] });
        const link: LinkOf = () => evil;
        const html = overview([h, host({ id: 'h2' })], link)
            + nodeRowHtml(fleetNodes([h])[0], true, t, fmt) + storeRowHtml(fleetStores([h])[0], true, t, fmt)
            + storeSummaryHtml(fleetStores([h])[0], t, fmt) + storageTabHtml(fleetStores([h]), t, fmt);
        expect(html).not.toContain(evil);
        expect(html).toContain('&lt;');
    });
    test('the data attributes of a card cannot be broken out of', () => {
        expect(cardHtml(view(guest(), { hostId: 'a" onclick="x' }), t, fmt)).not.toContain('" onclick="x');
    });
});

describe('a machine', () => {
    test('running has meters; stopped says so, and says what depends on it', () => {
        expect(cardHtml(view(guest()), t, fmt)).toContain('class="bar"');
        const off = cardHtml(view(guest({ running: false }), { link: 'photos' }), t, fmt);
        // A bookmark depends on it: it is brought out, not dimmed like one stopped on purpose.
        expect(off).toContain('is-bad');
        expect(off).not.toContain('is-off');
        expect(cardHtml(view(guest({ running: false })), t, fmt)).toContain('is-off');
        expect(off).toContain('photos');
        expect(off).not.toContain('class="bar"');
        expect(off).toContain('dot--bad');
    });
    test('a hot machine is amber, a stopped one without a bookmark is just grey', () => {
        expect(cardHtml(view(guest({ cpu: 95 })), t, fmt)).toContain('dot--warn');
        expect(cardHtml(view(guest({ running: false })), t, fmt)).not.toMatch(/dot dot--(ok|warn|bad)/);
    });
    test('the inventory has a head row only in the list view and a group pill only when grouped', () => {
        const u = { id: 'h1/100' } as never;
        const groups = [{ name: 'pve1', units: [u] }];
        expect(inventoryHtml(groups, 'list', () => view(guest()), t, fmt, false)).toContain('tr--h');
        expect(inventoryHtml(groups, 'cards', () => view(guest()), t, fmt, false)).not.toContain('tr--h');
        expect(inventoryHtml(groups, 'cards', () => view(guest()), t, fmt, true)).toContain('gpill');
        expect(inventoryHtml(groups, 'cards', () => view(guest()), t, fmt, false)).not.toContain('gpill');
    });
});

describe('the actions', () => {
    test('stop for what runs, start for what is stopped, nothing without the permission', () => {
        expect(guestFooterHtml(drawer(view(guest())), t)).toContain('btn--bad');
        const stopped = guestFooterHtml(drawer(view(guest({ running: false }))), t);
        expect(stopped).toContain('docker.action_start');
        expect(stopped).not.toContain('btn--bad');
        expect(guestFooterHtml(drawer(view(guest()), { canPower: false }), t)).not.toContain('data-power');
    });
    test('the bookmark and the icon buttons appear only when they mean something', () => {
        const none = guestFooterHtml(drawer(view(guest()), { canPower: false }), t);
        expect(none).toBe('');
        const all = guestFooterHtml(drawer(view(guest()), { canPower: false, bookmarkUrl: 'https://x', hasChosenIcon: true }), t);
        expect(all).toContain('data-open="https://x"');
        expect(all).toContain('data-icon-clear');
    });
    test('the buttons are off while the action runs', () => {
        expect(guestFooterHtml(drawer(view(guest()), { busy: true }), t)).toMatch(/data-power="1" disabled/);
    });
});

describe('an uptime', () => {
    const up = (long: string, short: string): Fmt => ({ ...fmt, uptime: () => ({ long, short }) });
    test('is a figure in words when they are few and in short when they are not, and in full among the facts', () => {
        const few = guestSummaryHtml(drawer(view(guest())), t, up('7 days', '7d'));
        expect(few).toContain('<b>7<small>days</small></b>');
        const many = guestSummaryHtml(drawer(view(guest())), t, up('2 months, 3 days', '2mo 3d'));
        expect(many).toContain('<b>2mo<small>3d</small></b>');
        expect(many).toContain('<b>2 months, 3 days</b>');
    });
    test('a stopped machine has none, and says it is stopped', () => {
        const html = guestSummaryHtml(drawer(view(guest({ running: false }))), t, fmt);
        expect(html).toContain('proxmoxpage.stopped_note');
        expect(html).not.toContain('proxmox.uptime');
        expect(html).not.toContain('role="alert"');
        // With a bookmark that depends on it, it is an outage.
        const down = guestSummaryHtml(drawer(view(guest({ running: false }), { link: 'photos' })), t, fmt);
        expect(down).toContain('role="alert"');
        expect(down).toContain('photos');
    });
    test('the panel of a node says its uptime and its load', () => {
        const html = nodeSummaryHtml({ node: fleetNodes([host()])[0], chart: '', uptime: 5, load: '0.5 0.4', host: 'Home' }, t, fmt);
        expect(html).toContain('L(5)');
        expect(html).toContain('0.5 0.4');
    });
});

describe('the overview', () => {
    const hosts = [host({ guests: [guest(), guest({ vmid: 2, running: false })], stores: [store({ percent: 97 })] })];
    test('says how many run, lists what needs a look, and has a tasks box only where they may be read', () => {
        const html = overview(hosts);
        expect(html).toContain('<b>N(1)<small>[dockerpage.of_limit:{&quot;limit&quot;:&quot;N(2)&quot;}]</small></b>');
        expect(html).toContain('data-go="store"');
        expect(html).not.toContain('proxmoxpage.latest_tasks');
        expect(html).toContain('dockerpage.collecting');
        expect(overview(hosts, noLinks, { tasks: true })).toContain('proxmoxpage.latest_tasks');
    });
    test('opens on the worst of what needs a look, with the way to it, and counts the rest', () => {
        const links: LinkOf = (_, g) => (g.vmid === 2 ? 'photos' : '');
        const hero = (html: string) => html.slice(0, html.indexOf('class="figs"'));
        const top = hero(overview(hosts, links));
        expect(top).toContain('data-tone="bad"');
        expect(top).toContain('infra.is_stopped');
        expect(top).toContain('photos');
        expect(top).toContain('data-go="guest" data-host="h1" data-ref="2"');
        expect(top).toContain('[infra.filter_warn]: N(2)');
        // The only one has no others to count.
        expect(hero(overview(hosts))).not.toContain('infra.filter_warn');
    });
    test('no nodes with a host configured is not "not configured"', () => {
        // A hypervisor that does not answer has no nodes to show: saying Proxmox is
        // not set up contradicts the line above that names the host and its error.
        const html = overview([host({ error: 'proxmox.connection_error', guests: [], stores: [], nodes: [] })]);
        expect(html).toContain('proxmox.connection_error');
        expect(html).not.toContain('proxmox.not_configured');
        // There is nothing of it to open.
        expect(html.slice(0, html.indexOf('class="figs"'))).not.toContain('<button');
        expect(overview([])).toContain('proxmox.not_configured');
    });
    test('a calm fleet says so, and has no warnings to count', () => {
        const html = overview([host()]);
        expect(html).toContain('infra.hero_ok');
        expect(html).toContain('infra.all_ok');
        expect(html).toContain('data-tone="ok"');
        expect(html).not.toContain('infra.filter_warn');
    });
    test('the reason of an item names the number it is about, and what a store has left', () => {
        const said = reasonText(attentionList(hosts, noLinks)[0], fleetStores(hosts), t, fmt);
        expect(said.title).toContain('infra.almost_full');
        expect(said.note).toContain('P(97)');
        expect(said.note).toContain('B(50)');
    });
    test('shows the four fullest stores, the fullest first', () => {
        const stores = [10, 60, 30, 97, 50].map(percent => store({ name: `s${percent}`, percent }));
        const box = overview([host({ stores })]).split('<h3 class="pill">[proxmox.storage]')[1]!;
        expect([...box.matchAll(/data-ref="(s\d+)"/g)].map(m => m[1])).toEqual(['s97', 's60', 's50', 's30']);
    });
});

describe('the storage tab', () => {
    test('has a box for each hypervisor, with its stores from the fullest', () => {
        const html = storageTabHtml(fleetStores([
            host({ stores: [store({ name: 'local', percent: 40 }), store({ name: 'backups', percent: 97 })] }), host({ id: 'h2', name: 'Lab', stores: [store({ name: 'tank' })] }),
        ]), t, fmt);
        expect([...html.matchAll(/class="pill">([^<]+)/g)].map(m => m[1])).toEqual(['Home', 'Lab']);
        expect([...html.matchAll(/data-ref="(\w+)"/g)].map(m => m[1])).toEqual(['backups', 'local', 'tank']);
        expect(storageTabHtml([], t, fmt)).toContain('dockerpage.none');
    });
    test('a store opens, says how full it is and how much is left, and what comes from the hypervisor is escaped', () => {
        const html = storeWideHtml(fleetStores([host({ stores: [store({ name: evil, node: evil, percent: 97, used: 970, total: 1000 })] })])[0], t, fmt);
        expect(html).toContain('data-go="store"');
        expect(html).toContain('<b class="t-bad">P(97)</b>');
        expect(html).toContain('B(30)');
        expect(html).toContain('dot--bad');
        expect(html).not.toContain(evil);
    });
});

describe('the bookmark of a machine', () => {
    test('a card wears its mark, and the head of its panel the way to it; without one there is neither', () => {
        const linked = view(guest(), { link: 'photos' });
        const bare = view(guest());
        expect(cardHtml(linked, t, fmt)).toContain('class="bm"');
        expect(cardHtml(bare, t, fmt)).not.toContain('class="bm"');
        expect(guestHeadHtml(drawer(linked, { bookmarkUrl: 'https://p' }), t)).toContain('data-open="https://p"');
        expect(guestHeadHtml(drawer(bare), t)).not.toContain('data-open');
    });
    test('the facts name it, or say there is none', () => {
        expect(guestSummaryHtml(drawer(view(guest(), { link: 'photos' })), t, fmt)).toContain('<b>photos</b>');
        expect(guestSummaryHtml(drawer(view(guest())), t, fmt)).toContain('[infra.no_bookmark]');
    });
});

/** The names of the boxes of a page, in the order they are read. */
const boxes = (html: string): string[] => [...html.matchAll(/<h3 class="pill">([^<]*)<\/h3>/g)].map(m => m[1]!);

describe('the boxes of the overview', () => {
    const usage = '[infra.usage]', attention = '[dockerpage.attention]', nodes = '[proxmox.nodes]', tasks = '[proxmoxpage.latest_tasks]', storage = '[proxmox.storage]';
    test('the chart beside what needs attention, the nodes, and the tasks beside the storage', () => {
        const html = overview([host()], noLinks, { tasks: true });
        expect(boxes(html)).toEqual([usage, attention, nodes, tasks, storage]);
        expect(boxes(html.split('class="cols cols--even"')[1]!)).toEqual([tasks, storage]);
    });
    test('without the tasks, the storage has the line to itself', () => {
        const html = overview([host()]);
        expect(boxes(html)).toEqual([usage, attention, nodes, storage]);
        expect(html).not.toContain('cols--even');
    });
    test('the nodes are side by side', () => {
        const html = overview([host({ nodes: [node(), node({ name: 'pve2' })] })]);
        expect(html.split('<div class="cells">')[1]!.split('</div></section>')[0]!.match(/data-go="node"/g)).toHaveLength(2);
    });
});
