# Settings

All personalization and system options live in the **Settings** panel, opened from the icon in the top navigation bar. While it is open the address names the section too, as in `/?view=settings&tab=about`, so reloading (an update ends in one) keeps it open on the same section and that address brings it up from a link.

Two of the sections — **Users** and **Advanced** — belong to the administrator and are not drawn at all for anybody else. **Monitoring**, **Notifications**, **Proxmox** and **Docker / Podman** are every account's own: each one sees its own, never anyone else's. A Member account sees **My Profile**, **Look & Feel**, **Personalization**, **Monitoring**, **Notifications**, **Proxmox**, **Docker / Podman**, **Data** and **About** — the ones its permissions allow — and nothing hints that the rest exist.

**Preferences save the moment you change them** — there is no "Save" button. Only actions with a real consequence (changing your password or username, managing users, backup/restore, updates) keep an explicit button.

Every section opens with a head that says how its subject stands — which channel does not deliver, which host does not answer, how many of your services respond — and holds its main action. Until the server has answered, it claims nothing. Under it, each row says how one thing stands, so a section is read at a glance.

A row with an arrow opens a page of its own. To go back, press the **‹** in the corner of its head, the browser's Back button, **Esc**, or the name of the section in the menu; on a phone, use the system's back gesture or button. From the main page of a section, Back and **Esc** close the settings and leave you on your board.

## My Profile

Manage your personal profile and security.

![My Profile](../assets/p-profile.png)

