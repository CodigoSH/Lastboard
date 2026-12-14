# Monitoring Widget

The Monitoring widget puts the status page on your dashboard: which of your services are up, how they have behaved over the last 24 hours, and how long the last check took.

![Monitoring Widget](../assets/w-monitor.png)

## Description

It reads the same data as the full [Monitoring & Uptime](../monitoring/overview.md) page, so it shows a service as soon as that service is being monitored — you don't configure anything twice.

How much of it you see depends on the size you give the widget:

| Size | What it shows |
| :--- | :--- |
| **One row** | Figures: how many are online, how many are down, and the averages that fit |
| **Two rows** | The counts, a row for each service and the foot |
| **Four columns by three rows, or more** | The same list under larger figures |

Each service has the **icon** and the **name** of its bookmark (change them on the bookmark and they change here), its **latest checks**, oldest on the left, and the **latency** of the last one. From four columns there is also its **uptime** over the last 24 hours: amber under 99% and red under 95%. A widget two columns wide leaves the checks out, so the names stay readable.

A service that is down has its icon framed in red and comes first; one that has not been checked yet is gray and has no figures. While something is down the foot says which service and since when (the latest one, if there are several); otherwise it counts how many are online — *Online: 5/6*. **Open** in the foot leads to the status page. With that link turned off, the foot appears only while there is something to warn about.

If the widget cannot be refreshed it keeps the last reading, and the foot says how old it is.

Clicking a row opens that service's side panel over your board — the same panel as when you choose it on the status page, with its outages, checks and latency chart — and the board stays where it is. Close it with the **×**, by clicking outside it, with **Esc** or with the browser's Back button. **Open** opens the status page on the **Services** tab.

> **Requires monitoring to be on.** The widget lists services that are already being monitored. Enable 24/7 monitoring and give the bookmarks you care about a **Status Position** other than Off — see [Monitoring & Uptime](../monitoring/overview.md).

## Views

Besides the **List**, the widget can be a **Grid**, a cell for each service, red when it is down, or show **Latency**, how long each of the last checks took, drawn as a line with a red mark where one got no answer. Choose under **View**, in the [Personalize](personalize.md#views) tab; only what the tile can show at its size is offered.

## Choosing which services to show

By default every monitored service is shown, including ones you add later. Untick the ones you don't want in the widget's configuration.

![Monitoring widget configuration](../assets/w-p-monitor.png)

Each service has a grip on its left. Drag a row by it to put the service where you want it on the widget, or focus the grip and use the up and down arrow keys. The order is kept apart from the selection, so arranging a list you left fully ticked does not stop it taking new services: one that appears later is shown after the ones you arranged.

Leaving them all ticked is not the same as ticking them one by one: the widget stores "show everything", so new services appear on their own. If you pick a subset and later stop monitoring one of them, it simply drops out of the list.

## Configuration Options

| Option | Default | Description |
| --- | --- | --- |
| Title | None | A name shown on the tile's top border. Leave it empty for none. A widget that had no title keeps the name it showed: "Monitoring", or its name in your language |
| Services to show | All | Which monitored services appear in the widget, and in what order |
| Refresh | 1 min | How often the widget asks the server for fresh data |

The **What to show** tab has the rest. Everything is on until you turn it off:

| Option | Description |
| --- | --- |
| Online and down | How many services answer and how many do not |
| Availability · 24 h | The average over the last 24 hours of the services shown |
| Average latency | The average of their last checks |
| Services | The list. Without it the widget is only figures |
| Latest checks | The strip of checks of each service |
| Latency | The latency of each service |
| Availability | The uptime of each service, from four columns |
| The ones down first | Puts what is down at the top; the rest keep the order you gave them |
| Show the footer | Turn it off to give its room to the rest. What is down is still red and first, and a list that could not be refreshed is still said |
| Outage in progress | Which service is down and since when, in the foot |
| Show the link to the page | The link in the foot |
