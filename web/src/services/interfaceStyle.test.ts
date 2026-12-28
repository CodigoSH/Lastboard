/**
 * The interface has one scale of corners, one typeface for words and no
 * shouting buttons. Each component writes its own CSS, which is how nineteen
 * different corner sizes had crept in, so the rules are read from the files.
 * What the user chooses for a tile (its shape, the letters of its figures) is
 * not a rule here: it arrives through custom properties.
 */
import { describe, expect, test } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../../..');
/** The widgets write theirs inside their TypeScript. */
const FILES = ['web/src/components/**/*.css', 'web/src/styles/*.css', 'web/styles/*.css', 'web/src/widgets/**/*.ts']
    .flatMap(p => [...new Glob(p).scanSync(ROOT)]).filter(p => !p.endsWith('.test.ts')).sort();

interface Rule { file: string; selector: string; body: string }

const RULES: Rule[] = FILES.flatMap(path => {
    const css = readFileSync(join(ROOT, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const file = path.split('/').pop() ?? path;
    return [...css.matchAll(/([^{};`]+)\{([^{}`]*)\}/g)]
        .map(m => ({ file, selector: (m[1] ?? '').trim().replace(/\s+/g, ' '), body: m[2] ?? '' }));
});
const name = (r: Rule): string => `${r.file} ${r.selector}`;

/** Drawn things, not boxes: strips, switches and scrollbars, plus the house tick and the names whose shape the user picks. */
const OWN_CORNER = [
    /track|about-meter|scrollbar-thumb|::after$|::before$/,
    /\.head__bar|\.bar$|\.beats i|\.legend i|\.slider$|__switch input|\.modal-switch input/,
    /\.look-pre i|\.look-cell/,
    /\.csec|\.ztr|\.lgw i|\.cdbar|\.hb i|\.pb( i)?$|\.rb( i)?$|\.lbar( i)?$|\.rng > u|\.runs i|\.tip \.k|\.cell i$|ServiceWidget\.ts \.sw$/,
    /\.bookmark-grid__label$|\.widget-title$|^BookmarkGrid\.css \.section-title$/,
    /\.tick, \.checkbox-char/,
    /\.mini__(bar|grid i)$/,
    // One of the tiles drawn behind the figure of a page, lit: it has their corner.
    /\.set-back$/,
];

describe('the corners of the interface', () => {
    test('there are styles to read', () => {
        expect(RULES.length).toBeGreaterThan(1000);
    });

    test('are one of the four of the scale', () => {
        const loose = RULES.filter(r => !OWN_CORNER.some(re => re.test(name(r)))).flatMap(r =>
            [...r.body.matchAll(/border(?:-[a-z]+)*-radius:\s*([^;]+)/g)]
                .map(m => (m[1] ?? '').trim())
                .filter(v => /\d(?:px|rem|em)/.test(v) && v !== 'calc(var(--radius) - 1px)')
                .map(v => `${name(r)}: ${v}`));
        expect(loose).toEqual([]);
    });

    test('the scale is 4, 6, 8 and 14', () => {
        const theme = readFileSync(join(ROOT, 'web/styles/theme.css'), 'utf8');
        for (const line of ['--radius-detail: 4px;', '--radius-pill: 6px;', '--radius: 8px;', '--radius-window: 14px;']) {
            expect(theme).toContain(line);
        }
    });
});

describe('buttons, tabs and titles', () => {
    test('are written as words, not in capitals', () => {
        const shouting = RULES.filter(r => /text-transform:\s*uppercase/.test(r.body))
            .filter(r => /cursor:\s*pointer/.test(r.body) || /(^|[\s,])\.(btn|ibtn|act|tab|tab-btn|tool|link|more|ptitle|premium-btn)\b|\.mdl__h h3/.test(r.selector))
            .map(name);
        expect(shouting).toEqual([]);
    });
});

/** Figures, codes and addresses. Anything else in the technical face has to be a label in capitals. */
const TECHNICAL = new Set([
    'AddBookmarkModal.css .form-group textarea', 'AddWidgetModal.css .menu small',
    'DetectServicesModal.css .head__count', 'DetectServicesModal.css .head__sel', 'DetectServicesModal.css .row__addr',
    'DetectServicesModal.css .row__url .addr', 'DetectServicesModal.css .tile--more',
    'MonitorPage.css .mmenu__c input',
    'SettingsContent.css .stepper__n', 'SettingsContent.css .grid-ctl__ticks', 'SettingsContent.css .about-need__fix code',
    'SettingsContent.css .two-factor__key code', 'SettingsContent.css .two-factor__codes', 'SettingsContent.css .set-pad p code',
    'SettingsContent.css .set-version',
    'UpdateModal.css .cmd code', 'UpdateModal.css .list code', 'WidgetConfigModal.css .host-version',
    'infra.css .mono', 'infra.css .tech', 'infra.css .ring b', 'infra.css .search kbd', 'infra.css .fchip .n',
    'infra.css .names code', 'infra.css .logbox', 'infra.css .mdl__n',
    'infra.css :is(.unit__sub, .task small, .task__main small, .fact > div) .tech, .tr .cell.tech',
    'shared.css .field-textarea',
    'blocks.ts .chart .axis', 'blocks.ts .plot .ext b', 'clockViews.css.ts .carc', 'clockViews.css.ts .zax',
    'clockViews.css.ts .cmini .d b', 'clockViews.css.ts .cmini .d span', 'healthView.ts .dkl span',
    'weatherViews.css.ts .hrs span', 'weatherViews.css.ts .hc', 'weatherViews.css.ts .cmp .cl',
    'MarkdownWidget.ts textarea.editor', 'noteFrame.ts .prose code', 'noteFrame.ts .prose pre',
]);

describe('the typefaces', () => {
    test('buttons and fields take the one around them, not the browser\'s', () => {
        const rule = RULES.find(r => r.file === 'shared.css' && r.selector === ':where(button, input, select, textarea)');
        expect(rule?.body).toContain('font-family: inherit;');
    });

    test('the technical one is kept for figures, codes, addresses and small capital labels', () => {
        const words = RULES.filter(r => /font(-family)?:[^;]*--font-mono/.test(r.body) && !/text-transform:\s*uppercase/.test(r.body))
            .map(name).filter(n => !TECHNICAL.has(n));
        expect(words).toEqual([]);
    });
});

describe('the windows', () => {
    const at = (file: string, selector: string) => RULES.filter(r => r.file === file && r.selector === selector);

    test('take their name, their cross and their backdrop from one place', () => {
        const own = RULES.filter(r => r.file !== 'shared.css' && r.file.endsWith('.css'))
            .filter(r => /^(dialog::backdrop|\.modal-title|\.modal-close(:hover|:focus)?|\.close-btn|\.btn-close)$/.test(r.selector))
            .filter(r => /(font-size|width|border|outline|transform):/.test(r.body)).map(name);
        expect(own).toEqual([]);
        for (const s of ['.dialog-base', '.dialog-base::backdrop', '.modal-title', '.modal-close']) expect(at('shared.css', s)).toHaveLength(1);
    });

    test('have a line under their name that is seen on both themes', () => {
        expect(RULES.filter(r => /border-(bottom|block-end)[^;]*rgba\(255, 255, 255/.test(r.body)).map(name)).toEqual([]);
    });

    test('whatever is pressed shows a ring when the keyboard is on it, and nobody outweighs it', () => {
        const ring = RULES.find(r => r.file === 'shared.css' && r.selector.startsWith(':is(button, summary') && r.selector.endsWith(':focus-visible'));
        expect(ring?.body).toContain('outline: 2px solid var(--accent-text)');
        expect(RULES.filter(r => /focus/.test(r.selector) && /outline:\s*(none|0)\s*!important/.test(r.body)).map(name)).toEqual([]);
    });
});
