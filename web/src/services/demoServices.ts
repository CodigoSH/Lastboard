/**
 * The service widgets of the demo, which has no server to read a service for it.
 *
 * What they show was made by the adapters themselves reading a made-up service
 * (see internal/web/services/servicetest/demo.go): the widget's settings, and a
 * reading in each state with everything shown. Here that reading is trimmed to
 * what a widget chose, the way the adapter does it, and its times are moved to
 * the visit. The tests check the trimming against what the adapter made for
 * each choice. Pausing, the switches and a test run really happen, for as long
 * as the visit lasts.
 */
import type { Row, Schema, ServiceContent, ServiceReply, View } from '../widgets/service/serviceTypes';
import adguard from './demoServices/adguard.json';
import homeassistant from './demoServices/homeassistant.json';
import immich from './demoServices/immich.json';
import jellyfin from './demoServices/jellyfin.json';
import myspeed from './demoServices/myspeed.json';
import pbs from './demoServices/pbs.json';
import pihole from './demoServices/pihole.json';
import qbittorrent from './demoServices/qbittorrent.json';
import radarr from './demoServices/radarr.json';
import sonarr from './demoServices/sonarr.json';

export interface DemoFile { anchor: number; schema: Schema; states: Record<string, View> }

const FILES: Record<string, DemoFile> = {
    adguard: adguard as unknown as DemoFile,
    homeassistant: homeassistant as unknown as DemoFile,
    immich: immich as unknown as DemoFile,
    jellyfin: jellyfin as unknown as DemoFile,
    myspeed: myspeed as unknown as DemoFile,
    pbs: pbs as unknown as DemoFile,
    pihole: pihole as unknown as DemoFile,
    qbittorrent: qbittorrent as unknown as DemoFile,
    radarr: radarr as unknown as DemoFile,
    sonarr: sonarr as unknown as DemoFile,
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** What a demo widget's service is doing now: its state, a pause's end, its switches. */
interface Live { state: string; until?: number; toggles: Record<string, boolean>; runEnds?: number;
    /** What was done to the things of its rows. */
    done?: Record<string, { value: string; at: number }>;
}
const live = new Map<number, Live>();

/** The services whose pause can have an end. */
const TIMED = new Set(['adguard', 'pihole']);

/** The two that look after what comes out, which are read alike. */
const ARR = new Set(['sonarr', 'radarr']);

/** How long the demo's speed test takes: long enough to see it run, not the half minute a real one does. */
export const DEMO_RUN_MS = 6000;
/** And a search, long enough to see that it is being done. */
const DEMO_SEARCH_MS = 1500;

export function demoSchemas(): Schema[] {
    return Object.values(FILES).map(f => f.schema);
}

function shows(schema: Schema, show: Record<string, boolean> | undefined, key: string): boolean {
    if (show && key in show) return !!show[key];
    return !!(schema.options || []).find(o => o.key === key)?.default;
}

function valueOf(schema: Schema, values: Record<string, string> | undefined, key: string): string {
    return values?.[key] || (schema.fields || []).find(f => f.key === key)?.default || '';
}

/** A view without the blocks nothing is in, as the server leaves them out. */
function compact(v: View): View {
    const out: any = { ...v };
    for (const k of ['kpis', 'charts', 'lists', 'actions'] as const) if (Array.isArray(out[k]) && !out[k].length) delete out[k];
    if (out.toggles && !Object.keys(out.toggles).length) delete out.toggles;
    for (const k of ['note', 'link'] as const) if (!out[k]) delete out[k];
    for (const k of ['table', 'runs', 'charts', 'kpis', 'lists', 'actions', 'toggles'] as const) if (out[k] === undefined) delete out[k];
    if (out.status?.facts && !out.status.facts.length) delete out.status.facts;
    return out;
}

/**
 * The reading a widget gets in a state: the full one trimmed to its choices.
 * Pure; the state names are the demo file's.
 */
export function trim(service: string, state: string, show: Record<string, boolean> | undefined,
    values: Record<string, string> | undefined, url: string): View {
    const file = FILES[service];
    const s = file.schema;
    const on = (key: string) => shows(s, show, key);
    let v: View;
    if (service === 'myspeed') {
        let period = valueOf(s, values, 'period');
        if (!file.states[`idle/${period}`]) period = '7d';
        v = structuredClone(file.states[`idle/${period}`]);
        // Paused or running, the foot is that state's, over the period's reading.
        if (state !== 'idle') {
            const over = file.states[`${state}/7d`];
            v.status = structuredClone(over.status);
            v.actions = over.actions ? [...over.actions] : undefined;
        }
        v.kpis = v.kpis?.filter(k => on(k.key));
        if (!on('chart')) v.charts = undefined;
        else if (!on('chart_ping')) v.charts = v.charts?.map(c => ({ ...c, series: c.series.slice(0, 2) }));
        if (!on('table')) v.table = undefined;
        if (!on('runs')) v.runs = undefined;
        if (!on('status')) v.status.text = '';
        if (!on('when')) delete v.status.at;
    } else if (service === 'pbs') {
        v = trimBackups(file, values, on);
    } else if (service === 'jellyfin') {
        v = trimMedia(file, values, on);
    } else if (service === 'immich') {
        v = trimPhotos(file, state, values, on);
    } else if (service === 'homeassistant') {
        v = trimHouse(file, values, on);
    } else if (service === 'pihole') {
        v = trimDns(file, state, values, on);
    } else if (service === 'qbittorrent') {
        v = trimTorrents(file, state, values, on);
    } else if (ARR.has(service)) {
        v = trimReleases(file, values, on);
    } else {
        v = structuredClone(file.states[state]);
        const rows = parseInt(valueOf(s, values, 'rows'), 10) || 5;
        v.kpis = v.kpis?.filter(k => on(k.key));
        if (!on('chart')) v.charts = undefined;
        v.lists = v.lists?.filter(l => on(l.key)).map(l => ({ ...l, items: l.items.slice(0, rows) }));
        if (!on('lists_rules')) delete v.status.facts;
        if (!on('status')) { v.status.text = ''; delete v.status.facts; }
        if (!on('act_filters')) {
            const switches = new Set((s.actions || []).filter(a => a.toggle).map(a => a.id));
            v.actions = v.actions?.filter(a => !switches.has(a));
            v.toggles = {};
        }
    }
    if (!on('version')) v.note = undefined;
    v.link = on('link') ? url : undefined;
    return compact(v);
}

/** What each value of a machine's row is there for, in the order the adapter puts them. */
const ROW_OPTIONS = ['row_last', 'row_size', 'row_verified', 'row_count'];
/** Which option lists each kind of task, by the name its row has. */
const TASK_OPTIONS: Record<string, string> = {
    'widget.service.pbs.task_backup': 'task_backup', 'widget.service.pbs.verification': 'task_verify', 'widget.service.pbs.task_sync': 'task_sync',
    'widget.service.pbs.task_prune': 'task_prune', 'widget.service.pbs.task_gc': 'task_gc',
};

/** A backup server's reading, which is another in each of its views. */
function trimBackups(file: DemoFile, values: Record<string, string> | undefined, on: (key: string) => boolean): View {
    const view = valueOf(file.schema, values, 'view');
    // The demo's machines are late at 26 hours or at 36: none has waited in between.
    const late = valueOf(file.schema, values, 'late') === '26' ? '26' : '36';
    const name = view === 'summary' ? `summary/${late}` : view === 'machines' ? `machines/${late}${on('row_first') ? '' : '/plain'}` : view;
    const v: View = structuredClone(file.states[name] ?? file.states['summary/36']);
    const known = new Set((file.schema.options || []).map(o => o.key));
    if (!v.rows) v.kpis = v.kpis?.filter(k => on(k.key));
    v.charts = v.charts?.filter(c => on(c.key));
    v.lists = v.lists?.filter(l => !known.has(l.key) || on(l.key));
    if (!on('space_table')) v.table = undefined;
    if (!on('space_gc')) v.runs = undefined;
    if (view === 'machines') v.rows = v.rows?.map(r => (r.values ? { ...r, values: r.values.filter((_, i) => on(ROW_OPTIONS[i]!)) } : r));
    if (view === 'tasks') v.rows = v.rows?.filter(r => on(TASK_OPTIONS[r.label ?? ''] ?? '') && (!on('task_failed') || r.tone === 'bad'));
    if (!on('status')) { v.status.text = ''; delete v.status.facts; }
    if (!on('act_verify')) v.actions = undefined;
    return v;
}

/** A media server's reading, which is another in each of its views. */
function trimMedia(file: DemoFile, values: Record<string, string> | undefined, on: (key: string) => boolean): View {
    const view = valueOf(file.schema, values, 'view');
    const name = view === 'playing' && !on('titles') ? 'playing/untitled' : view;
    const v: View = structuredClone(file.states[name] ?? file.states.summary!);
    const known = new Set((file.schema.options || []).map(o => o.key));
    v.kpis = v.kpis?.filter(k => !known.has(k.key) || on(k.key));
    v.charts = v.charts?.filter(c => on(c.key));
    v.lists = v.lists?.filter(l => on(l.key) && (l.key !== 'by_user' || on('users')));
    if (view === 'playing') {
        v.rows = v.rows?.map(r => {
            const [user, device] = (r.after ?? '').split(' · ');
            const after = [on('users') && user, on('devices') && device].filter(Boolean).join(' · ');
            // How it is sent comes first, and a pause is said in any case; then how far along it is.
            const out = { ...r, after, values: r.values?.filter((_, i) => (i ? on('progress') : on('method') || r.tone === 'off')) };
            if (!after) delete (out as Partial<typeof out>).after;
            if (!on('progress')) delete out.progress;
            if (!out.values?.length) delete out.values;
            return out;
        });
    }
    v.posters = v.posters?.map(({ caption, at, link, ...p }) => ({ ...p, ...(on('caption') ? { caption, at } : {}), ...(on('links') ? { link } : {}) }));
    if (!v.posters) delete v.posters;
    if (!on('status')) { v.status.text = ''; delete v.status.facts; delete v.status.at; }
    if (!on('act_scan')) v.actions = undefined;
    return v;
}

/** A photo library's reading, which is another in each of its views and while its work is paused. */
function trimPhotos(file: DemoFile, state: string, values: Record<string, string> | undefined, on: (key: string) => boolean): View {
    const view = valueOf(file.schema, values, 'view');
    const name = view === 'photos' ? `photos/${valueOf(file.schema, values, 'which')}` : view === 'summary' && valueOf(file.schema, values, 'whose') === 'all' ? 'summary/all' : view;
    const v: View = structuredClone(file.states[name] ?? file.states.summary!);
    const paused = state === 'paused' ? file.states[`paused/${view}`] : undefined;
    if (paused) Object.assign(v, structuredClone({ status: paused.status, actions: paused.actions, rows: paused.rows }));
    if (!v.posters) v.kpis = v.kpis?.filter(k => on(k.key));
    v.charts = v.charts?.filter(c => on(c.key));
    v.lists = v.lists?.filter(l => on(l.key));
    // A library has a name of its own, and what is idle is a kind of work.
    v.rows = v.rows?.filter(r => (r.name ? on('libraries') : r.tone !== 'off' || on('idle')));
    if (!v.rows) delete v.rows;
    const captions = on(view === 'albums' ? 'count' : 'caption');
    v.posters = v.posters?.map(({ caption, says, link, ...p }) => ({
        ...p, ...(captions && caption ? { caption } : {}), ...(captions && says ? { says } : {}), ...(on('links') ? { link } : {}),
    }));
    if (!v.posters) delete v.posters;
    if (!on('status')) { v.status.text = ''; delete v.status.facts; delete v.status.at; }
    v.actions = v.actions?.filter(a => on(a === 'scan' ? 'act_scan' : 'act_jobs'));
    return v;
}

/** A Pi-hole's reading, which is another in each of its views and while it is paused. */
function trimDns(file: DemoFile, state: string, values: Record<string, string> | undefined, on: (key: string) => boolean): View {
    const v: View = structuredClone(file.states[`${state}/${valueOf(file.schema, values, 'view')}`] ?? file.states['on/summary']!);
    const rows = parseInt(valueOf(file.schema, values, 'rows'), 10) || 5;
    v.kpis = v.kpis?.filter(k => on(k.key));
    if (!on('chart')) v.charts = undefined;
    v.lists = v.lists?.filter(l => on(l.key)).map(l => ({ ...l, items: l.items.slice(0, rows) }));
    // What is not a warning is one of its lists.
    v.rows = v.rows?.filter(r => on(r.group === 'widget.service.pihole.messages' ? 'messages' : 'adlists'));
    if (!v.rows?.length) delete v.rows;
    if (!on('status')) v.status.text = '';
    v.actions = v.actions?.filter(a => on(a === 'update' ? 'act_update' : 'act_pause'));
    return v;
}

/** What comes out, is downloaded and is missing, which is another reading in each view. */
function trimReleases(file: DemoFile, values: Record<string, string> | undefined, on: (key: string) => boolean): View {
    const view = valueOf(file.schema, values, 'view');
    const more = view === 'next' ? valueOf(file.schema, values, 'days') : view === 'covers' ? valueOf(file.schema, values, 'covers') : '';
    const name = view === 'summary' && !on('attention') ? 'summary/plain' : more ? `${view}/${more}` : view;
    const v: View = structuredClone(file.states[name] ?? file.states.summary!);
    if (view === 'summary') {
        v.kpis = v.kpis?.filter(k => on(k.key));
        const lists: Record<string, string> = { attention: 'attention', downloading: 'queue', next: 'next' };
        v.rows = v.rows?.filter(r => on(lists[r.group!.replace('widget.service.arr.', '')]!));
        if (!v.rows?.length) delete v.rows;
    }
    for (const r of v.rows ?? []) {
        if (!on('faces')) delete r.face;
        if (!on('have')) delete r.mark;
        if (!on('act_search')) delete r.act;
        if (view === 'queue' && !on('weight')) r.values = r.values?.slice(0, 1);
    }
    if (!on('caption')) for (const p of v.posters ?? []) { delete p.caption; delete p.says; delete p.at; }
    if (!on('status')) { v.status.text = ''; delete v.status.facts; delete v.status.name; }
    v.actions = v.actions?.filter(a => on(a === 'feeds' ? 'act_feeds' : 'act_search'));
    return v;
}

const QB = 'widget.service.qbittorrent.';

/** What is downloaded and shared, which is another reading in each view and while everything is paused. */
function trimTorrents(file: DemoFile, state: string, values: Record<string, string> | undefined, on: (key: string) => boolean): View {
    const view = valueOf(file.schema, values, 'view');
    const name = view === 'summary' && !on('attention') ? 'summary/plain' : view;
    const v: View = structuredClone(file.states[`${state}/${name}`] ?? file.states['on/summary']!);
    if (view === 'summary') {
        v.kpis = v.kpis?.filter(k => on(k.key));
        const lists: Record<string, string> = { 'widget.service.arr.attention': 'attention', 'widget.service.arr.downloading': 'queue', [`${QB}sharing`]: 'shared' };
        v.rows = v.rows?.filter(r => on(lists[r.group!]!));
        if (!v.rows?.length) delete v.rows;
    } else {
        // Of a row, a speed has its unit and what is left are amounts of data.
        const bytes = view === 'downloads' ? 'weight' : 'sent';
        v.rows = v.rows?.filter(r => view === 'downloads' || r.tone === 'ok' || on('still'));
        for (const r of v.rows ?? []) {
            r.values = r.values?.filter(x => (x.unit ? on('speed') : x.kind !== 'bytes' || on(bytes)));
            if (!on('act_one')) delete r.act;
        }
    }
    if (!on('status')) { v.status.text = ''; delete v.status.facts; }
    v.actions = v.actions?.filter(a => on(a === 'limits' ? 'act_limits' : 'act_all'));
    if (!on('act_limits')) v.toggles = {};
    return v;
}

/** What the visitor stopped, started again or slowed down, over its reading. */
function torrentsAfter(v: View, l: Live, view: string, foot: boolean): void {
    if (v.toggles && 'limits' in v.toggles) v.toggles.limits = !!l.toggles.limits;
    if (l.toggles.limits && l.state === 'on' && foot && view !== 'sharing') {
        v.status.text = `${QB}limited`;
        delete v.status.facts;
    }
    if (view !== 'downloads' || !l.done) return;
    for (const r of v.rows ?? []) {
        const did = r.act && l.done[r.act.on];
        if (!did || did.value === (r.act!.id === 'stop' ? 'start' : 'stop')) continue;
        const stopped = did.value === 'stop';
        r.act!.id = stopped ? 'start' : 'stop';
        r.tone = stopped ? 'off' : 'ok';
        delete r.after;
        const { title } = r.values![0]!;
        r.values = [{ title, text: stopped ? 'widget.service.homeassistant.paused' : 'widget.service.arr.coming_in' }, ...r.values!.slice(1).filter(x => !x.unit)];
    }
    // The figures over the rows are what those still coming in add up to.
    const all = FILES.qbittorrent!.states['on/downloads']!.rows!;
    const [fast, count] = v.kpis!;
    fast!.value = all.reduce((sum, r) => sum + (l.done![r.act?.on ?? '']?.value === 'stop' ? 0 : r.values!.find(x => x.unit)?.value ?? 0), 0);
    count!.value = v.rows!.filter(r => r.tone === 'ok').length;
    const bad = v.rows!.filter(r => r.tone === 'bad').length;
    if (v.status.facts) {
        if (bad) v.status.facts[0]!.value = bad;
        else v.status = { tone: 'ok', text: 'attention.all_good' };
    }
}

const HA = 'widget.service.homeassistant.';
/** Which option lists each thing of the summary, by what its row says; what says none of these is the heating. */
const HOUSE_OPTIONS: Record<string, string> = {
    detected: 'l_danger', open_state: 'l_open', unlocked: 'l_locks', disarmed: 'l_locks', light_on: 'l_lights',
};

/** A house's reading, which is another in each of its views. */
function trimHouse(file: DemoFile, values: Record<string, string> | undefined, on: (key: string) => boolean): View {
    const view = valueOf(file.schema, values, 'view');
    const name = view === 'rooms' && !on('room_temp') ? 'rooms/plain' : view === 'chart' ? `chart/${valueOf(file.schema, values, 'span')}` : view;
    const v: View = structuredClone(file.states[name] ?? file.states[view] ?? file.states.home!);
    const known = new Set((file.schema.options || []).map(o => o.key));
    v.kpis = view === 'chart' ? (on('now') ? v.kpis : []) : v.kpis?.filter(k => !known.has(k.key) || on(k.key));
    if (!on('table')) v.table = undefined;
    const says = (r: Row) => (r.values?.[0]?.text ?? '').replace(HA, '');
    if (view === 'home') v.rows = v.rows?.filter(r => on(HOUSE_OPTIONS[says(r)] ?? 'l_climate'));
    if (view === 'alerts') {
        const about = (r: Row) => (says(r) === 'unavailable' ? 'silent' : r.values?.[0]?.title === `${HA}battery` ? 'battery' : r.tone === 'off' ? 'updates' : '');
        v.rows = v.rows?.filter(r => !about(r) || on(about(r)));
    }
    if (view === 'home' || view === 'entities') {
        for (const r of v.rows ?? []) {
            if (!on('room')) delete r.after;
            if (!on('since')) r.values = r.values?.slice(0, 1);
        }
    }
    if (!on('controls')) for (const r of v.rows ?? []) delete r.act;
    if (!on('status')) { v.status.text = ''; delete v.status.facts; }
    return v;
}

/** What the visitor did to the things of a house, over its reading. */
function touched(v: View, done: Record<string, { value: string; at: number }>): void {
    for (const r of v.rows ?? []) {
        const did = r.act && done[r.act.on];
        if (!did) continue;
        if (r.act!.is !== undefined) {
            const is = did.value === 'on';
            r.act!.is = is;
            r.tone = is ? 'ok' : 'off';
            r.values![0]!.text = `${HA}${r.act!.id === 'light' ? 'light_' : ''}${did.value}`;
        }
        for (const x of r.values ?? []) if (x.kind === 'since') x.value = did.at;
    }
}

/** An agenda is moved by whole days, so that nobody has the dentist at four in the morning, and what is today is counted again. */
function shiftAgenda(v: View, now: number): void {
    const starts = (v.rows ?? []).map(r => r.values?.[0]?.value ?? 0);
    const days = Math.ceil((now - Math.min(...starts)) / DAY) * DAY;
    const midnight = new Date(now).setHours(24, 0, 0, 0);
    for (const r of v.rows ?? []) {
        for (const x of r.values ?? []) x.value! += days;
        r.tone = r.values![0]!.value! < midnight ? 'ok' : 'off';
    }
    for (const k of v.kpis ?? []) {
        if (k.key === 'today') k.value = starts.filter(s => s + days < midnight).length;
        if (k.key === 'next') k.value = Math.min(...starts) + days;
    }
}

/** What comes out is moved by the days there are from one date to the other, so that today's is today's at any time of the visit. */
function shiftReleases(v: View, anchor: number, now: number): void {
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(anchor).setHours(0, 0, 0, 0)) / DAY) * DAY;
    const says = (v.posters ?? []).flatMap(p => (p.says ? [p.says] : []));
    for (const x of [...(v.kpis ?? []), ...(v.rows ?? []).flatMap(r => r.values ?? []), ...says]) {
        if ((x.kind === 'moment' || x.kind === 'date') && typeof x.value === 'number') x.value += days;
        if (x.kind === 'since' && typeof x.value === 'number') x.value += now - anchor;
    }
    for (const p of v.posters ?? []) if (p.at) p.at += now - anchor;
}

