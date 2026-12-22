import { i18n } from '../../../services/i18n';
import { escapeHtml, safeImageSrc } from '../../../services/escape';
import { accessAllows, showsData } from '../../../services/access';
import { roleOrLabel } from '../../../services/accountAccess';
import { SECTION_ICONS } from '../SettingsContent/sectionIcons';

interface User {
    initials?: string;
    avatar_url?: string;
    username?: string;
    role?: string;
    label?: string;
    access?: { profile: string; can: Record<string, boolean> };
}

interface RightDrawerProps {
    user: User;
    isOpen: boolean;
    selectedSection: string | null;
    updateAvailable?: boolean;
}

/** Says to a screen reader which section is the open one. */
const current = (on: boolean) => (on ? ' aria-current="true"' : '');

/**
 * Inner content of the side menu panel (header + nav + footer). Extracted so it
 * can be re-rendered on its own when user / language / update state changes,
 * without recreating the content panel (which would re-mount <settings-content>
 * and replay its entry animation — the "zoom" effect).
 */
export const panelInnerTemplate = ({ user, selectedSection, updateAvailable }: RightDrawerProps) => `
        <div class="right-drawer__header">
            <app-avatar class="right-drawer__avatar" initials="${escapeHtml(user.initials)}" src="${safeImageSrc(user.avatar_url || '')}"></app-avatar>
            <div class="right-drawer__user-info">
                <span class="right-drawer__username">${escapeHtml(user.username)}</span>
                <span class="right-drawer__role">${escapeHtml(roleOrLabel(user.label, i18n.t(user.role?.toLowerCase() === 'admin' ? 'settings.role_admin' : 'settings.role_user')))}</span>
            </div>
        </div>
        
        <div class="right-drawer__body">
            <div class="right-drawer__section-label">${i18n.t('settings.title')}</div>
            <nav class="right-drawer__menu" aria-label="${i18n.t('settings.title')}">
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'account' ? 'right-drawer__menu-item--active' : ''}" data-section="account"${current(selectedSection === 'account')}>
                    ${SECTION_ICONS.account}
                    <span>${i18n.t('settings.profile')}</span>
                </button>
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'theme' ? 'right-drawer__menu-item--active' : ''}" data-section="theme"${current(selectedSection === 'theme')}>
                    ${SECTION_ICONS.theme}
                    <span>${i18n.t('settings.appearance')}</span>
                </button>
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'personalization' ? 'right-drawer__menu-item--active' : ''}" data-section="personalization"${current(selectedSection === 'personalization')}>
                    ${SECTION_ICONS.personalization}
                    <span>${i18n.t('settings.personalization')}</span>
                </button>

                ${accessAllows(user, 'watch_monitor') ? `
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'monitoring' ? 'right-drawer__menu-item--active' : ''}" data-section="monitoring"${current(selectedSection === 'monitoring')}>
                    ${SECTION_ICONS.monitoring}
                    <span>${i18n.t('settings.monitoring')}</span>
                </button>` : ''}

                ${accessAllows(user, 'watch_alerts') ? `
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'notifications' ? 'right-drawer__menu-item--active' : ''}" data-section="notifications"${current(selectedSection === 'notifications')}>
                    ${SECTION_ICONS.notifications}
                    <span>${i18n.t('settings.notifications')}</span>
                </button>` : ''}

                ${accessAllows(user, 'proxmox_view') ? `
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'proxmox' ? 'right-drawer__menu-item--active' : ''}" data-section="proxmox"${current(selectedSection === 'proxmox')}>
                    ${SECTION_ICONS.proxmox}
                    <span>${i18n.t('widget.proxmox.name')}</span>
                </button>` : ''}

                ${accessAllows(user, 'docker_view') ? `
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'docker' ? 'right-drawer__menu-item--active' : ''}" data-section="docker"${current(selectedSection === 'docker')}>
                    ${SECTION_ICONS.docker}
                    <span>${i18n.t('widget.docker.name')}</span>
                </button>` : ''}

                ${(user.role?.toLowerCase() === 'admin' || user.role === 'Administrator') ? `
                    <button type="button" class="right-drawer__menu-item ${selectedSection === 'users' ? 'right-drawer__menu-item--active' : ''}" data-section="users"${current(selectedSection === 'users')}>
                        ${SECTION_ICONS.users}
                        <span>${i18n.t('settings.users')}</span>
                    </button>
                ` : ''}

                ${showsData(user) ? `
                    <button type="button" class="right-drawer__menu-item ${selectedSection === 'data' ? 'right-drawer__menu-item--active' : ''}" data-section="data"${current(selectedSection === 'data')}>
                        ${SECTION_ICONS.data}
                        <span>${i18n.t('settings.data')}</span>
                    </button>
                ` : ''}

                ${(user.role?.toLowerCase() === 'admin' || user.role === 'Administrator') ? `
                    <button type="button" class="right-drawer__menu-item ${selectedSection === 'advanced' ? 'right-drawer__menu-item--active' : ''}" data-section="advanced"${current(selectedSection === 'advanced')}>
                        ${SECTION_ICONS.advanced}
                        <span>${i18n.t('settings.advanced')}</span>
                    </button>
                ` : ''}
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'about' ? 'right-drawer__menu-item--active' : ''}" data-section="about"${current(selectedSection === 'about')}>
                    ${SECTION_ICONS.about}
                    <span>${i18n.t('settings.about')}</span>
                    ${updateAvailable && (user.role?.toLowerCase() === 'admin' || user.role === 'Administrator') ? `
                        <span class="right-drawer__update">${i18n.t('settings.update_available')}</span>
                    ` : ''}
                </button>
            </nav>
        </div>

        <div class="right-drawer__footer">
            <button type="button" id="logout-btn" class="right-drawer__menu-item right-drawer__menu-item--logout">
                <svg viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4m7 14l5-5-5-5m5 5H9"/></svg>
                <span>${i18n.t('auth.logout')}</span>
            </button>
        </div>
`;

/**
 * Settings is one window, not two.
 *
 * The nav and the content used to be separate boxes: a strip glued to the right
 * edge of the screen and, across a gap, a card that floated and resized with the
 * viewport. They read as two things that happened to be on screen at once, and
 * the card's width was a number of its own — the same 900px on a 13" laptop and
 * on a 27" monitor.
 *
 * They are now one surface of a fixed size: the nav column first (reading and
 * tab order), the section beside it.
 */
export const template = (props: RightDrawerProps) => `
    <div class="right-drawer__overlay"></div>

    <div class="right-drawer__sheet">
        <div class="right-drawer__panel">${panelInnerTemplate(props)}
        </div>

        <div class="right-drawer__content-panel ${props.selectedSection ? '' : 'right-drawer__content-panel--closed'}">
            <div class="right-drawer__content-body">
                ${props.selectedSection ? `<settings-content section="${props.selectedSection}"></settings-content>` : ''}
            </div>
        </div>
    </div>
`;
