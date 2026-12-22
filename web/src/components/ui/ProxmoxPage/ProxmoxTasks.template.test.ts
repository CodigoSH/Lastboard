import { describe, expect, test } from 'bun:test';
import { logLineHtml, taskFoldHtml, taskListHtml, taskRowHtml, typeLabel, type TaskListSpec, type TaskOwner } from './ProxmoxTasks.template';
import type { FeedTask } from '../../../services/proxmoxTasks';

const t = (key: string) => `[${key}]`;
const fmt = { clock: (s: number) => `C${s}`, day: (s: number) => `day ${Math.floor(s / 1000)}`, time: (s: number) => `at ${s}`, span: (s: number) => `S${s}` };
const evil = '<img src=x onerror=alert(1)>';
const task = (over: Partial<FeedTask> = {}): FeedTask => ({
    upid: 'UPID:kprox:0000A1B2:00C0FFEE:6717A8B0:vzdump:106:root@pam:', type: 'vzdump', id: '106', user: 'root@pam', state: 'ok', start: 100, end: 160,
    scope: { host: 'h1', node: 'pve' }, key: 'k', ...over,
});
const owner = (over: Partial<TaskOwner> = {}): TaskOwner => ({ name: 'plex', face: '', node: false, open: true, ...over });

// Everything in a task is written by the hypervisor, so none of it may become markup.
describe('what the hypervisor wrote is text', () => {
    test('a log line', () => {
        const html = logLineHtml(`ERROR: ${evil}`);
        expect(html).not.toContain('<img');
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(html).toContain('ll--err');
    });

    test('every field of a task, in its row and in what unfolds under it', () => {
        const bad = task({ type: evil, id: evil, user: evil, message: evil, state: 'error', key: 'x" onclick="alert(1)' });
        for (const html of [taskRowHtml(bad, 60, owner({ name: evil }), t, fmt), taskRowHtml({ ...bad, message: '' }, 60, null, t, fmt), taskFoldHtml(bad, evil, t, fmt)]) {
            expect(html).not.toContain('<img');
            expect(html).not.toContain('" onclick="');
        }
    });
});

describe('typeLabel', () => {
    test('a known type has a word, an unknown one is shown as it came', () => {
        expect(typeLabel('vzdump', t)).toBe('[proxmox.task_type_backup]');
        expect(typeLabel('hamigrate', t)).toBe('hamigrate');
    });
});

describe('a task', () => {
    test('says when, what, whose and for how long, and its state is a name on the dot', () => {
        const html = taskRowHtml(task(), 60, owner(), t, fmt);
        for (const s of ['C100', '[proxmox.task_type_backup]', 'plex', 'S60', 'root@pam', 'dot--ok']) expect(html).toContain(s);
        expect(html).toMatch(/role="img" title="\[[^\]]+\]" aria-label="\[[^\]]+\]"/);
        expect(html).toContain('aria-expanded="false"');
        // On a phone there is no column for whose it is: it goes before who began it.
        expect(html).toContain('<span class="row__on">plex · </span>');
        expect(taskRowHtml(task(), 60, null, t, fmt)).not.toContain('row__on');
    });
    test('one that runs says so where the length would be; one that failed says why instead of who began it', () => {
        const going = taskRowHtml(task({ state: 'running', end: undefined }), 60, null, t, fmt);
        expect(going).toContain('dot--pulse');
        expect(going).not.toContain('S60');
        const failed = taskRowHtml(task({ state: 'error', message: 'job errors' }), 60, null, t, fmt);
        expect(failed).toContain('<span class="t-bad">job errors</span>');
        expect(failed).not.toContain('root@pam');
    });
    test('the way to its machine is offered only when there is one to open', () => {
        expect(taskFoldHtml(task(), 'View', t, fmt)).toContain('data-task-owner');
        expect(taskFoldHtml(task(), '', t, fmt)).not.toContain('data-task-owner');
    });
});

describe('the list of tasks', () => {
    const many = Array.from({ length: 22 }, (_, i) => task({ key: `k${i}`, start: 3000 - i * 100 }));
    const spec = (over: Partial<TaskListSpec> = {}): TaskListSpec => ({ tasks: many, secondsOf: () => 60, ownerOf: () => null, limit: 15, days: true, filtered: false, ...over });
    const rows = (html: string) => html.match(/data-task=/g)?.length ?? 0;

    test('shows the first and offers the rest, and then all of them', () => {
        const few = taskListHtml(spec(), t, fmt);
        expect(rows(few)).toBe(15);
        expect(few).toContain('data-tasks-all');
        expect(few).toContain('(22)');
        const all = taskListHtml(spec({ limit: Infinity }), t, fmt);
        expect(rows(all)).toBe(22);
        expect(all).not.toContain('data-tasks-all');
    });
    test('writes each day once, before its first task', () => {
        const html = taskListHtml(spec({ limit: Infinity }), t, fmt);
        expect([...html.matchAll(/class="day">([^<]+)/g)].map(m => m[1])).toEqual(['day 3', 'day 2', 'day 1', 'day 0']);
        expect(taskListHtml(spec({ days: false, limit: 4 }), t, fmt)).not.toMatch(/class="day"|data-tasks-all/);
    });
    test('an empty one says there are none, or that none passes the filter', () => {
        expect(taskListHtml(spec({ tasks: [] }), t, fmt)).toContain('[proxmox.tasks_empty]');
        const filtered = taskListHtml(spec({ tasks: [], filtered: true }), t, fmt);
        expect(filtered).toContain('[proxmoxpage.tasks_none]');
        expect(filtered).not.toContain('[proxmox.tasks_empty]');
    });
});
