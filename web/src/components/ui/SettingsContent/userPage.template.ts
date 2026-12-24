import {
    PERM_GROUPS, PROFILE_IDS, effective, isBlocked,
    type BoolKey, type Grants, type LevelKey, type PermDef, type ProfileName,
} from '../../../services/accountAccess';
import { infoTip } from '../../../services/infoTip';
import { escapeHtml as esc } from '../../../services/escape';
import { box, fieldHtml, footHtml, padHtml, rowHtml } from './pageParts.template';

/**
 * The page of an account, for the one that is new and the one that exists: what it is called and signs in with, and
 * the profile that says what it can do. Permission by permission is a page of its own under it.
 *
 * Pure: the text arrives through `t`, so a test can read it without the translation singleton. What follows the
 * choice (the profiles, the permissions) has its own functions and is repainted on its own, so what has been typed
 * in the fields is never redrawn.
 */
export type T = (key: string) => string;

/** Characters, as the server counts them. */
export const MAX_LABEL = 24;

/** What the fields hold: what the account has, or what was typed before going to its permissions. */
export interface UserDraft {
    username: string;
    password: string;
    label: string;
}

export interface UserPageView {
    /** The path of the page: "users/new", "users/7". */
    path: string;
    isNew: boolean;
    /** Another administrator: it can be removed, and nothing else about it is decided here. */
    isAdmin: boolean;
    twoFactor: boolean;
    draft: UserDraft;
    profile: ProfileName;
}

export const userPageHtml = (t: T, v: UserPageView, eyeHtml: string): string => {
    const remove = `<app-button class="is-red" data-action="delete-user">${esc(t('users.delete_account'))}</app-button>`;
    if (v.isAdmin) return box(t('users.step_account'), footHtml('', remove));
    return `<div class="set-page" data-form="${esc(v.path)}">${box(t('users.step_account'), padHtml(`<div class="set-fields set-fields--three">
            ${fieldHtml({ id: 'user-username', label: t('auth.username'), value: v.draft.username })}
            ${fieldHtml({ id: 'user-label', label: t('users.label'), value: v.draft.label, placeholder: t('users.label_placeholder'), tipHtml: infoTip(t('users.label_hint')), attrs: `maxlength="${MAX_LABEL}" autocomplete="off"` })}
            ${fieldHtml({
        id: 'user-password', label: t(v.isNew ? 'auth.password' : 'settings.new_password'), value: v.draft.password, password: true, eyeHtml,
        placeholder: v.isNew ? '' : t('settings.password_leave_blank'), attrs: 'autocomplete="new-password"',
    })}
        </div>${v.isNew ? '' : `<p>${esc(t('users.new_password_hint'))}</p>`}`) + (v.twoFactor ? rowHtml({
        title: t('two_factor.title'),
        note: t('two_factor.admin_remove_hint'),
        icon: 'twoFactor',
        ctlHtml: `<app-button data-action="remove-user-two-factor" aria-label="${esc(t('two_factor.admin_remove'))}">${esc(t('action.remove'))}</app-button>`,
    }) : ''))}${box(t('users.permissions'), `<div id="user-profiles" class="user-profiles" role="radiogroup" aria-label="${esc(t('users.step_profile'))}">${userProfilesTemplate(t, v.profile)}</div>`
        + rowHtml({ title: t('users.customize'), note: profileNote(t, v.profile), icon: 'permissions', to: `${v.path}/perms`, attrs: 'id="user-perms-row"' })
        + footHtml(`<app-button variant="filled" data-action="save-user">${esc(t(v.isNew ? 'action.add_user' : 'general.save'))}</app-button>`, v.isNew ? '' : remove))}</div>`;
};

/** "Profile: Standard", which is also what tells that the permissions were chosen one by one. */
export const profileNote = (t: T, profile: ProfileName): string => `${t('users.step_profile')}: ${t(`users.profile.${profile}`)}`;

/** The three profiles, the chosen one marked; none is once a permission has been changed on its own. */
export const userProfilesTemplate = (t: T, selected: ProfileName) =>
    PROFILE_IDS.map(id => `
        <button type="button" class="user-profile" role="radio" aria-checked="${id === selected}" data-action="user-profile" data-profile="${id}">
            <b>${esc(t(`users.profile.${id}`))}</b><span>${esc(t(`users.profile.${id}_desc`))}</span>
        </button>`).join('');

const permName = (t: T, key: string) => `<span class="user-perm__name">${esc(t(`users.perm.${key}`))}${infoTip(t(`users.perm.${key}_desc`))}</span>`;

const boolRow = (t: T, g: Grants, p: PermDef) => {
    const key = p.key as BoolKey;
    const blocked = isBlocked(g, key);
    return `
            <div class="user-perm${blocked ? ' is-blocked' : ''}">${permName(t, key)}
                <label class="toggle-switch">
                    <input type="checkbox" data-change="user-perm" data-perm="${key}" aria-label="${esc(t(`users.perm.${key}`))}" ${effective(g, key) ? 'checked' : ''} ${blocked ? 'disabled' : ''}>
                    <span class="slider"></span>
                </label>
            </div>`;
};

const levelRow = (t: T, g: Grants, p: PermDef) => {
    const key = p.key as LevelKey;
    return `
            <div class="user-perm user-perm--level">${permName(t, key)}
                <div class="settings-content__segmented-control user-perm__levels" role="radiogroup" aria-label="${esc(t(`users.perm.${key}`))}">
                    ${[0, 1, 2].map(l => `
                    <button type="button" class="settings-content__segment${g[key] === l ? ' active' : ''}" role="radio"
                            aria-checked="${g[key] === l}" data-action="user-level" data-perm="${key}" data-level="${l}">${esc(t(`users.level.${l}`))}</button>`).join('')}
                </div>
            </div>`;
};

/** Every permission, by area. A switch whose parent is off is shown off and cannot be touched. */
export const userPermsTemplate = (t: T, g: Grants) =>
    PERM_GROUPS.map(group => `
        <div class="user-perms__group">
            <h4>${esc(t(`users.group.${group.id}`))}</h4>
            ${group.perms.map(p => (p.kind === 'level' ? levelRow(t, g, p) : boolRow(t, g, p))).join('')}
        </div>`).join('');

export const userPermsPageHtml = (t: T, g: Grants): string =>
    box(t('users.what_it_can'), `<div id="user-perms" class="user-perms">${userPermsTemplate(t, g)}</div>`)
    + `<p class="set-about">${esc(t('users.summary_never'))}</p>`;
