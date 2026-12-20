import { describe, expect, test } from 'bun:test';
import {
    attentionHtml, certText, cardHtml, causeCode,chartCardForFleet, causeText, checksTabHtml, downLine, moreHtml, outageServiceCardHtml, outageServiceTableHtml, outageSpan, outageTableHtml, CHECK_LINES, OUTAGE_LINES, drawerFooterHtml, drawerHeadHtml, muteMark, inventoryHtml, kpisHtml, latestOutagesBoxHtml, listHeadHtml, lowestBoxHtml,
    monitoringKpi, outageRowHtml, outagesPanelHtml, outagesTabHtml, rowHtml, stateChips, summaryHtml, summaryTabHtml, type Fmt, type MonitoringSetup, type ServiceView, type T,
} from './MonitorPage.template';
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
    test('attention and outages carry the name through escaping', () => {
        const items = attentionList([{ ...bad, status: 'down', latency_ms: null }], 'background');
        noMarkup(attentionHtml(items, new Map([[bad.item_id, { ...bad, status: 'down' as const }]]), t, fmt), evil);
        noMarkup(outageRowHtml({ item_id: 1, name: evil, start: 's', end: null, duration_sec: 1, status_code: 0 }, true, t, fmt), evil);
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
    const html = kpisHtml(totals, setup(), { avail: [99, 98], response: [100, 200] }, t, fmt);

    test('services: how many are running of how many, and each kind as "label: N"', () => {
        expect(html).toContain('N(2)');
        expect(html).toContain('/ N(4)');
        expect(html).toContain('[infra.filter_up]: N(2)');
        expect(html).toContain('[monitorpage.down]: N(1)');
        expect(html).toContain('[monitorpage.slow]: N(1)');
        expect(html).toContain('[monitor.status_unknown]: N(1)');
    });
    test('no figure in these is a count followed by a word', () => {
        expect(html).not.toMatch(/N\(\d+\) \[/);
    });
    test('availability and response', () => {
        expect(html).toContain('7 d: A(');
        expect(html).toContain('[monitor.avg_24h]');
        expect(html).toContain('[monitorpage.slowest]: c');
    });
    test('without any data the figures say so instead of 0', () => {
        const none = kpisHtml(fleetTotals([rows[3]]), setup(), { avail: [], response: [] }, t, fmt);
        expect(none).toContain('—');
        expect(none).not.toContain('A(0');
    });
    test('monitoring on: 24/7, how often, how long it is kept, who is told', () => {
        const k = monitoringKpi(setup(), t, fmt);
        expect(k).toContain('24/7');
        expect(k).toContain('[monitorpage.every:time=S(300)]');
        expect(k).toContain('[monitorpage.kept:time=S(2592000)]');
        expect(k).toContain('[monitorpage.alerts:method=ntfy]');
        expect(k).toContain('data-act="settings"');
    });
    test('alerts and their threshold are not mentioned until the person turns alerts on', () => {
        for (const k of [monitoringKpi(setup({ alerts_enabled: false }), t, fmt), monitoringKpi(setup({ alerts_enabled: false, notify_methods: ['ntfy'] }), t, fmt), monitoringKpi(setup({ mode: 'tab' }), t, fmt)]) {
            expect(k).not.toContain('monitorpage.alerts');
            expect(k).not.toContain('monitorpage.threshold');
            expect(k).not.toContain('monitorpage.off');
            expect(k).toContain('data-act="settings"');
        }
        const on = monitoringKpi(setup({ alerts_enabled: true, notify_methods: ['ntfy'], fail_threshold: 3 }), t, fmt);
        expect(on).toContain('[monitorpage.alerts:method=');
        expect(on).toContain('[monitorpage.threshold]: N(3)');
    });
    test('says every kind of channel the alerts go to, once each', () => {
        const several = monitoringKpi(setup({ alerts_enabled: true, notify_methods: ['push', 'ntfy', 'ntfy', 'webhook'] }), t, fmt);
        expect(several).toContain('Push, ntfy, Webhook');
        expect(several.match(/ntfy/g)?.length).toBe(1);
    });
    test('monitoring off: the page says it is live only, and offers the way to turn it on', () => {
        const k = monitoringKpi(setup({ mode: 'tab' }), t, fmt);
        expect(k).toContain('[monitorpage.live]');
        expect(k).toContain('[monitorpage.live_only]');
        expect(k).not.toContain('24/7');
        expect(k).toContain('data-act="settings"');
    });
    test('the header line follows the same "label: N" rule', () => {
        const s = summaryHtml(totals, t, fmt);
        expect(s).toContain('[monitorpage.down]: <b>N(1)</b>');
        expect(s).toContain('[monitorpage.slow]: <b>N(1)</b>');
    });
});

describe('icons in place of the dots', () => {
    const face = (id: number | undefined) => (id === 7 ? '/api/icons/immich' : '');
    test('the attention list wears the service icon and keeps the severity on the row', () => {
        const r = row({ item_id: 7, name: 'Immich', status: 'down', latency_ms: null, status_code: 502, down_since: new Date(Date.now() - 28 * 60000).toISOString() });
        const html = attentionHtml(attentionList([r], 'background'), new Map([[7, r]]), t, fmt, face);
        expect(html).toContain('/api/icons/immich');
        expect(html).toContain('attn__row--bad');
        expect(html).not.toContain('class="dot');
        expect(attentionHtml(attentionList([r], 'background'), new Map([[7, r]]), t, fmt)).toContain('class="dot dot--bad"');
    });
    test('the lowest availability and the latest outages show the icon of each service', () => {
        const r = row({ item_id: 7, name: 'Immich', uptime_30d: 90 });
        expect(lowestBoxHtml([r], t, fmt, face)).toContain('/api/icons/immich');
        expect(lowestBoxHtml([r], t, fmt)).not.toContain('/api/icons/immich');
        const o: Outage = { item_id: 7, name: 'Immich', start: 'a', end: null, duration_sec: 600, status_code: 502 };
        const html = latestOutagesBoxHtml([o], t, fmt, 1, false, face);
        expect(html).toContain('/api/icons/immich');
        expect(html).not.toContain('<span class="dot dot--bad');
    });
    test('the settings link is text at the foot of the card, not a pill among the chips', () => {
        const k = monitoringKpi(setup(), t, fmt);
        expect(k).toContain('class="kpi__more" data-act="settings"');
        expect(k).not.toContain('chip--link');
    });
});

describe('attention', () => {
    test('a service that is down says since when and what it got back', () => {
        const r = row({ item_id: 7, name: 'Immich', status: 'down', latency_ms: null, status_code: 502, down_since: new Date(Date.now() - 28 * 60000).toISOString() });
        const html = attentionHtml(attentionList([r], 'background'), new Map([[7, r]]), t, fmt);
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
        expect(attentionHtml(attentionList([r], 'background'), new Map([[8, r]]), t, fmt)).toContain('now=M(1300),avg=M(300)');
    });
    test('without 24/7 the first thing it says is that, and it leads to the settings', () => {
        const html = attentionHtml(attentionList([], 'tab'), new Map(), t, fmt);
        expect(html).toContain('[monitorpage.att_off]');
        expect(html).toContain('data-act="settings"');
    });
    test('nothing to say is said once', () => {
        expect(attentionHtml([], new Map(), t, fmt)).toContain('[infra.all_ok]');
    });
});

describe('the inventory', () => {
    const up = row({ item_id: 1, name: 'Plex', uptime_pct: 99.9, latency_ms: 200, heartbeat: [{ status: 'up', at: 'a' }, { status: 'down', at: 'b' }] });
    const down = row({ item_id: 2, name: 'Immich', status: 'down', latency_ms: null, status_code: 0, uptime_pct: 87, down_since: new Date(Date.now() - 600000).toISOString() });
    const none = row({ item_id: 3, name: 'Blog', status: 'none', latency_ms: null, uptime_pct: -1, avg_ms_24h: null });

    test('the dot is the last thing in the tail of a card, after its availability', () => {
        const html = cardHtml(view(up), t, fmt);
        const tail = html.slice(html.indexOf('unit__tail'));
        expect(tail.indexOf('class="chip')).toBeLessThan(tail.indexOf('class="dot'));
        expect(html.slice(0, html.indexOf('unit__tail'))).not.toContain('class="dot');
    });
    test('every card holds its status in one block and the heartbeat after it, whatever the state', () => {
        for (const r of [up, down, none]) {
            const html = cardHtml(view(r), t, fmt);
            expect(html).toContain('class="unit__st"');
            if (r !== none) expect(html.indexOf('class="beats')).toBeGreaterThan(html.indexOf('</div>', html.indexOf('class="unit__st"')));
        }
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
        expect(html).toContain('is-off');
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
        expect(head.match(/<span/g)?.length).toBe(7);
        expect(rowHtml(view(up), t, fmt)).toContain('[status.online]');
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
        expect(outageRowHtml(list[0], true, t, fmt)).toContain('[monitorpage.ongoing]');
        const closed = outageRowHtml(list[1], true, t, fmt);
        expect(closed).toContain('O(1200)');
        expect(closed).toContain('[monitorpage.resolved]');
        expect(closed).toContain('[monitorpage.cause_none]');
    });
    test('"when" reads as how long ago, and the exact moment it began is its tooltip', () => {
        expect(outageRowHtml(list[1], true, t, fmt)).toContain('<span class="cell" title="D(b)">[monitorpage.ago:time=G(b)]</span>');
        // A line with no service column (the side panel's) says it the same way.
        expect(outageRowHtml(list[0], false, t, fmt)).toContain('title="D(a)"');
        // Even one that began a moment ago: there is still a moment to name.
        expect(outageRowHtml({ ...list[0], start: 'now' }, true, t, fmt)).toContain('<span class="cell" title="D(now)">[monitorpage.just_now]</span>');
    });
    test('one that began a moment ago does not say "ago" with nothing before it', () => {
        expect(outageRowHtml({ ...list[0], start: 'now' }, true, t, fmt)).toContain('[monitorpage.just_now]');
    });
    test('the tab: totals, filters and the list', () => {
        const html = outagesTabHtml(list, list, '30 d', RANGES, 'all', t, fmt);
        expect(html).toContain('data-ofilter="ongoing"');
        expect(html).toContain('data-orange="7 d"');
        // Three facts to act on: how many and how many services, who suffered most, the longest one.
        expect(html).toContain('[monitorpage.out_affected]: N(2)');
        expect(html).toContain('[monitorpage.out_most]');
        expect(html).toContain('[monitorpage.out_longest]');
        expect(html).toContain('O(1200)');
        expect(html).toContain('Plex');
        expect(html).not.toContain('out_mean');
    });
    test('the summary of the tab names the service that suffered most, with its count and its time down', () => {
        const many: Outage[] = [
            { item_id: 1, name: 'Immich', start: 'a', end: 'b', duration_sec: 600, status_code: 0 },
            { item_id: 1, name: 'Immich', start: 'c', end: 'd', duration_sec: 300, status_code: 0 },
            { item_id: 2, name: 'Plex', start: 'e', end: 'f', duration_sec: 7200, status_code: 0 },
        ];
        const html = outagesTabHtml(many, many, '30 d', RANGES, 'all', t, fmt);
        expect(html).toMatch(/out_most\]<\/span><b class="num" title="Immich">Immich<\/b><small>\[monitor.incidents\]: N\(2\) · \[monitorpage.out_downtime\]: O\(900\)/);
        expect(html).toMatch(/out_longest\]<\/span><b class="num">S\(7200\)<\/b><small>Plex/);
    });
    test('with none, it says there were none and shows no zero-length mean', () => {
        const html = outagesTabHtml([], [], '24 h', RANGES, 'all', t, fmt);
        expect(html).toContain('[monitor.no_incidents]');
        expect(html).toContain('—');
    });
    test('the latest outages box and the panel list have the same empty words', () => {
        expect(latestOutagesBoxHtml([], t, fmt, 0)).toContain('[monitor.no_incidents]');
        expect(outagesPanelHtml([], t, fmt)).toContain('[monitor.no_incidents]');
    });
});

