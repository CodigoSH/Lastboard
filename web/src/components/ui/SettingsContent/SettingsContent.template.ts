import { sessionIsOnline, sessionsInOrder } from '../../../services/sessionsOrder';
import { attentionCardHtml, attentionDialogHtml, beyondUpdate, heroHtml, heroState, serverBoxHtml, serverDialogHtml, type AttentionItem, type Fmt as AboutFmt, type HeroInfo, type ServerDetails, type T as AboutT } from './aboutPanel.template';
import { agentIsOld } from '../../../services/dockerShared';
import { i18n } from '../../../services/i18n';
import { escapeHtml as esc, safeImageSrc } from '../../../services/escape';
import type { PushView } from '../../../services/pushClient';
import { unixToDate } from '../../../services/pushSupport';
import { hasPush, type NotifyChannel } from '../../../services/notifyChannelList';
import { channelsHead, channelsRowsHtml, channelModalHtml } from './notifyChannels.template';
import { box, dotHtml, foldButton, iconButton, pageHtml, rowHtml, switchHtml, type Head } from './pageParts.template';
import type { Section } from './sectionIcons';
import { markHtml } from '../brand/brandMark';
import { ALERT_TEXT_FIELDS, ALERT_MARKERS } from './alertTexts';
import { unusableKey, type AccountDockerHost } from '../../../services/dockerHostList';
import { roleOrLabel } from '../../../services/accountAccess';
import { userDialogTemplate, MAX_LABEL } from './userDialog.template';
import { formatSecret, CODE_MAX_LENGTH } from '../../../services/twoFactor';
import { infoTip } from '../../../services/infoTip';
import { userAgentLabel, type BrowserId, type OsId } from '../../../services/userAgentLabel';

const pwToggle = () => `<button type="button" class="pw-toggle" aria-label="${i18n.t('auth.toggle_password')}">
    <svg style="display:none" viewBox="0 0 24 24" fill="currentColor"><path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/></svg>
    <svg style="display:block" viewBox="0 0 24 24" fill="currentColor"><path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/></svg>
</button>`;
interface User {
    initials?: string;
    avatar_url?: string;
    username?: string;
    role?: string;
    label?: string;
    is_admin?: boolean;
}

interface Prefs {
    accent_color: string;
    language: string;
    [key: string]: any;
}

const t = (key: string) => i18n.t(key);
const roleText = (role?: string) => (role || '').toLowerCase() === 'user' ? i18n.t('settings.role_user') : i18n.t('settings.role_admin');

/** One sign-in of this account, as the server lists it. */
export interface SessionRow {
    id: number;
    current: boolean;
    last_seen: string;
    user_agent: string;
    ip: string;
}

/** `idle` until the first answer, so the card does not flash a message. */
export interface SessionsView {
    status: 'idle' | 'ready' | 'error';
    items: SessionRow[];
}

const BROWSER_NAMES: Record<Exclude<BrowserId, 'unknown'>, string> = {
    firefox: 'Firefox', chrome: 'Chrome', edge: 'Edge', safari: 'Safari', opera: 'Opera',
};
const OS_NAMES: Record<Exclude<OsId, 'unknown'>, string> = {
    windows: 'Windows', macos: 'macOS', linux: 'Linux', android: 'Android', ios: 'iOS', chromeos: 'ChromeOS',
};

/**
 * "Firefox · Linux". The names are products and stay as they are in every language, and a dot joins
 * them rather than a word, which would put a name first in a sentence in some languages and last in
 * others for nothing it adds.
 */
export const deviceName = (userAgent: string): string => {
    const { browser, os } = userAgentLabel(userAgent);
    if (browser === 'unknown' && os === 'unknown') return i18n.t('sessions.unknown_device');
    const b = browser === 'unknown' ? i18n.t('sessions.unknown_browser') : BROWSER_NAMES[browser];
    if (os === 'unknown') return b;
    return `${b} · ${OS_NAMES[os]}`;
};

/** One sign-in, on one line, in the columns the header names. */
const sessionRowTemplate = (s: SessionRow) => {
    const seen = i18n.formatDateTime(s.last_seen, { dateStyle: 'medium', timeStyle: 'short' });
    return `
            <div class="sessions-row${s.current ? ' is-current' : ''}">
                <span class="sessions-row__who">${sessionIsOnline(s)
                    ? `<i class="sessions-dot sessions-dot--on" role="img" title="${esc(i18n.t('sessions.online'))}" aria-label="${esc(i18n.t('sessions.online'))}"></i>`
                    : '<i class="sessions-dot" aria-hidden="true"></i>'}<b class="sessions-row__device">${esc(deviceName(s.user_agent))}</b></span>
                <span class="sessions-row__ip" dir="ltr">${esc(s.ip || '—')}</span>
                <span class="sessions-row__seen">${esc(seen)}</span>
                <span class="sessions-row__act">${s.current
                    ? `<span class="user-role-tag">${i18n.t('sessions.this_device')}</span>`
                    : `<app-button data-action="close-session" data-session-id="${s.id}">${i18n.t('sessions.close')}</app-button>`}</span>
            </div>`;
};

/** What is inside the sessions dialog: the list under its column heads, which scrolls, and the one action on the others. */
export const sessionsListTemplate = (view: SessionsView) => view.status === 'error'
    ? `<p class="settings-content__text-dim">${i18n.t('sessions.load_error')}</p>`
    : view.status === 'ready' && view.items.length > 0
        ? `<div class="sessions-head" aria-hidden="true"><span>${i18n.t('sessions.col_device')}</span><span>${i18n.t('sessions.col_address')}</span><span>${i18n.t('sessions.col_seen')}</span><span></span></div>
            <div class="sessions-list">${sessionsInOrder(view.items).map(sessionRowTemplate).join('')}</div>
            ${view.items.some(s => !s.current) ? `<div class="sessions-foot">
                <app-button variant="primary" data-action="close-other-sessions">${i18n.t('sessions.close_others')}</app-button>
            </div>` : ''}`
        : '';

/** The row in My profile: how many sign-ins there are, and the way to the list. The list itself lives in a dialog, so a long one does not stretch the page. */
const sessionsRow = (view: SessionsView) => rowHtml({
    title: t('sessions.title'),
    noteId: 'sessions-count',
    note: view.status === 'error' ? t('sessions.load_error')
        : view.status === 'ready' ? i18n.t('sessions.count', { count: String(view.items.length) }) : t('general.loading'),
    ctlHtml: view.status === 'ready' ? `<app-button data-action="open-sessions">${t('sessions.manage')}</app-button>` : '',
});

const sessionsDialogTemplate = (view: SessionsView) => `
    <dialog id="sessions-modal" class="dialog-base sessions-dialog">
        <div class="modal-header">
            <h3 class="modal-title">${i18n.t('sessions.title')}<span class="modal-count" id="sessions-modal-count">${view.status === 'ready' ? esc(String(view.items.length)) : ''}</span></h3>
            <button class="modal-close" data-action="close-modal" data-modal="sessions-modal" aria-label="${i18n.t('general.close')}">
                <svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: currentColor;"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
            </button>
        </div>
        <div id="sessions-body">${sessionsListTemplate(view)}</div>
    </dialog>
`;

/** One passkey of this account, as the server lists it. */
export interface PasskeyRow {
    id: number;
    name: string;
    created_at: string;
    last_used_at: string | null;
}

