import { i18n } from '../../../services/i18n';
import { escapeHtml, safeImageSrc } from '../../../services/escape';
import { accessAllows, showsData } from '../../../services/access';
import { roleOrLabel } from '../../../services/accountAccess';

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
                    <svg viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z"/></svg>
                    <span>${i18n.t('settings.profile')}</span>
                </button>
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'theme' ? 'right-drawer__menu-item--active' : ''}" data-section="theme"${current(selectedSection === 'theme')}>
                    <svg viewBox="0 0 24 24"><path d="M12 3c-4.97 0-9 4.03-9 9s4.03 9 9 9c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c2.76 0 5-2.24 5-5 0-4.42-4.03-8-9-8z"/></svg>
                    <span>${i18n.t('settings.appearance')}</span>
                </button>
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'personalization' ? 'right-drawer__menu-item--active' : ''}" data-section="personalization"${current(selectedSection === 'personalization')}>
                    <svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
                    <span>${i18n.t('settings.personalization')}</span>
                </button>

                ${accessAllows(user, 'watch_monitor') ? `
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'monitoring' ? 'right-drawer__menu-item--active' : ''}" data-section="monitoring"${current(selectedSection === 'monitoring')}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
                    <span>${i18n.t('settings.monitoring')}</span>
                </button>` : ''}

                ${accessAllows(user, 'watch_alerts') ? `
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'notifications' ? 'right-drawer__menu-item--active' : ''}" data-section="notifications"${current(selectedSection === 'notifications')}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>
                    <span>${i18n.t('settings.notifications')}</span>
                </button>` : ''}

                ${accessAllows(user, 'proxmox_view') ? `
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'proxmox' ? 'right-drawer__menu-item--active' : ''}" data-section="proxmox"${current(selectedSection === 'proxmox')}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01M6 17h.01"/></svg>
                    <span>${i18n.t('widget.proxmox.name')}</span>
                </button>` : ''}

                ${accessAllows(user, 'docker_view') ? `
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'docker' ? 'right-drawer__menu-item--active' : ''}" data-section="docker"${current(selectedSection === 'docker')}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h3V9H3zM7 12h3V9H7zM11 12h3V9h-3zM7 8h3V5H7zM11 8h3V5h-3zM15 12h3V9h-3z"/><path d="M2 13.5c.4 3.6 3.5 6 8 6 5.5 0 9.2-3 10.3-7.3.9.1 1.8-.1 2.4-.7-.7-.9-1.8-1.1-2.7-.8-.3-1-1.1-1.7-2-1.9-.3 1.2-.1 2.1.5 2.7"/></svg>
                    <span>${i18n.t('widget.docker.name')}</span>
                </button>` : ''}

                ${(user.role?.toLowerCase() === 'admin' || user.role === 'Administrator') ? `
                    <button type="button" class="right-drawer__menu-item ${selectedSection === 'users' ? 'right-drawer__menu-item--active' : ''}" data-section="users"${current(selectedSection === 'users')}>
                        <svg viewBox="0 0 24 24"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>
                        <span>${i18n.t('settings.users')}</span>
                    </button>
                ` : ''}

                ${showsData(user) ? `
                    <button type="button" class="right-drawer__menu-item ${selectedSection === 'data' ? 'right-drawer__menu-item--active' : ''}" data-section="data"${current(selectedSection === 'data')}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>
                        <span>${i18n.t('settings.data')}</span>
                    </button>
                ` : ''}

                ${(user.role?.toLowerCase() === 'admin' || user.role === 'Administrator') ? `
                    <button type="button" class="right-drawer__menu-item ${selectedSection === 'advanced' ? 'right-drawer__menu-item--active' : ''}" data-section="advanced"${current(selectedSection === 'advanced')}>
                        <svg viewBox="0 0 24 24"><path d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.3-.61-.22l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65C14.46 2.18 14.25 2 14 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1c-.23-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.23.09.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zM12 15.5c-1.93 0-3.5-1.57-3.5-3.5s1.57-3.5 3.5-3.5 3.5 1.57 3.5 3.5-1.57 3.5-3.5 3.5z"/></svg>
                        <span>${i18n.t('settings.advanced')}</span>
                    </button>
                ` : ''}
                <button type="button" class="right-drawer__menu-item ${selectedSection === 'about' ? 'right-drawer__menu-item--active' : ''}" data-section="about"${current(selectedSection === 'about')}>
                    <svg viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>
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
