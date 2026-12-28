# Service Widget

The Service widget reads a self-hosted service through that service's own API and puts what matters on your board, with its buttons: pause AdGuard Home's protection, see what is open at home and turn the lights off from Home Assistant, have your latest photos from Immich on the board, see who is watching what on Jellyfin, start a speed test on MySpeed, see what Pi-hole blocks and pause it, see which backups are late on Proxmox Backup Server, pause the torrents of qBittorrent, know what Sonarr and Radarr are downloading and search for what is missing. One widget, one service, drawn the same way whichever it is.

![Service widgets for AdGuard Home and MySpeed](../assets/w-service.png)

## Services it knows

In the window that adds a widget each service has a card of its own, beside the other widgets: look for **Jellyfin**, not for *Service*. They are all drawn by this widget and set up the same way, which is what this page tells; what each one reads and the credential it needs is on its own page.

| Service | What it reads | What it can do |
| :--- | :--- | :--- |
| [AdGuard Home](../services/adguard-home.md) | Queries, blocked share, response time, activity chart, top lists, lists and rules | Pause protection for a while or until you turn it back on; switch safe browsing, parental control and safe search |
| [Home Assistant](../services/home-assistant.md) | The house at a glance, the entities you choose, by room, a chart of your sensors, what needs looking at, and the calendars | Turn the lights and plugs you choose on and off, launch scenes |
| [Immich](../services/immich.md) | The latest photos, this day in other years, random ones or your favorites; the albums, how many photos there are and who takes the space, and the server's jobs | Pause and resume the jobs; look for new photos |
| [Jellyfin](../services/jellyfin.md) | What is playing and how it is sent, what was added lately with its covers, the libraries, and the server itself | Look for new content |
| [MySpeed](../services/myspeed.md) | The last test, a chart of the period, minimum, average and maximum, tests and failures | Run a test now; pause and resume the automatic tests |
| [Pi-hole](../services/pi-hole.md) | Queries, blocked share, activity chart, the domains and the devices that stand out; or the state of its lists, its warnings and the server | Pause the blocking for a while or until you turn it back on; update the lists |
| [Proxmox Backup Server](../services/proxmox-backup-server.md) | Late and failed backups, each machine's last one, the space of every datastore, the server's tasks, and the server itself | Verify the backups |
| [qBittorrent](../services/qbittorrent.md) | How fast it goes, what is downloading and what is shared, what went wrong and why, and the free space | Pause and resume everything or one download; turn the alternative speed limits on and off |
| [Radarr](../services/sonarr-and-radarr.md) | What movies come out, with their covers, what is downloading, what is missing and what went wrong | Check for new releases; search for one missing movie or for all |
| [Sonarr](../services/sonarr-and-radarr.md) | What episodes come next, with the covers of their series, what is downloading, what is missing and what went wrong | Check for new releases; search for one missing episode or for all |

For anything else, the [API widget](api.md) reads any JSON endpoint, and **Missing a service? Ask for it**, at the foot of that window, is where to ask for one.

## Adding one

Add a widget and pick the service: type part of its name in the search, or part of what it does (*backups*, *network*), and press **Enter** to add the first one found. Its settings open on three tabs, with the service's name and logo over the first.

![Service widget settings](../assets/w-p-service.png)

**Connection.** The tile's **title**, shown on its top border, which starts as the service's name. Then type the service's **address** (`http://192.168.1.2:3000`: the scheme, host and port, a path only if the service is served under one, and no user name or password in it) and the credential the service asks for. **Test** reads the service once with what you typed and says *Connected* with its name and version, or what went wrong. Nothing is saved until you press **Save**.

A few settings are filled by the service itself, such as the datastores of a backup server, the libraries of a media server, the albums of a photo library or the entities of a house: they are under **Test**, and have something to choose from once the service has answered.

A widget keeps the service it was added for. For another one, add another widget.

**What to show.** Every block of the tile has a switch, grouped as the tile is: figures, chart, lists, footer and actions. Some services add a choice of their own here, such as how many rows a list has or which period a chart covers. A service with too much for one tile has a **View** here, first of all: it says which part of the service this tile is, and the switches under it are that view's. Add the widget again for another view. **Refresh every** sets how often the widget reads the service again.

