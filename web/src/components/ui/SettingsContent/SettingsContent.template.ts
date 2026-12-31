import { sessionIsOnline, sessionsInOrder } from '../../../services/sessionsOrder';
import { attentionListHtml, attentionRowHtml, beyondUpdate, NOTHING_LISTED, heroHtml, heroState, serverInstallHtml, serverMachineHtml, serverRowHtml, type AttentionItem, type Fmt as AboutFmt, type HeroInfo, type ListState, type ServerDetails, type T as AboutT } from './aboutPanel.template';
import { agentIsOld } from '../../../services/dockerShared';
import { i18n } from '../../../services/i18n';
import { escapeHtml as esc, safeImageSrc } from '../../../services/escape';
import type { PushView } from '../../../services/pushClient';
import { unixToDate } from '../../../services/pushSupport';
import { type NotifyChannel } from '../../../services/notifyChannelList';
import { channelFormHtml, channelNote, channelsHead, channelsRowsHtml, channelTitle, pushChannelHtml } from './notifyChannels.template';
import { box, dotHtml, fieldHtml, footHtml, iconButton, padHtml, pageHtml, rowHtml, switchHtml, type Field, type Head } from './pageParts.template';
import type { Section } from './sectionIcons';
import { markHtml } from '../brand/brandMark';
import { providerOff, providerPage, providerRow, type ProviderView } from './providerPage.template';
import { ALERT_TEXT_FIELDS, ALERT_MARKERS } from './alertTexts';
import { isLockedHost, unusableKey, type AccountDockerHost } from '../../../services/dockerHostList';
import { roleOrLabel } from '../../../services/accountAccess';
import { MAX_LABEL, profileNote, userPageHtml, userPermsPageHtml, type UserDraft } from './userPage.template';
import type { Grants, ProfileName } from '../../../services/accountAccess';
import { SECRET_MASK } from '../../../services/secretField';
import { formatSecret, CODE_MAX_LENGTH } from '../../../services/twoFactor';
import { infoTip } from '../../../services/infoTip';
import { DEFAULT_AVATAR } from '../Avatar/Avatar.template';
import { userAgentLabel, type BrowserId, type OsId } from '../../../services/userAgentLabel';