/** `idle` until the first answer. `canAdd` is whether this page and address can make passkeys. */
export interface PasskeysView {
    status: 'idle' | 'ready' | 'error';
    canAdd: boolean;
    items: PasskeyRow[];
}

export const passkeysIdle: PasskeysView = { status: 'idle', canAdd: false, items: [] };

const passkeysRows = (view: PasskeysView) => {
    const date = (s: string) => i18n.formatDateTime(s, { dateStyle: 'medium' });
    return rowHtml({
        title: t('passkey.title'),
        note: view.status === 'error' ? t('passkey.load_error')
            : view.status === 'idle' ? t('general.loading')
                : view.canAdd ? t('passkey.hint') : t('passkey.need_https'),
        ctlHtml: view.status === 'ready' && view.canAdd
            ? `<app-button data-action="passkey-add" aria-label="${esc(t('passkey.add'))}">${t('general.add')}</app-button>` : '',
    }) + view.items.map(p => rowHtml({
        title: p.name,
        note: [
            date(p.created_at) ? i18n.t('passkey.added', { date: date(p.created_at) }) : '',
            p.last_used_at ? i18n.t('passkey.last_used', { date: date(p.last_used_at) }) : t('passkey.never_used'),
        ].filter(Boolean).join(' · '),
        ctlHtml: iconButton('remove', 'passkey-remove', t('action.remove'), `data-passkey-id="${p.id}"`, p.name),
    })).join('');
};

/**
 * The account's second step. `idle` until the server has answered; `step`
 * says which screen of the card is up: the plain state, the setup (QR, key and
 * the code that confirms it) or the recovery codes, which are shown once.
 */
export interface TwoFactorView {
    status: 'idle' | 'ready' | 'error';
    enabled: boolean;
    recoveryLeft: number;
    step: 'state' | 'setup' | 'codes';
    secret: string;
    /** The QR as markup, drawn by the caller; it carries no style attribute. */
    qr: string;
    codes: string[];
}

export const twoFactorIdle: TwoFactorView = {
    status: 'idle', enabled: false, recoveryLeft: 0, step: 'state', secret: '', qr: '', codes: [],
};

/** What a step of the setup asks for, under the row it belongs to; '' while there is no step under way. */
const twoFactorStep = (v: TwoFactorView) => {
    if (v.step === 'setup') {
        return `
            <p>${i18n.t('two_factor.scan')}</p>
            <div class="two-factor__qr">${v.qr}</div>
            <div class="settings-content__form-group">
                <label class="settings-content__label">${i18n.t('two_factor.setup_key')}</label>
                <div class="settings-content__input-row">
                    <code class="two-factor__secret" dir="ltr">${esc(formatSecret(v.secret))}</code>
                    <app-button data-action="tf-copy-key">${i18n.t('two_factor.copy_key')}</app-button>
                </div>
            </div>
            <div class="settings-content__form-group">
                <label class="settings-content__label" for="tf-enable-code">${i18n.t('two_factor.confirm_code')}</label>
                <input type="text" id="tf-enable-code" class="settings-content__input two-factor__code" inputmode="numeric"
                    autocomplete="one-time-code" maxlength="${CODE_MAX_LENGTH}" placeholder="123456" spellcheck="false">
            </div>
            <div class="set-fold__end">
                <app-button data-action="tf-cancel">${i18n.t('general.cancel')}</app-button>
                <app-button variant="filled" data-action="tf-confirm">${i18n.t('general.confirm')}</app-button>
            </div>`;
    }
    if (v.step === 'codes') {
        return `
            <p>${i18n.t('two_factor.codes_warning')}</p>
            <ul class="two-factor__codes" dir="ltr">${v.codes.map(c => `<li>${esc(c)}</li>`).join('')}</ul>
            <div class="set-fold__end">
                <app-button data-action="tf-copy-codes">${i18n.t('two_factor.copy')}</app-button>
                <app-button data-action="tf-download-codes">${i18n.t('two_factor.download')}</app-button>
                <app-button variant="filled" data-action="tf-done">${i18n.t('two_factor.done')}</app-button>
            </div>`;
    }
    return '';
};

const twoFactorRows = (v: TwoFactorView) => {
    const step = twoFactorStep(v);
    const on = v.status === 'ready' && v.enabled;
    const resting = v.status === 'ready' && !step;
    return rowHtml({
        title: t('two_factor.title'),
        note: v.status === 'error' ? t('two_factor.load_error')
            : v.status === 'idle' ? t('general.loading')
                : on ? t('two_factor.on') : t('two_factor.off_hint'),
        noteTone: on ? 'ok' : undefined,
        ctlHtml: !resting ? ''
            : on ? `<app-button data-action="tf-off" aria-label="${esc(`${t('two_factor.turn_off')}: ${t('two_factor.title')}`)}">${t('two_factor.turn_off')}</app-button>`
                : `<app-button data-action="tf-start" aria-label="${esc(`${t('two_factor.turn_on')}: ${t('two_factor.title')}`)}">${t('two_factor.turn_on')}</app-button>`,
        fold: step ? { id: 'two-factor', open: true, html: step } : undefined,
    }) + (on && resting ? rowHtml({
        title: i18n.t('two_factor.recovery_left', { count: String(v.recoveryLeft) }),
        note: v.recoveryLeft <= 2 ? t('two_factor.recovery_low') : '',
        noteTone: 'bad',
        ctlHtml: `<app-button data-action="tf-new-codes">${t('two_factor.new_codes')}</app-button>`,
    }) : '');
};

/** A field of a form that opened under its row. */
const field = (id: string, label: string, attrs: string, password = false) => `
                <div class="set-field">
                    <label class="settings-content__label" for="${id}">${esc(label)}</label>
                    ${password ? `<div class="pw-wrap"><input type="password" id="${id}" class="settings-content__input" ${attrs}>${pwToggle()}</div>`
        : `<input type="text" id="${id}" class="settings-content__input" ${attrs}>`}
                </div>`;

const changeButton = (id: string, open: boolean, about: string) =>
    foldButton(id, open, { open: t('action.change'), close: t('general.close'), about });

/** Which rows are open: kept by the page, because it is drawn again on every save. */
export type OpenFolds = ReadonlySet<string>;
const NONE_OPEN: OpenFolds = new Set();

