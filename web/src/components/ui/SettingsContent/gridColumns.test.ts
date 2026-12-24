import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// The control of the board's columns: what it draws for a stored value, and where its buttons stop.

let browser: StandIns;
let draw: typeof import('./SettingsContent.template').personalizationTemplate;

beforeAll(async () => {
    browser = install();
    ({ personalizationTemplate: draw } = await import('./SettingsContent.template'));
    await browser.updateCheckDone();
});
afterAll(() => browser.restore());

const control = (grid_columns: unknown) => draw({ language: 'en', accent_color: 'blue', theme: 'dark', grid_columns } as any, 'grid');
const disabled = (html: string) => [...html.matchAll(/data-step="(-?1)"[^>]*?\s(disabled)>/g)].map(m => m[1]);

describe('the columns of the board', () => {
    test('shows the stored number, marked among all the values', () => {
        const html = control(5);
        expect(html).toContain('style="--cols: 5; --fill: ');
        expect(html).toContain('<span class="on">5</span>');
        expect(html.match(/<span class="(on)?">\d+<\/span>/g)).toHaveLength(14);
        expect(disabled(html)).toEqual([]);
    });

    test('stops a button at each end', () => {
        expect(disabled(control(3))).toEqual(['-1']);
        expect(disabled(control(16))).toEqual(['1']);
    });

    test('keeps within its range, and to numbers, whatever was stored', () => {
        expect(control(99)).toContain('--cols: 16;');
        expect(control(1)).toContain('--cols: 3;');
        expect(control(undefined)).toContain('--cols: 12;');
        expect(control('"><img src=x>')).not.toContain('<img src=x>');
    });
});
