import { describe, expect, test } from 'bun:test';
import {
    attentionCount, attentionList, certOf, downIn, downLevel, gridSlots, outageGrid, outageIn, secondsIn, startsByHour, bucketLatency, countByFilter, fillGaps, filterOutages, fleetTotals, groupRows, isSlow, lowestAvailability,
    outagesDue, historyDue, HISTORY_REFRESH_MS, latencySeries, OUTAGES_CALM_MS, OUTAGES_DOWN_MS, passes, readRow, statusSignature, sortOutages, sortRows, stateOf, trendSeries, type Outage, type ServiceRow,
} from './monitorPage';

const row = (over: Partial<ServiceRow> & { name: string }): ServiceRow => readRow({
    item_id: Math.floor(Math.random() * 1e6), status: 'up', uptime_pct: 100, latency_ms: 100, avg_ms_24h: 100, url: `${over.name}.lan`, board: 'Casa', uptime_7d: 100, uptime_30d: 100, ...over,
});

describe('readRow', () => {
    test('a server from before the page fills the rest with "not known"', () => {
        const r = readRow({ item_id: 1, name: 'x', status: 'up', uptime_pct: 99, latency_ms: 10, heartbeat: [] });
        expect(r.url).toBe('');
        expect(r.uptime_7d).toBe(-1);
        expect(r.avg_ms_24h).toBeNull();
        expect(r.down_since).toBeNull();
        expect(r.status_code).toBe(0);
    });
    test('a status it does not know is "no data", not an invented one', () => {
        expect(readRow({ item_id: 1, status: 'weird' as never }).status).toBe('none');
    });
});

describe('what state a service is in', () => {
    test('answering at its usual pace is up', () => {
        expect(stateOf(row({ name: 'a' }))).toBe('up');
    });
    test('far above its own usual and by a margin worth noticing is slow', () => {
        expect(isSlow(row({ name: 'a', latency_ms: 1200, avg_ms_24h: 380 }))).toBe(true);
        expect(stateOf(row({ name: 'a', latency_ms: 1200, avg_ms_24h: 380 }))).toBe('slow');
    });
    test('tripling a tiny figure is not slow: 20 ms to 60 ms is nothing', () => {
        expect(isSlow(row({ name: 'a', latency_ms: 60, avg_ms_24h: 20 }))).toBe(false);
    });
    test('a margin alone is not slow either: a service that always takes seconds', () => {
        expect(isSlow(row({ name: 'a', latency_ms: 3100, avg_ms_24h: 3000 }))).toBe(false);
    });
    test('down is down and never slow; no data is no data', () => {
        expect(stateOf(row({ name: 'a', status: 'down', latency_ms: null }))).toBe('down');
        expect(stateOf(row({ name: 'a', status: 'none', latency_ms: null, avg_ms_24h: null }))).toBe('none');
    });
    test('without an average there is nothing to be slower than', () => {
        expect(isSlow(row({ name: 'a', latency_ms: 5000, avg_ms_24h: null }))).toBe(false);
    });
});

describe('fleetTotals', () => {
    const rows = [
        row({ name: 'a', uptime_pct: 100, uptime_7d: 100, uptime_30d: 100, latency_ms: 100, avg_ms_24h: 100 }),
        row({ name: 'b', latency_ms: 1300, avg_ms_24h: 300, uptime_pct: 98, uptime_7d: 99, uptime_30d: 99 }),
        row({ name: 'c', status: 'down', latency_ms: null, uptime_pct: 90, uptime_7d: 95, uptime_30d: 98 }),
        row({ name: 'd', status: 'none', latency_ms: null, avg_ms_24h: null, uptime_pct: -1, uptime_7d: -1, uptime_30d: -1 }),
    ];
    const t = fleetTotals(rows);

    test('counts every service once; slow ones also answer', () => {
        expect([t.total, t.up, t.slow, t.down, t.none]).toEqual([4, 2, 1, 1, 1]);
    });
    test('the means leave out what has no data, instead of counting it as 0 %', () => {
        expect(t.avail24).toBeCloseTo((100 + 98 + 90) / 3, 5);
        expect(t.avail7).toBeCloseTo((100 + 99 + 95) / 3, 5);
        expect(t.avail30).toBeCloseTo((100 + 99 + 98) / 3, 5);
    });
    test('the response is the answering services', () => {
        expect(t.latencyNow).toBe(700);
        expect(t.slowest?.name).toBe('b');
    });
    test('nothing to measure says so', () => {
        const none = fleetTotals([row({ name: 'x', status: 'none', latency_ms: null, avg_ms_24h: null, uptime_pct: -1 })]);
        expect(none.avail24).toBe(-1);
        expect(none.latencyNow).toBeNull();
        expect(none.slowest).toBeNull();
    });
});

