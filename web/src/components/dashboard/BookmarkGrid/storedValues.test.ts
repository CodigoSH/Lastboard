import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// A stored item's content is not ours to trust: a shared board that is imported brings whatever it says. What
// the board and the edit windows write into their markup must not be able to leave the place it is written in.

let browser: StandIns;
let draw: (state: any) => string;
let editor: (data: any) => string;
let appearance: (presets: string[], color: any, width: number) => string;
let users: any;

beforeAll(async () => {
    browser = install();
    ({ template: draw } = await import('./BookmarkGrid.template'));
    ({ template: editor } = await import('../../ui/AddBookmarkModal/AddBookmarkModal.template'));
    ({ appearanceControlsTemplate: appearance } = await import('../../ui/WidgetConfigModal/WidgetConfigModal.template'));
    ({ userStore: users } = await import('../../../store/userStore'));
    // The store schedules an update check two seconds on; the stand-ins run it at once, and it has to finish while they are in place.
    await browser.updateCheckDone();
    users.getUser = () => ({ role: 'admin' });
});
afterAll(() => {
    delete users.getUser;
    browser.restore();
});

const BREAKOUT = '"><form action="//evil.test"><input name="p">';
const EXTRA_CSS = '#fff; background-image: url(//evil.test/x)';
const HOSTILE = [BREAKOUT, EXTRA_CSS];

const KINDS: [string, (content: object) => object[]][] = [
    ['a bookmark', content => [item('bookmark', content)]],
    ['a section', content => [item('section', content)]],
    ['a widget', content => [item('widget', { widgetId: 'clock', ...content })]],
    ['a bookmark inside a section', content => [item('section', {}), { ...item('bookmark', content), id: 8, parent_id: 7 }]],
];

const item = (type: string, content: object) => ({ id: 7, type, x: 1, y: 1, w: 1, h: 1, content: JSON.stringify(content) });
const board = (items: object[], isEditing = false) => draw({ bookmarks: items, isEditing, isLoading: false });

describe('the border of what is on the board', () => {
    for (const [kind, items] of KINDS) {
        for (const field of ['borderColor', 'borderWidth']) {
            test(`${field} of ${kind} adds neither markup nor styles of its own`, () => {
                for (const value of HOSTILE) {
                    expect(board(items({ [field]: value }))).not.toContain('evil.test');
                }
            });
        }

        test(`${kind} keeps the colour and width it was given`, () => {
            const html = board(items({ borderColor: '#EF4444', borderWidth: 2 }));
            expect(html).toContain('--edge: #EF4444;');
            expect(html).toContain('--edge-w: 2px;');
        });
    }

    const styled = (content: object, isEditing = false) => board([item('bookmark', content)], isEditing);

    test('takes a short colour, one with transparency and a width written as text', () => {
        expect(styled({ borderColor: '#abc' })).toContain('--edge: #abc;');
        expect(styled({ borderColor: '#11223344' })).toContain('--edge: #11223344;');
        expect(styled({ borderWidth: '3' })).toContain('--edge-w: 3px;');
        expect(styled({ borderWidth: 0 })).toContain('--edge-w: 0px;');
        expect(styled({ borderWidth: 10 })).toContain('--edge-w: 10px;');
    });

    test('leaves the theme its border when the value is not a colour or a width', () => {
        for (const borderColor of ['red', 'var(--accent)', '#12', '#123456789', ' #fff', '#fff;', ['#fff'], 5, null, '']) {
            expect(styled({ borderColor })).not.toContain('--edge:');
        }
        // An object whose toString is not a function cannot even be made text, and must not stop the board.
        for (const borderWidth of [11, 100, -1, 1.5, '2px', '12', '', null, true, {}, [2], { toString: 1 }]) {
            expect(styled({ borderWidth })).not.toContain('--edge-w:');
        }
    });

    test('a widget\'s look is written as it was chosen, and nothing else is', () => {
        const widget = (look: object, isEditing = false) => board([item('widget', { widgetId: 'api', look })], isEditing);
        const html = widget({ bg: 'solid', bgColor: '#1f2937', corners: 'round', line: 'side', accent: '#60a5fa' });
        expect(html).toContain('--tile-bg: #1f2937;');
        expect(html).toContain('--tile-r: 16px;');
        expect(html).toContain('bookmark-grid__card edge-side');
        expect(html).toMatch(/<widget-api[^>]*style="--text-main: #ffffff;[^"]*--accent: /);
        for (const evil of HOSTILE) expect(widget({ bg: 'solid', bgColor: evil, accent: evil, line: evil })).not.toContain('evil.test');
        // Written empty too, or a redraw would leave the colours of before on the widget it keeps.
        expect(widget({ bg: 'solid', bgColor: '#1f2937' }, true)).toMatch(/<widget-api[^>]*style=""/);
    });

    test('draws neither for the default grey, nor any while editing', () => {
        expect(styled({ borderColor: '#333333' })).not.toContain('--edge:');
        const editing = styled({ borderColor: '#ef4444', borderWidth: 2 }, true);
        expect(editing).not.toContain('--edge:');
        expect(editing).not.toContain('--edge-w:');
    });
});

