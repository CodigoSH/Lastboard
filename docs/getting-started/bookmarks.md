# Bookmarks

Bookmarks are the core of Lastboard: quick-launch tiles that link to your apps, services, and sites. This guide covers creating and customizing them, organizing them into sections, and controlling how they behave on mobile.

## Adding many at once

If you run Docker or Proxmox, you do not have to make a bookmark for each container or machine by hand: the **bookmark** button in the header of the Docker and Proxmox pages (and a window that opens by itself when you add a host) proposes one for each, with its name, its address and its icon, and creates the ones you tick, in a section you can name. It needs permission to edit the board. See [Adding the services of a host to the board](../docker/overview.md#adding-the-services-of-a-host-to-the-board) and [Adding machines to the board](../proxmox/overview.md#adding-machines-to-the-board).

## Adding a Bookmark

Enter **Edit Mode** (the pencil/edit toggle in the top bar). Tiles gain a drag handle and a menu of their own, and the **Add (+)** menu appears next to it.

![The board in edit mode](../assets/edit-mode.png)

Tiles can be dragged to a new place, and their bottom-right corner resizes them a grid cell at a
time. An outline shows where the tile will land or how large it will become, and it turns red when
the target overlaps something — nothing is pushed aside to make room, so a move or a resize onto an
occupied cell is simply refused. Let go over a red outline and the tile stays as it was.

A section is a container: drop bookmarks inside one and they travel with it. The recording below is
one pass through all of it — adding a section from **Add (+)**, giving it a name in the settings
that open with it, dragging its corner out, and carrying two bookmarks that were already on the
board into it.

![Adding a section, naming it, making it bigger, and moving two bookmarks into it](../assets/grid.webp)

Use **Add (+)** to create a new bookmark.

![Add menu](../assets/m-addnew.png)

A dialog opens with two tabs, **General** and **Personalize**.

![The bookmark form](../assets/m-bookmark.png)

## General Options

| Option | Description |
| :--- | :--- |
| **Icon** | Pick an icon from the built-in icon search, upload your own, or paste a direct image URL. If left empty, the first letter of the label is used as a placeholder. See [Where icons are stored](#where-icons-are-stored). |
| **Title** | The name shown on the tile. |
| **Label Position** | Where the label appears relative to the tile: **Label Below** (default), **Label Above**, **Hidden (No Name)** (icon only), or **Section Style** (renders the label as a section-style header). |
| **URL** | The destination address. A **protocol** dropdown lets you choose `https://` or `http://`. |
| **Status Position** | Set it to a corner and Lastboard periodically checks whether the URL is reachable, showing an up/down indicator there. Pick **Top Left**, **Top Right**, **Bottom Left**, **Bottom Right**, or **Off**. |
| **How it is checked** | With a status position chosen: **Automatic**, **HTTP only** or **Port only**. See [What counts as up](../monitoring/overview.md). |
| **Accepted HTTP codes** | Which answers count as up, such as `200-299, 401`. Empty means any code below 500. Not for **Port only**. |
| **Do not follow redirects** | Judges the answer of the address itself, not of the page it redirects to. Off by default. |
| **Runs on** | Only when [Proxmox](../proxmox/overview.md) or [Docker](../docker/overview.md) answers. A switch chooses **None**, **Proxmox** or **Docker**, and under it a list of machines or containers. Linking the bookmark makes that page show it on its machine or container and warn you when it stops. With **None**, Lastboard still pairs a Proxmox machine with the bookmark when they have the same name; pick one by hand when the names differ. |
| **Touch Devices** | Controls whether the bookmark appears on touch devices. See [Mobile Visibility and Ordering](#mobile-visibility-and-ordering) below. |

## Personalize Options

The **Personalize** tab controls the tile's appearance: a [quick style](../widgets/personalize.md#quick-style), the color of the title, the background, the border and the size of the letters. Beside the form, on both tabs, is the bookmark as it will be. See [Bookmarks and sections](../widgets/personalize.md#bookmarks-and-sections) for each option.

### Choosing an icon

**Icon** opens a search across several icon sets at once, grouped by provider. Pick one, upload your own image, or paste a direct URL.

The first group, **CodigoSH**, holds the marks of Lastboard, the Lastboard Agent, CodigoSH itself and its other products, which no public icon set has. They come with Lastboard, so they are offered even with no internet and to an account that may not look icons up, and they are not copied into your database: your board names them by address (`/images/brand/…`), and they are always there.

![The icon picker](../assets/m-icons.png)

## Where icons are stored

Whichever way you choose an icon — provider search, your own upload, or a pasted URL — Lastboard downloads it **once, when you save the bookmark**, and keeps it in your own database. Your dashboard then loads it from your server.

This matters for three situations:

- **Your connection is down.** Your icons still appear, which is exactly when you need the dashboard to reach the services that are still up.
- **Nothing is reported to anyone.** Without this, every dashboard load would tell a public CDN your address and, from the icons requested, which services you run.
- **The remote file disappears or is internal.** An icon hosted only inside your network, or one that gets deleted upstream later, keeps working.

Identical icons are stored once no matter how many bookmarks use them, and an icon nothing points at any more is deleted the next time something is removed from a board, once a day has passed since it was stored. Your icons travel inside backups, so restoring on a machine with no internet gives you the board exactly as you left it.

If the download fails, the bookmark is still saved and keeps the original URL — you never lose a bookmark over a picture.

### Boards made before this existed

Nothing to do: when Lastboard starts it brings in any icon that is still fetched from elsewhere, so upgrading is enough. A board of 25 bookmarks takes well under a second, and the log says how many were stored. Each icon is fetched as the account that owns the bookmark could fetch it: only if it may [fetch new icons](../using/preferences.md), and from your local network only if it may reach it. The others keep their address as it was.

**Settings → Data** always says where your icons come from: how many of your bookmarks this server serves, and how many still fetch theirs from outside. It counts bookmarks, not stored images — one image can dress several bookmarks, and avatars, the panel logo and the icons chosen for [Proxmox machines](../proxmox/overview.md#machines-that-will-never-have-a-bookmark) are kept here too without appearing in that figure. If the machine had no connection when it started, the icons stay as they were, it tries again on the next start, and that panel offers a button to fetch them without waiting.

## Sections

A **Section** is a container that groups related bookmarks, and widgets, together under a title. Create one from the **Add** menu, then drag bookmarks or widgets into it to nest them. Sections keep large dashboards organized and can be resized like any other item. A section's settings have a **Personalize** tab of their own, with [the same options as a bookmark](../widgets/personalize.md#bookmarks-and-sections).

> Bookmarks and sections can also be **moved to another dashboard** — individually or in bulk. See [Dashboards](../using/dashboards.md#moving-items-between-dashboards).

**Deleting a section** deletes what is inside it too, and the confirmation says so. To remove the section and keep what is inside, turn on **Only the section** in that confirmation: what is inside — bookmarks and widgets alike — stays on the board in the cells where it was drawn and at its own size, no longer in a section. The switch only appears when the section has something inside.

![Deleting a section: the confirmation with Only the section turned on, and its message changed to say what will stay](../assets/m-delete-section.png)

## Reordering & Search

- **Drag to reorder**: In Edit Mode, drag any bookmark (or section) to reposition it on the grid. The layout is saved automatically.
- **Search**: Use the search box in the top bar to filter bookmarks by label in real time. Press **Ctrl+K** (**Cmd+K** on macOS) to put the cursor in it without the mouse; the shortcut does nothing while edit mode, the settings drawer or a full-screen page is open.

## Mobile Visibility and Ordering

Lastboard renders a simplified, touch-friendly layout on phones: a single list of **bookmarks**. Widgets and section titles are not drawn there — they stay on the board and show on a tablet or a computer — and a bookmark inside a section appears in the list like any other. You have full control over which bookmarks appear on the phone and in what order.

![Lastboard on mobile](../assets/mobile.png)

### Hiding a bookmark from mobile (desktop editor)

When editing a bookmark on desktop, the **Touch Devices** control (the phone icon, struck through when off) toggles whether that bookmark appears on touch devices. Bookmarks hidden this way simply don't render on mobile.

### The mobile edit sheet

On a touch device, tapping the **edit** toggle in the top bar opens a bottom sheet that manages both visibility and order. It has two sections:

- **Visible** — the bookmarks currently shown on your phone. Drag the handle (the dots on the right of each row) to reorder them.
- **Hidden** — bookmarks currently hidden from mobile, shown dimmed.

Each row has an **eye** button (to the left of the drag handle):

- Tap the eye on a **visible** row to hide it — it slides down into the **Hidden** section.
- Tap the eye on a **hidden** row to show it again — it moves back to the end of the **Visible** list.

Changes are **deferred**: nothing is saved until you tap **Save changes**. Tapping **Cancel** (or closing the sheet) discards everything. This means you can freely rearrange and toggle visibility, then commit it all at once — or back out with no effect.

> **Note:** The mobile order and desktop grid order are independent. Reordering on mobile does not change your desktop layout, and vice versa.
