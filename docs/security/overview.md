# Security Overview

Lastboard is built from the ground up with defense-in-depth principles. We prioritize keeping your personal infrastructure safe and completely isolated.

## The threat model, stated plainly

Lastboard is **self-hosted and single-tenant**: personal, family or closed-team. Everyone with
an account is somebody you gave an account to, and the operator owns the network the app sits
on. Two consequences are deliberate, and they are features rather than oversights:

- **Private addresses are not blocked.** Pointing a bookmark, a monitor, an API widget or a
  Docker host at `192.168.1.x`, `10.x` or `.local` *is* the product. Blocking them would break
  it without protecting anybody, because the person entering the address is the person running
  the server.
- **Self-signed certificates are accepted on outbound checks.** Home services use internal CAs
  and bare IPs; refusing them would mean nothing could be monitored.
- **A credential goes only where you sent it.** Every request that carries one — an API widget's
  key, a Service widget's password, a Server Health source's header, a Gotify or ntfy token, a Proxmox token, a Docker
  agent's token — follows a redirect only on the same server (or from its `http` to its own
  `https`). A redirect to any other address is not followed, so a service that is misconfigured
  or taken over cannot pass your key on. Status checks, which carry nothing, follow redirects as
  a browser would, so a service behind a sign-in page still shows as up.

What that model does **not** excuse is anything on this page: session handling, authorization,
CSRF, headers, rate limiting, update integrity and input limits are held to the same standard
they would be on a public service.

## Authentication and sessions

- **Passwords** are hashed with **Argon2id** (64 MiB, 3 passes). They are never stored or logged
  in any recoverable form, and verification is constant-time so a wrong password cannot be
  distinguished by timing. At most **two** passwords are hashed at the same moment, so a flood
  of sign-in attempts cannot exhaust the memory of a small server. A password can be up to **256
  characters**. Accounts created on earlier versions have a bcrypt hash; it keeps working, and
  is replaced by an Argon2id one the next time that account signs in.
- **Sessions live on the server.** Each sign-in is a stored session; the cookie carries a random
  id signed with **HMAC-SHA256**, and the server keeps only that id's **hash**, the account, the
  **password generation** it began under, when it runs out (a day, or 30 days with *Remember me*)
  and when and from where it was last used. **Signing out ends the session on the server**, so a
  copy of the cookie taken elsewhere stops working too. In **My Profile → Active sessions** an
  account sees where it is signed in and can close any session, or all but the current one.
  Changing a password ends every session of that account, and deleting an account ends its
  sessions with it. Restoring a backup gives every restored account a new generation, so it ends
  every session too — without touching the signing secret, so a session opened afterwards
  survives a restart. The live telemetry connection a page keeps open is held to the same: it is
  checked every few seconds and closed once its session, its account or its permission is gone.
- **Two-step sign-in** (optional, per account): after the password, a six-digit code from an
  authenticator app (TOTP, RFC 6238, the settings every app understands), or one of ten
  single-use **recovery codes**. The password alone earns only a **challenge** that lasts five
  minutes and takes five wrong codes; a code is never accepted twice. Wrong codes lock out the
  address, through the sign-in's own count, and the account, through a stricter count of its
  own: **five wrong codes within an hour** and no code is looked at for **15 minutes**. Six
  digits can be guessed by someone patient who already has the password, so these failures are
  remembered far longer than a password mistyped at the sign-in page. The authenticator secret
  is kept in the database like every other secret (and travels in the backup); recovery codes are
  kept only as hashes. A member who loses the phone and the codes is helped by the administrator;
  the administrator's own way back is `lastboard 2fa reset <username>` on the machine itself.
  Turning it on closes the account's other sessions. A forgotten password has the same way
  back, `lastboard password reset <username>`, which asks for the new password on the terminal and ends the account's sessions.
- **Passkeys** (optional, per account) sign in without a password: the device asks for its
  fingerprint, face or screen lock and signs a one-time challenge (WebAuthn; ES256 and Ed25519
  keys, checked with the Go standard library). The server keeps only each passkey's **public
  key**. It checks that the browser was on this site's own origin, that the device verified the
  person (a passkey without verification is refused), the signature, and the signature counter,
  so a copied passkey is caught. Because a passkey is two factors in itself, signing in with one
  asks for no code. A challenge answers once, and refused attempts count toward the sign-in
  lockout. Passkeys belong to a site's **name**: browsers offer them only over https (or on
  `localhost`), never for a bare IP address, so on `http://192.168.x.x` they are not offered.
  A new password given by the administrator removes the account's passkeys along with its
  sessions, so one added by whoever had got in does not outlive the reset. Changing your own
  password, and `lastboard password reset`, leave them.