export const accountTemplate = (user: User, sessions: SessionsView = { status: 'idle', items: [] }, twoFactor: TwoFactorView = twoFactorIdle,
    passkeys: PasskeysView = passkeysIdle, folds: OpenFolds = NONE_OPEN) => {
    const name = user.username || t('settings.default_user');
    const picture = safeImageSrc(user.avatar_url || '');
    const own = roleOrLabel(user.label, roleText(user.role));
    return pageHtml({
        section: 'account',
        title: name,
        note: sessions.status === 'ready' ? `${own} · ${i18n.t('sessions.count', { count: String(sessions.items.length) })}` : own,
        tone: 'ok',
        figureHtml: picture
            ? `<img class="set-head__photo" src="${picture}" alt="">`
            : `<span class="set-head__initials" aria-hidden="true">${esc(user.initials || '??')}</span>`,
        actHtml: `<input type="file" id="avatar-upload" hidden accept="image/*" data-change="avatar">
                <app-button data-action="click-file" data-file="avatar-upload">${t('action.change_image')}</app-button>`,
    }, box(t('users.step_account'), rowHtml({
        title: t('auth.username'),
        note: name,
        ctlHtml: changeButton('username', folds.has('username'), t('auth.username')),
        fold: {
            id: 'username', open: folds.has('username'), html: `<div class="set-form">${field('username-input', t('auth.username'), `value="${esc(user.username || '')}" autocomplete="off"`)}
                <app-button variant="filled" data-action="update-username">${t('settings.save_username')}</app-button></div>
                <p>${esc(t('settings.username_relogin_hint'))}</p>`,
        },
    }) + (user.is_admin ? rowHtml({
        title: t('users.label'),
        note: user.label || t('users.label_own_hint'),
        ctlHtml: changeButton('label', folds.has('label'), t('users.label')),
        fold: {
            id: 'label', open: folds.has('label'), html: `<div class="set-form">${field('own-label-input', t('users.label'), `maxlength="${MAX_LABEL}" value="${esc(user.label || '')}" placeholder="${esc(t('users.label_placeholder'))}" autocomplete="off"`)}
                <app-button variant="filled" data-action="save-own-label">${t('users.save_label')}</app-button></div>
                ${user.label ? `<p>${esc(t('users.label_own_hint'))}</p>` : ''}`,
        },
    }) : ''))
    + box(t('settings.access'), rowHtml({
        title: t('settings.system_password'),
        note: t('settings.password_state'),
        ctlHtml: changeButton('password', folds.has('password'), t('settings.system_password')),
        fold: {
            id: 'password', open: folds.has('password'), html: `<div class="set-form set-form--three">
                ${field('current-password', t('settings.current_password'), 'autocomplete="current-password"', true)}
                ${field('new-password', t('settings.new_password'), 'autocomplete="new-password"', true)}
                ${field('confirm-password', t('settings.confirm_password'), 'autocomplete="new-password"', true)}</div>
                <div class="set-fold__end"><app-button variant="filled" data-action="update-password">${t('settings.change_password')}</app-button></div>`,
        },
    }) + twoFactorRows(twoFactor) + passkeysRows(passkeys) + sessionsRow(sessions)))
    + sessionsDialogTemplate(sessions);
};

/** The accents Lastboard offers, by the name they are kept under. */
export const ACCENTS: Record<string, string> = {
    blue: '#228be6', indigo: '#4c6ef5', cyan: '#15aabf', teal: '#12b886', orange: '#e8520e', red: '#fa5252', grape: '#be4bdb',
};

/** The one of them a stored accent is, whether it was kept by name or by its value; none for a colour of one's own. */
export const accentName = (stored: string): string | undefined =>
    Object.keys(ACCENTS).find(name => name === stored || ACCENTS[name] === stored.toLowerCase());

const THEME_ICON = {
    light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    dark: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    system: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
} as const;
type ThemeName = keyof typeof THEME_ICON;
const THEME_LABEL = { light: 'settings.light', dark: 'settings.dark', system: 'settings.theme_system' } as const;

/** A board in small, in the colours of a theme, with the accent of the account. */
const miniBoard = (theme: 'light' | 'dark') => `<span class="mini mini--${theme}"><i class="mini__bar"></i><span class="mini__grid">${[3, 3, 2, 1, 1, 2, 2, 3, 1]
    .map((w, i) => `<i style="grid-column: span ${w}"${i === 1 || i === 5 ? ' class="on"' : ''}></i>`).join('')}</span></span>`;

const themeChoice = (theme: ThemeName, chosen: ThemeName) => `
                <button type="button" class="theme-pick" data-action="set-theme" data-theme="${theme}" aria-pressed="${theme === chosen}">
                    <span class="theme-pick__board">${theme === 'system' ? miniBoard('light') + miniBoard('dark') : miniBoard(theme)}</span>
                    <span class="theme-pick__name"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${THEME_ICON[theme]}</svg>${esc(t(THEME_LABEL[theme]))}</span>
                </button>`;

// Look & Feel: everything that changes how the dashboard looks (theme, accent, background). Language and units
// are in Personalization, with the rest of the per-panel preferences.
export const themeTemplate = (prefs: Prefs) => {
    const theme: ThemeName = prefs.theme === 'light' || prefs.theme === 'system' ? prefs.theme : 'dark';
    const accent = accentName(prefs.accent_color);
    const own = accent ? '' : prefs.accent_color;
    const background = safeImageSrc(prefs.dashboard_background || '');
    return pageHtml({
        section: 'theme',
        title: `${t('settings.theme')}: ${t(THEME_LABEL[theme])}`,
        note: `${t('settings.studio_accent')}: ${accent ? t(`accent.${accent}`) : own.toUpperCase()}`,
        tone: 'accent',
    }, box(t('settings.theme'), `<div class="theme-picks" role="group" aria-label="${esc(t('settings.theme'))}">${(['light', 'dark', 'system'] as const).map(x => themeChoice(x, theme)).join('')}
            </div>`)
    + box(t('settings.studio_accent'), `<div class="accents" role="group" aria-label="${esc(t('settings.studio_accent'))}">
                ${Object.entries(ACCENTS).map(([name, colour]) => `
                <button type="button" class="settings-content__color-swatch ${accent === name ? 'settings-content__color-swatch--active' : ''}"
                        style="background-color: ${colour}" aria-pressed="${accent === name}" title="${esc(t(`accent.${name}`))}"
                        aria-label="${esc(t(`accent.${name}`))}" data-action="set-accent" data-color="${name}"></button>`).join('')}
                <span class="accents__line" aria-hidden="true"></span>
                <div class="settings-content__color-swatch settings-content__color-swatch--custom ${own ? 'settings-content__color-swatch--active' : ''}"
                     ${own ? `style="background-color: ${esc(own)}"` : ''}>
                     <app-color-picker class="settings-content__swatch-picker" trigger-opacity="0" value="${esc(own || ACCENTS[accent!]!)}"
                            aria-label="${esc(t('widget.look.other_colour'))}" data-change="accent-picker"></app-color-picker>
                </div>
                <span class="accents__other" aria-hidden="true">${esc(t('widget.look.other_colour'))}</span>
            </div>`)
    + box(t('settings.dashboard_background'), rowHtml({
        title: background ? t('settings.background_set') : t('settings.background_none'),
        note: t('settings.background_size_hint'),
        leadHtml: background ? `<img class="set-thumb" src="${background}" alt="">`
            : '<span class="set-thumb set-thumb--none" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg></span>',
        ctlHtml: `<input type="file" id="background-upload" hidden accept="image/*" data-change="background">
                <app-button data-action="click-file" data-file="background-upload">${background ? t('action.change_image') : t('action.choose_image')}</app-button>
                ${background ? iconButton('remove', 'remove-background', t('settings.remove_background')) : ''}`,
    })));
};

export const MIN_COLUMNS = 3;
export const MAX_COLUMNS = 16;

/** A few tiles of fixed widths over three rows: with more columns they take less of the board, as real ones do. */
const PREVIEW_TILES = [3, 3, 2, 1, 1, 1, 1].map(w => `<i class="grid-ctl__tile" style="grid-column: span ${w}"></i>`).join('')
    + '<i></i>'.repeat(3 * MAX_COLUMNS);

export const columnsShare = (columns: number) => `${((columns - MIN_COLUMNS) / (MAX_COLUMNS - MIN_COLUMNS)) * 100}%`;

