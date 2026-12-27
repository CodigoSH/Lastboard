import { failureText, type ChannelType } from '../../../services/notifyChannelList';
import { escapeHtml as esc } from '../../../services/escape';
import { parseReleaseNotes } from '../../../services/releaseNotes';
import { markHtml, tilesHtml, type Focus } from '../brand/brandMark';
import { typeLabel } from './notifyChannels.template';
import { box, rowHtml } from './pageParts.template';

/**
 * What About shows: the product and its version in one card that says one thing at a time, and a row each for what
 * needs the administrator and for the server, with the page of each behind it.
 *
 * Pure: the text and the formatting arrive as arguments, so a test can read every piece without the translation
 * singleton.
 */
export type T = (key: string, params?: Record<string, string>) => string;

export interface Fmt {
    num: (n: number) => string;
    date: (unixSeconds: number) => string;
    duration: (seconds: number) => string;
    /** The same in its largest unit alone, for a figure. */
    span: (seconds: number) => string;
}

/** One thing the administrator should know and can fix, as the server lists it. */
export interface AttentionItem {
    key: string;
    tone: 'bad' | 'warn' | 'info';
    params?: Record<string, string | number | boolean>;
}

/** What the server says about itself for its row and its page. */
export interface ServerDetails {
    version?: string;
    go?: string;
    os?: string;
    uptime_seconds?: number;
    started_at?: number;
    database_bytes?: number;
    schema?: number;
    disk_free_bytes?: number;
    disk_total_bytes?: number;
    memory_bytes?: number;
    host?: { cpu_percent: number; cores: number; mem_total_bytes: number; mem_used_bytes: number; temperature?: number };
    config?: { trust_proxy: boolean; proxy_hops: number; auth_proxy: boolean; https: boolean };
}