- **Avatar** — upload a custom profile picture (**Change Image**, at the top).
- **Label** — shown under your name in place of **Admin** or **Member**. The administrator opens the row, types its own and saves it with **Save label**; a member sees the label the administrator gave it and has no page to change it. See [Labels](#labels).
- **Username** — open it, type the new name, then **Save name**. This signs you out on this browser, and you sign in again with the new name.
- **Password** — enter your current password, then the new one twice (up to 256 characters), and **Change password**. Every open session of the account ends, this one included, so you sign in again with the new password. A wrong current password counts toward a lockout: after 5 failures within an hour the account waits 5 minutes before it accepts another try, and for an hour after that a single failure makes it wait again.
- **Two-step sign-in** — after your password, ask for a six-digit code from an authenticator app (any app that takes a QR code: Google Authenticator, Microsoft Authenticator, Aegis, 2FAS, 1Password, Bitwarden…). **Turn on** asks for your password, then shows a QR code and the same key as text; scan it, type the code the app shows and **Confirm** within 15 minutes, or start again. Five wrong codes make it wait 15 minutes before it takes another, and for an hour after that one wrong code makes it wait again. You then get ten **recovery codes**, shown only once: **Copy** or **Download** them and keep them somewhere safe — each one signs you in once if you lose the phone. **New recovery codes** replaces them all, and **Turn off** removes the second step; both ask for your password. On the sign-in page, **Use a recovery code** switches the field. Lost the phone and the codes? See [Troubleshooting](../help/troubleshooting.md#i-lost-the-phone-with-my-sign-in-codes).
- **Passkeys** — sign in with your fingerprint, face or screen lock instead of your password. **Add** asks for your password and then asks your device to make one (a phone, a laptop with a fingerprint reader, a security key, or a password manager that keeps passkeys); from then on, the **Passkey** button on the sign-in page, under *or sign in with*, needs nothing typed, and no two-step code; browsers that can also offer your passkeys in the username box. The button is there once any account has a passkey, for everybody, and only where a passkey can work. Each one is listed with when it was added and last used, and its bin deletes it after asking for your password. The password keeps working. Passkeys need Lastboard to be opened over **https with its name** (or as `localhost`): browsers do not offer them on `http://` to another machine or on an IP address, and the row says so.
- **A sign-in provider** — only when one is [set up](../getting-started/configuration.md#signing-in-with-openid-connect). The row carries its name (**Authentik**, say). **Continue** asks for your password, takes you to the provider and brings you back; from then on the button with that name on the sign-in page signs you in, with no password and no two-step code. The page shows the address the provider gave, when you connected and when you last used it, and **Disconnect** (it asks for your password) undoes it. Your password keeps working throughout.
- **Active sessions** — the row says how many sign-ins your account has, and its page lists them: one line for each browser or device, with the browser and system, the address it came from and when it was last used. A green dot marks a session used in the last five minutes — the browser is open and talking to the server — and a gray one a session that has been quiet longer. This one is marked **This device**. **Close** signs another one out and **Close the others**, at the top, signs out every one but this; both ask first, so a stray click does not sign anyone out. Signing out with **Logout** ends this session on the server too, so a copy of its cookie stops working.

![The active sessions: a row for each device, with its address and when it was last used, and a green dot for the ones in use](../assets/p-sessions.png)

## Look & Feel

Everything that changes how the dashboard looks.

![Look & Feel](../assets/p-look-feel.png)

- **Theme** — **Light**, **Dark**, or **System**, each shown on a small board. *System* follows the device you are reading on and changes with it, so a phone that turns dark at sunset turns Lastboard dark with it.
- **Accent Color** — pick a preset or set a custom color with the picker.
- **Dashboard Background** — on its page, **Choose image** uploads any image (only images are accepted); it is resized in your browser before it is stored, and it fills the screen without distortion. It is a **per-user** setting: one background, behind every one of your dashboards. Once there is one, **Remove Background** takes it away.

## Personalization

![Personalization](../assets/p-personalization.png)

- **Logo and panel name** — the logo is changed at the top of the section and the name on the page its row opens; both show in the top bar, where they are a link home: clicking them leaves whatever is open — a full-screen page, the settings — and loads the start page.
- **Language** — choose from **20 supported languages**.
- **Measurement Units** — **Metric** (°C, km/h) or **Imperial** (°F, mph). Applies to all compatible widgets (Weather, Telemetry, …).
- **Grid Layout** — its page has the **Columns** slider, with a **−** and a **+** beside it, sets how many columns the desktop grid uses, from **3 to 16** (default **12**); the small board above it shows how tiles of the same size take less room with more columns. Fewer, wider columns give larger tiles; more columns let you place things precisely. It does not affect the mobile layout, which has an order of its own — see [Bookmarks](../getting-started/bookmarks.md#mobile-visibility-and-ordering).

## Users (Administrator Only)

The administrator manages who can access the instance, and what each account may do.

![Users](../assets/p-users.png)

Your own account comes first, marked **You**. Each of the others shows its name, its **label** when it has one and, in small type, the name of its permission profile. Pressing a row opens that account.

- **Add User** — opens the page of a new account. Pressing a row opens the same page filled with that account's current choices, with **Delete account** at its foot. Editing changes the name and, if you type one, the password, which ends the account's open sessions and removes its passkeys: a passkey signs in without the password, so one that somebody else had added would otherwise go on working. The person adds theirs again from **My Profile**; two-step sign-in stays as it was. Your own account is changed from **My Profile**, never from here. Adding an account, giving one a new password and deleting one ask for your own password; renaming one or changing what it may do does not. A username is 2 to 32 letters, digits, `_` or `-`, and no two accounts have names that differ only in capital letters: `Ana` is refused when `ana` exists.
- **Roles** — an instance has exactly one **Admin**: the account created by the Setup Wizard. Every account added afterwards is a **Member**, and there is no way to promote one. If you need to hand the instance over, change the admin account's own username and password rather than creating a second administrator.

An account that signs in with a second step shows a **2FA** tag in the list. If somebody lost both their phone and their recovery codes, open their account and choose **Remove two-step sign-in**: they sign in with the password alone until they turn it on again.

### The page of an account

![The permissions of an account, by area](../assets/p-user-permissions.png)

The page has two parts:

1. **Account** — username, password and an optional **label**.
2. **Permissions** — a card for each profile. **Standard** is selected when you create an account. Under them, **Customize permissions** opens the full list on a page of its own; what you had typed is still there when you come back, and nothing is saved until you press **Add User** or **Save Changes** on the page of the account.

A profile is a starting point, not a link: choosing one copies its values onto the account, and the account keeps them if a later version changes what the profile contains. Touching any permission makes the profile **Custom**, with no card marked (unless the result happens to match one of the three profiles exactly).

| Profile | What it is for |
|---|---|
| **View only** | A wall screen or a guest: sees the board it is given, changes nothing, and makes the server reach nothing on its behalf. It can still see this server's load. |
| **Standard** | A household member: boards of its own (several, importable and exportable), new icons from the internet, widgets that call web services, and the up/down dot on its bookmarks. Nothing on your local network and no infrastructure. |
| **Homelab** | Somebody trusted with equipment of their own: every permission below, with Docker and Proxmox at **Control**. |
| **Custom** | Whatever you pick. |

The permissions, by area:

- **Board** — edit the board; have several boards (needs *edit the board*); import and export boards; fetch new icons from the internet. Without *edit the board* the account sees the board prepared for it and changes nothing.
- **Widgets** — use API widgets; read the health of other machines with Server Health; control services from their widgets (needs *use API widgets*), the buttons that change something on the service itself. Clock, weather, notes and Markdown widgets are always available.
- **Network reach** — **reach the local network**. What the account points the server at may be on your LAN only if this is on ([what counts as local](../security/overview.md#authorization)). Off, the server reaches only the internet on its behalf, and a bookmark that points at an address on your LAN has no up/down dot for that account: the server was not allowed to look, so it does not say the service is down. If the server itself goes out through an HTTP proxy that is on your network (`HTTP_PROXY`), it cannot bring icons for these accounts: the proxy counts as local.
- **Infrastructure** — **Docker** and **Proxmox**, each at **None**, **View** or **Control**. They are the account's *own* Docker agents and Proxmox servers (see [Docker](#docker--podman) and [Proxmox](#proxmox)); Proxmox is further limited by what its API token allows.
- **Monitoring** — see the up/down dots; monitor around the clock; send alerts (needs monitoring).
- **Server** — see the load, disk, network and temperature of the machine Lastboard runs on. The list of its busiest programs is only for the administrator.

A permission that depends on another is shown switched off and cannot be touched while the one it needs is off. Changes apply from the account's next request; nobody has to sign in again.

What an account may not do is left out of its screens rather than grayed out: without *edit the board* there is no pencil, no **+** and no way to drag or resize; without *several boards* the new-board entry is gone; without *monitoring* or *Proxmox* their icons and their sections of this window disappear, and without *Docker* its section; **Data** shows a member only what it may use — importing and exporting boards, and storing icons — and never the backup; without *the up/down dots* a bookmark shows none and the form does not offer them; without *fetch new icons* the icon picker says so and only uploading remains; and a widget the account may not use is not offered when adding one. A widget that is already on the board stays there, and says in one line that the administrator has not turned it on for the account. The screens follow the permissions the account had when the page was loaded, so a change made while somebody has Lastboard open shows up the next time they reload.

Some things are never given to a member, whatever its profile: managing accounts, backups, restoring, resetting, updating, and the Docker of the server Lastboard itself runs on. A member can only use its own Docker agents.

An account that existed before permissions were introduced was given the **Homelab** set when you updated, so nothing it could do stopped working; edit it to narrow it down. An account that was exactly **Homelab** before *control services from their widgets* existed gained it when you updated, and so does one restored from a backup taken before then; any other account keeps it off until you turn it on.

### Labels

A **label** is a short text of your choosing (24 characters at most) shown where the role would be: in the user list, in **My Profile**, and under the name at the top of the Settings menu — for every account, not only the administrator. Empty, the role (**Admin** or **Member**) is shown, as before. It is only a name: it changes nothing about what the account can do.

Only the administrator sets labels. A member sees its own label but cannot change it. The administrator names its own account from **My Profile**.

## Monitoring

The head says how many of your services respond and names the ones that are down; **View status** opens the [status page](../monitoring/overview.md#the-status-page). Below it, turn 24/7 monitoring on for your own bookmarks, choose how often the server checks them, and clear the recorded history. Every account has its own settings. Where the alerts go is set in **Notifications**, below. See **[Monitoring & Uptime](../monitoring/overview.md)** for the full guide.

## Notifications

The channels your alerts are sent through — ntfy, Gotify, a webhook or push notifications — as a list, each with its own switch and what it carries (a service going down and recovering, certificates about to expire and, for the administrator, the notice of a new version). Pressing a channel opens its page; the one of push notifications turns push on for the device in your hands and lists the devices that receive them. The same section holds the number of failed checks before an alert, how many days before its end a certificate is warned of and the wording of the messages. Every account has its own channels. See **[Notifications](../monitoring/overview.md#notifications)** for each one.

## Proxmox

![Proxmox](../assets/p-proxmox.png)

Connect Lastboard to one or more Proxmox VE hosts — one row each, which opens the page with its name, address, API token and certificate policy. Saving reads every host straight away and says, on each row, what that token can see and whether it may start and stop machines. Each account connects its own hypervisors: yours are never listed to, and never used by, anybody else. See **[Proxmox](../proxmox/overview.md)** for the token recipe and the page it unlocks.


## Docker / Podman

![Docker](../assets/p-docker.png)

The Docker and Podman hosts of your account — a Lastboard Agent with its token, a local socket at the path you give, or, for Docker, a daemon reached over TCP or TLS — each with a row that says whether it answers and how many containers it has, and opens the page to change it or delete it. Each host says which engine it runs, Docker or Podman. Every Docker widget reads this one list; a widget only chooses which of them it shows. A member connects through a Lastboard Agent; the other types are the administrator's. See **[Docker](../docker/overview.md#docker-hosts)** for each type and the token.

## Data

Full backup & restore, and importing/exporting dashboards, each on a page that says what it does before you press anything. See **[Import, Export & Backup](import-export.md)**.

The backup and its restore are the whole server's, so only the administrator sees them. A member sees the import and export of its own boards if it may *import and export boards*, and the icons below if it may *fetch new icons*; with neither, the section is not there.

The head says where your icons come from — how many of your bookmarks this server serves, and how many still fetch theirs from outside, with a button to bring those in. See **[Where icons are stored](../getting-started/bookmarks.md#boards-made-before-this-existed)**.

At the end, for the administrator only:

- **Start over** — its page lists what is erased before you press anything. **Reset System** is a safe-guarded "wipe everything" that asks for your password, erases all data, including the copies of the database taken before updates, and returns the instance to a fresh start (the Setup Wizard). This cannot be undone.

## Advanced

Server settings that are set once.

![Advanced](../assets/p-advanced.png)

- **Identity provider** — a button on the sign-in page for your own OpenID Connect provider. See [Signing in with OpenID Connect](../getting-started/configuration.md#signing-in-with-openid-connect).

## About

![About](../assets/p-about.png)

- **The version** — the card at the top says which one is running and whether it is the latest. For the administrator, **Check for Updates** looks for a newer one; when there is, the card says what it is about and **See the update** opens it. See **[Updating](../getting-started/updating.md)** for how updates are applied.
- **Needs you** — for the administrator only, a row that says **All in order** or names what most needs a hand, with how many more there are. Pressing it opens the full list, worst first, where each entry says what is wrong, why it matters and the one thing to do. There are no suggestions in it, only problems the server sees:
  - **The disk is almost full** — with a quarter of it or less free it turns amber, with a tenth or less red. The database, and the copy made before each update, need room.
  - **Alert channels failing** — the last alert to a channel did not get through, with the reason; **Open Notifications** takes you there.
  - **Telemetry cannot connect** — the proxy in front changes the address the server is reached at, so the live data of the [telemetry widget](../widgets/telemetry.md) is refused. See [The telemetry widget shows only dashes](../help/troubleshooting.md#the-telemetry-widget-shows-only-dashes).
  - **A proxy is in front and was not declared** — requests arrive with the headers a proxy adds while `TRUST_PROXY` is off, so every visitor gets the proxy's address. It says where to change it and what to run, by how Lastboard is installed, and each line to type has a button that copies it. See [Configuration → TRUST_PROXY](../getting-started/configuration.md#trust_proxy).
  - **Reached without HTTPS** — somebody signed in used Lastboard over plain `http://` from another machine since it last started: session cookies are not marked secure, and passkeys need HTTPS. A request nobody is behind (a proxy's health probe, a status check of this server by its own address) does not count, and neither does one that arrives through a proxy that says it was HTTPS. The log says once where the first one came from.
  - **A new version is out**, with a link to the update.
- **Server details** — for the administrator only, how much of the processor, the memory and the disk is in use. Its page adds how long the server has been up and the installation: version, platform, database size and schema, Lastboard's own memory, HTTPS, the proxy in front and its hops, the sign-in proxy, and the temperature where the machine has a sensor. **Copy for support** copies the lines a bug report needs — version, platform, schema, proxy and HTTPS — with no addresses or names in them. Where the browser offers no clipboard (plain `http://` from another machine), the text is shown selected instead, ready to copy by hand.
- **Beta channel** — opt in to beta releases, which arrive earlier and may be unstable.
- **Source Code**, **Support** and **Donate** — links to the repository, to the support page where questions and bug reports go, and to the project's Open Collective.
