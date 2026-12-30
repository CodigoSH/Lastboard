/**
 * How a journey to the sign-in provider ended, as the address the server sent the browser back to says it.
 * Only the words below mean anything; anything else in that place is ignored.
 */
const LOGIN = ['expired', 'refused', 'failed', 'unknown'] as const;
const PROFILE = ['linked', 'taken', 'refused', 'failed'] as const;

export interface Outcome { key: string; type: 'success' | 'error' }

const read = (search: string, known: readonly string[]): Outcome | null => {
    const word = new URLSearchParams(search).get('oidc') ?? '';
    if (!known.includes(word)) return null;
    return word === 'linked' ? { key: 'oidc.linked', type: 'success' } : { key: `oidc.err_${word}`, type: 'error' };
};

export const loginOutcome = (search: string): Outcome | null => read(search, LOGIN);
export const profileOutcome = (search: string): Outcome | null => read(search, PROFILE);

/** The address without the word, so a reload does not say it again. */
export function withoutOutcome(pathname: string, search: string, hash: string): string {
    const params = new URLSearchParams(search);
    params.delete('oidc');
    const rest = params.toString();
    return pathname + (rest ? `?${rest}` : '') + hash;
}
