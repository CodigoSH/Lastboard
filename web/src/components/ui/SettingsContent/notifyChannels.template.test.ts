import { describe, expect, test } from 'bun:test';
import type { NotifyChannel } from '../../../services/notifyChannelList';
import { headHtml } from './pageParts.template';
import { channelFormHtml, channelKinds, channelNote, channelRowHtml, channelsHead, channelsRowsHtml, channelTitle, pushChannelHtml, typeLabel, type RowContext, type T } from './notifyChannels.template';

// The text comes back as its key and what went into it, so a test reads what the screen would say.
const t: T = (key, params) => `[${key}${params ? ':' + JSON.stringify(params) : ''}]`;
const ctx: RowContext = { devices: 2, when: s => `@${s}` };
const ch = (o: Partial<NotifyChannel> = {}): NotifyChannel => ({
    id: 'nc1', name: '', type: 'ntfy', url: 'https://ntfy.sh/secret-topic', enabled: true, alerts: true, updates: false, certs: false, has_token: false, last: null, ...o,
});

describe('a channel on its row', () => {
    test('is called by the name its owner gave, or else by its kind', () => {
        expect(channelTitle(ch({ name: '  Mine ' }), t)).toBe('Mine');
        expect(channelTitle(ch(), t)).toBe('ntfy');
        expect(channelTitle(ch({ type: 'gotify' }), t)).toBe('Gotify');
        expect(typeLabel('webhook', t)).toBe('[settings.notify_webhook]');
        expect(typeLabel('push', t)).toBe('[settings.notify_push]');
    });

    test('says where it goes by host, never by the path that is its secret', () => {
        const note = channelNote(ch(), t, ctx);
        expect(note).toEqual({ text: 'ntfy · ntfy.sh', tone: 'idle' });
        expect(channelRowHtml(ch(), 0, t, ctx)).not.toContain('secret-topic');
    });

    test('says how many devices push has, not an address', () => {
        expect(channelNote(ch({ type: 'push', url: '' }), t, ctx).text).toBe('[notify.devices_count:{"count":"2"}]');
        expect(channelNote(ch({ type: 'push', url: '' }), t, { ...ctx, devices: null }).text).toBe('[settings.notify_push]');
    });

    test('says how its last alert went, and why it failed in a sentence', () => {
        expect(channelNote(ch({ last: { at: 100, ok: true } }), t, ctx)).toEqual({ text: '[notify.last_ok:{"time":"@100"}]', tone: 'up' });
        const bad = channelNote(ch({ last: { at: 100, ok: false, error: 'http_401' } }), t, ctx);
        expect(bad.tone).toBe('bad');
        expect(bad.text).toContain('notify.reason_http');
        expect(bad.text).toContain('401');
        expect(bad.text).toContain('notify.last_failed');
    });

    test('says it is off, and that wins over whatever happened before', () => {
        expect(channelNote(ch({ enabled: false, last: { at: 1, ok: false, error: 'timeout' } }), t, ctx)).toEqual({ text: '[notify.off]', tone: 'off' });
    });

    test('has its own switch, named after it, and leads to its page', () => {
        const row = channelRowHtml(ch({ enabled: true, name: 'Mine' }), 3, t, ctx);
        expect(row).toContain('data-change="channel-toggle" data-index="3"');
        expect(row).toContain(' checked');
        expect(row).toContain('aria-label="[notify.enabled]: Mine"');
        expect(row).toContain('class="set-row__in" data-to="notifications/nc1"');
        expect(row).toContain('Mine');
        expect(channelRowHtml(ch({ enabled: false }), 0, t, ctx)).not.toContain(' checked');
    });

    test('escapes whatever came from the account', () => {
        const evil = `"><img src=x onerror=alert(1)>`;
        const html = channelRowHtml(ch({ name: evil, url: `https://${evil}.example/x` }), 0, t, ctx);
        expect(html).not.toContain('<img');
        expect(html).toContain('&lt;img');
    });
});

