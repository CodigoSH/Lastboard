import { describe, expect, test } from 'bun:test';
import { beatCount, beatsHtml, latencyHtml, monitorHtml, monitorShows, servicesOf, totalsOf, type MonitorFrame, type MonitorSettings, type WRow } from './monitorView';

const row = (over: Partial<WRow> = {}): WRow => ({ item_id: 1, name: 'Plex', status: 'up', uptime_pct: 100, latency_ms: 42, heartbeat: [], icon: 'plex', ...over });
const DOWN = row({ item_id: 2, name: 'Pi-hole', status: 'down', uptime_pct: 50, latency_ms: null, down_since: '2026-12-09T20:42:00Z' });
const NEVER = row({ item_id: 3, name: 'New', status: 'none', uptime_pct: -1, latency_ms: null });
const ROWS = [row(), DOWN, NEVER];

const S: MonitorSettings = { items: [], itemOrder: [] };
const frame = (w: number, h: number, over: Partial<MonitorFrame> = {}): MonitorFrame => ({
    w, h, t: (k, p) => (p ? `${k}(${Object.values(p)})` : k), num: (n, d = 0) => n.toFixed(d),
    time: iso => `T${iso}`, since: iso => iso.slice(11, 16), icon: i => `/icons/${i}`, ...over,
});
const draw = (w: number, h: number, s: Partial<MonitorSettings> = {}, rows = ROWS, over: Partial<MonitorFrame> = {}) => monitorHtml(rows, { ...S, ...s }, frame(w, h, over));
const names = (html: string) => [...html.matchAll(/class="n" title="([^"]*)"/g)].map(m => m[1]);
const labels = (html: string) => [...html.matchAll(/<i title="([^"]*)"/g)].map(m => m[1]);

describe('the totals', () => {
    test('are of what was measured: one never checked counts as a service and in no average', () => {
        expect(totalsOf(ROWS)).toEqual({ up: 1, down: 1, all: 3, uptime: 75, latency: 42, latest: DOWN });
        expect(totalsOf([NEVER])).toMatchObject({ uptime: null, latency: null, latest: null });
    });

    test('name the outage that began last', () => {
        const later = row({ item_id: 4, status: 'down', down_since: '2026-12-09T21:00:00Z' });
        expect(totalsOf([DOWN, later]).latest).toBe(later);
        expect(totalsOf([later, DOWN]).latest).toBe(later);
    });
});

describe('the services', () => {
    test('that are down come first, in the order of the rest', () => {
        expect(servicesOf(ROWS, S).map(r => r.item_id)).toEqual([2, 1, 3]);
        expect(servicesOf(ROWS, { ...S, itemOrder: [3, 2, 1] }).map(r => r.item_id)).toEqual([2, 3, 1]);
        expect(servicesOf(ROWS, { ...S, show: { down_first: false } }).map(r => r.item_id)).toEqual([1, 2, 3]);
    });

    test('are the chosen ones, as they were arranged', () => {
        expect(servicesOf(ROWS, { ...S, items: [3, 1], itemOrder: [1, 3] }).map(r => r.item_id)).toEqual([1, 3]);
    });

    test('that are gone, or none at all, are said in words', () => {
        expect(draw(3, 2, { items: [99] })).toContain('monitor.no_services_selected');
        expect(draw(3, 2, {}, [])).toContain('monitor.overview_empty');
    });
});

