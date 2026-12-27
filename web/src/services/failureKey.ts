import { i18n } from './i18n';

/**
 * What to say about a request that failed: the server's reason when it is one there is a text for,
 * or the general one of what was being done.
 */
export function failureKey(e: unknown, otherwise: string): string {
    const key = (e as { message?: string } | null)?.message || '';
    return /^[a-z_]+(\.[a-z_]+)+$/.test(key) && i18n.t(key) !== key ? key : otherwise;
}

/** Whether the server refused a change only because it wants the password of whoever makes it. */
export function wantsPassword(e: unknown): boolean {
    const key = (e as { message?: string } | null)?.message;
    return key === 'error.admin_password_required' || key === 'notifier.password_required';
}
