import { eventBus, EVENTS } from '../../../services/EventBus';
import { escapeHtml } from '../../../services/escape';
import { whenVisible } from '../../../services/whenVisible';
import { copyText } from '../../../services/copyText';
import { atBottom } from '../../../services/dockerPage';
import {
    mergeTasks, NO_SYSLOG_KEY, shouldPollLog, taskErrorKey, taskLogText, taskSeconds, TASK_LOG_MS,
    type FeedTask, type PxTask, type PxTaskLog, type TaskScope,
} from '../../../services/proxmoxTasks';
import { fetchJournal, fetchTaskLog, fetchTasks } from '../../../services/proxmoxTasksApi';
import { icon } from '../infra/infra.template';
import { errorHtml, logLinesHtml, taskFoldHtml, taskListHtml, type Fmt, type T, type TaskOwner } from './ProxmoxTasks.template';

/**
 * The readings of a node that run on their own clock: the tasks, with the log
 * of one of them, and the system log.
 *
 * Each view is one persistent element that the page moves between the places
 * where it is wanted. It keeps its own state, its own requests and its own
 * timers, and stops asking the moment nobody is looking at it — so the page
 * does not need to know what a UPID is.
 */

const e = escapeHtml;

export const FORBIDDEN_KEY = 'proxmox.forbidden';
const errorKey = (key: string): string => (key === FORBIDDEN_KEY ? 'proxmox.tasks_forbidden' : key);
const scopeKey = (s: TaskScope): string => `${s.host}/${s.node}/${s.vmid ?? ''}`;

/**
 * The tasks of the nodes given. A hypervisor answers for one node at a time, so each is asked on its own and the list
 * grows as they answer; one that fails says why and keeps none of the others from showing.
 */
export class TaskFeed {
    tasks: FeedTask[] = [];
    errors: { scope: TaskScope; key: string }[] = [];
    /** True until every node has said something. */
    waiting = false;
    private scopes: TaskScope[] = [];
    private readonly held = new Map<string, { tasks: PxTask[]; error: string }>();
    private timer: ReturnType<typeof setInterval> | null = null;
    private every = 0;
    private at = 0;
    private round = 0;

    constructor(private readonly changed: () => void) {}

    /** Reads these, again every `ms`. The same again changes nothing; what a node already said stays until it says something new. */
    show(scopes: TaskScope[], ms: number) {
        const same = scopes.map(scopeKey).join() === this.scopes.map(scopeKey).join();
        const fresh = Date.now() - this.at < ms;
        this.scopes = scopes;
        if (!same) {
            const wanted = new Set(scopes.map(scopeKey));
            for (const k of this.held.keys()) if (!wanted.has(k)) this.held.delete(k);
            this.gather();
        }
        if (!this.timer || this.every !== ms) {
            if (this.timer) clearInterval(this.timer);
            this.every = ms;
            this.timer = setInterval(whenVisible(() => { void this.load(); }), ms);
        }
        if (!same || !fresh) void this.load();
    }

    stop() {
        this.round++;
        if (this.timer) { clearInterval(this.timer); this.timer = null; }
        this.scopes = [];
        this.held.clear();
        this.at = 0;
        this.gather();
    }

    async load() {
        const round = ++this.round;
        this.at = Date.now();
        await Promise.all(this.scopes.map(async scope => {
            let out: { tasks: PxTask[]; error: string };
            try {
                out = { tasks: await fetchTasks(scope), error: '' };
            } catch (err) {
                // What it said before is still what is known about it.
                out = { tasks: this.held.get(scopeKey(scope))?.tasks ?? [], error: taskErrorKey(err) };
            }
            if (round !== this.round) return;
            this.held.set(scopeKey(scope), out);
            this.gather();
            this.changed();
        }));
    }

    private gather() {
        this.tasks = mergeTasks(this.scopes.map(scope => ({ scope, tasks: this.held.get(scopeKey(scope))?.tasks ?? [] })));
        this.errors = this.scopes.flatMap(scope => { const key = this.held.get(scopeKey(scope))?.error; return key ? [{ scope, key }] : []; });
        this.waiting = this.scopes.some(s => !this.held.has(scopeKey(s)));
    }
}