describe('attention', () => {
    const rows = [
        row({ name: 'ok' }),
        row({ name: 'slowone', latency_ms: 1300, avg_ms_24h: 300 }),
        row({ name: 'dead', status: 'down', latency_ms: null }),
        row({ name: 'new', status: 'none', latency_ms: null, avg_ms_24h: null }),
    ];
    test('down first, then slow, then the ones never checked', () => {
        expect(attentionList(rows, 'background').map(a => `${a.kind}:${a.name}`)).toEqual(['down:dead', 'slow:slowone', 'none:new']);
    });
    test('when nothing is being recorded, the page says so, right after the services that are down', () => {
        expect(attentionList(rows, 'tab').map(a => a.kind)).toEqual(['down', 'off', 'slow', 'none']);
    });
    test('a service that has never been checked is a note, not a warning', () => {
        expect(attentionCount(attentionList(rows, 'background'))).toBe(2);
    });
    test('a healthy fleet with 24/7 on has nothing to say', () => {
        expect(attentionList([row({ name: 'a' })], 'background')).toEqual([]);
    });
});

describe('the inventory', () => {
    const rows = [
        row({ name: 'Plex', board: 'Media', uptime_pct: 99.9, latency_ms: 200 }),
        row({ name: 'Immich', board: 'Media', status: 'down', latency_ms: null, uptime_pct: 87 }),
        row({ name: 'Forgejo', board: 'Servidores', uptime_pct: 100, latency_ms: 90 }),
        row({ name: 'Blog', board: 'Web', status: 'none', latency_ms: null, uptime_pct: -1, avg_ms_24h: null }),
        row({ name: 'Orphan', board: '' }),
    ];
    test('search matches name, address and board', () => {
        expect(passes(rows[0], 'plex', 'all')).toBe(true);
        expect(passes(rows[0], 'plex.lan', 'all')).toBe(true);
        expect(passes(rows[0], 'media', 'all')).toBe(true);
        expect(passes(rows[0], 'nextcloud', 'all')).toBe(false);
    });
    test('search ignores accents in what is typed and in the name', () => {
        const cafe = row({ name: 'Café local', board: 'Años' });
        expect(passes(cafe, 'cafe', 'all')).toBe(true);
        expect(passes(cafe, 'CAFÉ', 'all')).toBe(true);
        expect(passes(cafe, 'anos', 'all')).toBe(true);
        expect(passes(cafe, 'tienda', 'all')).toBe(false);
    });
    test('the chips are the three states, and a slow service still counts as running', () => {
        const slow = row({ name: 's', latency_ms: 2000, avg_ms_24h: 300 });
        expect(passes(slow, '', 'up')).toBe(true);
        expect(passes(rows[1], '', 'down')).toBe(true);
        expect(passes(rows[3], '', 'none')).toBe(true);
        expect(passes(rows[1], '', 'up')).toBe(false);
    });
    test('counts for the chips', () => {
        expect(countByFilter(rows)).toEqual({ all: 5, up: 3, down: 1, none: 1 });
    });
    test('by state: down first, then running, then no data; ties by name', () => {
        expect(sortRows(rows, 'state').map(r => r.name)).toEqual(['Immich', 'Forgejo', 'Orphan', 'Plex', 'Blog']);
    });
    test('by availability the least available goes first and no data goes last', () => {
        expect(sortRows(rows, 'uptime').map(r => r.name)).toEqual(['Immich', 'Plex', 'Forgejo', 'Orphan', 'Blog']);
    });
    test('by response the slowest first; one that did not answer goes last', () => {
        const names = sortRows(rows, 'response').map(r => r.name);
        expect(names[0]).toBe('Plex');
        expect(names.slice(-2).sort()).toEqual(['Blog', 'Immich']);
    });
    test('sorting does not touch what it was given', () => {
        const copy = rows.map(r => r.name);
        sortRows(rows, 'name');
        expect(rows.map(r => r.name)).toEqual(copy);
    });
    test('grouping by board keeps the order of appearance and puts the board-less last', () => {
        expect(groupRows(rows, true).map(g => g.name)).toEqual(['Media', 'Servidores', 'Web', '']);
        expect(groupRows(rows, false)).toHaveLength(1);
    });
    test('the lowest availability is that of the last day, and leaves out what has no data', () => {
        expect(lowestAvailability(rows.map(r => ({ ...r, uptime_30d: 100 - r.uptime_pct })), 2).map(r => r.name)).toEqual(['Immich', 'Plex']);
    });
});

