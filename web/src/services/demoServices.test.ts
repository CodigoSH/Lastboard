import { beforeEach, describe, expect, test } from 'bun:test';
import { demoAct, demoRead, demoSchemas, resetDemoServices, shift, trim } from './demoServices';
import adguardCases from './demoServices/adguard.cases.json';
import myspeedCases from './demoServices/myspeed.cases.json';
import type { View } from '../widgets/service/serviceTypes';

interface Case { state: string; show?: Record<string, boolean>; values?: Record<string, string>; view: View }

/** A reading whose moments only say they are there: they are made when the file is, and the demo moves them anyway. */
function timeless(x: unknown): unknown {
    if (Array.isArray(x)) return x.map(timeless);
    if (x && typeof x === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(x)) {
            out[k] = !['times', 'until', 'at'].includes(k) ? timeless(v) : Array.isArray(v) ? v.length : 'a moment';
        }
        return out;
    }
    return x;
}

const SERVICES: [string, string, Case[]][] = [
    ['adguard', 'http://192.168.1.2:3000', adguardCases as unknown as Case[]],
    ['myspeed', 'http://192.168.1.2:5216', myspeedCases as unknown as Case[]],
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

    test('the settings are the two services', () => {
        expect(demoSchemas().map(s => s.id).sort()).toEqual(['adguard', 'myspeed']);
    });
});

describe('the demo widgets act for the visit', () => {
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