export interface TaskListOptions {
    /** How many are shown before "view all"; without days the list is a glance and has no such button. */
    limit: number;
    days: boolean;
    /** Whose a task is, and what opens it; null where it goes without saying. */
    ownerOf: (task: FeedTask) => TaskOwner | null;
    openOwner?: (task: FeedTask) => void;
    /** What the page leaves out; true keeps the task. */
    keep?: (task: FeedTask) => boolean;
}

/** The tasks of a feed as a list; choosing one unfolds its log under it. */
export class TaskList {
    readonly el: HTMLElement;
    private html = '';
    private all = false;
    private open: FeedTask | null = null;
    private log: PxTaskLog | null = null;
    private logErr = '';
    private logText = '';
    private logSeq = 0;
    /** The logSeq of the reading under way, or 0. */
    private logLoading = 0;
    private logTimer: ReturnType<typeof setInterval> | null = null;

    constructor(private readonly feed: TaskFeed, private readonly o: TaskListOptions, private readonly t: T, private readonly fmt: Fmt) {
        this.el = document.createElement('div');
        this.el.className = 'box__b';
        this.el.addEventListener('click', (ev) => {
            const el = ev.target as HTMLElement;
            const row = el.closest<HTMLElement>('[data-task]');
            if (row) { this.toggle(row.dataset.task || ''); return; }
            if (el.closest('[data-tasks-all]')) { this.all = true; this.paint(); return; }
            if (el.closest('[data-task-owner]')) { if (this.open) this.o.openOwner?.(this.open); return; }
            if (el.closest('[data-task-copy]')) void this.copy();
        });
    }

    /** Puts the list where it is wanted. An open log is not sent back to its top by it. */
    moveTo(slot: HTMLElement) {
        if (this.el.parentElement === slot) return;
        const top = this.el.querySelector('[data-task-log]')?.scrollTop ?? 0;
        slot.appendChild(this.el);
        const box = this.el.querySelector('[data-task-log]');
        if (box) box.scrollTop = top;
    }

    /** Forgets what was open: another machine's tasks begin folded. */
    reset() {
        this.fold();
        this.all = false;
        this.html = '';
        this.el.replaceChildren();
    }

    relabel() { this.html = ''; this.paint(); }

    /** Written only when what it says changed, so a refresh keeps the scroll, the eye and the open log where they were. */
    paint() {
        const now = Math.floor(Date.now() / 1000);
        const tasks = this.o.keep ? this.feed.tasks.filter(this.o.keep) : this.feed.tasks;
        const html = !this.feed.tasks.length && this.feed.waiting
            ? `<div class="calm">${e(this.t('general.loading'))}</div>`
            : !this.feed.tasks.length && this.feed.errors.length ? ''
                : taskListHtml({
                    tasks, secondsOf: k => taskSeconds(k, now), ownerOf: this.o.ownerOf, limit: this.all ? Infinity : this.o.limit, days: this.o.days,
                    filtered: tasks.length < this.feed.tasks.length,
                }, this.t, this.fmt);
        if (html === this.html) return;
        this.html = html;
        this.el.innerHTML = html;
        if (!this.open) return;
        // The one that was open is still, if it is still there; it says what is now known about it.
        const again = tasks.find(k => k.key === this.open!.key);
        if (again && this.foldOf(again.key)) { this.open = again; this.unfold(); } else this.fold();
    }

    private foldOf(key: string): HTMLElement | null {
        return [...this.el.querySelectorAll<HTMLElement>('[data-fold]')].find(f => f.dataset.fold === key) ?? null;
    }

    private toggle(key: string) {
        const was = this.open?.key;
        this.fold();
        if (was === key) return;
        const task = this.feed.tasks.find(k => k.key === key);
        if (!task) return;
        this.open = task;
        this.unfold();
        void this.loadLog(true);
    }

