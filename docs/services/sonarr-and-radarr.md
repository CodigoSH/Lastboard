# Sonarr and Radarr

The [Service widget](../widgets/service.md) for Sonarr and for Radarr shows what comes out next, what is being downloaded, what is missing and what went wrong, and lets you search for it from the board. They are two services, each with its own card in the window that adds a widget, and work the same way: Sonarr with series and episodes, Radarr with movies.

![Sonarr and Radarr widgets: what is upcoming, the summary and the covers](../assets/w-sonarr-radarr.png)

It was made with **Sonarr 4** and **Radarr 7**, and reads version 3 of their API.

## Connect it

| Setting | What to type |
| :--- | :--- |
| **Address** | Where the web interface answers, such as `http://192.168.1.2:8989` for Sonarr or `http://192.168.1.2:7878` for Radarr. If it has a *URL Base*, with it at the end: `https://example.com/sonarr` |
| **API Key** | The one in **Settings → General → Security → API Key**, in the service itself |

Press **Test**: it answers *Connected: Sonarr* and its version.

Sonarr and Radarr have **a single key, and it can do everything**: there is no way to make one that only reads. It stays on the Lastboard server and is only sent to that address. What the widget does with it is what this page tells: it reads, checks for new releases and searches. It never deletes anything, takes a download out of the queue or changes a setting.

## What it shows

**View**, at the top of *What to show*, chooses what the tile is about; add the widget again for another one.

### Summary

| Block | On by default | What it is |
| :--- | :--- | :--- |
| **Downloading** | Yes | The downloads that are going well, waiting ones included. A whole season is one. A dash means that it cannot be known, because the download client is not working |
| **What is missing** | Yes | The monitored episodes that have been on and have no file, or the monitored movies that can be had and have none |
| **This week** | Yes | What comes out from today on, for seven days |
| **Series** or **Movies** | Yes | How many there are in the library |
| **Space used** | No | What the library takes |
| **Free space** | Yes | The folder with the least room, if there are several |
| **Needs attention** | Yes | Downloads that failed or were not imported, a download client that is not working, and the warnings and errors of the service's own *Health* page |
| **Downloads** | Yes | The first five, with the time they have left |
| **Upcoming** | Yes | The first five |

### Upcoming

What comes out from today on, for 7, 14 or 30 days: Sonarr starts with 7 and Radarr with 30. An episode has the day and time it is on, in your time zone; a movie, its first date in those days and whether it is in cinemas, digital or on disc. *Downloaded* is said beside what you already have.

### Covers

The covers of what comes out in the next 30 days or, if you choose so, of what was **downloaded recently**. A series is there once.

### Downloads

Everything in the queue: what went wrong first, with the reason the service gives, in its own words; then what is coming in, with its progress, the time it has left and its size; and then what is waiting or paused.

If the download client is off, Sonarr and Radarr show an empty queue and take a while to say why. So when the queue is empty the widget asks them to test their clients, every five minutes at most, and says which one is not responding.

### What is missing

The latest hundred, with how long ago they came out, and a magnifying glass to search for each.

## What it can do

**Check for new releases.** On *Summary* and *Downloads*. The service reads its indexers' feeds now, instead of at its next turn, and downloads what it was waiting for.

**Search.** The magnifying glass of a row of *What is missing*. The service looks for that episode or movie in its indexers and downloads the best release it finds, with your own quality rules. If there is none, Lastboard says so.

**Search all.** At the foot of *What is missing*. It asks first: with much missing, many downloads may start.

A long search goes on in the service after the tile stops waiting for it. Each one can be hidden in **What to show → Actions**, and buttons are shown only to accounts that may control services (see [The buttons](../widgets/service.md#the-buttons)).

## On a board others see

On a [shared dashboard](../using/dashboards.md), whoever you share it with sees the figures and what is coming, and **not what is downloaded, what is missing or what went wrong**, unless you turn on **Show what is downloaded and what is missing to those who see the shared dashboard**, under **Privacy**. Without it, *Downloads*, *What is missing* and the covers of what was downloaded recently say that they are only for their owner. What is left out is not sent to their browser at all.

## Refresh

Every 30 seconds, every minute (the default), or every 5 minutes. The size of the library, and the movies that are missing, are read every two minutes at most: a large library is several megabytes.

## When something is wrong

| The tile says | Meaning |
| :--- | :--- |
| **Not responding** | The service is off, starting or cannot be reached |
| **Credentials needed** / **Credentials rejected** | No key was typed, or it is not the right one. Making a new one in the service replaces the one before |
| **Version not supported** | Something else answers at that address: Radarr where Sonarr was expected, an earlier version, or a page of your reverse proxy |
| *SABnzbd is not responding* | The service is fine and its download client is not. The name is the one you gave it there |
