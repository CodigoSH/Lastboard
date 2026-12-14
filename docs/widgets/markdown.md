# Markdown Widget

The Markdown widget renders a block of Markdown on the dashboard: a welcome note, a list of links, the steps you always forget.

## Description

Two modes in one widget. Locked, it shows the rendered result. Unlocked, it shows the source you type, with a button to preview it as you go.

![Markdown Widget](../assets/w-markdown.png)

## Locked and unlocked

The widget starts **locked**, showing the rendered text and nothing else.

Hover the widget and a small padlock appears in its top corner, the same one at every size. Press it and the source appears in an editor, with a thick accent border round the whole tile, its title included, to remind you the text is open. Press it again to go back to the rendered view, which also saves.

From five columns wide and two rows high, an unlocked widget shows the **Source** on one side and the **Preview** on the other, and the preview follows every key. Smaller, or on a board too narrow to read both, it shows the source alone, and an eye button beside the padlock changes between the two.

The padlock stays in sight while the text is open, and tells you when there is something to save: a small orange dot on it means unsaved changes, a red one that the last save failed. Rest the pointer on it to read which. When the text is longer than the widget shows and it is locked, the last lines fade out; hover it and scroll to read the rest.

The lock is hidden while the dashboard is in **Edit Mode** — move and resize the widget there, and write in it outside.

## Saving

There is no auto-save. Your text is written to the server when you:

- **lock the widget**, if you changed anything, or
- press **Ctrl+S** (**Cmd+S** on macOS) while it is unlocked.

A text saved from another device or tab appears here the next time this page reads the board, unless you have unsaved changes: those are never replaced while you write. If a newer text is on the server when you save, nothing is written and Lastboard asks whether to replace it. If you close that question, what you typed stays on screen, unsaved, so you can copy it.

If the save fails, because the server refuses it or cannot be reached, Lastboard says why and leaves the widget unlocked with your text in it, still unsaved. The dot on the padlock turns red until you save again or go on typing.

While there are unsaved changes, the browser warns you before closing or reloading the page.

## Supported Syntax

Lastboard renders Markdown with its own small parser, not a full Markdown implementation. What it understands:

| Syntax | Result |
| :--- | :--- |
| `# `, `## `, `### ` | Headings, three levels. |
| `**bold**`, `__bold__` | Bold. |
| `*italic*`, `_italic_` | Italic. |
| `` `code` `` | Inline code. |
| Three backticks around a block | A fenced code block, with an optional language name after the opening fence. Point at it, or touch it, for the button that copies it; with the keyboard, Tab reaches it and the up and down arrows move between blocks. |
| `- item`, `* item` | A bullet list. |
| `1. item` | A numbered list. |
| `[ ] task`, `[x] task` | A task box, ticked or not; a ticked one is crossed out. `- [ ] task` works too. |
| `[text](https://…)` | A link. Links open in a new tab. |
| `![text](https://…)` | An image, scaled to the width of the widget. |
| `> text` | A quote. |
| `---` on its own line | A horizontal rule. |

Line breaks are kept as you type them: a single Enter is a new line.

Link and image addresses have to be `http`, `https` or `mailto`. Anything else is dropped.

## Configuration Options

The text is written in the widget itself; its settings are about how it looks. **General** holds the title, the letter size and how the source is shown, and **Personalize** the colors, the border and the corners of the tile, yellow or blue paper, and ruled lines (see [Personalize a widget](personalize.md)):

| Option | Default | Description |
| :--- | :--- | :--- |
| **Title** | None | A name shown on the tile's top border. Leave it empty for none. |
| **Letter size** | Medium | Small, Medium or Large. |
| **Source and preview side by side if they fit** | On | The split view. |
| **Source in a monospace font** | On | Off, the source uses the board's own letter. |

## Notes

- **Tab** inserts two spaces rather than moving the focus out of the editor.
- Task boxes are for reading. They are drawn from your text and cannot be ticked in the rendered view; edit the `[ ]` into an `[x]` to change one.
- HTML you write is shown as text, not rendered as HTML.
- Anything outside the table above comes out as you typed it. In particular there are no headings past `###` and no `~~strikethrough~~`.