describe('what fits', () => {
    test('one row is the figures, what is wrong before the averages', () => {
        expect(labels(draw(2, 1))).toEqual(['status.online', 'monitorpage.down']);
        expect(labels(draw(3, 1))).toEqual(['status.online', 'monitorpage.down', 'widget.monitor.avg_latency']);
        expect(draw(3, 1)).not.toMatch(/class="(row|foot|pills)/);
    });

    test('two rows have the counts, the list and the foot', () => {
        const html = draw(3, 2);
        expect(html).toContain('class="pl ok"');
        expect(html).toContain('class="pl er"');
        expect(names(html)).toEqual(['Pi-hole', 'Plex', 'New']);
        expect(html).toContain('class="foot"');
        expect(html).not.toContain('widget.monitor.avg_latency');
        expect(draw(4, 2)).toContain('widget.monitor.avg_latency <b dir="ltr">42 ms</b>');
    });

    test('from four by three the figures are large', () => {
        expect(labels(draw(6, 3))).toEqual(['status.online', 'monitorpage.kpi_availability', 'widget.monitor.avg_latency', 'monitorpage.down']);
        expect(draw(3, 3)).toContain('class="pills"');
    });

    test('a row has its uptime from four columns, and its last checks from three', () => {
        expect(draw(3, 2)).not.toContain('50.0 %');
        expect(draw(4, 2)).toContain('<span class="v upt bad" dir="ltr">50.0 %</span>');
        expect(draw(2, 2)).not.toContain('class="hb"');
        expect([1, 2, 3, 4, 6].map(beatCount)).toEqual([0, 0, 12, 20, 30]);
    });

    test('nothing is called 100 % that failed once', () => {
        expect(draw(4, 2, {}, [row({ uptime_pct: 99.98 })])).toContain('99.9 %');
        expect(draw(4, 2, {}, [row({ uptime_pct: 100 })])).toContain('100 %');
    });
});

test('the colour of an uptime is the one of the figure that is read', () => {
    expect(draw(4, 2, {}, [row({ uptime_pct: 98.96 })])).toContain('<span class="v upt" dir="ltr">99.0 %</span>');
    expect(draw(4, 2, {}, [row({ uptime_pct: 98.94 })])).toContain('<span class="v upt warn" dir="ltr">98.9 %</span>');
});

describe('the foot', () => {
    test('says the outage in course, or how many are online', () => {
        expect(draw(3, 2)).toContain('widget.monitor.down_since(Pi-hole,20:42)');
        expect(draw(3, 2, { show: { incident: false } })).toContain('status.online: 1/3');
        expect(draw(3, 2, {}, [row()])).toContain('status.online: 1/1');
    });

    test('goes with the link, except while there is something to warn about', () => {
        expect(draw(3, 2, { showAll: false }, [row()])).not.toContain('class="foot"');
        const html = draw(3, 2, { showAll: false });
        expect(html).toContain('class="foot"');
        expect(html).not.toContain('data-act="all"');
    });

    test('says how old a reading is when it could not be renewed', () => {
        const html = draw(3, 2, { showAll: false }, [row()], { stale: '5m' });
        expect(html).toContain('dot warn');
        expect(html).toContain('>5m<');
    });

    test('with no foot wanted, has one only then, whatever is down', () => {
        expect(draw(3, 2, { show: { foot: false } })).not.toContain('class="foot"');
        expect(draw(3, 2, { show: { foot: false } }, undefined, { stale: '5m' })).toContain('class="foot"');
    });
});

describe('what is turned off', () => {
    test('both averages, for a widget that hid them with the one switch there was', () => {
        expect(monitorShows({ showNode: false }, 'uptime')).toBe(false);
        expect(monitorShows({ showNode: false }, 'latency')).toBe(false);
        expect(monitorShows({ showNode: false }, 'summary')).toBe(true);
        expect(monitorShows({ showNode: false, show: { uptime: true } }, 'uptime')).toBe(true);
    });

    test('leaves the rest, and never an empty tile', () => {
        expect(draw(3, 2, { show: { services: false } })).not.toContain('class="rows"');
        expect(labels(draw(3, 2, { show: { services: false } })).length).toBeGreaterThan(1);
        expect(labels(draw(3, 1, { show: { summary: false, uptime: false, latency: false } }))).toEqual(['status.online']);
        expect(draw(3, 2, { show: { beats: false } })).not.toContain('class="hb"');
        expect(draw(3, 2, { show: { row_latency: false } })).not.toContain('42 ms');
    });
});

describe('the last checks', () => {
    const f = { t: (k: string) => k, time: (s: string) => s };
    const beat = (status: 'up' | 'down', at = 'a') => ({ status, at });

    test('are always as long as the strip, and end at the last one', () => {
        const html = beatsHtml(row({ heartbeat: [beat('up'), beat('down')] }), 12, f);
        expect(html.match(/<i/g)).toHaveLength(12);
        expect(html.match(/class="no"/g)).toHaveLength(10);
        expect(html.endsWith('<i class="f" title="status.unreachable · a"></i></span>')).toBe(true);
        const many = beatsHtml(row({ heartbeat: [beat('down'), ...Array(12).fill(beat('up'))] }), 12, f);
        expect(many).not.toContain('class="f"');
    });
});

test('what the server says is text, never markup', () => {
    const evil = '"><img src=x onerror=a>';
    const html = draw(6, 3, {}, [row({ name: evil, icon: evil, status: 'down', down_since: evil, heartbeat: [{ status: 'up', at: evil }] })], { since: s => s });
    expect(html).not.toContain('<img src=x');
});

describe('the views', () => {
    const shape = (view: string) => ({ figures: '' as const, chart: '' as const, levels: false, view });
    const f = { t: (k: string) => k, num: (v: number) => String(v) };

    test('as a grid has a cell a service, the ones down first as in the list, chosen like a row', () => {
        const html = draw(5, 3, {}, ROWS, { shape: shape('grid') });
        expect([...html.matchAll(/class="cell (\w)" data-sel="(\d)"/g)].map(m => m[1] + m[2])).toEqual(['r2', 'g1', 'o3']);
        expect(html).not.toContain('class="rows"');
        expect(html).toContain('data-views="grid latency"');
    });

    test('with latency draws how long each answer took, a gap where none came and red under it', () => {
        const beat = (status: 'up' | 'down', ms?: number) => ({ status, at: 'a', ...(ms === undefined ? {} : { ms }) });
        const html = latencyHtml(row({ heartbeat: [beat('up', 100), beat('up', 50), beat('down'), beat('up', 100)] }), 4, f);
        expect(html.match(/<polyline/g)).toHaveLength(2);
        expect(html.match(/<rect/g)).toHaveLength(1);
        expect(html).toContain('monitor.latency: 50–100 ms');
        expect(draw(5, 3, {}, ROWS, { shape: shape('latency') })).toContain('class="lat');
    });

    test('a tile with no list has no views to offer', () => {
        expect(draw(5, 1, {}, ROWS)).not.toContain('data-views');
    });
});

describe('the columns of figures', () => {
    test('are all as wide as the longest latency, so the checks of every row start at the same place', () => {
        const rows = [row({ latency_ms: 42 }), row({ item_id: 4, latency_ms: 30000 }), DOWN];
        expect([...draw(4, 4, {}, rows).matchAll(/style="--col:(\d+)ch">/g)].map(m => m[1])).toEqual(['8', '8', '8']);
    });
});

describe('a narrow tile', () => {
    test('can tell the average latency apart, to leave it out before the other figures are cut short', () => {
        expect(draw(4, 4)).toMatch(/<div class="kpi avg"[^>]*>(?:(?!<\/div>).)*avg_latency/);
    });
});
