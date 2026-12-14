# Docker Widget

The Docker widget — listed as **Docker / Podman** in the widget picker — provides live monitoring of your Docker and Podman containers directly from Lastboard.

## Description

This widget lists your containers, shows how each one is doing and reads its CPU and memory live. An account allowed to control Docker can also start, stop and restart them from here.

![Docker Widget](../assets/w-docker.png)

Connecting a host, the Lastboard Agent, who can use which kind of host and the Docker page are in the [Docker guide](../docker/overview.md); this page is about the widget itself.

## What the widget shows

How much of it you see depends on the size you give the widget:

| Size | What it shows |
| :--- | :--- |
| **One row** | Figures: how many are running, CPU and memory |
| **Two rows** | The figures, a row for each container and the foot, with a **Start** button from three columns |
| **Four columns by three rows, or more** | The same, with the buttons of each container on its own row |

- **The figures.** *Running* counts the containers shown. *CPU* is the share of the host's processor that they use; with several hosts it speaks for the busiest one, and it appears once a host has said how big it is. *RAM* is the memory they use together.
- **A row for each container**: its icon, its name, its CPU and the memory it uses. With more than one host, its host follows the name. CPU is what Docker reports, where 100 % is one whole core. A container that is not running says its state instead. On a narrow widget there is room for one reading, or none.
- **The foot** says what is wrong: a host that does not answer, a container that fails, or which one is stopped and since when. Otherwise it counts how many are running. **Open** leads to the page.

The icon is the one you chose for the container on the Docker page, or else the icon of the bookmark that serves it. A container with neither wears the board's own default.

Rows are colored by what needs saying: a container that fails its health check, ended with an error, or uses almost all its memory is red; a restarting or paused one is amber. A container that a bookmark of yours depends on and that is stopped is an outage, and is red; one nobody depends on is gray, because turning things off is a normal thing to do. What is stopped or failing comes first, until you [arrange the list yourself](#arranging-the-list).

### Views

The list can also be drawn **With bars**, the memory of each container as a bar in its row, or as a **Grid**, a cell each. In the grid, starting and stopping are in the foot. Choose under **View**, in the [Personalize](personalize.md#views) tab; only what the tile can show at its size is offered.

### Opening the page

Click a row and that container's side panel opens over your board, with its details, logs and — for an account allowed to — the start, restart and stop buttons; the board stays where it is. Close it with the **×**, by clicking outside it, with **Esc** or with the browser's Back button. **Open** opens the Docker page on the **Containers** tab.

### Starting, stopping and restarting

The buttons appear only for an account allowed to control Docker: the administrator on any host, a member on their own agents. Starting is done at once; stopping and restarting ask first. In a widget of four columns by three rows or more they are on each row. In a smaller one only **Start** is in the foot: it starts the stopped container, or opens a list when there are several. The agent that answers for its own host cannot be stopped from here.

![Docker widget configuration](../assets/w-p-docker.png)

## Widget Configuration

Everything the widget shows is set from its configuration screen: enter the dashboard's edit mode and open the widget's settings.

### Hosts

The hosts of your account are listed with a **Show** box each. Leave them all ticked and the widget shows every host, including the ones you add later; untick one to leave it out of this widget. To add, change or remove a host, go to Settings → Docker / Podman (see [Docker hosts](../docker/overview.md#docker-hosts)).

### Containers

Each host's containers are listed with a search box for long lists. For each one you can:

- **Show or hide it** with the checkbox. Unchecked containers stay out of the widget.
- **Rename it**, if the container name isn't what you want to read on your dashboard. The name is the widget's own; the Docker page keeps showing the container's.

Hosts that don't answer say so in their own section, and their containers keep whatever you had already set for them.

**The widget shows what you ticked, from every host at once** — it is one list of the containers you care about, not one host at a time.

### What to show

The **What to show** tab has a box for each part. Everything is on until you turn it off, except the two marked:

| Option | Description |
| --- | --- |
| Running, CPU, RAM | The figures at the top |
| Images | How many images there are on your hosts. **Off by default**: a host can take a while to count them, so it is asked at most every half hour |
| Containers | The list. Without it the widget is only figures |
| CPU and RAM on each row | The readings of each container |
| Stopped or failing ones first | Off once you arrange the list, unless you turn it on as well |
| Start and stop, Restart | The buttons |
| View logs | A button on each row that opens the container's logs. **Off by default** |
| Show the footer | Turn it off to give its room to the rest. **Start** and **Open** go with it; the buttons on each row stay. A host that does not answer is still said |
| What is stopped or failing | The notice in the foot |
| Show the link to the page | The link in the foot. Clicking a row still opens the page |

With every reading off, the widget stops asking the hosts for them. A widget set up in an earlier version keeps the readings it had.

### When a host stops answering

Its containers don't disappear from the widget. They stay where they are, gray, and each one says the host isn't responding; the foot names the host — so you can see at a glance which services you've lost and which are fine.

A host that was already down when the dashboard loaded listed nothing, so there are no rows of its to gray out. That one gets a single line naming it and saying it doesn't answer.

### Opening a container's service

The widget doesn't link to a container's web interface any more: a click opens the page. The page does: its side panel has an **Open bookmark** button when a bookmark of yours serves the container, and **Open service** when only the container says where it answers. Lastboard works that address out in this order:

1. **A label on the container.** `lastboard.url` is read first, then `homepage.href` — so a container already labeled for another dashboard works here without changes, and you can override it with ours. Only `http://` and `https://` addresses are used.
2. **The first published port**, combined with the host's address. For a local host that's whatever address you're using to read the dashboard; for a remote one it's that host's own address.

A container that publishes no port and carries no label has no such button.

Example of labeling a container so it advertises its own address:

```yaml
services:
  jellyfin:
    image: jellyfin/jellyfin
    labels:
      lastboard.url: https://jellyfin.example.home
```

An address you typed for a container in an earlier version is kept in the widget's settings but is no longer used: add a bookmark for it, or the label above.

### Arranging the list

Each container in the settings has a grip on its left. Drag a row by it to put the container where you want it, or focus the grip and use the up and down arrow keys. The widget shows the containers in that order. The order is kept for each host, so with several hosts you arrange each one's list on its own. A container the order doesn't know yet — a new one — goes after the others until you place it.

### New containers

By default a container that appears on a host is shown straight away, and you hide the ones you don't want. If you only want a few on the widget, turn **Show new containers automatically** off: from then on a new container stays hidden until you tick it in the settings. Turning it off keeps what is on the widget now; only containers that appear afterwards are held back. Do it while all your hosts are answering: a host that is down can't be listed, so its containers are not kept.

### Updating a container

What you set on a container — hidden, a name — is kept under the container's **name** on its host, not its ID. Updating a container recreates it with a new ID, and the settings follow it. (Settings saved by an earlier version were kept by ID and are read as they were until you next save the widget's settings; a container recreated before that one save had already lost them, and has to be hidden once more.)

### Title and refresh

The title is the name on the tile's top border, the same as on every widget; leave it empty for none. A widget that had no title keeps the name it showed, "Docker". You can also choose how often the container list is refreshed (30 seconds to 10 minutes). Resource usage for running containers updates every few seconds regardless of this setting.