describe('the page of channels', () => {
    const view = (channels: NotifyChannel[], o: { max?: number; monitoringOn?: boolean } = {}) =>
        page(channels, o).html;
    const page = (channels: NotifyChannel[], o: { max?: number; monitoringOn?: boolean } = {}) => {
        const v = { channels, max: o.max ?? 10, monitoringOn: o.monitoringOn ?? true };
        const head = channelsHead(v, t, ctx);
        return { head, html: headHtml({ section: 'notifications', ...head }) + channelsRowsHtml(v, t, ctx) };
    };

    test('offers to add one, and says there are none when there are none', () => {
        const html = view([]);
        expect(html).toContain('data-to="notifications/new"');
        expect(html).toContain('[notify.none]');
    });

    test('lists one row each, and a second of the same kind is fine', () => {
        const html = view([ch({ id: 'a' }), ch({ id: 'b', name: 'Partner' })]);
        expect(html.match(/data-channel="/g)?.length).toBe(2);
        expect(html).not.toContain('[notify.none]');
    });

    test('at the ceiling it stops offering and says why', () => {
        const full = Array.from({ length: 3 }, (_, i) => ch({ id: `nc${i}` }));
        const html = view(full, { max: 3 });
        expect(html).not.toContain('data-to="notifications/new"');
        expect(html).toContain('[notify.limit:{&quot;count&quot;:&quot;3&quot;}]');
    });

    test('push is the only one that cannot be added twice, so with push and room the button stays', () => {
        expect(view([ch({ type: 'push', url: '' })])).toContain('data-to="notifications/new"');
    });

    test('says that alerts need 24/7 monitoring when it is off, with a way to it', () => {
        const off = view([ch()], { monitoringOn: false });
        expect(off).toContain('[settings.alerts_requires_247]');
        expect(off).toContain('data-to="monitoring"');
        const on = view([ch()], { monitoringOn: true });
        expect(on).not.toContain('data-to="monitoring"');
    });

    test('says that nothing will be sent when every channel is off', () => {
        expect(view([ch({ enabled: false })])).toContain('[notify.all_off]');
        expect(view([ch({ enabled: false }), ch({ id: 'b' })])).not.toContain('[notify.all_off]');
        expect(view([])).not.toContain('[notify.all_off]');
    });

    test('names in its head the ones that do not deliver, before anything else', () => {
        const bad = ch({ id: 'b', name: 'Phone', last: { at: 1, ok: false, error: 'timeout' } });
        const { head } = page([ch(), bad], { monitoringOn: false });
        expect(head.tone).toBe('bad');
        expect(head.note).toBe('[notify.failing:{"names":"Phone"}]');
    });

    test('says it is ready only when alerts can really go out', () => {
        expect(page([ch()]).head).toMatchObject({ tone: 'ok', note: '[notify.ready]' });
        expect(page([ch()], { monitoringOn: false }).head).toMatchObject({ tone: 'warn', note: '[settings.monitoring_off]' });
        expect(page([ch({ enabled: false })]).head.tone).toBe('warn');
        expect(page([]).head.tone).toBe('idle');
    });
});

describe('the page of a channel', () => {
    const removes = 'data-action="delete-channel"';
    /** The switch with this id, as drawn. */
    const sw = (html: string, id: string) => html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0] ?? '';
    test('a new one has what every kind needs, alerts on, and nothing to remove', () => {
        const html = channelFormHtml(null, true, t);
        for (const id of ['channel-type', 'channel-name', 'channel-url-row', 'channel-url', 'channel-token-row', 'channel-token', 'channel-push-note', 'channel-test-result']) {
            expect(html).toContain(`id="${id}"`);
        }
        expect(html).toMatch(/<input type="password" id="channel-token"[^>]*data-secret/);
        expect(html).toContain('data-form="notifications/new"');
        expect(sw(html, 'channel-alerts')).toContain('checked');
        expect(sw(html, 'channel-updates')).toContain('<input');
        expect(sw(html, 'channel-updates')).not.toContain('checked');
        expect(html).toContain('[notify.add]');
        expect(html).not.toContain(removes);
        expect(html).not.toMatch(/id="channel-type"[^>]*disabled/);
    });
    test('one that exists carries what it has, cannot change its kind and can be removed', () => {
        const html = channelFormHtml(ch({ name: 'Mine', has_token: true, alerts: false }), true, t);
        expect(html).toContain('value="Mine"');
        expect(html).toContain('value="https://ntfy.sh/secret-topic"');
        expect(html).toContain('[settings.notify_token_saved]');
        expect(html).toMatch(/id="channel-type"[^>]* disabled/);
        expect(sw(html, 'channel-alerts')).not.toContain('checked');
        expect(html).toContain('data-action="save-channel"');
        expect(html).toContain(removes);
    });
    test('only an administrator is offered the notice of a new version', () => {
        expect(channelFormHtml(null, false, t)).not.toContain('id="channel-updates"');
        expect(pushChannelHtml(ch({ type: 'push' }), '', true, t)).toContain('id="channel-updates"');
        expect(pushChannelHtml(ch({ type: 'push' }), '', false, t)).not.toContain('id="channel-updates"');
    });
    test('escapes what came from the account', () => {
        expect(channelFormHtml(ch({ name: '"><img src=x>', url: '"><img src=x>' }), true, t)).not.toContain('<img');
    });
    test('push has its devices and what it carries, and nothing to save', () => {
        const html = pushChannelHtml(ch({ type: 'push', url: '' }), '<i>devices</i>', true, t);
        expect(html).toContain('<i>devices</i>');
        expect(html).toContain('id="channel-alerts"');
        expect(html).toContain(removes);
        expect(html).not.toContain('save-channel');
    });
});

describe('what a channel says it carries', () => {
    const t: T = (k: string) => `[${k}]`;
    test('the usual says nothing, so a list that never chose does not grow a line each', () => {
        expect(channelKinds({ alerts: true, updates: false, certs: false }, t)).toBe('');
        expect(channelRowHtml(ch(), 0, t, ctx)).not.toContain('set-row__kinds');
    });
    test('one that also carries the notice of a new version says both', () => {
        expect(channelKinds({ alerts: true, updates: true, certs: false }, t)).toBe('[notify.kind_alerts] · [notify.kind_updates]');
        expect(channelRowHtml(ch({ updates: true }), 0, t, ctx)).toContain('set-row__kinds');
    });
    test('certificates are named with the rest, so a channel that carries them says so', () => {
        expect(channelKinds({ alerts: true, updates: false, certs: true }, t)).toBe('[notify.kind_alerts] · [notify.kind_certs]');
        expect(channelKinds({ alerts: false, updates: false, certs: true }, t)).toBe('[notify.kind_certs]');
    });
    test('one that carries only versions, or no longer alerts, says what is left', () => {
        expect(channelKinds({ alerts: false, updates: true, certs: false }, t)).toBe('[notify.kind_updates]');
        expect(channelKinds({ alerts: false, updates: false, certs: false }, t)).toBe('');
    });
});
