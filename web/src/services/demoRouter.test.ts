import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, type StandIns } from '../testing/standIns';

/**
 * What the demo answers when the page asks the API for something. The demo has no server, so the
 * answers are made here; these pin the ones that are fixed, so moving or tidying the code that makes
 * them cannot change what a visitor to the demo sees.
 */
let stand: StandIns;
let warn: typeof console.warn;
beforeAll(() => {
    stand = install();
    (globalThis as any).LASTBOARD_CONFIG = { demo_mode: true };
    warn = console.warn;
    console.warn = () => { };
});
afterAll(async () => {
    console.warn = warn;
    await stand.settle();
    stand.restore();
});

async function api() {
    return (await import('./apiService')).apiService;
}

describe('the demo answers for the API', () => {
    test('sign-in extras are off: two steps and passkeys are not available', async () => {
        const a = await api();
        expect(await a.get('/api/2fa')).toEqual({ enabled: false, recovery_left: 0 });
        expect(await a.get('/api/passkeys')).toEqual({ available: false, passkeys: [] });
        expect(await a.post('/api/passkeys/1/remove', {})).toEqual({});
        expect(await a.post('/api/login/2fa', {})).toEqual({});
        expect(await a.post('/api/2fa/enable', {})).toEqual({ recovery_codes: ['demo-aaaa-bbbb-cccc', 'demo-dddd-eeee-ffff'] });
        expect((await a.post<{ secret: string }>('/api/2fa/setup', {})).secret).toBe('JBSWY3DPEHPK3PXP');
    });

    test('actions that would change an account say they were simulated', async () => {
        const a = await api();
        expect(await a.post('/api/user/change-password', {})).toEqual({ message: 'Password changed (Demo)' });
        expect(await a.post('/api/users', {})).toEqual({ message: 'Admin action simulated (Demo)' });
        expect(await a.post('/api/monitor/test', {})).toEqual({ ok: true });
    });

    test('Proxmox has one hypervisor and saving settings changes nothing', async () => {
        const a = await api();
        const s = await a.get<{ enabled: boolean; hosts: { id: string }[] }>('/api/proxmox/settings');
        expect(s.enabled).toBe(true);
        expect(s.hosts.map(h => h.id)).toEqual(['demo']);
        expect(await a.post('/api/proxmox/settings', {})).toEqual({ status: 'ok' });
    });

    test('the machines of the hypervisor have addresses, so the window that adds them to the board has something to offer', async () => {
        const a = await api();
        const s = await a.get<{ hosts: { url: string }[] }>('/api/proxmox/settings');
        expect(s.hosts[0].url).toMatch(/^https:\/\//);
        const r = await a.post<{ addresses: Record<string, string> }>('/api/proxmox/addresses', {
            host: 'demo', guests: [{ node: 'pve', kind: 'lxc', vmid: 100 }, { node: 'pve', kind: 'qemu', vmid: 102 }],
        });
        expect(r.addresses).toEqual({ 'pve|100': '192.168.1.100', 'pve|102': '192.168.1.102' });
    });

    test('what the visitor ignores when adding services is remembered for the visit, and can be taken back', async () => {
        const a = await api();
        await a.post('/api/detect/dismissed', { add: ['p:demo/pve|100', 'd:demo/plex'], remove: [] });
        expect((await a.get<{ keys: string[] }>('/api/detect/dismissed')).keys.sort()).toEqual(['d:demo/plex', 'p:demo/pve|100']);
        await a.post('/api/detect/dismissed', { add: [], remove: ['d:demo/plex'] });
        expect((await a.get<{ keys: string[] }>('/api/detect/dismissed')).keys).toEqual(['p:demo/pve|100']);
    });

    test('a saved style is kept in the browser, so it outlasts a reload', async () => {
        const a = await api();
        await a.put('/api/look-styles', { styles: [{ name: 'Mine', content: {} }] });
        expect(await a.get('/api/look-styles')).toEqual({ styles: [{ name: 'Mine', content: {} }] });
        const kept = [...stand.memory].find(([k]) => k.startsWith('lastboard_demo_styles_'));
        expect(JSON.parse(kept?.[1] ?? 'null')).toEqual([{ name: 'Mine', content: {} }]);
    });

    test('a health check is up, and clearing monitor history deletes nothing', async () => {
        const a = await api();
        expect(await a.get('/api/dashboard/health?url=x')).toEqual({ status: 'up' });
        expect(await a.delete('/api/monitor/history?item_id=1')).toEqual({ ok: true, deleted: 0 });
    });

    test('a muted service shows it in the overview, with its end or none, until it is turned back on', async () => {
        const a = await api();
        type Row = { item_id: number; muted: boolean; muted_until: string | null };
        const first = (await a.get<Row[]>('/api/monitor/overview'))[0];
        expect(first.muted).toBe(false);
        const timed = await a.post<{ muted: boolean; muted_until: string | null }>('/api/monitor/mute', { item_id: first.item_id, minutes: 5 });
        expect(timed.muted).toBe(true);
        expect(Date.parse(timed.muted_until ?? '') - Date.now()).toBeGreaterThan(4 * 60_000);
        expect((await a.get<Row[]>('/api/monitor/overview')).find(r => r.item_id === first.item_id)?.muted).toBe(true);
        expect((await a.post<{ muted_until: string | null }>('/api/monitor/mute', { item_id: first.item_id, minutes: 0 })).muted_until).toBeNull();
        expect((await a.get<Row[]>('/api/monitor/overview')).find(r => r.item_id === first.item_id)).toMatchObject({ muted: true, muted_until: null });
        await a.delete(`/api/monitor/mute?item_id=${first.item_id}`);
        expect((await a.get<Row[]>('/api/monitor/overview')).find(r => r.item_id === first.item_id)?.muted).toBe(false);
    });

    test('the Server Health reading drifts but keeps its shape', async () => {
        const a = await api();
        const r = await a.get<{ ok: boolean; stats: Record<string, number | string> }>('/api/widget/7/remote-stats');
        expect(r.ok).toBe(true);
        expect(Object.keys(r.stats).sort()).toEqual(['cpu', 'ram', 'temp', 'version']);
        const full = await a.get<{ stats: object; history: number[][] }>('/api/widget/7/remote-stats?want=disk,net,processes&history=1');
        expect(Object.keys(full.stats).sort()).toEqual(['cpu', 'disk', 'net_rx', 'net_tx', 'processes', 'ram', 'temp', 'version']);
        expect(full.history).toHaveLength(61);
        expect((await a.get<{ history: number[][] }>('/api/server/history')).history).toHaveLength(61);
        expect((await a.get<{ ok: boolean }>('/api/server/processes')).ok).toBe(true);
    });

    test('boards are a list, and a URL the demo does not know answers with an empty object', async () => {
        const a = await api();
        expect(Array.isArray(await a.get('/api/dashboards'))).toBe(true);
        expect(await a.get('/api/never-heard-of-it')).toEqual({});
    });

    test('closing sessions is a no-op and listing them gives the visitor alone', async () => {
        const a = await api();
        expect(await a.delete('/api/sessions/3')).toEqual({});
        const list = await a.get<unknown>('/api/sessions');
        expect(list).toBeDefined();
    });

    test('with the demo off, the request goes to the network again', async () => {
        const a = await api();
        (globalThis as any).LASTBOARD_CONFIG = { demo_mode: false };
        stand.setFetch(async () => new Response('{"real":true}', { status: 200 }));
        expect(await a.get('/api/2fa')).toEqual({ real: true });
        (globalThis as any).LASTBOARD_CONFIG = { demo_mode: true };
    });
});
