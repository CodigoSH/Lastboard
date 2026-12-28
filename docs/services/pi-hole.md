# Pi-hole

The [Service widget](../widgets/service.md) for Pi-hole shows what your network asks for and how much of it is blocked, how the lists and the server are, and lets you pause the blocking or update the lists from the board.

![Pi-hole widget](../assets/w-pihole.png)

It needs **Pi-hole 6** or later. Version 5 had another API and is not read.

## Connecting

| Field | What to type |
| :--- | :--- |
| **Address** | Where Pi-hole's web interface answers, such as `http://192.168.1.2`. With or without `/admin` at the end |
| **App password** | One made for Lastboard, as below. The password you sign in to Pi-hole with works too, if you do not use two-factor authentication. Leave it empty if your Pi-hole has none |

To make an app password:

1. In Pi-hole, open **Settings → Web interface / API** and switch the page from *Basic* to *Expert*, at the top.
2. Press **Configure app password**, copy the password it shows, and then confirm it there. It is shown only once.
3. Paste it in Lastboard, and press **Test**: it answers *Connected: Pi-hole* and its version.

An app password is the better choice: it works with two-factor authentication, it cannot change Pi-hole's settings, and you can replace it without changing your own. Pi-hole has one at a time: making another one replaces it.

## The views

A Pi-hole has too much to say for one tile. **View**, at the top of *What to show*, chooses what this one is about; add the widget again for the other.

### Summary

The figures are Pi-hole's own, of the last 24 hours.

| Block | Shown by default | What it is |
| :--- | :--- | :--- |
| **Queries**, **Blocked**, **% blocked** | Yes | How many there were, how many were blocked, and their share |
| **In the lists** | Yes | How many domains the lists have |
| **Devices** | Yes | How many asked for something |
| **From cache** | Yes | The share answered without asking another server |
| **Activity chart** | Yes | Queries and blocked, hour by hour; the last bar is the hour under way |
| **Most blocked**, **Busiest clients** | Yes | Lists of domains and of devices, with their counts |
| **Clients with most blocks**, **Most queried**, **Upstream DNS (responses)** | No | Whose queries are blocked most, the domains asked for most, and who answers |
| **Rows per list** | 5 | 5 or 10 rows in each list |

If Pi-hole's own privacy level hides the domains or the devices, those lists are left out and the footer says *Pi-hole hides the names*.

### Lists and server

![Pi-hole widget on its Lists and server view](../assets/w-pihole-server.png)

| Block | Shown by default | What it is |
| :--- | :--- | :--- |
| **Domains** | Yes | How many the lists have |
| **Updated** | Yes | How long ago the lists were updated |
| **CPU**, **Memory** | Yes | How busy the machine Pi-hole is on is. The processor has a dash until Pi-hole has a good measure of it |
| **Temperature** | No | The processor's, if the machine has a sensor, in the unit set in Pi-hole |
| **Warnings and new versions** | Yes | A new version, and what Pi-hole's diagnosis page lists, such as a device that asks for too much |
| **Blocklists** | Yes | Each one with its domains, or *failed*, *pending* (not downloaded yet) or *off*. What failed comes first. The lists that allow are after them |

A list goes by the comment it has in Pi-hole and, without one, by whose it is and its file.

## The footer

It says *Protection on*, *Protection paused* (with when it comes back, if it does), *DNS server stopped* or that the state of the blocking is not known. Version and **Open →** are optional, as on every service.

## What it can do

**Pause.** The button opens a menu: 30 seconds, 1 minute, 10 minutes, 1 hour, 8 hours, 24 hours, or *until I turn it back on*. It asks before pausing, saying when the blocking comes back on its own. While it is paused the button becomes **Turn back on**. It is on both views.

**Update lists.** On *Lists and server*. Pi-hole downloads its lists again, which can take from a few seconds to some minutes; a long update goes on in Pi-hole after the tile stops waiting for it, and *Updated* changes when it ends.

Each one can be hidden in **What to show → Actions**. Buttons are shown only to accounts that may control services (see [The buttons](../widgets/service.md#the-buttons)). Nothing here can add or delete a list, a domain or a device.

## On a board others see

On a [shared dashboard](../using/dashboards.md), whoever you share it with sees the figures and the chart, and **not the domains, the devices, the lists or the warnings**, unless you turn on **Show the domains, the devices and the lists to those who see the shared dashboard**, under **Privacy**. What is left out is not sent to their browser at all. That there is a new version is always said.

## Refresh

Every 30 seconds, every minute (the default), or every 5 minutes. All the widgets of a Pi-hole share one session of the 16 it has room for by default.

## When something is wrong

| The tile says | Meaning |
| :--- | :--- |
| **Not responding** | Pi-hole is off or cannot be reached, or refused to sign in for a moment after too many wrong tries |
| **Credentials needed** / **Credentials rejected** | Pi-hole has a password and none was typed, or it is not the right one |
| **Use an app password** | Your Pi-hole asks for a code when signing in: make an app password, as above |
| **Pi-hole has no session left** | Others have taken every session it allows. Close one in **Settings → Web interface / API**, or raise `webserver.api.max_sessions` |
| **Version not supported** | It is an earlier Pi-hole than version 6, or something else answers at that address |
