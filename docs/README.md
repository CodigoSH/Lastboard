# Lastboard Documentation

Lastboard is a self-hosted dashboard and homelab startpage: bookmarks with live up/down
indicators, widgets, 24/7 uptime monitoring with alerts, Docker container control and a
Proxmox VE view — in **one Go binary** with **one SQLite file** beside it. No database server,
no message broker, no external cloud, no account anywhere.

![Lastboard dashboard](assets/home.png)

New here? Go to **[Installation](getting-started/installation.md)**. This page is the map of
everything Lastboard does and where each part is documented.

## What Lastboard is

| | |
| :--- | :--- |
| **Shape** | One static binary (`linux/amd64`, `linux/arm64`) or one Docker image |
| **Storage** | A single SQLite file — back it up by copying it |
| **Dependencies** | None to install. The frontend ships **zero runtime JavaScript dependencies**; the backend links a pure-Go SQLite driver, so there is no CGO and no system library to match |
| **Footprint** | Small enough for a Raspberry Pi or a 512 MB LXC container |
| **First run** | A three-step wizard in the browser. There is no configuration file to write |
| **License** | Apache-2.0, free and open source |
| **Data leaving your server** | Nothing, by default. See [Security Overview](security/overview.md) |

## The board

The dashboard itself: a grid you arrange, and the tiles on it.

- **A native drag-and-drop grid**, written from scratch — no grid library. Drag a tile
  anywhere, resize it from its bottom-right corner a cell at a time. An outline shows where it
  will land and turns red when the target is occupied: nothing is ever pushed aside behind your
  back, and a drop onto a taken cell is simply refused.
- **Bookmarks** — a tile that launches a service, with an icon, a label you can place above,
  below, inside or hide entirely, and an optional **status dot** in any corner that says whether
  the service answers.
- **Sections** — a container that groups bookmarks under a title. Drop tiles inside and they
  travel with it: move the section to another dashboard and its contents go too. Delete a
  section and what is inside goes with it — or turn on **Only the section** in the
  confirmation to keep the contents on the board, where they are.
- **Widgets** — ten of them, listed below, each resizable and configurable in place.
- **A look of its own for every tile** — widgets, bookmarks and sections each have a
  [Personalize](widgets/personalize.md) tab: quick styles, colors, background, shadow, border, corners
  and letters, and for widgets the way they are drawn. A look can be saved as a named style and reused.
- **Multiple dashboards per user**, each with its own layout and items, switched from the top
  bar, reorderable, and with one marked as the one that opens first.
