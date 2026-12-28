import { describe, expect, test } from 'bun:test';
import {
    attentionRows, cardHtml, diskModalHtml, storageFig, dotTone, drawerHeadHtml, envTabHtml, footerHtml, healthChip, hostErrorHtml, inventoryHtml, logLineHtml, logListHtml, logViewerHtml,
    mountsTabHtml, overviewHtml, portText, reasonText, rowHtml, summaryTabHtml, type Fmt, type OverviewData, type T, type UnitView,
} from './DockerPage.template';
import { attentionList, dockerTotals, projectRows } from '../../../services/dockerOverview';
import type { DockerDetail, HostRows } from '../../../services/dockerPage';
import type { DockerContainer, DockerHost } from '../../../services/dockerShared';
import { attentionRowsHtml, figHtml } from '../infra/infra.template';

const t: T = (key, params) => `<${key}${params ? ':' + JSON.stringify(params) : ''}>`.replace(/</g, '[').replace(/>/g, ']');
const fmt: Fmt = { date: iso => `D(${iso})`, num: n => `N(${n})`, pct: n => `P(${n})`, bytes: n => `B(${n})`, dec: n => `F(${n})` };

const host: DockerHost = { id: 'h1', name: 'Home <b>box</b>', type: 'tcp', url: 'x' };
const ctr = (over: Partial<DockerContainer> = {}): DockerContainer => ({
    ID: 'abc', Name: '/web', Image: 'nginx:1', Status: 'running', State: 'running', Created: 0, Ports: [], ...over,
});
const detail = (over: Partial<DockerDetail> = {}): DockerDetail => ({
    id: 'abc', name: 'web', image: 'nginx:1', created: '2026-10-01T00:00:00Z', status: 'running', state: 'running',
    started_at: '2026-10-02T00:00:00Z', exit_code: 0, restart_policy: 'always', restart_count: 2,
    ports: [], mounts: [], networks: [], env: [], tty: false, ...over,
});
const view = (c: DockerContainer, over: Partial<UnitView> = {}): UnitView => ({
    hostId: 'h1', hostName: host.name, showHost: false, container: c, selected: false, link: '', face: '', ...over,
});

const NO_DISK: OverviewData['disk'] = { totals: { total: 0, reclaimable: 0, images: 0, unused: 0, containers: 0, volumes: 0, cache: 0, hosts: 0 }, state: 'measuring' };
/** The page over some hosts, as it opens. */
const overview = (rows: HostRows[], o: Partial<OverviewData> = {}): string => overviewHtml({
    totals: dockerTotals(rows), attention: attentionList(rows), projects: projectRows(rows), hosts: rows, cores: [], mem: [], chart: false,
    hostNames: {}, disk: NO_DISK, linkOf: () => '', hostUse: {}, capacity: null, ...o,
}, t, fmt);

/** Nothing a container says may become markup. */
const noMarkup = (html: string, payload: string) => {
    expect(html).not.toContain(payload);
    expect(html).toContain('&lt;');
};

