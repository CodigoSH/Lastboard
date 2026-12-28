# Dashboards

Lastboard gives each user **multiple independent dashboards**. Every dashboard has its own layout and its own items — useful for separating, say, a media stack from home-automation or work tools. There is no limit on how many you create beyond the per-user item ceiling (`MAX_ITEMS_PER_USER`, 500 by default).

![Dashboard switcher](../assets/m-dashboards.png)

## Creating a Dashboard

A dashboard's name can be up to 50 characters, and no two of your dashboards share one (capital letters do not make a difference). An import that brings a name you already have adds a number to it: `Media (2)`. New dashboards are **not** created from the switcher. Enter **Edit Mode**, open the **Add (+) menu** in the top bar, and choose **New dashboard** — the same menu you use to add bookmarks, sections, and widgets.

![Add menu](../assets/m-addnew.png)

## Managing Dashboards

Use the **dashboard switcher** in the top bar. **Switch** — click any dashboard to open it instantly.

Everything else is in **Manage dashboards**, at the bottom of the switcher.

![Manage dashboards](../assets/m-dashboard-manager.png)
 Each dashboard is a row with its own buttons beside the drag handle, always visible (so a finger on a tablet never hits one by accident):

- **Share** — the two people, for the administrator only. See [Sharing a dashboard](#sharing-a-dashboard).
- **Rename** — the pencil.
- **Delete** — the bin: it asks first, removes the dashboard and everything on it, and is switched off for the last one, since you always keep at least one.
- **Order** — drag a row by its handle, or move to the handle with the keyboard and press **↑** or **↓**, then **Save order**. Renaming and deleting take effect at once; only the order waits for the button.

## Moving Items Between Dashboards

You can move bookmarks, widgets, and whole sections from one dashboard to another without recreating them.

### Move a single item

1. Enter **Edit Mode**.
2. Open the item's **⋮ (kebab) menu** and choose **Move**.
3. Pick the destination dashboard.

The item is placed automatically on the target dashboard's grid — you don't have to position it by hand. Moving a **section** takes all of its nested items along with it.

After the move, a toast appears with a **Go** action that jumps you to the destination dashboard, where the arrived item is briefly highlighted so you can spot where it landed.

### Move several items at once

1. In **Edit Mode**, start a **selection** from the top bar.
2. Tick the items you want to move.
3. Use the move action in the top bar and choose the destination.

All selected items move together and are auto-placed on the target dashboard.

> **On mobile**, dashboards can be switched and reordered, but moving items between dashboards is a desktop editing action.

## Sharing a dashboard

The administrator can show a dashboard to other accounts of the instance, **read-only**, and choose **what each person sees of it**. Nobody else can share, and there are no public links: a person signs in with their own account, and the dashboard is in their switcher beside their own.

![The page where a dashboard is shared](../assets/m-share.png)

1. Open **Manage dashboards** and press **Share** on the dashboard's row.
2. On the left, turn on the switch of each person.
3. On **Choose**, click a bookmark, a section or a widget to show it or hide it for the person selected. Hiding a section hides what is in it. The line above the board says what they will see of the last thing you clicked.
4. **See it as** shows the dashboard as that person will get it, prepared by the server with the same rules.
5. Press **Save**. Until then, nothing changes for anybody.

**Copy from someone else** starts a person off with what another one sees.

### What a person sees

- **Seen from the start:** bookmarks, sections, notes, Markdown, the clock and the weather.
- **Hidden until you turn them on:** the widgets with data of your server and your services, which are Server Health, API, Service, Monitoring, Docker / Podman and Proxmox. One you add later is hidden too, and the page marks it **New** until you decide.
- **What is hidden never leaves the server.** The person is not told that something is missing, and a row left empty closes up.
- **A visible bookmark gives its address**, which is needed to open it. A person outside your network still needs a way to reach it.
- **A visible widget shows what is on its tile and nothing else:** not the address it reads, its headers or its keys. That includes the names it shows: AdGuard Home's lists the devices that use the internet most, Proxmox Backup Server's the machines it backs up, and Jellyfin's who is watching what, unless you turn its titles, users or devices off. Home Assistant's leaves out who is home, the locks and the alarm unless you turn them on, Immich's your photos, your albums and the names of people, Pi-hole's the domains, the devices and its lists, Sonarr's and Radarr's what is downloaded and what is missing, and qBittorrent's the names of the torrents.
- **The Monitoring widget** leaves out the bookmarks that person cannot see, and does not count them.
- **Your choice decides, for that widget only.** An account without permission to see Docker sees a shared Docker widget, and still cannot open the Docker page.

### What a person can do

Open the bookmarks, search, and put the dashboard in its place in their own switcher. It is drawn with **your** number of columns, and with **their** theme, language and units. The top bar says **Read-only** beside its name.

They cannot change anything on it: no editing, moving or deleting, no typing in notes or ticking their lists, no starting or stopping, and no exporting. This is so even for an account that may edit its own dashboards.

On a phone they see its bookmarks, as with any dashboard.

### Stopping

Turn the switch off and save. If they have it open, they go back to a dashboard of their own within a minute, with a notice. What you had chosen for them is kept, in case you share it again.

From a phone you can give and remove access. Choosing what each person sees needs a larger screen.

## What applies to one dashboard and what to all

| | Scope |
| :--- | :--- |
| Layout, items, sections, widgets | **Per dashboard** |
| Which dashboard opens first | Per dashboard (the one marked default) |
| Order in the switcher | Per dashboard |
| Background image, accent color, theme, language, units, grid columns | **Per user** — one setting, every dashboard |
| Monitoring settings, notification channels, Proxmox and Docker / Podman connections | **Per user** — each account has its own |
| Users, backups, updates | **Server-wide**, administrator only |

So a background you set in **Settings → Look & Feel** applies to all of your dashboards at once, not only the one that was open. See [Settings](preferences.md) for the appearance options.

## Deleting a dashboard

Deleting takes every item on it with it, and it cannot be undone — take a [backup](import-export.md) first if the layout matters. You always keep at least one dashboard: the last one cannot be deleted.
