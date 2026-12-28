# Jellyfin

The [Service widget](../widgets/service.md) for Jellyfin says who is watching what and whether the server has to convert it, shows the covers of what was added lately, and tells how the libraries and the server are. It only reads, unless you turn on its one button, and it never controls what somebody is playing.

![Jellyfin widgets: what is playing and what was added lately](../assets/w-jellyfin.png)

It has five **views**, and each tile shows one: add the widget again to have two of them on the board.

## Connecting

| Field | What to type |
| :--- | :--- |
| **Address** | Where Jellyfin answers, such as `http://192.168.1.7:8096`: the scheme, host and port. An address with a path, such as `https://home.example/jellyfin`, is not accepted: use the server's own |
| **API Key** | A key made in Jellyfin, under **Dashboard → API Keys** |

**Test** answers *Connected: Jellyfin* and its version. Once it has, **Libraries** has something to choose from: uncheck the ones you do not want on the tile, type another name for any, and drag them into your order. A new library is shown until you uncheck it.

A library you uncheck is left out of everything: its titles are not counted, its covers are not shown, and what somebody plays from it is neither listed nor counted as playing. The tasks and the users of the *Server* view are the whole server's, whatever the libraries.

It has been tested with Jellyfin 10.11 and 12.

### What the key can do

An API key of Jellyfin always has an administrator's permissions: there is none that only reads. Lastboard keeps it on the server, sends it to that address and nowhere else, and never gives it back to the browser. Make one for Lastboard alone, so it can be revoked without touching anything else.

The access token of an ordinary user is not enough: Jellyfin shows it that person's sessions only, without saying that there are more. The tile says *The key is not an administrator's* instead of a figure that would be wrong.

## What it shows

Choose the **View** in **What to show**. The switches under it are those of that view.

### Summary

| Block | Shown by default | What it is |
| :--- | :--- | :--- |
| **Playing** | Yes | How many are being watched or listened to now. The paused ones are counted apart, in the footer |
| **Converting** | Yes | For how many the server is making another version, because the player cannot take the original |
| **Bandwidth** | Yes | What it takes to send all of them, by the bit rate of each |
| **Movies**, **Series**, **Songs** | Yes | How many there are, for the kinds you have a library of |
| **Plays per day** | Yes | How many times somebody started something, for the last 14 days |
| **Titles by library** | Yes | Movies, series, albums, videos or books of each one |
| **Who watches most** | Yes | The five people who started something most often in those days. Not shown with **Users** off |

The plays come from Jellyfin's activity log. If the log is kept for fewer days, the chart has only those.

### Playing

A row for each one: its cover, its title — a series with its season and episode, `S3 E4` — who and on which device, how far along it is, whether it is sent **direct** or **converted**, and the minutes. Point at *converted* to read why: the video, the audio, the subtitles, the quality or the file's container. A paused one is greyed.

A live channel has no end, so it has no bar.

When nothing is playing, the footer says *Nothing playing* and the rows are the last things watched, greyed, with how long ago. That is not a server that is down, which says *Not responding*.

### Recently added

The covers of what was added to your libraries last, the newest first. A series is placed by its newest episode, so one you have had for years comes back when it gets another. With **Title and when it was added** off, only the covers are left; with **Open in Jellyfin on click**, each one leads to its page.

A tile one row high says how many were added this week and when the last one was. If a library got a hundred or more in a week, how many is a dash.

### Library

Movies, series, episodes and songs; titles by library; and how full the disk of each library is. The footer says when Jellyfin last looked for new content, or that it is doing it now.

### Server

How many of its scheduled tasks failed the last time they ran, how full the fullest disk is, among those of your libraries and the one where Jellyfin keeps its own data, and how many people used it today. Under them, the tasks: the failed ones first, then what is running with its progress, then the latest. Their names come from Jellyfin, in the language it is set to. The footer says if it is waiting for a restart.

## On a board others see

Under **Privacy**, in the *Playing* view, turn off **Titles**, **Users** or **Devices**. Without titles, a row says what kind of thing it is — *Movie*, *Episode*, *Music* — and has no cover. What you turn off is not sent to the browser at all.

This matters on a [shared dashboard](../using/dashboards.md), and on a screen in the living room. People you share a dashboard with see the covers, without the link to your server.

Covers are fetched by the Lastboard server, so they are seen from outside your network too, and Jellyfin's address is not given away with them.

## What it can do

**Scan libraries** asks Jellyfin to look for new content in all its libraries, as its own button does. It is off by default; turn it on in **What to show → Actions**. It needs a Lastboard account that may control services (see [The buttons](../widgets/service.md#the-buttons)). The server carries on by itself: the *Library* view says when it has finished.

Nothing here can play, pause, delete or change anything.

## Refresh

Every 15 seconds, 30 seconds (the default), minute or 5 minutes. What is playing is asked for each time. The counts and the plays are asked for again every 5 minutes, and the covers every minute.

## When something is wrong

| The tile says | Meaning |
| :--- | :--- |
| **Nothing playing** | The server answers, and nobody is watching |
| **Starting up** | Jellyfin is there and not ready yet, as after a restart. The tile fills by itself |
| **Not responding** | The server is off or cannot be reached. The last reading stays for a moment, and then this |
| **Credentials rejected** | The key is wrong or was revoked |
| **The key is not an administrator's** | It is a user's token: make an API key in the dashboard |
| **No library to show** | Every library is unchecked |