    private fold() {
        const f = this.open && this.foldOf(this.open.key);
        f?.classList.remove('on');
        f?.previousElementSibling?.setAttribute('aria-expanded', 'false');
        this.open = null;
        this.log = null;
        this.logErr = '';
        this.logSeq++;
        this.syncLogTimer();
    }

    private unfold() {
        const task = this.open!;
        const f = this.foldOf(task.key);
        if (!f) return;
        const owner = this.o.ownerOf(task);
        f.firstElementChild!.innerHTML = taskFoldHtml(task, owner?.open && this.o.openOwner ? this.t(owner.node ? 'proxmoxpage.view_node' : 'proxmoxpage.view_machine') : '', this.t, this.fmt);
        f.classList.add('on');
        f.previousElementSibling?.setAttribute('aria-expanded', 'true');
        this.logText = '';
        this.paintLog(true);
    }

    private async loadLog(first = false) {
        const task = this.open;
        if (!task) return;
        // One that takes longer than the timer is waited for: asked again each time, it never arrived.
        if (this.logLoading === this.logSeq && this.logLoading) return;
        const seq = this.logLoading = ++this.logSeq;
        const wasRunning = this.log?.running ?? false;
        try {
            const log = await fetchTaskLog(task.scope, task.upid);
            if (seq !== this.logSeq) return;
            this.log = log;
            this.logErr = '';
        } catch (err) {
            if (seq !== this.logSeq) return;
            this.logErr = taskErrorKey(err);
        }
        this.logLoading = 0;
        this.paintLog(first);
        this.syncLogTimer();
        // The task has just finished: the list should say so too.
        if (wasRunning && this.log && !this.log.running) void this.feed.load();
    }

    /** The log is asked again exactly while it is open, running and on a visible page. */
    private syncLogTimer() {
        const want = shouldPollLog({ running: this.log?.running === true, open: !!this.open, hidden: false });
        if (want && !this.logTimer) this.logTimer = setInterval(whenVisible(() => { void this.loadLog(); }), TASK_LOG_MS);
        if (!want && this.logTimer) { clearInterval(this.logTimer); this.logTimer = null; }
    }

    private paintLog(toBottom: boolean) {
        const f = this.open && this.foldOf(this.open.key);
        const box = f?.querySelector<HTMLElement>('[data-task-log]');
        if (!f || !box) return;
        const log = this.log;
        const t = this.t;
        const quiet = (key: string) => `<div class="note">${e(t(key))}</div>`;
        const html = this.logErr ? errorHtml(errorKey(this.logErr), t)
            : !log ? quiet('general.loading') : !log.lines.length ? quiet('proxmox.task_log_empty') : logLinesHtml(log.lines);
        if (html !== this.logText) {
            // Follow the end only when the reader is at it: reading up the log is not interrupted.
            const stay = toBottom || atBottom(box.scrollTop, box.clientHeight, box.scrollHeight);
            const keep = box.scrollTop;
            box.innerHTML = html;
            this.logText = html;
            box.scrollTop = stay ? box.scrollHeight : keep;
        }
        const cut = f.querySelector<HTMLElement>('[data-task-cut]');
        if (cut) cut.hidden = log?.truncated !== true;
        const copy = f.querySelector<HTMLButtonElement>('[data-task-copy]');
        if (copy) copy.disabled = !log?.lines.length;
    }

    private async copy() {
        const lines = this.log?.lines;
        if (!lines?.length) return;
        if (await copyText(taskLogText(lines))) eventBus.emit(EVENTS.NOTIFY, { message: this.t('dockerpage.copied'), type: 'success' });
    }
}

/** What could not be read, one line each. When it is the same everywhere it is said once. */
export function feedErrorsHtml(feed: TaskFeed, nodes: number, t: T): string {
    const keys = new Set(feed.errors.map(x => x.key));
    if (nodes > 1 && feed.errors.length === nodes && keys.size === 1) return errorHtml(errorKey(feed.errors[0].key), t);
    return feed.errors.map(x => errorHtml(errorKey(x.key), t, nodes > 1 ? x.scope.node : '')).join('');
}