- **Signing in with an OpenID Connect provider** is off unless the operator names one. It uses the
  authorization code flow with PKCE, and checks the ID token's signature (RS256 or ES256, against
  the provider's published keys), issuer, audience, expiry and a one-time value bound to the browser
  that started. The provider cannot create an account: an existing one is connected by its owner,
  from a signed-in session and with their password, and is recognised afterwards by the provider's
  own identifier, never by name or email. No two-step code is asked on top. A new password given by
  the administrator disconnects the account.
- **Signing in through a proxy** (forward-auth) is off unless the operator sets both
  `AUTH_PROXY_HEADER` and `AUTH_PROXY_TRUSTED`. The header is believed only from the proxy's own
  addresses — judged by the connection, never by `X-Forwarded-For` — and only for an account that
  already exists: the proxy can never create an account or change what one may do. See
  [Configuration](../getting-started/configuration.md#signing-in-through-a-proxy).
- **The signing secret** is generated on first run and kept in the database — there is no
  `SESSION_SECRET` to set, and nothing to leak into an environment file or a process list.
- **Sessions opened before they were stored** (before 1.10) keep working after the update: the
  first time one is used it becomes a stored session with the same expiry, and the browser gets
  a new cookie. *Close all other sessions* also ends the old ones not used since. An old-kind
  cookie that would run out later than any real one could is refused, so a month after updating
  the old kind is not accepted at all.
- **The session cookie** is `HttpOnly`, `SameSite=Lax`, and `Secure` whenever the request
  arrives over HTTPS (directly or through a proxy that says so).
- **Login lockout**: after **5 failed attempts within a minute** that client is locked out for
  **5 minutes** — an IPv4 address, or for IPv6 its whole **/64**, since a connection is handed at
  least that many addresses to choose from — and attempts that arrive together are each counted, so a burst gets no more
  tries than one at a time. A successful sign-in does not wipe the address's failures, so an
  account of one's own is no way to keep guessing another's. A lockout that has ended does not
  start over from nothing: for one more window after it, a single failure locks again, so
  guessing gets one try per lockout, not five. Lockouts are cleaned up a window after they end,
  by their real time, so a change of the clocks cannot end one early. The places that ask for the password
  again — changing it, adding an account or giving one a new password, deleting an account,
  downloading or restoring a backup, resetting the instance — are held to a lockout **per
  account**: 5 wrong passwords within an hour, not a minute, lock it for 5 minutes, so a stolen
  session cookie cannot be turned into a way to guess it, not even slowly. A restore clears the
  counts kept against accounts: the accounts it puts back start with none.
- **One administrator per instance** — the account the Setup Wizard creates. Every account added
  afterwards is a Member and cannot be promoted, so there is no path from a Member session to
  server-wide settings, user management, backups, updates or the server's own Docker. A Member's
  monitoring, Proxmox and Docker connections are their own: nobody sees or uses another account's
  hypervisors, hosts, tokens or alert channel. A Member given the permission reaches Docker only
  through a [Lastboard Agent](../docker/overview.md) whose token they have.

## Authorization

**Authorization is declared at each route**, not by a list of public path prefixes inside the
middleware. A prefix list is the classic way to leak a whole tree: anything under `/dist/` or
`/styles/` matches, *including paths that do not exist*, and those fall through to the
application shell — which would then be served with no session. Here a route is protected where
it is declared, the SPA shell falls through to a **protected** handler, and a static asset is
only served when it really exists in the embedded filesystem.

**Each member account has its own permissions**, chosen by the administrator (see [Settings → Users](../using/preferences.md#users-administrator-only)). Every route checks the permission it needs on every request, reading it afresh, so a change applies from the account's next request. *Reaching the local network* is cut off on the server, in the dialer that makes the outbound connections, not in the browser: an account without it can only make the server reach the internet. There is one administrator, and what only the administrator may do — accounts, backups, restore, reset, updates and any Docker or Podman host reached without an agent, through a socket on the server itself or a daemon listening on TCP, with or without TLS — is not a permission a member can be given.

**A shared dashboard has a door of its own.** The administrator can show a dashboard to other accounts, read-only (see [Dashboards](../using/dashboards.md#sharing-a-dashboard)). The server leaves out what that person may not see before it answers, and the widgets on it are read through one route that takes the widget's id and nothing else: what is asked, and of whom, comes from what the administrator saved. The routes that edit, start, stop or show logs do not know about sharing, so having a dashboard shared with you opens none of them. The choice is read again on every request.

**What counts as the local network** is decided on the address being connected to, after any name has been resolved: this machine, the private ranges, link-local, the unique-local IPv6 range, carrier-grade NAT (what a tailnet uses), `0.0.0.0/8`, those same addresses written through NAT64 (`64:ff9b::/96`), and **every network one of the server's interfaces is on, whatever its numbers** — so the machines at home that have a public IPv6 address are local too, and so are the server's own public address and its neighbours on a hosted server (prefixes shorter than `/8` are ignored). If the interfaces cannot be read, such an account reaches nothing and the log says why.

Two networks cannot be told from the internet this way: one with public addresses that the server only reaches through a router (another VLAN or IPv6 prefix at home, or a route through a VPN), and, when Lastboard runs in a container with a network of its own, the host's networks, since the container only has its own interfaces. If members must not reach those, a firewall is what stops them.

## CSRF and cross-site requests

- Every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) from a signed-in browser
  requires a matching `csrf_token` cookie and `X-CSRF-Token` header. A mismatch is **`403 Forbidden`**, with no
  partial work done first.
- On top of that, **`Sec-Fetch-Site`** is checked. The browser writes that header from the real
  origins and a page cannot forge it, so a write started from another site is rejected before
  the token is even looked at. When the header is absent — an old browser, or `curl` — the
  `Origin` header decides: a write whose `Origin` names another host is rejected the same way,
  and one with no `Origin` at all (`curl`, a script) falls back to the token check alone. That
  covers the writes that have no token yet too, because nobody is signed in: the first-run setup
  and the sign-in, with its two-step code and its passkey.

## Headers

Every response carries:

| Header | Value |
| :--- | :--- |
| `Content-Security-Policy` | see below |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `SAMEORIGIN` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Robots-Tag` | `noindex, nofollow` |
| `Strict-Transport-Security` | `max-age=31536000` — **only over HTTPS** |

The policy itself:

```
default-src 'self';
script-src  'self' 'nonce-<per request>';
style-src   'self' 'unsafe-inline';
img-src     'self' data: https:;
connect-src 'self' wss: ws: https://cdn.jsdelivr.net
            https://api.github.com https://git.codigosh.com
            https://*.open-meteo.com;
font-src    'self';
object-src  'none';
base-uri    'self';
form-action 'self';
frame-ancestors 'self'
```

Three details worth knowing:

- **`script-src` carries a fresh nonce on every request** and does *not* allow
  `'unsafe-inline'`. Markup injected into the page cannot execute as script.
- **`form-action` is named because `default-src` does not cover it.** A form can only be
  sent to the instance itself. `base-uri` is named for the same reason: markup injected into the
  page cannot point its relative addresses at another server.
- **`style-src` keeps `'unsafe-inline'` on purpose, and that is measured, not assumed.** The
  interface sets inline `style` attributes for everything it computes at runtime — a tooltip's
  position, a bar's width, a tile being dragged. Removing it on a real instance produced **922
  violations, every one of them an attribute and none of them a `<style>` block**. There is no
  nonce mechanism for style attributes, so the directive cannot be tightened without rewriting
  the interface to stop computing anything.

The hosts in `connect-src` are the icon CDN (jsDelivr), the icon and release metadata
sources (`api.github.com`, `git.codigosh.com`) and the weather and city-lookup service
(`open-meteo.com`) the Clock and Weather widgets call from your browser. Nothing else can be
reached from the page.

See [Headers](headers.md) for HSTS in detail.

## Rate limiting and request limits

- **Token-bucket rate limiting per client IP**: 20 requests per second with a burst of 50, with
  stale buckets swept automatically so the table cannot be grown by minting addresses.
- **Answers from outside are read up to a ceiling**: what a Docker host or the release server sends is
  capped, so a misbehaving endpoint cannot fill the server's memory.
- **Every request body is capped at 16 MiB** by a middleware that applies to every route except
  the two that take a file — 32 MiB for an import, 64 MiB for restoring a backup — and
  individual handlers declare their own, much tighter, ceilings on top — the smaller of the two
  wins. Without the global cap, a handler that forgets would read whatever a caller cares to
  keep sending.
- **Waiting has a ceiling too**: a client has 5 seconds to send the headers of a request and
  2 minutes to send the whole of its body, with or without a session, and a connection nobody is
  using is closed after 3 minutes. Restoring a backup and importing a file get 15 minutes for the
  upload, once the server knows who is asking. A client that asks for something and stops reading
  the answer is cut off after 30 seconds without taking any more of it; one that reads slowly gets
  it whole. The telemetry WebSocket stays open, and an answer that takes long, such as an update
  reporting its steps, is not cut.
- **What one account can pile up is bounded**: 500 items on its boards unless `MAX_ITEMS_PER_USER`
  says otherwise, 128 MiB of new icons a day, and 50 telemetry connections at once, one for each
  page it has open.
- **`TRUST_PROXY`**: Lastboard ignores `X-Forwarded-For` unless you say a proxy is in front. A
  proxy *appends* to that header rather than replacing it, so Lastboard reads the entry **your**
  proxy added — the rightmost — and not the one the caller sent. Reading the left-hand entry
  would let anyone pick their own identity and shake off the login lockout with a rotating
  header. With more than one proxy in the chain, set `TRUST_PROXY_HOPS`; if the count is higher
  than the real chain, Lastboard falls back to the connecting address, which is the safe
  failure. With it on, **Lastboard's port must be reachable only through the proxy**: whoever
  connects to it directly writes the header themselves. See
  [Configuration](../getting-started/configuration.md#trust_proxy).

## Data at rest and in flight

- **The database is not readable by the other accounts of the machine.** A new one is created for
  the user Lastboard runs as and nobody else. On one from an earlier version, access for everybody
  is taken away when the server starts, and a group you gave access to keeps it.
- **Everything lives in one SQLite file.** Foreign keys and a busy timeout are set in the
  connection string itself rather than with a one-off statement, so they apply to every
  connection in the pool and cascading deletes really cascade.
- **Locally stored icons.** An icon you pick is downloaded once, by your instance, and served
  from your own database from then on. Loading your dashboard therefore reports nothing to a
  CDN — neither your address nor, by way of the icons requested, which services you run. Boards
  built before this existed are brought in when the server starts, so this holds after an
  upgrade too rather than only for bookmarks made since; each is fetched within what the
  bookmark's owner is allowed. Stored icons are served with
  `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` and
  `nosniff`, so an SVG opened directly can't execute anything. See
  [Where icons are stored](../getting-started/bookmarks.md#where-icons-are-stored).
  The logos in the window that adds a widget and on the Service widgets ship with Lastboard, so
  those are not asked for anywhere either.
- **Credentials you enter** — a Docker agent token, an API widget key, a Service widget's user name and password, a notification token —
  are stored with the thing that uses them and sent only to the address you configured. A saved
  secret (a Proxmox secret, a Docker agent token, a notification token, an API widget key or
  header value, a Service widget's password, a Server Health password) is never sent to another server because the address
  beside it was changed: it has to be typed again.
- **XSS prevention**: user-submitted content (Markdown, notepad HTML) goes through a built-in
  sanitizer with an explicit allow-list of tags and attributes before it touches the DOM. No
  third-party sanitization library is involved.

## Push notifications

Push notifications are an alert method like ntfy or a webhook, with one difference that matters for
privacy: **the message goes through a company you did not choose.** It is **off until an account
turns it on**, and Lastboard asks a browser for nothing before that. To reach a browser whose page
is closed, the notification is sent to the push service of the browser's maker — Google for Chrome,
other Chromium browsers and Android, Apple for Safari and for the iPhone and iPad Home Screen,
Mozilla for Firefox, Microsoft for Edge — which holds it until the device collects it.

- **What the push service can read: nothing of the message.** Each notification is encrypted for the
  one browser it is for ([RFC 8291](https://www.rfc-editor.org/rfc/rfc8291), `aes128gcm`), with keys
  that never leave that browser and your server. **What it can see** is that your instance sent a
  message to that device, when, and roughly how long it was; and, as the sender, your server's IP
  address and the name your instance gives itself (below).
- **What the message says** is the name of the service and a short status line, such as "My NAS
  is down". No credentials, addresses or tokens are in it. If that wording is too revealing for
  you to have on a lock screen, use a method you host yourself.
- **Your instance signs what it sends** ([VAPID, RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)),
  so a subscription only accepts messages from the server that made it. The key pair is generated
  the first time it is needed and kept in your database; the private half is never sent to a
  browser and is **not part of a backup**. The signature names a contact, which by default is this
  project's address; set `PUSH_SUBJECT` to an `https:` or `mailto:` address of your own to replace
  it. Push services use it to get in touch with the operator of a server that misbehaves.
- **The addresses come from browsers, so they are not trusted.** A subscription is only accepted,
  and only ever sent to, when it is an `https` address on a push service's own domain
  (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`,
  `*.notify.windows.com`), on the usual port and with no credentials in it. Without that rule a
  subscription would be a way to make the server request any address. A redirect is followed only
  within the same origin, since the request carries a signed token meant for that one service, and
  the connection uses the same guard as every other outbound request.
- **Subscriptions are the account's own.** The list a page receives holds a name and a date, never
  the address or keys; another account cannot list or remove them; an account is limited to 20.
  A subscription the push service reports as gone is forgotten on the next send. They are not
  included in backups or exports.

If you would rather nothing about your alerts passes through a third party, do not enable it: ntfy
and Gotify can both run on your own network, and the other alert methods are unchanged.

## The Proxmox token

The Proxmox integration authenticates with **API tokens, never passwords**, and a token secret
is **write-only from the browser's side**: it is stored on the server and no endpoint ever sends
it back — not masked, not blanked, absent. A save that arrives without one keeps the secret
already stored, so editing anything else on a connection cannot lose its credential.

Every account connects its own hypervisors, and each is judged on its own: the addresses, the
names and the token ids belong to the account that connected them, and a request that names
another account's hypervisor finds nothing — as if that account had none. An account with
nothing connected sees no Proxmox page at all.

Starting, stopping and restarting machines needs the permission to control Proxmox, only reaches the
account's own hypervisors, and is refused unless the token of the hypervisor **that machine is
on** carries `VM.PowerMgmt` — asked of the host rather than assumed, and asked per host, so a
read-only token is never covered by a permissive one elsewhere. The only actions Lastboard will
relay are **start**, and the graceful **shutdown** and **reboot of a machine**; nothing addressed at
a node, ever. See
[Proxmox](../proxmox/overview.md).

An icon chosen for a machine is stored against the hypervisor's own generated id, and the id is
resolved on the server rather than believed: a browser cannot invent one and write a setting
nothing will ever read or prune.

## Running unprivileged

Lastboard can run as a non-root user via `PUID`/`PGID`. It defaults to root to avoid bind-mount
permission issues (common on Proxmox/LXC); when `PUID`/`PGID` are set, it fixes the
data-directory ownership automatically and then drops privileges **before serving any request**.
See [Configuration](../getting-started/configuration.md#puid--pgid-running-unprivileged).

> One consequence: an unprivileged process cannot replace its own binary, so the in-app updater
> is unavailable in that mode. **About** says so before anything is pressed: update the image
> (see [Updating](../getting-started/updating.md)).

## Public demo mode

`DEMO_ONLY=true` turns the instance into a frontend-only demo: no authentication and no
persistence. It is not a way to run a read-only instance for real data — there is no data.
The server answers with the demo page, its files and `/api/health`, and with nothing else: there
is no setup page and no API, so nobody can create an account on it.

## Update Delivery

The web installer and in-app update mechanism communicate directly with our self-hosted Forgejo instance (`git.codigosh.com`). There are no intermediaries or third-party services involved in the update path.

- **No Tracking:** An update check carries no account, user identifier or telemetry — it asks the release list and nothing more. The forge sees the request the way any web server does, and nothing about your Lastboard is sent with it.
- **No Modification:** Release metadata and binaries are fetched directly from the official `CodigoSH/Lastboard` repository. Nothing is modified in transit. The download is only made over `https`, and a redirect off it is refused.
- **Checksum Verification:** Every binary is verified against the line of the `checksums.txt` published with each release that **names that archive**, so one platform's archive cannot pass for another's. Mismatches abort the installation immediately. A download over the size limit is refused rather than cut short, each update works in a directory of its own, and only one runs at a time.
- **Signature Verification:** When release signing is enabled, `checksums.txt` is signed with an Ed25519 key whose public half is embedded in the binary. A missing or invalid signature aborts the update — a tampered mirror cannot strip the signature to fall back to a weaker check. See [Release Signing](release-signing.md).

## Reporting Vulnerabilities

If you discover a security vulnerability within this project, please contact us directly at **admin@codigosh.com**.

We ask that you do not report security vulnerabilities through public issue trackers to prevent zero-day exposure.