describe('what a container controls is escaped', () => {
    const evil = '<img src=x onerror=alert(1)>';

    test('a log line', () => {
        const html = logLineHtml({ t: '2026-10-26T10:00:00.000000000Z', stream: 'err', text: '<b>x</b> ' + evil }, '10:00');
        expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
        noMarkup(html, evil);
        expect(html).toContain('ll--err');
    });

    test('a name, an image, a host and a project in a card and a row', () => {
        const c = ctr({ Name: '/' + evil, Image: evil, Project: evil });
        const v = view(c, { showHost: true });
        for (const html of [cardHtml(v, t, fmt), rowHtml(v, t, fmt)]) {
            noMarkup(html, evil);
            expect(html).not.toContain('<b>box</b>');
        }
    });

    test('the data attributes of a card cannot be broken out of', () => {
        const html = cardHtml(view(ctr({ Name: '/a" onclick="x' })), t, fmt);
        expect(html).not.toContain('" onclick="x');
        expect(rowHtml(view(ctr({ Name: '/a" onclick="x' })), t, fmt)).not.toContain('" onclick="x');
    });

    test('a group name and a host that failed', () => {
        const u = ctr({ Project: evil });
        const html = inventoryHtml([{ name: evil, units: [{ id: 'h1/web' } as never] }], 'cards', () => view(u), t, fmt, true);
        noMarkup(html, evil);
        noMarkup(hostErrorHtml('docker.connection_error', evil, t), evil);
    });

    test('the drawer: head, facts, ports, mounts, networks and variable names', () => {
        const c = ctr({ Name: '/' + evil, Project: evil });
        noMarkup(drawerHeadHtml({ host, container: c, link: evil, bookmarkUrl: evil, face: '' }, t), evil);
        const d = detail({
            image: evil, health: evil, restart_policy: evil,
            ports: [{ container: evil, host_ip: '0.0.0.0', host_port: '80' }],
            mounts: [{ type: 'bind', source: evil, destination: evil, read_only: true }],
            networks: [{ name: evil, ipv4: evil }],
            env: [evil],
        });
        noMarkup(summaryTabHtml(d, c, undefined, evil, t, fmt), evil);
        noMarkup(mountsTabHtml(d, t), evil);
        noMarkup(envTabHtml(d, t), evil);
    });

    test('the overview: attention list, projects and hosts', () => {
        const rows: HostRows[] = [{ host: { ...host, name: evil }, loaded: true, containers: [ctr({ Name: '/' + evil, Health: 'unhealthy', Project: evil })] }, { host: { ...host, id: 'h2' }, loaded: true, containers: [] }];
        const html = overviewHtml({
            totals: dockerTotals(rows), attention: attentionList(rows), projects: projectRows(rows), hosts: rows, cores: [], mem: [], chart: false, hostNames: { h1: evil }, disk: NO_DISK, linkOf: () => '', hostUse: {}, capacity: null,
        }, t, fmt);
        noMarkup(html, evil);
    });
});

