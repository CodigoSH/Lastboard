# Changelog
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/spec/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.12.2] - 2026-12-22

### Added
- **Mute a service's alerts** from its panel on the status page: for 1, 5 or 10 minutes, a time of your own, or until you turn them back on. Checks and history go on, and a service still down when the mute ends is told of then.
- **Weather**: up to six locations in one widget, chosen from the name on the tile.
- **Try a size before saving**: the settings of a widget or a section draw it at any size, with undo and redo, and say whether the board has room for it. The size you pick is applied when you save.
- **Title shape** in **Personalize**, for widgets, sections and bookmarks: round, soft corners, square, text only or as the tile.
- **Certificate warning**: a switch, and the number of days before the expiry, from 1 to 90, for each account.

### Changed
- **The certificate warning is now off until you turn it on**, also on an installation that is updated. If you want to go on receiving it, switch it on in **Settings → Notifications → Alerts**, which shows once you have a channel. The status page still lists certificates about to expire.
- The days of the certificate warning hold for every certificate. One that lasts a few weeks or less no longer has a rule of its own.
- Searches ignore accents: `cafe` finds *Café* on the board, in the lists of Docker, Proxmox and the status page, and in the pickers.
- **Weather**: a location is found by its name. The latitude and longitude fields are gone, and the location you had is kept.
- **Proxmox**: the **System log** tab shows only when the token has `Sys.Syslog`.
- Saved styles, **Back to the original** and **Save** share one row under the preview.
- Every label of the interface has the same softly squared corners. The titles of your tiles stay as they were.
- **Settings → Data** says that a backup does not include the monitoring history, and that the YAML export holds bookmarks and sections.
- On a phone, a new version is a red dot in the settings menu.

### Fixed
- The settings menu works from the keyboard, focus shows on every button, and Tab no longer reaches the board behind the window. On a phone the menu shows the open section.
- In the settings, the windows and the Docker, Proxmox and status pages, text in the accent colour and in green is easier to read in the light and dark themes, whatever accent you pick. Small labels in the settings and in sections are larger, and the help and show password buttons are easier to press on a touch screen.
- **Server health**: 100% and 100 °C are no longer cut beside a ring or a dial, and the two speeds of a narrow network tile no longer overflow.
- The cards of the Docker, Proxmox and status pages fill the whole row.
- The preview of a bookmark inside a section shows its whole name.

## [1.12.1] - 2026-12-18

### Added
- **Clock**: the views other than Countdown say what is left of it, in one quiet line. It can be switched off. The editor warns about a date without a time, and about a time that does not happen that day.
- **API widget**: a colour of its own for each value it reads.
- **Status checks**: **Do not follow redirects** judges the answer of the address itself, so a redirect to a sign-in page can count as down.

### Changed
- In edit mode, the menu and the selection box of a tile sit on its corners and no longer cover its content.
- The menus and lists of the board can be used with the keyboard.
- Bookmarks and sections have one colour for their name instead of two that overlapped.
- The face of the Clock with hands is chosen in **Personalize**, with a row of buttons.
- A new installation writes its starter board in the language chosen during setup. Existing boards do not change.
- A widget added and closed without being saved is removed instead of leaving an empty tile.
- A channel's row shows the result of **Send test** apart from that of the last alert. The test webhook says `"status": "test"`.

### Fixed
- **Clock**: the countdown is centred and fits in one column, and the two dots blink in the Day and Digital views.
- Words stay readable over a see-through background.
- A tile dropped while dragging stays in the column where you left it.
- A check switched off and on again within a day still announces the recovery, and an outage under a minute is given in seconds.
- AdGuard Home and MySpeed answering that they are busy or failing are reported as unreachable.
- Two sections with the same name are no longer merged in the YAML export.
- Narrow and low widgets keep their figures and names whole: Monitoring, service widgets and the head figures of the rest.

## [1.12.0] - 2026-12-14

Widgets show more the bigger they are and can be drawn your way, and a new Service widget reads and controls AdGuard Home and MySpeed from the board.

The Clock, Weather and Server Health widgets already on your board open in a new first view. The Clock and Weather drawings you had are the views **Digital** and **Summary**, under **View** in the **Personalize** tab. Server Health's old drawing is gone: it shows the view **Panel**.

### Added
- A **Service** widget that reads a self-hosted service through its own API and controls it from the board. The first two services:
  - **AdGuard Home**: queries, blocked share, response time, an activity chart, the most blocked domains and busiest clients, and the lists and rules in use. Pause protection for a while or until you turn it back on, and switch safe browsing, parental control and safe search.
  - **MySpeed**: the last test, a chart of the last 24 hours, 7 or 30 days, minimum, average and maximum, and the tests and failures of the period. Run a test now, and pause or resume the automatic tests.