describe('outages', () => {
    const list: Outage[] = [
        { start: 's1', end: null, duration_sec: 1680, status_code: 502 },
        { start: 's2', end: 'e2', duration_sec: 1200, status_code: 503 },
        { start: 's3', end: 'e3', duration_sec: 600, status_code: 0 },
    ];
    test('the filters', () => {
        const [a, b, c] = list.map((o, i) => ({ ...o, item_id: i === 2 ? 1 : i + 1 }));
        // The first is still going, and the third is an earlier one of its service.
        expect(filterOutages([a!, b!, c!], 'ongoing')).toEqual([a!, c!]);
        expect(filterOutages([a!, b!, c!], 'all')).toHaveLength(3);
        expect(filterOutages([b!], 'ongoing')).toEqual([]);
    });
});

describe('series', () => {
    test('a bucket where nothing answered repeats the one before, never drops to zero', () => {
        expect(fillGaps([null, 10, null, null, 30, null])).toEqual([10, 10, 10, 10, 30, 30]);
    });
    test('with nothing answering anywhere there is nothing to draw', () => {
        expect(fillGaps([null, null])).toEqual([]);
        expect(trendSeries([{ at: '2026-01-01T00:00:00Z', mean_ms: null, max_ms: null, uptime_pct: null }])).toEqual({ mean: [], max: [], at: [] });
    });
    test('the fleet series carries the time of every bucket', () => {
        const s = trendSeries([
            { at: '2026-01-01T00:00:00Z', mean_ms: 100, max_ms: 300, uptime_pct: 100 },
            { at: '2026-01-01T01:00:00Z', mean_ms: null, max_ms: null, uptime_pct: 0 },
        ]);
        expect(s.mean).toEqual([100, 100]);
        expect(s.max).toEqual([300, 300]);
        expect(s.at[1] - s.at[0]).toBe(3600000);
    });
    test('one service: the checks fold into buckets, only those that answered count', () => {
        const t0 = Date.parse('2026-01-01T00:00:00Z');
        const at = (m: number) => new Date(t0 + m * 60000).toISOString();
        const r = bucketLatency([
            { checked_at: at(1), up: true, latency_ms: 100, status_code: 200 },
            { checked_at: at(2), up: true, latency_ms: 300, status_code: 200 },
            { checked_at: at(3), up: false, latency_ms: null, status_code: 502 },
            { checked_at: at(12), up: true, latency_ms: 50, status_code: 200 },
        ], t0, t0 + 20 * 60000, 2);
        expect(r.values).toEqual([200, 50]);
        expect(r.at).toEqual([t0, t0 + 10 * 60000]);
    });
    test('a check outside the window is ignored, and an empty one draws nothing', () => {
        const t0 = Date.parse('2026-01-01T00:00:00Z');
        expect(bucketLatency([{ checked_at: new Date(t0 - 60000).toISOString(), up: true, latency_ms: 9, status_code: 200 }], t0, t0 + 1000, 4)).toEqual({ values: [], at: [] });
    });
});

