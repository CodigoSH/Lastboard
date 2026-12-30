# Monitoring & Uptime

Lastboard can watch your services, record their status over time, and alert you when something goes down. It turns the up/down dot on a bookmark into a full uptime history with latency charts, outage logs, and notifications.

![The service status page: four indicators, the response of every service, what needs attention and the latest outages](../assets/monitor-overview.png)

## What Gets Monitored

A service is monitored when its **bookmark has a URL and a Status Position other than Off**. Enable it per bookmark from the bookmark editor (see [Bookmarks](../getting-started/bookmarks.md)). Lastboard then probes that URL and shows an up/down indicator on the tile.

Monitoring adds history and alerting on top of that indicator.

### What counts as up

Lastboard asks the address with an HTTP `HEAD` request.

- **Any answer below 500 is up**, including a sign-in page (`401`) or a page that is not there (`404`): the service answered.
- **`502`, `503` and `504` are asked again with `GET`.** A reverse proxy or tunnel answers with these when the service behind it is not there, so if `GET` gets one too, or no answer, the service is **down**.
- **Anything else that goes wrong falls back to the port.** If the request fails, or the answer is another status of 500 or more, the service is up when a TCP connection to the port opens. This covers services that are listening but do not answer `HEAD`.

The **latency** is the time of the attempt that decided: the request that was answered, or the connection to the port, including whatever it took to connect. It does not include an attempt that failed before.

When no HTTP answer comes back, the check records why, and the status page says it in the checks, the outages and the service's panel: **name lookup failed**, **timed out**, **connection refused**, **network unreachable**, **secure connection failed**, **local network not allowed** (an account that may only reach the internet), or **no answer**. A service that is up only because its port opens reads **Port open**, followed by the reason, instead of **OK**. Checks recorded by an earlier version have no reason and read as before.

### Choosing how a service is checked

With the status dot on, the bookmark editor offers **How it is checked**:

| Choice | What counts as up |
|---|---|
| **Automatic** (default) | What is described above. |
| **HTTP only** | Only an HTTP answer. `GET` is tried when `HEAD` fails or is not accepted, and an open port never stands in for an answer. |
| **Port only** | The port opens. Nothing is asked over HTTP, so no certificate is read. |

A check follows redirects and judges the page it ends on. **Do not follow redirects** (under the codes) judges the answer of the address itself instead, so that a `302` to a sign-in page can count as down.

**Accepted HTTP codes** (not for *Port only*) says which answers are up, as codes and ranges: `200-299, 401`. Empty means any code below 500. With a list, an answer outside it is **down** (after trying `GET`), and the port is not looked at, because the service did answer; if there is no answer at all, *Automatic* still looks at the port. A `502`, `503` or `504` that you list is accepted as written.

The status dots on the board and the background monitor use the same choice. Two bookmarks with the same address and different choices are checked apart, and each dot follows its own.

### Certificates

A check does not verify certificates, so a service with a certificate of its own is monitored like any other. With 24/7 monitoring on, each check of an `https` address also notes **when its certificate expires**:

