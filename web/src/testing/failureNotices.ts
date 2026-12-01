/**
 * What the tests of "a failed action says so" share: words for a few keys, and
 * the notices the page showed. The translation files are empty stand-ins in the
 * tests, and a key with no words is not told from a reason nobody knows.
 */
export async function listenForNotices(words: Record<string, string>) {
    const { i18n } = await import('../services/i18n');
    const own = i18n as unknown as { t?: (key: string, params?: Record<string, string>) => string };
    own.t = (key, params) => Object.entries(params ?? {})
        .reduce((text, [name, value]) => text.replace(`{${name}}`, value), words[key] ?? key);
    const said: Array<{ message: string; type?: string }> = [];
    (globalThis as any).notifier = {
        show: (input: string | { message: string; type?: string }, type?: string) => {
            said.push(typeof input === 'string' ? { message: input, type } : { message: input.message, type: input.type });
        },
    };
    return {
        said,
        stop() {
            // The stub covers the class's own method; removing it brings that back.
            delete own.t;
            delete (globalThis as any).notifier;
        },
    };
}

export const WORDS = {
    'error.save_refused': 'Not saved: {reason}',
    'error.save_offline': 'Not saved: no server',
    'error.forbidden': 'You cannot do that',
    'error.cannot_delete_last_dashboard': 'Keep one board',
    'proxmox.no_power_permission': 'This token cannot power machines',
    'docker.action_error': 'The action failed',
    'notifier.moved_to': 'Moved to',
    'general.go': 'Go',
};