describe('sortOutages', () => {
    const o = (start: string, end: string | null) => ({ start, end });
    test('what is down now first, then the newest to the oldest, without touching the list given', () => {
        const list = [o('2026-01-01T00:00:00Z', 'x'), o('2026-01-03T00:00:00Z', 'x'), o('2026-01-02T00:00:00Z', null), o('2026-01-04T00:00:00Z', 'x')];
        const copy = [...list];
        expect(sortOutages(list).map(x => x.start.slice(8, 10))).toEqual(['02', '04', '03', '01']);
        expect(list).toEqual(copy);
    });
});

describe('a service that went down inside the day', () => {
    const r = (over: Partial<Parameters<typeof readRow>[0]>) => readRow({ item_id: 1, name: 'Plex', status: 'up', uptime_pct: 100, latency_ms: 100, avg_ms_24h: 100, url: 'u', board: 'b', uptime_7d: 100, uptime_30d: 100, heartbeat: [], ...over } as never);
    test('is listed when it answers now but its 24-hour availability is under 99 %, after the ones still in trouble', () => {
        const rows = [r({ item_id: 1, name: 'Steady', uptime_pct: 100 }), r({ item_id: 2, name: 'Flaky', uptime_pct: 93.8 }), r({ item_id: 3, name: 'Edge', uptime_pct: 99 }),
            r({ item_id: 4, name: 'Gone', status: 'down', latency_ms: null, uptime_pct: 80 }), r({ item_id: 5, name: 'New', status: 'none', uptime_pct: -1, latency_ms: null })];
        expect(attentionList(rows, 'background').map(a => `${a.name}:${a.kind}`)).toEqual(['Gone:down', 'Flaky:unstable', 'New:none']);
    });
    test('it counts as a warning, and a slow one is listed once, as slow', () => {
        const slow = r({ item_id: 6, name: 'Slow', uptime_pct: 90, latency_ms: 2000, avg_ms_24h: 100 });
        const l = attentionList([r({ item_id: 2, name: 'Flaky', uptime_pct: 95 }), slow], 'background');
        expect(l.map(a => a.kind)).toEqual(['slow', 'unstable']);
        expect(attentionCount(l)).toBe(2);
    });
});

