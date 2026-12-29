import { describe, expect, test } from 'bun:test';
import {
    needsConfirm, shaped, chartHtml, chartPointAt, chartTipHtml, chartWhen,
    axisLabels, bodyHtml, footHtml, kpiCount, menuHtml, MORE, placeMenu, reasonKey, stateFor, statusText, tierOf,
    measured, pictureMissing, pictureSrc, tableHtml, visibleActions, type Frame, type Words,
} from './serviceView.template';
import type { Kind, Schema, View } from './serviceTypes';
import { chartStep } from '../shell/chartPointer';
import { BLOCKS_CSS } from '../shell/blocks';

const words: Words = {
    t: (key, params) => (params ? `${key}${JSON.stringify(params)}` : key),
    num: (v, d) => (d ? v.toFixed(d) : String(v)),
    clock: ms => `c${ms}`,
    day: ms => `d${ms}`,
    date: ms => `D${ms}`,
    span: s => `${Math.round(s)}s`,
};

const schema: Schema = {
    id: 'svc', name: 'Svc', icon: '', url_hint: '', fields: [], refresh: [60], refresh_default: 60,
    options: [{ key: 'opt_pause', label: 'o', group: 'g', default: true }],
    actions: [
        { id: 'pause', label: 'Pause', icon: 'pause', option: 'opt_pause', busy: 'Pausing',
            choices: [...['1', '2', '3', '4', '5'].map(v => ({ value: v, label: `c${v}` })), { value: '0', label: 'forever', wide: true }] },
        { id: 'run', label: 'Run', accent: true },
        { id: 'safe', label: 'Safe', toggle: true },
        { id: 'kids', label: 'Kids', toggle: true },
    ],
    toggles_title: 'Filters',
};

const view = (over: Partial<View> = {}): View => ({
    kpis: [1, 2, 3, 4, 5, 6, 7].map(i => ({ key: `k${i}`, label: `K${i}`, value: i })),
    charts: [{ key: 'c', kind: 'lines', title: 'Chart', times: [0, 3600_000], series: [{ label: 'S', tone: 'accent', points: [1, null, 3, 4] }] }],
    lists: [
        { key: 'l1', title: 'L1', tone: 'bad', items: [{ label: 'a', value: 4 }, { label: 'b', value: 2 }] },
        { key: 'l2', title: 'L2', items: [{ label: 'c', value: 1 }] },
    ],
    status: { tone: 'ok', text: 'On', facts: [{ label: 'Lists', value: 6 }] },
    actions: ['pause', 'run', 'safe', 'kids'],
    toggles: { safe: true, kids: false },
    link: 'http://svc.local/',
    note: 'v1.2',
    ...over,
});

const frame = (over: Partial<Frame> = {}): Frame => ({ w: 3, h: 2, canAct: true, shows: () => true, now: 1_000_000, ...over });

describe('the three sizes', () => {
    test('one row is mini, four by three is full, anything else is mid', () => {
        expect(tierOf(6, 1)).toBe('mini');
        expect(tierOf(3, 2)).toBe('mid');
        expect(tierOf(4, 2)).toBe('mid');
        expect(tierOf(3, 3)).toBe('mid');
        expect(tierOf(4, 3)).toBe('full');
    });
    test('figures: two in one row, then one a column between three and six', () => {
        expect(kpiCount({ w: 6, h: 1 }, 7)).toBe(2);
        expect(kpiCount({ w: 2, h: 2 }, 7)).toBe(3);
        expect(kpiCount({ w: 5, h: 3 }, 7)).toBe(5);
        expect(kpiCount({ w: 9, h: 4 }, 7)).toBe(6);
        expect(kpiCount({ w: 9, h: 4 }, 2)).toBe(2);
    });
    test('a mini tile has its figures and nothing to press', () => {
        const html = bodyHtml(view(), schema, frame({ w: 3, h: 1 }), words);
        expect(html.match(/class="kpi"/g)?.length).toBe(2);
        expect(html).not.toContain('class="foot"');
        expect(html).not.toContain('data-act');
    });
    test('a mid tile has the chart without its axis and no list beside it', () => {
        const html = bodyHtml(view(), schema, frame(), words);
        expect(html).toContain('class="plot" data-chart="c" data-own="line"');
        expect(html).not.toContain('class="axis"');
        expect(html).not.toContain('class="lst"');
        expect(html).toContain('class="foot"');
    });
    test('a full tile adds the axis and one list, two from six columns', () => {
        expect(bodyHtml(view(), schema, frame({ w: 4, h: 3 }), words).match(/class="lst"/g)?.length).toBe(1);
        const wide = bodyHtml(view(), schema, frame({ w: 6, h: 3 }), words);
        expect(wide.match(/class="lst"/g)?.length).toBe(2);
        expect(wide).toContain('grid-template-columns:1.3fr 1fr 1fr');
        expect(wide).toContain('class="axis"');
    });
    test('a figure kept for a full tile gives its place to the next one on a smaller tile', () => {
        const kpis = [
            { key: 'q', label: 'Q', value: 1 }, { key: 'b', label: 'B', value: 2 },
            { key: 'share', label: 'Share', value: 3, full: true }, { key: 'ms', label: 'Ms', value: 4 },
        ];
        const labels = (w: number, h: number) => [...bodyHtml(view({ kpis }), schema, frame({ w, h }), words).matchAll(/<i>([^<]*)<\/i>/g)].map(m => m[1]);
        expect(labels(3, 2)).toEqual(['Q', 'B', 'Ms']);
        expect(labels(3, 1)).toEqual(['Q', 'B']);
        expect(labels(4, 3)).toEqual(['Q', 'B', 'Share', 'Ms']);
    });
    test('the version and the link show only in a full tile', () => {
        expect(footHtml(view(), schema, frame(), words)).not.toContain('widget.service.open');
        const full = footHtml(view(), schema, frame({ w: 4, h: 3 }), words);
        expect(full).toContain('href="http://svc.local/"');
        expect(full).toContain('rel="noopener noreferrer"');
        expect(full).toContain('v1.2');
    });
});