- **Share a dashboard, read-only**, with the accounts you choose, deciding what each person sees of
  it. What is hidden never leaves the server. See [Dashboards](using/dashboards.md#sharing-a-dashboard).
- **Move items between dashboards** — one at a time from a tile's menu, or many at once with
  the selection mode in the top bar. Items are auto-placed on arrival and briefly highlighted
  so you can see where they landed.
- **Live search** in the top bar filters the board by label as you type, accents or not: `cafe` finds *Café*. Press **Ctrl+K** (**Cmd+K** on macOS) to jump to it from the keyboard.
- **A mobile layout with an order of its own.** Phones get a simplified touch layout, and which
  bookmarks appear there — and in what order — is set independently of the desktop grid, from a
  bottom sheet that only commits when you tap *Save changes*.
- **Grid density** from 3 to 16 columns, per user.

→ [Bookmarks](getting-started/bookmarks.md) · [Dashboards](using/dashboards.md)

## Widgets

Ten widgets ship in the box, and the window that adds them lists each service the Service widget reads as one
more, with a search over all of them. Each one starts its **General** tab with a **Title**: a name shown on the
tile's top border, like the one a section wears. Leave it empty and the tile wears no name. Each one
also has a **Personalize** tab for how it looks: one-click styles, how it is drawn, its colors, its background, its border, its corners and
the size of its letters. See [Personalize a widget](widgets/personalize.md).

| Widget | What it does | Configuration |
| :--- | :--- | :--- |
| **[Clock](widgets/clock.md)** *(Time)* | The time and date for a city you search for, on that city's time zone. Several clocks, or several cities in one | 12/24 h, date, city, seconds, sunrise and sunset, other time zones |
| **[Telemetry](widgets/telemetry.md)** *(Server Health)* | CPU, RAM, temperature, disk, load and network, with the last hour as a chart, each core and each disk — of the machine Lastboard runs on with no agent and no exporter, or of another server through Glances, Netdata or a JSON endpoint | Source, what to show, warnings, view, refresh rate |
| **[Weather](widgets/weather.md)** | Current conditions, the next 24 hours and the days ahead, from Open-Meteo. No API key | Locations, forecast days, what to show |
| **[Notepad](widgets/notepad.md)** | A rich-text scratchpad with a toolbar: headings, colors, lists, checklists, links, images | Letter size, toolbar |
| **[Markdown](widgets/markdown.md)** | A Markdown block rendered on the board, with source and preview side by side when they fit | Letter size, how the source is shown |
| **[Monitoring](widgets/monitoring.md)** | Your monitored services on a tile: icon, heartbeat, latency, 24-hour uptime; a click opens that service's panel over the board | Which services and their order, what to show, link to the page, refresh |
| **[Docker](widgets/docker.md)** | Containers from one or many hosts, with live CPU/RAM; a click opens that container's panel over the board | Hosts, which containers and their names, what to show, refresh |
| **[Proxmox](widgets/proxmox.md)** | The busiest node's health and the machines that need attention; a click opens that machine's panel over the board | Title, which machines, what to show, refresh |
| **[Service](widgets/service.md)** | A self-hosted service read through its own API, with its buttons: [AdGuard Home](services/adguard-home.md) (pause protection, switch filters), [Home Assistant](services/home-assistant.md) (what is open, who is home, room by room, charts, lights and scenes), [Immich](services/immich.md) (your photos on the board, the albums, the server's jobs), [Jellyfin](services/jellyfin.md) (who is watching, the latest covers, scan), [MySpeed](services/myspeed.md) (run a test, pause the tests), [Pi-hole](services/pi-hole.md) (what is blocked and for whom, pause, update the lists), [Proxmox Backup Server](services/proxmox-backup-server.md) (what is late, what failed, verify), [qBittorrent](services/qbittorrent.md) (what is downloaded and shared, pause, speed limits) and [Sonarr and Radarr](services/sonarr-and-radarr.md) (what comes out, the downloads, search for what is missing) | Service, address, credential, what to show, refresh |
| **[API](widgets/api.md)** | Any JSON endpoint as a tile: figures, a list, or both, and a 30-day chart of the first figure | Address, key, headers and fields, what to show |

The **API widget** is the escape hatch: any endpoint that answers JSON, with its URL, method,
headers, field paths and number/bytes/percent formatting, and a key stored on the server. There are
[recipes](widgets/api.md#recipes) to copy for common services. The request runs on the Lastboard
server, so it reaches private IPs and accepts self-signed certificates.

## Uptime monitoring

Built in, not bolted on. Give a bookmark a URL and a status position and Lastboard probes it.

- **Two modes.** *Tab mode* (the default) checks while somebody has Lastboard open — live dots,
  nothing recorded. **24/7 mode** runs a server-side scheduler that keeps probing whether or
  not anyone is looking, which is what makes history and alerts possible.
- **Check interval** of 30 seconds, or 1, 5, 10 or 30 minutes.
- **History kept for 30 days**, pruned daily.
- **A status page** listing every monitored service with its state, a strip of recent checks and
  its 24-hour uptime, searchable, opened from the top bar once 24/7 monitoring is on; a tab with every
  outage of every service lists what was down, why, when and for how long.
- **Per-service detail** over 24 hours, 7 days or 30 days: uptime percentages, current and
  average response time, a latency chart with a hover crosshair, a heartbeat strip, and a table
  of outages with duration and whether the service recovered.
- **Alerts on the way down and on the way back up**, via **ntfy**, **Gotify**, a **webhook** or
  **push notifications** to your devices even with Lastboard closed, with a configurable failure threshold (1, 2, 3 or 5 consecutive failures) so a blip does not
  wake you, and a *Send test* button to prove delivery before you rely on it.
- **Private services just work** — the probe runs from your server, so `10.x`, `192.168.x` and
  `.local` addresses and self-signed certificates need no extra configuration.

→ [Monitoring & Uptime](monitoring/overview.md) · [Monitoring widget](widgets/monitoring.md)

## Docker

- **Three ways to connect**: the local socket (native install or a mounted socket in Docker),
  **remote TCP or TLS**, or the **[Lastboard Agent](https://git.codigosh.com/CodigoSH/lastboard-agent)** —
  a tiny token-authenticated bridge, so you never have to expose the Docker daemon on the network.
- **Podman too**: a host says which engine it runs, and a Podman host is read through the
  Lastboard Agent or its local socket and appears beside the Docker ones, marked as Podman.
- **Many hosts in one widget**: tick the containers you care about on each host and they all
  appear in one list, each row naming the host it runs on.
- **Live state and resource use**, with the same status dot the Monitoring widget uses.
- **Start, stop and restart** for any account allowed to control Docker: from each row on a
  widget of four columns by three rows or more, and from the container's panel.
- **A click opens the container's panel**, with its details and its log. The **Docker / Podman
  page** shows every host at once, and offers **Open service** when the container says where it
  answers: from a `lastboard.url` or `homepage.href` label, then a reverse proxy rule, then a
  published port, so containers already labeled for another dashboard work here unchanged.
- **Add a host's containers to your board in one go.** A window proposes a bookmark for each
  container, with a name, an address and an icon you can change on its row. It opens by itself
  when you add a host, sorts what it finds into *To add*, *Already on your board* and *Ignored*,
  says which addresses answer, lets you name the section and see it first, and asks before it
  makes anything.
- **A host that stops answering** does not make its containers vanish: they stay, grayed out,
  and the host line says it is not responding.
- **A Docker page** with an overview of every host — what is running, what needs attention, CPU and
  memory — an inventory of all the containers, and a side panel for each one: its ports, mounts,
  networks and health, the *names* of its environment variables (never their values) and its log,
  which can follow live.

→ [Docker](docker/overview.md) · [Docker widget](widgets/docker.md) · [Podman](podman/overview.md)

## Proxmox VE

Lastboard reads your hypervisor with a **read-only API token** (power control is optional) and
shows it beside the services it runs.

- **As many hypervisors as you run.** Each is connected on its own terms, with its own token
  and certificate policy. With more than one, the page opens on a short summary — a card each,
  and the bookmarked services that are down across all of them — and you go into whichever you
  want.
- **A full page** per hypervisor: node CPU/memory/disk with load average and uptime, every
  storage with how full it is, and every virtual machine and container as a tile with a
  24-hour CPU trend line. Each node folds away, which is what keeps a cluster readable.
- **Machines are tied to bookmarks automatically**, by name and by the icon a bookmark wears,
  with the leading ordinal (`15-myspeed`) stripped and a strict "only when exactly one bookmark
  fits" rule — measured on a real host of 29 containers and 55 bookmarks: 16 matched, none
  wrongly. Where no rule should guess, you name the machine on the bookmark itself.
- **That is the point of it**: a stopped container does not just say *stopped*, it says
  **which service it takes with it** — every stopped tile turns a soft red, the ones serving a
  bookmark carry its mark in the corner, and the summary names the service.
- **Start, shut down and restart** a machine, with confirmation — for an account allowed to control Proxmox,
  only on its own hypervisors, and only when the token actually carries `VM.PowerMgmt`, which
  Lastboard asks the host rather than assuming.
  **Nodes can never be powered off from Lastboard**, deliberately.
- **What the hypervisor has been doing**: each node and machine opens its recent tasks — backups,
  starts, migrations — with their state and log, which need only `Sys.Audit`. A node's system log
  is optional and needs `Sys.Syslog` too.
- **An icon for machines that will never have a bookmark** — the runners, the tunnel, the
  container Lastboard itself runs on — chosen from the same picker the bookmarks use and
  stored on your own server.
- **Add a hypervisor's machines to your board the same way** — each running machine is proposed
  at the first private address its network reports, and one without an address opens its
  console in Proxmox.
- **Nothing is written to your database**: no machine names, no figures, no history. Only the
  connection is stored (the token secret is never sent back to a browser), with the icons you
  choose for machines and, if you ignore machines in the window that adds them to the board,
  which ones. The bookmarks you make from them are yours.

→ [Proxmox](proxmox/overview.md) · [Proxmox widget](widgets/proxmox.md)

## Users and personalization

- **Multi-user** with per-user boards, preferences, avatar and password. Exactly one
  administrator — the account the wizard creates; everyone added afterwards is a Member.
- **Theme**: Dark, Light, or **System**, which follows the device and changes with it.
- **Accent color** from presets or a color picker.
- **A background image** per user, resized in the browser before it is stored.
- **Your own panel name and logo** in the browser tab and the top bar.
- **Measurement units**, metric or imperial, applied across every widget that shows one.
- **20 languages**, hand-translated: Arabic, Bengali, Chinese, Dutch, English, French,
  German, Greek, Hindi, Indonesian, Italian, Japanese, Korean, Persian, Polish, Portuguese, Russian,
  Spanish, Turkish and Urdu — with **full right-to-left support** for Arabic, Persian and Urdu.
  The language is set on the server for the first paint, so the login page arrives already in
  your language rather than flashing English first.
- **Installable as an app** (web app manifest) on Android, iOS and the desktop.

→ [Settings](using/preferences.md)

## Your data stays yours

- **One SQLite file** holds everything. To copy it by hand, stop the server first, and take
  `lastboard.db-wal` with it if that file is still there; while the server runs, use the backup below.
- **Full backup and restore** from the browser: every user, every dashboard, every setting and
  **every stored icon**, as one file.
- **Export your dashboards as open, documented YAML** — readable, editable, version-controllable.
- **Import from Homepage** (`services.yaml` and `bookmarks.yaml`), **from Dashy** (`conf.yml`)
  or from a Lastboard YAML file. Import always *adds* dashboards; it never overwrites what you
  already have, and it tells you how many items it will create before it creates any.
- **Icons are downloaded once and served from your own server.** Loading your board reports
  nothing to a CDN — neither your address nor, from the icons requested, which services you
  run. Boards built before this existed are brought in automatically when the server starts.

→ [Import, Export & Backup](using/import-export.md)

## Security

- **Sessions kept on the server**, listed and closed from your profile; passwords hashed with
  **Argon2id** and compared in constant time.
- **CSRF protection** on every state-changing method, and a `Sec-Fetch-Site` check on top.
- A strict **Content-Security-Policy with a per-request nonce**, plus HSTS, `nosniff`,
  `X-Frame-Options` and `Referrer-Policy`.
- **Rate limiting** at 20 req/s with a burst of 50 per IP, and a login lockout after 5 failed
  attempts. Behind a proxy, the client IP is read from the entry **your** proxy appended, so
  the lockout cannot be evaded by forging a header.
- **Signed releases.** `checksums.txt` is signed with **Ed25519**; the public half is embedded
  in the binary as a list, and a missing or invalid signature aborts an update.
- **Optional unprivileged execution** with `PUID`/`PGID`.
- **No telemetry, no analytics, no account.** Lastboard never reports usage anywhere. Every
  outbound request it makes is one you asked for: probing *your* services, reading *your*
  Docker or Proxmox host, fetching an icon you picked, and checking our Forgejo for a new
  release — which goes straight there, with no intermediary.

→ [Security Overview](security/overview.md) · [Headers](security/headers.md) · [Release Signing](security/release-signing.md)

## Table of Contents

- **Getting Started**
  - [Installation](getting-started/installation.md)
  - [Configuration](getting-started/configuration.md)
  - [Bookmarks](getting-started/bookmarks.md)
  - [Updating](getting-started/updating.md)
- **Using Lastboard**
  - [Dashboards](using/dashboards.md)
  - [Settings](using/preferences.md)
  - [Import, Export & Backup](using/import-export.md)
- **Widgets**
  - [Clock](widgets/clock.md)
  - [Telemetry](widgets/telemetry.md)
  - [Weather](widgets/weather.md)
  - [Notepad](widgets/notepad.md)
  - [Markdown](widgets/markdown.md)
  - [Monitoring](widgets/monitoring.md)
  - [Docker](widgets/docker.md)
  - [Proxmox](widgets/proxmox.md)
  - [Service](widgets/service.md)
  - [API](widgets/api.md)
  - [Personalize a widget](widgets/personalize.md)
- **Services in the Service widget**
  - [AdGuard Home](services/adguard-home.md)
  - [Home Assistant](services/home-assistant.md)
  - [Immich](services/immich.md)
  - [Jellyfin](services/jellyfin.md)
  - [MySpeed](services/myspeed.md)
  - [Pi-hole](services/pi-hole.md)
  - [Proxmox Backup Server](services/proxmox-backup-server.md)
  - [qBittorrent](services/qbittorrent.md)
  - [Sonarr and Radarr](services/sonarr-and-radarr.md)
- **Monitoring**
  - [Monitoring & Uptime](monitoring/overview.md)
- **Docker**
  - [Docker](docker/overview.md)
- **Proxmox**
  - [Proxmox](proxmox/overview.md)
- **Podman**
  - [Podman](podman/overview.md)
- **Security**
  - [Overview](security/overview.md)
  - [Headers](security/headers.md)
  - [Release Signing](security/release-signing.md)
- **Help**
  - [Troubleshooting](help/troubleshooting.md)
- **Contributing**
  - [Development Guide](contributing/development.md)

---
[Live Demo](https://lb-demo.codigosh.com) | [Forgejo](https://git.codigosh.com/CodigoSH/Lastboard) | [Support](https://support.codigosh.com/codigosh/lastboard)
