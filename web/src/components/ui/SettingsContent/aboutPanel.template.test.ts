import { describe, expect, test } from 'bun:test';
import { escapeHtml as esc } from '../../../services/escape';
import { EDIT_COMMAND, RESTART_COMMAND, SERVICE_FILE, attentionInOrder, attentionListHtml, attentionRowHtml, bytesText, heroButtonHtml, heroHtml, heroState, heroTextHtml, serverInstallHtml, serverMachineHtml, serverRowHtml, supportText, type AttentionItem, type Fmt, type T } from './aboutPanel.template';

const t: T = (key, params) => (params ? `[${key} ${JSON.stringify(params)}]` : `[${key}]`);
const fmt: Fmt = { num: n => String(n), date: () => 'a date', duration: s => `${s}s`, span: s => `about ${s}s` };

const items: AttentionItem[] = [
    { key: 'https', tone: 'info' },
    { key: 'proxy', tone: 'warn' },
    { key: 'disk', tone: 'bad', params: { free_bytes: 1_000_000_000, total_bytes: 20_000_000_000 } },
    { key: 'socket', tone: 'warn', params: { trust_proxy: false } },
];

describe('what needs the administrator', () => {
    test('worst first, the server order within one tone', () => {
        expect(attentionInOrder(items).map(i => i.key)).toEqual(['disk', 'proxy', 'socket', 'https']);
    });

    test('the row names the worst one, counts the rest and leads to them all', () => {
        const html = attentionRowHtml(items, t, fmt);
        expect(html).toContain('[attention.disk]');
        expect(html).not.toContain('[attention.proxy]');
        expect(html).toContain('[attention.more {&quot;count&quot;:&quot;3&quot;}]');
        expect(html).toContain('<button type="button" class="set-row set-row--to" data-to="about/needs">');
        expect(html).toContain('is-bad');
        const one = attentionRowHtml(items.slice(1, 2), t, fmt);
        expect(one).not.toContain('attention.more');
        expect(one).not.toContain('is-bad');
    });

    test('with nothing to say it says so', () => {
        expect(attentionRowHtml([], t, fmt)).toContain('<span class="is-ok">[attention.all_good]</span>');
    });

    test('a kind this page does not know is left out', () => {
        expect(attentionRowHtml([{ key: 'from-the-future', tone: 'bad' }], t, fmt)).toContain('[attention.all_good]');
        expect(attentionListHtml([{ key: 'from-the-future', tone: 'bad' }], t, fmt)).toBe('');
    });

    test('a refused socket asks for TRUST_PROXY only while it is off', () => {
        expect(attentionListHtml([{ key: 'socket', tone: 'warn', params: { trust_proxy: false } }], t, fmt)).toContain('<code>TRUST_PROXY=true</code>');
        const on = attentionListHtml([{ key: 'socket', tone: 'warn', params: { trust_proxy: true } }], t, fmt);
        expect(on).not.toContain('<code>');
        expect(on).toContain('[attention.socket_act_host]');
    });

    test('the proxy that was not declared says where to change it, by how Lastboard is installed', () => {
        const native = attentionListHtml([{ key: 'proxy', tone: 'warn', params: { install: 'native' } }], t, fmt);
        expect(native).toContain('<code>TRUST_PROXY=true</code>');
        // The file and the command are code of their own, not words handed to the translation: that wraps a value in
        // invisible marks, and a command copied with one at its end is not a command (systemctl: unit not found).
        expect(native).toContain(`<code>${esc(EDIT_COMMAND)}</code>`);
        expect(EDIT_COMMAND).toBe('sudo nano /etc/systemd/system/lastboard.service');
        expect(native).toContain(`<code>${esc(RESTART_COMMAND)}</code>`);
        expect(native).toContain('[attention.restart_native]');
        expect(native).not.toMatch(/[\u2066-\u2069]/);
        const container = attentionListHtml([{ key: 'proxy', tone: 'warn', params: { install: 'container' } }], t, fmt);
        expect(container).toContain('[attention.restart_container]');
        expect(container).not.toContain(SERVICE_FILE);
        // An answer from a server that does not say is read as a native installation.
        expect(attentionListHtml([{ key: 'proxy', tone: 'warn' }], t, fmt)).toContain('[attention.restart_native]');
        // The same words for a refused socket while TRUST_PROXY is off.
        expect(attentionListHtml([{ key: 'socket', tone: 'warn', params: { trust_proxy: false, install: 'container' } }], t, fmt)).toContain('[attention.restart_container]');
    });

    test('every command or setting to type has a button that copies exactly it', () => {
        const html = attentionListHtml([{ key: 'proxy', tone: 'warn', params: { install: 'native' } }], t, fmt);
        for (const text of ['TRUST_PROXY=true', EDIT_COMMAND, RESTART_COMMAND]) {
            expect(html).toContain(`<code>${esc(text)}</code><button type="button" class="about-code__copy" data-action="copy-code" data-copy="${esc(text)}"`);
        }
        expect(html.match(/data-action="copy-code"/g)?.length).toBe(3);
        // The button says what it does, and what it says once done.
        expect(html).toContain('aria-label="[attention.copy]"');
        expect(html).toContain('data-done="[attention.copied]"');
        // What is copied is the attribute, so what the person sees and what lands on the clipboard cannot differ.
        expect(html).not.toMatch(/[\u2066-\u2069]/);
        // A text that is not an installation setting has no button to press.
        expect(attentionListHtml([{ key: 'https', tone: 'info' }], t, fmt)).not.toContain('copy-code');
    });

    test('a channel name someone typed is written as text', () => {
        const html = attentionListHtml([{ key: 'channels', tone: 'warn', params: { count: 1, names: '<img src=x onerror=1>', reason: 'timeout' } }], t, fmt);
        expect(html).not.toContain('<img');
        expect(html).toContain('notify.reason_timeout');
    });

    test('a channel nobody gave a name is called what it is', () => {
        const say = (params: AttentionItem['params']) => attentionListHtml([{ key: 'channels', tone: 'warn', params }], t, fmt);
        expect(say({ count: 1, names: '', type: 'push', reason: 'timeout' })).toContain('settings.notify_push');
        expect(say({ count: 1, names: 'Phone', type: 'push', reason: 'timeout' })).not.toContain('settings.notify_push');
    });
});

