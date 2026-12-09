# Markdown Widget

The Markdown widget renders a block of Markdown on the dashboard: a welcome note, a list of links, the steps you always forget.

## Description

Two modes in one widget. Locked, it shows the rendered result. Unlocked, it shows the source you type, with a button to preview it as you go.

![Markdown Widget](../assets/w-markdown.png)

## Locked and unlocked

The widget starts **locked**, showing the rendered text and nothing else.

In a widget one row high, hover it and a lock button appears in its top-right corner, with a second button next to it while it is unlocked that switches between the source and the rendered preview. From two rows up, a **foot** along the bottom edge holds them instead, so nothing floats over the text: the lock, the **Preview** / **Source** switch and, when there are changes, **Save**. Click the lock to unlock: the source appears in an editor and the lock turns red. Click it again to go back to the rendered view, which also saves.

In the widget's settings (**General** tab) you can pick the **letter size**: small, medium or large. From about 560 pixels wide, with the foot, an unlocked widget shows the source on one side and the preview on the other, and the preview follows every key; narrower, it shows the source alone, and the foot's **Preview** / **Source** switch changes between the two.

The foot says what state the text is in: **Locked**, **Editing** (open, nothing to save) or **Unsaved** (open, with changes not yet stored). When the text is longer than the widget shows and it is locked, the last lines fade out; hover it and scroll to read the rest.

The lock is hidden while the dashboard is in **Edit Mode** — move and resize the widget there, and write in it outside.

## Saving

There is no auto-save. Your text is written to the server when you:

- **lock the widget**, if you changed anything,
- press **Save** on the foot, which appears while there is something to save, or
- press **Ctrl+S** (**Cmd+S** on macOS) while it is unlocked.

A text saved from another device or tab appears here the next time this page reads the board, unless you have unsaved changes: those are never replaced while you write. If a newer text is on the server when you save, nothing is written and Lastboard asks whether to replace it. If you close that question, what you typed stays on screen, unsaved, so you can copy it.

If the save fails, because the server refuses it or cannot be reached, Lastboard says why and leaves the widget unlocked with your text in it, still unsaved.

While there are unsaved changes, the browser warns you before closing or reloading the page.

## Supported Syntax

Lastboard renders Markdown with its own small parser, not a full Markdown implementation. What it understands:

| Syntax | Result |
| :--- | :--- |
| `# `, `## `, `### ` | Headings, three levels. |
| `**bold**`, `__bold__` | Bold. |
| `*italic*`, `_italic_` | Italic. |
| `` `code` `` | Inline code. |
| Three backticks around a block | A fenced code block, with an optional language name after the opening fence. |
| `- item`, `* item` | A bullet list. |
| `1. item` | A numbered list. |
| `[ ] task`, `[x] task` | A task box, ticked or not. Written at the start of the line, **without** a leading `-`. |
| `[text](https://…)` | A link. Links open in a new tab. |
| `![text](https://…)` | An image, scaled to the width of the widget. |
| `> text` | A quote. |
| `---` on its own line | A horizontal rule. |

Line breaks are kept as you type them: a single Enter is a new line.

Link and image addresses have to be `http`, `https` or `mailto`. Anything else is dropped.

## Configuration Options

The widget's settings screen has no options of its own — the text is written in the widget itself. Its **General** tab holds the title and its **Personalize** tab the settings every widget has:

| Option | Default | Description |
| :--- | :--- | :--- |
| **Title** | None | A name shown on the tile's top border. Leave it empty for none. |
| **Border Color** | None | Border color for the widget's card. |
| **Border Width** | Thin | Thin, Regular or Thick. |

## Notes

- **Tab** inserts two spaces rather than moving the focus out of the editor.
- Task boxes are for reading. They are drawn from your text and cannot be ticked in the rendered view; edit the `[ ]` into an `[x]` to change one.
- HTML you write is shown as text, not rendered as HTML.
- Anything outside the table above comes out as you typed it. In particular there are no headings past `###` and no `~~strikethrough~~`.
