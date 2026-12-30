import { escapeHtml as esc } from '../../../services/escape';
import { infoTip } from '../../../services/infoTip';
import { SECRET_MASK } from '../../../services/secretField';
import { box, dotHtml, fieldHtml, footHtml, padHtml, rowHtml, switchHtml, type Head } from './pageParts.template';
import { addableTypes, alertsOn, channelHost, failureText, type ChannelType, type NotifyChannel } from '../../../services/notifyChannelList';

/**
 * The channels alerts go to, as Preferences draws them: a card with the list, one row per channel with its own
 * switch, and the page of each one. Pure: the text arrives through `t` and the time through `when`,
 * so a test can read what the screen would say without the translation singleton. Everything that comes from
 * a channel (its name, its address) is escaped here.
 */
export type T = (key: string, params?: Record<string, string>) => string;

/** The name of a kind. ntfy and Gotify are the products' own names and are not translated. */
export function typeLabel(type: ChannelType, t: T): string {
    switch (type) {
        case 'ntfy': return 'ntfy';
        case 'gotify': return 'Gotify';
        case 'webhook': return t('settings.notify_webhook');
        default: return t('settings.notify_push');
    }
}

/** What a row calls a channel: the name its owner gave, or else the kind. */
export const channelTitle = (c: Pick<NotifyChannel, 'name' | 'type'>, t: T): string => c.name.trim() || typeLabel(c.type, t);

export interface RowContext {
    /** How many browsers the account has subscribed to push; null while it is not known. */
    devices: number | null;
    /** A moment (Unix seconds) said in words, as "5 minutes ago". */
    when: (unixSeconds: number) => string;
}

/** The line under a channel: why it is quiet, how its last alert went, or where it goes. */
export function channelNote(c: NotifyChannel, t: T, ctx: RowContext): { text: string; tone: 'up' | 'bad' | 'off' | 'idle' } {
    if (!c.enabled) return { text: t('notify.off'), tone: 'off' };
    if (c.last) {
        const time = ctx.when(c.last.at);
        if (c.last.ok) return { text: t('notify.last_ok', { time }), tone: 'up' };
        const why = failureText(c.last.error);
        return { text: t('notify.last_failed', { time, reason: t(why.key, why.params) }), tone: 'bad' };
    }
    if (c.type === 'push') {
        return { text: ctx.devices === null ? typeLabel(c.type, t) : t('notify.devices_count', { count: String(ctx.devices) }), tone: 'idle' };
    }
    const host = channelHost(c.url);
    return { text: host ? `${typeLabel(c.type, t)} · ${host}` : typeLabel(c.type, t), tone: 'idle' };
}

/** The line for the last test, said apart so that one that worked does not stand in for an alert that did not. */
export function testNote(c: NotifyChannel, t: T, ctx: RowContext): { text: string; tone: 'up' | 'bad' } | null {
    if (!c.enabled || !c.last_test) return null;
    const time = ctx.when(c.last_test.at);
    if (c.last_test.ok) return { text: t('notify.test_ok_at', { time }), tone: 'up' };
    const why = failureText(c.last_test.error);
    return { text: t('notify.test_failed_at', { time, reason: t(why.key, why.params) }), tone: 'bad' };
}

/**
 * What a channel carries, in words, when that is not the usual: a channel carries alerts unless it was told not to,
 * and says so only when it also carries the notice of a new version or no longer carries alerts. The usual one says
 * nothing, so a list of channels that never chose does not grow a line each.
 */
export function channelKinds(c: Pick<NotifyChannel, 'alerts' | 'updates' | 'certs'>, t: T): string {
    if (c.alerts && !c.updates && !c.certs) return '';
    return [c.alerts ? t('notify.kind_alerts') : '', c.certs ? t('notify.kind_certs') : '', c.updates ? t('notify.kind_updates') : '']
        .filter(Boolean).join(' · ');
}

export function channelRowHtml(c: NotifyChannel, index: number, t: T, ctx: RowContext): string {
    const note = channelNote(c, t, ctx);
    const kinds = channelKinds(c, t);
    const test = testNote(c, t, ctx);
    const title = channelTitle(c, t);
    const tone = (x: 'up' | 'bad' | 'off' | 'idle') => (x === 'bad' ? 'bad' as const : undefined);
    return rowHtml({
        title,
        note: note.text,
        noteTone: tone(note.tone),
        more: [...(test ? [{ text: test.text, tone: tone(test.tone) }] : []), ...(kinds ? [{ text: kinds, cls: 'set-row__kinds' }] : [])],
        leadHtml: dotHtml(note.tone === 'up' ? 'ok' : note.tone),
        off: note.tone === 'off',
        attrs: `data-channel="${esc(c.id)}"`,
        ctlHtml: switchHtml('channel-toggle', c.enabled, `${t('notify.enabled')}: ${title}`, `data-index="${index}"`),
        to: `notifications/${c.id}`,
    });
}

export interface CardView {
    channels: NotifyChannel[];
    max: number;
    /** 24/7 monitoring is on: alerts only go out while it is. */
    monitoringOn: boolean;
}

