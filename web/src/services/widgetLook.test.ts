import { describe, expect, test } from 'bun:test';
import {
    insideStyle, itemStyle, LOOK_PRESETS, lookParts, PLAIN_LOOK, presetLook, presetsOf, readLook, sameLook, styledLook, takesLightInk, tileClass, tileStyle, writeLook, type Look,
} from './widgetLook';

const look = (more: Partial<Look> = {}): Look => ({ ...PLAIN_LOOK, ...more });
const stored = (more: Partial<Look>) => { const c: Record<string, any> = {}; writeLook(c, look(more)); return c; };

describe('a look in a widget\'s content', () => {
    test('a widget nobody has touched has the plain one and stores nothing of it', () => {
        expect(readLook({})).toEqual(look());
        expect(readLook(null)).toEqual(look());
        expect(stored({})).toEqual({ borderColor: '', borderWidth: 1 });
    });

    test('a border chosen before there was anything else is still that border', () => {
        expect(readLook({ borderColor: '#EF4444', borderWidth: 2 })).toEqual(look({ edge: '#EF4444', width: 2 }));
        expect(readLook({ borderColor: '#333333' }).edge).toBe('');
        expect(readLook({ borderWidth: 0 }).width).toBe(0);
    });

    test('comes back as it was written, every part of it', () => {
        const all = look({ accent: '#60a5fa', second: '#4ade80', bg: 'tint', bgColor: '#f472b6', tint: 33, edge: '#facc15', width: 3, line: 'dashed', corners: 'round', text: 'large', figures: 'gauge', digits: 'mono', chart: 'heat', smooth: 'on', extremes: true, threshold: 'on', levels: true });
        expect(readLook(stored(all))).toEqual(all);
        expect(stored({ figures: 'gauge', digits: 'thin', smooth: 'on' }).look).toEqual({ figures: 'gauge', digits: 'thin', smooth: 'on' });
    });

    test("an option a widget has on by itself can be turned off, and true from before is on", () => {
        expect(readLook({ look: { smooth: true, threshold: 'off' } })).toMatchObject({ smooth: 'on', threshold: 'off' });
        expect(readLook({ look: { smooth: false, threshold: 'yes' } })).toMatchObject({ smooth: '', threshold: '' });
        expect(stored({ smooth: 'off' }).look).toEqual({ smooth: 'off' });
    });

    test('goes away when it is put back as it was', () => {
        const content: Record<string, unknown> = { text: 'mine', ...stored({ bg: 'solid', text: 'small' }) };
        writeLook(content, look());
        expect(content).toEqual({ text: 'mine', borderColor: '', borderWidth: 1 });
    });

    test('keeps the colour of a background only while there is one', () => {
        expect(stored({ bg: 'none', bgColor: '#123456', tint: 20 }).look).toEqual({ bg: 'none' });
        expect(stored({ bg: 'solid', bgColor: '#123456', tint: 20 }).look).toEqual({ bg: 'solid', bgColor: '#123456' });
    });

    test('lets nothing but colours and known words into a style', () => {
        // A whole colour first, short or long: what follows it must not come along.
        for (const start of ['#fff', '#ffffff']) {
            const evil = `${start}; background-image: url(//evil.test/x)"><b>`;
            const l = readLook({ borderColor: evil, borderWidth: evil, look: { accent: evil, second: evil, bg: evil, bgColor: evil, tint: evil, line: evil, corners: evil, text: evil, figures: evil, digits: evil, chart: evil, smooth: evil, extremes: evil, threshold: evil, levels: evil } });
            expect(l).toEqual(look());
        }
        for (const value of [null, 5, 'solid', [], true]) expect(readLook({ look: value })).toEqual(look());
        for (const tint of [5, 41, 12.5, NaN, null]) expect(readLook({ look: { bg: 'tint', tint } }).tint).toBe(PLAIN_LOOK.tint);
    });
});