const stepButton = (step: -1 | 1, columns: number) => `
    <button type="button" class="grid-ctl__step" data-action="step-columns" data-step="${step}"
            aria-label="${i18n.t(step < 0 ? 'settings.columns_fewer' : 'settings.columns_more')}"
            ${columns === (step < 0 ? MIN_COLUMNS : MAX_COLUMNS) ? 'disabled' : ''}>${step < 0 ? '−' : '+'}</button>`;

const boardColumns = (stored: unknown) => Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Math.round(Number(stored)) || 12));

const gridControl = (stored: unknown) => {
    const columns = boardColumns(stored);
    return `
            <div class="grid-ctl" id="grid-ctl" style="--cols: ${columns}; --fill: ${columnsShare(columns)}">
                <div class="grid-ctl__board" aria-hidden="true"><div class="grid-ctl__cells">${PREVIEW_TILES}</div></div>
                <div class="grid-ctl__row">
                    <div class="grid-ctl__num">
                        <strong id="val-grid_columns">${columns}</strong>
                        <label for="grid-columns-input">${i18n.t('settings.grid_columns')}</label>
                    </div>
                    ${stepButton(-1, columns)}
                    <div class="grid-ctl__track">
                        <input type="range" id="grid-columns-input"
                               min="${MIN_COLUMNS}" max="${MAX_COLUMNS}" step="1"
                               value="${columns}"
                               data-input="update-columns"
                               data-change="commit-columns">
                        <div class="grid-ctl__ticks" aria-hidden="true">${Array.from({ length: MAX_COLUMNS - MIN_COLUMNS + 1 }, (_, i) =>
                            `<span class="${i + MIN_COLUMNS === columns ? 'on' : ''}">${i + MIN_COLUMNS}</span>`).join('')}</div>
                    </div>
                    ${stepButton(1, columns)}
                </div>
            </div>`;
};

/** What the head of Personalization says: the language, the units and how many columns. The slider rewrites it as it moves. */
export const personalizationNote = (prefs: Prefs, columns: number | string): string => [
    i18n.getAvailableLocales().find(l => l.code === prefs.language)?.name ?? '',
    t(prefs.unit_system === 'imperial' ? 'settings.unit_imperial' : 'settings.unit_metric'),
    `${t('settings.grid_columns')}: ${columns}`,
].filter(Boolean).join(' · ');

export const personalizationTemplate = (prefs: Prefs) => {
    const logo = safeImageSrc(prefs.project_logo || '');
    const name = prefs.project_name || 'Lastboard';
    return pageHtml({
        section: 'personalization',
        title: name,
        note: personalizationNote(prefs, boardColumns(prefs.grid_columns)),
        // Without a logo of its own the panel wears the mark, which brings its own corners.
        figureHtml: logo ? `<img class="set-head__logo" src="${logo}" alt="">` : markHtml(),
        actHtml: `<app-button data-action="open-logo-picker">${t('action.change_logo')}</app-button>
                ${logo ? iconButton('remove', 'remove-logo', t('action.remove'), '', t('settings.project_logo')) : ''}`,
    }, box(t('settings.panel'), rowHtml({
        title: t('settings.panel_name'),
        note: t('settings.panel_name_desc'),
        ctlHtml: `<input type="text" id="project-name-input" class="settings-content__input" value="${esc(name)}"
                           placeholder="${esc(t('app.title'))}" aria-label="${esc(t('settings.panel_name'))}" data-change="project-name">`,
    }) + rowHtml({
        title: t('settings.language'),
        ctlHtml: `<app-select id="language-select" value="${esc(prefs.language)}"></app-select>`,
    }) + rowHtml({
        title: t('settings.unit_system'),
        ctlHtml: `<app-select id="unit-system-select" value="${esc(prefs.unit_system || 'metric')}"></app-select>`,
    })) + box(t('settings.grid_layout'), `<div class="set-box__in">${gridControl(prefs.grid_columns)}
                <p class="settings-content__text-dim">${esc(t('settings.density_desc'))}</p></div>`));
};

/** An account other than one's own, as the server lists it. */
export interface UserRow {
    id: number;
    username: string;
    role?: string;
    label?: string;
    profile?: string;
    avatar_url?: string;
    two_factor?: boolean;
}

export type UsersStatus = 'idle' | 'ready' | 'error';

const isAdminRole = (role?: string) => role?.toLowerCase() === 'admin';

const userAvatar = (username: string, picture?: string) =>
    `<app-avatar class="set-avatar" initials="${esc(username.substring(0, 2).toUpperCase())}" src="${safeImageSrc(picture || '')}" alt="${esc(username)}"></app-avatar>`;

/** The server lists everyone but whoever asks, so the account that is looking is put first here. */
export const usersTemplate = (users: UserRow[], me: User, status: UsersStatus = 'ready') => {
    const profileText = (u: UserRow) => isAdminRole(u.role) ? roleText(u.role) : u.profile ? t(`users.profile.${u.profile}`) : roleText(u.role);
    const tag = (text: string) => `<em class="set-tag">${esc(text)}</em>`;
    const kinds = new Map<string, number>();
    for (const kind of [roleText(me.role), ...users.map(profileText)]) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    const ready = status === 'ready';
    return pageHtml({
        section: 'users',
        title: ready ? i18n.t('users.count', { count: String(users.length + 1) }) : t('settings.users'),
        note: status === 'error' ? t('users.load_error')
            : !ready ? t('general.loading')
                : users.length === 0 ? t('settings.no_users') : [...kinds].map(([kind, n]) => `${kind}: ${n}`).join(' · '),
        tone: status === 'error' ? 'warn' : 'idle',
        actHtml: `<app-button variant="filled" data-action="open-add-user">${t('action.add_user')}</app-button>`,
    }, !ready ? '' : box(t('settings.users'), rowHtml({
        title: me.username || '',
        afterTitleHtml: tag(t('users.you')),
        note: roleOrLabel(me.label, roleText(me.role)),
        leadHtml: userAvatar(me.username || '', me.avatar_url),
    }) + users.map(u => rowHtml({
        title: u.username,
        afterTitleHtml: (u.label ? tag(u.label) : '') + (u.two_factor ? tag(t('two_factor.tag')) : ''),
        note: profileText(u),
        leadHtml: userAvatar(u.username, u.avatar_url),
        ctlHtml: (isAdminRole(u.role) ? '' : iconButton('edit', 'edit-user', t('general.edit'), `data-user-id="${u.id}"`, u.username))
            + iconButton('remove', 'delete-user', t('general.delete'), `data-user-id="${u.id}"`, u.username),
    })).join(''))) + userDialogTemplate(t, pwToggle());
};

/**
 * The wording of the alerts: four texts an account may write for itself. Empty means the translated
 * default, which the field shows as its placeholder so there is always something to start from.
 */
const alertTextsRow = (texts: Record<string, unknown>, open: boolean) => {
    const own = ALERT_TEXT_FIELDS.some(f => String(texts[f.key] ?? '') !== '');
    return rowHtml({
        title: t('settings.alert_texts'),
        note: own ? t('settings.alert_texts_own') : t('settings.alert_texts_default'),
        ctlHtml: changeButton('alert-texts', open, t('settings.alert_texts')),
        fold: {
            id: 'alert-texts', open, html: `<p>${esc(t('settings.alert_texts_desc'))}</p>
                    ${ALERT_TEXT_FIELDS.map(f => `
                    <div class="set-field">
                        <label class="settings-content__label" for="${f.key}">${esc(t(f.label))}</label>
                        <input type="text" id="${f.key}" class="settings-content__input" data-change="alert-text" data-text-key="${f.key}" maxlength="200" value="${esc(String(texts[f.key] ?? ''))}" placeholder="${esc(t(f.fallback))}" spellcheck="false">
                    </div>`).join('')}
                    <p>${esc(t('settings.alert_texts_markers'))} ${ALERT_MARKERS.map(m => `<code>{${m}}</code>`).join(' ')}</p>
                    <div class="set-fold__end"><app-button data-action="alert-texts-reset">${esc(t('settings.alert_texts_reset'))}</app-button></div>`,
        },
    });
};

