# Configuration

Lastboard is designed to work out-of-the-box, but you can customize its behavior using environment variables.

> Looking for the in-app settings (theme, language, monitoring, backups)? Those are covered in **[Settings](../using/preferences.md)**. This page is about deployment and environment configuration.

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8080` | The port the HTTP server listens on. |
| `DB_FILE` | `./lastboard.db` | Path to the SQLite database. In Docker, this defaults to `/var/lib/lastboard/lastboard.db`. |
| `TZ` | `UTC` | Timezone for the application (e.g., `America/New_York`). |
| `LOG_FORMAT` | `text` | Log output format. Use `json` for structured logging. |
| `DEMO_ONLY` | `false` | Set to `true` to run purely in a frontend-only demo mode (no auth, no persistence). `1`, `yes` and `on` mean the same, in any case. |
| `PUSH_SUBJECT` | `https://git.codigosh.com/CodigoSH/Lastboard` | Who a browser maker's push service may contact about this server, as an `https:` or `mailto:` address. It is sent, signed, with every push notification, and only matters if you use the **Push notifications** alert method. See [Push notifications](../security/overview.md#push-notifications). |
| `TRUST_PROXY` | `false` | Enable reading the real client IP from `X-Forwarded-For`. Set to `true` if behind a proxy. |
| `TRUST_PROXY_HOPS` | `1` | How many proxies sit in front of Lastboard. Only change it if a request passes through more than one before reaching the app. |
| `AUTH_PROXY_HEADER` | — | Sign in through a proxy that already signed the person in (Authelia, Authentik, oauth2-proxy…): the header that carries the user name, such as `Remote-User`. Off unless set together with `AUTH_PROXY_TRUSTED`. See [Signing in through a proxy](#signing-in-through-a-proxy). |
| `AUTH_PROXY_TRUSTED` | — | The proxy's own addresses or networks, comma-separated (`172.18.0.5`, `10.0.0.0/24`). The header is believed only from these. |
| `AUTH_PROXY_LOGOUT_URL` | — | Where **Logout** sends the person afterwards, so the proxy signs them out too. |
| `OIDC_ISSUER` | — | Sign in with an OpenID Connect provider: its issuer address. Set together with `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`; it can also be set up in Settings. See [Signing in with OpenID Connect](#signing-in-with-openid-connect). |
| `OIDC_CLIENT_ID` | — | The client id the provider gave Lastboard. |
| `OIDC_CLIENT_SECRET` | — | Its client secret. |
| `OIDC_NAME` | `OIDC` | What the provider is called on screen. |
| `OIDC_REDIRECT_URL` | — | The full address the provider sends the browser back to. Set it only if the one worked out from each request is wrong. |
| `MAX_ITEMS_PER_USER` | `500` | Maximum number of dashboard items a single user can create. Enforced by the backend API. |
| `PUID` | `0` | User id to run as. When non-zero (and started as root) the app chowns the data dir and drops privileges to it. |
| `PGID` | `0` | Group id to run as. Used together with `PUID`. |

> **Note:** `SESSION_SECRET` is automatically generated and securely stored in the database on first run.

> **Native installs:** the install script keeps everything under `/var/lib/lastboard` and points `DB_FILE` at `/var/lib/lastboard/lastboard.db`. This is a convention of `install.sh`, not an environment variable the binary reads — to move the data, set `DB_FILE`.

> **Upgrades copy the database first.** Before it swaps the binary, `install.sh` stops the service (and goes no further if it cannot) and leaves a copy beside the database as `lastboard.db.backup-YYYYMMDD-HHMMSS`, so a migration that goes wrong is recoverable. The copy is made as the `lastboard` account, like everything else the script does inside the data directory, so a file that account cannot read or write stops the upgrade. If the last stop was not a clean one, the latest changes are still in `lastboard.db-wal`; that file is copied too, as `lastboard.db.backup-YYYYMMDD-HHMMSS-wal`, and the two are one copy. The three most recent copies are kept and older ones removed. Running the installer when you already have the latest version changes nothing and takes no copy; `--reinstall` forces it.
>
> To restore one, stop the service. Delete `lastboard.db-wal` and `lastboard.db-shm` if they are there: they belong to the database you are replacing. Rename the copy to `lastboard.db` and, if it has a `-wal` file, rename that one to `lastboard.db-wal`. Then start the service.

## Changing a setting on a native installation

A native installation runs as a systemd service, and its settings are the `Environment=` lines of that service. See the lot, with whatever you added, with:

```bash
systemctl cat lastboard
```

**The installer rewrites the service file every time it runs**, and keeps only the three answers it asks about: `PORT`, `TRUST_PROXY` and `TRUST_PROXY_HOPS`. So there are two places, depending on the setting:

**`PORT`, `TRUST_PROXY` and `TRUST_PROXY_HOPS`** are lines in `/etc/systemd/system/lastboard.service`, such as `Environment="TRUST_PROXY=false"`. Open the file with an editor, `nano` here, and change the value, or run the installer again and answer its questions; either way they survive the next update:

```bash
sudo nano /etc/systemd/system/lastboard.service
```

Then load the change and restart:

```bash
sudo systemctl daemon-reload && sudo systemctl restart lastboard
```

**Everything else** in the table above (`TZ`, `LOG_FORMAT`, `PUSH_SUBJECT`, `MAX_ITEMS_PER_USER`, the `AUTH_PROXY_*` and `OIDC_*` ones…) goes in a *drop-in*, a small file beside the service that the installer never touches. Open it with:

```bash
sudo systemctl edit lastboard
```

and write only what you add, under `[Service]`:

```ini
[Service]
Environment="TZ=Europe/Madrid"
Environment="LOG_FORMAT=json"
```

Save, close the editor and restart:

```bash
sudo systemctl restart lastboard
```

The drop-in is the file `/etc/systemd/system/lastboard.service.d/override.conf`. A line there for a variable the service file also sets wins over it, and any other service setting can be changed the same way: `MemoryMax=1G` in it raises the memory limit the installer sets at 512 MB, which a line edited in the service file itself would lose at the next update.

Two things to know:

- `PUID` and `PGID` are not needed here: the service already runs as the unprivileged `lastboard` user.
- To check what the running service got, `systemctl show lastboard -p Environment` lists the variables, and **Settings → About → Server details** says whether the proxy settings took.

On **Docker**, Podman or an **OCI image** the same variables are set where the container is defined (the `environment:` of the compose file, `-e` of `docker run`, or the container's environment variables on Proxmox VE), and the container is recreated to apply them.

## PUID / PGID (running unprivileged)

By default Lastboard runs as `root` (`PUID=0`). This is the safest default for **Proxmox/LXC** setups, where bind-mount ownership often makes a non-root container unable to write its database.

To run the container as a non-root user, set `PUID`/`PGID` to your host user's id and group (find them with `id`):

```yaml
environment:
  - PUID=1000
  - PGID=1000
```

On startup the binary will `chown` the data directory to that user and then permanently drop to it — so you get an unprivileged process **and** correct file permissions, without manual `chown` on the host. If you ever hit "database directory is not writable", revert to the default (remove `PUID`/`PGID`).

## TRUST_PROXY

By default, Lastboard ignores the `X-Forwarded-For` header to prevent IP spoofing attacks. If people reach Lastboard through a reverse proxy **or a tunnel** (such as Nginx, Nginx Proxy Manager, Traefik, Caddy, Pangolin or Cloudflare Tunnel), you **must** enable this flag. A tunnel counts as a proxy: what connects to Lastboard is its connector, not the visitor.

```bash
TRUST_PROXY=true
```

> **Warning:** Without this flag enabled behind a proxy, all users will share the same IP for rate limiting and login lockout purposes, which may cause false 429 errors, and every session in **My Profile → Active sessions** shows the proxy's address. **Do not enable this flag** if Lastboard is exposed directly to the internet.

> **With the flag on, let only the proxy reach Lastboard's port.** Whoever connects to the port without going through the proxy can write any address in the header, a different one each time, and so is never locked out for guessing passwords. If the proxy is on the same machine, publish the port on that machine only (`127.0.0.1:8080:8080` in the compose file); if both are containers, put them on one network and publish no port; otherwise, allow the port only from the proxy's address in the firewall.

The native installer asks about it in plain words — *Behind a reverse proxy or a tunnel?* — and then how many a request passes through; running it again to update keeps what you answered before.

**Changing it on a native installation** takes one line in the service file and a restart: see [Changing a setting on a native installation](#changing-a-setting-on-a-native-installation). On Docker, Podman or an OCI image it is an environment variable of the container, which is recreated to apply it.

**Lastboard notices a proxy nobody declared.** With the flag off, a request from this machine or the local network that carries `X-Forwarded-For`, `X-Real-Ip` or `Forwarded` is what a proxy sends, so the log says so once and **Settings → About** lists **A proxy is in front and was not declared** for the administrator. It changes nothing by itself. The same header from the internet is ignored: anybody can type it.

With the flag on, Lastboard also reads `X-Forwarded-Host`, so a proxy that rewrites the address it forwards to does not get the telemetry widget's live connection refused. See [The telemetry widget shows only dashes](../help/troubleshooting.md#the-telemetry-widget-shows-only-dashes).

A tunnel that passes raw TCP rather than HTTP adds no header at all, so there is no address to read: every visitor gets the connector's.

### More than one proxy

A proxy does not replace `X-Forwarded-For`, it appends to it. With one proxy in
front the last entry is the one it added, and that is the address Lastboard
uses; anything before it was sent by the caller and cannot be trusted.

If requests reach Lastboard through **two or more** proxies (for example
Cloudflare in front of your own reverse proxy), say so, or the address counted
will be your own proxy's rather than the visitor's:

```bash
TRUST_PROXY=true
TRUST_PROXY_HOPS=2
```

Count only the proxies that add to the header. If the number is higher than the
chain really is, Lastboard falls back to the address of whatever connected to
it, which is the safe choice, but every visitor shares one rate-limit bucket
again.

## Signing in through a proxy

If a proxy in front of Lastboard already signs people in — Authelia, Authentik, oauth2-proxy, Caddy's or Traefik's `forward_auth` — Lastboard can take its word for who is signed in instead of showing its own sign-in page:

```yaml
    environment:
      - AUTH_PROXY_HEADER=Remote-User
      - AUTH_PROXY_TRUSTED=172.18.0.5          # the proxy's address as Lastboard sees it
      - AUTH_PROXY_LOGOUT_URL=https://auth.example.com/logout
```

- **Only existing accounts.** The header names an account by its user name, exactly. A name with no account is shown the usual sign-in page, whoever was signed in on that browser before: Lastboard never creates accounts and never changes what an account may do — create them, and choose their permissions, in **Settings → Users**.
- **Only from the proxy.** The header is believed only when the connection itself comes from an address in `AUTH_PROXY_TRUSTED` — never from `X-Forwarded-For`, which anybody can write. Make sure nothing else can reach Lastboard directly with a request that carries the header, and that the proxy **replaces** any such header a visitor sends with its own — check this in your proxy's documentation. A header that arrives more than once is not believed.
- **The proxy is the sign-in.** No password, two-step code or passkey is asked on top; whoever the proxy lets through as an account is that account, the administrator's included. Give the proxy its own two-step sign-in if you want one.
- **Sessions are ordinary.** The first page load opens a session that shows in **Active sessions** like any other. If the proxy signs somebody else in on the same browser, the session follows. **Logout** ends it and, with `AUTH_PROXY_LOGOUT_URL` set, goes on to the proxy's sign-out; without it, the proxy signs the person straight back in on the next page.
- **Lastboard still works without the proxy.** Opened directly, without the header, it shows its own sign-in page as usual.

A header set without a usable `AUTH_PROXY_TRUSTED` is ignored, and the server says so at startup.

## Signing in with OpenID Connect

People can sign in through your identity provider, such as Authentik, with a button on the sign-in page. It is one provider, and it works beside the password, which keeps working.

**The provider never creates accounts.** The administrator creates each account in **Settings → Users**, as always. Its owner then signs in with the password once, opens **Settings → My Profile**, and connects the account to the provider. A person at the provider with no connected account is told there is none and stays outside. Accounts are never matched by name or email address.

In the provider, create a **confidential** client for Lastboard, using the authorization code flow, with this redirect address (your own address in front):

```
https://dashboard.example.com/api/login/oidc/callback
```

With Authentik, in the admin interface, open **Applications → Applications** and choose **New Application**, which creates the application and its provider together:

1. Name the application (`Lastboard`, say). Its **slug** becomes part of the issuer address.
2. Choose **OAuth2/OpenID Provider**.
3. Pick an **Authorization flow** (`default-provider-authorization-implicit-consent` asks no extra confirmation), keep **Client type** on **Confidential**, add the redirect address above as a **Strict** authorization redirect URI, and leave a **Signing Key** selected, as it is by default: without one the sign-in is refused.
4. Finish, then open the provider and copy its **Client ID** and **Client Secret**.

The issuer is the address of the application, such as `https://auth.example.com/application/o/lastboard/`.

Then give Lastboard the three values and a name. The easy way is **Settings → Advanced → Identity provider**, which only an administrator sees: it shows the redirect address to copy, checks that there is a provider at the issuer address before saving, asks for your password, and works at once, with no restart. The client secret is kept on the server and never shown again. Changing the issuer address means every account has to connect again.

Or set them in the server's environment, and restart:

```yaml
    environment:
      - OIDC_ISSUER=https://auth.example.com/application/o/lastboard/
      - OIDC_CLIENT_ID=…
      - OIDC_CLIENT_SECRET=…
      - OIDC_NAME=Authentik
```

- **The environment comes first.** With the `OIDC_*` variables set, the page in Settings only shows them.
- **The secret saved in Settings travels in backups**, with the other tokens: see [Import, Export & Backup](../using/import-export.md).
- **The server talks to the provider.** Lastboard must be able to reach the issuer address itself, and if it is `https`, its certificate must be one the server trusts: self-signed certificates are not accepted here. The provider signs with RS256 or ES256.
- **No two-step code is asked** when somebody signs in through the provider. Ask for the second factor at the provider.
- **Removing somebody.** Taking the person out of the provider stops the button, but their Lastboard password still works. To shut them out, delete the account in **Settings → Users**, or give it a new password, which also disconnects it from the provider.
- **Behind a reverse proxy**, set `TRUST_PROXY=true`, so that the address sent to the provider is the `https` one people use. If the provider says the redirect address does not match, set `OIDC_REDIRECT_URL` to the one you registered.
- A variable that cannot be used is ignored and the server says why at startup; what is saved in Settings then applies.

This is not the same as [signing in through a proxy](#signing-in-through-a-proxy), where a proxy in front does the signing in and Lastboard shows no sign-in page at all.

## Data Persistence

All state — including users, dashboard layouts, preferences, and system settings — is stored in a single SQLite database file (`lastboard.db`) located in your defined data directory. Back it up (or the whole instance) from **Settings → Data**; see **[Import, Export & Backup](../using/import-export.md)**.
