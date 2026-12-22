import { describe, expect, test } from 'bun:test';
import {
    attentionRows, certText, cardHtml, causeCode, causeText, checksTabHtml, downLine, figures, outageSpan, CHECK_LINES, OUTAGE_LINES, drawerFooterHtml, drawerHeadHtml, muteMark,
    inventoryHtml, listHeadHtml, outagesPanelHtml, outagesTabHtml, overviewHtml, rowHtml, stateChips, summaryTabHtml,
    type FaceOf, type Fmt, type MonitoringSetup, type OutagesData, type OverviewData, type ServiceView, type T,
} from './MonitorPage.template';
import { attentionRowsHtml, figHtml } from '../infra/infra.template';
import { attentionList, certOf, fleetTotals,groupRows, readRow, RANGES, type Outage, type ServiceRow } from '../../../services/monitorPage';

const t: T = (key, params) => `[${key}${params ? ':' + Object.entries(params).map(([k, v]) => `${k}=${v}`).join(',') : ''}]`;
const fmt: Fmt = {
    num: n => `N(${n})`, avail: (p, d) => (p < 0 ? '—' : `A(${p}${d !== undefined ? ',' + d : ''})`), ms: n => (n === null ? '—' : `M(${n})`),
    span: s => `S(${s})`, one: s => `O(${s})`, ago: iso => (iso === 'now' ? '' : `G(${iso})`), date: iso => `D(${iso})`, clock: iso => `C(${iso})`, minute: iso => `Mi(${iso})`,
};
const evil = '<img src=x onerror=alert(1)>';

const row = (over: Partial<ServiceRow> & { name: string }): ServiceRow => readRow({
    item_id: 1, status: 'up', uptime_pct: 100, latency_ms: 100, avg_ms_24h: 100, url: 'plex.lan', board: 'Media', uptime_7d: 100, uptime_30d: 100, heartbeat: [], ...over,
});
const view = (r: ServiceRow, over: Partial<ServiceView> = {}): ServiceView => ({ row: r, face: '', selected: false, showBoard: false, ...over });
const setup = (over: Partial<MonitoringSetup> = {}): MonitoringSetup => ({ mode: 'background', interval_sec: 300, alerts_enabled: true, notify_methods: ['ntfy'], fail_threshold: 3, retention_days: 30, ...over });

const noFace: FaceOf = () => '';
/** The list of what needs a look, drawn. */
const attention = (rows: ServiceRow[], mode = 'background', face = noFace): string =>
    attentionRowsHtml(attentionRows(attentionList(rows, mode), new Map(rows.map(r => [r.item_id, r])), t, fmt, face), t);
/** The page over some services, as it opens. */
const overview = (rows: ServiceRow[], o: Partial<OverviewData> = {}): string => overviewHtml({
    totals: fleetTotals(rows), setup: setup(), attention: attentionList(rows, 'background'), rows: new Map(rows.map(r => [r.item_id, r])), response: [], chart: false, chartLoading: false,
    range: '24 h', ranges: RANGES, lowest: [], outages: { list: [], total: 0 }, faceOf: noFace, ...o,
}, t, fmt);
/** The outages tab over a hundred hours. */
const SINCE = Date.parse('2026-01-01T00:00:00Z');
const at = (h: number) => new Date(SINCE + h * 3600000).toISOString();
const outagesTab = (all: Outage[], o: Partial<OutagesData> = {}): string => outagesTabHtml({
    all, shown: all, range: '30 d', ranges: RANGES, filter: 'all', sinceMs: SINCE, nowMs: SINCE + 100 * 3600000, axis: ['x0', 'x1'], faceOf: noFace, ...o,
}, t, fmt);
/** The whole list under the timeline, one row each. */
const tableRows = (html: string): string[] => html.slice(html.indexOf('tbl--out')).split('<button').slice(1);

const noMarkup = (html: string, payload: string) => {
    expect(html).not.toContain(payload);
    expect(html).toContain('&lt;');
};

describe('what comes from the bookmark never becomes markup', () => {
    const bad = row({ name: evil, url: evil, board: evil, icon: evil });
    test('the card, the row and the group', () => {
        noMarkup(cardHtml(view(bad, { showBoard: true }), t, fmt), evil);
        noMarkup(rowHtml(view(bad), t, fmt), evil);
        noMarkup(inventoryHtml(groupRows([bad], true), 'cards', r => view(r), t, fmt), evil);
    });
    test('the panel head and its footer', () => {
        noMarkup(drawerHeadHtml({ row: bad, face: '' }, t, fmt), evil);
        expect(drawerFooterHtml(bad, t, fmt)).not.toContain('<img src=x');
    });
    test('attention, the page and the outages carry the name through escaping', () => {
        const down = { ...bad, status: 'down' as const, latency_ms: null };
        const outage: Outage = { item_id: 1, name: evil, start: at(1), end: null, duration_sec: 1, status_code: 0 };
        noMarkup(attention([down]), evil);
        noMarkup(overview([down], { lowest: [down], outages: { list: [outage], total: 1 } }), evil);
        noMarkup(outagesTab([outage]), evil);
    });
});

