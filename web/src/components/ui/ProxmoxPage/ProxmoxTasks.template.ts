import { escapeHtml } from '../../../services/escape';
import { logLineLevel, taskLevel, taskStateKey, taskTypeKey, type FeedTask, type PxTask } from '../../../services/proxmoxTasks';
import { calmHtml, dotHtml, faceHtml, icon, symbolHtml, techHtml, type T } from '../infra/infra.template';

/**
 * The markup of the tasks and the system log, as pure functions.
 *
 * Everything in a task comes from the hypervisor — its type, the guest, the
 * user who started it, the message it ended with and every line of its log —
 * and goes through escapeHtml here and nowhere else. Text the page itself says
 * arrives through `t`, so these can be read and tested without the i18n
 * singleton.
 */

export type { T };

/** How the view formats what depends on the language. */
export interface Fmt {
    /** The hour of a moment, from Unix seconds. */
    clock: (sec: number) => string;
    /** The day of a moment: today and yesterday in words. */
    day: (sec: number) => string;
    /** A moment in full. */
    time: (sec: number) => string;
    /** A length of time, from seconds. */
    span: (sec: number) => string;
}

const e = escapeHtml;

/** The task's type in words, or as Proxmox wrote it. */
export function typeLabel(type: string, t: T): string {
    const key = taskTypeKey(type);
    return key ? t(key) : type;
}

const TONE = { up: 'ok', warn: 'warn', bad: 'bad' } as const;

/** Whose task it is: a machine by its name and face, or the node itself. */
export interface TaskOwner { name: string; face: string; node: boolean; /** It is on the page, so there is a panel to open. */ open: boolean }

/** One task as a row, with the place its log unfolds in; `seconds` is its duration, already worked out (null when unknown). */
export function taskRowHtml(task: FeedTask, seconds: number | null, owner: TaskOwner | null, t: T, fmt: Fmt): string {
    const running = task.state === 'running';
    const state = t(taskStateKey(task.state));
    const len = running ? state : seconds === null ? '' : fmt.span(seconds);
    const who = owner ? `<span class="row__who">${owner.node ? symbolHtml('server', 'sm') : faceHtml(owner.face, 'sm')}<span class="cut">${e(owner.name)}</span></span>` : '';
    return `<button type="button" class="row" data-task="${e(task.key)}" aria-expanded="false"><span role="img" title="${e(state)}" aria-label="${e(state)}">${dotHtml(TONE[taskLevel(task.state)], running)}</span><span class="row__time">${e(fmt.clock(task.start))}</span>
        <span class="row__t"><b>${e(typeLabel(task.type, t))}</b><span class="${task.state === 'error' ? 't-bad' : task.state === 'warning' ? 't-warn' : ''}">${owner ? `<span class="row__on">${e(owner.name)} · </span>` : ''}${task.message ? e(task.message) : techHtml(task.user)}</span></span>${who}
        <span class="row__r row__len${running ? ' t-warn' : ''}">${e(len)}</span>${icon('chevR', 14, 'turn')}</button><div class="fold" data-fold="${e(task.key)}"><div></div></div>`;
}

export interface TaskListSpec {
    tasks: FeedTask[];
    secondsOf: (task: PxTask) => number | null;
    /** Null for a task whose owner goes without saying: every one of them is of the same machine. */
    ownerOf: (task: FeedTask) => TaskOwner | null;
    /** How many are shown before the rest is offered. */
    limit: number;
    /** The days are written between the tasks. */
    days: boolean;
    /** Something was filtered out: an empty list says so instead of saying there are none. */
    filtered: boolean;
}

/** The list, the latest first and gathered by day, or the empty state. */
export function taskListHtml(o: TaskListSpec, t: T, fmt: Fmt): string {
    if (!o.tasks.length) return o.filtered ? calmHtml(t('proxmoxpage.tasks_none'), t('proxmoxpage.tasks_none_note')) : calmHtml(t('proxmox.tasks_empty'));
    let day = '';
    const rows = o.tasks.slice(0, o.limit).map(k => {
        const d = o.days ? fmt.day(k.start) : '';
        const head = d !== day ? `<div class="day">${e(d)}</div>` : '';
        day = d;
        return head + taskRowHtml(k, o.secondsOf(k), o.ownerOf(k), t, fmt);
    }).join('');
    const more = o.days && o.tasks.length > o.limit
        ? `<div class="foot"><span></span><button type="button" class="lnk" data-tasks-all>${e(t('monitorpage.view_all'))} (${o.tasks.length})</button></div>` : '';
    return rows + more;
}

/** What unfolds under a task: who began it and when, the way to its machine, and the log, filled in when it arrives. */
export function taskFoldHtml(task: FeedTask, openLabel: string, t: T, fmt: Fmt): string {
    return `<div class="tlog"><div class="tlog__h"><span class="cut">${techHtml(task.user)} · ${e(fmt.time(task.start))}</span><span class="pspacer"></span>
            ${openLabel ? `<button type="button" class="lnk" data-task-owner>${e(openLabel)}</button>` : ''}
            <button type="button" class="ibtn" data-task-copy disabled title="${e(t('dockerpage.copy'))}" aria-label="${e(t('dockerpage.copy'))}">${icon('copy', 14)}</button></div>
        <div class="logv__note" data-task-cut hidden>${e(t('proxmox.task_log_cut'))}</div>
        <div class="logbox" data-task-log role="log" aria-live="off" tabindex="0"></div></div>`;
}

/** A failure, in words. */
export function errorHtml(key: string, t: T, where = ''): string {
    return `<div class="err" role="alert">${icon('alert', 18)}<span>${where ? `<b>${e(where)}</b> ` : ''}${e(t(key))}</span></div>`;
}

/** One line of a log. */
export function logLineHtml(text: string): string {
    const lvl = logLineLevel(text);
    return `<div class="ll${lvl ? ` ll--${lvl}` : ''}"><span class="ll__x">${e(text)}</span></div>`;
}

/** All the lines of a log. */
export function logLinesHtml(lines: string[]): string {
    return lines.map(logLineHtml).join('');
}