describe('what is drawn from a reading', () => {
    test('a line is broken where the service said nothing, not dropped to zero', () => {
        const html = bodyHtml(view(), schema, frame(), words);
        expect(html.match(/class="line"/g)?.length).toBe(2);
    });
    test('names from the service are escaped', () => {
        const v = view({ lists: [{ key: 'l', title: 'L', items: [{ label: '<img src=x onerror=1>', value: 1 }] }], charts: [] });
        const html = bodyHtml(v, schema, frame(), words);
        expect(html).not.toContain('<img');
        expect(html).toContain('&lt;img');
    });
    test('a missing figure is a dash and drops its unit', () => {
        const v = view({ kpis: [{ key: 'k', label: 'K', value: null, unit: 'ms' }] });
        const html = bodyHtml(v, schema, frame(), words);
        expect(html).toContain('<b>—</b>');
        expect(html).not.toContain('<small>ms');
    });
    test('the axis: five times over a day, a day each over a week, the last one now or today', () => {
        const day = axisLabels([0, 24 * 3600_000], words);
        expect(day.length).toBe(5);
        expect(day[4]).toBe('widget.service.now');
        const week = axisLabels([0, 6 * 86400_000], words);
        expect(week.length).toBe(7);
        expect(week[0]).toBe('d0');
        expect(week[6]).toBe('widget.service.today');
        // A week that is not a whole number of days still says each day once, in order.
        const byDay: Words = { ...words, day: ms => String(Math.floor(ms / 86400_000)) };
        expect(axisLabels([0.9 * 86400_000, 7.86 * 86400_000], byDay)).toEqual(['1', '2', '3', '4', '5', '6', 'widget.service.today']);
    });
    test('the axis of a month: five dates evenly apart from its first day, not the last week of it', () => {
        const byDay: Words = { ...words, dayMonth: ms => String(ms / 86400_000) };
        expect(axisLabels([0, 28 * 86400_000], byDay)).toEqual(['0', '7', '14', '21', 'widget.service.today']);
    });
    test('the foot says the state, when it comes back and its facts as label and number', () => {
        const text = statusText({ tone: 'warn', text: 'Paused', until: 1_000_000 + 120_000, facts: [{ label: 'Rules', value: 9 }] }, 1_000_000, words);
        expect(text).toBe('Paused · widget.service.back_in{"time":"120s"} · Rules: 9');
        expect(statusText({ tone: 'ok', text: '', at: 1_000_000 - 5_000 }, 1_000_000, words)).toBe('widget.service.just_now');
    });
});

describe('what a service cannot make us draw wrong', () => {
    test('a link that is not a web address is not a link', () => {
        const html = footHtml(view({ link: 'javascript:alert(1)' }), schema, frame({ w: 4, h: 3 }), words);
        expect(html).not.toContain('javascript:');
        expect(html).toContain('href="#"');
    });
    test('a shorter series stops short on the same width the pointer reads', () => {
        const c = { key: 'l', kind: 'lines' as const, title: 'T', times: [0, 1, 2, 3, 4],
            series: [{ label: 'A', points: [1, 1, 1, 1, 1] }, { label: 'B', points: [1, 1, 1] }] };
        const html = chartHtml(c, words, true);
        const xs = [...html.matchAll(/<polyline class="line" points="([^"]+)"/g)].map(m => m[1].split(' ').map(p => Number(p.split(',')[0])));
        expect(xs.length).toBe(2);
        // Five readings span the width; three of them end at its middle.
        expect(xs[1][xs[1].length - 1]).toBeCloseTo(xs[0][2], 0);
        expect(xs[1][xs[1].length - 1]).toBeLessThan(xs[0][xs[0].length - 1]);
    });
    test('the arrow of a menu button is not read aloud', () => {
        expect(footHtml(view(), schema, frame({ w: 4, h: 3 }), words)).toContain('<span aria-hidden="true"> ▾</span>');
    });
    test('the time over a chart is isolated from the words around it', () => {
        const c = { key: 'l', kind: 'lines' as const, title: 'T', times: [0, 1], series: [{ label: 'A', points: [1, 2] }] };
        expect(chartTipHtml(c, 0, words)).toContain('class="tt-when" dir="auto"');
    });
});

describe('the buttons', () => {
    test('an account without the permission sees no button and no switch', () => {
        const html = bodyHtml(view(), schema, frame({ canAct: false }), words);
        expect(html).not.toContain('data-act');
        expect(visibleActions(view(), schema, frame({ canAct: false }))).toEqual({ buttons: [], toggles: [] });
    });
    test('a button its owner chose not to show is not there', () => {
        const { buttons } = visibleActions(view(), schema, frame({ shows: k => k !== 'opt_pause' }));
        expect(buttons.map(a => a.id)).toEqual(['run']);
    });
    test('without the foot there are no buttons and no menu of theirs either', () => {
        const html = bodyHtml(view(), schema, frame({ w: 6, h: 3, open: MORE, shows: k => k !== 'foot' }), words);
        expect(html).not.toContain('class="foot"');
        expect(html).not.toContain('data-act');
    });
    test('only what the reading allows now is offered', () => {
        const { buttons, toggles } = visibleActions(view({ actions: ['run', 'kids'] }), schema, frame());
        expect(buttons.map(a => a.id)).toEqual(['run']);
        expect(toggles.map(a => a.id)).toEqual(['kids']);
    });
    test('while an action runs the foot says so with its time, and every button waits', () => {
        const html = footHtml(view(), schema, frame({ busy: { action: 'pause', since: 1_000_000 - 7_000 } }), words);
        expect(html).toContain('class="spin"');
        expect(html).toContain('Pausing 7s');
        expect(html.match(/ disabled/g)?.length).toBe(3);
        expect(menuHtml(view(), schema, frame({ open: 'pause', busy: { action: 'run', since: 0 } }), words)).toBe('');
    });
    test('a service busy on its own shows the spinner with its words, not a dot', () => {
        const html = footHtml(view({ status: { tone: 'busy', text: 'Testing now' } }), schema, frame(), words);
        expect(html).toContain('<span class="spin"></span><span class="st">Testing now</span>');
        expect(html).not.toContain('class="dot');
        expect(footHtml(view(), schema, frame(), words)).toContain('class="dot');
    });
});

describe('the menus', () => {
    test('more than four short choices go in two columns, the long ones after a line', () => {
        const html = menuHtml(view(), schema, frame({ open: 'pause' }), words);
        expect(html).toContain('class="menu g2"');
        expect(html.indexOf('<hr>')).toBeLessThan(html.indexOf('class="full"'));
        expect(html.match(/role="menuitem"/g)?.length).toBe(6);
    });
    test('the switches say whether each is on, and pressing one asks for the other state', () => {
        const html = menuHtml(view(), schema, frame({ open: MORE }), words);
        expect(html).toContain('<h5>Filters</h5>');
        expect(html).toContain('aria-checked="true" data-act="safe" data-value="off"');
        expect(html).toContain('aria-checked="false" data-act="kids" data-value="on"');
    });
    test('a menu over a button that is not offered does not open', () => {
        expect(menuHtml(view({ actions: ['run'] }), schema, frame({ open: 'pause' }), words)).toBe('');
        expect(menuHtml(view(), schema, frame({ open: MORE, canAct: false }), words)).toBe('');
    });
    test('the menu sits 8 px over its button with the point over its middle', () => {
        const p = placeMenu({ top: 100, bottom: 300 }, { top: 270, bottom: 292, left: 500, width: 60 }, { left: 420, height: 150 }, { top: 0, bottom: 1000 });
        expect(p).toEqual({ below: false, offset: 300 - 270 + 8, arrow: 110 });
    });
    test('with no room above it opens under the button', () => {
        const p = placeMenu({ top: 10, bottom: 120 }, { top: 90, bottom: 112, left: 0, width: 20 }, { left: 0, height: 150 }, { top: 0, bottom: 1000 });
        expect(p.below).toBe(true);
        expect(p.offset).toBe(112 - 10 + 8);
    });
});