describe('the server details', () => {
    const details = {
        version: 'v1.11.0', go: 'go1.27.4', os: 'linux/amd64', schema: 3,
        host: { cpu_percent: 12.4, cores: 4, mem_total_bytes: 8e9, mem_used_bytes: 3e9 },
        config: { trust_proxy: true, proxy_hops: 2, auth_proxy: false, https: true },
    };

    test('installation and setup, and the copy for support', () => {
        const html = serverInstallHtml(details, t, fmt);
        for (const k of ['[server_info.install]', 'v1.11.0', 'linux/amd64 · go1.27.4', '[server_info.proxy_yes', 'id="support-text"']) {
            expect(html).toContain(k);
        }
        expect(html).not.toMatch(/undefined|NaN/);
    });

    test('the temperature is a row only where the machine has a sensor', () => {
        const without = serverInstallHtml(details, t, fmt);
        expect(without).not.toContain('[server_info.temperature]');
        expect(without).not.toContain('°C');
        expect(serverInstallHtml({ ...details, host: { ...details.host, temperature: 48.6 } }, t, fmt)).toContain('49 °C');
    });

    test('the text for support carries version, platform, schema and setup', () => {
        expect(supportText(details)).toBe('Lastboard v1.11.0\nlinux/amd64 · go1.27.4\nschema 3\nproxy on (2) · https yes');
    });

    test('bytes in the units a disk is sold in', () => {
        expect(bytesText(254_000, fmt)).toBe('254 kB');
        expect(bytesText(16_700_000_000, fmt)).toBe('16.7 GB');
    });

});

