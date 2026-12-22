import { describe, expect, test } from 'bun:test';
import { countChanges, noteItemHtml, parseReleaseNotes } from './releaseNotes';

const FULL = `**Service widgets, and every widget yours**

Widgets show more the bigger they are.

### Fixed
- The border of a tile goes round its title too.

### Security
- Built with a newer Go.

### Added
- A **Service** widget:
  - **AdGuard Home**: queries.
  - **MySpeed**: the last test.
- **Views**: more of them.

### Removed
- The old presets.

### Changed
- Widgets keep their place.
`;

describe('the notes of a release', () => {
    test('headline, paragraph and every kind it has, always in the same order', () => {
        const n = parseReleaseNotes(FULL);
        expect(n.title).toBe('Service widgets, and every widget yours');
        expect(n.intro).toEqual(['Widgets show more the bigger they are.']);
        expect(n.kinds.map(k => k.id)).toEqual(['added', 'changed', 'fixed', 'security', 'removed']);
        expect(n.kinds.map(k => k.items.length)).toEqual([2, 1, 1, 1, 1]);
        expect(countChanges(n)).toBe(6);
    });

    test('a point under another belongs to it', () => {
        expect(parseReleaseNotes(FULL).kinds[0]!.items[0]).toEqual({
            text: 'A **Service** widget:', sub: ['**AdGuard Home**: queries.', '**MySpeed**: the last test.'],
        });
    });

    test('a release with one kind and one without a headline', () => {
        const n = parseReleaseNotes('### Fixed\n- One thing.');
        expect(n.title).toBe('');
        expect(n.kinds.map(k => [k.id, k.items.length])).toEqual([['fixed', 1]]);
    });

    test('a heading nobody planned is kept after the known ones, under its own name', () => {
        const n = parseReleaseNotes('## Known issues\n- A.\n## Fixed\n- B.');
        expect(n.kinds.map(k => k.name)).toEqual(['Fixed', 'Known issues']);
    });

    test('an empty heading is not a kind, and a repeated one is the same kind', () => {
        const n = parseReleaseNotes('### Added\n\n### Fixed\n- A.\n### Fixed\n- B.');
        expect(n.kinds.map(k => [k.id, k.items.length])).toEqual([['fixed', 2]]);
    });

    test('a long point cut in lines is one point', () => {
        expect(parseReleaseNotes('### Fixed\r\n- One\r\n  thing.\r\n- Two.').kinds[0]!.items.map(i => i.text)).toEqual(['One thing.', 'Two.']);
    });

    test('nothing to say is nothing, not a failure', () => {
        expect(parseReleaseNotes()).toEqual({ title: '', intro: [], kinds: [] });
    });

    test('pictures are left out, so opening the window asks no other server for one', () => {
        expect(JSON.stringify(parseReleaseNotes('### Added\n- See ![shot](https://x.test/a.png) this.'))).not.toContain('x.test');
    });
});

describe('one change as markup', () => {
    test('its name stands apart from what it does', () => {
        expect(noteItemHtml('**Weather**: up to six `places`.')).toBe('<b class="note-name">Weather</b>Up to six <code>places</code>.');
        expect(noteItemHtml('**Mute** a service.')).toBe('<strong>Mute</strong> a service.');
    });

    test('what the notes carry is text, never markup of their own', () => {
        for (const text of ['<img src=x onerror=1>', '**<img src=x>**: <script>1</script>']) {
            expect(noteItemHtml(text)).not.toMatch(/<(img|script)/);
        }
        expect(noteItemHtml('[x](javascript:alert(1))')).not.toContain('javascript:');
    });
});
