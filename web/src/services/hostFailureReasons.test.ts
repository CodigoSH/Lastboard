import { describe, expect, test } from 'bun:test';
import { DockerHostError, hostErrorKey } from './dockerShared';
import { dockerErrorKey, type HostRows } from './dockerPage';
import { attentionList } from './dockerOverview';
import { answeredWith } from './dockerWidget';
import { attentionList as proxmoxAttention, fleetNodes, fleetStores, fleetTotals } from './proxmoxOverview';
import type { PxHost } from './proxmoxApi';
import { attentionRows } from '../components/ui/DockerPage/DockerPage.template';
import { attentionRowsHtml } from '../components/ui/infra/infra.template';
import { overviewHtml, reasonText } from '../components/ui/ProxmoxPage/ProxmoxPage.template';

// Why a host could not be read is said everywhere it is listed. "Could not connect" over a refused token, or over
// an address the account may not reach, sends whoever reads it to look at the wrong end.

const t = (key: string) => `[${key}]`;
const fmt = { num: (n: number) => `${n}`, pct: (n: number) => `${n}%`, bytes: (n: number) => `${n}B`, dec: (n: number) => `${n}`, uptime: (s: number) => ({ long: `${s}`, short: `${s}` }) };
const BLOCKED = 'monitorpage.cause_blocked';

const dockerHost = { id: 'h1', name: 'nas', type: 'agent' as const, url: 'x' };
const silent = (error: string): HostRows => ({ host: dockerHost, containers: [], loaded: true, error });

const proxmoxHost = (error: string): PxHost =>
    ({ id: 'p1', name: 'pve', error, cluster: false, caps: { read: false, power: false, syslog: false }, nodes: [], guests: [], stores: [] });

describe('a member without the local network', () => {
    test('is told so about a Docker host that is listed', () => {
        expect(hostErrorKey(new DockerHostError(BLOCKED))).toBe(BLOCKED);
    });

    test('is told so about a container that is opened or ordered', () => {
        expect(dockerErrorKey(`${BLOCKED}\n`)).toBe(BLOCKED);
    });

    test('is told so on the Docker widget, which does not say the host stopped answering', () => {
        expect(answeredWith(BLOCKED)).toBe(BLOCKED);
    });
});

describe('the list of what needs a look', () => {
    for (const key of ['docker.unauthorized', 'docker.not_agent', 'docker.connection_refused', BLOCKED]) {
        test(`says why a Docker host is on it: ${key}`, () => {
            expect(attentionRows(attentionList([silent(key)]), false, {}, t)[0]!.note).toBe(`[${key}]`);
        });
    }

    for (const key of ['proxmox.bad_token', 'proxmox.forbidden', BLOCKED]) {
        test(`says why a hypervisor is on it: ${key}`, () => {
            const item = proxmoxAttention([proxmoxHost(key)], () => '')[0]!;
            expect(reasonText(item, [], t, fmt).note).toBe(`[${key}]`);
        });
    }
});

describe('the page of a hypervisor that could not be read', () => {
    test('says why', () => {
        const hosts = [proxmoxHost('proxmox.bad_token'), { ...proxmoxHost(''), id: 'p2', name: 'lab' }];
        const links = () => '';
        const html = overviewHtml({
            totals: fleetTotals(hosts, links), attention: proxmoxAttention(hosts, links), nodes: fleetNodes(hosts), stores: fleetStores(hosts), hosts,
            cpuSpark: [], memSpark: [], chart: false, ranges: '', tasks: false, faceOf: () => '',
        }, t, fmt);
        expect(html).toContain('[proxmox.bad_token]');
        expect(html).not.toContain('[proxmox.connection_error]');
    });
});

describe('a reason that does not fit on one line', () => {
    /** The declarations of the rule written for exactly this selector list. */
    const rule = async (file: string, selector: string): Promise<string> => {
        const css = await Bun.file(new URL(`../components/ui/${file}`, import.meta.url)).text();
        const at = css.indexOf(`\n${selector} {`);
        return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
    };

    test('is read whole on the row of a host in Preferences', async () => {
        const css = await rule('SettingsContent/SettingsContent.css', '.set-row__text');
        expect(css).toContain('overflow-wrap: anywhere');
        expect(css).not.toContain('nowrap');
    });

    test('is read whole in every list of what needs a look', async () => {
        const css = await rule('infra/infra.css', '.row__t--wrap > :is(b, span)');
        expect(css).toContain('overflow-wrap: anywhere');
        expect(css).toContain('white-space: normal');
        expect(attentionRowsHtml([{ face: '', title: 'a', note: 'b', tone: 'bad', attrs: '' }], t)).toContain('row__t--wrap');
    });
});
