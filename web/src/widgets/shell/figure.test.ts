import { describe, expect, test } from 'bun:test';
import { figureHtml, type FigureParts, type Shape } from './figure';

const shape = (more: Partial<Shape>): Shape => ({ figures: '', chart: '', levels: false, ...more });
const draw = (p: Partial<FigureParts>, s: Partial<Shape> = {}) => figureHtml({ label: 'CPU', value: '42', ...p }, shape(s));

describe('a figure', () => {
    test('is drawn as its widget does while nothing is chosen', () => {
        expect(draw({ share: 42, bar: true })).toContain('<div class="bar"><span style="width:42%"></span></div>');
        expect(draw({ share: 42 })).not.toContain('class="bar');
        expect(draw({ spacer: true })).toContain('class="bar none"');
        expect(figureHtml({ label: 'CPU', value: '42', share: 42, bar: true })).toBe(draw({ share: 42, bar: true }));
    });

    test('takes what its owner chose', () => {
        const p = { share: 42, bar: true, past: [1, 2, 3] };
        expect(draw(p, { figures: 'number' })).not.toMatch(/class="(bar|ring|spk)/);
        expect(draw({ share: 42 }, { figures: 'bar' })).toContain('width:42%');
        expect(draw(p, { figures: 'ring' })).toContain('stroke-dasharray="42 100"');
        expect(draw(p, { figures: 'spark' })).toMatch(/<svg class="spk"[^>]*><polyline points="0\.0,/);
    });

    test('keeps to a number where there is no whole to be a share of', () => {
        expect(draw({}, { figures: 'ring' })).toBe(draw({}));
        expect(draw({}, { figures: 'bar' })).not.toContain('<span style');
    });

    test('leaves a hole where nobody read, and draws nothing from a single reading', () => {
        const lines = (past: (number | null)[]) => draw({ past }, { figures: 'spark' }).match(/<polyline/g)?.length ?? 0;
        expect(lines([1, 2, null, 3, 4])).toBe(2);
        expect(lines([5])).toBe(0);
        expect(lines([])).toBe(0);
    });

    test('never draws less than nothing nor more than the whole', () => {
        expect(draw({ share: 140 }, { figures: 'ring' })).toContain('stroke-dasharray="100 100"');
        expect(draw({ share: -3, bar: true })).toContain('width:0%');
        expect(draw({ share: 0 }, { figures: 'ring' })).not.toContain('class="v"');
    });

    test('says what can be chosen for it, and how it is while nothing is', () => {
        expect(draw({ share: 1, strains: true, past: [], bar: true })).toContain('data-can="share spark level" data-own="bar"');
        expect(draw({ share: 1 })).toContain('data-can="share" data-own="number"');
        expect(draw({ strains: true })).not.toContain('data-can');
    });
});

describe('told by colours', () => {
    const tone = (share: number, more: Partial<FigureParts> = {}) => draw({ share, strains: true, bar: true, tone: 'acc', ...more }, { levels: true }).match(/<b class="(\w+)"/)![1];

    test('a share is green, amber from 70 and red from 90', () => {
        expect([0, 69.9, 70, 89.9, 90, 100].map(v => tone(v))).toEqual(['good', 'good', 'warn', 'warn', 'bad', 'bad']);
    });

    test('in place of what its widget warns about, on its bar, its ring and its line too', () => {
        expect(tone(65, { level: 'warn' })).toBe('good');
        for (const figures of ['bar', 'ring', 'spark'] as const) {
            expect(draw({ share: 95, strains: true, past: [1, 2] }, { levels: true, figures })).toMatch(/class="(bar|ring|spk) bad"/);
        }
    });

    test("by the owner's limits where the figure has them, rising or falling", () => {
        const limit = { k: 'cpu', n: 'CPU', d: [60, 90] as const, u: '%' };
        expect([59, 60, 90].map(v => tone(v, { limit }))).toEqual(['good', 'warn', 'bad']);
        const own = (share: number, limits: Shape['limits']) => draw({ share, strains: true, bar: true, limit }, { levels: true, limits }).match(/<b class="(\w+)"/)![1];
        expect(own(15, { cpu: [10, 20] })).toBe('warn');
        expect(own(25, { cpu: [30, 10] })).toBe('warn');
        expect(own(5, { cpu: [30, 10] })).toBe('bad');
        expect(own(50, { cpu: [30, 10] })).toBe('good');
        expect(own(15, { other: [10, 20] })).toBe('good');
    });

    test('a figure its widget always colours does so by its limits, without being told, and is marked for the settings', () => {
        const limit = { k: 'mem', n: 'RAM', d: [60, 90] as const, u: '%', a: 1 as const };
        const html = draw({ share: 15, strains: true, bar: true, limit }, { limits: { mem: [10, 20] } });
        expect(html).toContain('<div class="bar warn">');
        expect(html).toContain('data-limit="{&quot;k&quot;:&quot;mem&quot;');
        expect(draw({ strains: true, limit })).not.toContain('data-limit');
    });

    test('not where more is better, nor where there is no share', () => {
        expect(tone(99, { strains: false })).toBe('acc');
        expect(draw({ tone: 'acc', strains: true }, { levels: true })).toContain('<b class="acc">');
    });
});

describe('a gauge', () => {
    test('is three quarters of a circle, as full of them as the share', () => {
        const html = draw({ share: 50 }, { figures: 'gauge' });
        expect(html).toContain('<svg class="meter good"');
        // The track is 270 of 360 degrees; half of it is 135.
        expect(html).toContain('stroke-dasharray="75 100"');
        expect(html).toContain('stroke-dasharray="37.5 100"');
        expect(html).not.toContain('class="ring');
    });

    test('takes the colour of the limits it has passed', () => {
        expect(draw({ share: 75 }, { figures: 'gauge' })).toContain('class="meter warn"');
        expect(draw({ share: 95 }, { figures: 'gauge' })).toContain('class="meter bad"');
        expect(draw({ share: 75, limit: { k: 'x', n: 'x', d: [80, 95], u: '%' } }, { figures: 'gauge' })).toContain('class="meter good"');
    });

    test('is a plain figure where there is no share', () => {
        expect(draw({}, { figures: 'gauge' })).not.toContain('<svg');
    });
});

describe('a small line under a figure', () => {
    const past = [1, 4, 2, 5, 3];
    test('goes straight from reading to reading, or bends through them when asked', () => {
        expect(draw({ past }, { figures: 'spark' })).toContain('<polyline points=');
        const smooth = draw({ past }, { figures: 'spark', smooth: true });
        expect(smooth).toMatch(/<path d="M[^"]+C/);
        expect(smooth).not.toContain('<polyline');
    });
    test('two readings are a straight line whichever way', () => {
        expect(draw({ past: [1, 2] }, { figures: 'spark', smooth: true })).toContain('<polyline points=');
    });
});
