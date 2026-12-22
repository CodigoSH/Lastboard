import { userStore } from '../../../store/userStore';
import { escapeHtml } from '../../../services/escape';

/**
 * What an empty page of Docker or Proxmox adds for whoever can connect the first server: the hint, if there is one,
 * and the button to that section of the settings. Any other account does not have the section, so it gets neither.
 */
export function setupButtonHtml(label: string, hint = ''): string {
    const role = userStore.getUser()?.role?.toLowerCase();
    if (role !== 'admin' && role !== 'administrator') return '';
    return `${escapeHtml(hint)}<app-button variant="primary" data-open-settings>${escapeHtml(label)}</app-button>`;
}