**Personalize.** The look of the tile, as on every widget, and the color of the second line or bar of its charts. See [Personalize a widget](personalize.md).

## What the tile shows

The tile adapts to its size, not to the window:

- **One row high**, it keeps the first two figures and nothing else.
- **Two rows or more**, it adds one block under the figures — the chart, or the table, or the first list — and the footer with the buttons.
- **At least four columns by three rows**, it shows everything the reading brings: the chart beside the lists (two lists from six columns wide), the table, the count of tests.

A view that is a list of things, such as the machines of a backup server, has its rows under the figures instead, with as many values as fit in its width; the rest of the rows are a scroll away.

A view of **covers** or **photos** shows as many whole ones as fit.

Point at a **chart** — or touch it — to read it: a mark follows the pointer and a box beside it says when that bar or point is from and the value of each line in it, with its unit. A dash means there was no reading then, such as a speed test that failed. With the keyboard, **Tab** to the chart shows its latest reading, the **arrow keys** move one bar or point at a time, **Home** and **End** go to the first and the last, and **Esc** hides the box; a screen reader reads the box as it changes.

The **footer** says what the service is doing — *Protection on*, *Automatic tests paused* — with a coloured dot, and what you chose to add: its version, and **Open →** to go to the service itself. Turn off **Show the footer** to give its room to the chart or the lists: its buttons go with it, and a service that does not answer is still said.

## The buttons

Buttons sit in the footer. What is done to one thing of a list, such as turning on a light of Home Assistant's, is at the end of its row: a switch, or a button. A button that changes something you would not want changed by accident asks first, saying what will happen and to what: pausing protection says until when it lasts. While the service does it, the footer shows what is under way; when it is done a notice says so, and the tile shows the new state straight away. If the service refuses, the notice says why. A widget does one thing at a time: while a speed test runs, another press on the same widget is refused. A button you chose not to show in the settings is refused too, if asked directly.

Buttons are shown only to accounts with the **Control services from their widgets** permission (see [Users](../using/preferences.md#users-administrator-only)), which needs *use API widgets*. Without it the tile shows the same reading with no buttons, and the server refuses the action even if asked directly. The guests of a shared dashboard never have them. A one-row tile has no buttons: there is no footer to put them in.

## Credentials

A credential is stored on the Lastboard server and is never sent back to the browser: once saved, the field shows dots. Type a new one to replace it, or empty the box to remove it. It is only ever sent to the address it was typed for: change the address to another server and the widget asks for it again rather than sending it somewhere new.

## Where the request comes from

The service is read **by the Lastboard server**, not by your browser, so the widget reaches services on private addresses and accepts self-signed certificates. An account without *reach the local network* can only make the server reach the internet, and a service at home tells it so: *On your local network*. See [Security](../security/overview.md).

## When something is wrong

The tile says what it is and where to fix it, instead of empty figures:

| The tile says | Meaning |
| :--- | :--- |
| **Not set up** | No address yet. Open the settings. A widget an earlier version left with no service chosen asks for it there too. |
| **Credentials needed** / **Credentials rejected** | The service wants a credential, or did not accept the one saved. Check it in the settings. |
| **Invalid address** | The address is not `http://` or `https://` with a host, or has a user name or password in it: the credential has its own field. |
| **Not responding** | The service did not answer. The tile says how long ago the last reading was, and keeps trying. |
| **Starting up** | The service is there and says it is not ready yet, as after a restart. The tile fills by itself. |
| **Version not supported** | The service answered in a way the widget cannot read. |
| **On your local network** | The account may not make the server reach the local network. |

## Coming from the API widget

An [API widget](api.md) made with the preset an earlier version had for a service the Service widget knows offers to become one: its settings say *There is a full AdGuard Home widget* with a **Convert** button. Converting keeps the address, the credential, the place and the size on the board; what you chose to show gives way to everything the Service widget reads. It asks before doing it, and nothing is converted on its own.