describe('the four indicators', () => {
    const rows = [
        row({ item_id: 1, name: 'a' }),
        row({ item_id: 2, name: 'b', status: 'down', latency_ms: null, uptime_pct: 90 }),
        row({ item_id: 3, name: 'c', latency_ms: 1300, avg_ms_24h: 300 }),
        row({ item_id: 4, name: 'd', status: 'none', latency_ms: null, avg_ms_24h: null, uptime_pct: -1, uptime_7d: -1, uptime_30d: -1 }),
    ];
    const totals = fleetTotals(rows);
    const draw = (tt = totals, st: MonitoringSetup | null = setup()) => figures(tt, st, [100, 200], t, fmt).map(figHtml);
    const html = draw().join('');
    const watched = (st: MonitoringSetup | null) => draw(totals, st)[3]!;

    test('services: how many answer of how many, and the rest as "label: N"', () => {
        expect(draw()[0]).toContain('<b>N(2)<small>[dockerpage.of_limit:limit=N(4)]</small></b>');
        expect(html).toContain('[monitorpage.down]: N(1)');
        expect(html).toContain('[monitorpage.slow]: N(1)');
        expect(draw(fleetTotals([rows[0]!, rows[3]!]))[0]).toContain('[monitor.status_unknown]: N(1)');
    });
    test('no figure in these is a count followed by a word', () => {
        expect(html).not.toMatch(/N\(\d+\) \[/);
    });
    test('availability and response', () => {
        expect(html).toContain('7 d: A(');
        expect(html).toContain('30 d: A(');
        expect(html).toContain('[monitorpage.slowest]: c');
    });
    test('without any data the figures say so instead of 0', () => {
        const none = draw(fleetTotals([rows[3]!]));
        expect(none[1]).toContain('<b>—</b>');
        expect(none.join('')).not.toContain('A(0');
    });
    test('monitoring on: how often, how long it is kept, who is told', () => {
        const k = watched(setup());
        expect(k).toContain('S(300)');
        expect(k).toContain('[monitorpage.kept:time=S(2592000)]');
        expect(k).toContain('[monitorpage.alerts:method=ntfy]');
    });
    test('alerts that do not go out are said to be off, and their threshold only counts while they do', () => {
        expect(watched(setup({ alerts_enabled: false }))).toContain('[monitorpage.alerts:method=[monitorpage.off]]');
        expect(overview([rows[0]!], { setup: setup({ alerts_enabled: false }) })).not.toContain('monitorpage.threshold');
        expect(overview([rows[0]!])).toContain('[monitorpage.threshold]: N(3)');
    });
    test('says every kind of channel the alerts go to, once each', () => {
        expect(watched(setup({ notify_methods: ['push', 'ntfy', 'ntfy', 'webhook'] }))).toContain('method=Push, ntfy, Webhook]');
    });
    test('monitoring off: it says it is live only', () => {
        const k = watched(setup({ mode: 'tab' }));
        expect(k).toContain('[monitorpage.live]');
        expect(k).toContain('[monitorpage.live_only]');
        expect(k).not.toContain('monitorpage.checked_every');
    });
    test('the way to the settings is there however it is set up', () => {
        for (const st of [setup(), setup({ alerts_enabled: false }), setup({ mode: 'tab' })]) expect(overview([rows[0]!], { setup: st })).toContain('data-act="settings"');
    });
});

describe('how it all stands', () => {
    const down = row({ item_id: 7, name: 'Immich', status: 'down', latency_ms: null, status_code: 502, uptime_pct: 90 });
    const flaky = row({ item_id: 8, name: 'Plex', uptime_pct: 95 });
    const fresh = row({ item_id: 9, name: 'New', status: 'none', latency_ms: null, uptime_pct: -1 });
    const hero = (html: string) => html.slice(0, html.indexOf('class="figs"'));
    test('opens on the worst, with the way to it, and counts the rest', () => {
        const top = hero(overview([flaky, down]));
        expect(top).toContain('data-tone="bad"');
        expect(top).toContain('[monitorpage.att_down:name=Immich]');
        expect(top).toContain('data-id="7"');
        expect(top).toContain('[infra.filter_warn]: N(2)');
    });
    test('all well says when it was last checked', () => {
        const top = hero(overview([row({ name: 'a', checked_at: '2026-01-01T00:00:00Z' }), row({ item_id: 2, name: 'b', checked_at: '2026-01-02T00:00:00Z' })]));
        expect(top).toContain('[monitorpage.hero_ok]');
        expect(top).toContain('G(2026-01-02T00:00:00Z)');
        expect(top).not.toContain('<button');
    });
    test('one that has not been checked yet is not a warning, unless none has been', () => {
        expect(hero(overview([row({ name: 'a' }), fresh]))).toContain('[monitorpage.hero_ok]');
        expect(hero(overview([fresh]))).toContain('[monitorpage.att_none:name=New]');
    });
});

describe('icons in place of the dots', () => {
    const face = (id: number | undefined) => (id === 7 ? '/api/icons/immich' : '');
    test('the attention list wears the service icon, and its severity is a dot at the end', () => {
        const r = row({ item_id: 7, name: 'Immich', status: 'down', latency_ms: null, status_code: 502, down_since: new Date(Date.now() - 28 * 60000).toISOString() });
        const html = attention([r], 'background', face);
        expect(html).toContain('/api/icons/immich');
        expect(html).toContain('class="dot dot--bad"');
        expect(attention([r])).toContain('face--none');
    });
    test('the lowest availability and the latest outages show the icon of each service', () => {
        const r = row({ item_id: 7, name: 'Immich', uptime_pct: 100 });
        const o: Outage = { item_id: 7, name: 'Immich', start: 'a', end: null, duration_sec: 600, status_code: 502 };
        const count = (over: Partial<OverviewData>) => overview([r], { faceOf: face, ...over }).match(/\/api\/icons\/immich/g)?.length ?? 0;
        expect(count({})).toBe(0);
        expect(count({ lowest: [r] })).toBe(1);
        expect(count({ outages: { list: [o], total: 1 } })).toBe(1);
    });
});

describe('attention', () => {
    test('a service that is down says since when and what it got back', () => {
        const r = row({ item_id: 7, name: 'Immich', status: 'down', latency_ms: null, status_code: 502, down_since: new Date(Date.now() - 28 * 60000).toISOString() });
        const html = attention([r]);
        expect(html).toContain('[monitorpage.att_down:name=Immich]');
        expect(html).toContain('time=O(');
        expect(html).toContain('cause=[monitorpage.cause_unavailable]');
        expect(html).toContain('data-id="7"');
    });
    test('a connection that was refused is "no answer", not "HTTP 0"', () => {
        const r = row({ item_id: 7, name: 'x', status: 'down', latency_ms: null, status_code: 0, down_since: new Date(Date.now() - 5 * 60000).toISOString() });
        expect(downLine(r, t, fmt)).toContain('[monitorpage.cause_none]');
        expect(downLine(r, t, fmt)).not.toContain('HTTP 0');
    });
    test('an outage that began seconds ago does not say "0 minutes"', () => {
        const r = row({ item_id: 7, name: 'x', status: 'down', latency_ms: null, status_code: 502, down_since: new Date(Date.now() - 10000).toISOString() });
        expect(downLine(r, t, fmt)).toContain('[monitorpage.just_now]');
        expect(downLine(r, t, fmt)).not.toContain('S(');
    });
    test('a slow one says what it takes now and what it usually takes', () => {
        const r = row({ item_id: 8, name: 'Nextcloud', latency_ms: 1300, avg_ms_24h: 300 });
        expect(attention([r])).toContain('now=M(1300),avg=M(300)');
    });
    test('without 24/7 the first thing it says is that, and it leads to the settings', () => {
        const html = attention([], 'tab');
        expect(html).toContain('[monitorpage.att_off]');
        expect(html).toContain('data-act="settings"');
    });
    test('nothing to say is said once', () => {
        expect(attention([])).toContain('[infra.all_ok]');
    });
});

describe('the inventory', () => {
    const up = row({ item_id: 1, name: 'Plex', uptime_pct: 99.9, latency_ms: 200, heartbeat: [{ status: 'up', at: 'a' }, { status: 'down', at: 'b' }] });
    const down = row({ item_id: 2, name: 'Immich', status: 'down', latency_ms: null, status_code: 0, uptime_pct: 87, down_since: new Date(Date.now() - 600000).toISOString() });
    const none = row({ item_id: 3, name: 'Blog', status: 'none', latency_ms: null, uptime_pct: -1, avg_ms_24h: null });

    test('the dot is the last thing in the head of a card, after its availability', () => {
        const html = cardHtml(view(up), t, fmt);
        expect(html.indexOf('class="pct')).toBeGreaterThan(-1);
        expect(html.indexOf('class="pct')).toBeLessThan(html.indexOf('class="dot'));
        expect(html.indexOf('class="dot')).toBeLessThan(html.indexOf('unit__b'));
    });
    test('an availability has a colour only when it is worth a look', () => {
        expect(cardHtml(view(row({ name: 'a', uptime_pct: 99 })), t, fmt)).toContain('pct dim');
        expect(cardHtml(view(row({ name: 'a', uptime_pct: 98.9 })), t, fmt)).toContain('pct t-warn');
        expect(cardHtml(view(row({ name: 'a', uptime_pct: 94.9 })), t, fmt)).toContain('pct t-bad');
    });
    test('a card carries its id, its address and, if asked, its board', () => {
        const html = cardHtml(view(up, { showBoard: true }), t, fmt);
        expect(html).toContain('data-id="1"');
        expect(html).toContain('plex.lan');
        expect(html).toContain('Media');
        expect(cardHtml(view(up), t, fmt)).not.toContain('· Media');
    });
    test('the heartbeat has a bar for every check, padded to the left with grey ones', () => {
        const html = cardHtml(view(up), t, fmt);
        expect(html.match(/<i class="d"/g)?.length).toBe(1);
        expect(html.match(/<i class="n"/g)?.length).toBe(28);
    });
    test('a service that is down says since when and why on its card', () => {
        const html = cardHtml(view(down), t, fmt);
        expect(html).toContain('is-bad');
        expect(html).not.toContain('is-off');
        expect(html).toContain('[monitorpage.att_down_sub');
        expect(html).toContain('[monitorpage.cause_none]');
    });
    test('one never checked says so, with no bars invented', () => {
        const html = cardHtml(view(none), t, fmt);
        expect(html).toContain('[monitorpage.no_checks]');
        expect(html).not.toContain('class="beats');
    });
    test('a service without a face gets the shell\'s placeholder; one with a face gets its image', () => {
        expect(cardHtml(view(up), t, fmt)).toContain('face--none');
        expect(cardHtml(view(up, { face: '/api/icons/p' }), t, fmt)).toContain('<img src="/api/icons/p"');
    });
    test('the list view has the same columns as its head', () => {
        const head = listHeadHtml(t);
        expect(head.match(/<span/g)?.length).toBe(5);
        // Name, address, availability, response and checks.
        const cells = rowHtml(view(up), t, fmt);
        for (const s of ['Plex', 'plex.lan', 'A(99.9)', 'M(200)', 'class="beats']) expect(cells).toContain(s);
    });
    test('boards become groups, and a board with nothing in it draws nothing', () => {
        const html = inventoryHtml(groupRows([up, down, none], true), 'cards', r => view(r), t, fmt);
        expect(html).toContain('gpill');
        expect(inventoryHtml([{ name: 'Empty', rows: [] }], 'cards', r => view(r), t, fmt)).toBe('');
    });
    test('the toolbar chips are running, down and no data', () => {
        expect(stateChips(t).map(c => c.id)).toEqual(['all', 'up', 'down', 'none']);
    });
});

describe('outages', () => {
    const list: Outage[] = [
        { item_id: 1, name: 'Immich', start: 'a', end: null, duration_sec: 600, status_code: 502 },
        { item_id: 2, name: 'Plex', start: 'b', end: 'c', duration_sec: 1200, status_code: 0 },
    ];
    test('an ongoing one says so; a closed one says how long and that it recovered', () => {
        const [going, closed] = tableRows(outagesTab(list));
        expect(going).toContain('[monitorpage.ongoing]');
        expect(closed).toContain('O(1200)');
        expect(closed).toContain('[monitorpage.resolved]');
        expect(closed).toContain('[monitorpage.cause_none]');
    });
    test('"when" reads as how long ago, and the exact moment it began is its tooltip', () => {
        expect(tableRows(outagesTab(list))[1]).toContain('title="D(b)">[monitorpage.ago:time=G(b)]<');
        // Even one that began a moment ago: there is still a moment to name, and no "ago" with nothing before it.
        expect(tableRows(outagesTab([{ ...list[0]!, start: 'now' }]))[0]).toContain('title="D(now)">[monitorpage.just_now]<');
    });
    test('the tab: its filters with their numbers, its ranges and the list', () => {
        const html = outagesTab(list, { shown: [list[0]!], filter: 'ongoing' });
        expect(html).toContain('data-ofilter="all" aria-pressed="false">[monitorpage.all_outages] <span class="n">N(2)</span>');
        expect(html).toContain('data-ofilter="ongoing" aria-pressed="true">[monitorpage.ongoing] <span class="n">N(1)</span>');
        expect(html).toContain('data-orange="7 d"');
        expect(tableRows(html)).toHaveLength(1);
    });
    test('the timeline has a line for each service, with its time down and its number of outages', () => {
        const many: Outage[] = [
            { item_id: 1, name: 'Immich', start: at(10), end: at(20), duration_sec: 600, status_code: 0 },
            { item_id: 1, name: 'Immich', start: at(50), end: at(51), duration_sec: 300, status_code: 0 },
            { item_id: 2, name: 'Plex', start: at(0), end: at(2), duration_sec: 7200, status_code: 0 },
        ];
        const lines = outagesTab(many).split('class="tl__r"').slice(1).map(x => x.split('</button>')[0]!);
        expect(lines).toHaveLength(2);
        // The one that was down the longest is first.
        expect(lines[0]).toContain('Plex');
        expect(lines[0]).toContain('<b>S(7200)</b>[monitor.incidents]: N(1)');
        expect(lines[1]).toContain('<b>O(900)</b>[monitor.incidents]: N(2)');
        expect(lines[1]!.match(/<i /g)?.length).toBe(2);
        expect(lines[1]).toContain('left:min(10.00%,100% - 4px);width:10.00%');
        // Choosing a line opens the service on its outages.
        expect(lines[1]).toContain('data-id="1" data-open-tab="outages"');
    });
    test('one still going is drawn up to now', () => {
        const html = outagesTab([{ item_id: 1, name: 'Immich', start: at(80), end: null, duration_sec: 1, status_code: 0 }]);
        expect(html).toContain('style="right:0;width:20.00%"');
        for (const x of ['x0', 'x1']) expect(html).toContain(`<span>${x}</span>`);
    });
    test('with none, it says there were none, and draws no timeline', () => {
        const html = outagesTab([]);
        expect(html).toContain('[monitor.no_incidents]');
        expect(html).not.toContain('class="tl"');
        expect(html).toContain('data-orange');
    });
    test('the latest outages box and the panel list have the same empty words', () => {
        expect(overview([row({ name: 'a' })])).toContain('[monitor.no_incidents]');
        expect(outagesPanelHtml([], t, fmt)).toContain('[monitor.no_incidents]');
    });
});

describe('the panel', () => {
    const r = row({ item_id: 5, name: 'Nextcloud', status_code: 200, checked_at: '2026-01-01T00:00:00Z', uptime_pct: 99.1, uptime_7d: 99.4, uptime_30d: 99.6 });
    test('three windows, a chart slot, the heartbeat and the facts', () => {
        const html = summaryTabHtml({ row: r, chart: true, range: '24 h', ranges: RANGES, setup: setup() }, t, fmt);
        expect(html).toContain('A(99.1,2)');
        expect(html).toContain('A(99.6,2)');
        expect(html).toContain('data-chart="service"');
        expect(html).toContain('data-range="7 d"');
        expect(html).toContain('D(2026-01-01T00:00:00Z)');
        expect(html).toContain('[monitorpage.threshold]');
    });
    test('without readings the chart says there is nothing yet', () => {
        expect(summaryTabHtml({ row: r, chart: false, range: '24 h', ranges: RANGES, setup: null }, t, fmt)).toContain('[monitor.no_data_yet]');
    });
    test('a window with no data shows a dash and no bar', () => {
        const html = summaryTabHtml({ row: { ...r, uptime_30d: -1 }, chart: false, range: '24 h', ranges: RANGES, setup: null }, t, fmt);
        expect(html).toContain('<b>—</b>');
    });
    test('the checks: newest first, a failure in red with what came back', () => {
        const html = checksTabHtml([
            { checked_at: 't1', up: true, latency_ms: 100, status_code: 200 },
            { checked_at: 't2', up: false, latency_ms: null, status_code: 502 },
        ], 2592000, t, fmt);
        expect(html.indexOf('C(t2)')).toBeLessThan(html.indexOf('C(t1)'));
        expect(html).toContain('class="t-bad" title="HTTP 502"');
        expect(html).toContain('cause_unavailable');
    });
    test('the footer: open the service (when it has an address) and clear its history, as icons with their names', () => {
        expect(drawerFooterHtml(r, t, fmt)).toContain('data-act="visit"');
        expect(drawerFooterHtml(r, t, fmt)).toContain('data-act="clear"');
        expect(drawerFooterHtml({ ...r, url: '' }, t, fmt)).not.toContain('data-act="visit"');
        expect(drawerFooterHtml(r, t, fmt)).toContain('aria-label="[monitorpage.open_service]"');
        expect(drawerFooterHtml(r, t, fmt)).toContain('<span>[monitorpage.mute]</span>');
    });
    test('the footer offers to mute, and the menu lists 1, 5 and 10 minutes, a number of the own and until turned on', () => {
        expect(drawerFooterHtml(r, t, fmt)).toContain('data-act="mute-menu"');
        expect(drawerFooterHtml(r, t, fmt)).not.toContain('role="menu"');
        const open = drawerFooterHtml(r, t, fmt, 'open');
        for (const m of ['data-mute="1"', 'data-mute="5"', 'data-mute="10"', 'data-mute="custom"', 'data-mute="0"']) expect(open).toContain(m);
        const custom = drawerFooterHtml(r, t, fmt, 'custom');
        expect(custom).toContain('id="mute-min"');
        expect(custom).toContain('data-act="mute-go"');
    });
    test('a muted service offers to turn its alerts back on, wears a bell and says until when', () => {
        const until = { ...r, muted: true, muted_until: '2026-12-20T10:00:00Z' };
        expect(drawerFooterHtml(until, t, fmt)).toContain('data-act="unmute"');
        expect(drawerFooterHtml(until, t, fmt)).not.toContain('data-act="mute-menu"');
        expect(drawerFooterHtml(until, t, fmt, 'open')).not.toContain('role="menu"');
        expect(muteMark(until, t, fmt)).toContain('monitorpage.muted_until:time=Mi(2026-12-20T10:00:00Z)');
        expect(muteMark({ ...r, muted: true, muted_until: null }, t, fmt)).toContain('aria-label="[monitorpage.muted]"');
        expect(muteMark(r, t, fmt)).toBe('');
        expect(cardHtml(view(until), t, fmt)).toContain('mute-ic');
        expect(rowHtml(view(until), t, fmt)).toContain('mute-ic');
        expect(cardHtml(view(r), t, fmt)).not.toContain('mute-ic');
    });
});

describe('what a person reads about an outage', () => {
    test('a status code becomes what it means; the code itself stays for a tooltip', () => {
        const want: [number, string][] = [[0, 'cause_none'], [401, 'cause_denied'], [403, 'cause_denied'], [404, 'cause_missing'], [408, 'cause_unavailable'],
            [502, 'cause_unavailable'], [503, 'cause_unavailable'], [504, 'cause_unavailable'], [500, 'cause_error'], [599, 'cause_error'], [418, 'cause_other'], [302, 'cause_other']];
        for (const [code, key] of want) {
            expect(causeText(code, t)).toBe(`[monitorpage.${key}]`);
            expect(causeText(code, t)).not.toMatch(/\d{3}/);
        }
        expect(causeCode(502)).toBe('HTTP 502');
        expect(causeCode(0)).toBe('');
    });
    test('a length of time is never seconds: under a minute says so, under an hour is one unit, then two', () => {
        expect(outageSpan(20, t, fmt)).toBe('[monitorpage.under_minute]');
        expect(outageSpan(1848, t, fmt)).toBe('O(1848)');
        expect(outageSpan(3600, t, fmt)).toBe('S(3600)');
    });
    test('a row is short: the length alone, the state in one word, the code in a tooltip', () => {
        const [html] = tableRows(outagesTab([{ item_id: 1, name: 'Plex', start: 'a', end: 'b', duration_sec: 1848, status_code: 502 }]));
        expect(html).toContain('>O(1848)<');
        expect(html).toContain('[monitorpage.resolved]');
        expect(html).toContain('title="HTTP 502"');
    });
    test('the whole list of outages and the one of checks name their columns', () => {
        const named = outagesTab([{ item_id: 1, name: 'Plex', start: 'a', end: 'b', duration_sec: 600, status_code: 0 }]);
        for (const k of ['col_service', 'col_cause', 'col_when', 'col_length']) expect(named).toContain(`[monitorpage.${k}]`);
        expect(named).toContain('[dockerpage.state]');
        const c = checksTabHtml([{ checked_at: 't', up: true, latency_ms: 1, status_code: 200 }] as never, 86400, t, fmt);
        for (const k of ['col_time', 'col_result']) expect(c).toContain(`[monitorpage.${k}]`);
    });
    test('the side panel shows the first lines and offers the rest; the window shows them all', () => {
        const list = Array.from({ length: OUTAGE_LINES + 5 }, (_, i) => ({ start: `s${i}`, end: `e${i}`, duration_sec: 600, status_code: 0 } as Outage));
        const few = outagesPanelHtml(list, t, fmt);
        expect(few.match(/class="row"/g)?.length).toBe(OUTAGE_LINES);
        expect(few).toContain('data-act="all-panel-outages"');
        expect(few).toContain(`N(${OUTAGE_LINES + 5})`);
        expect(outagesPanelHtml(list.slice(0, OUTAGE_LINES), t, fmt)).not.toContain('data-act=');
        const every = outagesPanelHtml(list, t, fmt, true);
        expect(every.match(/class="row"/g)?.length).toBe(OUTAGE_LINES + 5);
        expect(every).not.toContain('data-act=');
    });
    test('the side panel lists what is down first and then the newest outage first', () => {
        const mk = (start: string, end: string | null) => ({ start, end, duration_sec: 600, status_code: 0 } as Outage);
        const html = outagesPanelHtml([mk('2026-01-01T00:00:00Z', 'x'), mk('2026-01-03T00:00:00Z', 'x'), mk('2026-01-02T00:00:00Z', null)], t, fmt);
        const order = [...html.matchAll(/G\((2026-01-0\d)/g)].map(m => m[1].slice(-2));
        expect(order).toEqual(['02', '03', '01']);
    });
    test("a service's own list says why, when and for how long, and that one still going is not over", () => {
        const html = outagesPanelHtml([{ start: 'a', end: null, duration_sec: 120, status_code: 0 }, { start: 'b', end: 'c', duration_sec: 600, status_code: 502 }], t, fmt);
        const [going, over] = html.split('class="row"').slice(1);
        expect(going).toContain('[monitorpage.ongoing]');
        expect(going).toContain('dot--bad');
        expect(over).not.toContain('[monitorpage.ongoing]');
        expect(over).toContain('<b title="HTTP 502">[monitorpage.cause_unavailable]</b>');
        expect(over).toContain('G(b)');
        expect(over).toContain('Mi(b)');
        expect(over).toContain('<b>O(600)</b>');
    });
    test('a check says how it went in words, with the code only as a tooltip; a service panel says the result, not a code', () => {
        const checks = [{ checked_at: 't2', up: false, latency_ms: null, status_code: 502 }, { checked_at: 't1', up: true, latency_ms: 90, status_code: 200 }];
        const html = checksTabHtml(checks as never, 86400, t, fmt);
        expect(html).toContain('title="HTTP 502"');
        expect(html).toContain('[monitorpage.cause_unavailable]');
        expect(html).toContain('[monitorpage.check_ok]');
        expect(html).not.toMatch(/>502</);
        expect(html).not.toMatch(/>200</);
        const facts = summaryTabHtml({ row: row({ name: 'Plex', status_code: 200, checked_at: 'x' }), chart: false, range: '24 h', ranges: RANGES, setup: null }, t, fmt);
        expect(facts).toContain('[monitorpage.check_ok]');
        expect(facts).not.toContain('f_code');
    });
    test('the checks list does the same', () => {
        const checks = Array.from({ length: CHECK_LINES + 3 }, (_, i) => ({ checked_at: `t${i}`, up: true, latency_ms: 10, status_code: 200 }));
        const few = checksTabHtml(checks as never, 86400, t, fmt);
        expect(few.match(/class="chk"/g)?.length).toBe(CHECK_LINES);
        expect(few).toContain('data-act="all-checks"');
        expect(checksTabHtml(checks as never, 86400, t, fmt, true).match(/class="chk"/g)?.length).toBe(CHECK_LINES + 3);
    });
});

describe('a box waiting for its answer says so, and does not say there is nothing', () => {
    const r = row({ name: 'a' });
    test('the outages box', () => {
        const waiting = overview([r], { outages: null });
        expect(waiting).toContain('[general.loading]');
        expect(waiting).not.toContain('[monitor.no_incidents]');
        expect(overview([r])).toContain('[monitor.no_incidents]');
    });
    test('the fleet chart', () => {
        expect(overview([r], { chartLoading: true })).toContain('[general.loading]');
        expect(overview([r])).toContain('[dockerpage.collecting]');
    });
});

describe('the checks tab when the server sent only the newest', () => {
    const many = Array.from({ length: CHECK_LINES }, (_, i) => ({ checked_at: `2026-11-01T10:${String(i).padStart(2, '0')}:00Z`, up: true, latency_ms: 10, status_code: 200 }));
    test('offers all of them by the number the range has, not by the lines it was given', () => {
        const html = checksTabHtml(many, 86400, t, fmt, false, 43158);
        expect(html).toContain('data-act="all-checks"');
        expect(html).toContain('N(43158)');
    });
    test('without a total, the lines it has are all there are, as before', () => {
        expect(checksTabHtml(many, 86400, t, fmt)).not.toContain('data-act="all-checks"');
    });
});

describe('certificates', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    const inDays = (d: number) => new Date(now + d * 86400000).toISOString();

    test('two weeks is the line, a started day counts, and past it is expired', () => {
        expect(certOf(row({ name: 'a', cert_expires_at: inDays(14.1) }), now)).toMatchObject({ state: 'fine', days: 15 });
        expect(certOf(row({ name: 'a', cert_expires_at: inDays(14) }), now)).toMatchObject({ state: 'soon', days: 14 });
        expect(certOf(row({ name: 'a', cert_expires_at: inDays(0.01) }), now)).toMatchObject({ state: 'soon', days: 1 });
        expect(certOf(row({ name: 'a', cert_expires_at: inDays(-1) }), now)).toMatchObject({ state: 'expired', days: 0 });
    });

    test('a service with no certificate, or a date that cannot be read, has none', () => {
        expect(certOf(row({ name: 'a' }), now)).toBeNull();
        expect(certOf(row({ name: 'a', cert_expires_at: 'soon' }), now)).toBeNull();
    });

    test('one near its end or past it needs a look, whether or not the service answers; a distant one does not', () => {
        const list = (days: number, status: 'up' | 'down' = 'up') =>
            attentionList([row({ name: 'Shop', status, cert_expires_at: new Date(Date.now() + days * 86400000).toISOString() })], 'background').map(a => a.kind);
        expect(list(3)).toEqual(['cert']);
        expect(list(-3)).toEqual(['cert']);
        expect(list(90)).toEqual([]);
        expect(list(3, 'down')).toEqual(['down', 'cert']);
    });

    test('the panel says until when it is valid, and the warning names the service', () => {
        const far = row({ name: 'Shop', cert_expires_at: new Date(Date.now() + 90 * 86400000).toISOString() });
        expect(certText(certOf(far)!, t, fmt)).toStartWith('[monitorpage.cert_valid:date=D(');
        const near = row({ name: 'Shop', cert_expires_at: new Date(Date.now() + 3 * 86400000).toISOString() });
        const html = attention([near]);
        expect(html).toContain('[monitorpage.cert] · Shop');
        expect(html).toContain('monitorpage.cert_soon:date=D(');
        expect(html).toContain('days=N(3)');
    });
});

describe('why a service did not answer', () => {
    test('with no status code, the recorded reason is the cause', () => {
        for (const reason of ['dns', 'timeout', 'refused', 'unreachable', 'tls', 'blocked']) {
            expect(causeText(0, t, reason)).toBe(`[monitorpage.cause_${reason}]`);
        }
    });

    test('a reason it has no words for, or none, is "no answer"', () => {
        for (const reason of ['other', '', undefined, 'something-newer']) {
            expect(causeText(0, t, reason)).toBe('[monitorpage.cause_none]');
        }
    });

    test('a status code explains itself', () => {
        expect(causeText(502, t, 'dns')).toBe('[monitorpage.cause_unavailable]');
    });

    test('a check that passed through the port says so instead of calling it OK', () => {
        const html = checksTabHtml([{ checked_at: 'a', up: true, latency_ms: 3, status_code: 0, failure: 'tls' }], 86400, t, fmt);
        expect(html).toContain('[monitorpage.check_port:cause=[monitorpage.cause_tls]]');
        expect(html).not.toContain('[monitorpage.check_ok]');
    });

    test('a check that was answered, or one recorded before reasons were kept, is still OK', () => {
        for (const check of [{ status_code: 200 }, { status_code: 0 }]) {
            const html = checksTabHtml([{ checked_at: 'a', up: true, latency_ms: 3, ...check }], 86400, t, fmt);
            expect(html).toContain('[monitorpage.check_ok]');
        }
    });

    test('a failed check and an outage give the reason', () => {
        const lines = checksTabHtml([{ checked_at: 'a', up: false, latency_ms: null, status_code: 0, failure: 'dns' }], 86400, t, fmt);
        expect(lines).toContain('[monitorpage.cause_dns]');
        const outage: Outage = { start: 'a', end: null, duration_sec: 60, status_code: 0, failure: 'refused' };
        expect(outagesPanelHtml([outage], t, fmt)).toContain('[monitorpage.cause_refused]');
    });

    test('the reason reaches the row the page draws from', () => {
        expect(readRow({ item_id: 1, failure: 'timeout' }).failure).toBe('timeout');
        expect(readRow({ item_id: 1 }).failure).toBe('');
    });
});