describe('the summary tab', () => {
    test('the environment tab shows names, one each, and says values are not shown', () => {
        const html = envTabHtml(detail({ env: ['TZ', 'LOG_LEVEL'] }), t);
        expect(html).toContain('<code dir="ltr">TZ</code>');
        expect(html).toContain('dockerpage.env_note');
    });

    test('the exit code and the end time are for a container that is not running', () => {
        const stopped = summaryTabHtml(detail({ state: 'exited', status: 'stopped', exit_code: 137, finished_at: '2026-10-03T00:00:00Z' }), ctr({ State: 'exited' }), undefined, '', t, fmt);
        expect(stopped).toContain('dockerpage.exit_code');
        expect(stopped).toContain('137');
        expect(stopped).toContain('dockerpage.finished');
        const running = summaryTabHtml(detail(), ctr(), undefined, '', t, fmt);
        expect(running).not.toContain('dockerpage.exit_code');
        expect(running).not.toContain('dockerpage.finished');
    });

    test('a running container that exited non-zero before still shows its code', () => {
        expect(summaryTabHtml(detail({ exit_code: 2 }), ctr(), undefined, '', t, fmt)).toContain('dockerpage.exit_code');
    });

    test('live readings only for a running container that has them', () => {
        const s = { CPUPercent: 12.5, MemPercent: 40, MemUsed: 123, MemLimit: 1000 };
        expect(summaryTabHtml(detail(), ctr(), s, '', t, fmt)).toContain('P(12.5)');
        expect(summaryTabHtml(detail(), ctr(), undefined, '', t, fmt)).not.toMatch(/P\(|B\(/);
        expect(summaryTabHtml(detail({ state: 'exited' }), ctr({ State: 'exited' }), s, '', t, fmt)).not.toContain('P(12.5)');
    });

    test('network totals only for a running container the daemon gave interfaces for', () => {
        const base = { CPUPercent: 1, MemPercent: 1, MemUsed: 1, MemLimit: 10 };
        const withNet = { ...base, NetRx: 1840, NetTx: 312, HasNet: true };
        const html = summaryTabHtml(detail(), ctr(), withNet, '', t, fmt);
        expect(html).toContain('dockerpage.network_since_start');
        expect(html).toContain('B(1840)');
        expect(html).toContain('B(312)');
        // no interfaces listed: unknown, not "0 B"
        expect(summaryTabHtml(detail(), ctr(), { ...base, NetRx: 0, NetTx: 0, HasNet: false }, '', t, fmt)).not.toContain('network_since_start');
        expect(summaryTabHtml(detail(), ctr(), base, '', t, fmt)).not.toContain('network_since_start');
        expect(summaryTabHtml(detail(), ctr(), undefined, '', t, fmt)).not.toContain('network_since_start');
        // a stopped container has no counters of its own
        expect(summaryTabHtml(detail({ state: 'exited' }), ctr({ State: 'exited' }), withNet, '', t, fmt)).not.toContain('network_since_start');
    });

    test('mounts say whether they are read-only; empty lists say "none"', () => {
        const html = mountsTabHtml(detail({ mounts: [
            { type: 'bind', source: '/a', destination: '/b', read_only: true },
            { type: 'volume', name: 'data', source: '/v', destination: '/d', read_only: false },
        ] }), t);
        expect(html).toContain('dockerpage.read_only');
        expect(html).toContain('dockerpage.read_write');
        expect(html).toContain('data');
        expect(mountsTabHtml(detail(), t).match(/dockerpage\.none/g)?.length).toBe(2);
    });
});

describe('ports', () => {
    test('are written host first, an IPv6 address bracketed', () => {
        expect(portText({ container: '80/tcp', host_ip: '0.0.0.0', host_port: '8080' })).toBe('0.0.0.0:8080 → 80/tcp');
        expect(portText({ container: '80/tcp', host_ip: '::', host_port: '8080' })).toBe('[::]:8080 → 80/tcp');
    });
    test('a port that is not published is only the container side', () => {
        expect(portText({ container: '5432/tcp', host_ip: '', host_port: '' })).toBe('5432/tcp');
    });
});

describe('the actions', () => {
    const run = ctr();
    const stopped = ctr({ State: 'exited', Status: 'stopped' });

    test('a running container can be restarted and stopped, not started', () => {
        const html = footerHtml({ container: run, canControl: true, busy: false, bookmarkUrl: '', hasChosenIcon: false }, t);
        expect(html).toContain('data-action="restart"');
        expect(html).toContain('data-action="stop"');
        expect(html).not.toContain('data-action="start"');
    });
    test('a stopped one can be started', () => {
        const html = footerHtml({ container: stopped, canControl: true, busy: false, bookmarkUrl: '', hasChosenIcon: false }, t);
        expect(html).toContain('data-action="start"');
        expect(html).not.toContain('data-action="stop"');
    });
    test('without the permission there are no actions at all', () => {
        expect(footerHtml({ container: run, canControl: false, busy: false, bookmarkUrl: '', hasChosenIcon: false }, t)).toBe('');
    });
    test('the agent that serves the page cannot be stopped from it', () => {
        const html = footerHtml({ container: ctr({ Name: '/lastboard-agent' }), canControl: true, busy: false, bookmarkUrl: '', hasChosenIcon: false }, t);
        expect(html).toMatch(/data-action="stop"[^>]*disabled/);
        expect(html).toContain('docker.action_stop_disabled');
        expect(html).not.toMatch(/data-action="restart"[^>]*disabled/);
    });
    test('while an action runs, its buttons are off', () => {
        expect(footerHtml({ container: run, canControl: true, busy: true, bookmarkUrl: '', hasChosenIcon: false }, t).match(/disabled/g)?.length).toBe(2);
    });
});

describe('the face and the bookmark of a container', () => {
    const stopped = ctr({ State: 'exited', Status: 'stopped', ExitCode: 0 });

    test('a card wears its face, the mark of its bookmark, and its state dot last, at the far edge', () => {
        const html = cardHtml(view(ctr(), { link: 'Plex', face: '/api/icons/p' }), t, fmt);
        expect(html).toContain('<img src="/api/icons/p"');
        expect(html).toContain('Plex');
        expect(html.indexOf('class="face')).toBeLessThan(html.indexOf('class="bm"'));
        expect(html.indexOf('class="bm"')).toBeLessThan(html.indexOf('class="dot'));
    });

    test('without a face the card still has its place for one', () => {
        expect(cardHtml(view(ctr()), t, fmt)).toContain('face face--none');
    });

    test('a stopped container that a bookmark depends on is red and says what goes with it', () => {
        expect(dotTone(stopped)).toBe('');
        expect(dotTone(stopped, true)).toBe('bad');
        const html = cardHtml(view(stopped, { link: 'Plex' }), t, fmt);
        expect(html).toContain('infra.bookmark_down');
        expect(html).toContain('Plex');
        expect(cardHtml(view(stopped), t, fmt)).not.toContain('infra.bookmark_down');
    });

    test('the attention list names the service that stops responding', () => {
        const rows: HostRows[] = [{ host, loaded: true, containers: [stopped] }];
        const html = overviewHtml({
            totals: dockerTotals(rows, {}, () => 'Plex'), attention: attentionList(rows, () => 'Plex'), projects: [], hosts: rows,
            cores: [], mem: [], chart: false, hostNames: {}, disk: NO_DISK, linkOf: () => 'Plex', hostUse: {}, capacity: null,
        }, t, fmt);
        expect(html).toContain('infra.is_stopped');
        expect(html).toContain('infra.bookmark_down');
        expect(html).toContain('data-name="web"');
        expect(attentionList(rows)).toEqual([]);
    });

    test('the attention list wears the icon of each container, and its severity is a dot at the end', () => {
        const rows: HostRows[] = [{ host, loaded: true, containers: [stopped] }];
        const list = (face?: () => string) => attentionRowsHtml(attentionRows(attentionList(rows, () => 'Plex'), false, {}, t, face), t);
        expect(list(() => '/api/icons/c')).toContain('/api/icons/c');
        expect(list(() => '/api/icons/c')).toContain('class="dot dot--bad"');
        expect(list()).toContain('face--none');
    });

    test('the footer opens the bookmark, or the service when only the container says where it answers', () => {
        const base = { container: ctr(), canControl: false, busy: false, hasChosenIcon: false, bookmarkUrl: 'http://x' };
        expect(footerHtml({ ...base, bookmarked: true }, t)).toContain('proxmox.open_bookmark');
        expect(footerHtml(base, t)).toContain('proxmox.open_bookmark');
        expect(footerHtml({ ...base, bookmarked: false }, t)).toContain('monitorpage.open_service');
        expect(footerHtml({ ...base, bookmarked: false, bookmarkUrl: '' }, t)).not.toContain('data-open');
    });

    test('the panel head offers the icon and the way to the bookmark, and the footer the way back to the default', () => {
        const head = drawerHeadHtml({ host, container: ctr(), link: 'Plex', bookmarkUrl: 'http://p', face: '/api/icons/p' }, t);
        expect(head).toContain('data-icon="1"');
        expect(head).toContain('data-open="http://p"');
        expect(head).toContain('[proxmox.open_bookmark]: Plex');
        expect(drawerHeadHtml({ host, container: ctr(), link: '', bookmarkUrl: '', face: '' }, t)).not.toContain('data-open');
        const foot = footerHtml({ container: ctr(), canControl: false, busy: false, bookmarkUrl: 'http://p', hasChosenIcon: true }, t);
        expect(foot).toContain('data-open="http://p"');
        expect(foot).toContain('data-icon-clear');
        expect(foot).not.toContain('data-action');
    });

    test('the panel says how it ended in words when the system ended it, and what goes with it', () => {
        const ended = (code: number, link = '') => summaryTabHtml(detail({ state: 'exited', status: 'stopped', exit_code: code }), stopped, undefined, link, t, fmt);
        expect(ended(137)).toContain('dockerpage.exit_killed');
        expect(ended(1)).toContain('dockerpage.why_failed');
        expect(ended(0)).toContain('dockerpage.stopped_note');
        expect(ended(0, 'Plex')).toContain('infra.bookmark_down');
    });

    test('the summary warns about a stopped container with a bookmark', () => {
        const html = summaryTabHtml(detail({ state: 'exited', status: 'stopped' }), stopped, undefined, 'Plex', t, fmt);
        expect(html).toContain('role="alert"');
        expect(html).toContain('Plex');
        expect(summaryTabHtml(detail({ state: 'exited', status: 'stopped' }), stopped, undefined, '', t, fmt)).not.toContain('role="alert"');
    });
});

describe('what Docker holds on disk', () => {
    const totals = { total: 1000, reclaimable: 250, images: 600, unused: 200, containers: 50, volumes: 300, cache: 50, hosts: 1 };
    const fig = (disk: OverviewData['disk']) => figHtml(storageFig(disk, t, fmt));

    test('the figure says how much, and how much of it nothing uses', () => {
        const html = fig({ totals, state: 'ready' });
        for (const s of ['B(1000)', 'dockerpage.reclaimable', 'B(250)', 'P(25)']) expect(html).toContain(s);
        // It is never a warning, however much could be given back.
        expect(fig({ totals: { ...totals, reclaimable: 990 }, state: 'ready' })).toContain('data-l="ok"');
    });
    test('the page offers the rest in a window, item by item', () => {
        const html = overview([{ host, loaded: true, containers: [ctr()] }], { disk: { totals, state: 'ready' } });
        expect(html).toContain('data-act="disk-more"');
        expect(html).toContain('[dockerpage.unused]: B(200)');
        for (const key of ['storage_images', 'storage_volumes', 'storage_cache']) expect(html).not.toContain(key);
        const win = diskModalHtml(totals, t, fmt);
        for (const key of ['storage_images', 'dockerpage.unused', 'storage_volumes', 'storage_cache', 'dockerpage.reclaimable', 'B(600)', 'B(200)', 'B(1000)']) expect(win).toContain(key);
    });
    test('while it is still being measured it does not pretend to know, and there is no window to open', () => {
        const html = fig({ totals: { ...totals, total: 0, hosts: 0 }, state: 'measuring' });
        expect(html).toContain('storage_measuring');
        expect(html).not.toContain('B(');
        expect(overview([{ host, loaded: true, containers: [] }])).not.toContain('disk-more');
    });
    test('an agent that cannot say asks to be updated', () => {
        expect(fig({ totals: { ...totals, total: 0, hosts: 0 }, state: 'unavailable' })).toContain('storage_old');
    });
    test('an empty Docker is zero, with no bar to read a share of nothing from', () => {
        const html = fig({ totals: { ...totals, total: 0, reclaimable: 0 }, state: 'ready' });
        expect(html).toContain('B(0)');
        expect(html).not.toContain('class="bar" data-l');
    });
});

describe('what a state looks like', () => {
    test('green running, amber when it needs a look, red when failing, grey stopped — never an accent one', () => {
        expect(dotTone(ctr())).toBe('ok');
        expect(dotTone(ctr({ Health: 'unhealthy' }))).toBe('bad');
        expect(dotTone(ctr({ State: 'restarting', Status: 'restarting' }))).toBe('warn');
        expect(dotTone(ctr({ State: 'paused', Status: 'paused' }))).toBe('warn');
        expect(dotTone(ctr({ State: 'exited', Status: 'stopped', ExitCode: 1 }))).toBe('bad');
        expect(dotTone(ctr({ State: 'exited', Status: 'stopped', ExitCode: 0 }))).toBe('');
        expect(cardHtml(view(ctr()), t, fmt)).not.toContain('accent');
    });

    test('a container whose check fails says so in place of its image, in a card and in a row', () => {
        for (const draw of [cardHtml, rowHtml]) {
            const html = draw(view(ctr({ Health: 'unhealthy' })), t, fmt);
            expect(html).toContain('dockerpage.why_unhealthy');
            expect(html).toContain('t-bad');
            expect(draw(view(ctr({ Health: 'healthy' })), t, fmt)).toContain('>nginx:1<');
        }
    });

    test('a health chip only when the container has a check', () => {
        expect(healthChip('', t)).toBe('');
        expect(healthChip(undefined, t)).toBe('');
        expect(healthChip('unhealthy', t)).toContain('chip--bad');
        expect(healthChip('starting', t)).toContain('chip--warn');
        expect(healthChip('healthy', t)).toContain('chip--ok');
    });

    test('a stopped card says how it ended, a running one has meters', () => {
        const stopped = cardHtml(view(ctr({ State: 'exited', Status: 'stopped', ExitCode: 137 })), t, fmt);
        expect(stopped).toContain('&quot;code&quot;:&quot;137&quot;');
        expect(stopped).toContain('is-bad');
        expect(stopped).not.toContain('is-off');
        expect(cardHtml(view(ctr({ State: 'exited', Status: 'stopped', ExitCode: 0 })), t, fmt)).toContain('is-off');
        expect(stopped).not.toContain('class="bar"');
        expect(cardHtml(view(ctr(), { stats: { CPUPercent: 5, MemPercent: 10, MemUsed: 9, MemLimit: 90 } }), t, fmt)).toContain('class="bar"');
    });

    test('the reason an item is on the attention list is in words', () => {
        expect(reasonText('failed', 137, t)).toContain('"code":"137"');
        expect(reasonText('unhealthy', undefined, t)).toContain('why_unhealthy');
    });
});

describe('the indicators against the real host', () => {
    const rows: HostRows[] = [{ host, loaded: true, containers: [ctr()] }];
    const o = { totals: dockerTotals(rows, { abc: { CPUPercent: 200, MemPercent: 0, MemUsed: 4e9, MemLimit: 8e9 } }), attention: [], projects: [], hosts: rows, cores: [2], mem: [], chart: false, hostNames: {}, disk: NO_DISK, linkOf: () => '', hostUse: {} };
    test('the threads of the hosts are said when they say them', () => {
        const html = overviewHtml({ ...o, capacity: { cores: 20, physical: 14, mem: 16e9 } }, t, fmt);
        expect(html).toContain('host_threads:{&quot;count&quot;:&quot;N(20)&quot;}');
    });
    test('with the size of the host the CPU is a share of its cores, and says how many it has', () => {
        const html = overviewHtml({ ...o, capacity: { cores: 8, physical: 0, mem: 16e9 } }, t, fmt);
        expect(html).toContain('N(25)');
        expect(html).toContain('host_threads:{&quot;count&quot;:&quot;N(8)&quot;}');
        expect(html).toContain('&quot;limit&quot;:&quot;B(16000000000)&quot;');
        expect(html).not.toContain('bar_scale');
    });
    test('without it the CPU is read against the chart and says so', () => {
        const html = overviewHtml({ ...o, capacity: null }, t, fmt);
        expect(html).toContain('bar_scale');
        expect(html).not.toContain('host_threads');
    });
});

describe('how it all stands, and the groups', () => {
    test('the page opens on what needs a look, and says all is well only when nothing does', () => {
        const calm = overview([{ host, loaded: true, containers: [ctr(), ctr({ Name: '/b', State: 'exited', Status: 'stopped' })] }]);
        expect(calm).toContain('infra.hero_ok');
        expect(calm).toContain('<b>N(1)<small>');
        const bad = overview([{ host, loaded: true, containers: [ctr({ Health: 'unhealthy' }), ctr({ Name: '/b', State: 'exited', Status: 'stopped', ExitCode: 1 })] }]);
        const hero = bad.slice(0, bad.indexOf('class="figs"'));
        expect(hero).toContain('data-tone="bad"');
        expect(hero).toContain('dockerpage.att_unhealthy');
        expect(hero).toContain('data-host="h1" data-name="web"');
        expect(hero).toContain('[infra.filter_warn]: N(2)');
    });

    test('a host that does not answer has no container to open from there', () => {
        const html = overview([{ host, loaded: true, containers: [], error: 'docker.connection_error' }]);
        const hero = html.slice(0, html.indexOf('class="figs"'));
        expect(hero).toContain('docker.connection_error');
        expect(hero).not.toContain('<button');
    });

    test('a project names its containers, each with the dot of its own state, and wears the worst', () => {
        const html = overview([{ host, loaded: true, containers: [ctr({ Project: 'media' }), ctr({ Name: '/db', Project: 'media', Health: 'unhealthy' })] }]);
        const row = html.slice(html.indexOf('data-project="media"')).split('</button>')[0]!;
        expect(row).toMatch(/^data-project="media"><span class="dot dot--bad">/);
        expect(row).toMatch(/dot--ok"><\/span><span class="cut">web</);
        expect(row).toMatch(/dot--bad"><\/span><span class="cut">db</);
    });

    test('a group head only when grouping, and the nameless group is called "no project"', () => {
        const u = { id: 'h1/web' } as never;
        const v = () => view(ctr());
        expect(inventoryHtml([{ name: '', units: [u] }], 'cards', v, t, fmt, false)).not.toContain('gpill');
        const html = inventoryHtml([{ name: '', units: [u] }], 'cards', v, t, fmt, true);
        expect(html).toContain('dockerpage.no_project');
    });

    test('the list view has a head row and rows; cards have neither', () => {
        const u = { id: 'h1/web' } as never;
        const list = inventoryHtml([{ name: '', units: [u] }], 'list', () => view(ctr()), t, fmt, false);
        expect(list).toContain('tr--h');
        expect(list).toContain('class="tr');
        expect(inventoryHtml([{ name: '', units: [u] }], 'cards', () => view(ctr()), t, fmt, false)).not.toContain('tr--h');
    });

    test('the selected container wears it', () => {
        expect(cardHtml(view(ctr(), { selected: true }), t, fmt)).toContain('is-sel');
        expect(cardHtml(view(ctr()), t, fmt)).not.toContain('is-sel');
    });

    test('the log viewer has the controls the page drives, the filter of lines with them', () => {
        const html = logViewerHtml(t, '1000');
        for (const id of ['lg-follow', 'lg-ts', 'lg-more', 'lg-copy', 'lg-box', 'lg-state', 'lg-note', 'lg-q']) expect(html).toContain(`id="${id}"`);
    });
});

describe('the containers beside the log', () => {
    const choice = (hostId: string, name: string, over = {}) => ({ hostId, hostName: `Host ${hostId}`, name, tone: 'ok' as const, ...over });
    test('are gathered by host, and the one being read is marked', () => {
        const html = logListHtml([choice('a', 'web'), choice('b', 'web'), choice('a', 'db')], 'b/web', t);
        expect([...html.matchAll(/data-log="([^"]+)"/g)].map(m => m[1])).toEqual(['a/web', 'a/db', 'b/web']);
        expect(html.match(/aria-current="true"/g)?.length).toBe(1);
        expect(html).toContain('data-log="b/web" aria-current="true"');
    });
    test('their names are text, and a search that finds none says so', () => {
        const evil = '<img src=x onerror=alert(1)>';
        expect(logListHtml([choice(evil, evil, { hostName: evil })], '', t)).not.toContain('<img');
        expect(logListHtml([], '', t)).toContain('infra.no_match');
    });
});

/** The names of the boxes of a page, in the order they are read. */
const boxes = (html: string): string[] => [...html.matchAll(/<h3 class="pill">([^<]*)<\/h3>/g)].map(m => m[1]!);

test('the boxes of the overview go in the order of the Proxmox one, with the hosts where it has its nodes', () => {
    const rows: HostRows[] = [{ host, loaded: true, containers: [ctr({ Project: 'media' })] }, { host: { ...host, id: 'h2' }, loaded: true, containers: [] }];
    const html = overview(rows);
    expect(boxes(html)).toEqual(['[infra.usage]', '[dockerpage.attention]', '[docker.hosts]', '[dockerpage.projects]']);
    expect(html.split('<div class="cells">')[1]!.split('</section>')[0]!.match(/data-hostcard=/g)).toHaveLength(2);
    expect(html).toContain('<div class="cells cells--wide"><button type="button" class="row row--meters" data-project="media"');
});
