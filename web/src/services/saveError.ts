/**
 * What to tell the person when something was not saved.
 *
 * An error with a status is the server's answer: its reason is given when it is
 * one of ours and this language has words for it, and the status otherwise (a
 * proxy answers with a page of its own). Without a status nothing answered.
 */
export function saveErrorMessage(error: unknown, t: (key: string, params?: Record<string, string>) => string): string {
    const { status, message = '' } = (error ?? {}) as { status?: number; message?: string };
    if (typeof status !== 'number') return t('error.save_offline');

    // A message with no words of ours comes back from `t` as it went in.
    const known = t(message) !== message;
    return t('error.save_refused', { reason: known ? t(message) : `HTTP ${status}` });
}