describe('asking first', () => {
    test('what takes something away asks; a switch only when it goes off; nothing else does', () => {
        const confirm = { title: 't', text: 'x', button: 'b' };
        expect(needsConfirm({ id: 'p', label: 'P', confirm }, '60000')).toBe(true);
        expect(needsConfirm({ id: 'r', label: 'R' }, '')).toBe(false);
        expect(needsConfirm({ id: 's', label: 'S', toggle: true, confirm }, 'off')).toBe(true);
        expect(needsConfirm({ id: 's', label: 'S', toggle: true, confirm }, 'on')).toBe(false);
    });
});

describe('the states', () => {
    test('each cause says what to do, and only the unanswered one says when it was last read', () => {
        expect(stateFor('setup', words, { service: '', now: 0 }).text).toBe('widget.service.setup_text');
        expect(stateFor('setup', words, { service: 'X', now: 0 }).text).toBe('widget.service.setup_address');
        expect(stateFor('auth_rejected', words, { service: 'X', now: 0 }).text).toBe('widget.service.settings_text');
        expect(stateFor('secret_again', words, { service: 'X', now: 0 }).text).toBe('error.secret_again');
        expect(stateFor('unsupported', words, { service: 'X', now: 0 }).text).toBe('widget.service.unsupported_text{"service":"X"}');
        expect(stateFor('local_network', words, { service: 'X', now: 0 }).error).toBe(false);
        expect(stateFor('unreachable', words, { service: 'X', now: 600_001, lastAt: 1 }).text).toBe('widget.service.down_text{"time":"600s"}');
        expect(stateFor('unreachable', words, { service: 'X', now: 0 }).text).toBe('widget.service.down_retry');
    });
    test('a failed action names why', () => {
        expect(reasonKey('read_only')).toBe('widget.service.reason_read_only');
        expect(reasonKey('secret_again')).toBe('widget.service.reason_auth');
        expect(reasonKey('local_network')).toBe('widget.service.reason_local');
        expect(reasonKey(undefined)).toBe('widget.service.reason_unknown');
    });
});

