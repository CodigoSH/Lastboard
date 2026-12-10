import { describe, expect, test } from 'bun:test';
import { EMPTY_VIEW, OFFLINE_AFTER, nextRemoteView, remoteErrorKey, remoteKeep, remoteSignature, serverLink, telemetrySource } from './remoteTelemetry';

const good = { ok: true, stats: { cpu: 12, ram: 40 } };

describe('source', () => {
    test('anything unknown is this server', () => {
        expect(telemetrySource(undefined)).toBe('local');
        expect(telemetrySource('prometheus')).toBe('local');
        expect(telemetrySource('glances')).toBe('glances');
    });
});

describe('readings', () => {
    test('a missing metric is nothing, not a zero', () => {
        const v = nextRemoteView(EMPTY_VIEW, good);
        expect(v.cpu).toBe(12);
        expect(v.temp).toBeNull();
        expect(v.offline).toBe(false);
    });

    test('one lost reading keeps the numbers; the second blanks them', () => {
        let v = nextRemoteView(EMPTY_VIEW, good);
        v = nextRemoteView(v, { ok: false, error: 'unreachable' });
        expect(v.offline).toBe(false);
        expect(v.cpu).toBe(12);
        for (let i = 1; i < OFFLINE_AFTER; i++) v = nextRemoteView(v, { ok: false, error: 'unreachable' });
        expect(v.offline).toBe(true);
        expect(v.cpu).toBeNull();
        expect(v.ram).toBeNull();
    });

    test('what the server never gave has no place, and what it gave keeps an empty one while it is down', () => {
        let v = nextRemoteView(EMPTY_VIEW, { ok: true, stats: { cpu: 1, disk: 60, net_rx: '9' as any, uptime: 90 } });
        expect([v.disk, v.load, v.net_rx, v.uptime, v.processes]).toEqual([60, undefined, undefined, 90, null]);
        v = nextRemoteView(v, { ok: false, error: 'auth_rejected' });
        expect([v.disk, v.load, v.uptime]).toEqual([null, undefined, undefined]);
    });

    test('a good reading in between resets the count', () => {
        let v = nextRemoteView(EMPTY_VIEW, good);
        v = nextRemoteView(v, { ok: false, error: 'unreachable' });
        v = nextRemoteView(v, good);
        v = nextRemoteView(v, { ok: false, error: 'unreachable' });
        expect(v.offline).toBe(false);
    });

    test('wrong credentials do not wait to be believed', () => {
        const v = nextRemoteView(nextRemoteView(EMPTY_VIEW, good), { ok: false, error: 'auth_rejected' });
        expect(v.offline).toBe(true);
        expect(v.error).toBe('auth_rejected');
    });

    test('a non-number from the server is not a number', () => {
        const v = nextRemoteView(EMPTY_VIEW, { ok: true, stats: { cpu: NaN, ram: '5' as any } });
        expect(v.cpu).toBeNull();
        expect(v.ram).toBeNull();
    });
});

describe('the link', () => {
    test('glances and netdata open their own address', () => {
        expect(serverLink({ source: 'glances', url: 'http://nas:61208' })).toBe('http://nas:61208/');
        expect(serverLink({ source: 'netdata', url: 'https://mon.lan/' })).toBe('https://mon.lan/');
    });
    test('custom opens only the link typed, never the data endpoint', () => {
        expect(serverLink({ source: 'custom', url: 'http://x/api/stats' })).toBeNull();
        expect(serverLink({ source: 'custom', url: 'http://x/api/stats', link: 'http://x/' })).toBe('http://x/');
    });
    test('this server has no link', () => {
        expect(serverLink({ source: 'local', url: 'http://x', link: 'http://x' })).toBeNull();
        expect(serverLink(null)).toBeNull();
    });
    test('only web addresses become links', () => {
        for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x', 'not a url', 'file:///etc/passwd']) {
            expect(serverLink({ source: 'glances', url: 'http://x', link: bad })).toBeNull();
        }
    });
});

describe('errors and signature', () => {
    test('every failure has a message and unknown ones read as unreachable', () => {
        expect(remoteErrorKey('auth_rejected')).toContain('auth_rejected');
        expect(remoteErrorKey('weird')).toContain('unreachable');
        expect(remoteErrorKey('secret_again')).toBe('error.secret_again');
    });
    test('changing where the numbers come from changes the signature; the interval does not', () => {
        const a = remoteSignature({ source: 'glances', url: 'http://a', interval: 5000 });
        expect(remoteSignature({ source: 'glances', url: 'http://a', interval: 60000 })).toBe(a);
        expect(remoteSignature({ source: 'glances', url: 'http://b' })).not.toBe(a);
        expect(remoteSignature({ source: 'netdata', url: 'http://a' })).not.toBe(a);
    });
});

// Only the secret the chosen source sends is kept: the other one sits in a box
// that is not on screen, and must not hold the save back.
describe('the saved secret a source goes on using', () => {
    const saved = { password: true, header_value: true };
    const keep = { password: { action: 'keep' as const }, header_value: { action: 'keep' as const } };
    test('the one it sends', () => {
        expect(remoteKeep({ source: 'glances' }, keep, saved)).toEqual(['password']);
        expect(remoteKeep({ source: 'custom', header_name: 'X-Key' }, keep, saved)).toEqual(['header_value']);
    });
    test('none when nothing is sent, saved or left as it was', () => {
        expect(remoteKeep({ source: 'custom', header_name: '' }, keep, saved)).toEqual([]);
        expect(remoteKeep({ source: 'netdata' }, keep, saved)).toEqual([]);
        expect(remoteKeep({ source: 'local' }, keep, saved)).toEqual([]);
        expect(remoteKeep({ source: 'glances' }, keep, {})).toEqual([]);
        expect(remoteKeep({ source: 'glances' }, { password: { action: 'set', token: 'x' } }, saved)).toEqual([]);
    });
});