/** Moves a reading made at anchor to now, in whole hours so the bars keep their hours. */
export function shift(v: View, anchor: number, now: number, service = ''): View {
    if (ARR.has(service)) {
        shiftReleases(v, anchor, now);
        return v;
    }
    const delta = Math.round((now - anchor) / HOUR) * HOUR;
    // A bar for each day stays on its day.
    const days = Math.round((now - anchor) / DAY) * DAY;
    v.charts = v.charts?.map(c => ({ ...c, times: c.times.map(t => t + (c.times[1]! - c.times[0]! >= DAY ? days : delta)) }));
    if (!v.charts) delete v.charts;
    if (v.status.at) v.status.at += delta;
    if (v.rows?.[0]?.values?.[0]?.kind === 'moment') {
        shiftAgenda(v, now);
        return v;
    }
    for (const p of v.posters ?? []) {
        if (p.at) p.at += delta;
        // The day a photo was taken: a late one follows the visit, and an old one stays in its year.
        if (p.says?.kind === 'date' && anchor - p.says.value! < 90 * DAY) p.says.value! += days;
    }
    for (const x of [...(v.kpis ?? []), ...(v.rows ?? []).flatMap(r => [...(r.values ?? []), ...(r.note ? [r.note] : [])])]) {
        if ((x.kind === 'since' || x.kind === 'until') && typeof x.value === 'number') x.value += delta;
    }
    return v;
}

