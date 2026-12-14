# Notepad Widget

The Notepad widget is a formatted scratchpad that lives on the dashboard: shopping lists, credentials you keep meaning to rotate, the command you always forget.

## Description

A rich-text editor with a toolbar — headings, bold and italic, colors, lists, checklists, links and images. What you write is stored with the dashboard, so it is there from any browser you sign in on.

![Notepad Widget](../assets/w-notepad.png)

## Locked and unlocked

The widget starts **locked**: you can read the note and scroll it, but not change it by accident.

Hover the widget and a small padlock appears in its top corner, the same one at every size. Press it and the note opens: the toolbar appears along the bottom, the cursor lands in the text and a thick accent border goes round the whole tile, its title included, to remind you the note is open. Press it again to close the note, which also saves.

The padlock stays in sight while the note is open, and tells you when there is something to save: a small orange dot on it means unsaved changes, a red one that the last save failed. Rest the pointer on it to read which. There is nothing else around the text, so the tile is all note.

Ticked tasks are crossed out. When a note is longer than its tile shows and is locked, its last lines fade out; hover it and scroll to read the rest.

The lock is hidden while the dashboard is in **Edit Mode** — move and resize the widget there, and write in it outside. An account that may not edit the board has no padlock.

## Saving

There is no auto-save. Your note is written to the server when you:

- **lock the widget**, if you changed anything, or
- press **Ctrl+S** (**Cmd+S** on macOS) while it is unlocked.

If the save fails, because the server refuses it (a very large pasted image, for instance) or cannot be reached, Lastboard says why and leaves the note unlocked with your text in it, still unsaved. The dot on the padlock turns red until you save again or go on typing.

If you try to leave the page with unsaved changes, the browser asks you to confirm first.

## The toolbar

From start to end, in groups: undo and redo; heading 1, 2 and 3; bold, italic, underline, strikethrough and text color; bullet list, numbered list and checklist; insert link and insert image; align left, center, right and justify; quote, code block and clear formatting.

Point at a code block, or touch it, and a button appears in its corner that copies the code. It works with the note locked too. With the keyboard, Tab reaches the button and the up and down arrows take it from block to block.

How much of it shows follows the width of the widget. A narrow note keeps the everyday tools — bold, italic, bullet list and checklist — and puts the rest behind the three dots at the end, in a small panel with the same icons; rest the pointer on one to read its name. Escape or a click outside closes it. A wider one adds headings, underline, strikethrough, numbered list, link and image, and one wide enough for every tool shows them all in a single row.

The **Toolbar** setting changes that: *Automatic* is the above, *Short* always keeps the everyday tools and the three dots, *Full* always shows every tool (on more than one row in a narrow note) and *Hidden* shows none, which gives a small note its space back; formatting as you type still works. Before 1.12 the toolbar was folded with an arrow and each browser remembered it: a note folded that way stays without its toolbar in that browser until you pick a setting.

## Writing

- **Formatting as you type.** At the start of a line, `# `, `## ` and `### ` make headings, `> ` makes a quote, `- ` and `* ` start a bullet list, `1. ` starts a numbered list, `[] ` starts a checklist, and `--- ` draws a horizontal rule.
- **Checklists.** Press Enter on a checklist line and the next one starts with a fresh box; press Enter on a box you left empty and the list ends. Backspace removes a box. Click a box to tick or untick it — that works while the note is unlocked.
- **Tab** inserts two spaces rather than moving the focus out of the note.
- **Pasting** drops the formatting and inserts plain text, so a paste from a web page doesn't bring a stylesheet with it.
- **Links** apply to the text you have selected: select it first, then use the link button and give the address.
- **Images** are inserted by address, with an optional width (`100%`, `300px`). Click an image afterwards and a button appears over it to change the address or the width.

## Configuration Options

The note is written in the widget itself; its settings are about how it looks. **General** holds the title, the letter size and the toolbar, and **Personalize** the colors, the border and the corners of the tile, yellow or blue paper, and ruled lines (see [Personalize a widget](personalize.md)):

| Option | Default | Description |
| :--- | :--- | :--- |
| **Title** | None | A name shown on the tile's top border. Leave it empty for none. |
| **Letter size** | Medium | Small, Medium or Large. |
| **Toolbar** | Automatic | Automatic, Short, Full or Hidden. |

## Notes

- Notes are stored as formatted text and filtered when they are loaded, so only formatting, links and images survive. Link and image addresses have to be `http`, `https` or `mailto`.
- Locking hides the toolbar; the shortcuts and the checkbox clicking only do anything while the note is unlocked.