describe('one-click styles', () => {
    test('each is told from the others, and none changes the size of the letters or what is drawn', () => {
        const names = Object.keys(LOOK_PRESETS);
        for (const a of names) {
            expect(presetLook(a, look({ text: 'large', accent: '#123456', figures: 'ring', chart: 'dots', levels: true, digits: 'mono', smooth: 'on', extremes: true, threshold: 'on' })))
                .toMatchObject({ text: 'large', figures: 'ring', chart: 'dots', levels: true, digits: 'mono', smooth: 'on', extremes: true, threshold: 'on' });
            for (const b of names) expect(sameLook(presetLook(a, look()), presetLook(b, look()))).toBe(a === b);
        }
    });
});

describe('the tile', () => {
    test('is the theme\'s when nothing was chosen, inside and out', () => {
        expect(tileStyle(look(), false)).toBe('--edge-w: 1px;');
        expect(insideStyle(look(), false, 'service')).toBe('');
        expect(tileClass(look(), false)).toBe('');
    });

    test('takes its ground, its edge and its corners', () => {
        expect(tileStyle(look({ bg: 'tint', bgColor: '#60a5fa', tint: 20 }), false)).toContain('--tile-bg: color-mix(in srgb, #60a5fa 20%, var(--surface));');
        expect(tileStyle(look({ bg: 'none' }), false)).toContain('--tile-bg: transparent; --card-shadow: 0 0 #0000;');
        expect(tileStyle(look({ corners: 'square' }), false)).toContain('--tile-r: 0px;');
        expect(tileStyle(look({ line: 'dashed' }), false)).toContain('--edge-style: dashed;');
        expect(tileClass(look({ line: 'side' }), false)).toBe(' edge-side');
    });

    // The board draws its own dashed edge and ground then; text written for a dark colour would be lost on them.
    test('keeps only its colours and letters while the board is edited', () => {
        const l = look({ bg: 'solid', bgColor: '#4ade80', edge: '#facc15', width: 3, line: 'side', corners: 'round' });
        expect(tileStyle(l, true)).toBe('');
        expect(tileClass(l, true)).toBe('');
        expect(insideStyle(l, true, 'api')).toBe('');
        expect(insideStyle({ ...l, accent: '#60a5fa', text: 'small' }, true, 'api')).toContain('--fs: 0.9;');
    });
});

describe('what is written over a plain colour', () => {
    test('is white or near-black, whichever reads better', () => {
        for (const dark of ['#000000', '#1f2937', '#7c3aed', '#b91c1c']) expect(takesLightInk(dark)).toBe(true);
        for (const pale of ['#ffffff', '#facc15', '#4ade80', '#9ca3af']) expect(takesLightInk(pale)).toBe(false);
        expect(insideStyle(look({ bg: 'solid', bgColor: '#1f2937' }), false, 'api')).toContain('--text-main: #ffffff;');
        expect(insideStyle(look({ bg: 'solid', bgColor: '#facc15' }), false, 'api')).toContain('--text-main: #0f172a;');
    });

    test('takes the place of an accent nobody could see there, and only then', () => {
        const unseen = '--accent: var(--text-main);';
        expect(insideStyle(look({ bg: 'solid', bgColor: '#4ade80' }), false, 'api')).toContain(unseen);
        expect(insideStyle(look({ bg: 'solid', bgColor: '#1f2937' }), false, 'api')).not.toContain(unseen);
        expect(insideStyle(look({ bg: 'solid', bgColor: '#ffffff' }), false, 'api')).not.toContain(unseen);
        expect(insideStyle(look({ bg: 'solid', bgColor: '#4ade80', accent: '#1f2937' }), false, 'api')).not.toContain(unseen);
    });
});

