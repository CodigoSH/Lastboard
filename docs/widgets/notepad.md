# Notepad Widget

The Notepad widget is a formatted scratchpad that lives on the dashboard: shopping lists, credentials you keep meaning to rotate, the command you always forget.

## Description

A rich-text editor with a toolbar — headings, bold and italic, colors, lists, checklists, links and images. What you write is stored with the dashboard, so it is there from any browser you sign in on.

![Notepad Widget](../assets/w-notepad.png)

## Locked and unlocked

The widget starts **locked**: you can read the note and scroll it, but not change it by accident.

In a note one row high, hover the widget and a small lock button appears in its top-right corner. From two rows up, a **foot** along the bottom edge holds the lock instead, so nothing floats over the text. Click the lock to unlock: the toolbar appears above the foot, the cursor lands in the text, and the lock turns red to remind you the note is open. Click it again to lock, which also saves.

The foot says what state the note is in: **Locked**, **Editing** (open, nothing to save) or **Unsaved** (open, with changes not yet stored). If the note has checklist boxes, it also counts the ticked ones, as *Tasks: 1/4*. When a note is longer than its tile shows and is locked, its last lines fade out; hover it and scroll to read the rest.

The lock is hidden while the dashboard is in **Edit Mode** — move and resize the widget there, and write in it outside. An account that may not edit the board sees the foot without a lock or a Save button.

## Saving

There is no auto-save. Your note is written to the server when you:

- **lock the widget**, if you changed anything,
- press **Save** on the foot, which appears while there is something to save, or
- press **Ctrl+S** (**Cmd+S** on macOS) while it is unlocked.

If the save fails, because the server refuses it (a very large pasted image, for instance) or cannot be reached, Lastboard says why and leaves the note unlocked with your text in it, still unsaved.

If you try to leave the page with unsaved changes, the browser asks you to confirm first.

## The toolbar

From left to right, in groups: undo and redo; heading 1, 2 and 3; bold, italic, underline, strikethrough and text color; align left, center, right and justify; insert link and insert image; bullet list, numbered list and checklist; quote, code block and clear formatting.

In the widget's settings (**General** tab) you can pick the **letter size** (small, medium or large) and the **toolbar**: *Automatic*, *Short* (the everyday tools and the More menu) or *Full* (every tool, which wraps onto a second row in a narrow note). How much of the toolbar shows, in Automatic, follows the width of the widget. A narrow note keeps the everyday tools — bold, italic, bullet list and checklist — and puts the rest under **More** (the three dots), which opens them as a small menu. A wider one adds headings, underline, strikethrough, numbered list, link and image, and one wide enough for every tool shows them all in a single row.

The chevron in the widget's bottom corner collapses the whole toolbar, which is worth doing on a small notepad — the editor takes the space back. It stays in that same corner whether the toolbar is open or collapsed, so the control that brings the tools back is exactly where the one that hid them was. That choice is remembered per widget, in the browser you made it in.

## Writing

- **Formatting as you type.** At the start of a line, `# `, `## ` and `### ` make headings, `> ` makes a quote, `- ` and `* ` start a bullet list, `1. ` starts a numbered list, `[] ` starts a checklist, and `--- ` draws a horizontal rule.
- **Checklists.** Press Enter on a checklist line and the next one starts with a fresh box; press Enter on a box you left empty and the list ends. Backspace removes a box. Click a box to tick or untick it — that works while the note is unlocked.
- **Tab** inserts two spaces rather than moving the focus out of the note.
- **Pasting** drops the formatting and inserts plain text, so a paste from a web page doesn't bring a stylesheet with it.
- **Links** apply to the text you have selected: select it first, then use the link button and give the address.
- **Images** are inserted by address, with an optional width (`100%`, `300px`). Click an image afterwards and a button appears over it to change the address or the width.

## Configuration Options

The widget's settings screen has no options of its own — the note is written in the widget itself. Its **General** tab holds the title and its **Personalize** tab the settings every widget has:

| Option | Default | Description |
| :--- | :--- | :--- |
| **Title** | None | A name shown on the tile's top border. Leave it empty for none. |
| **Border Color** | None | Border color for the widget's card. |
| **Border Width** | Thin | Thin, Regular or Thick. |

## Notes

- Notes are stored as formatted text and filtered when they are loaded, so only formatting, links and images survive. Link and image addresses have to be `http`, `https` or `mailto`.
- Locking hides the toolbar; the shortcuts and the checkbox clicking only do anything while the note is unlocked.
