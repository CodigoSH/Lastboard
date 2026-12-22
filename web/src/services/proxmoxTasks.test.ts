import { describe, expect, test } from 'bun:test';
import { countTasks, isTaskFilter, logLineLevel, mergeTasks, shouldPollLog, taskErrorKey, taskLevel, taskLogText, taskSeconds, taskTypeKey, type PxTask } from './proxmoxTasks';

describe('taskTypeKey', () => {
    test('the qemu and container spellings of one action share a word', () => {
        expect(taskTypeKey('qmstart')).toBe(taskTypeKey('vzstart'));
        expect(taskTypeKey('qmshutdown')).toBe(taskTypeKey('vzshutdown'));
        expect(taskTypeKey('qmigrate')).toBe(taskTypeKey('vzmigrate'));
        expect(taskTypeKey('vzdump')).toBe('proxmox.task_type_backup');
        expect(taskTypeKey('aptupdate')).toBe('proxmox.task_type_update');
        expect(taskTypeKey('imgcopy')).toBe('proxmox.task_type_diskcopy');
    });

    test('an unknown type, or an object property name, has no key', () => {
        expect(taskTypeKey('srvreload')).toBeNull();
        expect(taskTypeKey('constructor')).toBeNull();
        expect(taskTypeKey('')).toBeNull();
    });
});

describe('taskLevel', () => {
    test('ok is green, warning and running amber, error red', () => {
        expect(taskLevel('ok')).toBe('up');
        expect(taskLevel('warning')).toBe('warn');
        expect(taskLevel('running')).toBe('warn');
        expect(taskLevel('error')).toBe('bad');
    });
});

describe('taskSeconds', () => {
    test('a finished task is end minus start', () => {
        expect(taskSeconds({ start: 100, end: 160, state: 'ok' }, 9999)).toBe(60);
    });
    test('a running task counts up to now', () => {
        expect(taskSeconds({ start: 100, state: 'running' }, 190)).toBe(90);
    });
    test('a clock that says the task ends before it starts gives nothing', () => {
        expect(taskSeconds({ start: 200, end: 100, state: 'ok' }, 0)).toBeNull();
    });
});

describe('shouldPollLog', () => {
    test('asks again only for a running task, open, on a visible page', () => {
        expect(shouldPollLog({ running: true, open: true, hidden: false })).toBe(true);
        expect(shouldPollLog({ running: false, open: true, hidden: false })).toBe(false);
        expect(shouldPollLog({ running: true, open: false, hidden: false })).toBe(false);
        expect(shouldPollLog({ running: true, open: true, hidden: true })).toBe(false);
    });
});

describe('taskErrorKey', () => {
    test('a translation key is kept, anything else is a connection error', () => {
        expect(taskErrorKey(new Error('proxmox.forbidden'))).toBe('proxmox.forbidden');
        expect(taskErrorKey(new Error('boom'))).toBe('proxmox.connection_error');
        expect(taskErrorKey(null)).toBe('proxmox.connection_error');
    });
});

test('taskLogText joins lines with newlines', () => {
    expect(taskLogText(['a', 'b'])).toBe('a\nb');
});

describe('logLineLevel', () => {
    test('the verdicts Proxmox writes at the start of a line are tinted', () => {
        expect(logLineLevel('TASK ERROR: job errors')).toBe('err');
        expect(logLineLevel('ERROR: Backup of VM 100 failed')).toBe('err');
        expect(logLineLevel('WARN: no such disk')).toBe('warn');
        expect(logLineLevel('TASK WARNINGS: 1')).toBe('warn');
    });
    test('a line that only mentions an error is plain', () => {
        expect(logLineLevel('INFO: previous ERROR cleared')).toBe('');
        expect(logLineLevel('ERRORS=0')).toBe('');
        expect(logLineLevel('')).toBe('');
    });
});

describe('the tasks of several nodes as one list', () => {
    const mk = (upid: string, state: PxTask['state'], start: number): PxTask => ({ upid, type: 'vzdump', id: '100', user: 'root@pam', state, start });
    const at = (host: string, node: string, ...tasks: PxTask[]) => ({ scope: { host, node }, tasks });

    test('is the latest first, and each one knows the node it was read from', () => {
        const all = mergeTasks([at('h1', 'a', mk('u1', 'ok', 10), mk('u2', 'ok', 30)), at('h1', 'b', mk('u3', 'ok', 20))]);
        expect(all.map(k => `${k.upid}@${k.scope.node}`)).toEqual(['u2@a', 'u3@b', 'u1@a']);
    });
    test('a task two nodes of a cluster report is there once; the same id on two hypervisors is two tasks', () => {
        expect(mergeTasks([at('h1', 'a', mk('u1', 'ok', 10)), at('h1', 'b', mk('u1', 'ok', 10))])).toHaveLength(1);
        const two = mergeTasks([at('h1', 'a', mk('u1', 'ok', 10)), at('h2', 'a', mk('u1', 'ok', 10))]);
        expect(new Set(two.map(k => k.key)).size).toBe(2);
    });
    test('the filters count what runs and what failed; a warning is neither', () => {
        expect(countTasks([mk('1', 'ok', 1), mk('2', 'running', 2), mk('3', 'error', 3), mk('4', 'warning', 4)])).toEqual({ all: 4, running: 1, error: 1 });
        expect(['all', 'running', 'error', 'ok', undefined].map(isTaskFilter)).toEqual([true, true, true, false, false]);
    });
});