- A button that could change something by accident asks first, saying what will happen. A notice confirms when it is done.
- A permission, **Control services from their widgets**, for the buttons that change something on a service. An account with the full Homelab set gets it when you update; any other keeps it off until you turn it on.
- An API widget made with the AdGuard Home preset offers to become the AdGuard Home widget, keeping its address, credential, place and size. Nothing is converted on its own.
- **Weather, Time, Monitoring, Docker / Podman, Proxmox, API and Server Health** share the look of the Service widget. One row shows the figures, two rows add a list or a chart and a footer, and a large tile shows everything. A **What to show** tab chooses the parts, and the footer can be turned off.
- **Views**: Clock (day with the sun's way, world, countdown, hands and more), Weather (now, figures, hours, wind, week), Server Health (panel, rings, cores, disks, network), Monitoring (list, grid, response times), Docker / Podman and Proxmox (list, memory bars, grid), Notepad and Markdown (plain or lined).
- **Server Health**: disks, load, network and uptime, a chart of the last hour and the programs that use the processor most. It can be resized. Network and programs are off until you turn them on, the programs of the server Lastboard runs on are only for the administrator, and other accounts see the disks numbered, without paths or device names.
- **Docker / Podman** and **Proxmox**: start, stop and restart from the tile, for accounts allowed to control them. Stopping and restarting ask first.
- **API**: figures above a list, and a chart of the first figure over the last 30 days. The chart is off until you turn it on; the server then keeps one point an hour, also with no board open.
- **Weather** and **Time** can be resized. Weather gains the next hours, humidity, the chance of rain, sunrise and sunset, air quality and units chosen per widget. Time gains other time zones, which say their day and can be reordered.
- **Personalize** for widgets, bookmarks and sections, with a preview beside the options: quick styles, colors, background, border, corners, letter size, title position and color, transparency, shadow and, on widgets, density.
- **Figures and charts**: the number alone or with a bar, ring, gauge or small chart; lines, area, bars, steps, dots or heat map; color by value, and your own warning limits. Point at a chart, or touch it, to read the time and each value.
- **Saved styles**: keep a look under a name in your account and apply it again to the same kind of element.
- **Notepad** and **Markdown**: a letter size, one padlock in the corner that also tells you when something is not saved, a toolbar that follows the width of the tile and a button that copies a block of code. A wide Markdown shows the source beside the preview, and `- [ ]` is drawn as a task box.
- Columns of the board are chosen with a small board that follows the number.
- A new installation or account starts with one board of the basics.

### Changed
- Widgets already on your board keep their place, their size and what you had switched off.
- The settings windows of widgets, bookmarks and sections, and Settings, are drawn the same way, and all tick boxes look the same.
- The API widget has one form and no ready-made presets. It keeps a key of its own on the server, written where it goes with `{{key}}`. Widgets made with a former preset keep working and open in the same form.
- AdGuard Home is no longer in the API widget, because it has a widget of its own. The ones you already have keep working.

### Fixed
- The status dot of a bookmark is much easier to hit, with a wider area on touch screens, and a tap opens the service panel without a tooltip on top.
- The texts that ask before starting or shutting down a machine on the Proxmox page were shown as internal names.
- The border of a tile goes round its title too.
- An account that cannot edit its board is no longer told to open edit mode.

### Security
- Built with Go 1.27.5, which fixes GO-2026-7052 in the Go standard library: excessive CPU use in `ReverseProxy` when a backend sends a very large number of trailers.

## [1.11.2] - 2026-12-09

### Added

- The side panel of a running container now shows what it has received and sent over the network since it started, as one line in the summary. These are the totals Docker already keeps: nothing is stored, they start again from zero when the container restarts, and the line is left out for a stopped container or when the engine lists no network interface (a container on the host's own network, for instance).

## [1.11.1] - 2026-12-06

### Added
- Each bookmark can choose how its status is checked: automatic, HTTP only or the port only, with the HTTP codes that count as up.
- With 24/7 monitoring on, you are warned before a monitored service's certificate expires: once when it has two weeks left and once when it has expired. A certificate that lasts four weeks or less (a local CA's) gets no early warning, only one if it expires. On a webhook its `status` is `certificate_expiring` or `certificate_expired`, not `down`.
- The status page says why a service did not answer.
- Removing another account's two-step sign-in is written to the log.

### Changed
- A service behind a proxy that answers 502, 503 or 504 now shows as down. Some that showed as up may turn red after updating: they were not answering.
- Your password is now asked to download or restore a backup, to add a user or give a user a new password, to add or remove a passkey, and to turn on two-step sign-in. Renaming a user or changing what they may do does not ask for it. A tab left open from before the update has to be reloaded before it can do these.
- Where your password is asked again, five wrong ones within an hour, not a minute, make the account wait 5 minutes. A right one clears the count.
- After five wrong two-step codes within an hour, the account waits 15 minutes before another code is looked at.
- After any of these waits ends, a single wrong try within the next window makes it wait again; a window with no failures starts over.
- A successful sign-in no longer clears the failed attempts made from the same address; they run out after a minute as before. Failed sign-ins over IPv6 are counted against the whole /64.
- When turning on two-step sign-in, the code has to be typed within 15 minutes of starting, and five wrong ones make it wait 15 minutes.
- Changing your password, or closing your other sessions, ends a sign-in that was waiting for its two-step code.
- A new password given by the administrator also removes the account's passkeys.
- The administrator's own two-step sign-in can no longer be removed from Settings → Users; it is turned off from My Profile, with the password.
- A saved Proxmox secret, agent token, notification token, widget key or Server Health password is only sent to the server it was typed for, not to another one when the address beside it changes.
- A member's agent needs its token and has to answer as an agent each time it is used.
- An account without the local network is also refused the networks the server's own interfaces are on, `0.0.0.0/8` and local addresses written through NAT64.
- A Docker or Proxmox address with a `?` or a `#` is refused when saved.
- A request body has 2 minutes to arrive, 15 for a restore or an import, and an idle connection is closed after 3.
- The web updater installs only a version newer than the one running.

### Fixed

**Backups, imports and updates**
- A backup that can be downloaded can be restored, and past the limit it says so. A restore that cannot rebuild a board fails whole, and a monitoring widget keeps its services.
- A file that would take the server's memory is refused, whether by what its YAML aliases unfold into or by its number of parts.
- Editing an imported bookmark keeps its description and no longer turns its status dot off.
- The copy taken before an upgrade keeps the changes still in the database log and is not taken of a running database.
- A reset also deletes the copies of the database taken before updates.
- The installer checks, tries and installs the download from a folder only root can write to, and with no terminal to ask on it keeps its defaults instead of stopping.

**Alerts and status checks**
- An alert counts only once a channel takes it, so a service already down, a restart, a failing channel or a channel turned on late no longer lose it.
- A channel pointed somewhere else is told again what it has to know, one slow account no longer delays the others, and an alert on its way is let finish when the server stops.
- A send that fails is logged without the address it was sent to.
- A status check the server does not answer (rate limit, expired session, proxy in front) no longer turns every dot of the group red.
- Dots are no longer drawn from stale saved colours, and they are asked again when what a bookmark checks changes or a board is shown.
- Outages in the side panel stay current, their cause is shown whole, and the monitoring page says when it could not refresh.

**Boards, widgets and notes**
- Text not saved in the notepad or Markdown is no longer lost when a search, touch mode, switching boards or moving the tile takes it off the screen, and neither widget overwrites what was saved on another device.
- Adding, editing or moving something that the server refuses or cannot take is undone and says why, instead of saying it was saved.
- Switching boards while one is still loading no longer mixes their items or the copies kept of them.
- Preferences, monitoring settings and alert channels send only what changed, one change after another, so quick changes or a second device no longer undo each other.
- Dialogs no longer lose what was typed, send twice or save onto another item when an answer arrives late.
- Code in Markdown is shown as typed, and links with underscores or asterisks are no longer broken.
- A stored title or border setting can no longer add markup or styles of its own to the board, and a form can only be sent to the instance itself.
- A row with three readings drops their labels in a narrow tile instead of running them together.

**Docker and Proxmox**
- Stopping or restarting a container that takes its time is no longer reported as failed, and a failed order is logged.
- A host that cannot be read says why, including that the account may not use the local network.
- Network limits of an account hold on every call, kept connections and cached readings included.
- A Docker widget removed while loading no longer leaves a poll running.

**Accounts and server**
- Limits on wrong passwords and two-step codes hold when many tries arrive at the same moment.
- A wrong password on the system reset says so instead of blaming the connection.
- The Services tab opened by its address no longer stays on Loading.
- Writes wait their turn instead of failing with "database is locked", and the daily removal of old checks no longer holds the others.
- Sessions that have run out are also forgotten where everybody signs in through a proxy.

## [1.11.0] - 2026-11-26

### Added
- **Add a host's services to the board in one go.** A window proposes a bookmark for each container of a Docker or Podman host, with a name, an address and an icon you can change on its row. The address is the one the container names itself (`lastboard.url`, `homepage.href`, Traefik or Caddy labels) or its published ports. It opens by itself when you add a host, sorts what it finds into **To add**, **Already on your board** and **Ignored**, says which addresses answer, lets you name the section and see it before it exists, and asks before it makes anything.
- **Add a hypervisor's machines to the board the same way.** Each running machine is proposed at the first private address its network reports, a container's own or what a virtual machine's guest agent says; a `lastboard.url:` line in its notes comes first, and a machine with no address opens its console in Proxmox.
- **Tie the bookmarks you already have to what they serve.** A service whose bookmark is found by its name or its address offers **Link**, which adds the link and changes nothing else about the bookmark, and **Link all** does every one at once. **Ignore** and **Ignore all** take what a bookmark only seems to be off the count. A machine or container that serves no bookmark shows the bookmark button struck through.
- **Delete a section on its own.** The confirmation offers **Only the section**: turned on, what was inside stays on the board where it was drawn, with its own size. Without it, the confirmation says the section and everything in it go.
- **A Notifications section with a list of channels.** Where alerts go is a list, up to ten, even several of the same kind (ntfy, Gotify, a webhook, push). Each channel has its own switch, address, token and **Send test**, which works before you save and says what came of it. An alert goes to every channel that is on, each on its own, so one that is down does not stop the others.
- **Each channel says how its last alert went**: delivered, or failed with the reason in words. Nothing of the address or the message is kept, since either can hold a credential.
- **A check interval of 30 seconds**, so an outage is noticed at the next check. The default is still 5 minutes.
- **Be told when a new version of Lastboard is out.** Each channel carries two kinds of notice, outages and recoveries, and **New versions of Lastboard**, off until you switch it on. Only the administrator is offered it. A new version is told once, within the hour of its being published, with the lowest urgency each channel has.
- **Updates that keep the server answering.** The new version is tried on your server before it is installed, so one built for another processor or damaged stops the update with nothing changed. The database is copied first, beside it as `lastboard.db.backup-<date>-<time>`, opened and checked, and the three newest are kept. The version you update from stays beside the new one as `lastboard.old`. The server restarts into the new version without closing its port, so a reverse proxy or tunnel in front keeps answering.
- **Docker and Podman.** A host says whether it runs Docker or Podman, a local host takes the path of its socket, and a failed connection says why. The engine is chosen with two buttons, the page and the settings are called Docker / Podman, and the disk card, the health checks and a pod's infra container read what Podman reports.
- **Help behind an "i"** beside each field, setting and permission in Preferences.
- **Sign in with a passkey from a key beside Sign in**, and the username field suggests the account's passkeys.
- **What needs the administrator is in one card** in About, the server's details are one button away, and a telemetry widget that is empty says why. A proxy or tunnel in front is asked about at install and noticed when nobody said so, and its notice says where to change the setting and what to run, with a button that copies each command.
- **A way back from a forgotten password**, run on the server itself: `lastboard password reset <username>`.
- **The marks of Lastboard and CodigoSH are offered in the icon search**, even with no internet and to an account that may not look icons up.
- **Devices are named by browser and system**, and closing one asks first.
- **The window that adds a widget** uses compact rows and fits a phone.
- **Installations from a container image** are told to update the image, with no update button that could not work.

### Changed
- **Adding services asks first** and says how many bookmarks go in, into which section and on which board. A section made for them is as big as what goes in it.
- **Ignoring a service is your choice, made on its row.** Leaving a row unticked is not ignoring it.
- **Whoever had one alert method set up finds it as the first channel** when they update, on or off as its switch was. A backup from before channels is restored the same way. The warning on a backup without a password names the tokens of the notification channels.
- **The section of Preferences that is open is in the address**, so a reload lands in it. What is on screen in the other pages is in the address too, and Back and Forward read it from there.
- **Plain HTTP is noticed only when somebody signed in uses it**, not for a probe or a status check, and a WebSocket over TLS through a proxy no longer counts as plain HTTP.
- **The twenty languages were read again**, one by one: one register per language, leftovers of other scripts removed, and every language listed by its own name.
- **A board may not repeat a name** within an account, and a title that is only spaces or text that is not an address is refused.

### Fixed
- Closing Preferences could land you on the Proxmox page.
- Deleting a section left its bookmarks in the page's own list until the page was reloaded.
- Push notifications reached an Android phone late, and the last delivery of a device showed January 1970.
- "No available server" for up to half a minute after updating behind a reverse proxy or a tunnel, and a failed restart that could leave the server down.
- The Enter that confirms a word typed with an input method (Japanese, Chinese, Korean) submitted forms and moved fields.
- Machines of a Proxmox host found no icon when their name carried a number or a role, and icons chosen at the same time on Docker and Proxmox are all kept.
- A hypervisor that does not answer is no longer shown as "not configured", and an account without the local network no longer sees its home services as down.
- The server's temperature is a row of its details only where the machine has a sensor.
- Two accounts can no longer have names that differ only by case, a refused avatar is not kept for the next save, and a refused username change no longer says it was saved.
- The password of a new protected backup is at least 8 characters.
- Names cut with an ellipsis are cut at their end on a right-to-left page, board names are readable in the light theme, and toasts show above open dialogs.
- Small bookmarks keep their name readable in edit mode, the main button of the setup wizard keeps its words on one line, and the clock's AM and PM read "AM" in Spanish.
- An unknown address under `/api` answers 404, not the page of the board.

### Security
- Search engines are asked not to list any page of an instance.
- Links that open a new tab carry `rel="noopener noreferrer"`.

## [1.10.6] - 2026-11-16

### Changed
- An installed Lastboard app is named after your panel — the name you set in **Preferences → Personalization**, the one in the top bar — instead of always "Lastboard", so two servers installed on one phone can be told apart. Install it signed in: from the login page it is still called "Lastboard". An app installed before this keeps its old name until the browser checks it again, or until you install it once more.

### Fixed
- A panel name with quotes in it shows whole in its field in Preferences.

## [1.10.5] - 2026-11-15

### Added
- In Monitoring, an incident's "When" column still says how long ago it began, and now shows the exact date and time when the pointer rests on it.

### Fixed
- A device whose push notifications stopped arriving because the browser's push service dropped its subscription is put back on your list the next time Lastboard opens on it, as long as the browser still holds the subscription and the permission. Before, it stayed silent until you pressed **Enable** again. A device you remove from another device's list comes back the same way the next time it opens Lastboard; to switch one off for good, turn push off on that device itself.

### Changed
- A push alert goes to all of an account's devices at once instead of one after another, so a slow push service no longer delays the alert on the others.

## [1.10.4] - 2026-11-11

### Security
- Built with Go 1.27.4, which fixes a crash of the HTTP/1 server caused by a race in the request body size limit (GO-2026-6859). The release binaries and the container image are built with it.

### Fixed
- With Monitoring, Docker, Proxmox or Preferences open, choosing a board from the board selector changed the board behind the page and left the page open. It now closes the page and shows the board you chose.

### Changed
- The code behind the demo, the lists that reorder by touch, the board, a widget's settings and the bookmark form is tidier and shorter. Nothing about how they behave changes.

## [1.10.3] - 2026-11-09

### Added
- **Push notifications** as a way to receive monitoring alerts, off until you turn them on in Preferences. They reach a phone or a computer even when Lastboard is closed, and each account chooses which of its devices receive them. The notice travels through the browser's own push service (Google, Mozilla, Apple or Microsoft, depending on the browser), and the security page says what that means. It needs the panel to be served over HTTPS.
- **Alerts in the language of the account, with your own wording.** An outage or a recovery is written in the language of the account that owns the service, in all 20 languages, for ntfy, Gotify, webhooks and push alike. Each account can also write its own texts from Preferences, with the service name, the reason and the duration filled in.
- **One click between the pages.** Monitoring, Docker, Proxmox and Preferences open one at a time: pressing another one's icon goes straight to it, and pressing the open one's goes back to the board. The pencil now closes whatever is open and starts editing, and choosing another board brings the board back. A line in the bar separates the board's controls from the pages, and the board selector's tooltip names the board you are on.

### Changed
- **Webhook alerts carry a `title`, and their `message` is now the translated text** instead of a fixed English sentence. `service`, `status` and `timestamp` are unchanged. If something of yours reads `message`, check it.
- The Docker, Monitoring and Proxmox pages no longer say how old their data is, nor that the refresh is paused by the data saver. The refresh still stands down while it is on.

### Fixed
- Forward in the browser now brings back a page you left with Back or closed with its ×: before, the button was lit and did nothing. Preferences is part of the history too, so Back, and the swipe from the edge of a phone, closes it.

## [1.10.2] - 2026-11-03

### Fixed
- The response chart in the panel that opens from a bookmark's status dot showed no tooltip when the pointer passed over it, unlike the same panel on the Monitoring page. It does now.
- A page opened only for its side panel from a tile or a status dot no longer redraws the page behind it, which also saves the work.

## [1.10.1] - 2026-11-03

### Fixed
- Clicking the status dot of a bookmark opened an older, plainer panel that was not the one on the Monitoring page. It now opens the same side panel as choosing the service there — summary, outages and checks — over the board, and closes by its cross, by clicking outside it, with Escape or with Back.

### Changed
- The older panel and the component it hosted are gone, along with the texts only they used. Nothing else changes.

## [1.10.0] - 2026-11-03

1.10 gives Docker, Proxmox and Monitoring a page each, built on one shell and read the same way; makes sign-in stronger and lets the administrator decide what each account may use. Nothing needs doing on upgrade: your sessions, boards, widgets and hosts carry over, and what an account could reach before it still can.

### Added
- **A Docker page**, with an overview of every host (what is running, what needs attention, CPU and memory against the real size of the host, what Docker holds on disk), an inventory of all the containers, and a side panel for each one: how it is set up, its health, its log, which can follow live. A container can have an icon and a bookmark of its own. Details and logs on an agent host need Lastboard Agent v1.3.0 or later.
- **Proxmox tasks and system log**: a node's and a machine's recent tasks with each task's log, and the node's system log, in the rebuilt Proxmox page (overview, machines, storage, tasks, system log, side panel).
- **A status page rebuilt on the same shell**: an overview with four indicators, a chart and an attention list, services as cards or a list, and an outages tab by service, each opening a side panel with its outages, checks and latency chart. Outages read in words and minutes.
- **The three tiles share one look**: a line of totals under the name, a row per item with its icon, name and readings, and a foot with the count and a link to the page. CPU, memory and disk (CPU and memory for Docker) can be turned on and off one by one, and the link can be hidden. A click on a row opens that item's side panel over the board; **See all** opens the page.
- **Sign-in with an authenticator app** (two steps, with recovery codes), **with a passkey**, and **through an auth proxy** in front of Lastboard for accounts that already exist.
- **Active sessions**: each account sees where it is signed in, closes one or all the others, and signing out ends the session everywhere.
- **Permissions per account**: when creating or editing an account the administrator chooses a profile (View only, Standard, Homelab) or each permission, and a label that replaces the role. The interface leaves out what an account may not use, and the server checks every request.
- **Docker hosts belong to the account**, set up once in Preferences, as Proxmox hypervisors do; each widget chooses among them. The first start moves the hosts that widgets had set up, tokens included.
- **A Podman guide**: Lastboard and the agent run on Podman, rootless, with Quadlet files.
- Proxmox: choose, rename and arrange the machines on the tile; each machine says what its own disk holds, where Proxmox says so; an uptime reads in days, months, then years.
- Back walks through a page's tabs and side panel before it leaves it. The three pages say how old their data is under the header.

### Changed
- The Docker, Proxmox and Monitoring pages answer fast, however much there is: a host that does not answer is given six seconds and no more and the others draw as they answer; a service's history is read folded, so opening one costs a few kilobytes; the status page answers in tens of milliseconds, not seconds; Docker's CPU and memory are read at once, not at the daemon's pace. The pages pause their own refresh while the browser asks to save data and never start a round on top of one in progress.
- The tiles only read: starting, stopping and restarting is done in the item's panel, and the Docker tile no longer links a container's name to its service; the panel's **Open service** does, from the bookmark, or from a `lastboard.url` or `homepage.href` label, or the first published port.
- A bookmark has one "runs on" field with a None / Proxmox / Docker switch and the list for the chosen one.
- Updated Go to 1.27.3, Bun to 1.4.4 and SQLite to 1.61.0, with the tooling of the build.

### Security
- A credential no longer follows a redirect to another server. A write without `Sec-Fetch-Site` is refused when its `Origin` names another host.
- A backup from a newer version, or without an administrator, is refused before anything changes.
- A read-only mount of the Docker socket does not limit what Docker can be told: the guides now say so, and recommend the agent for a Docker on another machine.

### Fixed
- Proxmox: "See all" opens the page without leaving the board, and a chosen machine icon shows at once and can be removed.
- Nothing is asked about permissions before the account is known.

## [1.9.4] - 2026-10-15

### Added
- Docker and Monitoring: the containers and services in a widget can be arranged by hand. Each one has a grip in the widget's settings, dragged with the mouse or a finger or moved with the arrow keys. Docker keeps the order of each host apart, and a Monitoring list left fully ticked still takes the services you add later, shown after the ones you arranged.
- Docker: a **Show new containers automatically** switch. Turned off, a container that appears later stays hidden until you tick it, so a widget that shows only a few no longer has to hide every new one.
- The installer says which version is installed and which it is about to install, stops with "nothing to do" when you already have the latest, and takes `--reinstall` to install it again to repair it.

### Changed
- Every widget now shows its name as a pill on the tile's border, the way a section does, and a widget with no name shows no pill. The name is the first field of each widget's settings. Docker, Monitoring, Proxmox and the API widget no longer spend a row of the tile on a heading; Proxmox keeps a slim strip with the node and its meters.
- A Docker, Monitoring or Proxmox widget that had no title of its own keeps the name it showed, written once into its title in the language of the account that owns it. After that it is an ordinary title: change it or clear it. Restoring a backup taken by an earlier version does the same for the widgets it brings back.
- The name on a widget, and on a bookmark that shows its name as a pill, now answers the pointer the way a section's does: the border takes the accent softly when the tile is hovered, and only hovering the name itself lifts it further. It used to light up fully in the accent colour.

### Fixed
- Docker: a container you had hidden came back, and lost its name and address, every time it was updated. What is set on a container is now kept under its host and name instead of its ID, which changes whenever the container is recreated. Settings saved before this are read as they were until the widget's settings are saved again; a container updated before that has to be hidden once more.
- Proxmox: only starting a machine and shutting it down gracefully are relayed, as the interface and the documentation say.
- The uninstall command in the documentation did not work when the installer had been piped from `curl`; it now shows the form that does, and the signing guide says the installer verifies the release signature.

## [1.9.3] - 2026-10-14

1.9.3 is about making what is already there harder to abuse and harder to break. It adds no features. It closes weak points in sign-in, sessions, updates, backups and the connections Lastboard makes, and fixes the ways data or settings could end up half-saved. Nothing needs doing on upgrade: your sessions, boards and settings carry over.

### Security
- Sign-in attempts are counted reliably: a burst of wrong passwords that arrive at the same moment used to count as one, so the lockout never came. Changing your password, deleting an account and resetting the instance now stop after too many wrong passwords too, per account, so a stolen session cookie cannot be used to guess the password.
- A session belongs to the account, not to its name. A cookie left over from a deleted account can no longer sign in to a new account that reuses the name, and a stale session no longer sends the login page into a redirect loop. Cookies issued by earlier versions keep working until their owner signs out.
- Passwords are hashed at most two at a time, so a flood of sign-in attempts can no longer exhaust the memory of a small server. Passwords can now be up to 256 characters instead of 72 bytes.
- Connections to cloud metadata services are refused when they are made, so a redirect or a hostname that resolves there cannot reach them. A container id is escaped in the Docker path, and the Gotify token travels in a header instead of the address.
- Updates are verified more strictly: each download is checked against the line of the signed `checksums.txt` that names it, so one platform's archive cannot stand in for another's, a download over the size limit is refused instead of cut short, and each update works in a directory of its own with only one allowed to run at a time.
- Restoring a backup ends every session without touching the signing secret, so a session opened afterwards survives a restart. After a restore, sign in again.
- Answers from a Docker host and from the release server are read up to a size limit. The dashboard background must be an image address, and an avatar or accent chosen at setup follows the same rules as one chosen later.
- The administration panel never changes the administrator's own password (that goes through the profile, which asks for the current one), and an unknown account or a taken name gets a clear answer. The browser no longer allows connections to a time-zone service it does not use.

### Fixed
- A backup fails with an error instead of silently leaving out a row it cannot read. It keeps the order a phone shows bookmarks in, and restore errors are translated.
- Deleting a board is a single change that also sweeps its unused icons. A new board always goes after the last one, reordering with a partial list keeps every position distinct, and the first board of an account is created once even when several requests arrive together.
- Saving the monitoring settings is all or nothing, and a failure is reported instead of answering "saved". A preference that fails to save is rolled back everywhere, so the next save does not carry it. The dashboard background is kept when a request does not mention it.
- Deleting a bookmark no longer deletes the icons chosen for Proxmox machines, and storing icons locally no longer undoes an edit made while they were downloading. Credentials typed into a widget before a page reload are moved to the secret store when it is saved.
- Renaming yourself works with the default avatar. Saving a clock keeps its time zone. Board names (50) and project names (64) are counted in characters, so non-Latin names get the full length.
- With the server unreachable and nothing cached, the board is empty instead of showing a tile that is not yours.
- The "Check for updates" button asks the release server again instead of repeating the last answer, the release lookup gives up after fifteen seconds, and only the administrator asks for updates, once per page load.
- The background status check no longer reads every bookmark every fifteen seconds.

### Changed
- Several Proxmox hosts are read at the same time instead of one after another, and Docker and Proxmox connections are reused instead of piling up.
- Widgets and pages that poll the server stop while the browser tab is hidden and resume when it is shown.
- The interface holds one HTML escaper and one place that reads API answers and errors, and styles and code nothing used were removed.

## [1.9.2] - 2026-10-12

### Changed
- A new logo: a viewfinder around the board, with a red dot as the signal. It is the one in the browser tab, the installed app icon, the login and setup pages, the top bar and About.

## [1.9.1] - 2026-10-12

### Fixed
- A Docker install is told about a newer release, and every administrator's load checks

## [1.8.4] - 2026-10-05

### Fixed
- The alert token shows as dots and is never sent back
- The Proxmox token secret is shown as dots, with nothing to reveal
- The side panel's close button sits on the header's centre line

## [1.8.3] - 2026-10-04

### Added
- Ctrl+K and Cmd+K reach the search box on the status and Proxmox pages
- The note and the markdown tile wear a thicker accent border while open for writing

### Fixed
- A checklist box keeps the caret behind it, and every row sits the same distance apart
- The side panel's chart fits its card and its tooltips show

## [1.8.2] - 2026-10-02

### Added
- Ctrl+K and Cmd+K put the cursor in the search box
- Icons become real logos on import, travel inside the export, and the format is detected
- The settings show which release each agent host runs

### Fixed
- A dot that is already green stays green while it is checked again
- Attribute gopkg.in/yaml.v3 and drop x/exp, with a test that asks the linker
- Container names stay visible when the widget is narrow
- Importing a file builds the dashboard instead of failing on an empty one
- Nothing under /api/ may be kept by a cache
- Reach an agent behind HTTPS, and say so when it refuses the token
- Read Homepage nested groups and real-world files, and say what is left out
- Speedtest Tracker, Prowlarr and Nextcloud presets are no longer beta
- The agent token no longer travels in the request URL
- The native export keeps the groups of a board
- The note follows the board, and saving over someone else's edit asks first

## [1.8.1] - 2026-09-30

### Added
- Protect a backup with a password: set it when you download, and it is asked for when you restore
- The backup now carries the Proxmox hosts with their tokens, and the monitoring settings with the notification token, so a restore no longer leaves them to be typed again
- Passwords are hashed with Argon2id; an account from an earlier version moves over the next time it signs in, with nothing to reset

### Fixed
- A click in the empty space inside a dialog no longer closes it and throws away what was typed
- Shrinking a section moves out the items that no longer fit, instead of squeezing them below its edge
- Under Podman, the in-place update is no longer offered inside the container

## [1.8.0] - 2026-09-29

### Added
- A chip and a memory stick beside the figures
- A duration says both units, so nothing needs dividing
- A hypervisor behind the demo board's bookmarks
- A node says how much memory, and how many cores
- A page that says which service went down with the machine
- A settings screen for the connection
- A summary across every hypervisor, and a way into each
- A summary that says what every hypervisor adds up to
- A tile for the hypervisor, beside what it runs
- A way back to the board, and a band that admits it has more
- Back leaves a full-screen page, not Lastboard
- Fold a node away when you are not looking at it
- Hypervisors first, and a list that opens without moving the page
- Info links to support instead of the forge's issues
- Let a bookmark say which machine serves it
- Let an operator choose the face of a machine
- Match machines to bookmarks by name, with no setting up
- Read a hypervisor without storing anything about it
- The disk and the machines say how much, too
- The header counts what is stopped, the tile says what it costs
- The interface follows the machines to their own hypervisor
- The logo and the project name link home
- The server reads a list of hypervisors, not one
- The settings screen takes a list of hypervisors
- The sheets say what each figure is, and the charts answer the pointer
- The summary becomes a board, one tile per hypervisor
- The summary names what is wrong instead of counting it
- Three figures you can open, and a tile you can click

### Fixed
- A check that could not reach the release server no longer says you're up to date
- A checkbox you can see, and a toolbar toggle that stays put
- A hypervisor card says its shape on its own line
- A node card shows percentages only, the sheet shows the figures
- A node's footer says what its numbers are
- A stopped machine stays where it is, and is seen anyway
- A sweep that only counted items was deleting the machines' icons
- A tile shows its memory figure instead of an ellipsis
- All three lists open the same, and none of them moves the page
- An outage keeps its own start whatever range you pick
- Ask the hypervisors when the list is opened, not only when saved
- Dress the widget in the styles the app actually has
- Drop the helper the host list left without callers
- Durations are spelled out, in one place
- Every dialog on the one recipe, checked rather than assumed
- Every open list gets the same height, not just the first
- Every stopped machine in a soft red
- Fetch the icon catalogues when the picker opens
- Find a machine's bookmark on every board, not the open one
- Fit the three theme options where two used to go
- Four things the approved design had and the page did not
- Give a phone its way back to the settings
- Give the search the whole bar on a phone
- Give the widget a width of its own, or it has none
- Keep the logout where it was, and only one settings icon
- Lock the bar behind the page, as the status page does
- Make room for the longest labels on a desktop too
- Meters read green, amber, red - never the brand accent
- Notice when the dictionary is not from this build, and heal it
- One bar at the top, not two
- One colour rule for every bar on the page
- One magnifier that opens the search and closes it again
- One name per section, not two
- Reorder all the boards or none of them
- The beta setting is a channel, and it says what that costs
- The bookmark mark moves to the corner, beside the status dot
- The Data panel counts bookmarks, so it says bookmarks
- The labels of a chart follow the chart, not the language
- The lists just open, and open on a phone at all
- The machine field wears the app's dropdown, not the system's
- The magnifier leads the expanded search
- The modal stops moving while the steps run
- The panels that float take the surface meant for floating
- The summary's figures stop pretending to be buttons
- The timeline stops re-popping every step at the last one
- The trend lines take the meter's colours too
- The update card on the dark theme, without rings or a brown wash
- The update card's glow no longer ends in a straight line
- The update card's shadow no longer draws rings in the dark theme
- The updater's success line existed in no language at all
- The widget's dot says on or off, like the page's

### Changed
- Teach the stored data which Proxmox it means
- The hypervisors become a list with a dialog behind it
- The status page wears the same clothes as the Proxmox one
- Staticcheck runs before a tag, not after one
- Update every toolchain and dependency to its latest release
- Update what was behind, and guard the pins that can drift

### Removed
- The Proxmox preset of the API widget, now that Lastboard speaks Proxmox itself

## [1.7.5] - 2026-09-14

### Added
- A mark of Lastboard's own, drawn as vectors
- Follow the device, for whoever asks it to
- Let people remove Lastboard without doing it by hand
- Tell a blip apart from an outage in the activity bar

### Fixed
- Give the login and setup pages a theme colour of their own
- Label the latency axis for the span it covers
- Let the status bar follow the theme the user picked
- Make the activity bar follow the range you pick
- Open the device's own colour picker
- Paint the splash screen in the theme the app actually opens in
- Say "30 days" where the scale said "720h"
- Shrink the avatar the wizard sends, like the settings panel does
- Stop painting the Android status bar in the accent colour
- Stop the installer from taking down what it did not install
- Verify the signature, which the installer never did

## [1.7.4] - 2026-09-06

### Fixed
- Ship the icons and the manifest link that installing needs
- Tell the login and setup pages what language they are in

## [1.7.3] - 2026-09-06

### Fixed
- Restore the demo page, blank since 1.7.1

## [1.7.2] - 2026-09-04

### Fixed
- Restore access to settings on tablets in landscape

## [1.7.1] - 2026-09-04

### Added
- Say at startup which settings could not be read

### Fixed
- Accept more than one release key so it can be rotated
- Answer with an error when a handler panics instead of dropping the connection
- Cap every request body, and keep it capped
- Cap how many addresses the rate limiter tracks
- Changing your password ends the sessions opened under the old one
- Check the reported origin where there is no token to check
- Every error the server sends is a key, and every key is translated
- Force the documentation redeploy, which was being skipped and reported as done
- Format dates and numbers in the language the user picked
- Isolate interpolated values so the punctuation around them stays put
- Keep the notification credentials to the admin who set them
- Light or dark, decided once, with nothing left to correct
- Mirror the interface for the languages that read right to left
- Move to Go 1.26.7 and x/net 0.55, clearing every reachable advisory
- Publish the documentation when it changes, not when a release happens
- Read the forwarded address our own proxy wrote, not the caller's
- Refuse the cloud metadata service, and stop forwarding identity headers
- Refuse to open a database written by a newer Lastboard
- Refuse to publish a release nobody can verify
- Refuse writes the browser reports as coming from another site
- Shut the background work down instead of cutting it off
- Stop exempting paths from authentication by their prefix
- Stop the icon toast saying "1 icons stored"
- Tell the page what language it is in and which way it reads
- The website rebuild asks with the verb its endpoint accepts

### Changed
- Bound how many bookmarks are probed at once
- Let a read stop when the caller has gone
- Refresh the list instead of rebuilding the widget
- Drop a translation key nothing reads
- Make releases reproducible so anyone can check them against the source
- Stamp the bundle with the hash of its own output

## [1.7.0] - 2026-08-19

### Added
- Add a widget for the services you monitor
- Bring in the icons a board was already using
- Keep demo instances out of search results
- Keep picked icons on your own instance
- Move every setting into the widget's config screen
- One list of the containers you chose, from every host
- Open a container's service from its row
- Pick a host on the left, configure it on the right
- Read the address a container labels itself with
- Show the widgets the demo never had
- Store the icon when a bookmark or container is saved
- The brand orange is the default accent, everywhere it was blue
- The same status dot the monitor widget uses

### Fixed
- A task list's boxes are meant to be untickable
- Accept the addresses Docker itself uses
- Build the split from the form's own primitives
- Dialogs opened from Preferences dim what is behind them
- Fill the telemetry cell while its reading is on the way
- Keep test and CI commits out of the release notes
- :latest is the stable release again, not a beta from August
- Let the Data panel read as three choices, not one wall
- Make clearing the history say what it clears
- Make the stable path answerable without a terminal
- Monitoring stops showing settings it hasn't read yet
- Name the widget, align its columns and use the house dropdown
- One name for the default dashboard, in English, on every install
- Quotes and horizontal rules come out of the widget again
- Restore the vertical spacing every settings screen had lost
- Saving a Notepad's settings no longer erases the note
- Say where the icons come from even when nothing is pending
- Show one host's containers at a time
- Start the picker clean every time it opens
- Stop cutting container addresses in the settings screen
- Stop the release titles from becoming features
- Stop the width rule from collapsing the toggle switches
- The port in the example address follows the connection type
- The ports column takes what it needs and the name keeps the rest
- The preferences panel uses the width it has
- The settings window slides in again

### Changed
- Ask who you are without waiting for the locale file
- Fold Alerts into Monitoring and stop over-explaining
- Give every widget the same header
- One settings window, at one size
- Read a host's container stats in one request
- Read the token in one place
- Resolve picker results in one place
- Stop rebuilding every widget on each re-render
- Summarise the overview in the database
- Drop nine strings nothing asks for any more
- Translate the monitoring widget into every locale

## [1.6.2] - 2026-08-06

### Added
- Let the API widget's view be chosen explicitly
- Put the whole update behind one modal with a timeline
- Report the update progress step by step

### Fixed
- Degrade gracefully on an unexpected weather payload
- Drop the ignored User-Agent on the geocoding request
- Fail the build when asset sync fails
- Flip the forecast tooltip when the top bar would cut it off
- Keep the clock working on an unusable time zone
- Let config modals scroll without clipping select dropdowns
- Let the dashboard scroll down to the last item on mobile
- Make the colour picker usable with touch and screen readers
- Name an expired session instead of blaming the update
- Prune history on startup and forget deleted monitors
- Refresh the starter dashboard for new installs
- Reject setup early and cap request bodies
- Restore the dark autofill colours in every text field
- Stop the scrollbar flashing when a dialog opens, and cover the rest
- Stop the scrollbar flashing when a widget dialog opens
- Tolerate a missing build stamp outside the bundler

### Changed
- Define the shared style primitives in one place
- Drop the shared input rule that overrode the components
- Make locale files cacheable
- Stop embedding duplicate and unused assets
- Unify motion curves, dialogs and inputs
- Describe the update window
- Drop an unused component and its dead translations
- Lay the API widget's advanced form out in two columns
- Make the release script fail safely and preview itself
- Stop truncating long select labels and drop the native resizer
- Translate the update window into every locale

## [1.6.1] - 2026-08-01

### Added
- Add six API presets and a searchable service picker
- Show uptime monitoring in the demo
- Six more API widget presets, a searchable service picker and uptime monitoring in the demo

### Changed
- Chore(go): point the module path at the real repository
- Cover the updater file helpers and extract the colour maths
- Docs(api-widget): cover the third preset field and the list-mode limit

## [1.6.0] - 2026-07-31

### Added
- 1.6.0 beta cycle: cross-dashboard item moves, generic API widget with presets, uptime monitoring with history and alerts, Homepage/Dashy import and native export, and a card motion system
- Accept dashboard_id in UpdateItem to move items
- Add 8 more service presets
- Add a Move action to the reorder sheet
- Add an Open Collective donation link to About
- Add append-only monitor_checks history store
- Add block auto-place primitives
- Alerts via ntfy/Gotify/webhook
- Always-on backend scheduler
- Arrival highlight after moving between dashboards
- Auto-refresh the open history drawer
- Bucket the heartbeat across the whole range
- Built-in uptime monitoring, a generic API widget, cross-dashboard moves and Homepage/Dashy import
- Bulk-move items via a kebab menu and topbar selection
- Clear-data action, Exit button, wider list
- Coordinated ranges and Uptime-Kuma-style hover
- Dissolve cards on delete
- Exclusive topbar modes and a donation link in About
- Full-screen status page with shared detail
- Generic API widget (metric mode)
- Group the service picker by category
- Guided service presets (AdGuard, Paperless, Immich)
- Import UI + materializer + native export button
- Keep topbar, redesign list rows, red clear menu
- Latency chart, incidents and range selector
- Make edit, settings and the status page exclusive modes
- Materialize newly-created cards
- Move bookmarks and widgets between dashboards
- Move sections between dashboards with their subtree
- Native YAML export + competitor parsers
- On/off toggle and topbar status icon
- Per-item history and uptime endpoint
- Redesign toasts (bottom-center, actions, progress bar)
- Rich hover tooltip on status dots
- Server-side fetch endpoint for the generic API widget
- Settings endpoint for mode and interval
- Status-checks toggle in settings
- Status-history detail drawer
- Status-page overview of all monitors
- Support list mode via array path extraction
- Support non-selectable category headers
- Timed probe and monitored-item enumeration
- Uptime-Kuma-grade detail redesign
- Visible board entrance + stronger create/move/delete cues

### Fixed
- Allow selecting an option with an empty value
- API config polish and config-on-add
- History drawer crashed on services with no outages
- Invalid Date in history timestamps
- Probe the URL stored in bookmark content
- Robust positioning, centered callout, click-to-toggle
- Stop run-together changelog headers
- Use the panel's own field styling for notify URL/token

### Changed
- Dedicated Data section, disambiguate backup vs import
- Drawer footer and modal-style close button
- Recent-beats heartbeat like Uptime Kuma
- Split Monitoring and Notifications sections
- Chore(lint): modernize remaining b.N benchmarks to b.Loop()
- Chore(lint): satisfy sqlrowserr and modernize analyzers
- Clarify that new dashboards are created from the Add menu, not the switcher
- Docs(changelog): reflow historical entries to the correct formatting
- Docs(readme): cover the API widget, monitoring and import/export
- Document API widget, monitoring, dashboards, import/export and preferences
- I18n(dashboard): clarify move picker title as 'Move to… (Dashboard)'
- I18n(dashboard): translate the move-to picker into all locales
- Revert(mobile): drop move-to-dashboard from the reorder sheet
- Show the Add (+) menu when creating dashboards and bookmarks
- Style(monitoring): wider, column-aligned status-page list
- Use the new product mockup as the README hero

## [1.5.6] - 2026-07-24

### Added
- Accessibility improvements for modals and keyboard navigation
- Clearer, consistent save model in preferences
- Ed25519 release signing, verified in the auto-updater (OPS-02)
- Enable release signing (embed public key) + sign verify mode
- Fix profile editing on upgraded databases and require signed updates
- Improve modal and keyboard accessibility
- One honest "Saved" per auto-saved preference
- Quieter WebSocket reconnect logging
- Redesigned preferences panel with auto-save and consistent labels
- Regroup preferences so every card says what it holds
- Require a valid signature on every update (OPS-02)
- Security and reliability improvements with updated dependencies
- Signed updates, security hardening, accessibility and a redesigned preferences panel

### Fixed
- Accept X-Forwarded-Host in WS origin check for reverse proxies
- Body limits, IDOR checks, proxy-header gating and robustness
- Dispatch retention prune after a successful release, not on tag push
- Drop script-src 'unsafe-inline', use a per-request nonce (SEC-06)
- Escape user-controlled values across templates (XSS hardening)
- Harden WebSocket hub and validate Markdown link schemes
- Quick wins — healthcheck PORT, install RED, noopener, strings.Contains
- Quieter WebSocket reconnect logging
- Restore dropped column migrations so upgrades never break
- Sanitize Notepad content on load (XSS-01)

### Changed
- Add shared escape helpers and harden sanitizer URL scheme
- Drop now-unused serveFile helper
- Drop unnecessary 'as any' casts in BookmarkGrid (CAL-03)
- Migrate inline event handlers to addEventListener (CSP step 1)
- Add .env.example documenting all runtime variables (OPS-01)
- Add -race, govulncheck and staticcheck to the test workflow (TEST-04)
- Build the frontend in the security job before govulncheck/staticcheck
- Chore(deps): bump golang.org/x/net to v0.53.0 and Go to 1.26.5 (govulncheck)
- Chore(settings): drop the leftovers of the removed density slider
- Chore(test): use b.Loop() in crypto benchmarks
- Cover auth middleware, WS hub and Docker client (TEST-02)
- Docs(go): clarify migration ordering and host-vs-cgroup telemetry (CAL-04/05)
- Make NOTICE match what the project actually ships
- Revert(api): DeleteItem stays idempotent (undo ROB-06 404)
- Revert(api): keep IsSecureRequest lax on X-Forwarded-Proto (undo SEC-02)
- Sync guides with the current settings panel and update path
- Trim credits to licence-required attributions

## [1.5.5] - 2026-07-14

### Added
- Content widgets fill their tile (no redundant card padding); docker widget 5x3 for a legible container list
- Demo telemetry widget uses its real 1x3 size
- Fix mobile edit sheet (eye toggle, alphabetical hidden) and demo clock, status pings and Docker update notice
- Fixed 3x2 size and a 6-day forecast
- Fuller, tidier dashboards with more sections and bookmarks
- Make all widgets and multiple dashboards work without a backend
- Markdown widget uses interior space (reduced padding); demo Home layout with real widget sizes
- Mobile bookmark visibility toggle and a revamped interactive demo
- Notepad read-only padding and a fuller, tidier demo with more sections and bookmarks
- Notepad toolbar docked inside the widget (no more overflow in edit mode)
- Refresh seed content with two dashboards and modern icons
- Revamped interactive demo (all widgets, two dashboards, modern icons) and mobile bookmark visibility
- Tighten widget padding to use the interior space
- Toggle bookmark visibility from the reorder sheet
- Verify the automated release/image retention pipeline end-to-end
- Weather widget fixed 3x2 with 6-day forecast, and a leaner curated demo at real widget sizes

### Fixed
- Clock size, green status pings and Docker update notice
- Dock the toolbar inside the widget
- Give the telemetry widget its real 1x3 size
- Let content widgets fill their tile
- Minimal padding in read-only mode
- Repair eye-toggle, sort hidden alphabetically, shorten label
- Size the welcome markdown to its content and rebalance Home

### Changed
- Docker widget at 5x3 for a legible container list
- Leaner, curated dashboards at real widget sizes
- Add automated release/image retention (prune-releases)
- Add bookmarks guide covering mobile visibility and ordering
- Correct outdated details and remove broken footer nav
- Fix ineffective .gitignore patterns
- Point README documentation links to codigosh.com
- Remove deployment platform reference

## [1.5.4] - 2026-07-01

### Added
- Localized, informative update error messages

### Fixed
- Log the underlying cause when download/checksum fails
- Publish the Forgejo release as draft until assets are uploaded
- Show real, localized messages when an update fails

### Changed
- Ci(forgejo): revert upload-artifact to v3 (v4 unsupported on Forgejo)

## [1.5.3] - 2026-07-01

### Added
- Minor updates

### Fixed
- Normalize release notes to Keep-a-Changelog format

### Changed
- Extract pure i18n/icon-search logic into testable helpers
- Ci(forgejo): drop dead develop branch triggers
- Ci(forgejo): run full frontend test suite and bump upload-artifact to v4
- Docs(changelog): remove deployment platform references
- I18n: translate remaining English phrases (el, ur, hi, fa, id, ar, bn)
- Style(widgets): capitalize clock/weather text instead of uppercase
- Test(api): add characterization tests for UpdatePreferences, PerformUpdate guards and compareVersions

## [1.5.2] - 2026-06-08

### Added
- Block the in-app updater when the binary isn't writable
- Minor updates
- Optional unprivileged execution via PUID/PGID

### Fixed
- Preselect profile, stop toggle-close, remove section-switch zoom

### Changed
- Extract templates and stylesheets from components
- Remove dead types and tighten any usage
- Split long handlers into cohesive helpers
- Add native characterization tests for core logic
- Apply gofmt (struct tag alignment, Go 1.26)
- Compile the cmd/lastboard package instead of main.go only
- Docs(security): replace DOMPurify reference with actual htmlSanitizer
- Document PUID/PGID and unprivileged-mode updates
- Gofmt api/user.go (struct tag alignment, Go 1.26)

## [1.5.1] - 2026-04-28

### Added
- Add mobile reorder — drag-to-reorder bookmarks on touch devices
- Eliminate all 40 ts-ignore directives via proper type declarations
- Fix gopls warnings: unused params in serveLoginPage/serveIndexDemo and tagged switch on dbTheme
- Fix section drag and WebSocket server timeout
- Fix static asset gzip compression and immutable cache headers
- Improve status dots, notepad dock UX and health check resilience
- Minor updates
- Security hardening: zip-bomb cap, stricter file/dir perms, full cookie flags on logout, errcheck fixes in update flow
- Show skeleton cards immediately on page load instead of blank screen
- Stable release 1.5.1 - auditoria QA completa, Go 1.26.2, security hardening
- Test release for update system verification
- Upgrade Go 1.26.2, eliminate 49 unused variables/imports, enforce noUnusedLocals in tsconfig

### Changed
- Batch health checks, modal blur, faster boot sequence
- Rename FORGEJO_TOKEN secret to CI_TOKEN

## [1.5.0] - 2026-04-09

### Added
- Add automated release cleanup workflow
- Add beta/stable release channel selection
- Add favicon to all pages
- Add offline indicator and strict backend validation
- Add option to display selected city name with translations
- Add 'Remember Me' translations for all 20 supported languages
- Added docker installations counter to readme
- Added official live demo link to readme
- Adjust telemetry padding to 1/5th of standard
- Adopt Apache 2.0 license with proper attribution
- Apply accent color to personalization sliders
- Apply native translations for the clock widget location config prompt
- Audit findings fixes (Tasks 1-10)
- Automate CHANGELOG.md updates in release script
- Changed default github bookmark icon to git
- Clean development and demo logs from console
- Clock dirty check cache on render, remove telemetry text
- Complete account persistence and fix avatar database schema
- Complete dashboard reset with professional 1x1 and 1x2 sizing parity
- Complete icon picker and translations
- Complete notepad i18n system and global translation rollout
- Complete widget localization, styling polish, and telemetry fixes
- Comprehensive internationalization and code health improvements
- Core fixes: transparent hover, native backup modal, TRUST_PROXY support, SQL locks resolved.n
- Corrected installations badge label to english
- Critical fix for redirect loops (DB Version 4) and UI layout improvements in update modal.n
- CSP Policies, fix modal outlines, and markdown widget display bug
- Customize default install, fix setup, debug bookmark visibility
- Deep fix for responsive dashboard grid
- Demo mode aesthetics and readme organization
- Demo mode overhaul: isolated localStorage demo, DEMO_ONLY env var, and demo route gating
- Demo mode visibility and widget 1x2 sizing parity
- Dirty check caching for telemetry and clock widgets
- Disable stop action for lastboard-agent container in docker widget to prevent accidental disconnection
- Display dynamic version in installer banner
- Display fallback choose location text on clock widget when no city is configured
- Enhance security with non-root user and healthcheck
- Exact dashboard layout parity with reference image
- Extend session duration to 30 days and improve release changelog accuracy
- Final translation refinements and UI parity fixes
- Finalize translations and improve factory reset UX
- Fix: Client-side avatar resizing to prevent LocalStorage quota errors.
- Fix color picker visibility, positioning, and styling
- Fix github release workflow authentication and diagnostics
- Fix login credentials bug by using text/template for login.html
- Fix manifest.json build error and mobile view bookmark aspect ration
- Fix remaining hardcoded strings in WidgetConfigModal and sync locales
- Fix sqlite permission issues in docker with proactive checks
- Fixed broken docker pulls badge by using github downloads
- Fixed invalid badges by switching to v/tag endpoint
- Global security hardening, brand unification (Kashboard), and UX polish
- Global translations, login FOUC fix, and detailed drag/resize improvements
- Hotfix: Update Dockerfile base image to Go 1.24
- I18n refactor and unificationni18n refactor and unification
- I18n: translate tooltips and finalize 20-language supportni18n: translate tooltips and finalize 20-language support
- Implement advanced system settings and factory reset
- Implement atomic binary update system and about page
- Implement blank state for clock widget
- Implement client-side avatar resizing to prevent storage quota issues
- Implement complete setup system with premium UI and secure backend
- Implement fixed grid layout and touch mode architecture
- Implement fluid content scaling with container queries
- Implement global unit system (metric/imperial) replacing individual widget configs
- Implement intelligent dropdowns with drop-up logic and max-height
- Implement light mode, theme persistence, and unify button styles
- Implement native elastic infinite grid and stealth scroll
- Implement premium color picker with presets
- Implement professional plug-and-play docker permissions with smart entrypoint
- Implement professional release notes with categorization and cleanup commits
- Implement professional search filtering and dynamic layout
- Implement 'remember me' functionality with 30-day session option
- Implement resizable bookmarks and full backend api
- Implement responsive scaling for large screens (<27 inch monitors)
- Implement smart cleanup for release notes while preserving tag history
- Implement user management, fix auth security, and restrict access
- Implementar sistema i18n global y corregir textos hardcodeados en Preferencias
- Implemented public health check endpoint for container orchestrators
- Improve settings UI labels and fix release script
- Improve settings UI labels and remove background size hint
- Individual dashboard background with preview, auto-resize, and translations
- Integrate CI GitHub Actions and Full Backend Audit fixes
- Launching v1.5.0-Beta.01
- Memory leak fixes and performance optimization
- Merge project name and logo into a single settings row
- Migrate from GitHub to Forgejo (git.codigosh.com)
- Minor updates
- Minor updates and synchronization
- Modal dropdown clipping and update default widget settings
- Multi-Dashboard, Reactive Pings, Localization (20 locales), and Layout Fixes
- Multi-dashboard system, icon picker improvements and bug fixes
- Optimization: Enable native cross-compilation (CGO disabled) for faster Docker builds.
- Optimize box-shadow animations for cpu
- Optimize mobile TopBar and refine search UI
- Optimize ping reactivity in BookmarkGrid
- Per-user project logo in topbar
- Premium Color Picker & Border Width Control
- Professional i18n refinements, UI glassmorphism fixes, and Docker config sync
- Professionalize demo mode aesthetics and content, update README docker docs
- Professionalize distribution (multi-stage build, ghcr workflow, fixed port)
- Refactor AddBookmarkModal layout, icons selection and UI polish
- Refactor clock and telemetry widgets, professionalize add widget modal and UI refinements
- Refactor nested layouts and enhance visuals
- Refine dashboard UI
- Refine setup UI, add translations (Back/Next/User), integrate logo & avatar, fix crash
- Refine widget density to 12px padding (retry)
- Release 1.3.3-Beta.01
- Remove ping pulse animation for 0% cpu idle
- Responsive bookmarks with larger icons and better typography
- Restore action buttons functionality and upgrade confirmation modal UI
- Restore technical documentation and finalize transparent docker architecture
- Restore theme persistence and polish dashboard spacing
- Revert docker agent port default to 2375 and update documentation
- Robust health monitoring, premium UI animations, and UX refinements
- Security & Stability Update: Implemented persistent SQLite rate limiting, structured logging with slog, graceful HTTP server shutdown, and comprehensive integration tests. Hardened backend APIs with MaxBytesReader, strict Content-Type headers, and Superadmin-only backup access. Added GitHub Actions CI for automated testing.
- Security enhancements, demo mode isolation, and release script cleanup
- Security hardening, performance optimization (DB pool, telemetry), and comprehensive test suite.
- Simplify role system to admin/user only
- Skip update check in demo mode to avoid JSON parsing error
- Smart port detection in install script
- Smooth resizing and refined bookmark hover animations
- Stable release 1.3.3
- Style: Enhance Login UI with glassmorphism Remember Me checkbox.
- Switch to tar.gz artifacts for better performance
- Telemetry widget blinking on reload
- Translate missing strings across all 20 locales
- Transparent and professional docker architecture with native permission handling
- UI tweaks for Notepad and Markdown widgets (lock position and scrollbar)
- Unificated glassmorphism and telemetry standardization
- Unified glassmorphism effects and telemetry widget standardization
- Unified login routing and diagnostic logs for remote debugging
- Unify bookmark modal aesthetics with widget config modal
- Unify docker persistence paths to /var/lib/lastboard
- Unify hidden label icon and fix modal persistence
- Unify shake effect and toast messaging in login and password modal
- Update docker widget translations and UI
- Use official github cli and persistent notes for reliable releases
- V1.3.0 release: border customization, public demo, and unified feedback
- V1.3.1 stable: demo mode overhaul, minor bug fixes and visual improvements

### Fixed
- Adaptive modals and sidebar with clamp() container queries
- Add auto-migration from Lashboard to Lastboard
- Add default value for download count in update-stats workflow
- Add diagnostic test push step
- Add fluid grid architecture translation to all 20 languages
- Add missing dependencies to benchmark and security jobs
- Add missing weather/clock translations and remove image feature from notepad
- Add non-hidden file to dist for go:embed compatibility
- Add sanitizer and relax mobile filters (Beta 7)
- Add write permissions to cleanup workflow
- Address multiple backend issues: IPv6 parsing, dead comments, and unused fields
- Adjust core widget sizes to 1x2 parity standard
- Allow resizing sections containing items
- Banner escaping and always prompt for release channel
- Complete dashboard reset to professional parity standard (1x1 and 1x2)
- Configure explicit HTTP timeouts to prevent memory leaks from idle connections
- Copy favicon.png to dist root
- Correct delete_prerelease_only parameter name
- Correct repository name from Lashboard to Lastboard
- Correct telemetry label to TEMP and sync all languages
- Correct wrong-language strings in zh, fr and ru locales
- Diagnose and fix docker socket permissions
- Disable CGO and remove Zig from release workflow
- Disable CGO to fix arm64 build hang
- Disable go cache and add 5m timeout to debug hang
- Disable manual bun cache to prevent timeouts, keep setup-go cache
- Disable provenance/sbom attestation (not supported by Forgejo registry)
- Drop buildx/skopeo, use direct docker build+push via daemon socket
- Enable BuildKit for docker build
- Enable native cross-compilation (fast build)
- Enable user preference inheritance in Shadow DOM
- Filter beta releases for non-beta users
- Fix bookmark custom icon rendering, modal duplicate selections and Papirus symlink handling
- Fix drag marker overlap issue by increasing z-index
- Fix formatting and update API call in update-stats.yml
- Fix gh release edit to not accept file uploads as positional arguments, use gh release upload instead
- Fix gosec action version to v2.25.0
- Fix modal grays clashing in light mode with adaptive CSS variables
- Fix Notepad modal UI leak and rewrite Telemetry widget with SVG gauge layout for consistent scaling
- Fix payload construction for stats update
- Fix search results layout for nested items
- Fix section resize layout bug refactor logic to store and cleanup db migration logs
- Fix shell quoting in gh release command
- Fix syntax in update-stats.yml script
- Force Installations badge cache refresh
- Force kill process on target port before start
- Force mobile layout on small screens (Beta 4)
- Grant security-events write permission for sarif upload
- Handle LastInsertId errors, log rate-limit failures, cleanup stale refs
- Implement public health check endpoint for container orchestrators
- Implement --version flag to prevent CI hang
- Include manifest.json in build output
- Increase input height to 46px to prevent text clipping
- Install docker cli in job container for docker workflow
- Install gosec via go install (not mirrored on data.forgejo.org)
- Make embed pattern explicit (dist/*) for IDE support
- Make release workflow resilient to missing release notes file
- Modernize script and improve robustness
- Move binary to /opt/kashboard to fix permission issues
- Output raw binaries matching install.sh expectations
- Panel logo tooltip, remove button and action button visibility
- Pin bun version to 1.3.11 to avoid GitHub API rate limit
- Pin gosec version to v2.21.0 for valid sarif output
- Prevent aggressive html caching with cache-control headers
- Prevent dashboard overlaps and invalid nesting using global collision logic
- Prevent DOM thrash on every stats update, reduce retry delay to 3s
- Release v1.1.2 hotfix for update logic
- Remove dead 'administrator' role checks and update stale references
- Remove docker-buildx from apt (not a package)
- Remove hardcoded v1.41 API version to support Docker v29+
- Remove inline grid styles in mobile mode (Beta 6)
- Remove redundant cp command incompatible with new build script
- Remove unused i18n keys, fix locale errors, and dead role check
- Rename changelog to RELEASE_NOTES_v1.1.1-beta.2.md for build script
- Replace broken ghcr badge with reliable downloads counter
- Replace buildx docker-container driver with direct docker build + manifest
- Replace gitea.* expressions in run blocks with env vars
- Replace gitea.* with github.* in docker workflow (schema validation)
- Replace gitea.* with github.*, install jq in release job
- Resolve double tooltips and transparent hovers on disabled docker action buttons
- Resolve redirect loop after update and UI clipping in update modal
- Resolve SQL locks, improve backup modal, adjust UI hovers and fix accent DB population
- Resolve state flip-flop causing infinite flickering loops
- Restore accidentally deleted collisionService test file
- Restore stable release version in latest badge
- Retry fetch silently on failure instead of showing error immediately
- Serialize unit_system to backend api correctly in user store and wind mph formatting
- Shorten settings labels for better UI density (advanced, backup, restore, grid)
- Show current version in Info section without hardcoding
- Stabilize drag ghost layout and enforce square rows
- Standardize workflows for consistency
- Strict release channel selection
- Sync widget config from store on item-id change
- Unify docker persistence paths to /var/lib/lastboard
- Unify frontend build process across all environments
- Update base image to go 1.24
- Update bun action to v2 and add debug steps
- Update checksum generation and release v1.0.3
- Update Go version to 1.26.0 to match go.mod
- Use docker.io for build + skopeo for push to bypass daemon auth
- Use dynamic port in healthcheck
- Use exact repository casing for badges to resolve invalid status
- Use Forgejo local IP for docker push
- Use git.codigosh.com registry (packages now enabled, fixes token endpoint mismatch)
- Use local Forgejo address for docker push (bypass Pangolin)
- Use official Docker CLI binary instead of docker.io package
- Use robust v/tag endpoint for release badge
- Use skopeo --all instead of --multi-arch
- Use skopeo for docker push to bypass buildx auth proxy bug
- Use Type=exec and show logs on failure
- Use upload-artifact@v3 (v4 not supported on Forgejo)
- Use upload/download-artifact@v3 in release workflow
- Whitelist internal/web/dist for IDE compatibility
- Write docker config directly without login, debug credential passing
- Write docker credentials directly for buildx builder access

### Changed
- Event-driven architecture, telemetry fixes, and optimizations
- Finalize UI polish (Z-Index fix, Notepad/Markdown setup, Task cleanup)
- Fix memory leaks in global event listeners
- Fixed Coordinate Fluid Grid & Layout Cleanup
- Fixed Coordinate Fluid Grid (Final Force Push)
- Limit db conns to 25 and pause telemetry when idle
- Optimize stats polling, enable concurrent chunking, and remove scrollbar
- Refactor Light Theme: Eliminate hardcoded legacy colors and shift to variable-based border/shadow system
- Refactor payload creation for stats update
- Refactor section headings in CONTRIBUTING.md
- Refactor update status UI, improve UX stability, and sync translations
- Remove findFirstAvailableSlot and replace with findCompactPosition
- Rename isSuperAdmin to isFirstAdmin and update docs
- Replace heavy box-shadow animations with GPU-accelerated pseudo-elements
- Restructure sync script and unify backup labels
- Rewrite API polling to sequential queue to fix 429 rate limit and UI flickering
- Simplified detection logic & cleanup (Beta 5)
- Simplify schema initialization with CREATE TABLE IF NOT EXISTS
- Unify release scripts into single release.sh
- Add .agent to .gitignore to keep assistant workflows local
- Add comprehensive backend and frontend tests
- Add concurrency to auto-cancel redundant runs
- Add Docker Compose example for Lastboard Agent
- Add docker pulls counter to README
- Add dynamic release badge
- Add FUNDING.yml
- Add gallery, config, and data sections to README
- Add GitHub Actions CI and remove redundant front-end console.logs
- Add GitHub Actions workflow to update install count
- Add .gitkeep to dist so go embed does not fail during tests before a build
- Add initial changelog.md following template
- Add integration tests for dashboard, user, system, and helpers handlers
- Add Logo
- Add missing icon to build section
- Add official live demo link to readme
- Add professional README
- Add release notes for v1.1.1-beta
- Add release notes for v1.1.4-beta.2
- Add release notes for v1.1.4-beta.3
- Add release notes for v1.1.4-beta.4
- Add release notes for v1.1.4-beta.5
- Add release notes for v1.3.0-Beta.01
- Add release trigger to update-stats workflow
- Add release workflow with proper permissions
- Add rel=noopener to demo link for security and better tab behavior
- Add Security & Widgets section, remove duplicate Key Features
- Add TRUST_PROXY support and update security notes
- Add workflow for cleaning up old releases
- Align Go version to 1.26.1 across all workflows and Dockerfile
- Audit: Security and code quality improvements (Tasks 1-10)
- Build frontend before running Go tests to fix go:embed error
- Change cron schedule to run every 6 hours
- Change cron schedule to run every hour
- Change default github icon to git
- Chore(ci): disable caching entirely for maximum robustness
- Chore(ci): re-enable go cache and cleanup debug comments
- Chore(ci): update release cleanup logic for tiered retention
- Chore(ci): upgrade artifact actions to v4/v3
- Chore(cleanup): remove unused websocket upgrader var
- Chore(docs): document translation workflow and update sync script with 'Remember Me' keys
- Clean up narrative comments and dead code references in dashboardStore.ts
- Cleanup: Remove release notes after tag
- Commit pending frontend files for grid persistence and cleanup
- Complete project rename to Lastboard
- Configure production install.sh with github releases URL and update binary
- Correct release script and revert incorrect CHANGELOG.md header
- Correct theme mode description (UI only supports light/dark)
- Create SECURITY.md
- Credit Homarr and Glassmorphism for theme inspiration
- Deep scrollbar suppression and persistent theme polish
- Delete logo
- Delete web/public/images/logo.png
- Deployment Infrastructure: Single Binary, Docker, & Installer
- Docker widget implementation, UI unification, and multi-language localization fixes
- Enable caching for go and bun to speed up workflows
- Enhance remember me checkbox with glassmorphism and fix localization
- Enhance update-stats workflow with latest version
- Exhaustive audit and telemetry fahrenheit support
- Expand configuration guide with full settings overview
- Final layout stability and scrollbar-free dashboard
- Finalize badges and push user tweaks
- Fix: Add non-hidden file to dist for go:embed compatibility
- Fix formatting and update API call in update-stats.yml
- Fix .gitignore to anchor root binaries and restore cmd source code
- Fix go vet warnings - check http errors before using response
- Fix go:embed failure by building frontend before go steps
- Fix: Make embed pattern explicit (dist/*) for IDE support
- Fix mobile view bookmark aspect ratio override
- Fix Notepad modal UI leak and rewrite Telemetry widget with SVG gauge layout for consistent scaling
- Fix payload construction for stats update
- Fix: Prevent dashboard overlaps and invalid nesting using global collision logic
- Fix release action (Go 1.24) and gitignore for notes
- Fix search results layout for nested items
- Fix section resize layout bug refactor logic to store and cleanup db migration logs
- Fix syntax in update-stats.yml script
- Fix tests.yml formatting and build frontend before go tests
- Fix: Whitelist internal/web/dist for IDE compatibility
- Generate comprehensive documentation
- Highlight quick install command
- I18n: add translations for metric/imperial settings and docker stop agent safe-guard to all 20 languages
- I18n: externalize remaining strings and synchronize translations across all locales
- I18n: fix remaining hardcoded strings in WidgetConfigModal and sync locales
- I18n: improve Settings UI labels for better clarity across all languages
- I18n: remove explicit 2MB size limit from background hints across all languages
- I18n: Translate UI tooltips and finalize 20-language support
- I18n: Update and synchronize translations for 20 languages
- I18n: Update clock widget description for timezone accuracy
- Ignore .claude directory
- Ignore kashboard binary and remove it from tracking
- Implement authentication system with secure login page matching setup design
- Implement change password UI and enable Enter key login
- Implement touch-based responsive layout for tablet and mobile
- Improve installation instructions and credits
- Improve project documentation and DX (makefile, air)
- Include install script and icon credits
- Increase opacity of add menu dropdown for better legibility
- Initial commit: Modular architecture refactor complete
- Integrate configuration and data into docker section to improve installation flow
- Limpieza de cache
- Migration: Bun + TypeScript architecture, modular components, and production build pipeline
- Minor cleanup in README docker-compose example
- Move credits section to bottom of README
- Move touch visibility to general tab, keep border color in customization
- Production Release: Silent Console, Notepad UX Final, & Global I18n Fixes
- Professional project-wide audit and cleanup
- Reduce bookmark modal height to 480px for better density
- Refactor: Finalize UI polish (Z-Index fix, Notepad/Markdown setup, Task cleanup)
- Refactor Light Theme: Eliminate hardcoded legacy colors and shift to variable-based border/shadow system
- Refactor payload creation for stats update
- Refactor section headings in CONTRIBUTING.md
- Refactor update status UI, improve UX stability, and sync translations
- Refine documentation formatting and remove redundant icons
- Refine edit mode aesthetics and fix border alignment
- Refine IconSelectionModal UI (fixed 3-row layout, alignment and centering)
- Refinement: Solidify Go-TS bridge, fix settings spacing, and restore bookmark hover effects
- Release v1.0.1 with UI polish, bug fixes and CI improvements
- Release v1.0.10
- Release v1.0.11
- Release v1.0.2
- Release v1.0.4 with release notes integration
- Release v1.0.5
- Release v1.0.6
- Release v1.0.7
- Release v1.0.8
- Release v1.0.9
- Release v1.1.0: Dynamic Login, Setup Fixes, and UI Polish
- Release v1.1.1
- Release v1.1.1-beta (fix responsive grid & item placement)
- Release v1.1.1-beta.2
- Release v1.1.3 (stability fix)
- Remove .agent from gitignore to track docs
- Remove .agent from tracking (keeping it locally)
- Remove deprecated downlevelIteration from tsconfig
- Remove deprecated set_version.ts script
- Remove development and demo logs from production console
- Remove Gallery section from README
- Remove leftover RELEASE_NOTES
- Remove redundant icon preview from icon picker
- Remove redundant @ts-ignore for window.notifier in userStore
- Remove release notes after release
- Remove release notes file
- Remove remaining release notes files
- Remove temporary scan file
- Remove tracked binary Lastboard and update gitignore
- Remove [Unreleased] and simplify CHANGELOG automation
- Rename cmd/dashboard to cmd/lastboard and update references
- Rename cmd/verify_version to cmd/lastboard-verify for consistency
- Reorder README sections for better installation flow
- Replace visible card borders with subtle shadows in light theme for a cleaner UI
- Restore centered footprint
- Restore original 'Kashboard Team' footer
- Restructure and polish documentation, improve DockerWidget UI
- Restructure installation instructions for visibility
- Retain last 10 stable releases in cleanup workflow
- Screenshot
- Security and Tech Debt: Persistent Rate Limiting, slog Migration, Graceful Shutdown, and systemd limits
- Security fixes: MarkdownWidget XSS, auth.go bcrypt hash timing mitigation, and reverse proxy documentation
- Simplify .gitignore to only include .agent/ per user request
- Streamline README and direct details to new docs folder
- Style Bun/TS badge with standard blue color
- Style(dashboard): increase edit button to 30px and icons to 16px
- Style(install): fix ASCII art legibility
- Style(install): polish UI for better user experience
- Style(install): use robust standard ASCII font
- Style(installer): apply robust 3D ASCII banner
- Style(installer): final banner polish
- Style(installer): improve ASCII banner aesthetics
- Style(installer): revert to clean standard ASCII
- Style(installer): use professional block ASCII banner
- Style(ui): apply custom dark tooltips to docker widget header buttons
- Style(ui): improve city name scaling and overflow handling in clock widget
- Style(ui): restore premium styles for dropdown items
- Style(ui): use clock icon instead of sun for clock widget blank state
- Sync build assets after manual revert
- Tests: Add integration tests for Login, Rate Limit, Backup/Restore and Dashboard isolation
- Translate Spanish comments to English in collisionService and WidgetConfigModal
- Trigger workflows after runner update
- UI: improve Add Bookmark modal (fix scrollbar, padding asymmetry, and enlarge icon selector to 52px)
- Untrack internal/web/dist/ build artifacts, update .gitignore
- Update badge URLs in README.md
- Update clock widget documentation defaults
- Update credits in README and adjust air config
- Update documentation with dashboard background and global unit system
- Update frontend artifacts for v1.1.4
- Update funding configuration
- Update .gitignore and remove build artifacts from tracking
- Update .gitignore with AI tools exclusion and sync pending changes
- Update go version to 1.26.0
- Update Homarr link to GitHub repository
- Update installation badge in README.md
- Update license badge to Apache 2.0
- Update logo
- Update Logo
- Update logo image width in README
- Update main README with links to new documentation, i18n support, and Docker widget
- Update README.md
- Update release notes for v1.0.4
- Update release workflow to use unified script
- Update section headers in README.md
- Update SECURITY.md
- Update setup-go version to 1.26.0 to fix covdata tool error
- Update support and recognition section in README
- Update touch visibility icons to mobile device style
- Update version badge in README.md
- Update widget documentation with new screenshots
- Use english label for installations badge
- Use standard CHANGELOG.md and include full project history
- Use target=_blank for demo link

## [1.4.1] - 2026-03-19

### Added
- Adjust telemetry padding to 1/5th of standard
- Unificated glassmorphism and telemetry standardization
- Unified glassmorphism effects and telemetry widget standardization

### Changed
- Update README.md

## [1.4.0] - 2026-03-10

### 🚀 Major Highlights
- **Docker Widget**: Native monitoring and management for containers with sequential API polling to prevent rate limits and flickering.
- **Personalization**: Individual dashboard backgrounds with per-user persistence, live previews, and auto-resizing.
- **Global Unit System**: Unified Metric vs. Imperial preferences across all compatible widgets.
- **Enhanced Clock**: New city name display options, improved blank state, and responsive scaling.

### Added
- Add automated release cleanup workflow
- Add option to display selected city name with translations
- Apply native translations for the clock widget location config prompt
- Automate CHANGELOG.md updates in release script
- Disable stop action for lastboard-agent container in docker widget to prevent accidental disconnection
- Display fallback choose location text on clock widget when no city is configured
- Implement blank state for clock widget
- Implement global unit system (metric/imperial) replacing individual widget configs
- Improve settings UI labels and fix release script
- Improve settings UI labels and remove background size hint
- Individual dashboard background with preview, auto-resize, and translations
- Minor updates
- Revert docker agent port default to 2375 and update documentation
- Update docker widget translations and UI

### Fixed
- Add default value for download count in update-stats workflow
- Add write permissions to cleanup workflow
- Correct delete_prerelease_only parameter name
- Remove hardcoded v1.41 API version to support Docker v29+
- Resolve double tooltips and transparent hovers on disabled docker action buttons
- Resolve state flip-flop causing infinite flickering loops
- Serialize unit_system to backend api correctly in user store and wind mph formatting

### Changed
- Optimize stats polling, enable concurrent chunking, and remove scrollbar
- Rewrite API polling to sequential queue to fix 429 rate limit and UI flickering
- Add Docker Compose example for Lastboard Agent
- Add initial changelog.md following template
- Add workflow for cleaning up old releases
- Chore(ci): update release cleanup logic for tiered retention
- Correct release script and revert incorrect CHANGELOG.md header
- Correct theme mode description (UI only supports light/dark)
- Docker widget implementation, UI unification, and multi-language localization fixes
- Exhaustive audit and telemetry fahrenheit support
- Expand configuration guide with full settings overview
- Fix .gitignore to anchor root binaries and restore cmd source code
- Generate comprehensive documentation
- I18n: add translations for metric/imperial settings and docker stop agent safe-guard to all 20 languages
- I18n: improve Settings UI labels for better clarity across all languages
- I18n: remove explicit 2MB size limit from background hints across all languages
- Professional project-wide audit and cleanup
- Refine documentation formatting and remove redundant icons
- Remove [Unreleased] and simplify CHANGELOG automation
- Rename cmd/dashboard to cmd/lastboard and update references
- Rename cmd/verify_version to cmd/lastboard-verify for consistency
- Restructure and polish documentation, improve DockerWidget UI
- Streamline README and direct details to new docs folder
- Style(ui): apply custom dark tooltips to docker widget header buttons
- Style(ui) improve city name scaling and overflow handling in clock widget
- Style(ui): use clock icon instead of sun for clock widget blank state
- Update badge URLs in README.md
- Update clock widget documentation defaults
- Update documentation with dashboard background and global unit system
- Update .gitignore and remove build artifacts from tracking
- Update go version to 1.26.0
- Update main README with links to new documentation, i18n support, and Docker widget
- Update README.md
- Update setup-go version to 1.26.0 to fix covdata tool error
- Use standard CHANGELOG.md and include full project history

## [1.3.3] - 2026-03-03

### Added
- Core fixes: transparent hover, native backup modal, TRUST_PROXY support, SQL locks resolved.n
- Critical fix for redirect loops (DB Version 4) and UI layout improvements in update modal.n
- Fix manifest.json build error and mobile view bookmark aspect ration
- Release 1.3.3-Beta.01
- Stable release 1.3.3

### Fixed
- Address multiple backend issues: IPv6 parsing, dead comments, and unused fields
- Fix formatting and update API call in update-stats.yml
- Fix Notepad modal UI leak and rewrite Telemetry widget with SVG gauge layout for consistent scaling
- Fix payload construction for stats update
- Fix syntax in update-stats.yml script
- Include manifest.json in build output
- Resolve redirect loop after update and UI clipping in update modal
- Resolve SQL locks, improve backup modal, adjust UI hovers and fix accent DB population

### Changed
- Add .gitkeep to dist so go embed does not fail during tests before a build
- Add Security & Widgets section, remove duplicate Key Features
- Add TRUST_PROXY support and update security notes
- Build frontend before running Go tests to fix go:embed error
- Clean up narrative comments and dead code references in dashboardStore.ts
- Fix go:embed failure by building frontend before go steps
- Fix mobile view bookmark aspect ratio override
- Fix tests.yml formatting and build frontend before go tests
- Refactor Light Theme: Eliminate hardcoded legacy colors and shift to variable-based border/shadow system
- Refactor payload creation for stats update
- Remove findFirstAvailableSlot and replace with findCompactPosition
- Remove redundant @ts-ignore for window.notifier in userStore
- Replace visible card borders with subtle shadows in light theme for a cleaner UI
- Translate Spanish comments to English in collisionService and WidgetConfigModal
- Untrack internal/web/dist/ build artifacts, update .gitignore
- Update credits in README and adjust air config

## [1.3.2] - 2026-02-23

### Added
- Audit findings fixes (Tasks 1-10)
- Clean development and demo logs from console
- Clock dirty check cache on render, remove telemetry text
- Complete icon picker and translations
- Comprehensive internationalization and code health improvements
- CSP Policies, fix modal outlines, and markdown widget display bug
- Dirty check caching for telemetry and clock widgets
- Fix login credentials bug by using text/template for login.html
- Fix remaining hardcoded strings in WidgetConfigModal and sync locales
- Integrate CI GitHub Actions and Full Backend Audit fixes
- Memory leak fixes and performance optimization
- Modal dropdown clipping and update default widget settings
- Optimize box-shadow animations for cpu
- Optimize ping reactivity in BookmarkGrid
- Remove ping pulse animation for 0% cpu idle
- Security & Stability Update: Implemented persistent SQLite rate limiting, structured logging with slog, graceful HTTP server shutdown, and comprehensive integration tests. Hardened backend APIs with MaxBytesReader, strict Content-Type headers, and Superadmin-only backup access. Added GitHub Actions CI for automated testing.
- Skip update check in demo mode to avoid JSON parsing error
- Telemetry widget blinking on reload
- Translate missing strings across all 20 locales
- UI tweaks for Notepad and Markdown widgets (lock position and scrollbar)
- Unified login routing and diagnostic logs for remote debugging

### Fixed
- Fix bookmark custom icon rendering, modal duplicate selections and Papirus symlink handling

### Changed
- Add .agent to .gitignore to keep assistant workflows local
- Add GitHub Actions CI and remove redundant front-end console.logs
- Fix memory leaks in global event listeners
- Remove deprecated set_version.ts script
- Remove development and demo logs from production console
- Replace heavy box-shadow animations with GPU-accelerated pseudo-elements

## [1.3.1] - 2026-02-19

### Added
- Demo mode overhaul: isolated localStorage demo, DEMO_ONLY env var, and demo route gating
- V1.3.1 stable: demo mode overhaul, minor bug fixes and visual improvements

## [1.3.0] - 2026-02-19

### Added
- Added docker installations counter to readme
- Added official live demo link to readme
- Changed default github bookmark icon to git
- Complete dashboard reset with professional 1x1 and 1x2 sizing parity
- Corrected installations badge label to english
- Demo mode aesthetics and readme organization
- Demo mode visibility and widget 1x2 sizing parity
- Exact dashboard layout parity with reference image
- Final translation refinements and UI parity fixes
- Fix color picker visibility, positioning, and styling
- Fix github release workflow authentication and diagnostics
- Fix sqlite permission issues in docker with proactive checks
- Fixed broken docker pulls badge by using github downloads
- Fixed invalid badges by switching to v/tag endpoint
- I18n refactor and unificationni18n refactor and unification
- I18n: translate tooltips and finalize 20-language supportni18n: translate tooltips and finalize 20-language support
- Implement intelligent dropdowns with drop-up logic and max-height
- Implement premium color picker with presets
- Implement professional plug-and-play docker permissions with smart entrypoint
- Implement smart cleanup for release notes while preserving tag history
- Implemented public health check endpoint for container orchestrators
- Premium Color Picker & Border Width Control
- Professional i18n refinements, UI glassmorphism fixes, and Docker config sync
- Professionalize demo mode aesthetics and content, update README docker docs
- Refactor AddBookmarkModal layout, icons selection and UI polish
- Refine dashboard UI
- Restore technical documentation and finalize transparent docker architecture
- Security enhancements, demo mode isolation, and release script cleanup
- Transparent and professional docker architecture with native permission handling
- Unify bookmark modal aesthetics with widget config modal
- Unify docker persistence paths to /var/lib/lastboard
- Unify hidden label icon and fix modal persistence
- Unify shake effect and toast messaging in login and password modal
- Use official github cli and persistent notes for reliable releases
- V1.3.0 release: border customization, public demo, and unified feedback

### Fixed
- Adjust core widget sizes to 1x2 parity standard
- Complete dashboard reset to professional parity standard (1x1 and 1x2)
- Correct telemetry label to TEMP and sync all languages
- Fix modal grays clashing in light mode with adaptive CSS variables
- Force Installations badge cache refresh
- Implement public health check endpoint for container orchestrators
- Increase input height to 46px to prevent text clipping
- Replace broken ghcr badge with reliable downloads counter
- Restore accidentally deleted collisionService test file
- Restore stable release version in latest badge
- Shorten settings labels for better UI density (advanced, backup, restore, grid)
- Unify docker persistence paths to /var/lib/lastboard
- Use exact repository casing for badges to resolve invalid status
- Use robust v/tag endpoint for release badge

### Changed
- Add docker pulls counter to README
- Add official live demo link to readme
- Add release notes for v1.3.0-Beta.01
- Add rel=noopener to demo link for security and better tab behavior
- Change default github icon to git
- Finalize badges and push user tweaks
- Finalize UI polish (Z-Index fix, Notepad/Markdown setup, Task cleanup)
- Fix release action (Go 1.24) and gitignore for notes
- Integrate configuration and data into docker section to improve installation flow
- Minor cleanup in README docker-compose example
- Move credits section to bottom of README
- Move touch visibility to general tab, keep border color in customization
- Reduce bookmark modal height to 480px for better density
- Refine edit mode aesthetics and fix border alignment
- Refine IconSelectionModal UI (fixed 3-row layout, alignment and centering)
- Remove redundant icon preview from icon picker
- Remove temporary scan file
- Reorder README sections for better installation flow
- Restore premium styles for dropdown items
- Restructure sync script and unify backup labels
- Sync build assets after manual revert
- Update funding configuration
- Update support and recognition section in README
- Update touch visibility icons to mobile device style
- Use english label for installations badge
- Use target=_blank for demo link

## [1.2.5] - 2026-02-15

### Added
- Fix: Client-side avatar resizing to prevent LocalStorage quota errors.
- Implement client-side avatar resizing to prevent storage quota issues

## [1.2.4] - 2026-02-15

### Added
- Style: Enhance Login UI with glassmorphism Remember Me checkbox.

### Changed
- Enhance remember me checkbox with glassmorphism and fix localization
- Highlight quick install command
- Restructure installation instructions for visibility

## [1.2.3] - 2026-02-14

### Added
- Optimization: Enable native cross-compilation (CGO disabled) for faster Docker builds.

### Fixed
- Disable CGO to fix arm64 build hang
- Enable native cross-compilation (fast build)

## [1.2.2] - 2026-02-14

### Added
- Hotfix: Update Dockerfile base image to Go 1.24

### Fixed
- Update base image to go 1.24

## [1.2.1] - 2026-02-14

### Added
- Add 'Remember Me' translations for all 20 supported languages
- Enhance security with non-root user and healthcheck
- Extend session duration to 30 days and improve release changelog accuracy
- Implement 'remember me' functionality with 30-day session option
- Professionalize distribution (multi-stage build, ghcr workflow, fixed port)
- Security hardening, performance optimization (DB pool, telemetry), and comprehensive test suite.

### Fixed
- Add missing dependencies to benchmark and security jobs
- Configure explicit HTTP timeouts to prevent memory leaks from idle connections
- Disable go cache and add 5m timeout to debug hang
- Disable manual bun cache to prevent timeouts, keep setup-go cache
- Grant security-events write permission for sarif upload
- Implement --version flag to prevent CI hang
- Pin gosec version to v2.21.0 for valid sarif output
- Prevent aggressive html caching with cache-control headers
- Remove redundant cp command incompatible with new build script
- Unify frontend build process across all environments
- Use dynamic port in healthcheck

### Changed
- Add concurrency to auto-cancel redundant runs
- Add gallery, config, and data sections to README
- Disable caching entirely for maximum robustness
- Document translation workflow and update sync script with 'Remember Me' keys
- Enable caching for go and bun to speed up workflows
- Improve project documentation and DX (makefile, air)
- Limit db conns to 25 and pause telemetry when idle
- Re-enable go cache and cleanup debug comments
- Refactor section headings in CONTRIBUTING.md
- Refactor update status UI, improve UX stability, and sync translations
- Remove unused websocket upgrader var
- Simplify .gitignore to only include .agent/ per user request
- Unify release scripts into single release.sh
- Update .gitignore with AI tools exclusion and sync pending changes
- Update release workflow to use unified script
- Upgrade artifact actions to v4/v3

## [1.2.0] - 2026-02-11

### Added
- Implement professional release notes with categorization and cleanup commits
- Minor updates and synchronization

### Fixed
- Add missing weather/clock translations and remove image feature from notepad

### Changed
- Add FUNDING.yml
- Remove release notes file

## [1.1.8] - 2026-02-08

### Fixed
- Add sanitizer and relax mobile filters (Beta 7)
- Force mobile layout on small screens (Beta 4)
- Remove inline grid styles in mobile mode (Beta 6)

### Changed
- Simplified detection logic & cleanup (Beta 5)

## [1.1.6] - 2026-02-08

## [1.1.5] - 2026-02-08

### Changed
- Remove tracked binary Lastboard and update gitignore
- Update frontend artifacts for v1.1.4

## [1.1.4] - 2026-02-08

### Added
- Add beta/stable release channel selection
- Implement fixed grid layout and touch mode architecture
- Implement fluid content scaling with container queries
- Implement responsive scaling for large screens (<27 inch monitors)

### Fixed
- Add auto-migration from Lashboard to Lastboard
- Add fluid grid architecture translation to all 20 languages
- Banner escaping and always prompt for release channel
- Correct repository name from Lashboard to Lastboard
- Enable user preference inheritance in Shadow DOM
- Filter beta releases for non-beta users
- Force kill process on target port before start
- Strict release channel selection
- Use Type=exec and show logs on failure

### Changed
- Add release notes for v1.1.4-beta.2
- Add release notes for v1.1.4-beta.3
- Add release notes for v1.1.4-beta.4
- Add release notes for v1.1.4-beta.5
- Apply robust 3D ASCII banner
- Complete project rename to Lastboard
- Final banner polish
- Improve ASCII banner aesthetics
- Remove remaining release notes files
- Revert to clean standard ASCII
- Use professional block ASCII banner

## [1.1.3] - 2026-02-06

### Changed
- Release v1.1.3 (stability fix)

## [1.1.2] - 2026-02-06

### Fixed
- Release v1.1.2 hotfix for update logic

## [1.1.1] - 2026-02-06

### Fixed
- Rename changelog to RELEASE_NOTES_v1.1.1-beta.2.md for build script

### Changed
- Add release notes for v1.1.1-beta
- Fixed Coordinate Fluid Grid & Layout Cleanup
- Fixed Coordinate Fluid Grid (Final Force Push)
- Release v1.1.1
- Release v1.1.1-beta (fix responsive grid & item placement)
- Release v1.1.1-beta.2

## [1.1.0] - 2026-02-05

### Changed
- Release v1.1.0: Dynamic Login, Setup Fixes, and UI Polish

## [1.0.11] - 2026-02-03

### Changed
- Release v1.0.11

## [1.0.10] - 2026-02-03

### Changed
- Release v1.0.10

## [1.0.9] - 2026-02-03

### Changed
- Release v1.0.9

## [1.0.8] - 2026-02-03

### Changed
- Release v1.0.8

## [1.0.7] - 2026-02-03

### Added
- Display dynamic version in installer banner

### Changed
- Release v1.0.7

## [1.0.6] - 2026-02-03

### Changed
- Release v1.0.6

## [1.0.5] - 2026-02-03

### Fixed
- Move binary to /opt/kashboard to fix permission issues

### Changed
- Release v1.0.5
- Remove release notes after release

## [1.0.4] - 2026-02-03

### Changed
- Release v1.0.4 with release notes integration
- Update release notes for v1.0.4

## [1.0.3] - 2026-02-03

### Fixed
- Update checksum generation and release v1.0.3

## [1.0.2] - 2026-02-02

### Added
- Smart port detection in install script

### Changed
- Release v1.0.2

## [1.0.1] - 2026-02-02

### Added
- Add favicon to all pages
- Adopt Apache 2.0 license with proper attribution

### Fixed
- Allow resizing sections containing items
- Copy favicon.png to dist root
- Disable CGO and remove Zig from release workflow
- Update bun action to v2 and add debug steps

### Changed
- Credit Homarr and Glassmorphism for theme inspiration
- Fix ASCII art legibility
- Increase opacity of add menu dropdown for better legibility
- Release v1.0.1 with UI polish, bug fixes and CI improvements
- Restore centered footprint
- Restore original 'Kashboard Team' footer
- Style Bun/TS badge with standard blue color
- Update Homarr link to GitHub repository
- Update license badge to Apache 2.0
- Use robust standard ASCII font

## [1.0.0] - 2026-02-02

### Added
- Add offline indicator and strict backend validation
- Apply accent color to personalization sliders
- Complete account persistence and fix avatar database schema
- Complete notepad i18n system and global translation rollout
- Complete widget localization, styling polish, and telemetry fixes
- Customize default install, fix setup, debug bookmark visibility
- Deep fix for responsive dashboard grid
- Finalize translations and improve factory reset UX
- Global security hardening, brand unification (Kashboard), and UX polish
- Global translations, login FOUC fix, and detailed drag/resize improvements
- Implement advanced system settings and factory reset
- Implement atomic binary update system and about page
- Implement complete setup system with premium UI and secure backend
- Implement light mode, theme persistence, and unify button styles
- Implement native elastic infinite grid and stealth scroll
- Implement professional search filtering and dynamic layout
- Implement resizable bookmarks and full backend api
- Implement user management, fix auth security, and restrict access
- Implementar sistema i18n global y corregir textos hardcodeados en Preferencias
- Optimize mobile TopBar and refine search UI
- Refactor clock and telemetry widgets, professionalize add widget modal and UI refinements
- Refactor nested layouts and enhance visuals
- Refine setup UI, add translations (Back/Next/User), integrate logo & avatar, fix crash
- Refine widget density to 12px padding (retry)
- Responsive bookmarks with larger icons and better typography
- Restore action buttons functionality and upgrade confirmation modal UI
- Restore theme persistence and polish dashboard spacing
- Robust health monitoring, premium UI animations, and UX refinements
- Smooth resizing and refined bookmark hover animations
- Switch to tar.gz artifacts for better performance

### Fixed
- Add non-hidden file to dist for go:embed compatibility
- Fix drag marker overlap issue by increasing z-index
- Fix search results layout for nested items
- Fix section resize layout bug refactor logic to store and cleanup db migration logs
- Make embed pattern explicit (dist/*) for IDE support
- Modernize script and improve robustness
- Output raw binaries matching install.sh expectations
- Prevent dashboard overlaps and invalid nesting using global collision logic
- Stabilize drag ghost layout and enforce square rows
- Whitelist internal/web/dist for IDE compatibility

### Changed
- Add dynamic release badge
- Add missing icon to build section
- Add professional README
- Add release workflow with proper permissions
- Commit pending frontend files for grid persistence and cleanup
- Configure production install.sh with github releases URL and update binary
- Deep scrollbar suppression and persistent theme polish
- Event-driven architecture, telemetry fixes, and optimizations
- Final layout stability and scrollbar-free dashboard
- Ignore kashboard binary and remove it from tracking
- Improve installation instructions and credits
- Include install script and icon credits
- Increase edit button to 30px and icons to 16px
- Polish UI for better user experience