/**
 * The Push channel: which devices of this account get an alert as a notification, and whether this
 * browser is one of them. Nothing is asked of the browser until the button is pressed.
 *
 * The privacy note is always shown here, ahead of the button: a notification goes through the
 * maker's push service (Google, Apple, Mozilla or Microsoft), which cannot read it but learns that a
 * device was notified. Saying so after the fact would not be saying it.
 */
const pushBox = (push: PushView | undefined, howOpen: boolean) => {
    const p = push ?? { support: 'unsupported' as const, devices: [], thisDevice: null, busy: false };
    const here = p.thisDevice !== null;
    const refused = p.support === 'needs-install' ? 'push.needs_install'
        : p.support === 'unsupported' ? 'push.unsupported'
            : p.support === 'denied' && !here ? 'push.denied' : '';
    // What it is and who sees it stands open beside the button that turns it on; anywhere else it is a press away.
    const offered = !refused && !here;
    return box(t('push.this_device'), rowHtml({
        title: t('settings.notify_push'),
        note: refused ? t(refused) : here ? t('push.this_device_on') : t('push.this_device_off'),
        noteTone: here ? 'ok' : undefined,
        ctlHtml: (offered ? '' : foldButton('push', howOpen, { open: t('push.how'), close: t('general.close'), about: t('settings.notify_push') }))
            + (refused ? '' : `<app-button ${here ? '' : 'variant="primary" '}data-action="${here ? 'push-disable' : 'push-enable'}" ${p.busy ? 'disabled' : ''}>${esc(here ? t('push.disable') : t('push.enable'))}</app-button>`),
        fold: { id: 'push', open: offered || howOpen, html: `<p>${esc(t('push.desc'))}</p><p>${esc(t('push.privacy'))}</p>` },
    })) + (p.devices.length > 0 ? box(t('push.devices'), p.devices.map(d => rowHtml({
        title: d.label,
        afterTitleHtml: d.id === p.thisDevice ? `<em class="set-tag">${esc(t('push.this_device'))}</em>` : '',
        note: d.last_ok_at ? i18n.t('push.last_delivered', { date: i18n.formatDateTime(unixToDate(d.last_ok_at), { dateStyle: 'medium', timeStyle: 'short' }) }) : t('push.never_delivered'),
        ctlHtml: iconButton('remove', 'push-remove', t('action.remove'), `data-push-id="${d.id}" ${p.busy ? 'disabled' : ''}`, d.label),
    })).join('')) : '');
};

/** A page whose settings the server has not given yet, or could not: its head says so and nothing else is drawn. */
const waitingPage = (section: Section, title: string, failure: string) =>
    pageHtml({ section, title, note: failure || t('general.loading'), tone: failure ? 'warn' : 'idle' });

/** How the monitored services stand, for the head of Monitoring; `idle` until the server has said. */
export interface ServicesView {
    status: 'idle' | 'ready' | 'error';
    total: number;
    up: number;
    down: string[];
}

export const servicesIdle: ServicesView = { status: 'idle', total: 0, up: 0, down: [] };

const monitoringHead = (on24: boolean, s: ServicesView): Pick<Head, 'title' | 'note' | 'tone'> => {
    const title = t('settings.monitoring');
    if (!on24) return { title, note: t('settings.monitoring_off') };
    if (s.status !== 'ready') return { title, note: s.status === 'idle' ? t('general.loading') : '' };
    if (s.total === 0) return { title, note: t('monitor.overview_empty') };
    const unread = s.total - s.up - s.down.length;
    return {
        title: i18n.t('settings.responding', { up: String(s.up), total: String(s.total) }),
        note: s.down.length > 0 ? i18n.t('settings.down_names', { names: s.down.join(', ') })
            : unread > 0 ? `${t('monitor.status_unknown')}: ${unread}` : t('settings.all_responding'),
        tone: s.down.length > 0 ? 'bad' : unread > 0 ? 'idle' : 'ok',
    };
};

export const monitoringTemplate = (monitoring: {
    mode: string; interval_sec: number;
}, loaded: boolean, failed: boolean, services: ServicesView = servicesIdle) => {
    // Until the server has answered there is nothing true to draw: a switch flipped over a guess would save the
    // guess over the real configuration.
    if (!loaded) return waitingPage('monitoring', t('settings.monitoring'), failed ? t('settings.monitoring_unavailable') : '');
    const on24 = monitoring.mode === 'background';
    return pageHtml({
        section: 'monitoring',
        ...monitoringHead(on24, services),
        actHtml: `<app-button data-action="view-status">${t('settings.view_status')}</app-button>`,
    }, box(t('settings.watching'), rowHtml({
        title: t('settings.monitoring_mode'),
        note: t('settings.monitoring_mode_desc'),
        ctlHtml: switchHtml('monitoring-toggle', on24, t('settings.monitoring_mode'), 'id="monitoring-toggle"'),
    }) + (on24 ? rowHtml({
        title: t('settings.monitoring_interval'),
        ctlHtml: `<app-select id="monitoring-interval" value="${monitoring.interval_sec}"></app-select>`,
    }) : '')) + box(t('proxmoxpage.history'), rowHtml({
        title: t('monitor.clear_all'),
        note: t('settings.monitoring_clear_desc'),
        ctlHtml: `<app-button class="is-red" data-action="clear-monitor-data">${t('monitor.clear_data')}</app-button>`,
    })));
};

export interface NotificationsView {
    loaded: boolean;
    failed: boolean;
    channels: NotifyChannel[];
    max: number;
    /** 24/7 monitoring is on: alerts only go out while it is. */
    monitoringOn: boolean;
    failThreshold: number;
    /** How many days before a certificate expires the account is warned. */
    certWarnDays: number;
    /** The account is warned of certificates at all. */
    certWarnOn: boolean;
    push: PushView | undefined;
    folds: OpenFolds;
    /** The account's own wording, for the fold of advanced texts. */
    texts: Record<string, unknown>;
}

/**
 * Where alerts go. One card with the list of channels, each on its own switch, and the window that adds or
 * edits one; push, when it is in the list, brings the browsers it reaches; and the settings every channel
 * shares (the failures before an alert, and the wording) come last, the wording folded away.
 */