describe('the outages grid', () => {
    // Local time, as the grid is: whatever zone the tests run in, a day is that zone's.
    const when = (d: number, h = 0, m = 0) => new Date(2026, 2, d, h, m).getTime();
    const now = when(20, 15, 30);
    const o = (item_id: number, start: number, end: number | null, name = `s${item_id}`): Outage =>
        ({ item_id, name, start: new Date(start).toISOString(), end: end === null ? null : new Date(end).toISOString(), duration_sec: ((end ?? now) - start) / 1000, status_code: 0 });

    test('has a column for each day of the calendar, today the last, and one follows the other', () => {
        for (const [range, n] of [['7 d', 7], ['30 d', 30]] as const) {
            const s = gridSlots(range, now);
            expect(s).toHaveLength(n);
            expect(s.at(-1)).toEqual({ from: when(20), to: when(21) });
            expect(s.every((x, i) => i === 0 || x.from === s[i - 1]!.to)).toBe(true);
            expect(s.every(x => new Date(x.from).getHours() === 0)).toBe(true);
        }
    });
    test('has, for a day, a column for each of twenty-four hours, this one the last', () => {
        const s = gridSlots('24 h', now);
        expect(s).toHaveLength(24);
        expect(s.at(-1)).toEqual({ from: when(20, 15), to: when(20, 16) });
        expect(s[0]!.from).toBe(when(20, 16) - 24 * 3600000);
    });
    test('an outage over midnight is of both days, each with its part', () => {
        const [line] = outageGrid([o(1, when(18, 23), when(19, 2))], gridSlots('7 d', now), now);
        expect(line!.cells.map(c => c.sec / 3600)).toEqual([0, 0, 0, 0, 1, 2, 0]);
        expect(line!.cells.map(c => c.n)).toEqual([0, 0, 0, 0, 1, 1, 0]);
        expect({ n: line!.n, sec: line!.sec }).toEqual({ n: 1, sec: 3 * 3600 });
    });
    test('one still going reaches now and no further', () => {
        const today = gridSlots('7 d', now).at(-1)!;
        expect(secondsIn(o(1, when(20, 15), null), today, now)).toBe(1800);
        expect(outageIn(o(1, when(20, 15), null), today, now)).toBe(true);
    });
    test('one that ended as the day began is not of that day, and one with no length counts where it began', () => {
        const today = gridSlots('7 d', now).at(-1)!;
        expect(outageIn(o(1, when(19, 22), when(20)), today, now)).toBe(false);
        expect(downIn([o(1, when(20), when(20))], today, now)).toEqual({ n: 1, sec: 0 });
        expect(outageIn(o(1, when(21), when(21, 1)), today, now)).toBe(false);
    });
    test('only what falls inside the range counts, and a service that did not fall in it has no line', () => {
        const g = outageGrid([o(1, when(13, 23), when(14, 1)), o(2, when(2), when(2, 5))], gridSlots('7 d', now), now);
        expect(g.map(l => [l.id, l.sec])).toEqual([[1, 3600]]);
    });
    test('the service that was down the longest comes first, then the one with most outages, then by name', () => {
        const g = outageGrid([
            o(1, when(18, 1), when(18, 2), 'Once'), o(2, when(18, 1), when(18, 1, 30), 'Twice'), o(2, when(18, 3), when(18, 3, 30), 'Twice'),
            o(3, when(18), when(18, 9), 'Long'), o(4, when(18, 1), when(18, 2), 'Again'),
        ], gridSlots('7 d', now), now);
        expect(g.map(l => l.name)).toEqual(['Long', 'Twice', 'Again', 'Once']);
    });
    test('a cell is redder the longer the service was down, and an hour needs less than a day', () => {
        const level = (min: number, hours = false) => downLevel({ n: 1, sec: min * 60 }, hours);
        expect(downLevel({ n: 0, sec: 0 }, false)).toBe(0);
        expect([0, 4.9, 5, 30, 89, 90].map(m => level(m))).toEqual([1, 1, 2, 3, 3, 4]);
        expect([0, 2, 10, 30].map(m => level(m, true))).toEqual([1, 2, 3, 4]);
    });
    test('the hours of the day count the outages that began in each', () => {
        const h = startsByHour([o(1, when(18, 4), when(18, 7)), o(2, when(19, 4, 59), when(19, 5)), o(1, when(19, 23), null), { ...o(1, 0, 1), start: 'x' }]);
        expect(h).toHaveLength(24);
        expect([h[4], h[5], h[23], h.reduce((a, b) => a + b)]).toEqual([2, 0, 1, 3]);
    });
});

describe('when the outages are asked for again', () => {
    const a = statusSignature([{ item_id: 1, status: 'up', down_since: null }, { item_id: 2, status: 'down', down_since: '2026-11-01T10:00:00Z' }]);
    test('never read, or a service fell or recovered, asks at once', () => {
        expect(outagesDue({ held: null, now: a, ageMs: 0, anyDown: false })).toBe(true);
        const fell = statusSignature([{ item_id: 1, status: 'down', down_since: '2026-11-01T11:00:00Z' }, { item_id: 2, status: 'down', down_since: '2026-11-01T10:00:00Z' }]);
        expect(outagesDue({ held: a, now: fell, ageMs: 1000, anyDown: true })).toBe(true);
        const back = statusSignature([{ item_id: 1, status: 'up', down_since: null }, { item_id: 2, status: 'up', down_since: null }]);
        expect(outagesDue({ held: a, now: back, ageMs: 1000, anyDown: false })).toBe(true);
    });
    test('while nothing changed it waits, longer when everything is up than while something is down', () => {
        expect(outagesDue({ held: a, now: a, ageMs: 30000, anyDown: true })).toBe(false);
        expect(outagesDue({ held: a, now: a, ageMs: OUTAGES_DOWN_MS, anyDown: true })).toBe(true);
        expect(outagesDue({ held: a, now: a, ageMs: OUTAGES_DOWN_MS, anyDown: false })).toBe(false);
        expect(outagesDue({ held: a, now: a, ageMs: OUTAGES_CALM_MS, anyDown: false })).toBe(true);
    });
    test('the signature does not depend on the order the rows came in', () => {
        const x = { item_id: 1, status: 'up' as const, down_since: null }, y = { item_id: 2, status: 'down' as const, down_since: 'z' };
        expect(statusSignature([x, y])).toBe(statusSignature([y, x]));
    });
});

