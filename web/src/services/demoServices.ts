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
import type { Schema, ServiceContent, ServiceReply, View } from '../widgets/service/serviceTypes';
import adguard from './demoServices/adguard.json';
import myspeed from './demoServices/myspeed.json';

export interface DemoFile { anchor: number; schema: Schema; states: Record<string, View> }

const FILES: Record<string, DemoFile> = {
    adguard: adguard as unknown as DemoFile,
    myspeed: myspeed as unknown as DemoFile,
};

const HOUR = 3_600_000;

/** What a demo widget's service is doing now: its state, a pause's end, its switches. */
interface Live { state: string; until?: number; toggles: Record<string, boolean>; runEnds?: number }
const live = new Map<number, Live>();

/** How long the demo's speed test takes: long enough to see it run, not the half minute a real one does. */
export const DEMO_RUN_MS = 6000;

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

/** Moves a reading made at anchor to now, in whole hours so the bars keep their hours. */
export function shift(v: View, anchor: number, now: number): View {
    const delta = Math.round((now - anchor) / HOUR) * HOUR;
    v.charts = v.charts?.map(c => ({ ...c, times: c.times.map(t => t + delta) }));
    if (!v.charts) delete v.charts;
    if (v.status.at) v.status.at += delta;
    return v;
}

function liveOf(itemId: number, service: string): Live {
    let l = live.get(itemId);
    if (!l) {
        const first = service === 'myspeed' ? 'idle' : 'on';
        l = { state: first, toggles: { ...(FILES[service].states[service === 'myspeed' ? 'idle/7d' : 'on'].toggles || {}) } };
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
    const v = shift(trim(service, l.state, c.show, c.values, c.url || ''), file.anchor, now);
    if (service === 'adguard') {
        if (l.state === 'paused') {
            if (l.until) v.status.until = l.until; else delete v.status.until;
        }
        if (v.toggles) for (const id of Object.keys(v.toggles)) v.toggles[id] = !!l.toggles[id];
    }
    return { ok: true, view: v };
}

/** Does what a demo widget's button asks, and answers with the reading after it. */
export async function demoAct(itemId: number, c: Partial<ServiceContent>, action: string, value: string,
    wait: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms))): Promise<ServiceReply> {
    const service = c.service || '';
    if (!FILES[service]) return { ok: false, error: 'unsupported' };
    const l = liveOf(itemId, service);
    const def = (FILES[service].schema.actions || []).find(a => a.id === action);
    if (!def) return { ok: false, error: 'refused' };
    if (def.toggle) {
        l.toggles[action] = value === 'on';
    } else if (action === 'pause') {
        l.state = 'paused';
        const ms = Number(value) || 0;
        l.until = service === 'adguard' && ms > 0 ? Date.now() + ms : undefined;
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