export const notificationsTemplate = (v: NotificationsView) => {
    if (!v.loaded) return waitingPage('notifications', t('settings.notifications'), v.failed ? t('settings.monitoring_unavailable') : '');
    const words = (key: string, params?: Record<string, string>) => i18n.t(key, params);
    const ctx = {
        devices: v.push ? v.push.devices.length : null,
        when: (s: number) => i18n.formatAgo(s * 1000),
    };
    const view = { channels: v.channels, max: v.max, monitoringOn: v.monitoringOn };
    const days = t('settings.cert_warn_days');
    return pageHtml({ section: 'notifications', ...channelsHead(view, words, ctx) },
        box(t('settings.channels'), channelsRowsHtml(view, words, ctx))
        + (hasPush(v.channels) ? pushBox(v.push, v.folds.has('push')) : '')
        + (v.channels.length > 0 ? box(t('settings.alerts'), rowHtml({
            title: t('settings.fail_threshold'),
            note: t('settings.fail_threshold_desc'),
            ctlHtml: `<app-select class="is-short" id="fail-threshold" value="${v.failThreshold}"></app-select>`,
        }) + rowHtml({
            title: days,
            note: t('settings.cert_warn_days_desc'),
            ctlHtml: `<div class="stepper${v.certWarnOn ? '' : ' is-off'}" role="group" aria-label="${esc(days)}">
                            <button type="button" class="stepper__b" data-action="cert-days-down" aria-label="${esc(days)} −1" ${v.certWarnOn ? '' : 'disabled'}>−</button>
                            <input type="number" id="cert-warn-days" class="stepper__n" min="1" max="90" step="1" inputmode="numeric" data-change="cert-days" value="${v.certWarnDays}" aria-label="${esc(days)}" ${v.certWarnOn ? '' : 'disabled'}>
                            <button type="button" class="stepper__b" data-action="cert-days-up" aria-label="${esc(days)} +1" ${v.certWarnOn ? '' : 'disabled'}>+</button>
                        </div>${switchHtml('cert-toggle', v.certWarnOn, days, 'id="cert-warn-toggle"')}`,
        }) + alertTextsRow(v.texts, v.folds.has('alert-texts'))) : ''))
        + channelModalHtml(words);
};

/**
 * The connection to the hypervisor.
 *
 * Unlike the monitoring card, this one does not save on every keystroke: a
 * half-typed address plus a token is a credential sent to a host nobody meant
 * to name. The fields are collected and saved together, and the save is
 * followed by a real read, so the answer is not "saved" but "this is what the
 * token can see and do" — which is the only thing the operator wants to know.
 *
 * The secret is never drawn: the server does not send it back (proxmox.go says
 * why), so an empty box with a "stored" hint means "leave it alone".
 */
export interface PxSettingsHost {
    id: string; name: string; url: string; token_id: string;
    insecure: boolean; enabled: boolean; has_secret: boolean;
}

export type PxHostStatus = {
    state: 'idle' | 'testing' | 'ok' | 'error';
    nodes?: number; guests?: number; power?: boolean; key?: string;
};

/**
 * The hypervisors, as a list.
 *
 * They were a card each, with every field on screen at once, which turned four
 * connections into a page nobody could see the end of. This is the shape the
 * user list already uses here: a row you can read at a glance, and a dialog for
 * the moment you actually want to type.
 */
type RowState = { dot: 'ok' | 'bad' | 'off' | 'idle'; note: string };

/** How a list of hosts stands: who does not answer, or that all of them do. Nothing is claimed while one is being asked. */
const hostsHead = (rows: Array<RowState & { name: string }>, asking: string, off: string): Pick<Head, 'note' | 'tone'> => {
    const bad = rows.filter(r => r.dot === 'bad');
    if (bad.length > 0) return { note: i18n.t('settings.not_responding', { names: bad.map(r => r.name).join(', ') }), tone: 'bad' };
    if (rows.every(r => r.dot === 'off')) return { note: off };
    return rows.some(r => r.dot === 'idle') ? { note: asking } : { note: t('settings.all_responding'), tone: 'ok' };
};

const hostRow = (name: string, s: RowState, kind: 'proxmox' | 'docker', index: number, afterTitleHtml = '', attrs = '') => rowHtml({
    title: name,
    afterTitleHtml,
    note: s.note,
    noteTone: s.dot === 'bad' ? 'bad' : undefined,
    leadHtml: dotHtml(s.dot),
    off: s.dot === 'off',
    attrs,
    ctlHtml: iconButton('edit', `edit-${kind}-host`, t('general.edit'), `data-index="${index}"`, name)
        + iconButton('remove', `delete-${kind}-host`, t('action.remove'), `data-index="${index}"`, name),
});

const proxmoxState = (h: PxSettingsHost, status: PxHostStatus | undefined): RowState =>
    !h.enabled ? { dot: 'off', note: t('settings.proxmox_off') }
        : status?.state === 'ok' ? { dot: 'ok', note: i18n.t('settings.proxmox_connected', { nodes: String(status.nodes ?? 0), guests: String(status.guests ?? 0) }) }
            : status?.state === 'error' ? { dot: 'bad', note: t(status.key || 'proxmox.connection_error') }
                : { dot: 'idle', note: status?.state === 'testing' ? t('settings.proxmox_testing') : h.url };

export const proxmoxTemplate = (
    px: { enabled: boolean; hosts: PxSettingsHost[] },
    loaded: boolean,
    failed: boolean,
    status: Record<string, PxHostStatus>,
) => {
    if (!loaded) return waitingPage('proxmox', t('widget.proxmox.name'), failed ? t('settings.proxmox_unavailable') : '');

    const rows = (px.hosts || []).map((h, i) => ({ name: h.name || t('widget.proxmox.name'), ...proxmoxState(h, status[h.id || String(i)]) }));

    return pageHtml({
        section: 'proxmox',
        title: rows.length > 0 ? i18n.t('settings.hypervisors_count', { count: String(rows.length) }) : t('widget.proxmox.name'),
        ...(rows.length > 0 ? hostsHead(rows, t('settings.proxmox_testing'), t('settings.proxmox_off')) : { note: t('settings.proxmox_none') }),
        actHtml: `<app-button variant="filled" data-action="add-proxmox-host">${t('settings.proxmox_add')}</app-button>`,
    }, rows.length > 0 ? box(t('widget.proxmox.name'), rows.map((r, i) => hostRow(r.name, r, 'proxmox', i)).join(''))
        : `<p class="set-about">${esc(t('settings.proxmox_desc'))}</p>`) + `

    <dialog id="proxmox-modal" class="dialog-base host-dialog" aria-labelledby="proxmox-modal-title">
        <div class="modal-header">
            <h3 class="modal-title" id="proxmox-modal-title">${i18n.t('settings.proxmox_add')}</h3>
            <button class="modal-close" data-action="close-modal" data-modal="proxmox-modal" aria-label="${i18n.t('general.close')}">
                <svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: currentColor;"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
            </button>
        </div>

        <input type="hidden" id="proxmox-edit-index" value="-1">

        <div class="settings-content__form-group">
            <div class="field-head"><label class="settings-content__label">${i18n.t('docker.host_name')}</label>${infoTip(i18n.t('settings.proxmox_name_desc'))}</div>
            <input type="text" id="proxmox-name" class="settings-content__input" spellcheck="false" placeholder="${esc(i18n.t('widget.proxmox.name'))}">
        </div>

        <div class="settings-content__form-group">
            <label class="settings-content__label">${i18n.t('settings.proxmox_url')}</label>
            <input type="text" id="proxmox-url" class="settings-content__input" spellcheck="false" placeholder="https://192.168.1.10:8006">
        </div>

        <div class="settings-content__form-group">
            <label class="settings-content__label">${i18n.t('settings.proxmox_token_id')}</label>
            <input type="text" id="proxmox-token-id" class="settings-content__input" spellcheck="false" placeholder="lastboard@pve!lastboard">
        </div>

        <div class="settings-content__form-group">
            <div class="field-head"><label class="settings-content__label">${i18n.t('settings.proxmox_secret')}</label>${infoTip(i18n.t('settings.proxmox_secret_desc'))}</div>
            <input type="password" id="proxmox-secret" class="settings-content__input" value="" spellcheck="false" autocomplete="new-password" placeholder="00000000-0000-0000-0000-000000000000">
        </div>

        <div class="settings-content__action-group">
            <div class="settings-content__action-row">
                <div class="settings-content__action-info">
                    <h3>${i18n.t('settings.proxmox_enabled')}${infoTip(i18n.t('settings.proxmox_enabled_desc'))}</h3>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" id="proxmox-enabled">
                    <span class="slider"></span>
                </label>
            </div>
            <div class="settings-content__action-row">
                <div class="settings-content__action-info">
                    <h3>${i18n.t('settings.proxmox_insecure')}${infoTip(i18n.t('settings.proxmox_insecure_desc'))}</h3>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" id="proxmox-insecure">
                    <span class="slider"></span>
                </label>
            </div>
        </div>

        <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 24px;">
            <app-button variant="primary" data-action="save-proxmox-host" id="proxmox-save">${i18n.t('general.save')}</app-button>
        </div>
    </dialog>
`;
};