describe('pointing at a chart', () => {
    const wordsBase = words;
    const H = 3_600_000;
    const bars = { key: 'activity', kind: 'bars', title: 't', times: [0, H, 2 * H, 3 * H], series: [
        { label: 'Queries', points: [10, 20, 30, 40] },
        { label: 'Blocked', tone: 'accent', points: [1, 2, null, 4] },
    ] };
    const lines = { key: 'speed', kind: 'lines', title: 't', times: [0, 5 * H, 30 * H], series: [
        { label: 'Down', tone: 'ok', unit: 'Mb/s', points: [918.1, 87.46, 500] },
        { label: '<b>Up</b>', unit: 'Mb/s', points: [231, null, 12.04] },
    ] };

    test('the keys walk a chart one reading at a time, in screen terms, and stop at its ends', () => {
        const at = (c: any, f: number | null, key: string) => {
            const to = chartStep(c, f, key);
            return to === null ? null : chartPointAt(c, to).index;
        };
        // Nothing shown yet: the arrows start from the latest reading.
        expect(at(bars, null, 'ArrowLeft')).toBe(2);
        expect(at(bars, chartPointAt(bars, 0).x, 'ArrowRight')).toBe(1);
        expect(at(bars, chartPointAt(bars, 0).x, 'ArrowLeft')).toBe(0);
        expect(at(bars, chartPointAt(bars, 1).x, 'ArrowRight')).toBe(3);
        // Past the last reading the mark stays on it, not off the chart's edge.
        expect(chartStep(bars as any, chartPointAt(bars, 1).x, 'ArrowRight')).toBe(0.875);
        expect(chartStep(lines as any, 0, 'ArrowLeft')).toBe(0);
        expect(at(lines, 0, 'End')).toBe(2);
        expect(at(lines, 1, 'Home')).toBe(0);
        expect(at(lines, 0, 'ArrowRight')).toBe(1);
        expect(chartStep(lines as any, 0, 'Enter')).toBeNull();
        // A bar is reached at its middle, a line's point on it.
        expect(chartStep(bars as any, null, 'Home')).toBe(0.125);
        expect(chartStep(lines as any, null, 'End')).toBe(1);
    });

    // Three long names in three columns ran over the edge of the tile.
    test('the names of the lines are shortened where they do not fit, each from its own end', () => {
        const html = chartHtml(lines as any, words, false);
        expect(html.match(/class="lg" dir="auto"/g)).toHaveLength(lines.series.length);
        expect(BLOCKS_CSS).toMatch(/\.chart \.head > span:last-child \{[^}]*min-width: 0/);
        expect(BLOCKS_CSS).toMatch(/\.chart \.head \.lg \{[^}]*overflow: hidden; text-overflow: ellipsis/);
    });

    // An English name in a right-to-left page lost its beginning.
    test('what is cut with an ellipsis runs the way its own words do, on the page\'s side', () => {
        const rule = BLOCKS_CSS.match(/([^{}\/]*)\{ unicode-bidi: plaintext; text-align: -webkit-match-parent; text-align: match-parent; \}/);
        for (const what of ['.kpi i', '.row .n', '.cell span', '.foot .st', '.rows.grouped h4 span']) {
            expect(rule?.[1]).toContain(what);
        }
    });

    test('a chart takes the keyboard, and is named by its title', () => {
        const html = chartHtml({ ...lines, title: 'Speed <now>' } as any, words, false);
        expect(html).toContain('class="plot" data-chart="speed"');
        expect(html).toMatch(/class="plot"[^>]*tabindex="0" role="group" aria-label="Speed &lt;now&gt;"/);
    });

    test('a bar owns its slice of the width, and is marked at its middle', () => {
        expect(chartPointAt(bars, 0)).toEqual({ index: 0, x: 0.125 });
        expect(chartPointAt(bars, 0.26)).toEqual({ index: 1, x: 0.375 });
        expect(chartPointAt(bars, 0.999)).toEqual({ index: 3, x: 0.875 });
        expect(chartPointAt(bars, 1)).toEqual({ index: 3, x: 0.875 });
        expect(chartPointAt(bars, -2).index).toBe(0);
        expect(chartPointAt(bars, NaN).index).toBe(0);
    });

    test('a line is pointed at its nearest point, on the edges and between', () => {
        expect(chartPointAt(lines, 0.2)).toEqual({ index: 0, x: 0 });
        expect(chartPointAt(lines, 0.3)).toEqual({ index: 1, x: 0.5 });
        expect(chartPointAt(lines, 1)).toEqual({ index: 2, x: 1 });
        expect(chartPointAt({ ...lines, times: [0], series: [{ label: 'x', points: [1] }] }, 0.7)).toEqual({ index: 0, x: 0 });
    });

    test('an hour is said as its span, a day as its date, a test as its date and time', () => {
        expect(chartWhen(bars, 1, words)).toBe(`c${H}–c${2 * H}`);
        const days = { ...bars, times: [0, 24 * H] };
        expect(chartWhen(days, 1, words)).toBe(`D${24 * H}`);
        expect(chartWhen(lines, 2, words)).toBe(`D${30 * H} c${30 * H}`);
        expect(chartWhen(lines, 9, words)).toBe('');
    });

    test('the tip names each series with its value, its unit and a dash where there is none', () => {
        // Decimals as given: whole when the value is, one under a hundred.
        const words = { ...wordsBase, num: (v: number, d?: number) => v.toFixed(d ?? 0) };
        const at1 = chartTipHtml(lines, 1, words);
        expect(at1).toContain('<div class="tt-when" dir="auto">');
        expect(at1).toContain('<span>Down</span><b dir="ltr">87.5 Mb/s</b>');
        expect(at1).toContain('<b dir="ltr">—</b>');
        expect(chartTipHtml(lines, 0, words)).toContain('<span>Down</span><b dir="ltr">918 Mb/s</b>');
        expect(chartTipHtml(lines, 0, words)).toContain('<b dir="ltr">231 Mb/s</b>');
        expect(chartTipHtml(lines, 2, words)).toContain('<b dir="ltr">12.0 Mb/s</b>');
        expect(chartTipHtml(bars, 3, words)).toContain('<span>Queries</span><b dir="ltr">40</b>');
        // A label is text, never markup.
        expect(at1).toContain('&lt;b&gt;Up&lt;/b&gt;');
        expect(at1).not.toContain('<b>Up</b>');
    });

    test('a chart carries the mark and the tip the widget moves, named by its key', () => {
        const html = chartHtml(bars, words, true);
        expect(html).toContain('<div class="plot" data-chart="activity" data-own="bars" tabindex="0" role="group" aria-label="t">');
        expect(html).toContain('<i class="cur"></i><div class="tip" role="tooltip"></div></div>');
    });
    test('a chart that fits its readings has its lowest at the foot, where others start at nothing', () => {
        const temps = { key: 'k', kind: 'lines', title: 't', times: [0, H, 2 * H], series: [{ label: 'l', points: [100, 101, 102] }] };
        const spread = (c: any) => {
            const line = chartHtml(c, words, true).match(/class="line" points="([^"]+)"/)![1];
            const ys = line.split(' ').map(p => Number(p.split(',')[1]));
            return Math.max(...ys) - Math.min(...ys);
        };
        expect(spread({ ...temps, fit: true })).toBeGreaterThan(10 * spread(temps));
    });

    test('a chart of what is to come says now at its start, not at its end', () => {
        const hours = { key: 'k', kind: 'lines', title: 't', times: [0, H, 2 * H, 3 * H, 4 * H], series: [{ label: 'l', points: [1, 2, 3, 4, 5] }] };
        const now = 'widget.service.now';
        const html = (c: any) => chartHtml(c, words, true);
        expect(html({ ...hours, ahead: true }).indexOf(now)).toBeLessThan(html({ ...hours, ahead: true }).indexOf(`c${4 * H}`));
        expect(html(hours).indexOf(now)).toBeGreaterThan(html(hours).indexOf('c0'));
    });
});

