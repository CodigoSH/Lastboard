import { describe, it, expect } from 'bun:test';
import { isSafeSanitizerUrl, DEFAULT_CONFIG, HTMLSanitizer, notepadSanitizer } from './htmlSanitizer';

/**
 * The full DOM-based sanitize() relies on DOMParser, which is unavailable in
 * bun's zero-dependency test environment, so what is tested here is what it
 * decides with: the scheme of an address, as a pure function, and what is left
 * of an element's attributes, on an element with nothing but its attributes.
 */
const SCHEMES = ['http', 'https', 'mailto'];

describe('isSafeSanitizerUrl', () => {
    it('allows http/https/mailto', () => {
        expect(isSafeSanitizerUrl('http://x.com', SCHEMES)).toBe(true);
        expect(isSafeSanitizerUrl('https://x.com/a?b=1', SCHEMES)).toBe(true);
        expect(isSafeSanitizerUrl('mailto:a@b.com', SCHEMES)).toBe(true);
    });

    it('treats relative paths and anchors as safe (no scheme)', () => {
        expect(isSafeSanitizerUrl('/images/logo.png', SCHEMES)).toBe(true);
        expect(isSafeSanitizerUrl('#section', SCHEMES)).toBe(true);
        expect(isSafeSanitizerUrl('foo/bar.png', SCHEMES)).toBe(true);
    });

    it('blocks javascript: and vbscript:', () => {
        expect(isSafeSanitizerUrl('javascript:alert(1)', SCHEMES)).toBe(false);
        expect(isSafeSanitizerUrl('JavaScript:alert(1)', SCHEMES)).toBe(false);
        expect(isSafeSanitizerUrl('  javascript:alert(1)', SCHEMES)).toBe(false);
        expect(isSafeSanitizerUrl('vbscript:msgbox(1)', SCHEMES)).toBe(false);
    });

    it('reads the scheme as the browser does, whatever is hidden in it', () => {
        for (const url of ['java\tscript:alert(1)', 'java\nscript:alert(1)', 'java\r\nscript:alert(1)', '\u0001javascript:alert(1)', 'javascript\t:alert(1)', '\u0000 \tvbscript:x'])
            expect(isSafeSanitizerUrl(url, SCHEMES)).toBe(false);
        expect(isSafeSanitizerUrl('htt\nps://x.com', SCHEMES)).toBe(true);
        expect(isSafeSanitizerUrl('notes/12:30\tplan', SCHEMES)).toBe(true);
    });

    it('allows data: only for images', () => {
        expect(isSafeSanitizerUrl('data:image/png;base64,AAAA', SCHEMES)).toBe(true);
        expect(isSafeSanitizerUrl('data:image/svg+xml,<svg/>', SCHEMES)).toBe(true);
    });

    it('blocks non-image data: URIs, including the no-"script"-substring bypass', () => {
        // Previously passed because it lacks the literal substring "script".
        expect(isSafeSanitizerUrl('data:text/html,<img src=x onerror=alert(1)>', SCHEMES)).toBe(false);
        expect(isSafeSanitizerUrl('data:text/html,<script>alert(1)</script>', SCHEMES)).toBe(false);
    });

    it('blocks unknown schemes', () => {
        expect(isSafeSanitizerUrl('file:///etc/passwd', SCHEMES)).toBe(false);
        expect(isSafeSanitizerUrl('ftp://x', SCHEMES)).toBe(false);
    });
});

describe('allowlist for the markdown checkbox', () => {
    // A task list is the only place an <input> survives sanitising, and the
    // parser writes it disabled because ticking it saves nothing. When
    // `disabled` was missing from this list the attribute was stripped, so the
    // box could be clicked and silently reverted on the next render.
    const attrs = DEFAULT_CONFIG.allowedAttrs['input'];

    it('keeps a task-list checkbox disabled', () => {
        expect(attrs).toContain('disabled');
    });

    it('keeps the field identifiable, so the browser stops reporting it', () => {
        expect(attrs).toContain('name');
    });

    it('still allows nothing but the checkbox attributes it needs', () => {
        expect([...attrs].sort()).toEqual(['checked', 'disabled', 'id', 'name', 'type']);
    });

    it('allows a horizontal rule, so Markdown "---" survives', () => {
        // The parser emits <hr /> for "---"; leaving the tag off this list
        // meant the rule was written, rendered and then quietly removed.
        expect(DEFAULT_CONFIG.allowedTags).toContain('hr');
    });
});

describe('what is left of an element', () => {
    const cleaned = (sanitizer: HTMLSanitizer, tag: string, attrs: Record<string, string>): Record<string, string> => {
        const left = { ...attrs };
        const element = {
            tagName: tag.toUpperCase(),
            get attributes() { return Object.entries(left).map(([name, value]) => ({ name, value })); },
            removeAttribute(name: string) { delete left[name]; },
            setAttribute(name: string, value: string) { left[name] = value; },
            hasAttribute: (name: string) => name in left,
        };
        (sanitizer as unknown as { cleanAttributes(el: unknown): void }).cleanAttributes(element);
        return left;
    };

    for (const [name, sanitizer] of [['Markdown', new HTMLSanitizer()], ['the notepad', notepadSanitizer]] as const) {
        it(`keeps no attribute that runs something, in ${name}`, () => {
            const left = cleaned(sanitizer, 'img', { src: '/a.png', onerror: 'x()', onload: 'x()', srcdoc: 'x', formaction: 'x' });
            expect(Object.keys(left).filter((k) => k !== 'src')).toEqual([]);
            expect(cleaned(sanitizer, 'a', { ONCLICK: 'x()', href: 'javascript:x()' })).toEqual({});
        });

        it(`gives a link that opens a tab no way back to this one, in ${name}`, () => {
            const left = cleaned(sanitizer, 'a', { href: 'https://x.com', target: '_blank', rel: 'opener' });
            expect(left).toEqual({ href: 'https://x.com', target: '_blank', rel: 'noopener noreferrer' });
        });
    }

    it('lets no field through but a checkbox', () => {
        expect(cleaned(new HTMLSanitizer(), 'input', { type: 'password', value: 'x' })).toEqual({ type: 'checkbox' });
    });
});