describe('the colours of the figures', () => {
    test('a pale one is deepened where the ground is light', () => {
        expect(insideStyle(look({ accent: '#facc15' }), false, 'api')).toContain('--accent: color-mix(in srgb, #facc15 var(--bright, 100%), black); --accent-rgb: 250, 204, 21;');
        expect(insideStyle(look({ accent: '#e8520e' }), false, 'api')).toContain('--accent: #e8520e;');
    });

    test('as words, it is the one for the theme only over the theme\'s own card', () => {
        const same = '--accent-text: var(--accent);';
        expect(insideStyle(look(), false, 'api')).not.toContain(same);
        expect(insideStyle(look({ accent: '#facc15' }), false, 'api')).toContain(same);
        for (const id of ['api', 'text']) expect(insideStyle(look({ bg: 'solid', bgColor: '#1f2937' }), false, id)).toContain(same);
        expect(insideStyle(look({ bg: 'solid', bgColor: '#1f2937' }), true, 'api')).not.toContain(same);
    });

    test('a ground of its own brings the words of a state too', () => {
        for (const bgColor of ['#1f2937', '#facc15']) {
            const style = insideStyle(look({ bg: 'solid', bgColor }), false, 'api');
            for (const word of ['--success-text', '--warning-text', '--danger-text']) expect(style).toContain(`${word}: #`);
        }
    });

    // The tick boxes of a note take the account's accent, as every other in the product: no look changes them.
    test('never reach a note, whose tick boxes are the house\'s', () => {
        for (const note of ['notepad', 'markdown']) {
            for (const name of Object.keys(LOOK_PRESETS)) expect(insideStyle(presetLook(name, look()), false, note)).not.toContain('--accent:');
            expect(insideStyle(look({ bg: 'solid', bgColor: '#4ade80', accent: '#60a5fa', text: 'large' }), false, note)).not.toMatch(/--accent:|--fs/);
            expect(lookParts(note)).toEqual({ accent: false, second: false, text: false });
        }
    });

    test('a second one is only for who draws two series', () => {
        expect(insideStyle(look({ second: '#e8520e' }), false, 'service')).toContain('--second: #e8520e;');
        expect(insideStyle(look({ second: '#e8520e' }), false, 'api')).toBe('');
    });
});

describe('a view', () => {
    test('is kept, and one nobody knows is the widget\'s own', () => {
        expect(readLook(stored({ view: 'analog' })).view).toBe('analog');
        expect(readLook({ look: { view: 'sideways' } }).view).toBe('');
        expect(stored({ view: '' })).toEqual({ borderColor: '', borderWidth: 1 });
    });

    test('is not carried by a saved style', () => {
        expect(styledLook(look({ view: 'grid' }), look({ view: 'analog' })).view).toBe('analog');
    });

    test('survives a quick style', () => {
        expect(presetLook('solid', look({ view: 'lined' })).view).toBe('lined');
    });

    test('gives the clock a colour, and the weather a second one for its rain', () => {
        expect(lookParts('clock').accent).toBe(true);
        expect(lookParts('clock', 'analog').accent).toBe(true);
        expect(lookParts('clock', 'classic').accent).toBe(true);
        // Rain is drawn under the curve of Now and in the columns of the hours; the other views have none.
        expect(['', 'figures', 'rain', 'wind', 'ranges', 'classic'].map(v => lookParts('weather', v).second)).toEqual([true, false, true, false, false, false]);
    });
});

describe("the limits of a widget's figures", () => {
    test('are kept by their key, both ways, and what cannot be a pair is left out', () => {
        const kept = stored({ limits: { cpu: [10, 20], free: [30, 10] } });
        expect(readLook(kept).limits).toEqual({ cpu: [10, 20], free: [30, 10] });
        expect(readLook({ look: { limits: { a: [5, 5], b: ['1', '2'], c: [1, 2, 3], d: [1, 2] } } }).limits).toEqual({ d: [1, 2] });
        expect(readLook({ look: { limits: [[1, 2]] } }).limits).toEqual({});
        expect(stored({ limits: {} })).toEqual({ borderColor: '', borderWidth: 1 });
        expect(sameLook(look({ limits: { cpu: [10, 20] } }), look({}))).toBe(false);
    });

    test('are not carried by a saved style', () => {
        const given = styledLook(look({ limits: { cpu: [10, 20] } }), look({ limits: { mem: [50, 60] } }));
        expect(given.limits).toEqual({ mem: [50, 60] });
    });
});

