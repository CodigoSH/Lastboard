import { beforeEach, describe, expect, test } from 'bun:test';
import { demoAct, demoRead, demoSchemas, resetDemoServices, shift, trim } from './demoServices';
import adguardCases from './demoServices/adguard.cases.json';
import homeassistantCases from './demoServices/homeassistant.cases.json';
import immichCases from './demoServices/immich.cases.json';
import jellyfinCases from './demoServices/jellyfin.cases.json';
import myspeedCases from './demoServices/myspeed.cases.json';
import pbsCases from './demoServices/pbs.cases.json';
import piholeCases from './demoServices/pihole.cases.json';
import qbittorrentCases from './demoServices/qbittorrent.cases.json';
import radarrCases from './demoServices/radarr.cases.json';
import sonarrCases from './demoServices/sonarr.cases.json';
import type { View } from '../widgets/service/serviceTypes';

interface Case { state: string; show?: Record<string, boolean>; values?: Record<string, string>; view: View }

/** A reading whose moments only say they are there: they are made when the file is, and the demo moves them anyway. */
function timeless(x: unknown): unknown {
    if (Array.isArray(x)) return x.map(timeless);
    if (x && typeof x === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(x)) {
            const moment = k === 'value' && ((x as any).kind === 'since' || (x as any).kind === 'until') && typeof v === 'number';
            out[k] = moment ? 'a moment' : !['times', 'until', 'at'].includes(k) ? timeless(v) : Array.isArray(v) ? v.length : 'a moment';
        }
        return out;
    }
    return x;
}

const SERVICES: [string, string, Case[]][] = [
    ['adguard', 'http://192.168.1.2:3000', adguardCases as unknown as Case[]],
    ['homeassistant', 'http://192.168.1.8:8123', homeassistantCases as unknown as Case[]],
    ['immich', 'http://192.168.1.9:2283', immichCases as unknown as Case[]],
    ['jellyfin', 'http://192.168.1.7:8096', jellyfinCases as unknown as Case[]],
    ['myspeed', 'http://192.168.1.2:5216', myspeedCases as unknown as Case[]],
    ['pbs', 'https://192.168.1.5:8007', pbsCases as unknown as Case[]],
    ['pihole', 'http://192.168.1.3', piholeCases as unknown as Case[]],
    ['qbittorrent', 'http://192.168.1.7:8080', qbittorrentCases as unknown as Case[]],
    ['radarr', 'http://192.168.1.7:7878', radarrCases as unknown as Case[]],
    ['sonarr', 'http://192.168.1.7:8989', sonarrCases as unknown as Case[]],
];

