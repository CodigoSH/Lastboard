import { escapeHtml as esc } from '../../../services/escape';
import { infoTip } from '../../../services/infoTip';
import { dotHtml, iconButton, rowHtml, switchHtml, type Head } from './pageParts.template';
import { addableTypes, alertsOn, channelHost, failureText, type ChannelType, type NotifyChannel } from '../../../services/notifyChannelList';

/**
 * The channels alerts go to, as Preferences draws them: a card with the list, one row per channel with its own
 * switch, and the window that adds or edits one. Pure: the text arrives through `t` and the time through `when`,
 * so a test can read what the screen would say without the translation singleton. Everything that comes from
 * a channel (its name, its address) is escaped here.
 */
export type T = (key: string, params?: Record<string, string>) => string;

const ICON_CLOSE = `<svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: currentColor;"><path d="M19.41 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>`;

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
export function channelKinds(c: Pick<NotifyChannel, 'alerts' | 'updates'>, t: T): string {
    if (c.alerts && !c.updates) return '';
    return [c.alerts ? t('notify.kind_alerts') : '', c.updates ? t('notify.kind_updates') : ''].filter(Boolean).join(' · ');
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
        ctlHtml: switchHtml('channel-toggle', c.enabled, `${t('notify.enabled')}: ${title}`, `data-index="${index}"`)
            + iconButton('edit', 'edit-channel', t('general.edit'), `data-index="${index}"`, title)
            + iconButton('remove', 'delete-channel', t('action.remove'), `data-index="${index}"`, title),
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
            ? `<app-button variant="filled" data-action="add-channel">${esc(t('notify.add'))}</app-button>` : '',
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
        ctlHtml: `<app-button data-action="open-monitoring">${esc(t('notify.open_monitoring'))}</app-button>`,
    }))
        + v.channels.map((c, i) => channelRowHtml(c, i, t, ctx)).join('')
        + (v.channels.length === 0 ? about(t('notify.desc')) : '')
        + (full ? about(t('notify.limit', { count: String(v.max) })) : '');
}

/**
 * The window that adds or edits one channel. Its fields are filled and shown or hidden by kind when it opens;
 * the markup is the same for every kind, and a kind with no address (push) hides the rows that have one.
 */
export function channelModalHtml(t: T): string {
    return `
    <dialog id="channel-modal" class="dialog-base host-dialog" aria-labelledby="channel-modal-title">
        <div class="modal-header">
            <h3 class="modal-title" id="channel-modal-title">${esc(t('notify.add'))}</h3>
            <button class="modal-close" data-action="close-modal" data-modal="channel-modal" aria-label="${esc(t('general.close'))}">${ICON_CLOSE}</button>
        </div>

        <input type="hidden" id="channel-edit-index" value="-1">

        <div class="settings-content__form-group">
            <label class="settings-content__label">${esc(t('notify.type'))}</label>
            <app-select id="channel-type" value="ntfy"></app-select>
        </div>

        <div class="settings-content__form-group">
            <label class="settings-content__label">${esc(t('notify.name'))}</label>
            <input type="text" id="channel-name" class="settings-content__input" maxlength="40" spellcheck="false" placeholder="${esc(t('notify.name_placeholder'))}">
        </div>

        <p class="settings-content__text-dim" id="channel-push-note" style="font-size: 12px; margin: 0 0 16px; display: none;">${esc(t('notify.push_hint'))}</p>

        <div class="settings-content__form-group" id="channel-url-row">
            <div class="field-head"><label class="settings-content__label">${esc(t('settings.notify_url'))}</label>${infoTip(t('settings.notify_url_desc'))}</div>
            <input type="text" id="channel-url" class="settings-content__input" spellcheck="false" placeholder="https://…">
        </div>

        <div class="settings-content__form-group" id="channel-token-row">
            <label class="settings-content__label">${esc(t('settings.notify_token'))}</label>
            <input type="password" id="channel-token" class="settings-content__input" value="" spellcheck="false" autocomplete="new-password" data-secret>
            <p class="settings-content__text-dim" id="channel-token-note" style="font-size: 11px; margin: 5px 0 0 0;">${esc(t('settings.notify_token_desc'))}</p>
        </div>

        <div class="settings-content__action-group">
            <div class="settings-content__action-row">
                <div class="settings-content__action-info">
                    <h3>${esc(t('notify.enabled'))}${infoTip(t('notify.enabled_desc'))}</h3>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" id="channel-enabled">
                    <span class="slider"></span>
                </label>
            </div>
            <div class="settings-content__action-row">
                <div class="settings-content__action-info">
                    <h3>${esc(t('notify.kind_alerts'))}${infoTip(t('notify.kind_alerts_desc'))}</h3>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" id="channel-alerts">
                    <span class="slider"></span>
                </label>
            </div>
            <div class="settings-content__action-row" id="channel-updates-row">
                <div class="settings-content__action-info">
                    <h3>${esc(t('notify.kind_updates'))}${infoTip(t('notify.kind_updates_desc'))}</h3>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" id="channel-updates">
                    <span class="slider"></span>
                </label>
            </div>
        </div>

        <p class="settings-content__text-dim" id="channel-test-result" role="status" style="font-size: 12px; margin: 16px 0 0; min-height: 1.4em;"></p>

        <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px;">
            <app-button variant="ghost" data-action="test-channel">${esc(t('settings.notify_test_btn'))}</app-button>
            <app-button variant="primary" data-action="save-channel" id="channel-save">${esc(t('general.save'))}</app-button>
        </div>
    </dialog>`;
}