describe('paper', () => {
    test('is offered to notes only', () => {
        expect(presetsOf('notepad')).toEqual([...Object.keys(LOOK_PRESETS), 'yellow', 'blue']);
        expect(presetsOf('markdown')).toContain('blue');
        expect(presetsOf('clock')).toEqual(Object.keys(LOOK_PRESETS));
    });

    test('is a solid sheet with its edge, and dark letters read on it', () => {
        const yellow = presetLook('yellow', look());
        expect([yellow.bg, yellow.bgColor, yellow.edge]).toEqual(['solid', '#f7dd72', '#e3c450']);
        expect(takesLightInk(yellow.bgColor)).toBe(false);
        expect(takesLightInk(presetLook('blue', look()).bgColor)).toBe(false);
    });
});

describe('the letters of the figures', () => {
    test('are the widget\'s own until some are chosen', () => {
        expect(insideStyle(look(), false, 'service')).not.toContain('--fig-font');
        expect(insideStyle(look({ digits: 'mono' }), false, 'service')).toContain('--fig-font: var(--font-mono);');
        expect(insideStyle(look({ digits: 'thin' }), false, 'api')).toContain('--fig-weight: 200;');
        expect(insideStyle(look({ digits: 'round' }), false, 'weather')).toContain('--fig-weight: 600;');
    });
    test('mean nothing to a note, which has no figures', () => {
        expect(insideStyle(look({ digits: 'mono' }), false, 'notepad')).not.toContain('--fig-font');
    });
});

describe('the words, the name, the air and the saved styles', () => {
    test('nothing is kept while they are left alone', () => {
        const content: Record<string, unknown> = {};
        writeLook(content, PLAIN_LOOK);
        expect(content.look).toBeUndefined();
    });

    test('what was chosen comes back', () => {
        const chosen = look({ ink: '#ffffff', pill: 'fill', pillColour: '#facc15', alpha: 30, shadow: 'strong', density: 'loose' });
        const content: Record<string, unknown> = {};
        writeLook(content, chosen);
        expect(readLook(content)).toEqual(chosen);
    });

    test('what cannot be read is left at the theme’s', () => {
        const read = readLook({ look: { ink: 'red; }', pill: 'side', pillColour: 4, alpha: 100, shadow: 'x', density: 'huge' } });
        expect(read).toEqual(PLAIN_LOOK);
    });

    test('a tile takes the ground, the shadow and the name', () => {
        const css = tileStyle(look({ alpha: 40, shadow: 'strong', pill: 'fill', pillColour: '#facc15' }), false);
        expect(css).toContain('--tile-bg: color-mix(in srgb, var(--surface) 60%, transparent);');
        expect(css).toContain('--card-shadow: 0 14px 32px');
        expect(css).toContain('--pill-fill: #facc15; --pill-on: #0f172a;');
        expect(tileClass(look({ pill: 'bare', line: 'side' }), false)).toBe(' edge-side pill-bare');
        expect(tileClass(look({ pill: 'bare' }), true)).toBe('');
    });

    test('no background stays without one, whatever its transparency', () => {
        expect(tileStyle(look({ bg: 'none', alpha: 50 }), false)).toContain('--tile-bg: transparent;');
    });

    test('a plain colour the board shows through keeps the theme’s ink', () => {
        const through = look({ bg: 'solid', bgColor: '#60a5fa', alpha: 30 });
        expect(insideStyle(through, false, 'clock')).not.toContain('--text-main');
        expect(itemStyle(through, false)).not.toContain('--text-main');
        expect(insideStyle({ ...through, alpha: 25 }, false, 'clock')).toContain('--text-main');
    });

    test('the words take the colour chosen, over the ink of a plain background', () => {
        const css = insideStyle(look({ bg: 'solid', bgColor: '#000000', ink: '#4ade80' }), false, 'telemetry');
        expect(css.lastIndexOf('--text-main: #4ade80')).toBeGreaterThan(css.indexOf('--text-main: #ffffff'));
        expect(itemStyle(look({ ink: '#4ade80' }), false)).toContain('--text-main: #4ade80;');
    });

    test('an item’s name takes its own colour over a pill’s', () => {
        expect(itemStyle(look({ accent: '#60a5fa', pill: 'fill', pillColour: '#facc15' }), false)).toContain('--pill-fill: #60a5fa;');
        expect(itemStyle(look({ pill: 'fill', pillColour: '#facc15' }), false)).toContain('--pill-fill: #facc15;');
    });

    test('a saved style gives the rest of its look', () => {
        const style = look({ accent: '#f87171', bg: 'tint', density: 'tight', text: 'small', figures: 'bar' });
        expect(styledLook(style, look({ text: 'large', figures: 'ring', chart: 'bars' }))).toEqual(style);
    });
});