/**
 * The Docker hosts of the account, as a list like the hypervisors above it.
 *
 * A widget only chooses among them, so this is the one place they are added,
 * renamed and switched off. A member can add only agents, which it reaches with
 * the agent's own token; the other kinds are the server's own position and the
 * administrator's.
 */
export type DockerRowStatus = {
    state: 'idle' | 'testing' | 'ok' | 'error';
    containers?: number; version?: string | null; key?: string;
};

const dockerTypeLabel = (type: string, engine?: string) =>
    (engine === 'podman' ? 'Podman · ' : '') + i18n.t(type === 'agent' ? 'docker.host_tag_agent' : `docker.host_type_${type}`);

const dockerState = (h: AccountDockerHost, status: DockerRowStatus | undefined): RowState =>
    !h.usable ? { dot: 'bad', note: t(unusableKey(h)) }
        : !h.enabled ? { dot: 'off', note: t('settings.docker_off') }
            : status?.state === 'ok' ? { dot: 'ok', note: i18n.t('settings.docker_connected', { containers: String(status.containers ?? 0) }) }
                : status?.state === 'error' ? { dot: 'bad', note: t(status.key || 'docker.connection_error') }
                    : {
                        dot: 'idle',
                        note: status?.state === 'testing' ? t('settings.docker_testing')
                            : `${dockerTypeLabel(h.type, h.engine)}${h.url ? ` · ${h.url}` : ''}`,
                    };

/** Which release the agent runs, where the person sees it: beside the name, amber when it is older than the page needs. */
const agentVersion = (h: AccountDockerHost, status: DockerRowStatus | undefined): string => {
    if (h.type !== 'agent' || status?.state !== 'ok' || !status.version) return '';
    const old = agentIsOld(status.version);
    return ` <span class="set-version${old ? ' set-version--old' : ''}" title="${esc(old ? t('settings.docker_agent_old') : i18n.t('settings.docker_agent_version', { version: status.version }))}">${esc(status.version)}</span>`;
};

export const dockerTemplate = (
    dk: { admin: boolean; hosts: AccountDockerHost[] },
    loaded: boolean,
    failed: boolean,
    status: Record<string, DockerRowStatus>,
) => {
    if (!loaded) return waitingPage('docker', t('widget.docker.name'), failed ? t('settings.docker_unavailable') : '');

    const hosts = dk.hosts || [];
    const rows = hosts.map(h => ({ name: h.name || t('widget.docker.name'), ...dockerState(h, status[h.id]) }));
    const about = [hosts.length > 0 ? '' : t('settings.docker_hosts_desc'), dk.admin ? '' : t('settings.docker_member_note')].filter(Boolean);

    return pageHtml({
        section: 'docker',
        title: rows.length > 0 ? i18n.t('settings.hosts_count', { count: String(rows.length) }) : t('widget.docker.name'),
        ...(rows.length > 0 ? hostsHead(rows, t('settings.docker_testing'), t('settings.docker_off')) : { note: t('settings.docker_none') }),
        actHtml: `<app-button variant="filled" data-action="add-docker-host">${t('docker.add_new_host')}</app-button>`,
    }, (rows.length > 0 ? box(t('widget.docker.name'), rows.map((r, i) =>
        hostRow(r.name, r, 'docker', i, agentVersion(hosts[i]!, status[hosts[i]!.id]), `data-docker-host="${esc(hosts[i]!.id)}"`)).join('')) : '')
        + about.map(x => `<p class="set-about">${esc(x)}</p>`).join('')) + `

    <dialog id="docker-modal" class="dialog-base host-dialog" aria-labelledby="docker-modal-title">
        <div class="modal-header">
            <h3 class="modal-title" id="docker-modal-title">${i18n.t('docker.add_new_host')}</h3>
            <button class="modal-close" data-action="close-modal" data-modal="docker-modal" aria-label="${i18n.t('general.close')}">
                <svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: currentColor;"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
            </button>
        </div>

        <input type="hidden" id="docker-edit-index" value="-1">

        <div class="settings-content__form-group">
            <label class="settings-content__label">${i18n.t('docker.host_name')}</label>
            <input type="text" id="docker-name" class="settings-content__input" spellcheck="false" placeholder="${esc(i18n.t('docker.host_name_placeholder'))}">
        </div>

        <p class="settings-content__text-dim" id="docker-locked-note" style="font-size: 12px; margin: 0 0 16px; display: none;">${i18n.t('docker.admin_only')}</p>

        <div id="docker-connection">
            <div class="settings-content__form-group settings-content__engine">
                <div class="settings-content__segmented-control" id="docker-engine" role="group" aria-label="${esc(i18n.t('docker.engine'))}">
                    <button type="button" class="settings-content__segment active" data-engine="docker" aria-pressed="true">Docker</button>
                    <button type="button" class="settings-content__segment" data-engine="podman" aria-pressed="false">Podman</button>
                </div>
            </div>

            <div class="settings-content__form-group">
                <label class="settings-content__label">${i18n.t('docker.host_type')}</label>
                <app-select id="docker-type" value="agent"></app-select>
            </div>

            <div class="settings-content__form-group" id="docker-url-row">
                <label class="settings-content__label">${i18n.t('docker.host_url')}</label>
                <input type="text" id="docker-url" class="settings-content__input" spellcheck="false" placeholder="192.168.1.100:9091">
            </div>

            <div class="settings-content__form-group" id="docker-socket-row">
                <label class="settings-content__label">${i18n.t('docker.socket_path')}</label>
                <input type="text" id="docker-socket" class="settings-content__input" spellcheck="false" autocomplete="off">
            </div>

            <p class="settings-content__text-dim" id="docker-hint" style="font-size: 12px; margin: -6px 0 16px;"></p>

            <p class="settings-content__text-dim" id="docker-agent-note" style="font-size: 12px; margin: -6px 0 16px; display: none;"></p>

            <div class="settings-content__form-group" id="docker-token-row">
                <div class="field-head"><label class="settings-content__label">${i18n.t('docker.host_token')}</label>${infoTip(i18n.t('settings.docker_token_desc'))}</div>
                <input type="password" id="docker-token" class="settings-content__input" value="" spellcheck="false" autocomplete="new-password" placeholder="${esc(i18n.t('docker.host_token_placeholder'))}" data-secret>
            </div>
        </div>

        <div class="settings-content__action-group">
            <div class="settings-content__action-row">
                <div class="settings-content__action-info">
                    <h3>${i18n.t('settings.docker_enabled')}${infoTip(i18n.t('settings.docker_enabled_desc'))}</h3>
                </div>
                <label class="toggle-switch">
                    <input type="checkbox" id="docker-enabled">
                    <span class="slider"></span>
                </label>
            </div>
        </div>

        <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 24px;">
            <app-button variant="primary" data-action="save-docker-host" id="docker-save">${i18n.t('general.save')}</app-button>
        </div>
    </dialog>
`;
};

