/**
 * Which account this page was drawn for.
 *
 * All the tabs of a browser share one session: when somebody else signs in at another tab, this one
 * still shows the first account and would save what is done in it to the second. Every request says
 * whose page it comes from, and the server refuses one that is not its session's.
 */
export const ACCOUNT_HEADER = 'X-Lastboard-Account';
export const ACCOUNT_CHANGED = 'auth.account_changed';

let account = 0;

export function setAccountHere(id: number) { account = id; }

export function accountHeaders(): Record<string, string> {
    return account ? { [ACCOUNT_HEADER]: String(account) } : {};
}

/** Takes out of this browser what it keeps of the account and its boards: the copies the page opens with. */
export function forgetAccountHere() {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && (key === 'lastboard_user_cache' || key.startsWith('lastboard-items'))) keys.push(key);
    }
    keys.forEach(key => localStorage.removeItem(key));
}

/** The same for the boards of every other account, once it is known whose browser this is now. */
export function forgetOtherAccountsHere(id: number) {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith('lastboard-items') && !key.startsWith(`lastboard-items-${id}-`)) keys.push(key);
    }
    keys.forEach(key => localStorage.removeItem(key));
}
