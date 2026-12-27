import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The accent is any colour an account picks, and it is written with as well as drawn with. theme.css moves its
 * lightness for the words (`--accent-text`); this reads the limits from the sheet and works out what is left to read.
 */
const theme = readFileSync(join(import.meta.dir, '../../styles/theme.css'), 'utf8');

type Rgb = [number, number, number];
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const parse = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;

function withLightness(rgb: Rgb, move: (l: number) => number, cap: number): Rgb {
    const [r, g, b] = rgb.map(linear) as Rgb;
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = move(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s);
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const c = Math.hypot(a, bb);
    const k = c > cap ? cap / c : 1;
    const [A, B] = [a * k, bb * k];
    const l3 = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m3 = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s3 = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [
        4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
        -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
        -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
    ].map(v => gamma(Math.min(1, Math.max(0, v)))) as Rgb;
}

const luminance = (c: Rgb) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
function contrast(a: Rgb, b: Rgb) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
}
/** The accent's own wash at 10%: a hovered button, the role under a name. */
const wash = (accent: Rgb, under: Rgb) => accent.map((v, i) => v * 0.1 + under[i]! * 0.9) as Rgb;

const limits = [...theme.matchAll(/--accent-text: oklch\(from var\(--accent\) (min|max)\(l, ([\d.]+)\) min\(c, ([\d.]+)\) h\)/g)]
    .map(m => ({ kind: m[1], at: Number(m[2]), chroma: Number(m[3]) }));

const presets = ['#228be6', '#4c6ef5', '#15aabf', '#12b886', '#e8520e', '#fa5252', '#be4bdb'];
const custom: string[] = [];
for (const r of ['00', '80', 'ff']) for (const g of ['00', '80', 'ff']) for (const b of ['00', '80', 'ff']) custom.push(`#${r}${g}${b}`);

describe('the accent as text', () => {
    test('the sheet sets a ceiling on light and a floor on dark', () => {
        expect(limits.map(l => l.kind)).toEqual(['min', 'max']);
    });

    test.each(presets)('%s reads on a light card and on its own wash', (hex) => {
        const accent = parse(hex);
        const text = withLightness(accent, l => Math.min(l, limits[0]!.at), limits[0]!.chroma);
        expect(contrast(text, wash(accent, parse('#fafafa')))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, parse('#fafafa'))).toBeGreaterThanOrEqual(4.5);
    });

    test.each(presets)('%s reads on a dark card and on its own wash', (hex) => {
        const accent = parse(hex);
        const text = withLightness(accent, l => Math.max(l, limits[1]!.at), limits[1]!.chroma);
        expect(contrast(text, wash(accent, parse('#282828')))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, parse('#282828'))).toBeGreaterThanOrEqual(4.5);
    });

    test.each(custom)('%s, chosen by hand, reads on a card of either theme', (hex) => {
        const accent = parse(hex);
        expect(contrast(withLightness(accent, l => Math.min(l, limits[0]!.at), limits[0]!.chroma), parse('#fafafa'))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(withLightness(accent, l => Math.max(l, limits[1]!.at), limits[1]!.chroma), parse('#282828'))).toBeGreaterThanOrEqual(4.5);
    });
});

describe('white words on the accent', () => {
    const [, ceiling, cap] = theme.match(/--accent-fill: oklch\(from var\(--accent\) min\(l, ([\d.]+)\) min\(c, ([\d.]+)\) h\)/)!.map(Number) as Rgb;
    const sheet = (path: string) => readFileSync(join(import.meta.dir, path), 'utf8');

    test.each([...presets, ...custom])('they read on %s', (hex) => {
        expect(contrast(parse('#ffffff'), withLightness(parse(hex), l => Math.min(l, ceiling), cap))).toBeGreaterThanOrEqual(4.5);
    });

    test('the filled buttons are painted with it', () => {
        expect(sheet('../../styles/components.css')).toMatch(/\.premium-btn\.filled \{\s*background: var\(--accent-fill\)/);
        expect(sheet('../components/ui/Button/Button.css')).toMatch(/\.btn--filled \{\s*background: var\(--accent-fill\)/);
    });
});

describe('quiet text on a light board', () => {
    test('it reads on a card and on the page', () => {
        const dim = parse(theme.match(/--text-dim: (#[0-9a-f]{6})/)![1]!);
        for (const under of ['#fafafa', '#eeeeee']) expect(contrast(dim, parse(under))).toBeGreaterThanOrEqual(4.5);
    });
});

describe('a warning and a failure as text', () => {
    test.each(['danger', 'warning'])('%s reads on a card of either theme and on its own wash', (name) => {
        const [lightText, darkText] = [...theme.matchAll(new RegExp(`--${name}-text: (#[0-9a-f]{6})`, 'g'))].map(m => parse(m[1]!));
        const [light, dark] = [...theme.matchAll(new RegExp(`--${name}-color: (#[0-9a-f]{6})`, 'g'))].map(m => parse(m[1]!));
        for (const [text, fill, card] of [[lightText, light, parse('#fafafa')], [darkText, dark, parse('#282828')]] as [Rgb, Rgb, Rgb][]) {
            expect(contrast(text, card)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(text, wash(fill, card))).toBeGreaterThanOrEqual(4.5);
        }
    });
});

describe('success as text', () => {
    const lightText = theme.match(/--success-text: (#[0-9a-f]{6})/)![1]!;
    const lightFill = theme.match(/--success-color: (#[0-9a-f]{6})/)![1]!;
    const sheet = (path: string) => readFileSync(join(import.meta.dir, '../components/ui', path), 'utf8');

    test('it reads on a light card and on its own wash', () => {
        expect(contrast(parse(lightText), wash(parse(lightFill), parse('#fafafa')))).toBeGreaterThanOrEqual(4.5);
    });

    test.each([
        ['infra/infra.css', /\.chip--ok \{ color: var\(--success-text\)/],
    ] as const)('the words of %s use it', (path, rule) => {
        expect(sheet(path)).toMatch(rule);
    });
});