/**
 * What a section of Data the account sees. The backup and its restore are the
 * whole server's, so they are the administrator's; storing icons and moving
 * boards are the account's own, each with its permission.
 */
export interface DataSections {
    backup: boolean;
    icons: boolean;
    transfer: boolean;
}

/** The icons of the account's bookmarks; `known` is whether the server has said yet. */
export interface IconsView {
    known: boolean;
    pending: number;
    local: number;
    storing: boolean;
}

/**
 * Data. Its head answers the one question the stored icons exist for, whether opening the board still asks somebody
 * else for a picture, and says it either way: silence would look the same as there being nothing of the kind.
 */
export const dataTemplate = (icons: IconsView = { known: false, pending: 0, local: 0, storing: false },
    show: DataSections = { backup: true, icons: true, transfer: true }) => {
    const outside = show.icons && icons.known && icons.pending > 0;
    return pageHtml({
        section: 'data',
        title: outside ? t('settings.data') : t('settings.data_home'),
        note: !show.icons ? '' : !icons.known ? t('general.loading')
            : outside ? i18n.t('settings.icons_pending', { count: String(icons.pending) }) : i18n.t('settings.icons_all_local', { count: String(icons.local) }),
        tone: outside ? 'warn' : show.icons && icons.known ? 'ok' : 'idle',
        actHtml: outside ? `<app-button variant="filled" data-action="localize-icons" ${icons.storing ? 'disabled' : ''}>${icons.storing ? t('settings.icons_storing') : t('action.store_icons')}</app-button>` : '',
    }, (show.backup ? box(t('settings.backup_full'), rowHtml({
        title: t('settings.export_db'),
        note: t('settings.backup_full_desc'),
        ctlHtml: `<app-button variant="${outside ? 'primary' : 'filled'}" data-action="download-backup">${t('action.make_backup')}</app-button>`,
    }) + rowHtml({
        title: t('settings.import_db'),
        note: t('settings.restore_overwrite_warn'),
        noteTone: 'bad',
        ctlHtml: `<input type="file" id="backup-upload" accept=".json" hidden data-change="restore-backup">
                <app-button data-action="click-file" data-file="backup-upload">${t('action.select_file')}</app-button>`,
    })) : '') + (show.transfer ? box(t('settings.import_export'), rowHtml({
        title: t('settings.export_native'),
        note: t('settings.export_desc'),
        ctlHtml: `<app-button data-action="export-native">${t('settings.export_native_btn')}</app-button>`,
    }) + rowHtml({
        title: t('settings.import_dashboards'),
        note: t('settings.import_desc'),
        ctlHtml: `<app-select id="import-format" value="native" aria-label="${esc(t('settings.import_dashboards'))}"></app-select>
                <input type="file" id="import-file" accept=".yaml,.yml" hidden data-change="import-file">
                <app-button data-action="click-file" data-file="import-file">${t('action.select_file')}</app-button>`,
    })) : ''));
};

/** What a reset takes with it: the database and the copies of it, which hold all of this. */
const WIPED = ['wipe.accounts', 'wipe.boards', 'wipe.settings', 'wipe.history', 'wipe.copies'];

export const advancedTemplate = () => pageHtml({
    section: 'advanced',
    title: t('settings.advanced'),
    note: t('settings.advanced_warn'),
    tone: 'warn',
}, box(t('settings.reset_box'), `<div class="set-wipe"><p>${esc(t('wipe.intro'))}</p><ul>${WIPED.map(k => `<li>${esc(t(k))}</li>`).join('')}</ul></div>${rowHtml({
    title: t('settings.factory_reset'),
    note: t('wipe.password'),
    ctlHtml: `<app-button class="is-red" data-action="factory-reset">${t('action.reset_system')}</app-button>`,
})}`));

/** The words and formats the About pieces take, from the translation singleton. */
export const aboutT: AboutT = (key, params) => i18n.t(key, params);
export const aboutFmt: AboutFmt = {
    num: n => i18n.formatNumber(n),
    date: seconds => i18n.formatDateTime(seconds * 1000, { dateStyle: 'medium' }),
    duration: seconds => i18n.formatDuration(seconds),
    span: seconds => i18n.formatDuration(seconds, 1),
};

/** The pages of the project, each with its drawing. Each opens in a tab of its own, so the board stays where it is. */
const ABOUT_LINKS = [
    ['https://git.codigosh.com/CodigoSH/Lastboard', 'settings.github', '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.6 4.5l-3.2 15"/>'],
    ['https://support.codigosh.com/codigosh/lastboard', 'action.support', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.6"/><path d="m5.7 5.7 3.7 3.7M14.6 14.6l3.7 3.7M18.3 5.7l-3.7 3.7M9.4 14.6l-3.7 3.7"/>'],
    ['https://opencollective.com/codigosh', 'action.donate', '<path d="M12 20.3 4.3 12.7a4.9 4.9 0 0 1 0-7 5 5 0 0 1 7 0l.7.7.7-.7a5 5 0 0 1 7 0 4.9 4.9 0 0 1 0 7z"/>'],
] as const;

export const aboutTemplate = (version: string, updateInfo: HeroInfo | null, isAdmin: boolean, betaUpdates: boolean, isCheckingUpdates: boolean,
    attention: AttentionItem[] = [], details: ServerDetails | null = null) => {
    const needs = beyondUpdate(attention, updateInfo);
    return `
    <div class="set-page">
        ${heroHtml(heroState(updateInfo, isAdmin, isCheckingUpdates), version, updateInfo, aboutT)}
        ${isAdmin ? `
        <div id="attention-host">${attentionCardHtml(needs, aboutT, aboutFmt)}</div>
        <div id="server-host">${serverBoxHtml(details, aboutT, aboutFmt)}</div>
        <div class="bento-card set-box">
            <h3 class="settings-content__title">${esc(i18n.t('settings.updates'))}</h3>
            <label class="set-row">
                <span class="set-row__text"><b>${esc(i18n.t('settings.beta_tester'))}</b><span>${esc(i18n.t('settings.beta_updates_desc'))}</span></span>
                <span class="toggle-switch">
                    <input type="checkbox" id="beta-updates-toggle-badge" data-change="beta-toggle" ${betaUpdates ? 'checked' : ''}>
                    <span class="slider"></span>
                </span>
            </label>
        </div>` : ''}
        <div class="about-links">${ABOUT_LINKS.map(([href, key, drawing]) => `<a href="${href}" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${drawing}</svg>${esc(i18n.t(key))}</a>`).join('')}</div>
    </div>
    ${isAdmin ? attentionDialogHtml(needs, aboutT, aboutFmt) + serverDialogHtml(details, aboutT, aboutFmt) : ''}
        `;
};
