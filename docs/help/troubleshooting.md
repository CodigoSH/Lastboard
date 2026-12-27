# Troubleshooting

Common issues when self-hosting Lastboard, and how to resolve them.

## "Database directory is not writable"

Lastboard can't write its SQLite file. This usually happens when running unprivileged (`PUID`/`PGID`) against a data directory owned by another user, common on **Proxmox/LXC** bind mounts.

- Remove `PUID`/`PGID` to run as `root` (the safe default), **or**
- Make sure the data directory is owned by the `PUID`/`PGID` you set.

See [Configuration → PUID / PGID](../getting-started/configuration.md#puid--pgid-running-unprivileged).

## Nobody can sign in, or it does not start: the disk is full

Signing in writes to the database, so with no space left it fails with a general error for everybody, and Lastboard does not start again if it is restarted. The log says `database or disk is full`.

Free some space on the disk that holds the data directory (`/var/lib/lastboard`, or the volume you mounted there) and restart. Nothing has to be repaired. Do not delete `lastboard.db-wal`: the latest changes may still be only there.

## It does not start: "database disk image is malformed" or "file is not a database"

The database file is damaged, usually by a disk that is failing or by a copy made while the server was running. Lastboard leaves the file as it found it.

1. Stop Lastboard, and move `lastboard.db`, `lastboard.db-wal` and `lastboard.db-shm` out of the data directory to a folder of their own. Keep them.
2. Put something good in their place:
   - **A copy the installer made.** Native installations keep the three most recent ones beside the database, as `lastboard.db.backup-…`. [How to restore one](../getting-started/configuration.md#environment-variables).
   - **A full backup.** Start Lastboard with no database, create an account, and restore the file in **Settings → Data**. See [Import, Export & Backup](../using/import-export.md#full-backup).

With neither, the `sqlite3` program can often save most of a damaged file: `sqlite3 damaged.db .recover | sqlite3 lastboard.db`. The new file has to belong to the user Lastboard runs as.

## Too many "429 Too Many Requests" / login lockouts

Behind a reverse proxy without `TRUST_PROXY`, every visitor appears to come from the proxy's IP, so they share one rate-limit and lockout bucket.

Over IPv6 the sign-in lockout counts a whole **/64**, which usually means every device of one home network: after five wrong passwords from one of them, signing in from the others waits too. Sessions already open carry on.

A setting spelled in a way Lastboard cannot read falls back to its default, so
`TRUST_PROXY=True` — with a capital letter — means the same as not setting it at
all. Lastboard says so at startup: look for `configuration ignored` in the log,
which names the setting, the value found and what will be used instead.

- Set `TRUST_PROXY=true` **only** when Lastboard sits behind a reverse proxy or a tunnel (Nginx, Nginx Proxy Manager, Traefik, Caddy, Pangolin, Cloudflare Tunnel…).
- Never enable it when Lastboard is exposed directly to the internet — it would let clients spoof their IP.
- Lastboard notices a proxy it was not told about: when requests come from this machine or the local network carrying the headers a proxy adds, **Settings → About** lists **A proxy is in front and was not declared** for the administrator, and the log says so once.

See [Configuration → TRUST_PROXY](../getting-started/configuration.md#trust_proxy).

## "Too many attempts" when changing a password or deleting an account

The same lockout that guards the sign-in page guards every place that asks for your password again — changing it, your username, adding, editing or deleting an account, removing its two-step sign-in, downloading or restoring a backup, resetting the system. It counts **per account**: after 5 wrong passwords within an hour, that account waits 5 minutes before it accepts another try, whatever it types. For an hour after the wait, a single wrong password makes it wait again. A right password clears the count. Nobody else's account is affected.

## I forgot my password

- **A member** asks the administrator, who opens the account in **Settings → Users** and types a new password. It ends the account's open sessions and removes its passkeys, which they can add again afterwards. Two-step sign-in stays as it was.
- **The administrator** — or anybody, if the administrator cannot help — runs a command on the machine Lastboard runs on, as the same user the server runs as, so the database keeps its owner. It asks for the new password on the terminal, twice, without showing it:

  ```bash
  # Docker — the -it is needed: the command asks you a question
  docker exec -it lastboard /app/lastboard password reset <username>

  # Installed with install.sh (systemd)
  sudo -u lastboard env DB_FILE=/var/lib/lastboard/lastboard.db lastboard password reset <username>
  ```

  It sets the new password, ends every session the account had, and any sign-in still waiting for its two-step code, and clears that account's own "too many attempts" waits, for passwords and for codes; the server can stay running. It changes nothing else, and passkeys stay: if you think somebody else got into the account, check the list under **My Profile** after signing in and remove any you do not know. If that account also lost its phone and its codes, run `2fa reset` below as well. The password is typed on the terminal and never given on the command line, so it stays out of the shell's history. Having a shell on the machine is what proves you may do it, so there is no way to do this from the browser — and no e-mail link either: Lastboard has no way to send e-mail.

  If the sign-in page itself says too many attempts, that wait is the address's and ends by itself in a few minutes.

## I lost the phone with my sign-in codes

Sign in with one of your **recovery codes** instead: on the code step, choose **Use a recovery code** and type one of the ten you saved when you turned two-step sign-in on. Each one works once. Once in, open **My Profile → Two-step sign-in** and either turn it off and on again with your new phone, or get **New recovery codes**.

Without the phone and without the codes:

- **A member** asks the administrator, who opens the account in **Settings → Users** and chooses **Remove two-step sign-in**. The member then signs in with the password alone and can turn it on again.
- **The administrator** — or anybody, if the administrator cannot help — runs a command on the machine Lastboard runs on, as the same user the server runs as, so the database keeps its owner:

  ```bash
  # Docker
  docker exec lastboard /app/lastboard 2fa reset <username>

  # Installed with install.sh (systemd)
  sudo -u lastboard env DB_FILE=/var/lib/lastboard/lastboard.db lastboard 2fa reset <username>
  ```

  It takes two-step sign-in off that account and nothing else; the server can stay running. Having a shell on the machine is what proves you may do it, so there is no way to do this from the browser.

## "Check for Updates" says I am up to date, but a release is out

- Turn on the **Beta channel** in **Settings → About** if the release is a beta; it is a setting of each account.
- A release's page appears about ten minutes after its tag is pushed, and a check made before then keeps its answer for ten minutes. Press **Check for Updates** again a little later.
- An installed app that was open before you updated keeps running the old interface: close it fully and open it again.

See [Updating](../getting-started/updating.md).

## The dashboard disconnects or widgets stop updating behind a proxy

Live widgets and status updates use long-lived connections (WebSocket/SSE). Some proxies close idle connections or don't upgrade them.

- Ensure your proxy **passes WebSocket upgrades** and doesn't impose a short read/idle timeout on the Lastboard route.
- For Nginx, forward the `Upgrade`/`Connection` headers and raise `proxy_read_timeout`.

## The telemetry widget shows only dashes

The [telemetry widget](../widgets/telemetry.md) gets the numbers of this server over a WebSocket. A dash in **every** figure, with **no connection to the server for live data** when you hover it, means that socket was not opened. It is not the virtual machine or the LXC container: CPU and RAM are read there like anywhere else. A dash in the temperature alone is different — the machine has no sensor Lastboard can read, which is normal in a virtual machine or a container.

Two causes, both in the proxy in front:

- **The proxy changes the address.** The socket is accepted only when the page's address matches the one the request reaches Lastboard at. A proxy that rewrites it (to `127.0.0.1:8080`, say) gets the socket refused with `403`, and **Settings → About** lists **Telemetry cannot connect**. Set `TRUST_PROXY=true` so Lastboard also reads `X-Forwarded-Host`; if it is already on, make the proxy keep the original `Host`, or send `X-Forwarded-Host`.
- **The proxy does not pass WebSockets.** See the section above.

## An API or monitored service shows "Unreachable" / down, but it works in my browser

The request runs on the **Lastboard server**, not your browser, so what matters is reachability *from the host*.

- Confirm the URL responds from the Lastboard machine (e.g. `curl` from that host).
- Use an address the server can reach — a container name or private IP may differ from what your browser uses.
- Self-signed certificates are accepted, so that alone won't cause failure.
- For the API widget, a missing or wrong **credential** also shows as Unreachable. See the [API Widget](../widgets/api.md#troubleshooting).

## A monitored service shows no history

- History is only recorded with **24/7 monitoring** on. With it off the up/down dots still work, but nothing is stored, so there is no history to show.
- Recorded checks are kept for **30 days**; older data is pruned.

See [Monitoring & Uptime](../monitoring/overview.md).

## The Proxmox page says the token cannot see anything

Almost always privilege separation on the token. A token created **without** `--privsep 0`
needs an ACL entry of its own as well as the user's, and what applies is the *intersection* of
the two — so a brand-new token can end up able to do nothing at all. Recreate it with
`--privsep 0`, or give the token its own ACL entry.

**Save and connect** reads the host immediately and reports what the token can actually see, so
you can fix it there rather than discovering it later. See
[Proxmox → Create the token](../proxmox/overview.md#1-create-the-token-on-your-proxmox-host).

## The Proxmox start and shutdown buttons are missing

Two reasons, and Lastboard tells you which:

- **The token has no `VM.PowerMgmt`.** Lastboard asks the host what the token may do rather than
  assuming, so the buttons are simply not drawn. Add the privilege to the role, or leave it off
  deliberately for a read-only integration.
- **The machine is not on one of your hypervisors.** Power actions work on the hypervisors you
  connected yourself, on the page and in the widget alike.

Nodes never get these buttons, at any privilege level. That is deliberate — see
[Starting and stopping](../proxmox/overview.md#starting-and-stopping).

## A Proxmox machine shows the default icon and no bookmark

Matching is deliberately strict: naming the wrong service as the one that went down is worse
than naming none. A machine goes unmatched when its name does not resolve to **exactly one**
bookmark — two bookmarks would fit, or none does (`23-jellyfin-musica` against a bookmark
called *Jellyfin Music* is a different word in a different language).

- If a bookmark does serve it, edit the bookmark and under **Runs on**, choose **Proxmox** and pick the machine. That
  always wins over the guess.
- If nothing will ever bookmark it — a CI runner, a tunnel, the container Lastboard itself runs
  on — open the machine and click its icon to
  [choose one](../proxmox/overview.md#machines-that-will-never-have-a-bookmark).

## Several services are slow or down at the same moment

When many services are checked together, Lastboard looks up their names within the same second. A DNS server with a **rate limit** may drop some of those lookups without answering. A check then waits for the lookup to be tried again, or fails, while the service itself is fine. Asking for one name at a time from the same machine works, which is what makes it hard to see.

AdGuard Home limits queries per second by default. Under **Settings → DNS settings → Rate limit**, raise the limit, exempt the machine Lastboard runs on, or set it to `0` if that DNS server only serves your own network. Other DNS servers may have a similar setting.

## A badge says the dashboard is offline

Lastboard shows an offline indicator when a request to **its own server** fails. It is about
your browser's link to Lastboard, not about your services — a service being down shows up as a
red status dot on its tile instead.

The board keeps a copy of its last layout in the browser, so it still draws while the badge is
up — but changes made in that state cannot reach the server and are not sent later. Adding or
editing something on the board says that it was not saved and puts it back as it was; try again
once the badge is gone. Text in the notepad and Markdown widgets stays in the widget, unsaved.
The badge clears itself as soon as a request succeeds again. The service worker is only there for push notifications and keeps no copy of the app, so
an installed Lastboard needs to reach the server exactly as the browser tab does.

## After restoring a backup, the app looks broken or shows old data

A restore replaces the database, but your browser may still hold cached assets or local state.

- Do a hard refresh (**Ctrl/Cmd + Shift + R**), or open the app in a private window.
- A restore signs everybody out, because every restored account starts a new session. Sign in again.

## Notifications never arrive

- Alerts require **24/7 monitoring** — there's no server to send them in tab mode.
- Use **Send test** on the channel's page, in **Settings → Notifications**, to verify the endpoint and token; the channel's row says how its last alert went.
- Check that the notification server is reachable from the Lastboard host.

See [Monitoring → Notifications](../monitoring/overview.md#notifications).

## Still stuck?

Contact [Support](https://support.codigosh.com/codigosh/lastboard) — include your version, how you run Lastboard (Docker/native), and any relevant logs.