function liveOf(itemId: number, service: string): Live {
    let l = live.get(itemId);
    if (!l) {
        const first = service === 'myspeed' ? 'idle' : 'on';
        l = { state: first, toggles: { ...(FILES[service].states[service === 'myspeed' ? 'idle/7d' : 'on']?.toggles || {}) } };
        live.set(itemId, l);
    }
    return l;
}

/** What a demo widget reads now. */
export function demoRead(itemId: number, c: Partial<ServiceContent>, now = Date.now()): ServiceReply {
    const service = c.service || '';
    const file = FILES[service];
    if (!file) return { ok: false, error: 'unsupported' };
    const l = liveOf(itemId, service);
    // A pause with an end, or a run, is over by itself.
    if (l.until && l.until <= now) { l.state = 'on'; l.until = undefined; }
    if (l.runEnds && l.runEnds <= now) { l.state = 'idle'; l.runEnds = undefined; }
    const v = shift(trim(service, l.state, c.show, c.values, c.url || ''), file.anchor, now, service);
    if (l.state === 'paused' && TIMED.has(service)) {
        if (l.until) v.status.until = l.until; else delete v.status.until;
    }
    if (service === 'adguard') {
        if (v.toggles) for (const id of Object.keys(v.toggles)) v.toggles[id] = !!l.toggles[id];
    }
    if (service === 'qbittorrent') torrentsAfter(v, l, valueOf(file.schema, c.values, 'view'), shows(file.schema, c.show, 'status'));
    else if (l.done) touched(v, l.done);
    return { ok: true, view: v };
}

