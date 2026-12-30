<div align="center">
  <br />
  <img src="web/public/images/logo.png" alt="Lastboard" width="150" />
  <br /><br />

  <h1>Lastboard</h1>
  <p><strong>The personal dashboard you actually want to open every day.</strong></p>

  <p>
    <a href="https://lb-demo.codigosh.com">
      <img src="https://img.shields.io/badge/Live_Demo-FF4B4B?style=for-the-badge&logo=google-chrome&logoColor=white" />
    </a>
    &nbsp;
    <img src="https://img.shields.io/badge/dynamic/json?url=https://git.codigosh.com/api/v1/repos/CodigoSH/Lastboard/releases/latest&query=%24.tag_name&label=Latest&style=for-the-badge&color=blue" />
    &nbsp;
    <img src="https://img.shields.io/badge/License-Apache_2.0-green?style=for-the-badge" />
  </p>

  <br />

  <img src="assets/mockup.png" alt="Lastboard Dashboard" width="92%" style="border-radius: 14px; box-shadow: 0 20px 60px rgba(0,0,0,0.3);" />

  <br /><br />

</div>

---

<div align="center">

![](https://img.shields.io/badge/🚀_One--line_deploy-1a1a2e?style=for-the-badge)
![](https://img.shields.io/badge/⚡_60fps_native_grid-1a1a2e?style=for-the-badge)
![](https://img.shields.io/badge/🎨_Glassmorphism_UI-1a1a2e?style=for-the-badge)
![](https://img.shields.io/badge/🔒_100%25_self--hosted-1a1a2e?style=for-the-badge)
![](https://img.shields.io/badge/💾_SQLite,_no_DB_setup-1a1a2e?style=for-the-badge)

</div>

---

📖 **[Read the Official Documentation](https://codigosh.com/docs/lastboard/)** for detailed guides on installation, configuration, security, and widget usage.

---

## Why Lastboard

Most self-hosted dashboards are either too heavy, too ugly, or too complex to maintain. Lastboard was built with a simple rule: **nothing ships unless it's fast and looks good doing it.**

It is **one static Go binary** and **one SQLite file**. No database server, no Redis, no Node runtime, no YAML to hand-edit before you see a screen, and no account anywhere. The first run is a three-step wizard in the browser. It fits comfortably on a Raspberry Pi or a 512 MB LXC container, and it ships **zero runtime JavaScript dependencies** on the frontend and a pure-Go SQLite driver on the backend — nothing to compile, nothing to keep in step.

| | |
| :--- | :--- |
| **Shape** | Single static binary (`linux/amd64`, `linux/arm64`) or Docker image |
| **Storage** | One SQLite file, with a full backup from the browser |
| **Setup** | A browser wizard. Zero configuration files |
| **Languages** | 20, hand-translated, with full RTL support |
| **License** | Apache-2.0 |
| **Telemetry** | None. Ever |

---

## Features

### The board

- **A native drag-and-drop grid**, written from scratch in plain JavaScript — no grid library, no framework. Drag tiles anywhere, resize them a cell at a time from the corner. A live outline shows where a tile will land and turns **red** when the target is occupied: nothing is ever pushed aside behind your back, and a drop onto a taken cell is refused rather than guessed at.
- **Bookmarks** with an icon, a label you can place above, below, inside or hide entirely, and an optional **status dot** in any corner that says whether the service is answering: checked automatically, over HTTP only or by its port, with the HTTP codes you count as up.
- **Sections** — containers that group bookmarks under a title. Drop tiles inside and they travel together; move the section to another dashboard and its contents follow. Delete a section and what is inside goes with it — or turn on **Only the section** in the confirmation to keep the contents on the board, where they are.
- **Multiple independent dashboards per user**, each with its own layout and items, switched from the top bar, reorderable by drag, with one marked as the one that opens first.
- **Share a dashboard, read-only** — with the accounts you choose, deciding bookmark by bookmark and widget by widget what each person sees. What is hidden never leaves the server.
- **Move items between dashboards** — one at a time from a tile's menu, or many at once with the selection mode. Arrivals are auto-placed and briefly highlighted so you can see where they landed.
- **Live search** filters the board by label as you type, accents or not: `cafe` finds *Café*.
- **A mobile layout with an order of its own** — which bookmarks appear on a phone, and in what sequence, is set independently of the desktop grid from a bottom sheet that only commits when you save.
- **Grid density** from 3 to 16 columns, per user.

### Make it yours

- **A Personalize tab on every widget, bookmark and section**: five quick styles, text and title colors, background (tinted, plain or none) with transparency, shadow, border, corners and letter size, plus the density of a widget, with the tile drawn beside the form as you choose. Keep a look as a named style, put it on any tile or give it to all of its kind at once, or go back to the original.
- **Views** — the same widget drawn another way: a clock as a day, a world line, a countdown or a face with hands; the weather as hours, wind or a week; your server as panel, rings, cores, disks or network; containers and machines as a list, bars or a grid.
- **How figures and charts are drawn**: numbers, bars, rings, gauges or small charts; lines, areas, bars, steps, dots or heat; and the values from which each figure turns amber and red.
- **Widgets that fill their size**: one row shows the figures, two add a list or a chart, a large tile shows everything, and **What to show** chooses the parts.

### Widgets (10)

| Widget | Description |
| :--- | :--- |
| **Clock** | The time and date for any city you search for, on that city's time zone — one dashboard, several clocks, or several cities in one |
| **Server Health** | CPU, RAM, temperature, disk, load and network, with the last hour as a chart, each core and each disk: of the host with no agent and no exporter, or of another server through Glances, Netdata or a JSON endpoint |
| **Weather** | Current conditions, the next 24 hours and the days ahead, from Open-Meteo. No API key, no registration |
| **Notepad** | A rich-text scratchpad with a real toolbar: headings, colors, lists, checklists, links and images |
| **Markdown** | A Markdown block rendered on the board, with source and preview side by side when they fit, and a lock |
| **Monitoring** | Every monitored service on a tile: what is down first, the latest checks, latency and 24-hour uptime |
| **Docker** | Containers from one or many hosts, with live CPU/RAM and start/stop/restart |
| **Proxmox** | Your hypervisor's node health and the machines behind your bookmarks, with start, shutdown and restart |
| **Service** | AdGuard Home, Home Assistant, Immich, Jellyfin, MySpeed, Pi-hole, Proxmox Backup Server, qBittorrent, Radarr and Sonarr read through their own APIs and controlled from the board: pause protection or switch its filters, see what is open and how warm each room is, turn on a light or launch a scene, have your latest photos and the ones of this day in other years on the board, see who is watching what and the covers of what was added lately, run a speed test or pause the tests, update the lists of your DNS blocker, see which backups are late or failed and verify them, know what comes out, what is downloading and what is missing and search for it, pause a torrent or slow them all down |
| **API** | Any JSON endpoint on a tile, as figures, a list or both, with an optional 30-day chart — with recipes for common self-hosted services |

The **API widget** is the escape hatch for everything without a dedicated widget: URL, method, headers, JSON field paths, list or metric layout, and number/bytes/percent formatting, with the service's key stored on the server and placed where you write `{{key}}`. The documentation has [recipes](https://codigosh.com/docs/lastboard/widgets/api/#recipes) to copy for Paperless-ngx, Immich, Jellyfin, Sonarr, Radarr, SABnzbd, Tautulli, Overseerr/Jellyseerr, Bazarr, Prowlarr, Home Assistant, Uptime Kuma, Forgejo/Gitea, Speedtest Tracker and Nextcloud. The request runs **on the server**, so it reaches private IPs and accepts self-signed certificates that a browser would refuse.

### Uptime monitoring, built in

Give a bookmark a URL and a status position and Lastboard watches it. No second tool to deploy.

- **Two modes** — *tab mode* checks while somebody has Lastboard open (live dots, nothing stored); **24/7 mode** runs a server-side scheduler that keeps probing whether or not anyone is looking.
- **Check interval** of 30 seconds, or 1, 5, 10 or 30 minutes, with **30 days of history**, pruned daily.
- **A searchable status page** (in 24/7 mode) with every service's state, a strip of recent checks and its 24-hour, 7-day and 30-day uptime, and a tab that draws the outages as a grid of services by days — what was down, why, when and for how long.
- **Per-service detail** over 24 hours, 7 days or 30 days: uptime percentages, current and average response time, a latency chart with a hover crosshair, a heartbeat strip, and an outage table with durations and recoveries.
- **Alerts down and up** to as many **channels** as you like, in a list of their own: **ntfy**, **Gotify**, a **webhook** or **push notifications** to your phone and computers even with Lastboard closed (they go through your browser maker's push service, end-to-end encrypted, and only if you turn them on). Each channel has its own switch and its own *Send test*, says how its last alert went, and one that fails does not stop the others and **is sent the alert again until it takes it**, also across a restart; a failure threshold (1, 2, 3 or 5 consecutive failures) keeps a blip from waking you. Each channel chooses what it carries, and the administrator can be told through any of them **when a new version is out**.
- **Private services just work** — the probe runs from your server, so `10.x`, `192.168.x`, `.local` and self-signed certificates need no extra configuration.

### Docker

- **Three ways to connect**: local socket (any path), remote **TCP** or **TLS**, or the [Lastboard Agent](https://git.codigosh.com/CodigoSH/lastboard-agent) — a tiny token-authenticated bridge, so you never expose the Docker daemon over the network.
- **Podman too**: pick it as the engine of a host, with the agent or its socket. Lastboard asks the host which engine it runs and corrects the choice if it is wrong. The [Podman guide](https://codigosh.com/docs/lastboard/podman/overview/) has the two settings it needs and Quadlet files to run Lastboard and the agent as services.
- **Hosts belong to your account**, set up once in Settings and chosen by each widget. **Many hosts, one list**: tick the containers you care about on each host; they appear together, each row naming where it runs.
- **Live state and resource use** on the board, and **start / stop / restart** from a container's panel on the Docker page for any account allowed to control Docker; a click on a row of the widget opens that container's panel over the board. A member reaches Docker only through its own agents; the server's socket and TCP or TLS daemons are the administrator's.
- **A Docker page** with an overview of every host (what is running, what needs attention, CPU and memory), an inventory of all the containers, and a side panel for each one: how it is set up — ports, mounts, networks, the *names* of its environment variables, never their values — and its log, which can follow live. Details and logs on an agent host need Lastboard Agent v1.3.0 or later.
- **A container's panel opens its service**, from its bookmark or, failing that, from a `lastboard.url` or `homepage.href` label, then its first published port — so containers already labeled for another dashboard work here unchanged.
- **Add a host's containers to your board in one go.** A window proposes a bookmark for each container, with a name, an address and an icon you can change on its row: the address the container names itself (`lastboard.url`, `homepage.href`, Traefik or Caddy labels), or its published ports. It opens by itself when you add a host, sorts what it finds into *To add*, *Already on your board* and *Ignored*, says which addresses answer, lets you name the section and see it first, and asks before it makes anything.
- **A host that stops answering** doesn't make its containers vanish: they stay, grayed out, with the host line saying it isn't responding.

### Proxmox VE

- **Read your hypervisors with an API token** — read-only if you want. Nodes with CPU, memory, disk, load average and uptime; every storage with how full it is; every VM and container as a tile with a 24-hour CPU trend, and every node foldable so a cluster stays readable.
- **More than one cluster is fine.** Connect as many as you run, each with its own token and certificate policy. The page then opens on a short summary — a card each, and the bookmarked services that are down across *all* of them — and you go into whichever you want.
- **Machines are tied to your bookmarks automatically**, by name and by the icon a bookmark wears, with filing prefixes (`15-myspeed`) stripped and a strict *only when exactly one bookmark fits* rule. Measured on a real host of 29 containers and 55 bookmarks with nothing configured: **16 matched, none wrongly.**
- **That is the point of it.** A stopped container doesn't just say *stopped* — it says **which service it takes with it**: every stopped tile turns a soft red, the ones serving a bookmark carry its mark in the corner, and the summary names the service by name.
- **Start, shut down and restart** a machine with confirmation, only on the hypervisors you connected, and only when the token really carries `VM.PowerMgmt` — which Lastboard asks the host rather than assuming. **Nodes can never be powered off from Lastboard**, deliberately.
- **What the hypervisor has been doing**: each node and each machine opens its last fifty tasks — backups, starts, migrations, snapshots — with their state and log, which keeps following while a task runs. It needs only `Sys.Audit`, which the recommended role already has. A node's **system log** is optional and needs `Sys.Syslog` as well; without it the page does not offer it and nothing else is affected.
- **Add a hypervisor's machines to your board the same way.** Each running machine is proposed at the first private address its network reports — a container's own, or what a virtual machine's guest agent says; a `lastboard.url:` line in its notes comes first — and one without an address opens its console in Proxmox.
- **Nothing is written to your database**: no machine names, no figures, no history. Only the connection (the token secret is never sent back to a browser), the icons you choose for machines and, if you ignore machines in the window that adds them to the board, which ones (by node and number). The bookmarks you make from them are yours.

### Yours to keep

- **Full backup and restore** from the browser — every user, every dashboard, every setting and **every stored icon**, in one file, optionally sealed under a password so nothing in it can be read without it.
- **Export as open, documented YAML**: readable, editable, version-controllable.
- **Import from Homepage** (`services.yaml`, `bookmarks.yaml`), **from Dashy** (`conf.yml`), or from a Lastboard export. Import always *adds* dashboards and never overwrites, and tells you how many items it will create first.
- **Icons are downloaded once and served from your own server.** Loading your board reports nothing to a public CDN — not your address, and not which services you run. Boards built before this existed are brought in automatically on startup.

### Personal, multi-user and multilingual

- **Multi-user** with per-user boards, preferences, avatar and password. Exactly one administrator — the account the wizard creates.
- **Per-account permissions**, chosen when the administrator creates an account and editable later: start from *View only*, *Standard* or *Homelab*, or set each one yourself — editing the board, several boards, import and export, fetching icons, API widgets, other machines' health, controlling services from their widgets, reaching the local network, the up/down dots, monitoring and alerts, the server's own load, and Docker and Proxmox at none, view or control. What an account may not use is left out of its screens, and the server checks every request. A **label** of your choosing replaces the role under the name.
- **Real dark/light mode** with dedicated color token sets per theme, not a CSS filter — plus a **System** option that follows the device and changes with it.
- **Accent color**, a **background image** per user, and **your own panel name and logo** in the tab and top bar.
- **Metric or imperial units**, applied across every widget that shows one.
- **20 languages, hand-translated** — Arabic, Bengali, Chinese, Dutch, English, French, German, Greek, Hindi, Indonesian, Italian, Japanese, Korean, Persian, Polish, Portuguese, Russian, Spanish, Turkish, Urdu — with **full right-to-left layout** for Arabic, Persian and Urdu. The language is applied on the server for the first paint, so even the login page arrives in your language instead of flashing English.
- **Installable as an app** on Android, iOS and the desktop.

### Operations

- **A web updater** that downloads, verifies the signature and the checksum, extracts, **runs the new binary once on your server**, **copies your database**, installs and restarts — showing each step as it happens. Nothing is changed unless every step before the swap passed, the version you had stays beside the new one, and the server comes back **without closing its port**, so a reverse proxy or tunnel in front never sees it down. An installation made from a container image — Docker, Podman, or an OCI image on Proxmox VE — is told when there is a newer image instead of being offered a button that could not work there.
- **Beta channel**, opt-in per user.
- **One-line install** on Linux with a systemd unit, `--uninstall`, `--purge` and `--reinstall`, that tells you which version you have and stops when you already have the latest, and a timestamped copy of your database taken before every upgrade.
- **Runs unprivileged** on request (`PUID`/`PGID`), fixing data-directory ownership itself before dropping privileges.
- **A way back from a forgotten password**, run on the server itself: `lastboard password reset <username>` (and `lastboard 2fa reset <username>` for a lost phone).
- **Structured logging** (`LOG_FORMAT=json`) and a `/api/health` endpoint.

### Security

Lastboard is built with defense-in-depth from the ground up:

- **Two-step sign-in** with any authenticator app, with single-use recovery codes; **passkeys** to sign in with a fingerprint, face or screen lock and no password; **signing in with your own identity provider** over OpenID Connect (Authentik and the like), for accounts the administrator has already created; and, behind an auth proxy (Authelia, Authentik, oauth2-proxy), **signing in through the proxy** — off unless configured, and only for accounts that already exist.
- **Sessions stored on the server**, carried by an HMAC-SHA256 signed cookie: signing out ends them everywhere, every account can see where it is signed in and close any session, and a password change ends them all; passwords hashed with **Argon2id**, at most two at a time so a flood of sign-ins cannot exhaust a small server; constant-time verification.
- **CSRF protection** on every state-changing method, plus a `Sec-Fetch-Site` check the page cannot forge.
- **A strict Content-Security-Policy with a per-request nonce**, so injected markup cannot execute as script — alongside HSTS, `nosniff`, `X-Frame-Options` and `Referrer-Policy`.
- **Rate limiting** at 20 req/s (burst 50) per IP, and a lockout after 5 failed attempts — at sign-in, and per account wherever the password is asked for again (changing it, deleting an account, resetting the instance). Behind a proxy the client IP is read from the entry **your** proxy appended, not the one the caller sent, so the lockout cannot be evaded with a forged header.
- **Signature-verified updates**: `checksums.txt` is signed with **Ed25519** and the public half is embedded in the binary as a list; a missing or invalid signature aborts the update.
- **Optional unprivileged execution** via `PUID`/`PGID`, with the data directory fixed up automatically before privileges are dropped.
- **Authorization declared route by route**, not by a list of public path prefixes inside the middleware — so nothing becomes reachable without a session by accident of its URL, including anything that falls through to the app shell. Stored icons are served with their own sandboxed CSP.

For the full breakdown, see the [Security Overview](https://codigosh.com/docs/lastboard/security/overview/).

Remote Docker hosts are reached through [Lastboard Agent](https://git.codigosh.com/CodigoSH/lastboard-agent), a tiny token-authenticated bridge, so you never have to expose the Docker daemon over TCP.

---

## Installation Methods

### Quick Start with Docker (Recommended)
The easiest way to get started is using Docker. Images are automatically built and published to our Forgejo registry.

**Using Docker Compose:**
```yaml
services:
  lastboard:
    image: git.codigosh.com/codigosh/lastboard:latest
    container_name: lastboard
    ports:
      - "8080:8080"
    environment:
      - TZ=America/New_York
      # "true" when people reach it through a reverse proxy or a tunnel
      # (Nginx, Nginx Proxy Manager, Caddy, Traefik, Pangolin, Cloudflare Tunnel...).
      - TRUST_PROXY=false
    volumes:
      - ./data:/var/lib/lastboard
    restart: unless-stopped
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"
```

**Using Docker CLI:**
```bash
# Note: Add `-e TRUST_PROXY=true \` before the image name behind a reverse proxy or a tunnel (Pangolin, Cloudflare Tunnel...).
docker run -d \
  --name lastboard \
  -p 8080:8080 \
  -e TZ=America/New_York \
  -v $(pwd)/data:/var/lib/lastboard \
  --restart unless-stopped \
  git.codigosh.com/codigosh/lastboard:latest
```

For advanced configuration options, environment variables, and data backups, please refer to the [Configuration Guide](https://codigosh.com/docs/lastboard/getting-started/configuration/).

---

### Quick Install (Linux)
Run this command to install or update Lastboard automatically:

```bash
curl -fsSL https://git.codigosh.com/CodigoSH/Lastboard/raw/branch/main/install.sh | sudo bash
```

For more details on building from source, check the [Development Guide](https://codigosh.com/docs/lastboard/contributing/development/).

---

## Updates

Updates come straight from the official repository, with no proxy or intermediary in between, and are verified against a signed checksum file before anything is installed.

For detailed updating instructions, visit the [Updates Guide](https://codigosh.com/docs/lastboard/getting-started/updating/), or see our [Security Policy](./SECURITY.md) for how update delivery works.

---

## Support & Recognition

We are an open-source initiative managed through [Open Source Europe](https://opencollective.com/codigosh).

### Financial Support
If you find our tools useful, consider supporting our infrastructure through an unconditional donation.

[<img src="https://opencollective.com/codigosh/donate/button@2x.png?color=blue" width="250" />](https://opencollective.com/codigosh)

### Acknowledgments
Special thanks to everyone supporting our mission. 
<a href="https://opencollective.com/codigosh">
  <img src="https://opencollective.com/codigosh/tiers/backer.svg?width=890&button=false" />
</a>

---

## Credits

- **Interface icons**:
  - Feather Icons (MIT - https://github.com/feathericons/feather)
  - Material Design Icons (Apache 2.0 - https://github.com/google/material-design-icons)
- **Icon set in the picker** (CC BY 4.0, searched on jsDelivr and then stored by your own instance, not bundled), **and the logos of Docker, Proxmox and the services** the Service widget reads, which do ship with Lastboard:
  - Selfhst Icons (CC BY 4.0 - https://github.com/selfhst/icons)
- **Weather data**: Open-Meteo (CC BY 4.0 - https://open-meteo.com)

Full attribution, including the Go modules compiled into the binaries, lives in [NOTICE](NOTICE).

---

A project by [CodigoSH](https://git.codigosh.com/CodigoSH) — built to last.