describe('the service panel reads its history again only when it has aged', () => {
    test('a day is read at every refresh, a week and a month only now and then', () => {
        expect(historyDue('24 h', 0)).toBe(true);
        expect(historyDue('7 d', 30000)).toBe(false);
        expect(historyDue('7 d', HISTORY_REFRESH_MS['7 d'])).toBe(true);
        expect(historyDue('30 d', 30000)).toBe(false);
        expect(historyDue('30 d', HISTORY_REFRESH_MS['30 d'] - 1)).toBe(false);
        expect(historyDue('30 d', HISTORY_REFRESH_MS['30 d'])).toBe(true);
    });
});

describe('the chart of a service from the points the server folded', () => {
    test('is the chart the browser drew from every check', () => {
        const since = Date.UTC(2026, 10, 1, 0, 0, 0), now = since + 6 * 3600000;
        // Checks every 6 minutes; some without an answer, so some buckets are empty and repeat the one before.
        const checks = Array.from({ length: 60 }, (_, i) => ({
            checked_at: new Date(since + i * 6 * 60000).toISOString(), up: i % 9 !== 0, latency_ms: i % 9 === 0 ? null : 100 + i, status_code: 200,
        }));
        const drawn = bucketLatency(checks, since, now, 12);
        // What the server sends: the mean of the answers of each bucket, null where none.
        const width = (now - since) / 12;
        const points = Array.from({ length: 12 }, (_, b) => {
            const own = checks.filter(c => c.up && c.latency_ms !== null && Math.floor((Date.parse(c.checked_at) - since) / width) === b);
            return { at: new Date(since + b * width).toISOString(), mean_ms: own.length ? own.reduce((s, c) => s + (c.latency_ms as number), 0) / own.length : null };
        });
        const folded = latencySeries(points);
        expect(folded.values).toEqual(drawn.values);
        expect(folded.at).toEqual(drawn.at);
    });
    test('says nothing when nothing answered', () => {
        expect(latencySeries([{ at: '2026-11-01T00:00:00Z', mean_ms: null }, { at: '2026-11-01T01:00:00Z', mean_ms: null }])).toEqual({ values: [], at: [] });
    });
    test('a bucket with no answer repeats the one before it', () => {
        const r = latencySeries([{ at: '2026-11-01T00:00:00Z', mean_ms: 10 }, { at: '2026-11-01T01:00:00Z', mean_ms: null }, { at: '2026-11-01T02:00:00Z', mean_ms: 30 }]);
        expect(r.values).toEqual([10, 10, 30]);
    });
});

describe('the days a certificate is warned of', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    const endsIn = (days: number) => row({ name: 'a', cert_expires_at: new Date(now + days * 86400000).toISOString() });
    test('14 unless the account chose another number', () => {
        expect(certOf(endsIn(20), now)?.state).toBe('fine');
        expect(certOf(endsIn(14), now)?.state).toBe('soon');
    });
    test('a month out is soon for an account that asked for 30, and the attention list says so', () => {
        expect(certOf(endsIn(25), now, 30)?.state).toBe('soon');
        expect(certOf(endsIn(25), now, 7)?.state).toBe('fine');
        expect(attentionList([endsIn(25)], 'background', 30).some(a => a.kind === 'cert')).toBe(true);
        expect(attentionList([endsIn(25)], 'background').some(a => a.kind === 'cert')).toBe(false);
    });
});