const svg = (path: string, size = 16) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="currentColor" aria-hidden="true">${path}</svg>`;
const ICON = {
    warning: (s?: number) => svg('<path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/>', s),
    check: (s?: number) => svg('<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>', s),
    info: (s?: number) => svg('<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/>', s),
    disk: (s?: number) => svg('<path d="M20 12H4v6h16v-6zM6 16a1 1 0 1 1 0-2 1 1 0 0 1 0 2zM5.4 5.1 3 11h18l-2.4-5.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.8 1.1z"/>', s),
    bell: (s?: number) => svg('<path d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6V11c0-3.07-1.64-5.64-4.5-6.32V4a1.5 1.5 0 0 0-3 0v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/>', s),
    pulse: (s?: number) => svg('<path d="M3 13h4l2-6 4 12 2-6h6v-2h-4.6L14 4.6 10 16.4 8.4 11H3z"/>', s),
    lock: (s?: number) => svg('<path d="M18 8h-1V6A5 5 0 0 0 7 6v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9V6zm3 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/>', s),
    update: (s?: number) => svg('<path d="M21 10.12h-6.78l2.74-2.82A7 7 0 0 0 7.12 7.2a6.95 6.95 0 0 0 0 9.9 7.04 7.04 0 0 0 9.9 0A6.6 6.6 0 0 0 19 12.12h2a8.67 8.67 0 0 1-2.6 6.4 9.02 9.02 0 0 1-12.66 0A8.97 8.97 0 0 1 5.74 5.88a8.94 8.94 0 0 1 12.6 0L21 3v7.12z"/>', s),
    chevron: (s?: number) => svg('<path d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/>', s),
    copy: (s?: number) => svg('<path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z"/>', s),
    close: () => svg('<path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>', 20),
};

/** Bytes for a person: the decimal units a disk is sold in. */
export function bytesText(n: number, fmt: Fmt): string {
    const units = ['B', 'kB', 'MB', 'GB', 'TB'];
    let v = n;
    let i = 0;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
    return `${fmt.num(Math.round(v * 10) / 10)} ${units[i]}`;
}

/** What needs attention besides the new version, which the card at the top already announces: once is enough. */
export const beyondUpdate = (items: AttentionItem[], updateInfo: { available?: boolean } | null): AttentionItem[] =>
    updateInfo?.available ? items.filter(i => i.key !== 'update') : items;

const TONE_ORDER = { bad: 0, warn: 1, info: 2 } as const;

/** Worst first; the server's order within one tone. */
export function attentionInOrder(items: AttentionItem[]): AttentionItem[] {
    return items
        .map((item, i) => ({ item, i }))
        .sort((a, b) => TONE_ORDER[a.item.tone] - TONE_ORDER[b.item.tone] || a.i - b.i)
        .map(x => x.item);
}

interface Words { icon: string; title: string; why?: string; code?: string; act?: string; after?: string[]; link?: { label: string; attrs: string } }

/** The service file of a native installation and the command that makes a change in it count: never translated. */
export const SERVICE_FILE = '/etc/systemd/system/lastboard.service';
/** The line that opens it for editing: what a person types, not only where the file is. */
export const EDIT_COMMAND = `sudo nano ${SERVICE_FILE}`;
export const RESTART_COMMAND = 'sudo systemctl daemon-reload && sudo systemctl restart lastboard';

/**
 * What to do about a setting that is read at start: where it lives depends on how Lastboard is installed.
 * The file and the command are not part of the sentence, so they are not interpolated into it: the translation
 * wraps every interpolated value in marks that say which way to read it, invisible, and a command copied with
 * one at its end is not a command any more (systemctl: unit "lastboard\u2069" not found).
 */
export function restartWords(install: unknown, t: T): Pick<Words, 'act' | 'after'> {
    return install === 'container'
        ? { act: t('attention.restart_container') }
        : { act: t('attention.restart_native'), after: [EDIT_COMMAND, RESTART_COMMAND] };
}

/** What each kind of item says: what is wrong, why it matters, the one thing to do. Null for a kind this page does not know. */
function words(item: AttentionItem, t: T, fmt: Fmt): Words | null {
    const p = item.params ?? {};
    switch (item.key) {
        case 'disk':
            return {
                icon: ICON.disk(14), title: t('attention.disk'),
                why: t('attention.disk_why', { free: bytesText(Number(p.free_bytes), fmt), total: bytesText(Number(p.total_bytes), fmt) }),
                act: t('attention.disk_act'),
            };
        case 'channels': {
            const why = failureText(String(p.reason ?? ''));
            return {
                icon: ICON.bell(14), title: t('attention.channels', { count: fmt.num(Number(p.count)) }),
                why: t('attention.channels_why', { names: String(p.names || typeLabel(p.type as ChannelType, t)), reason: t(why.key, why.params) }),
                link: { label: t('attention.channels_act'), attrs: 'href="#" data-action="attention-open-section" data-section="notifications"' },
            };
        }
        case 'socket':
            return p.trust_proxy
                ? { icon: ICON.pulse(14), title: t('attention.socket'), why: t('attention.socket_why'), act: t('attention.socket_act_host') }
                : { icon: ICON.pulse(14), title: t('attention.socket'), why: t('attention.socket_why'), code: 'TRUST_PROXY=true', ...restartWords(p.install, t) };
        case 'proxy':
            return { icon: ICON.warning(14), title: t('attention.proxy'), why: t('attention.proxy_why'), code: 'TRUST_PROXY=true', ...restartWords(p.install, t) };
        case 'https':
            return { icon: ICON.lock(14), title: t('attention.https'), why: t('attention.https_why'), act: t('attention.https_act') };
        case 'update':
            return {
                icon: ICON.update(14), title: t('attention.update', { version: String(p.version ?? '') }),
                link: { label: t('attention.update_act'), attrs: 'href="#" data-action="attention-open-update"' },
            };
        default:
            return null;
    }
}

/** Whether the list of what needs attention was read: until it is, an empty one does not mean that all is well. */
export type ListState = 'read' | 'loading' | 'failed';
export const NOTHING_LISTED: Record<ListState, string> = { read: 'attention.all_good', loading: 'general.loading', failed: 'attention.unknown' };

/** What needs the administrator, in a line: the worst by name and how many more there are. The rest is on its page. */
export function attentionRowHtml(items: AttentionItem[], t: T, fmt: Fmt, state: ListState = 'read'): string {
    const known = attentionInOrder(items).flatMap(item => words(item, t, fmt)?.title ?? []);
    const worst = attentionInOrder(items)[0]?.tone;
    return rowHtml({
        title: t('attention.title'),
        note: known.length === 0 ? t(NOTHING_LISTED[state])
            : [known[0], known.length > 1 ? t('attention.more', { count: fmt.num(known.length - 1) }) : ''].filter(Boolean).join(' · '),
        noteTone: known.length === 0 ? (state === 'read' ? 'ok' : undefined) : worst === 'bad' ? 'bad' : undefined,
        icon: 'check',
        to: 'about/needs',
    });
}

/**
 * A command or a setting to type, with a button that puts it on the clipboard: selecting it by hand is where a
 * character is lost. What is copied is the attribute, never read back out of the page.
 */
function codeCopy(text: string, t: T): string {
    const label = esc(t('attention.copy'));
    return `<span class="about-code"><code>${esc(text)}</code><button type="button" class="about-code__copy" data-action="copy-code" data-copy="${esc(text)}" data-done="${esc(t('attention.copied'))}" aria-label="${label}" title="${label}"><span class="about-code__ic">${ICON.copy(13)}</span><span class="about-code__ok">${ICON.check(13)}</span></button></span>`;
}

/** Every item, worst first, each with what is wrong, why it matters and the one thing to do. */
export function attentionListHtml(items: AttentionItem[], t: T, fmt: Fmt): string {
    return attentionInOrder(items).map(item => {
        const w = words(item, t, fmt);
        if (!w) return '';
        const fix = `${w.code ? codeCopy(w.code, t) : ''}${w.act ? `<span>${esc(w.act)}</span>` : ''}${(w.after ?? []).map(c => codeCopy(c, t)).join('')}${
            w.link ? `<a class="about-need__link" ${w.link.attrs}>${esc(w.link.label)}${ICON.chevron(14)}</a>` : ''}`;
        return `<div class="about-need about-need--${item.tone}" data-attention-item="${esc(item.key)}">
            <span class="about-need__mark">${w.icon}</span>
            <span class="about-need__text"><b>${esc(w.title)}</b>${w.why ? `<span>${esc(w.why)}</span>` : ''}${fix ? `<span class="about-need__fix">${fix}</span>` : ''}</span>
        </div>`;
    }).join('');
}

/** What "Copy for support" puts on the clipboard: what a bug report needs, in one language for anyone. */
export function supportText(d: ServerDetails): string {
    return [
        `Lastboard ${d.version ?? '?'}`,
        `${d.os ?? '?'} · ${d.go ?? '?'}`,
        `schema ${d.schema ?? '?'}`,
        d.config ? `proxy ${d.config.trust_proxy ? `on (${d.config.proxy_hops})` : 'off'} · https ${d.config.https ? 'yes' : 'no'}` : '',
    ].filter(Boolean).join('\n');
}

/** How the server stands, in a line, or that this time it could not be read. */
export function serverRowHtml(d: ServerDetails | null, t: T, fmt: Fmt, failed = false): string {
    const share = (label: string, used: number, total: number) => (total > 0 ? `${label}: ${fmt.num(Math.round((used / total) * 100))} %` : '');
    const h = d?.host;
    return rowHtml({
        title: t('server_info.title'),
        note: d ? [
            h ? share(t('server_info.cpu'), h.cpu_percent, 100) : '',
            h ? share(t('server_info.memory'), h.mem_used_bytes, h.mem_total_bytes) : '',
            d.disk_free_bytes !== undefined && d.disk_total_bytes !== undefined
                ? share(t('server_info.disk'), d.disk_total_bytes - d.disk_free_bytes, d.disk_total_bytes) : '',
        ].filter(Boolean).join(' · ') : failed ? t(NOTHING_LISTED.failed) : '…',
        icon: 'server',
        to: 'about/server',
    });
}

/** The installation and how it is set up, two to a line, and the copy for support where the clipboard cannot be written. */
export function serverInstallHtml(d: ServerDetails, t: T, fmt: Fmt): string {
    const c = d.config;
    const facts: Array<[string, string] | null> = [
        [t('server_info.version'), d.version || '—'],
        [t('server_info.platform'), [d.os, d.go].filter(Boolean).join(' · ') || '—'],
        d.database_bytes !== undefined ? [t('server_info.database'), [bytesText(d.database_bytes, fmt), d.schema !== undefined ? t('server_info.schema', { schema: fmt.num(d.schema) }) : ''].filter(Boolean).join(' · ')] : null,
        d.memory_bytes !== undefined ? [t('server_info.app_memory'), bytesText(d.memory_bytes, fmt)] : null,
        c ? [t('server_info.https'), t(c.https ? 'server_info.yes' : 'server_info.no')] : null,
        c ? [t('server_info.proxy'), c.trust_proxy ? t('server_info.proxy_yes', { hops: fmt.num(c.proxy_hops) }) : t('server_info.no')] : null,
        c ? [t('server_info.auth_proxy'), t(c.auth_proxy ? 'server_info.set' : 'server_info.not_set')] : null,
        // Only where the machine has a sensor to read: a virtual machine has none and a container usually sees none.
        d.host?.temperature !== undefined ? [t('server_info.temperature'), `${fmt.num(Math.round(d.host.temperature))} °C`] : null,
    ];
    return box(t('server_info.install'), `<dl class="about-facts">${facts.filter(f => f !== null).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`)
        + `<textarea class="about-support" id="support-text" readonly hidden rows="4" aria-label="${esc(t('server_info.copy'))}">${esc(supportText(d))}</textarea>`;
}

/** The machine: how much of each thing is in use and since when it runs. */
export function serverMachineHtml(d: ServerDetails, t: T, fmt: Fmt): string {
    const figure = (label: string, value: string, under: string, used?: number) => {
        const level = used === undefined ? '' : used >= 90 ? ' about-kpi--bad' : used >= 75 ? ' about-kpi--warn' : '';
        return `<div class="about-kpi${level}"><span class="about-kpi__k">${esc(label)}</span><b${used === undefined ? ' class="about-kpi__words"' : ''}>${value}</b>
            <span class="about-kpi__track">${used === undefined ? '' : `<i style="width:${Math.min(100, Math.max(0, used))}%"></i>`}</span><span class="about-kpi__s">${esc(under)}</span></div>`;
    };
    const share = (label: string, used: number, total: number) => {
        const percent = total > 0 ? Math.round((used / total) * 100) : 0;
        const [a = '', b = ''] = [bytesText(used, fmt), bytesText(total, fmt)];
        const unit = b.slice(b.lastIndexOf(' '));
        return figure(label, `${esc(fmt.num(percent))} <small>%</small>`, `${a.endsWith(unit) ? a.slice(0, -unit.length) : a} / ${b}`, percent);
    };
    const figures: string[] = [];
    if (d.host) {
        const h = d.host;
        const cpu = Math.round(h.cpu_percent);
        figures.push(figure(t('server_info.cpu'), `${esc(fmt.num(cpu))} <small>%</small>`, t('server_info.cores', { count: fmt.num(h.cores) }), cpu));
        figures.push(share(t('server_info.memory'), h.mem_used_bytes, h.mem_total_bytes));
    }
    if (d.disk_free_bytes !== undefined && d.disk_total_bytes !== undefined) {
        figures.push(share(t('server_info.disk'), d.disk_total_bytes - d.disk_free_bytes, d.disk_total_bytes));
    }
    if (d.uptime_seconds !== undefined) {
        figures.push(figure(t('server_info.uptime'), esc(fmt.span(d.uptime_seconds)), d.started_at !== undefined ? t('server_info.since', { date: fmt.date(d.started_at) }) : ''));
    }
    return figures.length === 0 ? '' : box(t('server_info.machine'), `<div class="about-kpis" style="--n:${figures.length}">${figures.join('')}</div>`);
}

/** What is known of the updates, as the card at the top tells it. */
export type HeroState = 'ok' | 'new' | 'busy' | 'fail' | 'member' | 'unknown';

export interface HeroInfo {
    available?: boolean;
    current_version?: string;
    latest_version?: string;
    release_notes?: string;
    check_error?: string;
}

export function heroState(info: HeroInfo | null, isAdmin: boolean, checking: boolean): HeroState {
    if (!isAdmin) return 'member';
    if (checking) return 'busy';
    if (!info) return 'unknown';
    if (info.available) return 'new';
    // A check that could not be made is never "up to date": that is the one thing it must not say.
    return info.check_error ? 'fail' : 'ok';
}

/** The words of the card: the version, the state of things in a line, and what a new version is about. */
export function heroTextHtml(state: HeroState, version: string, info: HeroInfo | null, t: T): string {
    const latest = info?.latest_version ?? '';
    const headline = state === 'new' ? parseReleaseNotes(info?.release_notes).title : '';
    const said: Record<HeroState, string> = {
        ok: t('settings.up_to_date'),
        new: t('update.have', { version }),
        busy: t('update.checking'),
        fail: state === 'fail' ? t(info?.check_error ?? '') : '',
        member: t('update.by_admin'),
        unknown: '',
    };
    return `<h2 class="about-hero__name" tabindex="-1">${state === 'new' ? esc(t('update.ready', { version: latest })) : `Lastboard <bdi class="about-hero__version">${esc(version || '…')}</bdi>`}</h2>
        ${said[state] ? `<p class="about-hero__state">${esc(said[state])}</p>` : ''}
        ${headline ? `<p class="about-hero__what" lang="en" dir="auto">${esc(headline)}</p>` : ''}`;
}

export function heroButtonHtml(state: HeroState, t: T): string {
    if (state === 'member') return '';
    return state === 'new'
        ? `<app-button variant="filled" data-action="perform-update">${esc(t('attention.update_act'))}</app-button>`
        : `<app-button variant="ghost" data-action="check-updates"${state === 'busy' ? ' disabled' : ''}>${esc(t('action.check_updates'))}</app-button>`;
}

/** The tiles gather behind the mark: at the start of a wide card, at the top of a narrow one. */
const WIDE: Focus = { x: 90, y: 89, reach: 300, hole: 62, after: 38 };
const NARROW: Focus = { x: 0, y: 68, reach: 210, hole: 50, below: 34 };

/**
 * The card at the top. Always the same size: only its words, its button and its state change, so the mark is not
 * drawn again and what lights up does it in place.
 */
export function heroHtml(state: HeroState, version: string, info: HeroInfo | null, t: T): string {
    return `<div class="about-hero" id="about-hero" data-state="${state}">
        ${tilesHtml(WIDE, NARROW)}
        <div class="about-hero__mark">${markHtml()}</div>
        <div class="about-hero__text" id="about-hero-text" aria-live="polite">${heroTextHtml(state, version, info, t)}</div>
        <div class="about-hero__act" id="about-hero-act">${heroButtonHtml(state, t)}</div>
    </div>`;
}