describe('a chart drawn as its owner wants', () => {
    const H3 = [0, 3600_000, 7200_000];
    const lines = { key: 'k', kind: 'lines', title: 't', times: H3, series: [{ label: 'a', tone: 'ok', points: [10, null, 30] }, { label: 'b', tone: 'accent', points: [1, 2, 3] }] };
    const counts = { key: 'k', kind: 'bars', title: 't', times: H3, series: [{ label: 'a', points: [4, 8, 2] }] };
    const draw = (c: any, chart: any) => chartHtml(c, words, false, { figures: '', chart, levels: false });
    const n = (html: string, what: string) => html.split(what).length - 1;

    test('is as its readings ask for while nothing is chosen', () => {
        for (const c of [lines, counts]) expect(draw(c, '')).toBe(chartHtml(c, words, false));
        expect(draw(lines, 'line')).toBe(draw(lines, ''));
        expect(draw(counts, 'bars')).toBe(draw(counts, ''));
    });

    test('takes the six ways, whatever it was', () => {
        expect(n(draw(lines, 'area'), 'class="area full"')).toBe(1);
        expect(n(draw(lines, 'bars'), '<rect')).toBe(5);
        expect(n(draw(lines, 'dots'), 'class="dotted"')).toBe(5);
        expect(n(draw(lines, 'heat'), '<rect')).toBe(5);
        // Broken where nobody read.
        expect(n(draw(lines, 'steps'), 'class="line"')).toBe(3);
        expect(n(draw(counts, 'line'), 'class="line"')).toBe(1);
        expect(draw(counts, 'line')).not.toContain('<rect');
    });

    test('keeps the tallest series behind the rest when lines share their columns', () => {
        const back = draw({ ...lines, series: [...lines.series].reverse() }, 'bars').match(/<rect class="(s|s-mut)"[^>]*fill:([^"]+)"/)!;
        expect([back[1], back[2]]).toEqual(['s-mut', 'var(--ok)']);
    });

    test('stands its bars on zero, and hangs what is below it', () => {
        const html = draw({ ...lines, fit: true, series: [{ label: 't', points: [-5, 10] }] }, 'bars');
        const [low, high] = [...html.matchAll(/ y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g)].map(m => [Number(m[1]), Number(m[2])]);
        expect(high[0] + high[1]).toBeCloseTo(low[0], 1);
        expect(high[1]).toBeCloseTo(low[1] * 2, 1);
        expect(low[0] + low[1]).toBeCloseTo(100, 1);
    });

    test('is pointed at by columns or by points as it is drawn, and says the time its readings have', () => {
        const at = (chart: any, f: number) => chartPointAt(shaped(lines as any, { chart }), f).x;
        for (const c of ['bars', 'steps', 'heat']) expect(at(c, 0)).toBeCloseTo(1 / 6);
        for (const c of ['', 'line', 'area', 'dots']) expect(at(c, 0)).toBe(0);
        expect(chartWhen(shaped(lines as any, { chart: 'bars' }), 1, words)).toBe(chartWhen(lines as any, 1, words));
    });
});

describe('the past of a figure', () => {
    test('is the series that says it is of it', () => {
        const v: any = { status: { tone: 'ok', text: 's' }, kpis: [{ key: 'q', label: 'Q', value: 1 }, { key: 'x', label: 'X', value: 2 }],
            charts: [{ key: 'c', kind: 'bars', title: 't', times: [0, 1], series: [{ label: 's', of: 'q', points: [1, 2] }] }] };
        const html = bodyHtml(v, schema, { ...frame(), shape: { figures: 'spark', chart: '', levels: false } }, words);
        expect(html.match(/<svg class="spk"/g)?.length).toBe(1);
        expect(html.match(/data-can="spark"/g)?.length).toBe(1);
    });
});

describe('what can be marked on a chart', () => {
    const H4 = [0, 1, 2, 3].map(i => i * 3_600_000);
    const one = (points: (number | null)[], more: object = {}) => ({ key: 'k', kind: 'lines', title: 't', times: H4, series: [{ label: 'a', tone: 'ok', unit: '%', points }], ...more });
    const draw = (c: any, look: object = {}) => chartHtml(c, words, false, { figures: '', chart: '', levels: false, ...look });

    test('a line bends through its readings when asked, and its fill with it', () => {
        const c = one([10, 60, 20, 80]);
        expect(draw(c)).toContain('<polyline class="line"');
        const smooth = draw(c, { smooth: 'on' });
        expect(smooth).toMatch(/<path class="line" d="M[^"]+C/);
        expect(smooth).toMatch(/<path class="area" [^>]*d="M[^"]+ L[\d.]+,\d+ L[\d.]+,\d+ Z"/);
        expect(smooth).not.toContain('<polyline');
    });

    test('the highest and the lowest are marked with their values, only when asked', () => {
        const c = one([10, 60, 20, 80]);
        expect(draw(c)).not.toContain('class="ext');
        const html = draw(c, { extremes: true });
        expect(html).toMatch(/<span class="ext hi end" style="left:100\.00%;top:[\d.]+%;--c:var\(--ok\)"><b dir="ltr">80[^<]*%<\/b><\/span>/);
        expect(html).toMatch(/<span class="ext lo start" style="left:0\.00%;/);
        // Further up the chart, nearer its top.
        const top = (cls: string) => Number(html.match(new RegExp(`ext ${cls}[^"]*" style="left:[\\d.]+%;top:([\\d.]+)%`))![1]);
        expect(top('hi')).toBeLessThan(top('lo'));
    });

    test('nothing is marked on a flat line, nor where readings are columns of colour', () => {
        expect(draw(one([5, 5, 5, 5]), { extremes: true })).not.toContain('class="ext');
        expect(draw(one([10, 60, 20, 80]), { extremes: true, chart: 'bars' })).not.toContain('class="ext');
        expect(draw(one([10, 60, 20, 80]), { extremes: true, chart: 'heat' })).not.toContain('class="ext');
    });

    test('where a reading turns red, a line, with the band above it', () => {
        const c = one([10, 60, 20, 80], { limit: [70, 90] });
        expect(draw(c)).not.toContain('class="thr"');
        const html = draw(c, { threshold: 'on' });
        expect(html).toContain('data-limit');
        const y = Number(html.match(/<line class="thr" x1="0" x2="\d+" y1="([\d.]+)"/)![1]);
        expect(html).toMatch(new RegExp(`<rect class="hot" x="0" y="0\\.0" width="\\d+" height="${y.toFixed(1).replace('.', '\\.')}"`));
    });

    test('where less is worse, the band is under the line', () => {
        const html = draw(one([10, 60, 20, 80], { limit: [40, 15] }), { threshold: 'on' });
        const y = html.match(/<line class="thr" x1="0" x2="\d+" y1="([\d.]+)"/)![1];
        expect(html).toContain(`<rect class="hot" x="0" y="${y}"`);
    });

    test('the line is on the chart however far below it the readings are, and only then is the chart that tall', () => {
        const low = one([10, 20, 30, 25], { limit: [70, 90] });
        const y = Number(draw(low, { threshold: 'on' }).match(/<line class="thr" x1="0" x2="\d+" y1="([\d.]+)"/)![1]);
        expect(y).toBeGreaterThan(0);
        // The highest reading stands lower than without the line.
        const peak = (html: string) => Number(html.match(/ext hi[^"]*" style="left:[\d.]+%;top:([\d.]+)%/)![1]);
        expect(peak(draw(low, { threshold: 'on', extremes: true }))).toBeGreaterThan(peak(draw(low, { extremes: true })));
    });

    test('no line where the chart has no limits, or drawn as columns', () => {
        expect(draw(one([10, 60, 20, 80]), { threshold: 'on' })).not.toContain('class="thr"');
        expect(draw(one([10, 60, 20, 80], { limit: [70, 90] }), { threshold: 'on', chart: 'bars' })).not.toContain('class="thr"');
    });
});

describe('a tile too low for all of it', () => {
    test('can leave out the table and the line above it, which sit under the chart', () => {
        const view = {
            status: { tone: 'ok' },
            kpis: [],
            charts: [{ key: 'k', title: 't', kind: 'lines', times: [0, 60], series: [{ label: 'a', tone: 'accent', points: [1, 2] }] }],
            table: { columns: ['min'], rows: [{ label: 'r', values: [1] }] },
            runs: { title: 'runs', total: 1, failed: 0, marks: [true] },
        } as unknown as View;
        const html = bodyHtml(view, schema, { w: 6, h: 3, now: 0, canAct: false, shows: () => true } as unknown as Frame, words);
        // The sheet of the widget finds them by these names and this order.
        expect(html).toMatch(/<div class="chart">[\s\S]*<div class="sep"><\/div><div class="minmax"[\s\S]*<div class="chart runs-head">[\s\S]*<div class="runs">/);
    });
});

describe('what a value is', () => {
    const now = 10_000_000;
    const said = (v: number | null, kind?: Kind, decimals?: number) => {
        const { text, unit } = measured(v, kind, { ...words, span: s => `${Math.round(s / 60)} min` }, now, decimals);
        return `${text}|${unit}`;
    };
    test('each kind is written its own way', () => {
        expect(said(now - 180_000, 'since')).toBe('3|min');
        expect(said(now + 240_000, 'until')).toBe('4|min');
        // What was due and has not run yet is due now, not in minus some time.
        expect(said(now - 60_000, 'until')).toBe('0|min');
        expect(said(300, 'span')).toBe('5|min');
        expect(said(1.5 * 1024 ** 4, 'bytes')).toBe('1.5|TB');
        expect(said(71, 'percent')).toBe('71|%');
        expect(said(18, 'times')).toBe('18.0|×');
        expect(said(7)).toBe('7|');
        expect(said(null, 'bytes')).toBe('—|');
    });
    test('a table says each column by its kind, and what is not known as a dash', () => {
        const html = tableHtml({ key: 't', columns: ['a', 'b'], kinds: ['percent', 'bytes'], rows: [{ label: 'x', values: [88, null] }] }, words, now);
        expect(html).toContain('<span>88%</span>');
        expect(html).toContain('<span>—</span>');
    });
    test('a list of shares is measured against the whole, not against the longest', () => {
        const v = view({ lists: [{ key: 'l', title: 'L', max: 100, items: [{ label: 'a', value: 50 }] }] });
        const of = (x: View) => bodyHtml(x, schema, frame({ w: 6, h: 3 }), words);
        expect(of(v)).toContain('width:50.0%');
        expect(of({ ...v, lists: [{ ...v.lists![0], max: undefined }] })).toContain('width:100.0%');
    });
});

describe('a reading made of rows', () => {
    const rows = (over: Partial<View> = {}): View => ({
        kpis: [{ key: 'fine', label: 'Fine', value: 12, of: 14 }, { key: 'used', label: 'Used', value: 71, kind: 'percent', share: .71 }],
        rows: [
            { name: '<b>web</b>', before: 'vm 100', tone: 'ok', values: [{ title: 'Last', value: 1_000_000 - 7200_000, kind: 'since' }, { title: 'Size', value: 1024 ** 3, kind: 'bytes' }] },
            { label: 'task.gc', after: 'main', tone: 'bad', note: { title: 'When', text: 'failed_when', value: 1_000_000 - 3600_000, kind: 'since' } },
        ],
        status: { tone: 'warn', text: 'Late' }, link: 'http://svc.local/', ...over,
    });
    test('has its figures, its rows and the foot of every service', () => {
        const html = bodyHtml(rows(), schema, frame({ w: 6, h: 3 }), words);
        expect(html).toContain('12/14');
        expect(html).toContain('&lt;b&gt;web');
        expect(html).not.toContain('<b>web');
        expect(html).toContain('widget.service.ago{&quot;time&quot;:&quot;7200s&quot;}');
        expect(html).toContain('failed_when');
        expect(html).toContain('task.gc');
        expect(html.match(/class="foot"/g)?.length).toBe(1);
        // Words read in their own direction inside a column of figures.
        expect(html).toContain('\u2068widget.service.ago');
        // The marks that do it take no room in the column.
        const [, ch, said] = html.match(/--col:(\d+)ch"><bdi dir="ltr">\u2068([^\u2069]*)\u2069/)!;
        expect(Number(ch)).toBe(said.replaceAll('&quot;', '"').length);
        // A row has no bar, so there is nothing to choose between.
        expect(html).toContain('data-views="grid"');
    });
    test('a row says how far along it is, whichever way the tile is drawn, and shows its picture', () => {
        const html = bodyHtml(rows({ rows: [{ name: 'Low Tide', tone: 'ok', progress: 91, face: '/api/service/picture/abc', values: [{ title: 'Progress', value: 2850, of: 7860, kind: 'minutes' }] }] }),
            schema, frame({ w: 6, h: 3 }), words);
        // Nearly over is not nearly full: never the colour of a warning.
        expect(html).toContain('<i style="width:91.0%;--c:var(--accent)">');
        expect(html).toContain('src="/api/service/picture/abc"');
        expect(html).toContain('47 / 131');
        // A song of half a minute is one, not "0 / 0 min".
        expect(bodyHtml(rows({ rows: [{ name: 'Song', tone: 'ok', values: [{ title: 'Progress', value: 12, of: 30, kind: 'minutes' }] }] }), schema, frame({ w: 6, h: 3 }), words)).toContain('0 / 1');
        expect(html).toContain('data-views="grid"');
    });
    test('a text of the board may say the name of the row, which is not markup', () => {
        const html = bodyHtml(rows({ rows: [{ label: 'too_many', name: '<b>cam</b>', tone: 'warn' }] }), schema, frame({ w: 6, h: 3 }), words);
        expect(html).toContain('too_many{');
        expect(html).toContain('cam');
        expect(html).not.toContain('<b>cam</b>');
    });

    test('no rows is a reading too, not the chart and lists of another view', () => {
        const html = bodyHtml(rows({ rows: [] }), schema, frame({ w: 6, h: 3 }), words);
        expect(html).toContain('12/14');
        expect(html).toContain('Late');
    });
});

describe('a reading made of pictures', () => {
    const wall = (over: Partial<View> = {}): View => ({
        kpis: [{ key: 'week', label: 'This week', value: 8 }],
        posters: [
            { title: 'Low "Tide" · 2026', image: '/api/service/picture/abc', caption: 'Low <Tide>', at: 1_000_000 - 7200_000, link: 'http://media.lan/web/#/details?id=1' },
            { title: 'No cover', image: '' },
        ],
        status: { tone: 'ok', text: 'New' }, link: 'http://media.lan/', ...over,
    });
    test('each one with its picture, what is said under it and its link; the title in the place of one that is missing', () => {
        const html = bodyHtml(wall(), schema, frame({ w: 6, h: 2 }), words);
        expect(html).toContain('<a class="po" href="http://media.lan/web/#/details?id=1" target="_blank" rel="noopener noreferrer" title="Low &quot;Tide&quot; · 2026">');
        expect(html).toContain('<b><bdi>Low &lt;Tide&gt;</bdi></b><small>widget.service.ago');
        expect(html).toContain('<div class="po" title="No cover"><span class="pic"><span>No cover</span></span></div>');
        expect(html.match(/class="foot"/g)?.length).toBe(1);
        expect(bodyHtml(wall({ posters: [{ title: 'a', link: 'javascript:alert(1)' }] }), schema, frame({ w: 6, h: 2 }), words)).not.toContain('javascript:');
    });
    test('has one line of them in two rows, more in a taller tile, and none where only figures fit', () => {
        const lines = (h: number) => bodyHtml(wall(), schema, frame({ w: 6, h }), words).match(/--lines:(\d)/)?.[1];
        expect([1, 2, 3, 4, 5].map(lines)).toEqual([undefined, '1', '2', '2', '3']);
        expect(bodyHtml(wall({ posters: [{ title: 'a' }] }), schema, frame({ w: 6, h: 2 }), words)).toContain('--cap:0px');
    });
    test('photos are square, and say the day they were taken, with its year when it is not this one', () => {
        const dated: Words = { ...words, dayMonth: (ms, year) => `${ms}${year ? '+year' : ''}` };
        const now = Date.UTC(2026, 11, 28, 12);
        const old = Date.UTC(2023, 11, 28, 12);
        const html = bodyHtml(wall({ square: true, posters: [
            { title: 'a', says: { title: '', kind: 'date', value: now } }, { title: 'b', says: { title: '', kind: 'date', value: old } },
        ] }), schema, frame({ w: 6, h: 2, now }), dated);
        expect(html).toContain('class="posters sq"');
        expect(html).toContain(`<b><bdi>\u2068${now}\u2069</bdi></b>`);
        expect(html).toContain(`<b><bdi>\u2068${old}+year\u2069</bdi></b>`);
        expect(html).not.toContain('<small>');
        expect(html).toContain('--cap:calc(5px + 15px * var(--fs, 1))');
        expect(bodyHtml(wall(), schema, frame({ w: 6, h: 2 }), words)).toContain('--cap:calc(5px + 30px * var(--fs, 1))');
        expect(bodyHtml(wall(), schema, frame({ w: 6, h: 2 }), words)).toContain('class="posters"');
    });
    test('what it says is under its caption, instead of how long ago', () => {
        const html = bodyHtml(wall({ posters: [{ title: 'a', caption: 'Album', at: 5, says: { title: '', text: 'count', value: 12 } }] }), schema, frame({ w: 6, h: 2 }), words);
        expect(html).toContain('<b><bdi>Album</bdi></b><small>\u2068count{&quot;time&quot;:&quot;12&quot;}\u2069</small>');
        expect(html).not.toContain('widget.service.ago');
    });
    test('only from this server, or from inside the page', () => {
        expect(pictureSrc('/api/service/picture/a"b')).toBe('/api/service/picture/a&quot;b');
        expect(pictureSrc('data:image/svg+xml;base64,AA')).toBe('data:image/svg+xml;base64,AA');
        for (const bad of [undefined, '', 'http://media.lan/x.jpg', '//media.lan/x', 'javascript:alert(1)', 'data:text/html,x', '/api/users']) expect(pictureSrc(bad)).toBe('');
    });
});

test('what keeps a service from showing anything is said in place of it, at every size', () => {
    const v = view({ notice: { title: 'why', text: 'how', name: '<b>x' } });
    for (const h of [1, 2, 4]) {
        const html = bodyHtml(v, schema, frame({ h }), words);
        expect(html).toContain('why');
        expect(html).toContain('&lt;b&gt;x');
        expect(html).not.toContain('<b>x');
        expect(html).not.toContain('K1');
    }
});

test('the foot names what its words are about', () => {
    expect(statusText({ tone: 'warn', text: 'lacks', name: 'album.read' }, 0, words)).toBe('lacks{"name":"album.read"}');
    expect(statusText({ tone: 'ok', text: 'fine' }, 0, words)).toBe('fine');
});

test('a ranking has the units of what it ranks', () => {
    const of = (kind?: Kind) => bodyHtml(view({ charts: [], lists: [{ key: 'l', title: 'L', kind, items: [{ label: 'a', value: 2 * 1024 ** 3 }] }] }), schema, frame(), words);
    expect(of()).toContain(`<b>${2 * 1024 ** 3}</b>`);
    expect(of('bytes')).toMatch(/<b>2(\.0+)? G/);
});

test('a service that is starting is not one that is down', () => {
    expect(stateFor('starting', words, { service: 'X', now: 0 })).toEqual({ title: 'widget.service.starting_title', text: 'widget.service.down_retry', error: false });
    expect(measured(59 * 60 + 59, 'minutes', words, 0)).toEqual({ text: '59', unit: '' });
});

describe('a picture that did not come', () => {
    const picture = (inside: string, alt: string | null) => {
        const wall = { innerHTML: '<img>' };
        const img = { outerHTML: '<img>', getAttribute: () => alt, closest: (sel: string) => (sel === inside ? wall : null) };
        pictureMissing(img as unknown as HTMLElement);
        return { wall: wall.innerHTML, img: img.outerHTML };
    };

    test('on a wall its title takes its place, as text', () => {
        expect(picture('.pic', 'Low <Tide>').wall).toBe('<span>Low &lt;Tide&gt;</span>');
        expect(picture('.pic', null).wall).toBe('<span></span>');
    });

    test('in a row it is the arrow of the ones that have none', () => {
        const row = picture('.ic', '');
        expect(row.img).toStartWith('<svg');
        expect(row.wall).toBe('<img>');
    });

    test('anywhere else it is left alone', () => {
        expect(picture('.other', 'x')).toEqual({ wall: '<img>', img: '<img>' });
    });
});

describe('rows that belong to something, and figures that are words', () => {
    const rows = (over: Partial<View>, at: Partial<Frame> = {}) => bodyHtml({ status: { tone: 'ok', text: 'On' }, rows: [], ...over }, schema, frame({ w: 6, h: 3, ...at }), words);
    const value = (over: object) => rows({ rows: [{ tone: 'ok', name: 'x', values: [{ title: 'T', ...over }] }] }).match(/<bdi dir="ltr">(.*?)<\/bdi>/)![1]!.replace(/[\u2068\u2069]/g, '');

    test('rows are drawn under what they belong to, which says its note once', () => {
        const html = rows({ rows: [
            { tone: 'ok', name: 'Lamp', group: 'Kitchen', group_note: { title: 'T', value: 21.4, unit: '°C', decimals: 1 }, values: [{ title: 'T', text: 'on' }] },
            { tone: 'off', name: 'Window', group: 'Kitchen', values: [{ title: 'T', text: 'closed' }] },
            { tone: 'ok', name: '<b>Door', group: '<i>Hall', values: [{ title: 'T', text: 'open' }] },
        ] });
        expect(html.match(/<section>/g)).toHaveLength(2);
        // No more columns than groups: one alone does not leave the rest of the tile empty.
        expect(html).toContain('column-count:2');
        expect(html).toContain('<h4><span title="Kitchen">Kitchen</span><b><bdi dir="ltr">21.4 °C</bdi></b></h4>');
        expect(html.indexOf('Window')).toBeLessThan(html.indexOf('Hall'));
        expect(html).toContain('&lt;i&gt;Hall');
        expect(html).not.toContain('<i>Hall');
        expect(rows({ rows: [{ tone: 'ok', name: 'Lamp' }] })).not.toContain('<section>');
    });
    test('a figure can be a word, and one for a tile of one row is only there', () => {
        const v: Partial<View> = { kpis: [{ key: 'a', label: 'Door', value: null, text: 'open' }, { key: 'b', label: 'Hidden', value: 3, mini: true }], rows: [{ tone: 'ok', name: 'x' }] };
        expect(rows(v)).toContain('>open<');
        expect(rows(v)).not.toContain('Hidden');
        expect(rows(v, { h: 1 })).toContain('Hidden');
    });
    test('a reading has its unit, its decimals and what it is on its way to', () => {
        expect(value({ value: 21.44, unit: '°C', decimals: 1 })).toBe('21.4 °C');
        expect(value({ value: 9, unit: '%' })).toBe('9%');
        expect(value({ value: 20, to: 21.5, unit: '°C', decimals: 1 })).toBe('20.0 → 21.5 °C');
        expect(value({ value: 7, kind: 'moment' })).toBe('d7 c7');
        expect(value({ value: 7, kind: 'day' })).toBe('d7');
        // What has words in it reads its own way in a column laid out for figures.
        const drawn = rows({ rows: [{ tone: 'ok', name: 'x', values: [{ title: 'T', value: 1_060_000, kind: 'until' }] }] });
        expect(drawn).toContain('<bdi dir="ltr">\u206860s\u2069</bdi>');
        expect(value({ text: ' ' })).toBe(' ');
        expect(value({})).toBe('—');
    });
});

describe('what can be done from a row', () => {
    const s: Schema = { ...schema, actions: [...schema.actions!, { id: 'lamp', label: 'Switch', toggle: true, row: true }, { id: 'scene', label: 'Launch', icon: 'play', row: true }] };
    const says = (text: string) => ({ title: 'State', text });
    const v = view({
        kpis: [], charts: [], lists: [], actions: [],
        rows: [
            { name: 'Sofa', tone: 'ok', values: [says('is-on'), says('an-hour')], act: { id: 'lamp', on: 'light.sofa', is: true } },
            { name: 'Desk', tone: 'off', values: [says('is-off')], act: { id: 'lamp', on: 'light."desk', is: false } },
            { name: 'Film', tone: 'off', values: [says('last-night')], act: { id: 'scene', on: 'scene.film' } },
            { name: 'Door', tone: 'ok', values: [says('is-open')] },
            { name: 'Odd', tone: 'ok', act: { id: 'safe', on: 'x' } },
        ],
    });
    const draw = (over: Partial<Frame> = {}) => bodyHtml(v, s, frame({ w: 4, h: 3, ...over }), words);
    const buttons = (html: string) => [...html.matchAll(/<button[^>]*class="ctl"[^>]*>/g)].map(m => m[0]);

    test('a switch says how it is and asks for the other, and a button only asks', () => {
        const [sofa, desk, film, ...more] = buttons(draw());
        expect(more).toEqual([]);
        expect(sofa).toContain('role="switch" aria-checked="true" data-act="lamp" data-on="light.sofa" data-value="off"');
        expect(sofa).toContain('aria-label="Switch: Sofa"');
        expect(desk).toContain('aria-checked="false" data-act="lamp" data-on="light.&quot;desk" data-value="on"');
        expect(film).toContain('data-act="scene" data-on="scene.film" data-value=""');
        expect(film).not.toContain('role="switch"');
    });

    test('only for whoever may act, and never in the foot nor in a tile of one row', () => {
        expect(buttons(draw({ canAct: false }))).toEqual([]);
        expect(draw({ canAct: false })).not.toContain('light.sofa');
        expect(buttons(draw({ h: 1 }))).toEqual([]);
        expect(footHtml(v, s, frame({ w: 4, h: 3 }), words)).not.toContain('data-act="lamp"');
    });

    test('where there is little room the switch says what the words said', () => {
        const read = (over: Partial<Frame>) => [...draw(over).matchAll(/<bdi dir="ltr">([^<]*)</g)].map(m => m[1]!.replace(/[\u2066-\u2069]/g, ''));
        expect(read({})).toEqual(['is-on', 'an-hour', 'is-off', 'last-night', 'is-open']);
        expect(read({ w: 3 })).toEqual(['an-hour', 'last-night', 'is-open']);
        expect(read({ w: 2 })).toEqual(['is-open']);
        // The rows without one keep its room, so that the readings stay in line, unless there is none to spare.
        expect(draw().split('<span class="ctl">').length - 1).toBe(2);
        expect(draw({ w: 2 })).not.toContain('<span class="ctl">');
    });

    test('a button is drawn with the icon of its action', () => {
        const search: Schema = { ...s, actions: s.actions!.map(x => (x.id === 'scene' ? { ...x, icon: 'search' } : x)) };
        expect(draw()).not.toContain('<circle cx="11" cy="11" r="7"/>');
        expect(bodyHtml(v, search, frame({ w: 4, h: 3 }), words)).toContain('<circle cx="11" cy="11" r="7"/>');
    });

    test('a row says its mark after the rest, in the words of the language', () => {
        const marked = view({ kpis: [], charts: [], lists: [], actions: [], rows: [{ name: 'Orbit', after: 'S2 E8', mark: 'state', tone: 'ok', values: [says('a')] }, { name: 'Coast', mark: 'state', tone: 'ok', values: [says('b')] }] });
        const html = bodyHtml(marked, s, frame({ w: 4, h: 3 }), { ...words, t: (k, p) => (k === 'state' ? 'downloaded' : words.t(k, p)) });
        expect(html).toContain('S2 E8 · downloaded');
        expect(html.split('downloaded').length - 1).toBeGreaterThanOrEqual(2);
    });

    test('while one is being done it turns, and none can be pressed', () => {
        const html = draw({ busy: { action: 'lamp', since: 0, on: 'light.sofa' } });
        expect(buttons(html).every(x => x.includes('aria-disabled="true"'))).toBe(true);
        expect([...html.matchAll(/<button[^>]*class="ctl".*?<\/button>/g)].map(m => m[0].includes('class="spin"'))).toEqual([true, false, false]);
    });

    test('that nothing changed has words of its own', () => {
        expect(reasonKey('no_change')).toBe('widget.service.reason_no_change');
    });
});