/** The last lines of a node's system log. */
export class JournalPanel {
    readonly el: HTMLElement;
    private target: { host: string; node: string } | null = null;
    private lines: string[] | null = null;
    private err = '';
    private seq = 0;

    constructor(private readonly t: T) {
        this.el = document.createElement('div');
        this.el.className = 'panel-journal';
        this.el.addEventListener('click', (ev) => {
            const el = ev.target as HTMLElement;
            if (el.closest('[data-sj-refresh]')) { void this.load(true); return; }
            if (el.closest('[data-sj-copy]')) void this.copy();
        });
    }

    show(target: { host: string; node: string } | null) {
        if (target && this.target && target.host === this.target.host && target.node === this.target.node) return;
        this.stop();
        if (!target) return;
        this.target = target;
        this.shell();
        this.paint(true);
        void this.load(true);
    }

    stop() {
        this.seq++;
        this.target = null;
        this.lines = null;
        this.err = '';
        this.el.replaceChildren();
    }

    relabel() {
        if (!this.target) return;
        this.shell();
        this.paint(false);
    }

    private shell() {
        const t = this.t;
        this.el.innerHTML = `
            <div class="logv logv--box">
                <div class="logv__bar">
                    <b class="cut">${e(this.target?.node ?? '')}</b><span class="pspacer"></span>
                    <button type="button" class="ibtn" data-sj-refresh>${icon('refresh', 14)}<span>${e(t('monitor.refresh'))}</span></button>
                    <button type="button" class="ibtn" data-sj-copy disabled>${icon('copy', 14)}<span>${e(t('dockerpage.copy'))}</span></button>
                </div>
                <div class="sj-body"></div>
            </div>`;
    }

    private async load(toBottom: boolean) {
        const target = this.target;
        if (!target) return;
        const seq = ++this.seq;
        const btn = this.el.querySelector<HTMLButtonElement>('[data-sj-refresh]');
        if (btn) btn.disabled = true;
        try {
            const lines = await fetchJournal(target.host, target.node);
            if (seq !== this.seq) return;
            this.lines = lines;
            this.err = '';
        } catch (err) {
            if (seq !== this.seq) return;
            this.err = taskErrorKey(err);
        }
        this.paint(toBottom);
    }

    private paint(toBottom: boolean) {
        const body = this.el.querySelector('.sj-body');
        if (!body) return;
        const t = this.t;
        const quiet = (key: string) => `<div class="calm">${e(t(key))}</div>`;
        let html: string;
        // Not a failure: the system log is optional, and says what it takes.
        if (this.err === NO_SYSLOG_KEY) html = quiet('proxmox.syslog_optional');
        else if (this.err) html = `<div class="logv__state">${errorHtml(this.err, t)}</div>`;
        else if (!this.lines) html = quiet('general.loading');
        else if (!this.lines.length) html = quiet('proxmox.syslog_empty');
        else html = `<div class="logbox sj-box" role="log" aria-live="off" tabindex="0">${logLinesHtml(this.lines)}</div>`;
        body.innerHTML = html;
        const box = this.el.querySelector('.sj-box');
        if (box && toBottom) box.scrollTop = box.scrollHeight;
        const refresh = this.el.querySelector<HTMLButtonElement>('[data-sj-refresh]');
        // A refresh while nothing has answered yet would only race itself.
        if (refresh) refresh.disabled = !this.lines && !this.err;
        const copy = this.el.querySelector<HTMLButtonElement>('[data-sj-copy]');
        if (copy) copy.disabled = !this.lines?.length;
    }

    private async copy() {
        const lines = this.lines;
        if (!lines?.length) return;
        if (await copyText(taskLogText(lines))) eventBus.emit(EVENTS.NOTIFY, { message: this.t('dockerpage.copied'), type: 'success' });
    }
}