describe('the line round a tile and its pill', () => {
    const css = readFileSync(`${import.meta.dir}/BookmarkGrid.css`, 'utf8');
    /** The declarations of the rule with exactly this selector. */
    const rule = (selector: string) => {
        const at = css.indexOf(`\n${selector} {`);
        expect(at).toBeGreaterThan(-1);
        return css.slice(at, css.indexOf('\n}', at));
    };
    const LINE = 'border: var(--edge-w) var(--edge-style) var(--edge, var(--card-border, transparent));';

    test('is drawn from the same values on the tile, the section and every pill', () => {
        for (const s of ['.bookmark-grid__card', '.bookmark-grid__section', '.section-title', '.bookmark-grid__card .widget-title', '.bookmark-grid__card.label-section .bookmark-grid__label']) {
            expect(rule(s)).toContain(LINE);
            expect(rule(s)).toContain('0 0 0 var(--edge-ring) var(--edge, transparent)');
        }
    });

    test('starts again at each tile, so what is inside a section does not take the section\'s', () => {
        for (const s of ['.bookmark-grid__card', '.bookmark-grid__section']) expect(rule(s)).toContain('--edge: initial;');
    });

    test('turns to the accent while a text is open for writing, whatever colour it was given', () => {
        expect(rule('.bookmark-grid__card:has(> [writing])')).toContain('--edge: var(--accent) !important;');
    });
});

describe('the corner of the status dot', () => {
    const dot = (statusPos: unknown) => board([item('bookmark', { statusCheck: true, statusPos })]);

    test('adds no markup of its own', () => {
        expect(dot(BREAKOUT)).not.toContain('evil.test');
    });

    for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
        test(`is ${corner} when that is the one stored`, () => {
            expect(dot(corner)).toContain(`status-pos-${corner}"`);
        });
    }

    test('adds no class for anything else, and the dot is still drawn', () => {
        for (const value of ['middle', 'top-right extra', 'off', '', 3, null]) {
            expect(dot(value)).toContain('status-indicator');
            expect(dot(value)).not.toContain('status-pos-');
        }
    });
});

const EDITOR = {
    title: 'Plex', url: 'plex.test', protocol: 'https://', selectedIcon: null, color: '', statusPosition: 'top-right',
    checkStatus: true, labelPosition: 'bottom', visibleTouch: true, borderWidth: 1,
};

describe('the window that edits a bookmark', () => {
    for (const field of ['title', 'labelPosition', 'color']) {
        test(`${field} adds neither markup nor styles of its own`, () => {
            for (const value of HOSTILE) {
                const html = editor({ ...EDITOR, [field]: value });
                expect(html).not.toContain('<form action');
                // Only the colour goes into a style; the others are text, which may say anything inside its quotes.
                if (field === 'color') expect(html).not.toContain('background-image: url(');
            }
        });
    }

    test('shows a title with quotes and signs whole, so saving keeps it', () => {
        const html = editor({ ...EDITOR, title: 'Disk "NAS" <1> & 2' });
        expect(html).toContain('value="Disk &quot;NAS&quot; &lt;1&gt; &amp; 2"');
    });

    test('shows a colour of its own as the custom one', () => {
        const html = editor({ ...EDITOR, color: '#123456' });
        expect(html).toContain('id="bookmark-borderColor" trigger-opacity="0" value="#123456"');
        expect(html).toContain('background-color: #123456');
    });
});

describe('the window that edits a widget or section', () => {
    test('the stored colour adds neither markup nor styles of its own', () => {
        for (const value of HOSTILE) {
            const html = appearance(['#ef4444'], value, 1);
            expect(html).not.toContain('evil.test');
        }
    });

    test('shows a colour of its own as the custom one', () => {
        const html = appearance(['#ef4444'], '#123456', 1);
        expect(html).toContain('id="widget-borderColor" trigger-opacity="0" value="#123456"');
        expect(html).toContain('background-color: #123456');
    });
});