- The service's panel on the status page says until when it is valid.
- With the days you chose or fewer left (**14** unless you change it, see below), and once it has expired, the service is listed under what needs attention.
- Every channel with **Certificates about to expire** on (see below) is told **once** when it comes within those days and **once** when it has expired. Each certificate is told apart by when it ends: a renewed one is warned about when its own time comes, also if it ends before the one it replaced. If one address answers with different certificates in turn, you are told about each one once, not every time they swap.
- The warning follows the same rules as every alert (see [When an alert is sent](#when-an-alert-is-sent)): each channel gets it once it takes it, a channel that fails is tried again, and one turned on later still hears of it.

**Which channels are warned** is each channel's own switch, **Certificates about to expire**, on its page (see [Notifications](#notifications)). It is **off on a new channel**. Whoever had turned the certificate warning on in an earlier version finds it on in the channels that carry outages, with nothing to do.

**How many days before** is yours to set. In the **Alerts** card of **Settings → Notifications** (it appears once you have a channel), **Certificate about to expire** opens **Days ahead**, a number you change with **+** and **−** (or type), from **1 to 90**; each change is saved at once. Each account has its own, and the status page follows the number. Until you set one, 14 applies. The number holds for every certificate, however long it lasts: one renewed every few hours or days is warned of as soon as it is within it, so such a service wants a low number. A certificate already warned of is not warned of again when you change the number. With no channel carrying certificates you hear nothing about them, neither the warning nor the expiry; the status page still shows when each one ends and lists the ones near their end.

An expired certificate does **not** count as the service being down. The date is that of the address in the bookmark: if it redirects somewhere else, such as a sign-in page, the certificate of that other address is not the one noted.

## 24/7 Monitoring

Open **Settings → Monitoring**. Monitoring is **yours**: the **24/7 monitoring** toggle and the check interval apply to your own bookmarks, and every account sets them for itself, as it does where its alerts go (see [Notifications](#notifications)). Someone who has not chosen yet starts from the values the server had when accounts got their own.

![Monitoring settings](../assets/p-monitoring.png)

- **Off** *(default)* — while Lastboard is open, your browser asks the server to check each service. You get live up/down indicators, but **nothing is recorded**: no history and no alerts.
- **On** — the server probes every monitored service on the check interval, even when nobody has Lastboard open. This records a continuous history and is what enables alerts.

From this section you can also clear all recorded history (**Clear data**). **View status** opens the status page. It also opens from the status icon in the top bar, which appears once 24/7 monitoring is on.

### Check interval

How often the server probes each service: **30 seconds, or 1, 5, 10 or 30 minutes** (default **5 minutes**). Shorter intervals give finer history and tell you of an outage sooner, at the cost of more requests: an alert goes out when a check finds the service down, so the wait before you hear of it is up to one interval, plus the failures you asked for before alerting.

### History retention

Recorded checks are kept for **30 days**; older data is pruned automatically each day.

> **Private services just work.** Probes run from the Lastboard server, so services on private IPs (`10.x`, `192.168.x`, `.local`) and those with self-signed HTTPS certificates are monitored without any extra configuration.

## The Status Page

**Back walks through the page before it leaves it.** Each tab you went to and each service you opened is a step of the browser's history, so Back — the browser's button, the mouse's fourth button, a swipe from the edge of a phone — returns to the tab or the panel you came from, and Forward goes the way you came; only one more Back leaves the status page for your board. Closing the panel with its ✕ takes its step back; closing the page with the ✕ or with Escape takes all of them, so nothing is left behind to press. The [Docker](../docker/overview.md) and [Proxmox](../proxmox/overview.md) pages walk the same way.

**The address says what is on screen.** While the status page is open it reads `/?view=monitor&tab=services` (the tabs are `overview`, `services` and `outages`, and `&sel=…` names the service open in the panel), so reloading keeps you on the page and the address — in a new tab, or from a bookmark — opens it straight away after you sign in.

The **Service status** page is built from the same pieces as the [Docker](../docker/overview.md) and [Proxmox](../proxmox/overview.md) pages — the same bar, tabs, figures, cards and side panel — because they are views of one product. With 24/7 monitoring on, open it from the **status icon in the top bar**. With more than one board holding monitored services, a selector in the bar at the top limits the page to one of them. The page refreshes every thirty seconds while it is open and visible, and the button beside the ✕ asks for a reading at once. The page draws as soon as the services arrive; the day's response and the outages, which are heavier, fill their boxes a moment later. The services are read again at each refresh, the outages only when a service falls or recovers and otherwise every five minutes (every two while one is down), and a page you open again within ten minutes shows what it held while the new reading is on its way. The button asks for everything again. If the browser asks to save data (Data Saver, or a connection marked as limited) the refresh that runs by itself pauses; the refresh button, and opening the page, still read. A refresh never starts while the one before is still on its way. A service's panel is drawn from a summary the server makes of its history (the chart's sixty points, the outages and the newest lines), a few kilobytes whatever the range, and reads it again at each refresh only for the day; the week and the month, which do not change in half a minute, every five and fifteen minutes.

It has three tabs: **Overview**, **Services** and **Outages**.

### Overview

It opens with **how everything stands, in one sentence**: that everything responds and when it was last checked, or the worst of what needs a look, with a button that opens it. Four figures go with it:

- **Responding** — how many services answer of how many there are, how many are *down* and how many are *slow* or have *no data*. A service is **slow** when it answers but takes more than two and a half times its own 24-hour mean, and at least 300 ms more; one that has never been checked is *no data*.
- **Availability · 24 h** — the mean of the services that have data, with the 7-day and 30-day figures under it.
- **Mean response** — of what the answering services take right now, with the last day drawn beside it, and the slowest.
- **Checked every** — how often services are checked, where alerts go and how long the history is kept; with 24/7 off it says the page is live only.

Under them, a chart of the response of every service together — the mean and the slowest — for 24 hours, 7 days or 30 days (hover it to read a value), and **Needs attention**: the services that do not answer, since when and what they got back (in words — *Service unavailable*, *No answer*, *Access denied*… — with the HTTP code it comes from as a tooltip), the slow ones, those that answer now but went down inside the last 24 hours (their availability under 99%), a note about services never checked yet and, with 24/7 off, that nothing is being recorded. At its foot are how many failures in a row trigger an alert, or that alerts are off, and the way to the **Settings**. Below, the five services with the **lowest availability** over 24 hours, each with its last checks, and the five **latest outages**, with the way to the tab that has them all.

### Services

![Every monitored service as a card: its icon, address, availability, response and the last checks](../assets/monitor-services.png)

Every monitored service as cards or as a list. A card has the service's icon, its address, its availability over 24 hours, its response and the last thirty checks as a heartbeat strip; the dot in the corner is its state. **Search** filters by name, address or board (**Ctrl+K** or **/** puts the cursor in it from anywhere on the page). The chips — *All*, *Running*, *Down*, *No data* — show how many each would list; services can be grouped by board and sorted by state, name, availability or response. The view, the sort and the grouping are remembered in this browser.

![A service opened in its side panel: availability over a day, a week and a month, and its response chart](../assets/monitor-service.png)

Choosing a service opens a **side panel** with three tabs: **Summary** (availability over 24 hours, 7 days and 30 days, the response chart for the range you pick, the heartbeat and the facts: last check, result, response, 24-hour mean, check interval and alert threshold), **Outages** (that service's, over the 30 days kept: the fifteen most pressing, and **View all** for the rest) and **Checks** (the fifteen latest, newest first, with when, how fast and how it went — *Correct* or the cause in words, the HTTP code as a tooltip — and **View all** for every one still kept, which opens in a window that reads them 300 at a time and asks for **Show more** when there are more). The panel's footer has the button that [mutes its alerts](#muting-a-service), and beside it two icons, one that opens the service and one that **clears its history** after asking.

### Outages

Which services went down and on which days, all on one screen however many outages there were. *All* and *Ongoing* say how many there are of each — *Ongoing* leaves only the services that are down right now, with everything that happened to them — and beside them is the range: 24 hours, 7 days or 30 days.

![The outages tab: a line for each service, and what happened beside it](../assets/monitor-outages.png)

**The grid** has one line for each service that went down in the range and one cell for each day (for each hour, over 24 hours). A cell is green when nothing fell and redder the longer the service was down that day, so services that fall together, or always on the same day, are seen at once. The service that was down the longest comes first, with its time down at the end of its line. An outage that crosses midnight colours both days, each with its own part. The title over the grid says how many days had no outage at all.

**Beside the grid** is the summary of the range: what is still down, the service that was down the longest in all, the worst day, the longest outage, at what time of day they begin and why. Choose something in the grid and that place answers for it instead:

- **a service** (its name): its outages, the latest first, under the day each began;
- **a day** (its number, at the top): the services that went down that day;
- **a cell**: what happened to that service on that day.

Choose it again, or press the cross, to go back to the summary. **View service** opens the service's side panel on its **Outages** tab. With the keyboard, the arrow keys move from cell to cell and **Enter** chooses. On a narrow screen the summary is under the grid.

The cause of an outage is said in words (*Service unavailable*, *No answer*, *Access denied*…) with the HTTP code it comes from as a tooltip, and its length is in minutes at the least, never seconds. In the panel each one also says the moment it began, and one still going says **Ongoing**. The panel lists the fifteen most pressing, and **View all** opens the rest in a window of their own. **An outage keeps its own start and length whatever range you pick**: one that began before the range still shows when it really began and how long it really lasted — as far back as the 30 days of history kept. Durations are written in words, in your own language, with that language's plural rules.

To keep the same information on the dashboard itself, without opening the page, add the [Monitoring widget](../widgets/monitoring.md).

## Clearing History

From a service's detail view (or **Settings → Monitoring → Clear all data**) you can delete recorded history:

- **This service's history** — clears only the selected service.
- **History of every service** — clears every service's history.

Clearing data does not turn monitoring off — new checks start accumulating again immediately. This can't be undone.

## Notifications

When **24/7 monitoring** is on, Lastboard can send an alert when a service goes down and again when it recovers. Where alerts go is set in **Settings → Notifications**, a section of its own: a list of **channels**, as Docker and Proxmox have lists of hosts. Alerts only go out while 24/7 monitoring is on (**Settings → Monitoring**); the Notifications section says so, with a button to the place where it is turned on, when it is off.

![Settings → Notifications: the list of channels, each with its own switch and what it carries, the push devices and the settings every channel shares](../assets/p-notifications.png)

An alert is sent to **every channel that is on**, each on its own, so one that is down does not stop the others. You can have several of the same kind (two ntfy topics, one for you and one for someone else) and up to **10** in all; push is the only one that can be there once, because its destination is your own browsers. There is no switch for alerts as a whole: they are on when any channel is on and carries them, and the section says when none does.

Each channel is a row with its name (or its kind, if you gave it none), where it goes (the host, never the whole address, since the path of a topic or a webhook is what keeps strangers from sending to it), and its own **switch**. Pressing the row opens the page of the channel, where it is changed and deleted (which asks first). Under the name, the row says how the **last alert** to that channel went: delivered, or failed with the reason in words — "the server answered HTTP 401", "no answer in time", "it could not be reached". **Add channel** opens the page of a new one:

| Field | Description |
| :--- | :--- |
| **Type** | **Push notifications**, **ntfy**, **Gotify** or **Webhook**. It cannot be changed once the channel exists: another kind is another channel, with its own address and token. |
| **Name** | Optional, up to 40 characters, to tell channels apart ("My phone"). |
| **URL** | The ntfy topic URL, the Gotify server URL, or your webhook endpoint. Not used by Push notifications. |
| **Token** | Optional. Bearer token for ntfy/webhook, or the app token for Gotify. Once saved it is never shown: the field holds dots, so you can tell one is there, and has no reveal option. Type a new token to replace it; empty the field to remove it. Not used by Push notifications. It belongs to the server it was typed for: with the address on another server or port, both **Save** and the test ask for it again, or for the field to be emptied. |
| **Outages and recoveries** | Whether the alerts about your monitored services go to this channel. On by default, and on for every channel that existed before this switch. |
| **Certificates about to expire** | Whether this channel is warned of a monitored service's certificate that is about to expire or has expired (see [Certificates](#certificates)). Off on a new channel. |
| **New versions of Lastboard** | Whether this channel is told when a new version is out (see [New versions](#new-versions)). Off by default and off for every channel that existed before; it is offered only to the administrator, the only account that can update the server. |

A new channel is on. The switch on its row turns it off, and while it is off nothing is sent to it.

**Send test**, at the top of the page, fires a test notification to that channel as the page holds it — before you save it, if you like — and says what came of it right there. The result also shows on the channel's row.

Below the list, in an **Alerts** card, are the settings every channel shares:

| Setting | Description |
| :--- | :--- |
| **Failures before an alert** | How many **consecutive** failed checks trigger a down alert: **1, 2, 3, or 5**. A higher value avoids alerts on brief blips. |
| **Alert messages** | The wording of the alerts (see [Language and wording](#language-and-wording-of-alerts)). The row says whether it is Lastboard's own or yours, and opens the four texts. |

An account that had one method set up before channels existed finds it as the first entry of its list when it updates, on or off as its alerts switch was, with its address and token: nothing to do. A backup from before channels is restored the same way, and a channel from before channels had these switches keeps carrying alerts and not new versions, and certificates only if the account had their warning on.

### What each method sends

- **ntfy** — a message to your topic, with the title and text of the alert (see [Language and wording](#language-and-wording-of-alerts)). Outages use a high priority and an alarm tag; recoveries use a normal priority and a check-mark tag; the notice of a new version uses a low priority and a package tag. A title that is not plain ASCII, such as a Japanese one, is sent as an RFC 2047 word, which ntfy decodes.
- **Gotify** — a titled message posted to your Gotify server (`/message`), with the app token sent in the `X-Gotify-Key` header so it never appears in a URL or in the logs of anything between Lastboard and Gotify. An alert goes with priority 5 and the notice of a new version with 3.
- **Webhook** — a JSON payload to your endpoint:
  ```json
  {
    "event": "alert",
    "service": "My Service",
    "status": "down",
    "title": "My Service is down",
    "message": "No response · Failed checks in a row: 2",
    "timestamp": "2026-01-01T12:00:00Z"
  }
  ```
  `event`, `service`, `status` and `timestamp` are the fields to build on: they do not change with the language. `event` is `alert` for an outage, a recovery or a [certificate warning](#certificates), and `update` for a new version; `status` is `down` or `up` for an outage or a recovery, `test` for what **Send test** sends, and `certificate_expiring` or `certificate_expired` for a certificate warning, which is not an outage. The notice of a new version has the same fields, with `service` set to `Lastboard`, `status` set to `update_available`, and two more, `version` (the release that is out) and `current_version` (the one that runs). `title` and `message` are text for people, written in the language of the account and, if it wrote its own, in its wording. If a token is set, it is sent as an `Authorization: Bearer …` header.
- **Push notifications** — a notification on the phones, tablets and computers you turn it on for, even when Lastboard is closed. An outage stays on the screen until you dismiss it; a recovery replaces the outage it ends. The notice of a new version is sent with low urgency, so a phone that is idle shows it when it is next picked up, and it replaces the notice of the version before it. See below.

### New versions

The administrator can be told when a new version of Lastboard is out, through any channel that has **New versions of Lastboard** on. Nothing is sent until a channel asks for it.

- **Once for each version, within the hour.** While some channel carries updates, Lastboard looks for a new version about 30 seconds after it starts and then every hour, so the notice arrives within the hour of the release being published. Each channel hears of each version once; the next one is told again. When no channel carries updates it does not ask the release server for this at all.
- **Only the administrator.** Other accounts cannot update the server, so the option is not offered to them and one sent is not kept.
- **Pre-releases only if you receive them.** An account that has **Beta channel** on (**Settings → About**) is told of betas as well; otherwise only stable releases.
- **Each channel is on its own.** One that did not take the notice is sent it again at the next look, and the ones that took it are not. One added later, or pointed somewhere else, is told of the version that is waiting. If no channel asked for it, nothing is sent and nothing is marked as told. When you switch a channel on for new versions and save it, Lastboard looks at once, so a version that is already waiting is told to that channel right away, without waiting for the hour.
- **Docker installs too:** the notice says there is a new version, and the way to get it there is to pull the new image (see [Updating](../getting-started/updating.md)).

A channel that carries new versions says so on its row, under the last delivery, so you can tell at a glance which ones do. The notice says which version is out, which one you run and where to update, in the language of the account. **Send test** sends a test alert, not this notice. Its result is shown on a line of its own on the channel's row, apart from that of the last alert.

### When an alert is sent

An alert counts as given **only once the channel takes it**, and Lastboard keeps what each channel has been told. That gives these rules:

- **An outage** goes out when a service has failed as many checks in a row as **Failures before an alert** says, also when it was already down the first time it was checked: a service you have just added, or monitoring you have just turned on.
- **A channel that does not take it** is sent it again on the next check at least five minutes after the last try (with a longer check interval, on every check), for as long as the service stays down. Its line in **Notifications** says its last alert failed. Each channel is on its own: the ones that took it are not sent it again.
- **A restart** repeats nothing and loses nothing: what was told is kept, and what was not is sent once the failures add up again.
- **A channel turned on while a service is down** is told of that outage.
- **A recovery** goes to the channels that were told of the outage, and says how long it lasted (in seconds when it was under a minute), up to the check that found the service back (after a restart, the first check since then); it is sent again too if the channel does not take it. A service that comes back before its outage could be delivered to a channel sends that channel neither: the outage is still in the history.
- **What a channel was told is about one address and one destination.** If you point the bookmark at another address, or the channel somewhere else, while the service is down, no recovery is sent about the old one: the channel hears of how things are now.
- **A channel turned off before the service comes back** is not sent the recovery later, and the next outage reaches it as a new one once it is back on.
- **A bookmark whose check you turn off and on again within a day** is still told of the recovery, without how long the outage lasted. After a day its outage is forgotten.
- **An account taken out of 24/7 monitoring** (or one that loses permission to monitor) forgets its outages at once: watched again, it is told of what is down then, not of a recovery weeks later.

### Muting a service

When you are working on a service you do not want to be told it is down. In the service's side panel, the **Mute alerts** button at the start of the footer slides out when the pointer comes to the footer (on a touch screen it is always there) and offers **1, 5 or 10 minutes**, **Custom…** (a number of minutes, up to a week) or **Until I turn them back on**.

- **Only alerts are held back.** Checks and history go on as before, so the outage is in the history and the chart.
- **It covers everything said about that service:** its outages, its recoveries and its [certificate warnings](#certificates).
- **When a mute with an end is over**, a service that is still down is told of then, as any outage is; one that came back in the meantime is told of nothing, neither the outage nor the recovery. A certificate warning that still applies goes out then too.
- **A recovery during the mute is not sent**, and the next outage reaches your channels as a new one.
- A muted service wears a bell on its card and its row, and its panel says until when. **Turn alerts back on** ends the mute at once.
- A mute is kept by the server, so a restart does not end it, and it goes with the bookmark if you delete it. It takes the same permission as clearing the history, and each account mutes only its own services.

**Lastboard cannot tell you that it is down itself**, or that its machine or its network is. If that matters, have something outside that machine ask for `/api/health`, which answers without signing in.

### Language and wording of alerts

Every method says the same thing, and says it in **the language of the account that owns the service** (the one it chose under **Personalization → Language**), in all twenty languages Lastboard speaks. An outage names what failed and why — "No response", or the HTTP status the check got back — and how many checks in a row failed; a recovery says how long the service was down.

You can write the wording yourself. **Alert messages**, in the **Alerts** card of **Settings → Notifications**, opens a page with a box for the title and the text of an outage and of a recovery. Each one that you leave empty keeps the translated default, which the box shows as its placeholder, and **Use the default texts** empties all four. What you write is used as you write it, in whatever language you choose, with these markers filled in:

| Marker | Replaced by |
| :--- | :--- |
| `{service}` | The name of the service. |
| `{count}` | How many checks in a row failed (outage). |
| `{reason}` | "No response" or the HTTP status the check got back (outage). |
| `{duration}` | How long the service was down (recovery). |

A text is at most 200 characters, and a marker that is not in the table stays as you wrote it. **Send test** on a channel's page uses your wording, in your language, with the word "Test" in front so it cannot be taken for a real outage. Each account has its own, and they are part of a backup.

### Push notifications

Push notifications reach a device while no Lastboard tab is open, which none of the other methods do on their own: ntfy and Gotify need their own app, and a webhook needs something on the other end. It is **off until you choose it**, and nothing is asked of your browser until you press the button.

1. In **Settings → Monitoring**, turn on **24/7 monitoring**. In **Settings → Notifications**, press **Add channel**, choose **Push notifications** and save: its page opens.
2. On each device you want alerted, open Lastboard, go to **Settings → Notifications**, open the push channel and press **Enable** beside **This device**. The browser asks permission to show notifications; allow it. This has to be done on the device itself, from a tap, because a browser will not let a page grant that for another.
3. On the same page, press **Send test**. A notification should arrive on every device you enabled.

For the rule of [When an alert is sent](#when-an-alert-is-sent), push is one channel: an alert counts as given once **at least one** of your devices takes it, and a device that could not be reached then is not sent it again.

Your enabled devices are listed under **Your devices** with the last time something was delivered to each. **Remove** takes one off the list, and **Disable** on the current device also tells the browser to let go of it. Each account has its own devices: alerts for the services on your boards go to your devices, and nobody else can see or remove them. An account can have up to 20.

**Where it works**

| Device | What it needs |
| :--- | :--- |
| Android — Chrome, Edge, Firefox, Samsung Internet | Nothing more. Installing Lastboard as an app is optional. |
| Windows, macOS, Linux — Chrome, Edge, Firefox | Nothing more, but the browser has to be running (minimized, or in the tray, is fine). |
| macOS — Safari | macOS 13 or later. |
| **iPhone and iPad** | iOS or iPadOS 16.4 or later, and Lastboard **added to the Home Screen** (Share → Add to Home Screen) and opened from there. In a Safari tab the browser offers no push at all, so the page says to install first. |

Two requirements apply everywhere. The page must be served over **HTTPS** (or be `localhost`): browsers do not allow notifications, or the service worker that receives them, on a plain `http://` address. And the device needs internet access to its browser maker's push service even if Lastboard itself is only on your network.

**If alerts reach an Android phone late.** Every push is sent with the highest urgency, which is what makes Android deliver it at once even when the phone is idle. What can still hold it back is the phone's own battery saving: in **Settings → Apps → your browser → Battery**, choose **Unrestricted** (or **Not optimized**), and do not let Android pause or remove the browser's permissions for apps you do not use. The wait before an outage is *noticed* is the check interval above, which is separate.

**How it gets there, and what that means for privacy.** Lastboard does not deliver these itself. When a browser subscribes, its maker's push service (Google for Chrome, Chromium-based browsers and Android; Apple for Safari and the iPhone and iPad Home Screen apps; Mozilla for Firefox; Microsoft for Edge) gives it an address, and Lastboard sends each notification there. The message is **encrypted for that one browser** ([RFC 8291](https://www.rfc-editor.org/rfc/rfc8291)) and signed by your instance ([VAPID, RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)), so the push service carries it without being able to read it. What it can see is that your instance notified a device, and when. If that is more than you want to share, use ntfy or Gotify instead, which you can host yourself. Lastboard only ever sends to addresses on those push services' own domains. See [Security](../security/overview.md#push-notifications).

Subscriptions are stored on the server, in your database, and stay out of backups and exports: restoring onto another instance means each device presses **Enable** again. The method itself (Push notifications) is part of a backup, so a restored instance keeps asking for it.

A device that dropped off the list — the push service reported it gone — is added back the next time Lastboard opens on it, as long as that browser still holds its subscription and the permission. A device you **Remove** stays off until somebody presses **Enable** on it again, and so does one where you log out: **Logout** ends the notifications of that browser.

> Alerts are driven by the server-side scheduler, so they require **24/7 monitoring**. With it off, nothing is running to notice an outage.
