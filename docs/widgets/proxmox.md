# Proxmox Widget

The Proxmox widget puts the machine underneath your services on the dashboard itself: how hard the node is working, and which of the things it runs need attention.

![Proxmox Widget](../assets/w-proxmox.png)

## Description

What this adds over the [Docker widget](docker.md) is the health of the node. Docker can tell you a container stopped; only this can tell you the machine it lived on is at 90% memory.

How much of it you see depends on the size you give the widget:

| Size | What it shows |
| :--- | :--- |
| **One row** | Figures: CPU, memory and how many machines are running, and the disk if it fits |
| **Two rows** | The figures, a row for each machine and the foot, with a **Start** button from three columns |
| **Four columns by three rows, or more** | The same, with every button in the foot |
| **Five columns by three rows, or more** | The nodes, one by one, beside the machines, in place of the figures |

The figures are those of the node under most pressure, each with a bar that turns amber from 60% and red from 90%, or from where you say in [Warnings](personalize.md#warnings). With several nodes, rest the pointer on a figure to read which one it is.

Each row is a machine, reading from left to right:

- the **icon** you chose for it on the page, or else that of the bookmark it serves — [matched by name](../proxmox/overview.md#how-a-machine-is-tied-to-a-bookmark) or chosen by hand — or the board's own fallback
- its type and id (`ct 106`, `vm 105`), where there is room, and its **name**
- its **CPU**, the **memory** it uses and how full its **disk** is, as many as fit, or *stopped*

A running machine has a green icon frame, a stopped one is gray. A machine that is stopped **and** serves a bookmark is an outage, and is red. A stopped machine nobody linked stays gray: turning things off is a normal thing to do, and a tile that shouts about it is a tile you learn to ignore.

A virtual machine reports the size of its disk only when it runs the guest agent; one that does not say has no disk figure rather than a zero. Containers always report it.

The foot says what is wrong: a hypervisor that could not be read, and why, or which machine is stopped. Otherwise it counts how many are running — *Running: 23/26*. **Open** leads to the full [Proxmox page](../proxmox/overview.md).

> **Requires a connection.** The widget reads whatever hosts are configured in **Settings → Proxmox**; without one it says so. See [Proxmox](../proxmox/overview.md) for the token and the four commands that create it.

**With several hypervisors connected it draws from all of them**, in one list ordered by what needs saying. A tile that showed only the first would go quiet about the machine that actually went down, which is the one thing it is on the board to say.

## Views

The list can also be drawn **With bars**, the memory of each machine as a bar in its row, or as a **Grid**, a cell each. In the grid, starting and stopping are in the foot. Choose under **View**, in the [Personalize](personalize.md#views) tab; only what the tile can show at its size is offered.

## Starting, shutting down and restarting

The buttons appear only for an account allowed to control Proxmox, and only for the machines whose token may do it (`VM.PowerMgmt`, see [Proxmox](../proxmox/overview.md#read-only-if-you-prefer)). **Start** and **Shut down** are in the foot; **Restart** is off until you turn it on in the settings. A button acts on the only machine it can act on, or opens a list when there are several, and always asks first. Shutting down and restarting are the graceful ones: the machine's own system is asked to do it, and nothing is cut off.

## Opening the page

Click a row and that machine's side panel opens over your board, where its tasks and its buttons are; the board stays where it is. Close it with the **×**, by clicking outside it, with **Esc** or with the browser's Back button. **Open** opens the Proxmox page on the **Machines** tab. The page also has its own address, `/?view=proxmox`, to open it in a new tab or keep it as a bookmark; while it is open, the address follows the tab you are on.

## Why it is a list you scroll

A real host has more machines than a tile has room — measured on one with twenty-nine on a single node — so the list scrolls inside the tile. The order is by how much each one needs saying, and anything that needs attention is at the top where it can be seen — until you [arrange the machines yourself](#choosing-and-arranging-the-machines), which puts them in the order you chose.

## Configuration

![Proxmox widget configuration](../assets/w-p-proxmox.png)

| Option | Default | Description |
| --- | --- | --- |
| Title | None | A name shown on the tile's top border. A widget that had no title keeps the name it showed: "Proxmox" |
| Machines | All | Which machines are on the tile, in what order, and what each is called there. See [below](#choosing-and-arranging-the-machines) |
| Show new machines automatically | On | Whether a machine that appears after you saved is shown straight away |
| Refresh | 30s | How often the widget asks the server for fresh data |

The **What to show** tab has the rest. Everything is on until you turn it off, except **Restart**:

| Option | Description |
| --- | --- |
| CPU, RAM, Disk | The figures of the busiest node |
| Running | How many machines are running |
| Nodes | The column of nodes of a wide widget |
| Machines | The list. Without it the widget is only figures |
| CPU, RAM and disk on each row | The readings of each machine |
| Stopped or failing ones first | Off once you arrange the machines, unless you turn it on as well |
| Start and stop | The **Start** and **Shut down** buttons |
| Restart | The **Restart** button. **Off by default** |
| Show the footer | Turn it off to give its room to the rest. Its buttons and **Open** go with it. A hypervisor that cannot be read is still said |
| What is stopped or failing | The notice about stopped machines in the foot. A hypervisor that cannot be read is always said |
| Show the link to the page | The link in the foot. Clicking a row still opens the page |

A widget set up in an earlier version keeps the readings it had.

## Choosing and arranging the machines

The list of machines in the settings works the same way as the one in the [Docker widget](docker.md). With more than one hypervisor connected the screen splits in two, hypervisors on the left and the selected one's machines on the right, with a search box for long lists. For each machine you can:

- **Show or hide it** with the checkbox. Unchecked machines stay off the tile; the page still lists all of them.
- **Rename it**, if the name the hypervisor gives it isn't what you want to read on your board. The new name is only the tile's: the page keeps the real one.
- **Arrange it.** Each row has a grip on its left: drag the row by it, or focus the grip and use the up and down arrow keys. The order is kept for each hypervisor, so you arrange each one's list on its own. A machine the order doesn't know yet — a new one — goes after the others.

Until you arrange something, the tile keeps putting what needs attention first. Once you have, your order is the order: the tile shows the machines as you placed them. Hiding or renaming a machine does not count as arranging.

### New machines

By default a machine that appears on a hypervisor is shown straight away, and you hide the ones you don't want. If you only want a few on the tile, turn **Show new machines automatically** off: from then on a new machine stays hidden until you tick it in the settings. Turning it off keeps what is on the tile now; only machines that appear afterwards are held back. Do it while every hypervisor is answering: one that is down can't be listed, so its machines are not kept.

### What the settings follow

What you set on a machine — hidden, a name, its place in the order — is kept under the machine's **ID** on its hypervisor, not under the node it runs on, so moving a machine to another node of the cluster does not undo it. A restored machine that Proxmox gives a new ID is a new machine to the tile.

## Sizing

Its default size is 3x2. The narrower the widget, the fewer readings each row has, so the name stays readable; see [what each size shows](#description).
