/**
 * AddBookmarkModal Template
 */

interface AddBookmarkModalData {
    title: string;
    url: string;
    protocol: string;
    selectedIcon: string | null;
    statusPosition: string;
    checkStatus: boolean;
    labelPosition: string;
    visibleTouch: boolean;
    /** The look tab and what stands beside the form, drawn by the look form itself. */
    lookTab?: string;
    lookSide?: string;
    lookActions?: string;
    /** Whether the account may have the up/down dot; without it the control is left out. */
    canWatch?: boolean;
}

import { i18n } from '../../../services/i18n';
import { escapeHtml, safeImageSrc } from '../../../services/escape';
import { resolveIconUrl } from '../../../services/iconUrl';

const renderIconPreview = (selectedIcon: string | null) => {
    if (!selectedIcon) {
        return `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`;
    }
    const iconUrl = resolveIconUrl(selectedIcon);
    return `<img src="${safeImageSrc(iconUrl)}" alt="icon" style="width: 36px; height: 36px; object-fit: contain;">`;
};

export const template = ({
    title,
    url,
    protocol,
    selectedIcon,
    statusPosition,
    checkStatus,
    labelPosition,
    visibleTouch,
    canWatch = true,
    lookTab = '',
    lookSide = '',
    lookActions = ''
}: AddBookmarkModalData) => `
    <dialog class="dialog-base dialog--side" id="modal" aria-label="${i18n.t('bookmark.add')}">
        <form class="sheet-form" id="bookmark-form">
        <div class="modal-header">
            <div class="integrated-tabs">
                <button type="button" class="tab-btn active" data-tab="general">${i18n.t('general.general')}</button>
                <button type="button" class="tab-btn" data-tab="customization">${i18n.t('general.customization')}</button>
            </div>
            <button type="button" class="modal-close" id="modal-close" aria-label="${i18n.t('general.close')}">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
            </button>
        </div>
        
        <div class="tab-container">
                <!-- TAB: GENERAL -->
                <div id="tab-general" class="tab-content active">
                    <div class="form-row" style="display: flex; gap: 12px; align-items: flex-end;">
                        <!-- Icon Box (Independent) -->
                        <div class="form-group" style="width: 52px;">
                            <button type="button" class="independent-icon-btn" id="icon-trigger-btn" title="${i18n.t('bookmark.icon')}">
                                ${renderIconPreview(selectedIcon)}
                            </button>
                        </div>

                        <!-- Title Field -->
                        <div class="form-group" style="flex: 1;">
                            <label for="bookmark-label">${i18n.t('bookmark.label')}</label>
                            <div class="input-group">
                                <!-- Label Position Dropdown -->
                                <div class="icon-dropdown">
                                    <button type="button" class="icon-dropdown-btn" id="label-pos-btn" title="${i18n.t('bookmark.label_position')}" style="position: relative;">
                                        ${labelPosition === 'top' ?
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><path d="M8 8 h8" /><path d="M12 13 v2" /></svg>` :
        labelPosition === 'section' ?
            `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><path d="M7 4 h10" stroke-width="4" /></svg>` :
            labelPosition === 'off' ?
                `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /></svg>` :
                `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><path d="M8 16 h8" /><path d="M12 9 v2" /></svg>`
    }
                                        <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" style="position: absolute; bottom: 1px; right: 1px; opacity: 0.7;">
                                            <path d="M7 10l5 5 5-5z" />
                                        </svg>
                                    </button>
                                    <input type="hidden" name="labelPos" id="bookmark-labelPos" value="${escapeHtml(labelPosition)}">
                                </div>
                                <input type="text" id="bookmark-label" name="label" placeholder="${i18n.t('bookmark.placeholder_label')}" value="${escapeHtml(title)}" required />
                            </div>
                        </div>
                    </div>

                    <!-- URL Field -->
                    <div class="form-group" style="margin-top: 12px;">
                        <label for="bookmark-url">${i18n.t('bookmark.url')}</label>
                        <div class="input-group">
                            <!-- Status Monitor Dropdown -->
                            <div class="icon-dropdown"${canWatch ? '' : ' style="display: none;"'}>
                                <button type="button" class="icon-dropdown-btn" id="status-pos-btn" title="${i18n.t('bookmark.status_position')}" style="position: relative;">
                                    ${checkStatus ?
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" />
                                         ${statusPosition.includes('top') ? '<circle cx="16" cy="8" r="2" fill="currentColor"/>' : '<circle cx="16" cy="16" r="2" fill="currentColor"/>'}
                                         </svg>` :
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /></svg>`
    }
                                    <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" style="position: absolute; bottom: 1px; right: 1px; opacity: 0.7;">
                                        <path d="M7 10l5 5 5-5z" />
                                    </svg>
                                </button>
                                <input type="hidden" name="statusPos" id="bookmark-statusPos" value="${checkStatus ? statusPosition : 'off'}">
                            </div>

                            <!-- Protocol Dropdown -->
                            <div class="icon-dropdown protocol-dropdown">
                                <button type="button" class="icon-dropdown-btn" id="protocol-btn" title="${i18n.t('bookmark.protocol')}" style="position: relative; justify-content: space-between; padding: 0 8px;">
                                    <span id="protocol-text" style="font-size: 13px; font-weight: 500;">${protocol}</span>
                                    <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" style="opacity: 0.7;">
                                        <path d="M7 10l5 5 5-5z" />
                                    </svg>
                                </button>
                                <input type="hidden" name="protocol" id="bookmark-protocol" value="${protocol}">
                            </div>

                            <input type="text" id="bookmark-url" name="url" placeholder="google.com" value="${escapeHtml(url)}" required />
                        </div>
                    </div>
                    
                    <!-- Where the service runs: one choice, then the list for it.
                         Hidden until Proxmox or Docker answers, so a board with
                         neither must not grow a field about them. -->
                    <div class="form-group" id="link-group" style="margin-top: 12px; display: none;">
                        <label id="link-label">${i18n.t('bookmark.runs_on')}</label>
                        <span class="seg" id="link-seg" role="group" aria-labelledby="link-label">
                            <button type="button" data-link="none" aria-pressed="true">${i18n.t('bookmark.container_none')}</button>
                            <button type="button" data-link="proxmox" aria-pressed="false" style="display: none;">Proxmox</button>
                            <button type="button" data-link="docker" aria-pressed="false" style="display: none;">Docker / Podman</button>
                        </span>
                        <!-- The house dropdown, not the browser's: a bare
                             <select> is the one control in this modal that
                             arrived with the operating system's own styling. -->
                        <app-select id="bookmark-proxmox" style="display: none;"></app-select>
                        <app-select id="bookmark-docker" style="display: none;"></app-select>
                        <small class="field-hint" id="link-hint">${i18n.t('bookmark.runs_on_none_hint')}</small>
                    </div>

                    <!-- How the status dot is decided. Only with the dot on, so a bookmark without it keeps the form it had. -->
                    <div class="form-group" id="check-group" style="margin-top: 12px; display: none;">
                        <label id="check-label">${i18n.t('bookmark.check_type')}</label>
                        <span class="seg" id="check-seg" role="group" aria-labelledby="check-label">
                            <button type="button" data-check="" aria-pressed="true">${i18n.t('bookmark.check_auto')}</button>
                            <button type="button" data-check="http" aria-pressed="false">${i18n.t('bookmark.check_http')}</button>
                            <button type="button" data-check="tcp" aria-pressed="false">${i18n.t('bookmark.check_tcp')}</button>
                        </span>
                        <div id="check-codes">
                            <label for="bookmark-ok-codes" style="margin-top: 8px;">${i18n.t('bookmark.ok_codes')}</label>
                            <input type="text" id="bookmark-ok-codes" placeholder="200-299, 401" maxlength="200" autocomplete="off" dir="ltr">
                            <small class="field-hint">${i18n.t('bookmark.ok_codes_hint')}</small>
                            <label class="check-line"><input type="checkbox" class="tick" id="bookmark-no-redirect"> ${i18n.t('bookmark.no_redirect')}</label>
                        </div>
                    </div>

                    <!-- Touch Visibility -->
                    <div class="form-group" style="margin-top: 12px;">
                        <div class="input-group">
                            <div class="icon-dropdown">
                                <button type="button" class="icon-dropdown-btn" id="touch-pos-btn" style="position: relative;" aria-label="${i18n.t('bookmark.visible_touch')}">
                                    ${visibleTouch ?
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="7" y="2" width="10" height="20" rx="2" stroke-opacity="0.5" /><path d="M12 18h.01" stroke-width="3" stroke-linecap="round" /></svg>` :
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="7" y="2" width="10" height="20" rx="2" stroke-opacity="0.5" /><path d="M12 18h.01" stroke-width="3" stroke-linecap="round" /><path d="M5 5l14 14" opacity="0.7" /></svg>`
    }
                                    <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" style="position: absolute; bottom: 1px; right: 1px; opacity: 0.7;">
                                        <path d="M7 10l5 5 5-5z" />
                                    </svg>
                                </button>
                                <input type="hidden" name="visibleTouch" id="bookmark-visibleTouch" value="${visibleTouch ? 'on' : 'off'}">
                            </div>
                            <div class="fake-input" style="flex: 1; padding: 0 14px;">
                                ${i18n.t('bookmark.visible_touch')}
                            </div>
                        </div>
                    </div>
                </div>

                <!-- TAB: CUSTOMIZATION -->
                <div id="tab-customization" class="tab-content">
                    ${lookTab}
                </div>
        </div>
        <div class="side">${lookSide}</div>

        <div class="actions">
            ${lookActions}
            <app-button variant="primary" type="submit">${i18n.t(lookActions ? 'general.save_short' : 'general.save')}</app-button>
        </div>
        </form>

        <icon-selection-modal id="icon-modal-component"></icon-selection-modal>

        <!-- Dropdown Menu Overlay -->
        <div id="menu-overlay" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; z-index: 9999;">
            <!-- Label Position Menu -->
            <div class="dropdown-menu" id="label-pos-menu">
                <div class="dropdown-item ${labelPosition === 'bottom' ? 'selected' : ''}" data-pos="bottom" title="${i18n.t('bookmark.label_bottom')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><path d="M8 16 h8" /><path d="M12 9 v2" /></svg>
                </div>
                <div class="dropdown-item ${labelPosition === 'top' ? 'selected' : ''}" data-pos="top" title="${i18n.t('bookmark.label_top')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="6" width="16" height="14" rx="2" stroke-opacity="0.5" /><path d="M8 8 h8" /><path d="M12 13 v2" /></svg>
                </div>
                <div class="dropdown-item ${labelPosition === 'section' ? 'selected' : ''}" data-pos="section" title="${i18n.t('bookmark.label_section')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><path d="M7 4 h10" stroke-width="4" /></svg>
                </div>
                <div class="dropdown-item ${labelPosition === 'off' ? 'selected' : ''}" data-pos="off" title="${i18n.t('bookmark.label_hidden')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /></svg>
                </div>
            </div>

            <!-- Status Position Menu -->
            <div class="dropdown-menu" id="status-pos-menu">
                <div class="dropdown-item ${!checkStatus ? 'selected' : ''}" data-status-pos="off" title="${i18n.t('bookmark.status_off')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /></svg>
                </div>
                <div class="dropdown-item ${checkStatus && statusPosition === 'top-left' ? 'selected' : ''}" data-status-pos="top-left" title="${i18n.t('bookmark.pos_top_left')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>
                </div>
                <div class="dropdown-item ${checkStatus && statusPosition === 'top-right' ? 'selected' : ''}" data-status-pos="top-right" title="${i18n.t('bookmark.pos_top_right')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><circle cx="16" cy="8" r="2" fill="currentColor"/></svg>
                </div>
                <div class="dropdown-item ${checkStatus && statusPosition === 'bottom-left' ? 'selected' : ''}" data-status-pos="bottom-left" title="${i18n.t('bookmark.pos_bottom_left')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><circle cx="8" cy="16" r="2" fill="currentColor"/></svg>
                </div>
                <div class="dropdown-item ${checkStatus && statusPosition === 'bottom-right' ? 'selected' : ''}" data-status-pos="bottom-right" title="${i18n.t('bookmark.pos_bottom_right')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2" stroke-opacity="0.5" /><circle cx="16" cy="16" r="2" fill="currentColor"/></svg>
                </div>
            </div>

            <!-- Protocol Menu -->
            <div class="dropdown-menu" id="protocol-menu" style="width: 85px;">
                <div class="dropdown-item ${protocol === 'http://' ? 'selected' : ''}" data-protocol="http://" title="${i18n.t('bookmark.protocol')} HTTP">
                    <span style="font-size: 13px;">http://</span>
                </div>
                <div class="dropdown-item ${protocol === 'https://' ? 'selected' : ''}" data-protocol="https://" title="${i18n.t('bookmark.protocol')} HTTPS">
                    <span style="font-size: 13px;">https://</span>
                </div>
            </div>

            <!-- Touch Visibility Menu -->
            <div class="dropdown-menu" id="touch-pos-menu">
                <div class="dropdown-item ${visibleTouch ? 'selected' : ''}" data-touch="on" title="${i18n.t('bookmark.visible')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="7" y="2" width="10" height="20" rx="2" stroke-opacity="0.5" /><path d="M12 18h.01" stroke-width="3" stroke-linecap="round" /></svg>
                </div>
                <div class="dropdown-item ${!visibleTouch ? 'selected' : ''}" data-touch="off" title="${i18n.t('bookmark.hidden')}">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="7" y="2" width="10" height="20" rx="2" stroke-opacity="0.5" /><path d="M12 18h.01" stroke-width="3" stroke-linecap="round" /><path d="M5 5l14 14" opacity="0.7" /></svg>
                </div>
            </div>


        </div>
    </dialog>
`;
