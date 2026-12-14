import { SecretChange, secretChange, secretsPatch } from '../services/secretField';

/**
 * What the API widget's settings form does with credentials, decided without
 * the DOM so it can be tested.
 *
 * The widget has one key, stored as the secret "key": the address or a header
 * names it with {{key}}, {{key|base64}} or {{key|url}} and the server fills it
 * in. A header that names it is not a secret and stays in the widget; every
 * other header keeps its NAME there and its VALUE as the secret
 * "header.<name in lower case>".
 */

export interface HeaderRow {
    name: string;
    /** What the value box holds: the dots, something typed, or nothing. */
    raw: string;
    /** Whether a value was saved for this name when the form opened. */
    saved: boolean;
    /** The value the widget itself held for it, when it was not a secret. */
    plain?: string;
}

export interface ApiSecretsInput {
    url: string;
    rows: HeaderRow[];
    keyRaw: string;
    keySaved: boolean;
    /** The names whose values were secrets before this edit. */
    previousHeaderNames: string[];
}

export interface ApiSecretsPlan {
    /** Headers to store in the widget as they are. */
    headers: Record<string, string>;
    /** Names of the headers whose values are secrets. */
    headerNames: string[];
    /** What to send to the secret store, or null when nothing changes. */
    patch: { set: Record<string, string>; clear: string[] } | null;
    /** Saved secrets left as their dots that the widget goes on sending. */
    keep: string[];
}

/** A header name that something would send, and that fits a secret's name. */
export const HEADER_NAME = /^[A-Za-z][A-Za-z0-9._-]{0,56}$/;

/** Where the key goes; the server understands these three and no other. */
export const KEY_TEMPLATE = /\{\{key(\|(base64|url))?\}\}/;

export const headerSecretName = (name: string) => `header.${name.toLowerCase()}`;

export function planApiSecrets(i: ApiSecretsInput): ApiSecretsPlan {
    const changes: Record<string, SecretChange> = { key: secretChange(i.keyRaw, i.keySaved) };
    const headers: Record<string, string> = {};
    const names: string[] = [];
    const secret = new Set<string>();
    const seen = new Set<string>();
    const keep: string[] = [];
    let usesKey = KEY_TEMPLATE.test(i.url);
    for (const row of i.rows) {
        const name = row.name.trim();
        if (!HEADER_NAME.test(name) || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        const templated = KEY_TEMPLATE.test(row.raw);
        if (templated || (!!row.plain && row.raw === row.plain)) {
            headers[name] = row.raw;
            usesKey ||= templated;
            continue;
        }
        names.push(name);
        secret.add(name.toLowerCase());
        const change = secretChange(row.raw, row.saved);
        changes[headerSecretName(name)] = change;
        if (row.saved && change.action === 'keep') keep.push(headerSecretName(name));
    }
    // A secret header that is gone takes its value with it.
    for (const n of i.previousHeaderNames) {
        if (!secret.has(n.toLowerCase())) changes[headerSecretName(n)] = { action: 'clear' };
    }
    if (usesKey && i.keySaved && changes.key!.action === 'keep') keep.unshift('key');
    return { headers, headerNames: names, patch: secretsPatch(changes), keep };
}
