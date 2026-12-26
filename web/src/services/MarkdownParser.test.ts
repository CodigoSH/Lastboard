import { describe, it, expect } from 'bun:test';
import { MarkdownParser } from './MarkdownParser';

/**
 * Characterization tests for MarkdownParser.
 * These document the CURRENT behavior of the parser so any future refactor
 * that changes the output is caught immediately. They are not a spec of what
 * the parser "should" do — they freeze what it does today.
 */
describe('MarkdownParser', () => {
    describe('empty / falsy input', () => {
        it('returns empty string for empty input', () => {
            expect(MarkdownParser.parse('')).toBe('');
        });

        it('returns empty string for whitespace-only that is falsy after coercion', () => {
            // Only the falsy guard returns early; a space is truthy and goes through the pipeline.
            expect(MarkdownParser.parse(' ')).toBe(' ');
        });
    });

    describe('HTML escaping (XSS safety)', () => {
        it('escapes ampersand, angle brackets, quotes and apostrophes', () => {
            expect(MarkdownParser.parse('&')).toBe('&amp;');
            expect(MarkdownParser.parse('a < b > c')).toBe('a &lt; b &gt; c');
            expect(MarkdownParser.parse('"quoted"')).toBe('&quot;quoted&quot;');
            expect(MarkdownParser.parse("it's")).toBe('it&#039;s');
        });

        it('neutralizes a raw script tag by escaping it', () => {
            const out = MarkdownParser.parse('<script>alert(1)</script>');
            expect(out).toContain('&lt;script&gt;');
            expect(out).not.toContain('<script>');
        });
    });

    describe('headers', () => {
        it('parses h1, h2 and h3', () => {
            expect(MarkdownParser.parse('# Title')).toBe('<h1>Title</h1>');
            expect(MarkdownParser.parse('## Title')).toBe('<h2>Title</h2>');
            expect(MarkdownParser.parse('### Title')).toBe('<h3>Title</h3>');
        });
    });

    describe('emphasis', () => {
        it('parses bold with ** and __', () => {
            expect(MarkdownParser.parse('**bold**')).toBe('<strong>bold</strong>');
            expect(MarkdownParser.parse('__bold__')).toBe('<strong>bold</strong>');
        });

        it('parses italic with * and _', () => {
            expect(MarkdownParser.parse('*italic*')).toBe('<em>italic</em>');
            expect(MarkdownParser.parse('_italic_')).toBe('<em>italic</em>');
        });
    });

    describe('inline code and fenced code blocks', () => {
        it('parses inline code', () => {
            expect(MarkdownParser.parse('`code`')).toBe('<code>code</code>');
        });

        it('parses a fenced code block with a language hint', () => {
            const out = MarkdownParser.parse('```js\nconst a = 1;\n```');
            expect(out).toContain('<pre><code class="language-js">');
            expect(out).toContain('const a = 1;');
        });
    });

    describe('lists', () => {
        it('parses an unordered list and merges adjacent items', () => {
            expect(MarkdownParser.parse('- one\n- two'))
                .toBe('<ul><li>one</li><li>two</li></ul>');
        });

        it('parses an ordered list and merges adjacent items', () => {
            expect(MarkdownParser.parse('1. one\n2. two'))
                .toBe('<ol><li>one</li><li>two</li></ol>');
        });
    });

    describe('checkboxes', () => {
        it('parses unchecked and checked checkboxes', () => {
            expect(MarkdownParser.parse('[ ] todo'))
                .toContain('<input type="checkbox" name="task" disabled>');
            expect(MarkdownParser.parse('[x] done'))
                .toContain('<input type="checkbox" name="task" checked disabled>');
        });

        it('draws a task written as a list item as a task, not as a bullet', () => {
            for (const md of ['- [ ] todo', '* [ ] todo', '  - [ ] todo']) {
                expect(MarkdownParser.parse(md)).toBe('<div class="checklist-item"><input type="checkbox" name="task" disabled> todo</div>');
            }
            expect(MarkdownParser.parse('- [x] done')).toContain('checked disabled> done');
            expect(MarkdownParser.parse('- item\n- [ ] todo')).toContain('<ul><li>item</li></ul>');
            expect(MarkdownParser.parse('- [a link](https://example.com)')).toContain('<li><a href');
        });
    });

    describe('links and images', () => {
        it('parses a link with target=_blank', () => {
            expect(MarkdownParser.parse('[text](https://example.com)'))
                .toBe('<a href="https://example.com" target="_blank">text</a>');
        });

        it('parses an image', () => {
            expect(MarkdownParser.parse('![alt](https://example.com/i.png)'))
                .toBe('<img src="https://example.com/i.png" alt="alt" style="max-width:100%"/>');
        });

        it('collapses a javascript: link with something hidden in it', () => {
            for (const url of ['java\tscript:x', '\u0001javascript:x', 'javascript\t:x'])
                expect(MarkdownParser.parse(`[a](${url}) ![b](${url})`)).not.toContain('script');
        });

        it('collapses a javascript: link to # (XSS-10)', () => {
            expect(MarkdownParser.parse('[x](javascript:alert`1`)'))
                .toBe('<a href="#" target="_blank">x</a>');
        });

        it('collapses a data: image URL to # (XSS-10)', () => {
            expect(MarkdownParser.parse('![x](data:text/html,<b>y</b>)'))
                .toContain('src="#"');
        });

        it('keeps http/mailto and relative URLs', () => {
            expect(MarkdownParser.parse('[m](mailto:a@b.com)'))
                .toBe('<a href="mailto:a@b.com" target="_blank">m</a>');
            expect(MarkdownParser.parse('[r](/local/path)'))
                .toBe('<a href="/local/path" target="_blank">r</a>');
        });
    });

    // The emphasis rules run over the whole text, and an address is full of the marks they look for.
    describe('what an address holds is not emphasis', () => {
        for (const url of [
            'https://example.com/a_b_c',
            'https://example.com/a__b__c',
            'https://example.com/a*b*c',
            'https://example.com/a**b**c',
        ]) {
            it(`leaves ${url} as written, in a link and in an image`, () => {
                expect(MarkdownParser.parse(`[text](${url})`))
                    .toBe(`<a href="${url}" target="_blank">text</a>`);
                expect(MarkdownParser.parse(`![alt](${url})`))
                    .toBe(`<img src="${url}" alt="alt" style="max-width:100%"/>`);
            });
        }

        it('does not pair a mark in one address with a mark in the next', () => {
            expect(MarkdownParser.parse('[a](/x_y) and [b](/z_w)'))
                .toBe('<a href="/x_y" target="_blank">a</a> and <a href="/z_w" target="_blank">b</a>');
        });

        it('does not pair a mark in an address with one in the text after it', () => {
            expect(MarkdownParser.parse('[a](/x_y) then snake_case'))
                .toBe('<a href="/x_y" target="_blank">a</a> then snake_case');
        });

        // Each link gets target="_blank" from the parser itself, and two of those made a pair.
        it('leaves two ordinary links as links that open a new tab', () => {
            expect(MarkdownParser.parse('[a](/x) and [b](/y)'))
                .toBe('<a href="/x" target="_blank">a</a> and <a href="/y" target="_blank">b</a>');
        });

        it('leaves the alternative text of an image as written', () => {
            expect(MarkdownParser.parse('![my_photo_1](/i.png)'))
                .toBe('<img src="/i.png" alt="my_photo_1" style="max-width:100%"/>');
        });

        it('still marks up the text of a link, and what is around it', () => {
            expect(MarkdownParser.parse('[**bold** and _italic_](/a_b)'))
                .toBe('<a href="/a_b" target="_blank"><strong>bold</strong> and <em>italic</em></a>');
            expect(MarkdownParser.parse('**see [it](/a_b) now**'))
                .toBe('<strong>see <a href="/a_b" target="_blank">it</a> now</strong>');
        });

        it('keeps an image that is itself a link', () => {
            expect(MarkdownParser.parse('[![logo](/a_b.png)](/c_d)'))
                .toBe('<a href="/c_d" target="_blank"><img src="/a_b.png" alt="logo" style="max-width:100%"/></a>');
        });

        // The parser marks the tags it sets aside; nothing typed may be taken for one of those marks.
        it('does not take typed text for a tag it set aside', () => {
            expect(MarkdownParser.parse('<0> \u00000\u0000 [a](/b)'))
                .toBe('&lt;0&gt; \u00000\u0000 <a href="/b" target="_blank">a</a>');
        });
    });

    // Code is what somebody copies: it has to come out as it was typed.
    describe('code is left as written', () => {
        for (const code of ['my_file_name', 'a__b__c', 'a * b * c', 'a**b**c', '[a](/b)', '![a](/b.png)']) {
            it(`keeps ${code} inside a line of code`, () => {
                expect(MarkdownParser.parse(`\`${code}\``)).toBe(`<code>${code}</code>`);
            });
        }

        it('keeps every line of a code block, whatever it starts with', () => {
            const lines = [
                '# a_comment', '## two', '### three', '- **x**', '* y', '1. z', '> quoted', '---',
                '[ ] todo', '[x] done', '[a](/b) ![c](/d.png)', 'a `b` c',
            ];
            expect(MarkdownParser.parse(['```sh', ...lines, '```'].join('\n')))
                .toBe(`<pre><code class="language-sh">${lines.join('<br>').replace('> quoted', '&gt; quoted')}<br></code></pre>`);
        });

        it('still marks up what is around code', () => {
            expect(MarkdownParser.parse('**run `a_b` now**'))
                .toBe('<strong>run <code>a_b</code> now</strong>');
            expect(MarkdownParser.parse('# The `a_b` file'))
                .toBe('<h1>The <code>a_b</code> file</h1>');
            expect(MarkdownParser.parse('- `a_b`\n- `c_d`'))
                .toBe('<ul><li><code>a_b</code></li><li><code>c_d</code></li></ul>');
        });

        it('lets the text of a link be code', () => {
            expect(MarkdownParser.parse('[`a_b`](/x)'))
                .toBe('<a href="/x" target="_blank"><code>a_b</code></a>');
        });

        // A backtick in an address or in the text of an image is not a piece of code there.
        it('leaves the backticks of an address and of an alternative text where they are', () => {
            expect(MarkdownParser.parse('[a](/x`y_z`)'))
                .toBe('<a href="/x`y_z`" target="_blank">a</a>');
            expect(MarkdownParser.parse('![the `a_b` file](/i`1`.png)'))
                .toBe('<img src="/i`1`.png" alt="the `a_b` file" style="max-width:100%"/>');
        });

        it('does not let two loose backticks take in a code block between them', () => {
            expect(MarkdownParser.parse('a ` b\n```\nc_d\n```\ne ` f'))
                .toBe('a ` b<br><pre><code class="language-">c_d<br></code></pre><br>e ` f');
        });
    });

    describe('line breaks', () => {
        it('converts double newline then single newline to <br>', () => {
            expect(MarkdownParser.parse('a\n\nb')).toBe('a<br><br>b');
            expect(MarkdownParser.parse('a\nb')).toBe('a<br>b');
        });
    });

    describe('rules that were silently dropped', () => {
        it('turns "> quote" into a blockquote', () => {
            // The HTML escaping runs first, so the rule has to match the
            // escaped form. Written against the raw ">" it never fired and the
            // quote came out as literal "&gt; quote".
            expect(MarkdownParser.parse('> quoted')).toContain('<blockquote>quoted</blockquote>');
        });

        it('turns "---" into a rule', () => {
            expect(MarkdownParser.parse('---')).toContain('<hr />');
        });
    });

    describe('full document snapshot', () => {
        it('matches the frozen output for a representative document', () => {
            const doc = [
                '# Heading',
                '',
                'Some **bold** and *italic* text with `code`.',
                '',
                '- item 1',
                '- item 2',
                '',
                '[link](https://example.com)',
            ].join('\n');
            expect(MarkdownParser.parse(doc)).toMatchSnapshot();
        });
    });
});