describe('the panel', () => {
    const r = row({ item_id: 5, name: 'Nextcloud', status_code: 200, checked_at: '2026-01-01T00:00:00Z', uptime_pct: 99.1, uptime_7d: 99.4, uptime_30d: 99.6 });
    test('three windows, a chart slot, the heartbeat and the facts', () => {
        const html = summaryTabHtml({ row: r, chart: '<svg id="c"></svg>', range: '24 h', ranges: RANGES, setup: setup() }, t, fmt);
        expect(html).toContain('A(99.1,2)');
        expect(html).toContain('A(99.6,2)');
        expect(html).toContain('<svg id="c">');
        expect(html).toContain('data-range="7 d"');
        expect(html).toContain('D(2026-01-01T00:00:00Z)');
        expect(html).toContain('[monitorpage.threshold]');
    });
    test('without readings the chart says there is nothing yet', () => {
        expect(summaryTabHtml({ row: r, chart: '', range: '24 h', ranges: RANGES, setup: null }, t, fmt)).toContain('[monitor.no_data_yet]');
    });
    test('a window with no data shows a dash and no bar', () => {
        const html = summaryTabHtml({ row: { ...r, uptime_30d: -1 }, chart: '', range: '24 h', ranges: RANGES, setup: null }, t, fmt);
        expect(html).toContain('<b>—</b>');
    });
    test('the checks: newest first, a failure in red with what came back', () => {
        const html = checksTabHtml([
            { checked_at: 't1', up: true, latency_ms: 100, status_code: 200 },
            { checked_at: 't2', up: false, latency_ms: null, status_code: 502 },
        ], 2592000, t, fmt);
        expect(html.indexOf('C(t2)')).toBeLessThan(html.indexOf('C(t1)'));
        expect(html).toContain('class="bad"');
        expect(html).toContain('cause_unavailable');
    });
    test('the footer: open the service (when it has an address) and clear its history, as icons with their names', () => {
        expect(drawerFooterHtml(r, t, fmt)).toContain('data-act="visit"');
        expect(drawerFooterHtml(r, t, fmt)).toContain('data-act="clear"');
        expect(drawerFooterHtml({ ...r, url: '' }, t, fmt)).not.toContain('data-act="visit"');
        expect(drawerFooterHtml(r, t, fmt)).toContain('aria-label="[monitorpage.open_service]"');
        expect(drawerFooterHtml(r, t, fmt)).toContain('<span class="act__t">[monitorpage.open_service]</span>');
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
        const html = outageRowHtml({ item_id: 1, name: 'Plex', start: 'a', end: 'b', duration_sec: 1848, status_code: 502 } as Outage, true, t, fmt);
        expect(html).toContain('>O(1848)<');
        expect(html).toContain('[monitorpage.resolved]');
        expect(html).not.toContain('monitor.ev_recovered');
        expect(html).toContain('title="HTTP 502"');
    });
    test('every table of outages and of checks names its columns', () => {
        const o = [{ item_id: 1, name: 'Plex', start: 'a', end: 'b', duration_sec: 600, status_code: 0 } as Outage];
        const named = outageTableHtml(o, true, t, fmt);
        for (const k of ['col_service', 'col_cause', 'col_when', 'col_length']) expect(named).toContain(`[monitorpage.${k}]`);
        expect(named).toContain('[dockerpage.state]');
        const panel = outageTableHtml(o, false, t, fmt);
        expect(panel).not.toContain('col_service');
        expect(panel).toContain('[monitorpage.col_length]');
        expect(outagesPanelHtml(o, t, fmt)).toContain('tr--h');
        const c = checksTabHtml([{ checked_at: 't', up: true, latency_ms: 1, status_code: 200 }] as never, 86400, t, fmt);
        for (const k of ['col_time', 'col_result']) expect(c).toContain(`[monitorpage.${k}]`);
        // The code is a tooltip, not a column: what a person reads is what happened.
        expect(c).not.toContain('col_code');
    });
    test('the "view all" button appears only when there is more than what is shown', () => {
        expect(moreHtml('all-x', 6, 6, t, fmt)).toBe('');
        expect(moreHtml('all-x', 6, 67, t, fmt)).toContain('data-act="all-x"');
        expect(moreHtml('all-x', 6, 67, t, fmt)).toContain('N(67)');
    });
    test('the side panel shows the first lines and offers the rest; the window shows them all', () => {
        const list = Array.from({ length: OUTAGE_LINES + 5 }, (_, i) => ({ start: `s${i}`, end: `e${i}`, duration_sec: 600, status_code: 0 } as Outage));
        const few = outagesPanelHtml(list, t, fmt);
        expect(few.match(/class="tr" data-noopen/g)?.length).toBe(OUTAGE_LINES);
        expect(few).toContain('data-act="all-panel-outages"');
        const every = outagesPanelHtml(list, t, fmt, true);
        expect(every.match(/class="tr" data-noopen/g)?.length).toBe(OUTAGE_LINES + 5);
        expect(every).not.toContain('data-act=');
    });
    test('the side panel lists what is down first and then the newest outage first', () => {
        const mk = (start: string, end: string | null) => ({ start, end, duration_sec: 600, status_code: 0 } as Outage);
        const html = outagesPanelHtml([mk('2026-01-01T00:00:00Z', 'x'), mk('2026-01-03T00:00:00Z', 'x'), mk('2026-01-02T00:00:00Z', null)], t, fmt);
        const order = [...html.matchAll(/G\((2026-01-0\d)/g)].map(m => m[1].slice(-2));
        expect(order).toEqual(['02', '03', '01']);
    });
    test('the outages tab groups by service: one card each with its number of outages, or a table, as the person chose', () => {
        const list = [
            { item_id: 1, name: 'Plex', start: 'a', end: null, duration_sec: 0, status_code: 0 } as Outage,
            { item_id: 1, name: 'Plex', start: 'b', end: 'c', duration_sec: 600, status_code: 503 } as Outage,
            { item_id: 2, name: 'Immich', start: 'd', end: 'e', duration_sec: 300, status_code: 0 } as Outage,
        ];
        const cards = outagesTabHtml(list, list, '30 d', RANGES, 'all', t, fmt);
        expect(cards).toContain('class="cards"');
        expect(cards.match(/unit--svcout/g)?.length).toBe(2);
        expect(cards).toContain('data-id="1" data-open-tab="outages"');
        expect(cards).toContain('<b>N(2)</b>');
        // On the page itself, as the services are, so a row holds as many cards as theirs; only the table lives in a box.
        expect(cards).not.toContain('class="box"');
        expect(cards).toContain('data-view="cards"');
        expect(cards).toContain('data-view="list"');
        const table = outagesTabHtml(list, list, '30 d', RANGES, 'all', t, fmt, 'list');
        expect(table).toContain('tbl--svc');
        expect(table.match(/data-open-tab="outages"/g)?.length).toBe(2);
        expect(table).toContain('class="box"');
        expect(table).not.toContain('unit--svcout');
    });
    test("a service's card names its outages, its time without service and the last one, and says when it is down now", () => {
        const g = { id: 1, name: 'Plex', count: 22, ongoing: true, downSec: 7200, lastStart: 'x' };
        const down = outageServiceCardHtml(g, 'face.png', t, fmt);
        expect(down).toContain('is-off');
        expect(down).toContain('[monitorpage.ongoing]');
        expect(down).toContain('<b>N(22)</b>');
        expect(down).toContain('S(7200)');
        expect(down).toContain('[monitorpage.out_last]');
        expect(down).toContain('face.png');
        const quiet = outageServiceCardHtml({ ...g, ongoing: false }, '', t, fmt);
        expect(quiet).not.toContain('is-off');
        expect(quiet).not.toContain('[monitorpage.ongoing]');
        expect(outageServiceTableHtml([g], t, fmt)).toContain('tr--h');
    });
    test("the longest outage shows its length, never a state, and says it is not over when it is not", () => {
        const going: Outage[] = [{ item_id: 1, name: 'Immich', start: 'a', end: null, duration_sec: 28800, status_code: 0 }, { item_id: 2, name: 'Plex', start: 'b', end: 'c', duration_sec: 600, status_code: 0 }];
        const html = outagesTabHtml(going, going, '30 d', RANGES, 'all', t, fmt);
        expect(html).toMatch(/out_longest\]<\/span><b class="num">S\(28800\)<\/b><small>Immich · \[monitorpage.ongoing\]/);
        expect(html).not.toMatch(/out_longest\][^]*?<b class="num">\[monitorpage.ongoing\]/);
        const over: Outage[] = [{ item_id: 2, name: 'Plex', start: 'b', end: 'c', duration_sec: 600, status_code: 0 }];
        expect(outagesTabHtml(over, over, '30 d', RANGES, 'all', t, fmt)).toMatch(/out_longest\]<\/span><b class="num">O\(600\)<\/b><small>Plex · \[monitorpage.ago:time=G\(b\)\]/);
    });
    test("a service's own table has no service and no state column: a line still going says Down where its length would be", () => {
        const o = [{ start: 'a', end: null, duration_sec: 0, status_code: 0 } as Outage, { start: 'b', end: 'c', duration_sec: 600, status_code: 0 } as Outage];
        const html = outageTableHtml(o, false, t, fmt);
        expect(html).not.toContain('col_service');
        expect(html).not.toContain('dockerpage.state');
        expect(html).not.toContain('monitorpage.resolved');
        expect(html).toContain('[monitorpage.ongoing]');
        expect(html).toContain('>O(600)<');
        const cells = (row: string) => (row.match(/<span class="cell"/g) || []).length;
        expect(html.split('<button').slice(1).map(cells)).toEqual([3, 3]);
    });
    test('a check says how it went in words, with the code only as a tooltip; a service panel says the result, not a code', () => {
        const checks = [{ checked_at: 't2', up: false, latency_ms: null, status_code: 502 }, { checked_at: 't1', up: true, latency_ms: 90, status_code: 200 }];
        const html = checksTabHtml(checks as never, 86400, t, fmt);
        expect(html).toContain('title="HTTP 502"');
        expect(html).toContain('[monitorpage.cause_unavailable]');
        expect(html).toContain('[monitorpage.check_ok]');
        expect(html).not.toMatch(/>502</);
        expect(html).not.toMatch(/>200</);
        const facts = summaryTabHtml({ row: row({ name: 'Plex', status_code: 200, checked_at: 'x' }), chart: '', range: '24 h', ranges: RANGES, setup: null }, t, fmt);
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
    test('the outages box', () => {
        const waiting = latestOutagesBoxHtml([], t, fmt, 0, true);
        expect(waiting).toContain('[general.loading]');
        expect(waiting).not.toContain('[monitor.no_incidents]');
        expect(latestOutagesBoxHtml([], t, fmt, 0)).toContain('[monitor.no_incidents]');
    });
    test('the fleet chart', () => {
        expect(chartCardForFleet('', '24 h', RANGES, t, true)).toContain('[general.loading]');
        expect(chartCardForFleet('', '24 h', RANGES, t)).toContain('[dockerpage.collecting]');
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
        // Renewed every few days: never "soon", but still expired once it has.
        expect(certOf(row({ name: 'a', cert_expires_at: inDays(2), cert_short_lived: true }), now)).toMatchObject({ state: 'fine', days: 2 });
        expect(certOf(row({ name: 'a', cert_expires_at: inDays(-1), cert_short_lived: true }), now)).toMatchObject({ state: 'expired' });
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
        const html = attentionHtml(attentionList([near], 'background'), new Map([[1, near]]), t, fmt);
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
        expect(outageRowHtml(outage, false, t, fmt)).toContain('[monitorpage.cause_refused]');
    });

    test('the reason reaches the row the page draws from', () => {
        expect(readRow({ item_id: 1, failure: 'timeout' }).failure).toBe('timeout');
        expect(readRow({ item_id: 1 }).failure).toBe('');
    });
});