/** Does what a demo widget's button asks, and answers with the reading after it. */
export async function demoAct(itemId: number, c: Partial<ServiceContent>, action: string, value: string,
    wait: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)), on = ''): Promise<ServiceReply> {
    const service = c.service || '';
    if (!FILES[service]) return { ok: false, error: 'unsupported' };
    const l = liveOf(itemId, service);
    const def = (FILES[service].schema.actions || []).find(a => a.id === action);
    if (!def) return { ok: false, error: 'refused' };
    if (ARR.has(service)) {
        // It finds nothing in a demo, and says that it was asked.
        await wait(DEMO_SEARCH_MS);
    } else if (def.row) {
        (l.done ??= {})[on] = { value: service === 'qbittorrent' ? action : value, at: Date.now() };
    } else if (def.toggle) {
        l.toggles[action] = value === 'on';
    } else if (action === 'pause') {
        l.state = 'paused';
        const ms = Number(value) || 0;
        l.until = TIMED.has(service) && ms > 0 ? Date.now() + ms : undefined;
    } else if (action === 'resume') {
        l.state = service === 'myspeed' ? 'idle' : 'on';
        l.until = undefined;
    } else if (action === 'run') {
        // As the real one: the answer comes when the test is over.
        l.state = 'running';
        l.runEnds = Date.now() + DEMO_RUN_MS;
        await wait(DEMO_RUN_MS);
        l.state = 'idle';
        l.runEnds = undefined;
    }
    return demoRead(itemId, c);
}

/** Forgets what the demo's widgets were doing, for the tests. */
export function resetDemoServices(): void {
    live.clear();
}