/** What the head of the page says of the channels: which one fails first, then what keeps every alert in. */
export function channelsHead(v: CardView, t: T, ctx: RowContext): Pick<Head, 'title' | 'note' | 'tone' | 'actHtml'> {
    const failing = v.channels.filter(c => channelNote(c, t, ctx).tone === 'bad' || testNote(c, t, ctx)?.tone === 'bad');
    const none = v.channels.length === 0;
    const state = (): { note: string; tone: 'ok' | 'bad' | 'warn' | 'idle' } => {
        if (none) return { note: t('notify.none'), tone: 'idle' };
        if (failing.length > 0) return { note: t('notify.failing', { names: failing.map(c => channelTitle(c, t)).join(', ') }), tone: 'bad' };
        if (!v.monitoringOn) return { note: t('settings.monitoring_off'), tone: 'warn' };
        if (!alertsOn(v.channels)) return { note: t('notify.all_off'), tone: 'warn' };
        return { note: t('notify.ready'), tone: 'ok' };
    };
    return {
        title: none ? t('settings.notifications') : t('notify.count', { count: String(v.channels.length) }),
        ...state(),
        actHtml: addableTypes(v.channels, v.max).length > 0
            ? `<app-button variant="filled" data-to="notifications/new">${esc(t('notify.add'))}</app-button>` : '',
    };
}

/** The list, with what the person needs to know about it: whether alerts can go out, and whether another fits. */
export function channelsRowsHtml(v: CardView, t: T, ctx: RowContext): string {
    const full = v.channels.length >= v.max && addableTypes(v.channels, v.max).length === 0;
    const about = (text: string) => `<p class="set-row set-row--say">${esc(text)}</p>`;
    return (v.monitoringOn ? '' : rowHtml({
        title: t('settings.monitoring_mode'),
        note: t('settings.alerts_requires_247'),
        leadHtml: dotHtml('warn'),
        ctlHtml: `<app-button data-to="monitoring">${esc(t('notify.open_monitoring'))}</app-button>`,
    }))
        + v.channels.map((c, i) => channelRowHtml(c, i, t, ctx)).join('')
        + (v.channels.length === 0 ? about(t('notify.desc')) : '')
        + (full ? about(t('notify.limit', { count: String(v.max) })) : '');
}

/** What a channel carries. A channel of push has nothing else to save, so each of its switches saves by itself. */
const sends = (c: Pick<NotifyChannel, 'alerts' | 'updates' | 'certs'>, admin: boolean, t: T): string => {
    const one = (id: 'alerts' | 'certs' | 'updates', on: boolean) => rowHtml({
        title: t(`notify.kind_${id}`),
        afterTitleHtml: infoTip(t(`notify.kind_${id}_desc`)),
        ctlHtml: switchHtml('channel-kind', on, t(`notify.kind_${id}`), `id="channel-${id}" data-kind="${id}"`),
    });
    return one('alerts', c.alerts) + one('certs', c.certs) + (admin ? one('updates', c.updates) : '');
};

const testResult = '<p class="set-about" id="channel-test-result" role="status"></p>';

/**
 * The page of a channel that has an address, and of the one that is being added. Which fields show follows the kind
 * and is set once drawn; the kind of a channel that exists is fixed, because another kind is another channel.
 */
export function channelFormHtml(c: NotifyChannel | null, admin: boolean, t: T): string {
    return `<div class="set-page" data-form="notifications/${esc(c?.id ?? 'new')}">${box(t('widget.service.tab_connection'), padHtml(`<div class="set-fields">
            <div class="set-field"><div class="set-field__head"><label class="settings-content__label">${esc(t('notify.type'))}</label></div>
                <app-select id="channel-type" value="${esc(c?.type ?? 'ntfy')}"${c ? ' disabled' : ''}></app-select></div>
            ${fieldHtml({ id: 'channel-name', label: t('notify.name'), value: c?.name, placeholder: t('notify.name_placeholder'), attrs: 'maxlength="40" autocomplete="off"' })}
            ${fieldHtml({ id: 'channel-url', boxId: 'channel-url-row', label: t('settings.notify_url'), value: c?.url, placeholder: 'https://…', tipHtml: infoTip(t('settings.notify_url_desc')) })}
            ${fieldHtml({
        id: 'channel-token', boxId: 'channel-token-row', label: t('settings.notify_token'), password: true,
        // Dots when a token is stored: its presence is shown, never its value.
        value: c?.has_token ? SECRET_MASK : '', attrs: 'autocomplete="new-password" data-secret', noteId: 'channel-token-note',
        note: t(c?.has_token ? 'settings.notify_token_saved' : 'settings.notify_token_desc'),
    })}
        </div><p id="channel-push-note" hidden>${esc(t('push.desc'))}</p>`)
        // Alerts are on for a channel that is new, and updates are off: they are for whoever asks.
        + sends(c ?? { alerts: true, updates: false, certs: false }, admin, t)
        + footHtml(`<app-button variant="filled" data-action="save-channel">${esc(t(c ? 'general.save' : 'notify.add'))}</app-button>`,
            c ? removeButton(t) : ''))}${testResult}</div>`;
}

const removeButton = (t: T) => `<app-button class="is-red" data-action="delete-channel">${esc(t('general.delete'))}</app-button>`;

/** The page of the push channel, under the browsers it reaches. */
export const pushChannelHtml = (c: NotifyChannel, devicesHtml: string, admin: boolean, t: T): string =>
    devicesHtml + box(t('notify.sends'), sends(c, admin, t) + footHtml('', removeButton(t))) + testResult;
