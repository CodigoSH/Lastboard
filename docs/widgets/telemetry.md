# Telemetry Widget

The Telemetry widget shows how hard the machine running Lastboard is working right now. It is listed as **Server Health** in the widget picker.

## Description

The figures of a server — CPU, RAM, temperature and more — with the last hour as a chart. By default it is the server Lastboard itself is installed on, with no agent, no exporter and no configuration. Set a **Source** and it is another server instead — see [Reading another server](#reading-another-server).

![Telemetry Widget](../assets/w-telemetry.png)

## Views

Choose the view in the **Personalize** tab. A widget nobody chose one for shows the **Panel**.

| View | What it shows |
| :--- | :--- |
| **Panel** | The figures in a row, each with its last hour as a small line, over a chart of the last hour with a line for each of CPU, RAM and TEMP you show. It also takes the load, the network and, beside the chart, the list of programs. |
| **Rings** | CPU, RAM and the disk as rings, with the temperature, the network and the load under them when there is room. |
| **Cores** | Each processor core as a bar, with the total use and the load of the last 1, 5 and 15 minutes. |
| **Disks** | Each disk with how full it is: the space used, the size and the share. Two, four or eight of them, as the height allows. |
| **Network** | What comes in and what goes out now, over the last hour of both, with the highest of the hour. |

- **One row high**, every view is a row of the figures.
- **Cores**, **Disks** and **Network** need a source that gives them: **This server**, **Glances** or **Netdata**. With **Custom JSON** you can choose the Panel and the Rings.
- **Disks** on this server lists each local file system once, the root first: network shares and the system's own mounts are left out. Where each one is mounted and its device are shown to administrators; other accounts see them numbered.
- Each reading keeps its color in every view: CPU takes the **Main color**, RAM and what goes out take the **Second chart color**.
- Pointing at a chart, or moving along it with the arrow keys, says the time and each value.
- Turn **Last hour** off and the Panel draws neither its chart nor the small lines.

## How the views are drawn

Each view draws its figures and its chart in its own way. In the **Personalize** tab you can change it, under [Display](personalize.md#display):

| View | Figures | Its own |
| :--- | :--- | :--- |
| **Panel**, and one row high | Mini chart, number, bar, ring, gauge | Mini chart |
| **Rings** | Gauge, ring, number, bar, mini chart | Gauge |
| **Cores** and **Disks** | Bar, ring, gauge, number | Bar |
| **Network** | Number, mini chart | Number |

The chart of the **Panel** and of **Network** can be lines, an area, bars, steps, dots or a heat map. It comes smooth and with its red line; both can be turned off, and the highest and lowest reading can be marked.

## What the widget shows

How much of it you see depends on the size you give the widget:

| Size | What the Panel shows |
| :--- | :--- |
| **One row** | The figures, one for each column, their small line and the foot |
| **Two rows** | The figures, the chart and the foot |
| **Four columns by three rows, or more** | The same, with the programs that use the processor most beside the chart, if you turn them on |

The figures come in this order, and the ones there is no column for are left out:

| Figure | Meaning |
| :--- | :--- |
| **CPU** | Processor use, as a percentage. |
| **RAM** | Memory in use, as a percentage of the total. |
| **TEMP** | The server's temperature reading. |
| **Disk** | How full the disk is. On this server, the one that holds Lastboard's data. |
| **Load** | The load average of the last minute, as the system gives it. |
| **Network** ↓ ↑ | What comes in and what goes out, each second, through the server's connection to the network. |

A figure turns amber and then red as the value climbs: from **60%** and **80%** for CPU and RAM, from **75%** and **90%** for the disk. The temperature changes color from **50 °C** and **70 °C**. You can move each of them in the **Personalize** tab, under [Warnings](personalize.md#warnings).

- **The chart** of the Panel is the last hour of the CPU, RAM and TEMP you show, one reading a minute. Point at it, or move along it with the arrow keys, to read a value. It is kept in memory, so it starts again when Lastboard restarts. A minute in which the server did not answer is a gap in the line.
- **Most CPU use** adds up the processes of each program and gives their share of the whole machine. It is off until you turn it on, and the Panel shows it. This server's list is only for the administrator.
- **The foot** names the server and says how often it is read or, for a server with a page of its own, has an **Open** link. Turn off **Show the footer** to give its room to the rest; a server that does not answer is still said.

## Configuration Options

| Option | Default | Description |
| :--- | :--- | :--- |
| **Source** | This server | Where the numbers come from: **This server**, **Glances**, **Netdata** or **Custom JSON**. |
| **Refresh Rate** | 5s | How often the widget redraws, or asks the other server when it reads one: **5s, 10s, 30s or 1m**. A widget saved earlier with 1s or 2s now runs at 5s. |

In **What to show** you choose the figures, the chart, the list of programs and the foot. From where each figure turns amber and red is in **Personalize**, under [Warnings](personalize.md#warnings). Of CPU, RAM and TEMP at least one has to stay on — the last one you try to switch off comes back. Network and the list of programs start off.

The **Personalize** tab is [how the widget looks](personalize.md). The **General** tab begins with the **Title** — a name shown on the tile's top border, like the one a section wears (leave it empty for none).

## Reading another server

Pick **Glances**, **Netdata** or **Custom JSON** as the **Source** and enter the server's address. Lastboard asks that server from its own side, so the other server has to be reachable from the machine Lastboard runs on, not from your browser.

| Source | What it reads | Notes |
| :--- | :--- | :--- |
| **Glances** | Glances 4, or 3 when 4 is not there | Enter the address of the Glances web server, for example `http://192.168.1.20:61208`. If Glances runs with a password, fill in **Username** (empty means `glances`, Glances' own default) and **Password**. |
| **Netdata** | Netdata 1 and 2 | Enter the address of the agent, for example `http://192.168.1.20:19999`. |
| **Custom JSON** | Any URL that returns JSON | You say where each number sits, such as `cpu.percent` or `sensors[0].temp`. For RAM give either the percentage, or the used and the total (in the same unit). An optional **Header name** and **Header value** carry an API key. |

![Server Health settings pointed at a Glances server](../assets/w-telemetry-conf.png)

What each source gives beyond CPU, RAM and temperature:

| | Disk | Load | Network | Uptime | Most CPU use |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **This server** | yes | yes | yes | yes | yes |
| **Glances** | yes | yes | yes | yes | Glances 4 |
| **Netdata** | yes | yes | yes | yes | no |
| **Custom JSON** | no | no | no | no | no |

When Lastboard runs in a container, **This server** gives neither its network, its name nor its programs: from inside, a container only sees its own.

**Test connection** tries what is on the form, without saving: it tells you whether the server answered, which API version it speaks, and which of the metrics you chose it does not report.

- **A metric the server does not report** — the usual case is temperature on a virtual machine or a server without sensors — shows a **dash**, and hovering it says why. It is not shown as 0. Disk, load and network are simply left out when the server does not give them.
- **Temperature** is the processor's package reading. Disks, batteries, ACPI zones and Wi-Fi cards are ignored, so an NVMe drive never stands for the CPU.
- **A server that cannot be reached** shows dashes, and the foot says why. One lost reading keeps the last numbers; the second in a row takes them away, so a hiccup does not make the widget flash. Wrong or missing credentials do it at once.
- **Clicking the widget** opens the server's own page in a new tab — the address you entered for Glances and Netdata, and the optional **Page to open on click** for Custom JSON. Nothing opens while you are editing the board, and only `http` and `https` addresses are followed.
- **The password is a secret.** It is stored on the Lastboard server apart from the widget, shown as dots, never sent back to your browser and left out of a dashboard export. A full [backup](../using/import-export.md) does carry it, so give the backup a password if it will leave your server. Type a new one to replace it, or empty the box to remove it. Your browser only names the widget; the address and password are read on the server.
- **It stays with its server.** A saved password or header value is only sent to the server it was typed for. If you change the address to another server or port, **Test connection** and **Save** ask you to type it again (or empty the box); another path on the same server, or moving from `http` to `https` on port 443 of the same host, keeps it.
- **The chart of another server** is read by Lastboard once a minute, also while nobody has the board open, for as long as a widget of two rows or more shows it. Turn **Last hour** off and it is only read while you look.
- Several widgets, or several open tabs, pointing at the same server share one reading for a few seconds instead of asking it each time.

## Notes

- The numbers of **This server** are measured once a second and pushed to every open Lastboard tab. When nobody has Lastboard open, only the chart's reading of each minute is taken. The **Refresh Rate** setting decides how often the widget redraws with what arrives.
- Nothing is written to disk: the last hour is all the widget remembers. For a history of your services over time, see [Monitoring & Uptime](../monitoring/overview.md).
- Readings are read from the Linux kernel.
- Temperature needs a thermal sensor the server can read. Where there is none — which includes most virtual machines and LXC containers — there is a dash, and hovering it says **No temperature sensor**. CPU and RAM are read all the same.
- The numbers of **This server** arrive over a WebSocket. When the browser cannot open it, every figure shows a dash, and hovering says there is **no connection to the server for live data**. Behind a proxy that is nearly always the proxy: see [The telemetry widget shows only dashes](../help/troubleshooting.md#the-telemetry-widget-shows-only-dashes).
- The temperature unit follows **Measurement Units** in your preferences: °C or °F.
