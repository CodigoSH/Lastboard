import { describe, expect, test } from 'bun:test';
import { bookmarkContent, statusDot, validCodes, type BookmarkContentInput } from './bookmarkContent';

/**
 * What the editor wrote before it used bookmarkContent, copied as it was. The
 * function has to give exactly this for whatever the editor can hold, or a
 * bookmark saved after the change would not be the one saved before it.
 */
function editorBefore(s: {
    title: string; url: string; icon: string; iconName: string | null; checkStatus: boolean;
    proxmox: BookmarkContentInput['proxmox']; docker: BookmarkContentInput['docker'];
    statusPosition: string; visibleTouch: boolean; labelPosition: string; color: string; borderWidth: number;
}): string {
    return JSON.stringify({
        label: s.title,
        url: s.url,
        description: '',
        icon: s.icon,
        iconName: s.iconName,
        statusCheck: s.checkStatus,
        ...(s.proxmox ? { proxmox: s.proxmox } : {}),
        ...(s.docker ? { docker: s.docker } : {}),
        statusPos: s.checkStatus ? s.statusPosition : 'off',
        visibleTouch: s.visibleTouch,
        openInNewTab: true,
        labelPos: s.labelPosition,
        borderColor: s.color,
        borderWidth: s.borderWidth,
    });
}

type State = Parameters<typeof editorBefore>[0];
const base: State = {
    title: 'Plex', url: 'http://nas:32400', icon: '/api/icons/abc', iconName: 'plex', checkStatus: false,
    proxmox: null, docker: null, statusPosition: 'top-right', visibleTouch: true, labelPosition: 'bottom', color: '', borderWidth: 1,
};
const asInput = (s: State): BookmarkContentInput => ({
    label: s.title, url: s.url, icon: s.icon, iconName: s.iconName, statusCheck: s.checkStatus, proxmox: s.proxmox, docker: s.docker,
    statusPos: s.statusPosition, visibleTouch: s.visibleTouch, labelPos: s.labelPosition, color: s.color, borderWidth: s.borderWidth,
});

describe('bookmarkContent writes what the editor wrote', () => {
    const cases: [string, Partial<State>][] = [
        ['the plainest bookmark', {}],
        ['with its status checked, where the dot sits', { checkStatus: true, statusPosition: 'bottom-left' }],
        ['without a check the position is off whatever was chosen', { checkStatus: false, statusPosition: 'bottom-left' }],
        ['tied to a container', { docker: { host: 'h1', name: 'plex' } }],
        ['tied to a machine', { proxmox: { host: 'p1', node: 'pve', kind: 'lxc', vmid: 106 } }],
        ['with no icon picked', { icon: '', iconName: null }],
        ['with its name above, a colour and a thick border', { labelPosition: 'top', color: '#ff0000', borderWidth: 3 }],
        ['hidden on touch', { visibleTouch: false }],
    ];
    for (const [name, over] of cases) {
        test(name, () => {
            const s: State = { ...base, ...over };
            expect(bookmarkContent(asInput(s))).toBe(editorBefore(s));
        });
    }
});

describe('what the detector leaves out', () => {
    test('takes the editor\'s defaults', () => {
        const c = JSON.parse(bookmarkContent({ label: 'Plex', url: 'http://nas:32400' }));
        expect(c).toEqual({
            label: 'Plex', url: 'http://nas:32400', description: '', icon: '', iconName: null, statusCheck: false,
            statusPos: 'off', visibleTouch: true, openInNewTab: true, labelPos: 'bottom', borderColor: '', borderWidth: 1,
        });
    });
    test('a bookmark with its status checked takes the dot at the top right', () => {
        expect(JSON.parse(bookmarkContent({ label: 'a', url: 'http://a', statusCheck: true })).statusPos).toBe('top-right');
    });
    test('a link to a machine or a container is written only when there is one', () => {
        const c = JSON.parse(bookmarkContent({ label: 'a', url: 'http://a' }));
        expect('docker' in c).toBe(false);
        expect('proxmox' in c).toBe(false);
    });
});

describe('how a bookmark is checked', () => {
    const base: BookmarkContentInput = { label: 'a', url: 'http://a', statusCheck: true };
    const read = (i: BookmarkContentInput) => JSON.parse(bookmarkContent(i)) as Record<string, unknown>;

    test('a chosen kind and its codes are written, tidied', () => {
        expect(read({ ...base, checkType: 'http', okCodes: ' 200-299, 401 ' })).toMatchObject({ checkType: 'http', okCodes: '200-299, 401' });
    });

    test('the automatic check with no list writes nothing about checking', () => {
        const c = read({ ...base, checkType: '', okCodes: '  ' });
        expect('checkType' in c || 'okCodes' in c).toBe(false);
    });

    test('a port check keeps no codes, and a bookmark that is not checked keeps neither', () => {
        expect('okCodes' in read({ ...base, checkType: 'tcp', okCodes: '200' })).toBe(false);
        const off = read({ ...base, statusCheck: false, checkType: 'http', okCodes: '200' });
        expect('checkType' in off || 'okCodes' in off).toBe(false);
    });

    test('codes are read as the server reads them', () => {
        for (const ok of ['', '200', '200-299,401', ' 200 - 299 , 503 ']) expect(validCodes(ok)).toBe(true);
        for (const bad of ['abc', '99', '600', '300-200', '200-', '200,,401', '200;401', '1e2', Array(21).fill('200').join(',')]) {
            expect(validCodes(bad)).toBe(false);
        }
    });
});

describe('statusDot', () => {
    test('an imported bookmark, with the check and no position, opens with its dot on', () => {
        expect(statusDot({ statusCheck: true })).toEqual({ on: true, position: 'top-right' });
    });
    test('a saved position decides, as before', () => {
        expect(statusDot({ statusCheck: true, statusPos: 'bottom-left' })).toEqual({ on: true, position: 'bottom-left' });
        expect(statusDot({ statusCheck: false, statusPos: 'off' })).toEqual({ on: false, position: 'top-right' });
        expect(statusDot({ statusCheck: true, statusPos: 'off' })).toEqual({ on: false, position: 'top-right' });
        expect(statusDot({ statusPos: 'top-left' })).toEqual({ on: true, position: 'top-left' });
    });
    test('nothing said is no dot', () => {
        expect(statusDot({})).toEqual({ on: false, position: 'top-right' });
    });
    test('a position that is not a corner says nothing: the check decides, in the usual corner', () => {
        for (const statusPos of ['"><img src=x>', 'middle', 3 as unknown as string]) {
            expect(statusDot({ statusCheck: true, statusPos })).toEqual({ on: true, position: 'top-right' });
            expect(statusDot({ statusCheck: false, statusPos })).toEqual({ on: false, position: 'top-right' });
        }
    });
});
