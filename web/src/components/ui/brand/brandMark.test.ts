import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { markHtml, PIECES, presence, tilesHtml, type Focus } from './brandMark';

const brand = readFileSync(join(import.meta.dir, '../../../../public/images/brand/lastboard.svg'), 'utf8');
const css = readFileSync(join(import.meta.dir, 'brandMark.css'), 'utf8');

describe('the mark in pieces', () => {
    test('is the one the brand file draws', () => {
        const mark = markHtml();
        const corner = brand.match(/ d="([^"]+)"/)?.[1] ?? 'missing';
        expect(mark.split(corner)).toHaveLength(5);
        const boxes = brand.match(/<rect [^/]*/g) ?? [];
        expect(boxes).toHaveLength(3);
        for (const r of boxes) expect(mark).toContain(r.replace('<rect ', ''));
        expect(mark).toContain(brand.match(/cx="[^"]+" cy="[^"]+" r="[^"]+"/)?.[0] ?? 'missing');
        for (const colour of ['#E8520E', '#B91C1C']) {
            expect(brand).toContain(colour);
            expect(css).toContain(colour.toLowerCase());
        }
    });

    test('has the pieces the update lights up', () => {
        expect(markHtml().match(/class="lb-mark__piece/g)).toHaveLength(PIECES);
    });
});

describe('the tiles behind it', () => {
    const focus: Focus = { x: 0, y: 100, reach: 180, hole: 40, below: 44 };

    test('leave the mark alone and stay out of the words', () => {
        expect(presence(0, 100, focus)).toBe(0);
        expect(presence(70, 100, focus)).toBeGreaterThan(0.4);
        expect(presence(70, 180, focus)).toBe(0);
        expect(presence(200, 100, focus)).toBe(0);
        expect(presence(170, 0, { x: 0, y: 0, reach: 300, hole: 60, after: 40 })).toBe(0);
    });

    test('are the same board every time', () => {
        const html = tilesHtml(focus, { ...focus, y: 200 });
        expect(html).toBe(tilesHtml(focus, { ...focus, y: 200 }));
        expect(html.match(/<rect/g)!.length).toBeGreaterThan(60);
        expect(html).not.toContain('NaN');
    });
});