const pwToggle = () => `<button type="button" class="pw-toggle" aria-label="${i18n.t('auth.toggle_password')}">
    <svg style="display:none" viewBox="0 0 24 24" fill="currentColor"><path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/></svg>
    <svg style="display:block" viewBox="0 0 24 24" fill="currentColor"><path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/></svg>
</button>`;
interface User {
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

/** What the menu calls each section, which is where the way back of its pages leads. */
const SECTION_NAME: Record<Section, string> = {
    account: 'settings.profile', theme: 'settings.appearance', personalization: 'settings.personalization',
    monitoring: 'settings.monitoring', notifications: 'settings.notifications', proxmox: 'widget.proxmox.name',
    docker: 'widget.docker.name', users: 'settings.users', data: 'settings.data', advanced: 'settings.advanced', about: 'settings.about',
};

/** A page inside a section: the head says what it is and how it stands, and has the way back. */
const innerPage = (section: Section, head: Omit<Head, 'section' | 'back'>, bodyHtml: string, back = t(SECTION_NAME[section])) =>
    pageHtml({ section, ...head, back: { label: t('general.back'), to: back } }, bodyHtml);

const say = (text: string) => `<p class="set-about">${esc(text)}</p>`;
const paragraph = (text: string) => `<p>${esc(text)}</p>`;
/** A password box with the button that shows it. */
const passwordField = (f: Field) => fieldHtml({ ...f, password: true, eyeHtml: pwToggle() });
/** One field and the button that saves it, on a line. */
const oneField = (form: string, fieldMarkup: string, buttonHtml: string, about: string) =>
    padHtml(`<div class="set-form" data-form="${form}">${fieldMarkup}${buttonHtml}</div>${paragraph(about)}`);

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

/** The browsers the account is signed in on, the one in use first. */
const sessionsPage = (view: SessionsView) => innerPage('account', {
    icon: 'sessions',
    title: t('sessions.title'),
    note: sessionsNote(view),
    tone: view.status === 'error' ? 'warn' : 'idle',
    actHtml: view.items.some(s => !s.current) ? `<app-button data-action="close-other-sessions">${esc(t('sessions.close_rest'))}</app-button>` : '',
}, view.items.length === 0 ? '' : box(t('push.devices'), sessionsInOrder(view.items).map(s => rowHtml({
    title: deviceName(s.user_agent),
    // The address keeps its own direction in a page read from right to left.
    note: `\u2066${s.ip || '—'}\u2069 · ${sessionIsOnline(s) ? t('sessions.online') : i18n.formatDateTime(s.last_seen, { dateStyle: 'medium', timeStyle: 'short' })}`,
    leadHtml: dotHtml(sessionIsOnline(s) ? 'ok' : 'idle'),
    ctlHtml: s.current ? `<em class="set-tag">${esc(t('sessions.this_device'))}</em>`
        : `<app-button data-action="close-session" data-session-id="${s.id}" aria-label="${esc(`${t('sessions.close')}: ${deviceName(s.user_agent)}`)}">${esc(t('sessions.close'))}</app-button>`,
})).join('')));

const sessionsNote = (view: SessionsView) => view.status === 'error' ? t('sessions.load_error')
    : view.status === 'ready' ? i18n.t('sessions.count', { count: String(view.items.length) }) : t('general.loading');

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

const passkeysNote = (view: PasskeysView) => view.status === 'error' ? t('passkey.load_error')
    : view.status === 'idle' ? t('general.loading')
        : view.items.length === 0 ? t('passkey.none') : i18n.t('passkey.count', { count: String(view.items.length) });

const passkeysPage = (view: PasskeysView) => {
    const date = (s: string) => i18n.formatDateTime(s, { dateStyle: 'medium' });
    return innerPage('account', {
        icon: 'passkeys',
        title: t('passkey.title'),
        note: passkeysNote(view),
        tone: view.status === 'error' ? 'bad' : 'idle',
        actHtml: view.status === 'error' ? `<app-button data-action="passkeys-retry">${esc(t('general.retry'))}</app-button>`
            : view.canAdd ? `<app-button variant="filled" data-action="passkey-add" aria-label="${esc(t('passkey.add'))}">${esc(t('general.add'))}</app-button>` : '',
    }, (view.items.length === 0 ? '' : box(t('push.devices'), view.items.map(p => rowHtml({
        title: p.name,
        note: [
            date(p.created_at) ? i18n.t('passkey.added', { date: date(p.created_at) }) : '',
            p.last_used_at ? i18n.t('passkey.last_used', { date: date(p.last_used_at) }) : t('passkey.never_used'),
        ].filter(Boolean).join(' · '),
        ctlHtml: iconButton('remove', 'passkey-remove', t('action.remove'), `data-passkey-id="${p.id}"`, p.name),
    })).join('')))
    + (view.status !== 'ready' ? '' : !view.canAdd ? say(t('passkey.need_https')) : view.items.length === 0 ? say(t('passkey.hint')) : ''));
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

const twoFactorNote = (v: TwoFactorView) => v.status === 'error' ? t('two_factor.load_error')
    : v.status === 'idle' ? t('general.loading') : t(v.enabled ? 'two_factor.on' : 'two_factor.off');

const twoFactorBody = (v: TwoFactorView): string => {
    if (v.step === 'setup') {
        return box(t('two_factor.turn_on'), padHtml(`<div class="two-factor" data-form="two-factor">
            <div class="two-factor__qr">${v.qr}</div>
            <div class="two-factor__steps">
                ${paragraph(t('two_factor.scan'))}
                <div class="two-factor__key"><code dir="ltr" aria-label="${esc(t('two_factor.setup_key'))}">${esc(formatSecret(v.secret))}</code>
                    <app-button data-action="tf-copy-key">${esc(t('two_factor.copy_key'))}</app-button></div>
                ${fieldHtml({
            id: 'tf-enable-code', label: t('two_factor.confirm_code'), placeholder: '123456',
            attrs: `inputmode="numeric" autocomplete="one-time-code" maxlength="${CODE_MAX_LENGTH}"`,
        })}
            </div></div>`) + footHtml(`<app-button variant="filled" data-action="tf-confirm">${esc(t('general.confirm'))}</app-button>`,
            `<app-button data-action="tf-cancel">${esc(t('general.cancel'))}</app-button>`));
    }
    if (v.step === 'codes') {
        return box(t('two_factor.recovery_codes'), padHtml(`${paragraph(t('two_factor.codes_warning'))}
            <ul class="two-factor__codes" dir="ltr">${v.codes.map(c => `<li>${esc(c)}</li>`).join('')}</ul>`)
            + footHtml(`<app-button variant="filled" data-action="tf-done">${esc(t('two_factor.done'))}</app-button>`,
                `<span class="set-foot__two"><app-button data-action="tf-copy-codes">${esc(t('two_factor.copy'))}</app-button>
                <app-button data-action="tf-download-codes">${esc(t('two_factor.download'))}</app-button></span>`));
    }
    if (v.status !== 'ready') return '';
    if (!v.enabled) return say(t('two_factor.off_hint'));
    return box(t('settings.access'), rowHtml({
        title: i18n.t('two_factor.recovery_left', { count: String(v.recoveryLeft) }),
        note: v.recoveryLeft <= 2 ? t('two_factor.recovery_low') : '',
        noteTone: 'bad',
        ctlHtml: `<app-button data-action="tf-new-codes">${esc(t('two_factor.new_codes'))}</app-button>`,
    }) + rowHtml({
        title: t('two_factor.turn_off'),
        note: t('two_factor.off_after'),
        ctlHtml: `<app-button class="is-red" data-action="tf-off">${esc(t('two_factor.turn_off'))}</app-button>`,
    }));
};

const twoFactorPage = (v: TwoFactorView) => innerPage('account', {
    icon: 'twoFactor',
    title: t('two_factor.title'),
    note: twoFactorNote(v),
    tone: v.status === 'error' ? 'warn' : v.status === 'ready' && v.enabled ? 'ok' : 'idle',
    actHtml: v.status === 'ready' && !v.enabled && v.step === 'state'
        ? `<app-button variant="filled" data-action="tf-start">${esc(t('two_factor.turn_on'))}</app-button>` : '',
}, twoFactorBody(v));

/**
 * The account's link to the sign-in provider. There is none to speak of until the server has named one:
 * `off` also while it has not answered, so the row does not come and go.
 */
export interface OidcView {
    status: 'off' | 'ready' | 'error';
    name: string;
    linked: boolean;
    email: string;
    linkedAt: string;
    lastUsedAt: string;
}

export const oidcOff: OidcView = { status: 'off', name: '', linked: false, email: '', linkedAt: '', lastUsedAt: '' };

const oidcNote = (v: OidcView) => v.status === 'error' ? t('oidc.load_error')
    : !v.linked ? t('oidc.not_connected')
        : v.email ? `${t('oidc.connected')} · ${v.email}` : t('oidc.connected');

const oidcBody = (v: OidcView): string => {
    if (v.status === 'error') return '';
    const name = v.name;
    const password = (hint: string) => padHtml(`<div class="set-fields set-fields--three">${passwordField({
        id: 'oidc-password', label: t('settings.current_password'), attrs: 'autocomplete="current-password"',
    })}</div>${paragraph(hint)}`);
    if (!v.linked) {
        return box(i18n.t('oidc.connect_title', { name }), `<div data-form="oidc">${password(i18n.t('oidc.connect_hint', { name }))}`
            + `${footHtml(`<app-button variant="filled" data-action="oidc-connect">${esc(i18n.t('oidc.continue', { name }))}</app-button>`)}</div>`);
    }
    const date = (s: string) => i18n.formatDateTime(s, { dateStyle: 'medium' });
    return box(i18n.t('oidc.account_title', { name }),
        (v.email ? rowHtml({ title: t('oidc.email'), note: v.email, icon: 'user' }) : '')
        + rowHtml({ title: t('oidc.linked_on'), note: date(v.linkedAt), icon: 'clock' })
        + rowHtml({ title: i18n.t('oidc.last_used', { name }), note: v.lastUsedAt ? date(v.lastUsedAt) : t('oidc.never_used'), icon: 'sessions' }))
        + box(t('oidc.disconnect'), password(i18n.t('oidc.disconnect_hint', { name }))
            + footHtml(`<app-button data-action="oidc-disconnect">${esc(t('oidc.disconnect'))}</app-button>`));
};

const oidcPage = (v: OidcView) => innerPage('account', {
    icon: 'provider',
    title: v.name,
    note: oidcNote(v),
    tone: v.status === 'error' ? 'bad' : v.linked ? 'ok' : 'idle',
    actHtml: v.status === 'error' ? `<app-button data-action="oidc-retry">${esc(t('general.retry'))}</app-button>` : '',
}, oidcBody(v));

const accountPages = (page: string, user: User, sessions: SessionsView, twoFactor: TwoFactorView, passkeys: PasskeysView, oidc: OidcView): string => {
    switch (page) {
        case 'user': return innerPage('account', { icon: 'user', title: t('auth.username'), note: user.username },
            box(t('settings.change_name'), oneField('username', fieldHtml({ id: 'username-input', label: t('auth.username'), value: user.username }),
                `<app-button variant="filled" data-action="update-username">${esc(t('settings.save_username'))}</app-button>`, t('settings.username_relogin_hint'))));
        case 'label': return innerPage('account', { icon: 'label', title: t('users.label'), note: user.label || t('users.label_none') },
            box(t('users.change_label'), oneField('label', fieldHtml({
                id: 'own-label-input', label: t('users.label'), value: user.label, placeholder: t('users.label_placeholder'), attrs: `maxlength="${MAX_LABEL}" autocomplete="off"`,
            }), `<app-button variant="filled" data-action="save-own-label">${esc(t('users.save_label'))}</app-button>`, t('users.label_own_hint'))));
        case 'pass': return innerPage('account', { icon: 'password', title: t('auth.password'), note: t('settings.password_state') },
            box(t('settings.change_password'), `<div data-form="password">${padHtml(`<div class="set-fields set-fields--three">
                ${passwordField({ id: 'current-password', label: t('settings.current_password'), attrs: 'autocomplete="current-password"' })}
                ${passwordField({ id: 'new-password', label: t('settings.new_password'), attrs: 'autocomplete="new-password"' })}
                ${passwordField({ id: 'confirm-password', label: t('settings.confirm_password'), attrs: 'autocomplete="new-password"' })}</div>
                ${paragraph(t('settings.password_relogin_hint'))}`)}${footHtml(`<app-button variant="filled" data-action="update-password">${esc(t('settings.change_password'))}</app-button>`)}</div>`));
        case 'oidc': return oidc.status === 'off' ? innerPage('account', { icon: 'provider', title: t('general.loading') }, '') : oidcPage(oidc);
        case 'two': return twoFactorPage(twoFactor);
        case 'keys': return passkeysPage(passkeys);
        default: return sessionsPage(sessions);
    }
};

export const accountTemplate = (user: User, sessions: SessionsView = { status: 'idle', items: [] }, twoFactor: TwoFactorView = twoFactorIdle,
    passkeys: PasskeysView = passkeysIdle, page = '', oidc: OidcView = oidcOff) => {
    if (page) return accountPages(page, user, sessions, twoFactor, passkeys, oidc);
    const name = user.username || t('settings.default_user');
    const own = roleOrLabel(user.label, roleText(user.role));
    return pageHtml({
        section: 'account',
        title: name,
        note: sessions.status === 'ready' ? `${own} · ${sessionsNote(sessions)}` : own,
        tone: 'ok',
        figureHtml: `<img class="set-head__photo" src="${safeImageSrc(user.avatar_url || '') || DEFAULT_AVATAR}" alt="">`,
        actHtml: `<input type="file" id="avatar-upload" hidden accept="image/*" data-change="avatar">
                <app-button data-action="click-file" data-file="avatar-upload">${t('action.change_image')}</app-button>`,
    }, box(t('users.step_account'), rowHtml({ title: t('auth.username'), note: name, icon: 'user', to: 'account/user' })
        + (user.is_admin ? rowHtml({ title: t('users.label'), note: user.label || t('users.label_none'), icon: 'label', to: 'account/label' }) : ''))
    + box(t('settings.access'), rowHtml({ title: t('auth.password'), note: t('settings.password_state'), icon: 'password', to: 'account/pass' })
        + (oidc.status === 'off' ? '' : rowHtml({
            title: oidc.name || t('oidc.provider'), note: oidcNote(oidc), icon: 'provider', to: 'account/oidc',
            noteTone: oidc.status === 'error' ? 'bad' : oidc.linked ? 'ok' : undefined,
        }))
        + rowHtml({
            title: t('two_factor.title'),
            note: twoFactor.status === 'ready' && twoFactor.enabled
                ? `${t('two_factor.on')} · ${i18n.t('two_factor.recovery_left', { count: String(twoFactor.recoveryLeft) })}` : twoFactorNote(twoFactor),
            noteTone: twoFactor.status !== 'ready' || !twoFactor.enabled ? undefined : twoFactor.recoveryLeft <= 2 ? 'bad' : 'ok',
            icon: 'twoFactor', to: 'account/two',
        })
        + rowHtml({ title: t('passkey.title'), note: passkeysNote(passkeys), noteTone: passkeys.status === 'error' ? 'bad' : undefined, icon: 'passkeys', to: 'account/keys' })
        + rowHtml({ title: t('sessions.title'), note: sessionsNote(sessions), icon: 'sessions', to: 'account/ses' })));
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
export const themeTemplate = (prefs: Prefs, page = '') => {
    const theme: ThemeName = prefs.theme === 'light' || prefs.theme === 'system' ? prefs.theme : 'dark';
    const accent = accentName(prefs.accent_color);
    const own = accent ? '' : prefs.accent_color;
    const background = safeImageSrc(prefs.dashboard_background || '');
    const picture = background ? t('settings.background_set') : t('settings.background_none');
    if (page) {
        return innerPage('theme', {
            icon: 'picture', title: t('settings.dashboard_background'), note: picture,
            actHtml: `<input type="file" id="background-upload" hidden accept="image/*" data-change="background">
                <app-button variant="filled" data-action="click-file" data-file="background-upload">${esc(t(background ? 'action.change_image' : 'action.choose_image'))}</app-button>`,
        }, background ? box(t('settings.image'), padHtml(`<img class="set-shot" src="${background}" alt="">`)
            + footHtml('', `<app-button class="is-red" data-action="remove-background">${esc(t('settings.remove_background'))}</app-button>`))
            : say(t('settings.background_hint')));
    }
    const accentText = accent ? t(`accent.${accent}`) : own.toUpperCase();
    return pageHtml({
        section: 'theme',
        title: `${t('settings.theme')}: ${t(THEME_LABEL[theme])}`,
        note: `${t('settings.studio_accent')}: ${accentText}`,
        tone: 'accent',
    }, box(t('settings.theme'), `<div class="theme-picks" role="group" aria-label="${esc(t('settings.theme'))}">${(['light', 'dark', 'system'] as const).map(x => themeChoice(x, theme)).join('')}
            </div>`)
    + box(t('settings.colour_background'), rowHtml({
        title: t('settings.studio_accent'), note: accentText, icon: 'accent',
        ctlHtml: `<div class="accents" role="group" aria-label="${esc(t('settings.studio_accent'))}">
                ${Object.entries(ACCENTS).map(([name, colour]) => `
                <button type="button" class="settings-content__color-swatch ${accent === name ? 'settings-content__color-swatch--active' : ''}"
                        style="background-color: ${colour}" aria-pressed="${accent === name}" title="${esc(t(`accent.${name}`))}"
                        aria-label="${esc(t(`accent.${name}`))}" data-action="set-accent" data-color="${name}"></button>`).join('')}
                <div class="settings-content__color-swatch settings-content__color-swatch--custom ${own ? 'settings-content__color-swatch--active' : ''}"
                     ${own ? `style="background-color: ${esc(own)}"` : ''} title="${esc(t('widget.look.other_colour'))}">
                     <app-color-picker class="settings-content__swatch-picker" trigger-opacity="0" value="${esc(own || ACCENTS[accent!]!)}"
                            aria-label="${esc(t('widget.look.other_colour'))}" data-change="accent-picker"></app-color-picker>
                </div>
            </div>`,
    }) + rowHtml({ title: t('settings.dashboard_background'), note: picture, icon: 'picture', to: 'theme/bg' })));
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

/** What the head of Personalization says: the language, the units and how many columns. */
const personalizationNote = (prefs: Prefs, columns: number): string => [
    i18n.getAvailableLocales().find(l => l.code === prefs.language)?.name ?? '',
    t(prefs.unit_system === 'imperial' ? 'settings.unit_imperial' : 'settings.unit_metric'),
    `${t('settings.grid_columns')}: ${columns}`,
].filter(Boolean).join(' · ');

export const personalizationTemplate = (prefs: Prefs, page = '') => {
    const logo = safeImageSrc(prefs.project_logo || '');
    const name = prefs.project_name || 'Lastboard';
    const columns = `${t('settings.grid_columns')}: ${boardColumns(prefs.grid_columns)}`;
    if (page === 'name') {
        return innerPage('personalization', { icon: 'name', title: t('settings.panel_name'), note: name },
            box(t('settings.change_name'), oneField('panel-name', fieldHtml({ id: 'project-name-input', label: t('settings.panel_name'), value: name, placeholder: t('app.title') }),
                `<app-button variant="filled" data-action="save-panel-name">${esc(t('settings.save_username'))}</app-button>`, t('settings.panel_name_desc'))));
    }
    if (page) {
        return innerPage('personalization', { icon: 'columns', title: t('settings.grid_layout'), note: columns },
            box(t('settings.grid_columns'), `<div class="set-box__in">${gridControl(prefs.grid_columns)}
                ${paragraph(t('settings.density_desc'))}</div>`));
    }
    return pageHtml({
        section: 'personalization',
        title: name,
        note: personalizationNote(prefs, boardColumns(prefs.grid_columns)),
        // Without a logo of its own the panel wears the mark, which brings its own corners.
        figureHtml: logo ? `<img class="set-head__logo" src="${logo}" alt="">` : markHtml(),
        actHtml: `<app-button data-action="open-logo-picker">${t('action.change_logo')}</app-button>
                ${logo ? iconButton('remove', 'remove-logo', t('action.remove'), '', t('settings.project_logo')) : ''}`,
    }, box(t('settings.panel'), rowHtml({ title: t('settings.panel_name'), note: name, icon: 'name', to: 'personalization/name' })
        + rowHtml({ title: t('settings.language'), icon: 'language', ctlHtml: `<app-select id="language-select" value="${esc(prefs.language)}"></app-select>` })
        + rowHtml({ title: t('settings.unit_system'), icon: 'units', ctlHtml: `<app-select id="unit-system-select" value="${esc(prefs.unit_system || 'metric')}"></app-select>` }))
    + box(t('settings.board'), rowHtml({ title: t('settings.grid_layout'), note: columns, icon: 'columns', to: 'personalization/grid' })));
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
    `<app-avatar class="set-avatar" src="${safeImageSrc(picture || '')}" alt="${esc(username)}"></app-avatar>`;

/** The page of an account that is open, its fields as they are typed and its permissions as they are chosen. */
export interface UserForm {
    user: UserRow | null;
    draft: UserDraft;
    profile: ProfileName;
    grants: Grants;
    perms: boolean;
}

const profileText = (u: UserRow) => isAdminRole(u.role) || !u.profile ? roleText(u.role) : t(`users.profile.${u.profile}`);

const userPage = ({ user, draft, profile, grants, perms }: UserForm) => {
    const title = user?.username ?? t('action.add_user');
    if (perms) return innerPage('users', { icon: 'permissions', title: t('users.permissions'), note: profileNote(t, profile) }, userPermsPageHtml(t, grants), title);
    return innerPage('users', user ? { title, note: profileText(user), figureHtml: `<img class="set-head__photo" src="${safeImageSrc(user.avatar_url || '') || DEFAULT_AVATAR}" alt="">` }
        : { title, icon: 'user' }, userPageHtml(t, {
        path: `users/${user?.id ?? 'new'}`, isNew: !user, isAdmin: isAdminRole(user?.role), twoFactor: !!user?.two_factor, draft, profile,
    }, pwToggle()));
};

/** The server lists everyone but whoever asks, so the account that is looking is put first here. */
export const usersTemplate = (users: UserRow[], me: User, status: UsersStatus = 'ready', form: UserForm | null = null) => {
    if (form) return userPage(form);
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
        actHtml: `<app-button variant="filled" data-to="users/new">${t('action.add_user')}</app-button>`,
    }, !ready ? '' : box(t('settings.users'), rowHtml({
        title: me.username || '',
        afterTitleHtml: tag(t('users.you')),
        note: roleOrLabel(me.label, roleText(me.role)),
        leadHtml: userAvatar(me.username || '', me.avatar_url),
        to: 'account',
    }) + users.map(u => rowHtml({
        title: u.username,
        afterTitleHtml: (u.label ? tag(u.label) : '') + (u.two_factor ? tag(t('two_factor.tag')) : ''),
        note: profileText(u),
        leadHtml: userAvatar(u.username, u.avatar_url),
        to: `users/${u.id}`,
    })).join('')));
};

/**
 * The wording of the alerts: four texts an account may write for itself. Empty means the translated
 * default, which the field shows as its placeholder so there is always something to start from.
 */
const alertTextsNote = (texts: Record<string, unknown>) =>
    t(ALERT_TEXT_FIELDS.some(f => String(texts[f.key] ?? '') !== '') ? 'settings.alert_texts_own' : 'settings.alert_texts_default');

const alertTextsPage = (texts: Record<string, unknown>) => innerPage('notifications', {
    icon: 'text', title: t('settings.alert_texts'), note: alertTextsNote(texts),
    actHtml: `<app-button data-action="alert-texts-reset">${esc(t('settings.alert_texts_reset'))}</app-button>`,
}, box(t('settings.your_texts'), padHtml(`<div class="set-fields">${ALERT_TEXT_FIELDS.map(f => fieldHtml({
    id: f.key, label: t(f.label), value: String(texts[f.key] ?? ''), placeholder: t(f.fallback),
    attrs: `data-change="alert-text" data-text-key="${f.key}" maxlength="200" autocomplete="off"`,
})).join('')}</div>${paragraph(t('settings.alert_texts_desc'))}
                <p>${esc(t('settings.alert_texts_markers'))} ${ALERT_MARKERS.map(m => `<code>{${m}}</code>`).join(' ')}</p>`)));

const certificateNote = (v: NotificationsView) => i18n.t('settings.cert_warn_note', { count: String(v.certWarnDays) });

/** How early a certificate is warned of. Which channels carry the warning is each channel's own switch. */
const certificatePage = (v: NotificationsView) => {
    const days = t('settings.days_ahead');
    return innerPage('notifications', { icon: 'certificate', title: t('settings.cert_warn'), note: certificateNote(v) },
        box(t('settings.alerts'), rowHtml({
            title: days,
            note: t('settings.cert_warn_days_desc'),
            ctlHtml: `<div class="stepper" role="group" aria-label="${esc(days)}">
                            <button type="button" class="stepper__b" data-action="cert-days-down" aria-label="${esc(days)} −1">−</button>
                            <input type="number" id="cert-warn-days" class="stepper__n" min="1" max="90" step="1" inputmode="numeric" data-change="cert-days" value="${v.certWarnDays}" aria-label="${esc(days)}">
                            <button type="button" class="stepper__b" data-action="cert-days-up" aria-label="${esc(days)} +1">+</button>
                        </div>`,
        })));
};

/**
 * The Push channel: which devices of this account get an alert as a notification, and whether this
 * browser is one of them. Nothing is asked of the browser until the button is pressed.
 *
 * The privacy note is always shown here, ahead of the button: a notification goes through the
 * maker's push service (Google, Apple, Mozilla or Microsoft), which cannot read it but learns that a
 * device was notified. Saying so after the fact would not be saying it.
 */
const pushDevices = (push: PushView | undefined) => {
    const p = push ?? { support: 'unsupported' as const, devices: [], thisDevice: null, busy: false };
    const here = p.devices.find(d => d.id === p.thisDevice);
    const refused = p.support === 'needs-install' ? 'push.needs_install'
        : p.support === 'unsupported' ? 'push.unsupported'
            : p.support === 'denied' && p.thisDevice === null ? 'push.denied' : '';
    const busy = p.busy ? 'disabled' : '';
    const delivered = (d: PushView['devices'][number]) => d.last_ok_at
        ? i18n.t('push.last_delivered', { date: i18n.formatDateTime(unixToDate(d.last_ok_at), { dateStyle: 'medium', timeStyle: 'short' }) }) : t('push.never_delivered');
    return box(t('push.devices'), rowHtml({
        title: here?.label ?? t('push.this_device'),
        afterTitleHtml: here ? `<em class="set-tag">${esc(t('push.this_device'))}</em>` : '',
        note: here ? delivered(here) : refused ? t(refused) : t(p.thisDevice !== null ? 'push.this_device_on' : 'push.this_device_off'),
        ctlHtml: p.thisDevice !== null ? `<app-button data-action="push-disable" ${busy}>${esc(t('push.disable'))}</app-button>`
            : refused ? '' : `<app-button variant="filled" data-action="push-enable" ${busy}>${esc(t('push.enable'))}</app-button>`,
    }) + p.devices.filter(d => d.id !== p.thisDevice).map(d => rowHtml({
        title: d.label,
        note: delivered(d),
        ctlHtml: iconButton('remove', 'push-remove', t('action.remove'), `data-push-id="${d.id}" ${busy}`, d.label),
    })).join('')) + say(t('push.desc')) + say(t('push.privacy'));
};

/** A page whose settings the server has not given yet, or could not: its head says so and nothing else is drawn. */
const waitingPage = (section: Section, title: string, failure: string, page = '') => {
    const head = { title, note: failure || t('general.loading'), tone: failure ? 'warn' as const : 'idle' as const };
    return page ? innerPage(section, head, '') : pageHtml({ section, ...head });
};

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
}, loaded: boolean, failed: boolean, services: ServicesView = servicesIdle, page = '') => {
    // Until the server has answered there is nothing true to draw: a switch flipped over a guess would save the
    // guess over the real configuration.
    if (!loaded) return waitingPage('monitoring', t('settings.monitoring'), failed ? t('settings.monitoring_unavailable') : '', page);
    if (page) {
        return innerPage('monitoring', { icon: 'erase', title: t('monitor.clear_all'), note: t('general.no_undo'), tone: 'warn' },
            box(t('proxmoxpage.history'), padHtml(paragraph(t('settings.monitoring_clear_desc')))
                + footHtml(`<app-button class="is-red" data-action="clear-monitor-data">${esc(t('monitor.clear_data'))}</app-button>`)));
    }
    const on24 = monitoring.mode === 'background';
    return pageHtml({
        section: 'monitoring',
        ...monitoringHead(on24, services),
        actHtml: `<app-button data-action="view-status">${t('settings.view_status')}</app-button>`,
    }, box(t('settings.watching'), rowHtml({
        title: t('settings.monitoring_mode'),
        note: t('settings.monitoring_mode_desc'),
        icon: 'pulse',
        ctlHtml: switchHtml('monitoring-toggle', on24, t('settings.monitoring_mode'), 'id="monitoring-toggle"'),
    }) + (on24 ? rowHtml({
        title: t('settings.monitoring_interval'),
        icon: 'clock',
        ctlHtml: `<app-select id="monitoring-interval" value="${monitoring.interval_sec}"></app-select>`,
    }) : '')) + box(t('proxmoxpage.history'), rowHtml({ title: t('monitor.clear_all'), note: t('settings.history_all'), icon: 'erase', to: 'monitoring/clear' })));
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
    push: PushView | undefined;
    /** The account's own wording. */
    texts: Record<string, unknown>;
    /** Only the administrator can update the server, so only they are offered the notice of a new version. */
    admin: boolean;
}

/** Where alerts go: the channels, each on its own switch and with a page of its own, and what they all share. */
export const notificationsTemplate = (v: NotificationsView, page = '') => {
    if (!v.loaded) return waitingPage('notifications', t('settings.notifications'), v.failed ? t('settings.monitoring_unavailable') : '', page);
    const words = (key: string, params?: Record<string, string>) => i18n.t(key, params);
    const ctx = {
        devices: v.push ? v.push.devices.length : null,
        when: (s: number) => i18n.formatAgo(s * 1000),
    };
    if (page === 'cert') return certificatePage(v);
    if (page === 'texts') return alertTextsPage(v.texts);
    if (page) {
        const c = v.channels.find(x => x.id === page) ?? null;
        const note = c ? channelNote(c, words, ctx) : null;
        return innerPage('notifications', {
            icon: c?.type === 'push' ? 'phone' : 'text',
            title: c ? channelTitle(c, words) : t('notify.add'),
            note: note?.text,
            tone: note?.tone === 'up' ? 'ok' : note?.tone === 'bad' ? 'bad' : 'idle',
            actHtml: `<app-button data-action="test-channel">${esc(t('settings.notify_test_btn'))}</app-button>`,
        }, c?.type === 'push' ? pushChannelHtml(c, pushDevices(v.push), v.admin, words) : channelFormHtml(c, v.admin, words));
    }
    const view = { channels: v.channels, max: v.max, monitoringOn: v.monitoringOn };
    return pageHtml({ section: 'notifications', ...channelsHead(view, words, ctx) },
        (v.channels.length > 0 || !v.monitoringOn ? box(t('settings.channels'), channelsRowsHtml(view, words, ctx)) : say(t('notify.desc')))
        + (v.channels.length > 0 ? box(t('settings.alerts'), rowHtml({
            title: t('settings.fail_threshold'),
            note: t('settings.fail_threshold_desc'),
            icon: 'failures',
            ctlHtml: `<app-select class="is-short" id="fail-threshold" value="${v.failThreshold}"></app-select>`,
        }) + rowHtml({
            title: t('settings.cert_warn'), note: certificateNote(v), icon: 'certificate', to: 'notifications/cert',
        }) + rowHtml({ title: t('settings.alert_texts'), note: alertTextsNote(v.texts), icon: 'text', to: 'notifications/texts' })) : ''));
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

type RowState = { dot: 'ok' | 'bad' | 'off' | 'idle'; note: string };

/** How a list of hosts stands: who does not answer, or that all of them do. Nothing is claimed while one is being asked. */
const hostsHead = (rows: Array<RowState & { name: string }>, asking: string, off: string): Pick<Head, 'note' | 'tone'> => {
    const bad = rows.filter(r => r.dot === 'bad');
    if (bad.length > 0) return { note: i18n.t('settings.not_responding', { names: bad.map(r => r.name).join(', ') }), tone: 'bad' };
    if (rows.every(r => r.dot === 'off')) return { note: off };
    return rows.some(r => r.dot === 'idle') ? { note: asking } : { note: t('settings.all_responding'), tone: 'ok' };
};

const hostRow = (name: string, s: RowState, to: string, afterTitleHtml = '', attrs = '') => rowHtml({
    title: name,
    afterTitleHtml,
    note: s.note,
    noteTone: s.dot === 'bad' ? 'bad' : undefined,
    leadHtml: dotHtml(s.dot),
    off: s.dot === 'off',
    attrs,
    to,
});

/** The page a host is reached by: its id, or its place in the list while it has none. */
export const hostPage = (h: { id: string }, index: number): string => h.id || String(index);

/** The head and the end of the page of a host, the same for both kinds. */
const hostHead = (row: (RowState & { name: string }) | undefined, add: string): Pick<Head, 'icon' | 'title' | 'note' | 'tone'> =>
    row ? { icon: 'server', title: row.name, note: row.note, tone: row.dot === 'ok' || row.dot === 'bad' ? row.dot : 'idle' } : { icon: 'server', title: add };

const hostFoot = (kind: 'proxmox' | 'docker', isNew: boolean) => footHtml(
    `<app-button variant="filled" data-action="save-${kind}-host">${esc(t(isNew ? 'settings.proxmox_save' : 'general.save'))}</app-button>`,
    isNew ? '' : `<app-button class="is-red" data-action="delete-${kind}-host">${esc(t('general.delete'))}</app-button>`);

/** A host turned off is kept and no widget shows it. */
const hostSwitch = (id: string, on: boolean) => rowHtml({
    title: t('settings.docker_enabled'), note: t('settings.docker_enabled_desc'), ctlHtml: switchHtml('host-enabled', on, t('settings.docker_enabled'), `id="${id}"`),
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
    page = '',
) => {
    if (!loaded) return waitingPage('proxmox', t('widget.proxmox.name'), failed ? t('settings.proxmox_unavailable') : '', page);

    const hosts = px.hosts || [];
    const rows = hosts.map((h, i) => ({ name: h.name || t('widget.proxmox.name'), ...proxmoxState(h, status[h.id || String(i)]) }));

    if (page) {
        const index = hosts.findIndex((x, i) => hostPage(x, i) === page);
        const h = hosts[index];
        return innerPage('proxmox', hostHead(rows[index], t('settings.proxmox_add')), `<div data-form="proxmox/${esc(page)}">${box(t('widget.service.tab_connection'), padHtml(`<div class="set-fields">
            ${fieldHtml({ id: 'proxmox-name', label: t('docker.host_name'), value: h?.name, placeholder: t('widget.proxmox.name'), tipHtml: infoTip(t('settings.proxmox_name_desc')) })}
            ${fieldHtml({ id: 'proxmox-url', label: t('settings.proxmox_url'), value: h?.url, placeholder: 'https://192.168.1.10:8006', tipHtml: infoTip(t('settings.proxmox_url_desc')) })}
            ${fieldHtml({ id: 'proxmox-token-id', label: t('settings.proxmox_token_id'), value: h?.token_id, placeholder: 'lastboard@pve!lastboard', tipHtml: infoTip(t('settings.proxmox_token_id_desc')) })}
            ${fieldHtml({
            // Dots when one is stored: the operator sees that it is there and never what it is.
            id: 'proxmox-secret', label: t('settings.proxmox_secret'), password: true, value: h?.has_secret ? SECRET_MASK : '',
            placeholder: '00000000-0000-0000-0000-000000000000', tipHtml: infoTip(t('settings.proxmox_secret_desc')), attrs: 'autocomplete="new-password"',
        })}</div>`)
            + hostSwitch('proxmox-enabled', h ? h.enabled : true)
            + rowHtml({
                title: t('settings.proxmox_insecure'), note: t('settings.proxmox_insecure_desc'),
                ctlHtml: switchHtml('host-insecure', h ? h.insecure : true, t('settings.proxmox_insecure'), 'id="proxmox-insecure"'),
            }) + hostFoot('proxmox', !h))}</div>`);
    }

    return pageHtml({
        section: 'proxmox',
        title: rows.length > 0 ? i18n.t('settings.hypervisors_count', { count: String(rows.length) }) : t('widget.proxmox.name'),
        ...(rows.length > 0 ? hostsHead(rows, t('settings.proxmox_testing'), t('settings.proxmox_off')) : { note: t('settings.proxmox_none') }),
        actHtml: `<app-button variant="filled" data-to="proxmox/new">${esc(t('settings.proxmox_add'))}</app-button>`,
    }, rows.length > 0 ? box(t('widget.proxmox.name'), rows.map((r, i) => hostRow(r.name, r, `proxmox/${hostPage(hosts[i]!, i)}`)).join(''))
        : say(t('settings.proxmox_desc')));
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

/**
 * The connection of a Docker host. Which fields show follows the engine and the kind, and is set once drawn. A host
 * the account cannot use any more has none: it can be renamed, turned off or removed, never pointed anywhere.
 */
const dockerFields = (h: AccountDockerHost | undefined): string => {
    const locked = !!h && isLockedHost(h);
    const podman = h?.engine === 'podman';
    const engine = (id: 'docker' | 'podman', name: string, on: boolean) =>
        `<button type="button" class="settings-content__segment${on ? ' active' : ''}" data-engine="${id}" aria-pressed="${on}">${name}</button>`;
    return padHtml(`${locked ? '' : `<div class="settings-content__segmented-control set-engine" id="docker-engine" role="group" aria-label="${esc(t('docker.engine'))}">
                ${engine('docker', 'Docker', !podman)}${engine('podman', 'Podman', podman)}</div>`}
            <div class="set-fields">
            ${fieldHtml({ id: 'docker-name', label: t('docker.host_name'), value: h?.name, placeholder: t('docker.host_name_placeholder') })}
            ${locked ? '' : `<div class="set-field"><div class="set-field__head"><label class="settings-content__label">${esc(t('docker.host_type'))}</label></div>
                <app-select id="docker-type" value="${esc(h?.type ?? 'agent')}"></app-select></div>
            ${fieldHtml({ id: 'docker-url', boxId: 'docker-url-row', label: t('docker.host_url'), value: h?.url, placeholder: '192.168.1.100:9091' })}
            ${fieldHtml({ id: 'docker-socket', boxId: 'docker-socket-row', label: t('docker.socket_path'), value: h?.type === 'local' ? h.url : '' })}
            ${fieldHtml({
        id: 'docker-token', boxId: 'docker-token-row', label: t('docker.host_token'), password: true, value: h?.has_token ? SECRET_MASK : '',
        placeholder: t('docker.host_token_placeholder'), tipHtml: infoTip(t('settings.docker_token_desc')), attrs: 'autocomplete="new-password" data-secret',
    })}`}</div>
            ${locked ? paragraph(t('docker.admin_only')) : '<p id="docker-hint"></p><p id="docker-agent-note" hidden></p>'}`);
};

export const dockerTemplate = (
    dk: { admin: boolean; hosts: AccountDockerHost[] },
    loaded: boolean,
    failed: boolean,
    status: Record<string, DockerRowStatus>,
    page = '',
) => {
    if (!loaded) return waitingPage('docker', t('widget.docker.name'), failed ? t('settings.docker_unavailable') : '', page);

    const hosts = dk.hosts || [];
    const rows = hosts.map(h => ({ name: h.name || t('widget.docker.name'), ...dockerState(h, status[h.id]) }));
    if (page) {
        const index = hosts.findIndex((x, i) => hostPage(x, i) === page);
        const h = hosts[index];
        return innerPage('docker', hostHead(rows[index], t('docker.add_new_host')), `<div class="set-page" data-form="docker/${esc(page)}">${box(t('widget.service.tab_connection'), dockerFields(h)
            + hostSwitch('docker-enabled', h ? h.enabled : true) + hostFoot('docker', !h))}</div>`);
    }

    const about = [hosts.length > 0 ? '' : t('settings.docker_hosts_desc'), dk.admin ? '' : t('settings.docker_member_note')].filter(Boolean);

    return pageHtml({
        section: 'docker',
        title: rows.length > 0 ? i18n.t('settings.hosts_count', { count: String(rows.length) }) : t('widget.docker.name'),
        ...(rows.length > 0 ? hostsHead(rows, t('settings.docker_testing'), t('settings.docker_off')) : { note: t('settings.docker_none') }),
        actHtml: `<app-button variant="filled" data-to="docker/new">${t('docker.add_new_host')}</app-button>`,
    }, (rows.length > 0 ? box(t('widget.docker.name'), rows.map((r, i) =>
        hostRow(r.name, r, `docker/${hostPage(hosts[i]!, i)}`, agentVersion(hosts[i]!, status[hosts[i]!.id]), `data-docker-host="${esc(hosts[i]!.id)}"`)).join('')) : '')
        + about.map(say).join(''));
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
    reset: boolean;
}

/** The icons of the account's bookmarks; `known` is whether the server has said yet. */
export interface IconsView {
    known: boolean;
    pending: number;
    local: number;
    storing: boolean;
}

const dataPage = (page: string) => {
    const act = (action: string, key: string, attrs = '') => `<app-button variant="filled" data-action="${action}"${attrs}>${esc(t(key))}</app-button>`;
    switch (page) {
        case 'save': return innerPage('data', { icon: 'save', title: t('settings.export_db'), note: t('settings.backup_what'), actHtml: act('download-backup', 'action.make_backup') },
            box(t('settings.what_is_saved'), padHtml(paragraph(t('settings.backup_full_desc')) + paragraph(t('settings.backup_protect')))));
        case 'restore': return innerPage('data', {
            icon: 'restore', title: t('general.restore'), note: t('settings.restore_overwrite_warn'), tone: 'warn',
            actHtml: `<input type="file" id="backup-upload" accept=".json" hidden data-change="restore-backup">${act('click-file', 'action.select_file', ' data-file="backup-upload"')}`,
        }, box(t('settings.before_going_on'), padHtml(paragraph(t('settings.restore_page')) + paragraph(t('settings.restore_asks')))));
        case 'export': return innerPage('data', { icon: 'exportOut', title: t('settings.export_native'), note: t('settings.export_what'), actHtml: act('export-native', 'settings.export_native_btn') },
            box(t('settings.what_is_saved'), padHtml(paragraph(t('settings.export_desc')))));
        default: return innerPage('data', { icon: 'importIn', title: t('settings.import_dashboards'), note: t('settings.import_what') },
            box(t('settings.file'), rowHtml({
                title: t('settings.format'),
                note: t('settings.import_desc'),
                ctlHtml: `<app-select id="import-format" value="native" aria-label="${esc(t('settings.format'))}"></app-select>`,
            }) + footHtml(`<input type="file" id="import-file" accept=".yaml,.yml" hidden data-change="import-file">${act('click-file', 'action.select_file', ' data-file="import-file"')}`)));
    }
};

/**
 * Data. Its head answers the one question the stored icons exist for, whether opening the board still asks somebody
 * else for a picture, and says it either way: silence would look the same as there being nothing of the kind.
 */
export const dataTemplate = (icons: IconsView = { known: false, pending: 0, local: 0, storing: false },
    show: DataSections = { backup: true, icons: true, transfer: true, reset: true }, page = '') => {
    if (page) return page === 'reset' ? resetPage() : dataPage(page);
    const outside = show.icons && icons.known && icons.pending > 0;
    return pageHtml({
        section: 'data',
        title: outside ? t('settings.data') : t('settings.data_home'),
        note: !show.icons ? '' : !icons.known ? t('general.loading')
            : outside ? i18n.t('settings.icons_pending', { count: String(icons.pending) }) : i18n.t('settings.icons_all_local', { count: String(icons.local) }),
        tone: outside ? 'warn' : show.icons && icons.known ? 'ok' : 'idle',
        actHtml: outside ? `<app-button variant="filled" data-action="localize-icons" ${icons.storing ? 'disabled' : ''}>${icons.storing ? t('settings.icons_storing') : t('action.store_icons')}</app-button>` : '',
    }, (show.backup ? box(t('settings.backup_full'), rowHtml({ title: t('settings.export_db'), note: t('settings.backup_what'), icon: 'save', to: 'data/save' })
        + rowHtml({ title: t('general.restore'), note: t('settings.restore_what'), icon: 'restore', to: 'data/restore' })) : '')
    + (show.transfer ? box(t('settings.import_export'), rowHtml({ title: t('settings.export_native'), note: t('settings.export_what'), icon: 'exportOut', to: 'data/export' })
        + rowHtml({ title: t('settings.import_dashboards'), note: t('settings.import_what'), icon: 'importIn', to: 'data/import' })) : '')
    // Last, and on its own: it takes with it everything the rows above are there to keep.
    + (show.reset ? box(t('settings.system'), rowHtml({ title: t('settings.reset_box'), note: t('wipe.all'), noteTone: 'bad', icon: 'erase', to: 'data/reset' })) : ''));
};

/** What a reset takes with it: the database and the copies of it, which hold all of this. */
const WIPED = ['wipe.accounts', 'wipe.boards', 'wipe.settings', 'wipe.history', 'wipe.copies'];

const resetPage = () => innerPage('data', { icon: 'erase', title: t('settings.reset_box'), note: t('general.no_undo'), tone: 'warn' },
    box(t('settings.system'), `<div class="set-wipe"><p>${esc(t('wipe.intro'))}</p><ul>${WIPED.map(k => `<li>${esc(t(k))}</li>`).join('')}</ul></div>${footHtml(
        `<app-button class="is-red" data-action="factory-reset">${esc(t('action.reset_system'))}</app-button>`, `<p>${esc(t('wipe.password'))}</p>`)}`));

export const advancedTemplate = (provider: ProviderView = providerOff, page = '') => page === 'provider' ? providerPage(provider, passwordField)
    : pageHtml({ section: 'advanced', title: t('settings.advanced'), note: t('settings.advanced_note') }, providerRow(provider));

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
    attention: AttentionItem[] = [], details: ServerDetails | null = null, page = '', attentionState: ListState = 'read', detailsFailed = false) => {
    const needs = beyondUpdate(attention, updateInfo);
    if (page === 'needs') {
        const list = attentionListHtml(needs, aboutT, aboutFmt);
        return innerPage('about', {
            icon: 'check', title: t('attention.title'),
            note: list ? i18n.t('attention.pending', { count: aboutFmt.num(needs.length) }) : t(NOTHING_LISTED[attentionState]),
            tone: !list ? (attentionState === 'read' ? 'ok' : 'idle') : needs.some(i => i.tone === 'bad') ? 'bad' : 'warn',
        }, list ? box(t('server_info.this'), list) : say(t(attentionState === 'read' ? 'attention.nothing' : NOTHING_LISTED[attentionState])));
    }
    if (page) {
        return innerPage('about', {
            icon: 'server', title: t('server_info.title'),
            note: details?.started_at !== undefined ? i18n.t('server_info.running_since', { date: aboutFmt.date(details.started_at) }) : t(detailsFailed ? NOTHING_LISTED.failed : 'general.loading'),
            tone: details ? 'ok' : 'idle',
            actHtml: details ? `<app-button data-action="copy-support"><span>${esc(t('server_info.copy'))}</span></app-button>` : '',
        }, details ? serverMachineHtml(details, aboutT, aboutFmt) + serverInstallHtml(details, aboutT, aboutFmt) : '');
    }
    return `
    <div class="set-page">
        ${heroHtml(heroState(updateInfo, isAdmin, isCheckingUpdates), version, updateInfo, aboutT)}
        ${isAdmin ? box(t('server_info.this'), `<div class="set-host" id="attention-host">${attentionRowHtml(needs, aboutT, aboutFmt, attentionState)}</div>
        <div class="set-host" id="server-host">${serverRowHtml(details, aboutT, aboutFmt, detailsFailed)}</div>${rowHtml({
        title: t('settings.beta_tester'), note: t('settings.beta_updates_desc'), icon: 'beta',
        ctlHtml: switchHtml('beta-toggle', betaUpdates, t('settings.beta_tester'), 'id="beta-updates-toggle-badge"'),
    })}`) : ''}
        <div class="about-links">${ABOUT_LINKS.map(([href, key, drawing]) => `<a href="${href}" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${drawing}</svg>${esc(i18n.t(key))}</a>`).join('')}</div>
    </div>`;
};
