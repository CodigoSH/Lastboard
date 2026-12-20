import { describe, expect, test } from 'bun:test';
import { DockerHostError, hostErrorKey } from './dockerShared';
import { dockerErrorKey, type HostRows } from './dockerPage';
import { attentionList } from './dockerOverview';
import { answeredWith } from './dockerWidget';
import { attentionList as proxmoxAttention, fleetNodes, fleetStores, fleetTotals } from './proxmoxOverview';
import type { PxHost } from './proxmoxApi';
import { attentionHtml } from '../components/ui/DockerPage/DockerPage.template';
import { overviewHtml, reasonText } from '../components/ui/ProxmoxPage/ProxmoxPage.template';

// Why a host could not be read is said everywhere it is listed. "Could not connect" over a refused token, or over
// an address the account may not reach, sends whoever reads it to look at the wrong end.

const t = (key: string) => `[${key}]`;
const fmt = { num: (n: number) => `${n}`, pct: (n: number) => `${n}%`, bytes: (n: number) => `${n}B`, dec: (n: number) => `${n}`, uptime: (s: number) => ({ long: `${s}`, short: `${s}` }) };
const tfmt = { time: (s: number) => `${s}`, span: (s: number) => `${s}` };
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
            const html = attentionHtml(attentionList([silent(key)]), false, {}, t);
            expect(html).toContain(`[${key}]`);
            expect(html).not.toContain('[docker.connection_error]');
        });
    }

    for (const key of ['proxmox.bad_token', 'proxmox.forbidden', BLOCKED]) {
        test(`says why a hypervisor is on it: ${key}`, () => {
            const item = proxmoxAttention([proxmoxHost(key)], () => '')[0]!;
            expect(reasonText(item, t, fmt)).toBe(`[${key}]`);
        });
    }
});

describe('the card of a hypervisor that could not be read', () => {
    test('says why', () => {
        // The cards are drawn when there is more than one hypervisor.
        const hosts = [proxmoxHost('proxmox.bad_token'), { ...proxmoxHost(''), id: 'p2', name: 'lab' }];
        const links = () => '';
        const html = overviewHtml({
            totals: fleetTotals(hosts, links), attention: [], nodes: fleetNodes(hosts), stores: fleetStores(hosts), hosts,
            cpuSpark: [], memSpark: [], chart: '', latest: null, ranges: [], range: '24h',
        }, t, fmt, tfmt);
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
        expect(await rule('SettingsContent/SettingsContent.css', '.px-row__note--bad')).toContain('white-space: normal');
    });

    test('is read whole under a host that is down in either list of what needs a look', async () => {
        // The Docker list marks that row with data-hostcard, the Proxmox one with data-go="host".
        const selector = '.attn__row[data-hostcard] .attn__t span,\n.attn__row[data-go="host"] .attn__t span';
        expect(await rule('infra/infra.css', selector)).toContain('white-space: normal');
    });
});