describe('a plain background seen through', () => {
    const pale = (alpha: number) => ({ ...PLAIN_LOOK, bg: 'solid' as const, bgColor: '#f8f9fa', alpha });

    test('still asks for dark words while most of it is there', () => {
        for (const alpha of [0, 20, 40]) expect(insideStyle(pale(alpha), false, 'api')).toContain('--text-main: #0f172a');
    });

    test('leaves the theme its own words once the board is what shows', () => {
        expect(insideStyle(pale(80), false, 'api')).not.toContain('--text-main');
    });
});

describe('a colour for each figure', () => {
    test('is kept when it is a colour, and left behind by a saved style', () => {
        const look = readLook({ look: { colours: { a: '#40c057', b: 'red; x' } } });
        expect(look.colours).toEqual({ a: '#40c057' });
        expect(styledLook(PLAIN_LOOK, look).colours).toEqual({ a: '#40c057' });
    });

    test('the main colour of an API widget reaches every figure', () => {
        expect(insideStyle({ ...PLAIN_LOOK, accent: '#40c057' }, false, 'api')).toContain('--fig-ink:');
        expect(insideStyle({ ...PLAIN_LOOK, accent: '#40c057' }, false, 'service')).not.toContain('--fig-ink');
    });
});

describe('the shape of the name on the border', () => {
    test('is round until one is chosen, and then comes back as it was written', () => {
        expect(tileClass(look(), false)).toBe('');
        expect(tileClass(look({ pillShape: 'soft' }), false)).toBe(' name-soft');
        expect(tileClass(look({ pillShape: 'square' }), false)).toBe(' name-square');
        expect(readLook(stored({ pillShape: 'text' })).pillShape).toBe('text');
        expect(readLook({ look: { pillShape: 'star' } }).pillShape).toBe('');
        expect(tileClass(look({ pillShape: 'soft' }), true)).toBe('');
    });

    test("'as the tile' takes its corners", () => {
        expect(tileClass(look({ pillShape: 'tile', corners: 'square' }), false)).toBe(' name-square');
        expect(tileClass(look({ pillShape: 'tile', corners: 'theme' }), false)).toBe(' name-soft');
        expect(tileClass(look({ pillShape: 'tile', corners: 'round' }), false)).toBe('');
    });

    test('has nothing to shape inside the tile or hidden, and a filled one cannot be its letters alone', () => {
        expect(tileClass(look({ pill: 'bare', pillShape: 'square' }), false)).toBe(' pill-bare');
        expect(tileClass(look({ pill: 'none', pillShape: 'text' }), false)).toBe(' pill-none');
        expect(tileClass(look({ pill: 'fill', pillShape: 'text' }), false)).toBe(' pill-fill');
        expect(tileClass(look({ pill: 'fill', pillShape: 'soft' }), false)).toBe(' pill-fill name-soft');
    });
});