describe('the server at a glance', () => {
    const host = { cpu_percent: 12.4, cores: 4, mem_total_bytes: 8e9, mem_used_bytes: 3e9 };
    const full = { host, disk_free_bytes: 20e9, disk_total_bytes: 100e9, uptime_seconds: 90, started_at: 1 };

    test('four figures, each with what it is made of', () => {
        const html = serverMachineHtml(full, t, fmt);
        expect(html.match(/<div class="about-kpi[ "]/g)).toHaveLength(4);
        for (const said of ['12 <small>', '38 <small>', '3 / 8 GB', '80 <small>', '80 / 100 GB', 'about 90s', '[server_info.since']) {
            expect(html).toContain(said);
        }
    });

    test('only a share that runs high has a colour, and the time running has no bar', () => {
        const html = (free: number) => serverMachineHtml({ disk_free_bytes: free, disk_total_bytes: 100 }, t, fmt);
        expect(html(26)).not.toMatch(/about-kpi--/);
        expect(html(25)).toContain('about-kpi--warn');
        expect(html(10)).toContain('about-kpi--bad');
        expect(serverMachineHtml({ uptime_seconds: 5 }, t, fmt)).not.toContain('<i style');
    });

    test('the row of the main page says the three shares and leads to the page', () => {
        const html = serverRowHtml(full, t, fmt);
        expect(html).toContain('[server_info.cpu]: 12 % · [server_info.memory]: 38 % · [server_info.disk]: 80 %');
        expect(html).toContain('data-to="about/server"');
    });

    test('before the answer, or without it, no figure is invented', () => {
        expect(serverRowHtml(null, t, fmt)).toContain('<span>…</span>');
        expect(serverRowHtml(null, t, fmt)).not.toContain('%');
        expect(serverRowHtml(null, t, fmt, true)).toContain('<span>[attention.unknown]</span>');
        expect(serverRowHtml(full, t, fmt, true)).toContain('12 %');
        expect(serverMachineHtml({}, t, fmt)).toBe('');
    });
});

describe('the version', () => {
    const found = { available: true, latest_version: 'v2', release_notes: '**A new look**\n### Added\n- x' };

    test('what is known of it, and a check that failed is never "up to date"', () => {
        expect(heroState(null, true, false)).toBe('unknown');
        expect(heroState({ available: false }, true, false)).toBe('ok');
        expect(heroState({ available: false, check_error: 'settings.update_check_failed' }, true, false)).toBe('fail');
        expect(heroState(found, true, false)).toBe('new');
        expect(heroState(found, true, true)).toBe('busy');
        expect(heroState(found, false, false)).toBe('member');
    });

    test('a new one is named with what it is about and one button, which opens the window', () => {
        const text = heroTextHtml('new', 'v1', found, t);
        expect(text).toContain('[update.ready {&quot;version&quot;:&quot;v2&quot;}]');
        expect(text).toContain('[update.have {&quot;version&quot;:&quot;v1&quot;}]');
        expect(text).toContain('A new look');
        expect(heroButtonHtml('new', t)).toContain('data-action="perform-update"');
        expect(heroTextHtml('ok', 'v1', { ...found, available: false }, t)).not.toContain('A new look');
    });

    test('until the first answer nothing is claimed', () => {
        expect(heroTextHtml('unknown', 'v1', null, t)).not.toContain('about-hero__state');
    });

    test('a member is told who updates it and is offered nothing', () => {
        const html = heroHtml('member', 'v1', found, t);
        expect(html).toContain('[update.by_admin]');
        expect(html).not.toMatch(/<app-button|v2|A new look/);
    });

    test('while it looks, the button is off', () => {
        expect(heroButtonHtml('busy', t)).toContain(' disabled');
        expect(heroButtonHtml('ok', t)).not.toContain('disabled');
    });

    test('what the server sends is written as text', () => {
        const evil = '<img src=x>';
        expect(heroHtml('new', evil, { available: true, latest_version: evil, release_notes: `**${evil}**\n### Added\n- x` }, t)).not.toContain('<img');
    });
});

test('an empty list that could not be read does not say that all is well', () => {
    expect(attentionRowHtml([], t, fmt, 'failed')).toContain('[attention.unknown]');
    expect(attentionRowHtml([], t, fmt, 'failed')).not.toContain('is-ok');
    expect(attentionRowHtml([], t, fmt, 'loading')).toContain('[general.loading]');
});
