# qBittorrent

The [Service widget](../widgets/service.md) for qBittorrent shows how fast it is going, what is downloading, what is being shared and what went wrong, and lets you pause and resume, everything or one download, and slow it all down.

![qBittorrent widgets: the summary and the downloads](../assets/w-qbittorrent.png)

It was made with **qBittorrent 5.3**. Earlier versions that sign in with a user and a password should work too, but have not been tried.

## Connect it

| Setting | What to type |
| :--- | :--- |
| **Address** | Where the web interface answers, such as `http://192.168.1.2:8080`. It has to be on: **Tools → Options → WebUI** |
| **API Key** | The one made in **Tools → Options → WebUI → API Key**. Leave it empty if your version has none |
| **Username** and **Password** | Only without an API key: the ones of the web interface. With no username, `admin` is used |

Press **Test**: it answers *Connected: qBittorrent* and its version.

**The API key is the better choice.** It opens no sessions, and it keeps working if qBittorrent blocks the server's address. After five wrong passwords qBittorrent blocks the address they come from for an hour, so the widget does not insist: it tries a rejected password again after five minutes, then an hour, then less and less. One that you put right in the widget is tried at once; if it is the one in qBittorrent that you change, it is noticed at the next of those tries.

If qBittorrent is set not to ask the Lastboard server who it is (*Bypass authentication for clients in whitelisted IP subnets*), leave all three empty.

qBittorrent has **no key that only reads**: this one can do almost anything. It stays on the Lastboard server and is only sent to that address. What the widget does with it is what this page tells: it reads, pauses, resumes and changes to the alternative speed limits. It never adds or removes a torrent, deletes a file or changes any other setting.

**Categories**, under **Test**, are the ones you have in qBittorrent. What is in the ones you turn off is neither counted nor shown, and cannot be paused from the tile. The speeds, the ratio and *Pause all* are always those of the whole of qBittorrent.

## What it shows

**View**, at the top of *What to show*, chooses what the tile is about; add the widget again for another one.

### Summary

| Block | On by default | What it is |
| :--- | :--- | :--- |
| **Download speed** and **Upload speed** | Yes | What qBittorrent is receiving and sending now |
| **Downloading** | Yes | How many are coming in, of all that are not finished |
| **Sharing** | Yes | How many somebody is taking now, of all that are being shared |
| **Free space** | Yes | What is left on the disk of the default save path |
| **Overall ratio** | No | What has been uploaded over what has been downloaded, since ever |
| **Downloaded and uploaded since it started** | No | Since qBittorrent was last started |
| **Needs attention** | Yes | The torrents that stopped with an error and the ones whose files are missing |
| **Downloads** | Yes | The first five, with the time they have left |
| **What is being shared** | Yes | The three that are going out the fastest |

### Downloads

What is not finished. First what went wrong, with the reason qBittorrent wrote in its log; then what is coming in, with its progress, the time it has left and its speed; then what is stalled (*no sources* when nobody has it), what is queued, in its order, and what is paused.

### Sharing

What is finished and still shared, with its ratio, its upload speed and how much has been uploaded: first what is going out now, then what was active last. *Also what nobody is downloading now* leaves only the first ones when it is off.

A list has a hundred rows at most.

## What it can do

**Pause all** and **Resume all**. On *Summary* and *Downloads*; pausing asks first. It pauses qBittorrent as a whole, so what you had already paused is still paused when you resume. It is not kept if qBittorrent restarts. A version that cannot do this does not have the button.

**Pause and resume each download**, on its row of *Downloads*. On one that stopped with an error, *Resume* tries it again. One whose files are missing has no button, because resuming it does nothing: put the files back and use *Force recheck* in qBittorrent.

**Alternative speed limits**, a switch on *Summary* and *Downloads*. The limits are the ones you set in **Tools → Options → Speed**.

Each one can be hidden in **What to show → Actions**, and buttons are shown only to accounts that may control services (see [The buttons](../widgets/service.md#the-buttons)).

## On a board others see

On a [shared dashboard](../using/dashboards.md), whoever you share it with sees the figures and **not the name of any torrent, nor that one went wrong**, unless you turn on **Show the names to those who see the shared dashboard**, under **Privacy**. Without it, *Downloads* and *Sharing* say that they are only for their owner. What is left out is not sent to their browser at all.

## Refresh

Every 10 seconds, every 30 seconds (the default), every minute, or every 5 minutes.

## When something is wrong

| The tile says | Meaning |
| :--- | :--- |
| **Not responding** | qBittorrent is off, starting or cannot be reached |
| **Credentials needed** / **Credentials rejected** | Nothing was typed, or it is not right. Making a new API key replaces the one before |
| **Blocked by qBittorrent** | Too many wrong passwords came from the Lastboard server, or through a proxy it shares with other devices. It passes in an hour, or when qBittorrent restarts; an API key works meanwhile |
| **qBittorrent rejects this address** | It checks the name and the port it is called by. In a container, use the same port inside and outside; behind a reverse proxy, add its name to **Server domains** in the WebUI options |
| **qBittorrent has no connection** | It is running and is not connected to the network, for instance because its VPN is down |
| **Version not supported** | Something else answers at that address |