describe('the demo trims a reading as the adapter does', () => {
    for (const [service, url, cases] of SERVICES) {
        test(`${service}: every choice the adapter was asked about`, () => {
            expect(cases.length).toBeGreaterThan(10);
            for (const c of cases) {
                const label = `${c.state} ${JSON.stringify(c.show ?? {})} ${JSON.stringify(c.values ?? {})}`;
                expect({ label, view: timeless(trim(service, c.state, c.show, c.values, url)) })
                    .toEqual({ label, view: timeless(c.view) });
            }
        });
    }

    test('a moment of the reading is the time of the visit, in whole hours', () => {
        const v: View = { status: { tone: 'ok', text: '', at: 1_000 }, charts: [{ key: 'x', kind: 'bars', title: '', times: [1_000], series: [] }] };
        shift(v, 1_000, 1_000 + 5 * 3_600_000 + 60_000);
        expect(v.status.at).toBe(1_000 + 5 * 3_600_000);
        expect(v.charts![0].times[0]).toBe(1_000 + 5 * 3_600_000);
    });

    test('what a row and a figure say of when moves with the visit, and a bar stays on its day', () => {
        const DAY = 86_400_000;
        const noon = 100 * DAY + DAY / 2;
        const v: View = {
            status: { tone: 'ok', text: '' },
            kpis: [{ key: 'a', label: '', value: noon, kind: 'since' }, { key: 'b', label: '', value: 5, kind: 'span' }],
            rows: [{ tone: 'bad', note: { title: '', value: noon, kind: 'since' } }, { tone: 'ok', values: [{ title: '', value: noon, kind: 'until' }, { title: '', value: 7 }] }],
            charts: [{ key: 'x', kind: 'bars', title: '', times: [noon - DAY, noon], series: [] }],
            posters: [{ title: 'a', at: noon }, { title: 'b' }, { title: 'c', says: { title: '', kind: 'date', value: noon } }, { title: 'd', says: { title: '', kind: 'date', value: noon - 400 * DAY } }],
        };
        const later = noon + 3 * DAY + 11 * 3_600_000;
        shift(v, noon, later);
        expect(v.kpis!.map(k => k.value)).toEqual([later, 5]);
        expect(v.rows![0].note!.value).toBe(later);
        expect(v.rows![1].values!.map(x => x.value)).toEqual([later, 7]);
        expect(v.charts![0].times).toEqual([noon + 2 * DAY, noon + 3 * DAY]);
        expect(v.posters!.map(p => p.at)).toEqual([later, undefined, undefined, undefined]);
        // A photo is of the day it was taken; an old one stays where it was.
        expect(v.posters!.map(p => p.says?.value)).toEqual([undefined, undefined, noon + 3 * DAY, noon - 400 * DAY]);
    });

    test('an agenda keeps its hours, starts within a day and says again what is today', () => {
        const at = (hour: number) => new Date(2027, 4, 11, hour, 30).getTime();
        for (const now of [at(1), at(9), at(20), at(23)]) {
            const v = demoRead(90, { service: 'homeassistant', url: 'x', values: { view: 'agenda' } }, now).view!;
            const starts = v.rows!.map(r => r.values![0]!.value!);
            expect(starts.every(s => s >= now)).toBe(true);
            expect(starts[0]! - now).toBeLessThanOrEqual(86_400_000);
            expect(new Date(starts[0]!).getUTCHours()).toBe(18);
            expect(v.rows!.map(r => r.values![1]!.value!)).toEqual(starts);
            const today = starts.filter(s => new Date(s).toDateString() === new Date(now).toDateString()).length;
            expect(v.kpis!.map(k => k.value)).toEqual([today, 6, starts[0]!]);
            expect(v.rows!.filter(r => r.tone === 'ok').length).toBe(today);
        }
    });

    test('what comes out today comes out on the day of the visit, at any time of it, and what is downloaded was before', () => {
        for (const hour of [0, 9, 23]) {
            const now = new Date(2027, 2, 14, hour, 30).getTime();
            const next = demoRead(91, { service: 'radarr', url: 'x', values: { view: 'next', days: '30' } }, now).view!;
            const first = next.rows![0]!.values![0]!.value!;
            expect(Math.round((new Date(first).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000)).toBe(2);
            expect(next.kpis![0]!.value).toBe(first);
            const covers = demoRead(92, { service: 'sonarr', url: 'x', values: { view: 'covers' } }, now).view!;
            expect(new Date(covers.posters![0]!.says!.value! - 43_200_000).getTime()).toBeLessThan(now + 86_400_000);
            const recent = demoRead(93, { service: 'sonarr', url: 'x', values: { view: 'covers', covers: 'recent' } }, now).view!;
            expect(now - recent.posters![0]!.at!).toBe(3 * 3_600_000);
            expect(now - recent.kpis![0]!.value!).toBe(3 * 3_600_000);
            const lost = demoRead(94, { service: 'sonarr', url: 'x', values: { view: 'missing' } }, now).view!;
            expect(lost.rows!.every(r => r.values![0]!.value! < now)).toBe(true);
        }
    });

    test('the settings are the services the demo has', () => {
        expect(demoSchemas().map(s => s.id).sort()).toEqual(['adguard', 'homeassistant', 'immich', 'jellyfin', 'myspeed', 'pbs', 'pihole', 'qbittorrent', 'radarr', 'sonarr']);
    });
});

describe('the demo widgets act for the visit', () => {
    test('a light of the house is turned off, a scene launched, and the rest stays', async () => {
        resetDemoServices();
        const rooms = { service: 'homeassistant', url: 'x', show: { controls: true }, values: { view: 'rooms' } };
        const row = (v: View, on: string) => v.rows!.find(r => r.act?.on === on)!;
        const before = demoRead(70, rooms).view!;
        expect(row(before, 'light.living').act!.is).toBe(true);
        const now = Date.now();
        const after = (await demoAct(70, rooms, 'light', 'off', undefined, 'light.living')).view!;
        expect(row(after, 'light.living')).toMatchObject({ tone: 'off', act: { is: false }, values: [{ text: 'widget.service.homeassistant.light_off' }] });
        expect(row(after, 'light.kitchen')).toEqual(row(before, 'light.kitchen'));
        const plug = (await demoAct(70, rooms, 'plug', 'on', undefined, 'switch.coffee')).view!;
        expect(row(plug, 'switch.coffee')).toMatchObject({ tone: 'ok', values: [{ text: 'widget.service.homeassistant.on' }] });
        const film = (await demoAct(70, rooms, 'scene', '', undefined, 'scene.movie')).view!;
        expect(row(film, 'scene.movie').values![0]!.value).toBeGreaterThanOrEqual(now);
        // Another tile is another house, and one without controls has none.
        expect(row(demoRead(71, rooms).view!, 'light.living').act!.is).toBe(true);
        expect(demoRead(70, { ...rooms, show: {} }).view!.rows!.some(r => r.act)).toBe(false);
    });

    beforeEach(resetDemoServices);
    const ag = { service: 'adguard', url: 'http://192.168.1.2:3000' };
    const ms = { service: 'myspeed', url: 'http://192.168.1.2:5216' };
    const none = () => Promise.resolve();

    test('a pause for a while ends by itself, one until resumed does not', async () => {
        const paused = (await demoAct(1, ag, 'pause', '60000', none)).view!;
        expect(paused.status.tone).toBe('warn');
        expect(paused.actions).toContain('resume');
        expect(paused.status.until).toBeGreaterThan(Date.now());
        expect(demoRead(1, ag, Date.now() + 61_000).view!.status.tone).toBe('ok');

        const forever = (await demoAct(2, ag, 'pause', '0', none)).view!;
        expect(forever.status.until).toBeUndefined();
        expect(demoRead(2, ag, Date.now() + 86_400_000).view!.status.tone).toBe('warn');
        expect((await demoAct(2, ag, 'resume', '', none)).view!.status.tone).toBe('ok');
    });

    test('a paused Pi-hole says until when in both of its views, and goes on', async () => {
        const ph = { service: 'pihole', url: 'x' };
        const lists = { ...ph, values: { view: 'server' } };
        const v = (await demoAct(10, ph, 'pause', '60000', none)).view!;
        expect(v.actions).toEqual(['resume']);
        expect(v.status.until).toBeGreaterThan(Date.now());
        expect(demoRead(10, lists).view!.actions).toEqual(['resume', 'update']);
        expect(demoRead(10, lists, Date.now() + 61_000).view!.actions).toEqual(['pause', 'update']);
        expect((await demoAct(10, lists, 'update', '', none)).ok).toBe(true);
    });

    test('paused photo work says so in every view that shows it, and goes on', async () => {
        const server = { service: 'immich', url: 'x', values: { view: 'server' } };
        const v = (await demoAct(9, server, 'pause', '', none)).view!;
        expect(v.status.tone).toBe('warn');
        expect(v.actions).toEqual(['resume', 'scan']);
        expect(v.rows!.some(r => r.values![0]!.text === 'docker.state_paused')).toBe(true);
        expect(demoRead(9, { ...server, values: { view: 'photos' } }).view!.status.tone).toBe('ok');
        expect((await demoAct(9, server, 'resume', '', none)).view!.actions).toEqual(['pause', 'scan']);
    });

    test('a switch stays where it was put, for that widget only', async () => {
        expect(demoRead(3, ag).view!.toggles!.safebrowsing).toBe(false);
        expect((await demoAct(3, ag, 'safebrowsing', 'on', none)).view!.toggles!.safebrowsing).toBe(true);
        expect(demoRead(3, ag).view!.toggles!.safebrowsing).toBe(true);
        expect(demoRead(4, ag).view!.toggles!.safebrowsing).toBe(false);
    });

    test('a speed test runs, and the widget says so meanwhile', async () => {
        let during: View | undefined;
        const after = (await demoAct(5, ms, 'run', '', async () => { during = demoRead(5, ms).view; })).view!;
        expect(during!.status.tone).toBe('busy');
        expect(during!.actions).toBeUndefined();
        expect(after.status.tone).toBe('ok');
        expect(after.actions).toEqual(['run', 'pause']);
    });

    test('paused tests show the pause and the button to go on', async () => {
        const v = (await demoAct(6, ms, 'pause', '', none)).view!;
        expect(v.status.tone).toBe('warn');
        expect(v.actions).toEqual(['resume']);
        expect(v.status.at).toBeUndefined();
    });

    test('what is not one of the service\'s buttons does nothing', async () => {
        expect((await demoAct(7, ag, 'reboot', '', none)).ok).toBe(false);
        expect(demoRead(8, { service: 'nope' }).ok).toBe(false);
    });
});

describe('the demo\'s downloads', () => {
    beforeEach(resetDemoServices);
    const c = { service: 'qbittorrent', url: 'x', values: { view: 'downloads' } };
    const act = (action: string, value = '', on = '') => demoAct(7, c, action, value, async () => {}, on).then(r => r.view!);
    const named = (v: View, name: string) => v.rows!.find(r => r.name!.startsWith(name))!;

    test('one is stopped and started again, and the figures follow', async () => {
        const first = demoRead(7, c).view!;
        expect(first.kpis!.map(k => +k.value!.toFixed(1))).toEqual([18.7, 3]);
        const fedora = named(first, 'Fedora');
        let v = await act('stop', '', fedora.act!.on);
        expect(named(v, 'Fedora')).toMatchObject({ tone: 'off', act: { id: 'start' }, values: [{ text: 'widget.service.homeassistant.paused' }] });
        expect(v.kpis!.map(k => +k.value!.toFixed(1))).toEqual([7.3, 2]);
        v = await act('start', '', fedora.act!.on);
        expect(named(v, 'Fedora')).toEqual(fedora);
        // What failed is tried again, and nothing is wrong any more.
        v = await act('start', '', named(v, 'Harbour').act!.on);
        expect([named(v, 'Harbour').tone, named(v, 'Harbour').after, v.status.text]).toEqual(['ok', undefined, 'attention.all_good']);
    });

    test('everything is paused and resumed, and slowed down', async () => {
        let v = await act('pause');
        expect([v.status.text, v.actions![0], v.rows!.some(r => r.act)]).toEqual(['widget.service.qbittorrent.all_paused', 'resume', false]);
        v = await act('resume');
        expect(v.actions![0]).toBe('pause');
        v = await act('limits', 'on');
        expect([v.toggles, v.status.text]).toEqual([{ limits: true }, 'widget.service.qbittorrent.limited']);
        v = await act('limits', 'off');
        expect([v.toggles, v.status.text]).toEqual([{ limits: false }, demoRead(8, c).view!.status.text]);
    });
});
