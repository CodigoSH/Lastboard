import { i18n } from '../../../services/i18n';
import { escapeHtml as esc } from '../../../services/escape';
import { box, fieldHtml, footHtml, padHtml, pageHtml, rowHtml, type Field } from './pageParts.template';

/**
 * The sign-in provider as an administrator sees it. `off` until the server has answered, so the row and the
 * page do not show a state that is about to change.
 */
export interface ProviderView {
    status: 'off' | 'ready' | 'error';
    source: 'none' | 'server' | 'settings';
    name: string;
    issuer: string;
    clientId: string;
    hasSecret: boolean;
    redirectUrl: string;
}

export const providerOff: ProviderView = { status: 'off', source: 'none', name: '', issuer: '', clientId: '', hasSecret: false, redirectUrl: '' };

const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);

export const providerNote = (v: ProviderView): string => v.status === 'error' ? t('oidc.load_error')
    : v.status === 'off' ? t('general.loading')
        : v.source === 'none' ? t('oidc.setup_off')
            : v.source === 'server' ? t('oidc.setup_server', { name: v.name }) : v.name;

/** A client ID is long and only needs telling apart. */
const shortened = (id: string) => id.length > 10 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id;

const form = (v: ProviderView, password: (f: Field) => string): string => {
    // What the form was drawn from. While it stays the same, an answer arriving leaves what is being typed alone.
    const key = encodeURIComponent(JSON.stringify([v.source, v.name, v.issuer, v.clientId, v.hasSecret]));
    const saved = v.source === 'settings';
    const fields = `<div class="set-fields set-fields--wide">${fieldHtml({
        id: 'provider-issuer', label: t('oidc.issuer'), value: v.issuer,
        placeholder: 'https://auth.example.com/application/o/lastboard/', attrs: 'autocomplete="off" spellcheck="false"',
    })}</div><div class="set-fields set-fields--three">${fieldHtml({
        id: 'provider-name', label: t('oidc.button_name'), value: v.name, placeholder: 'Authentik', attrs: 'autocomplete="off" maxlength="40"',
    })}${fieldHtml({ id: 'provider-client', label: 'Client ID', value: v.clientId, attrs: 'autocomplete="off" spellcheck="false"' })}${password({
        id: 'provider-secret', label: 'Client secret', placeholder: v.hasSecret ? t('oidc.secret_saved') : '', attrs: 'autocomplete="new-password"',
    })}</div>`;
    const about = `<p>${esc(t(saved ? 'oidc.change_hint' : 'oidc.check_hint'))}</p><p class="set-problem" id="provider-problem" role="alert" hidden></p>`;
    const confirm = `<div class="set-fields set-fields--three">${password({
        id: 'provider-password', label: t('settings.current_password'), attrs: 'autocomplete="current-password"',
    })}</div>`;
    const acts = (saved ? `<app-button class="is-red" data-action="provider-remove">${esc(t('oidc.remove'))}</app-button>` : '')
        + `<app-button variant="filled" data-action="provider-save">${esc(t('oidc.save'))}</app-button>`;
    return `<div data-form="provider:${key}">${padHtml(fields + about)}${padHtml(confirm)}${footHtml(`<span class="set-foot__acts">${acts}</span>`)}</div>`;
};

const inServer = (v: ProviderView): string =>
    rowHtml({ title: t('oidc.button_name'), note: v.name, icon: 'user' })
    + rowHtml({ title: t('oidc.issuer'), note: v.issuer, icon: 'sessions' })
    + rowHtml({ title: 'Client ID', note: shortened(v.clientId), icon: 'password' })
    + padHtml(`<p>${esc(t('oidc.server_hint'))}</p>`);

const body = (v: ProviderView, password: (f: Field) => string): string => v.status !== 'ready' ? '' :
    box(t('oidc.redirect_box'), padHtml(`<p>${esc(t('oidc.redirect_hint'))}</p><div class="set-redirect"><code dir="ltr">${esc(v.redirectUrl)}</code>`
        + `<app-button data-action="provider-copy">${esc(t('oidc.copy'))}</app-button></div>`))
    + box(t('oidc.box'), v.source === 'server' ? inServer(v) : form(v, password));

/** Its page, inside the accounts. `password` draws a password box as the rest of the settings does. */
export const providerPage = (v: ProviderView, password: (f: Field) => string): string => pageHtml({
    section: 'users',
    back: { label: t('general.back'), to: t('settings.users') },
    icon: 'provider',
    title: t('oidc.setup_title'),
    note: providerNote(v),
    tone: v.status === 'error' ? 'warn' : v.status === 'ready' && v.source !== 'none' ? 'ok' : 'idle',
    actHtml: v.status === 'error' ? `<app-button data-action="provider-retry">${esc(t('general.retry'))}</app-button>` : '',
}, body(v, password));

/** The way to it, under the accounts. */
export const providerRow = (v: ProviderView): string => v.status === 'off' ? '' : box(t('oidc.sign_in_box'), rowHtml({
    title: t('oidc.setup_title'), note: providerNote(v), icon: 'provider', to: 'users/provider',
    noteTone: v.status === 'error' ? 'bad' : v.source !== 'none' ? 'ok' : undefined,
}));
