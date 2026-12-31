# Import, Export & Backup

Lastboard has **two separate features** that are easy to confuse. This page explains when to use each. Both live under **Settings → Data**; the full backup is the administrator's, and import and export are also there for any account allowed to move boards in and out.

| | **Full backup** | **Import / Export dashboards** |
| :--- | :--- | :--- |
| Scope | Everything: users, all dashboards, settings | Dashboards, their bookmarks and the sections that group them |
| Format | Backup file (complete snapshot) | Open, documented **YAML** |
| Restoring | **Overwrites** your current data | **Adds** new dashboards; deletes nothing |
| Use it for | Disaster recovery, moving to another instance | Sharing a layout, migrating from another app, keeping a portable copy |

> Rule of thumb: **Full backup** is for *recovering or relocating your whole instance*. **Import/Export** is for *moving dashboards around* without touching anything else.

Both live in the same **Settings → Data** panel:

![Data settings](../assets/p-data.png)

## Full Backup

Saves and restores what you have set up — every user, every dashboard, your settings and your stored icons — as a single file. What the server records while it runs, such as the monitoring history, [is not part of it](#what-a-backup-leaves-out).

- **Backup** — **Make a backup** downloads a complete copy of your instance. It asks for your own password: the file holds every account's password hash and every service's key, so an open session alone is not enough to take it away.
- **Restore** — upload a backup to set an instance up again the way it was when the backup was made. It asks for your own password first: a restore puts back every account and every way of signing in, so an open session alone is not enough for it.

### What a backup leaves out

A restore replaces the accounts and the boards, and what the server had recorded about them goes too, **even on the server the backup came from**:

- **The charts of API widgets.** Their points start again from nothing.
- **Monitoring history.** Past checks, availability figures and the list of outages start again from nothing. Certificate expiry dates are read again by later checks.
- **What each notification channel had already been told.** With 24/7 monitoring, a service that is down can be alerted again, and so can a certificate close to expiring or a new version already announced.
- **Push notification devices.** On the same server, a device is added back the next time Lastboard is opened on it, and **receives nothing until then**. The browser you restore from has its stored data cleared: check Push there and press **Enable** if it is not listed. On another server, press **Enable** on every device.
- **Open sessions.** Everybody signs in again.

To keep all of that as well, for instance to move a server with its history, copy the database file itself with the server stopped, and its `lastboard.db-wal` if that file is still there.

### What is inside, and protecting it

A backup holds each account's **Proxmox connections, Docker hosts, monitoring settings and notification channels**, the **icons you chose for Docker containers and Proxmox machines**, the list of services you chose to **ignore** when adding them to the board, the order a phone shows bookmarks in, **who each dashboard is shared with** and what each person sees of it, the services whose alerts you **muted**, the **API keys** you typed into your widgets, the **passwords** of Server Health widgets that read another server, the **agent tokens** of Docker hosts, the **Proxmox tokens**, the **tokens of your notification channels** (ntfy, Gotify, webhook), each account's **two-step sign-in secret** and its recovery codes (as hashes, as they are kept), each account's **passkeys** (public keys only), the **sign-in provider** set up in Settings with its client secret, the **sign-in provider accounts** each one connected, and every account's **password hash**. Downloaded as it is, it carries all of that unencrypted, so treat the file like the database itself.

The window that **Make a backup** opens lets you type a **password** (and confirm it). The whole file is then sealed under it: nothing inside can be read without it. Leave the fields empty and press **Download Backup** for the plain file.

- The password is at least **8 characters**, as an account's is. Backups made earlier with a shorter one still restore.
- The password is **not stored anywhere**. **There is no recovery**: a protected backup whose password is lost cannot be opened.
- To restore a protected backup, choose the file as usual and type its password when asked. A wrong password asks again, and nothing is changed until it is right.
- Sealing uses Argon2id to derive the key and AES-256-GCM to encrypt, both from the Go standard library and its extended crypto module.

Backups taken on earlier versions restore too. One taken before each account had its own settings (before 1.9) holds the Proxmox and monitoring configuration for the whole server, and a restore hands it to the administrator; one taken before settings traveled at all does not include them, and restoring it leaves whatever the instance already has untouched. A backup that cannot be read in full fails with an error instead of producing a file with a gap in it.

A backup can be up to **64 MB**, protected or not. A server whose backup would be larger (many accounts with large avatars, logos or backgrounds) says so when you download it, instead of handing you a file it could not restore.

A file a restore cannot use is refused **before anything is changed**, and the message says why: one that is cut short or is not a Lastboard backup, one without an administrator account, and one taken by a **newer** version of Lastboard — whatever that version added would be lost, so update this server first and restore after. A pre-release of the same version is not newer.

Because the icons travel inside the file, restoring on a machine with no internet still gives you the board exactly as you left it. Backups taken before icons were stored locally restore fine too: their bookmarks come back with the URLs they were saved with, and the next restart stores those pictures for you.

> **Warning:** Restoring **overwrites all current data** and cannot be undone. Every restored account starts a new session generation, so **everybody is signed out**: sign in again afterwards. Use it for recovery, or to move a full setup to another Lastboard instance — not to merge dashboards.

## Export (YAML)

**Export bookmarks (YAML)** downloads your bookmarks and sections, without the widgets, as **open, documented YAML** — no lock-in, easy to read, edit, and version-control. The file lists each dashboard and its bookmarks:

```yaml
version: 1
dashboards:
  - name: Home
    items:
      - type: bookmark
        title: Jellyfin
        url: http://10.0.0.7:8096
        icon: jellyfin
        group: Media
```

Two sections of one board with the same name stay two: the second is written as `Name (2)`.

**Widgets are not in the file**, and neither is what you chose in a bookmark's or a section's **Personalize** tab: a full [backup](#full-backup) carries both.

Each item has a `type`, `title`, and `url`, plus optional `icon`, `group` (the section it belongs to), `description` and `status_check`. An `icon` is an address, an emoji, or the name of an icon in the libraries (`jellyfin`, as above). When the bookmarks use icons stored on your server, an `icons:` block at the end of the file holds those images, so the file stands on its own.

## Import Dashboards

Bring dashboards in from another tool or a native export. **Import always creates new dashboards — it never deletes or overwrites what you already have.**

1. Choose the **format** of your file — or leave it on **Detect automatically**, which reads the file as whatever it is. A file picked under the wrong format is read as the right one too.
2. Pick the **file**.
3. Confirm — Lastboard tells you how many items it will import, and how many entries of the file it leaves out, before creating anything.

### Supported formats

| Format | Source file |
| :--- | :--- |
| **Detect automatically** | The default: any of the files below |
| **Native (Lastboard YAML)** | A file produced by *Export bookmarks (YAML)* above |
| **Homepage — services.yaml** | Homepage's services configuration |
| **Homepage — bookmarks.yaml** | Homepage's bookmarks configuration |
| **Dashy — conf.yml** | A Dashy configuration file |

Items that don't belong to a named group are placed under an **Ungrouped** section. After importing, you're switched to the first new dashboard so you can review and rearrange it.

### What a Homepage or Dashy file turns into

- **Each group becomes a section**, laid out side by side across the board. A group nested inside another (Homepage allows it) becomes its own section named after both — *Media / Servarr*.
- **Entries with no usable address are left out**, and the confirmation says how many. That covers a service that only points at a Docker container (it has no `href`) and an address that is still a template such as `{{HOMEPAGE_VAR_URL}}` or `${URL}`, which only Homepage can fill in.
- **Icons become the real logos, stored on your server.** A name from Homepage or Dashy (`plex.png`, `sh-sonarr`, `si-github`, `hl-plex`) is looked up in the same icon libraries as the icon picker, and the image is then saved on your server like any other icon — opening the board asks nobody for it. A file in your own Homepage folder (`/images/unifi.png`) is looked up by its file name. An emoji is kept as it is, and so is a full address.
- **Some icons start empty**, and the bookmark shows the default arrow: the one-color glyph sets (Material Design `mdi-…`, Font Awesome), Dashy's `favicon` and `generative`, and any name that none of the libraries has. Pick one for them from the icon picker afterwards.
- **Without a connection to the libraries,** the names are still turned into the address Homepage's own library would give them, and your server stores the images whenever it can reach them.
- **`ping` and `siteMonitor` switch the status check on.** Widgets are not imported — Lastboard's own widgets are set up from the dashboard.
- **Either Homepage option reads either file.** The two files differ only in how an entry is written, so choosing *bookmarks.yaml* for a services file, or the other way round, still works.
- **A failed import leaves nothing behind.** If it stops half-way — you reach the item limit, the connection drops — the dashboard it was building is removed again, and you are told why when it is something you can fix.

A file to import can be up to **32 MB**, and is not read if it holds about a million separate parts, or if its YAML aliases (`*name`) unfold into far more than is written in it; a dashboard of 20,000 bookmarks is well within that. Group names from a Homepage or Dashy file are cut at 200 characters.

The export **carries the images** your bookmarks use inside the file, so it can be opened on another Lastboard and show the same pictures. That makes the file larger — a board of 25 bookmarks comes to about a megabyte. If you import through a reverse proxy, allow bodies of that size (nginx's `client_max_body_size` defaults to 1 MB), or the proxy answers before Lastboard sees the file.
