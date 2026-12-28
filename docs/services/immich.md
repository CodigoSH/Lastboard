# Immich

The [Service widget](../widgets/service.md) for Immich shows your photos on the board — the latest, this day in other years, any at random or your favorites — with your albums, how many photos there are and how the server is doing. It only reads, but for two buttons that you allow in the key.

![Immich widgets: the latest photos, this day in other years and the summary](../assets/w-immich.png)

It has four **views**, and each tile shows one: add the widget again to have two of them on the board.

## Connecting

| Field | What to type |
| :--- | :--- |
| **Address** | Where Immich answers, such as `http://192.168.1.9:2283`: the scheme, host and port, with no path |
| **API Key** | A key made in Immich, with the permissions below |

**Test** answers *Connected: Immich* and its version. Once it has, **Albums** has something to choose from: check some, type another name for any and drag them into your order. With none checked, all of them count.

The albums you check are the ones in the *Albums* view and in **Largest albums**, and the *Photos* view shows only what is in them, except for **On this day**. The figures are always those of the whole account.

It needs **Immich 3.2 or later**, and has been tested with 3.4 and 4.0. An older one says *Version not supported*: its search does not know how to leave the archived photos out.

### Making the key

1. In Immich, open your picture → **Account Settings → API Keys** and make a new one. Name it after Lastboard, so that you can revoke it alone.
2. Check these permissions:

| Permission | What it is for |
| :--- | :--- |
| `user.read` | Uploads per day, new today, and whether the account is an administrator |
| `asset.statistics` | How many photos, videos and favorites there are |
| `asset.read`, `asset.view` | The photos, and their small pictures |
| `memory.read` | On this day |
| `album.read` | The albums |
| `server.storage` | The disk |

3. If the account is an **administrator** and you want the *Server* view or the figures of everyone, add these:

| Permission | What it is for |
| :--- | :--- |
| `server.statistics` | The photos of the whole server, and the space each person takes |
| `queue.read` | The jobs |
| `library.read` | The external libraries |

4. Only for the buttons, and only from an administrator:

| Permission | What it is for |
| :--- | :--- |
| `queue.update` | Pause and resume the jobs |
| `library.update` | Look for new photos in the external libraries |

You do not need all of them. When something you asked to see needs a permission the key lacks, the tile says which one: in the footer if there is something else to show, in its middle if there is not. Turn that block off, or give the key the permission.

Lastboard keeps the key on the server, sends it to that address and nowhere else, and never gives it back to the browser. None of these permissions can delete, change or download a photo.

## What it shows

Choose the **View** in **What to show**. The switches under it are those of that view.

### Summary

| Block | Shown by default | What it is |
| :--- | :--- | :--- |
| **Photos**, **Videos** | Yes | How many there are |
| **New today** | Yes | How many you uploaded today |
| **Disk**, **Free** | Yes | How full the disk of the server is, and the room left |
| **Albums** | Yes | How many you have |
| **Uploads per day** | Yes | Photos and videos you uploaded, for the last 30 days |
| **Space per person** | Yes | The five people who take the most. Only with an administrator's key |
| **Largest albums** | Yes | The five with the most photos |

**Count** chooses whose photos and videos those are: *My account*, or *The whole server* with an administrator's key. The uploads and the albums are always your account's.

### Photos

Your photos, as many whole ones as fit in the tile and forty at most. **Which photos** chooses them:

- **Recent** — by the day they were taken, the latest first. The footer says how long ago that was. With albums checked, it is the latest photo *in those albums*, which can be older than the latest you have, and the footer says so.
- **On this day** — what was taken this day in other years, one of each year in turn, with its year. When there is none, the tile has random photos and the footer says so.
- **Random** — others at each refresh.
- **Favorites** — the ones you marked, the latest first.

Archived photos, the locked folder and the trash are never shown. With **Date** off, only the pictures are left; with **Open in Immich on click**, each one leads to its page.

A tile one row high has no room for pictures: it says how many photos and videos there are.

### Albums

The cover of each album, the ones with the most recent photos first, or in your order if you checked some. **Name and number of photos** writes both under it.

### Server

For an administrator's key. How much is waiting to be done, how much failed and how the disk is. Under them, a row for each kind of job — thumbnails, photo data, videos, smart search, faces, people, text and duplicates: what failed first, then what is paused, then what has something to do. Turn off **Jobs with nothing to do** to hide the rest. The database backup and Immich's other jobs have a row only when they have something to say.

Immich keeps counting a job that failed until somebody clears it in its own job queues, so an old failure stays here too.

After the jobs, the external libraries, with when each one was last looked through.

## On a board others see

On a [shared dashboard](../using/dashboards.md), whoever you share it with **does not see your photos, your albums or anybody's name** unless you turn on **Show the photos and the names to those who see the shared dashboard**, under **Privacy**. Until then the *Photos* and *Albums* views say *Private photos*, the *Summary* leaves out the two lists, and the *Server* view does not name the libraries. What is left out is not sent to their browser at all.

You always see them on your own board. Think of it too when a screen in the living room is signed in as you.

The pictures are fetched by the Lastboard server, so they are seen from outside your network, and neither Immich's address nor your key is given away with them.

## What it can do

Both buttons need the permissions of the key above and a Lastboard account that may control services (see [The buttons](../widgets/service.md#the-buttons)). A key without the permission has no button.

- **Pause jobs** stops the work on the photos, to leave the server free for something else, and asks first. Photos still upload, but have no thumbnails and cannot be searched until you **Resume**. The database backup and the libraries go on.
- **Scan for photos** asks Immich to look for new files in its external libraries. It is there only if you have one.

Nothing here can delete, change, upload or share a photo.

## Refresh

Every minute, 5 minutes (the default), 15 minutes or hour.

## When something is wrong

| The tile says | Meaning |
| :--- | :--- |
| **Not responding** | The server is off or cannot be reached |
| **Credentials rejected** | The key is wrong or was deleted |
| **Version not supported** | It is an Immich before 3.2: update it |
| **The key lacks a permission** | It says which: edit the key in Immich and check it |
| **An administrator is needed** | The *Server* view, or the count of *The whole server*, with the key of an ordinary account |
| **No photos to show** | There is none that fits what you chose, or the albums you checked are gone |
| A photo's name in the place of its picture | Immich has not made its thumbnail yet, or makes them in JPEG XL, which few browsers can draw: choose WebP in Immich's image settings |
