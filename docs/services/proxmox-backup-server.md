# Proxmox Backup Server

The [Service widget](../widgets/service.md) for Proxmox Backup Server says whether your backups are up to date, which ones failed, and how much room is left, without opening the server. It only reads, unless you turn on its one button.

![Proxmox Backup Server widgets: the summary and the machines](../assets/w-pbs.png)

It has five **views**, and each tile shows one: add the widget again to have two of them on the board.

## Connecting

| Field | What to type |
| :--- | :--- |
| **Address** | Where the server's web interface answers, such as `https://192.168.1.5:8007`. Its self-signed certificate is accepted |
| **Token ID** | The API token's full name, such as `lastboard@pbs!read` |
| **Token secret** | The secret the server showed when the token was made |

**Test** answers *Connected: Proxmox Backup Server* and its version. Once it has, three more settings under it have something to choose from:

| Setting | What it does |
| :--- | :--- |
| **Datastore** | The one this tile is about, or all of them |
| **Namespace** | One namespace and the ones under it, the root alone, or all of them |
| **Machines** | The machines, containers and hosts with backups. Uncheck the ones you do not want on the tile, type another name for any, and drag them into your order. A new machine is shown until you uncheck it |

### A token that can only read

In the web interface of Proxmox Backup Server:

1. **Configuration → Access Control → User Management → Add**: a user for this, such as `lastboard` in the realm *Proxmox Backup authentication server*.
2. **API Token → Add**: choose that user and a name, such as `read`. Copy the secret: it is shown once.
3. **Permissions → Add → User Permission**: path `/`, that user, role **Audit**.
4. **Permissions → Add → API Token Permission**: path `/`, that token, role **Audit**.

Both permissions are needed: a token never has more than its user, and it does not inherit what its user has.

**Audit** on `/` is enough for everything the widget reads, with one exception: the next run of a sync job with another server also needs **RemoteAudit** on `/remote`, for the user and for the token.

### A token that sees less

The widget shows what the token may see and says what it may not, instead of a zero:

| The token has | What is left out |
| :--- | :--- |
| **DatastoreAudit** on `/datastore`, and nothing else | The failed backups, the chart of each day, the *Tasks* view and the *Server* view. The tile says *The token cannot see the tasks* |
| **DatastoreAudit** on one namespace only | Also the space of the datastore: *The token cannot see the space* |
| Nothing | *The token sees no datastore* |

## What it shows

Choose the **View** in **What to show**. The switches under it are those of that view.

### Summary

| Block | Shown by default | What it is |
| :--- | :--- | :--- |
| **Last backup** | Yes | How long ago the newest backup of any machine was |
| **Overdue** | Yes | Machines whose last good backup is older than **Overdue after** |
| **Usage** | Yes | How full the datastores are. Two on the same disk are counted once |
| **Failed** | Yes | Tasks that failed in the last 24 hours: backups, verifications, syncs, prunes and garbage collections |
| **Machines** | Yes | How many have backups. The same machine in two datastores, or two namespaces, counts as two |
| **Deduplication** | Yes | How many times over the space on disk the backups would take, as the last garbage collection counted it |
| **Backups per day** | Yes | Backups made and failed, day by day for 14 days |
| **Days without a backup** | Yes | The machines that have gone a day or more without one, the longest first |
| **Usage by datastore** | Yes | How full each one is |

**Overdue after** is 26 hours, 36 hours (the default), 3 days or 8 days: a little over a day for nightly backups, a little over a week for weekly ones. It is one setting for the whole tile; machines with another rhythm can have a tile of their own, with the rest unchecked.

### Machines

A row for each machine, with how long ago its **last backup** was, its **size**, whether it was **verified** and, if you turn it on, the **number of backups**. The ones with problems come first, unless you turn that off: in red the ones whose last backup failed or did not pass its verification, in amber the ones that are overdue.

A backup that fails leaves no trace among the backups themselves, so the widget looks for it among the tasks of the last 14 days. The server does not say there which namespace it was for: when a machine with that number is in two namespaces of the same datastore, the failure is counted but no row turns red.

The name of a machine is the one Proxmox VE writes in the notes of its backups. One without a note is shown by its number. The names, sizes and verifications of the first 40 rows are read, and up to 100 rows are shown.

### Datastores

Space **used** and **free**, **usage**, **deduplication** and when the first of them will be **full** at the rate it has grown; a line for each datastore over 30 days (the four fullest), a table with all of them, and a mark for each **garbage collection** of the last 30 days. The footer names the ones at 80% or more.

### Tasks

What the server has done in the last 7 days: **backups**, **verifications**, **syncs**, **prunes** and **garbage collections**, with when and for how long. What failed in the last 24 hours comes first, then what is running. Choose which kinds are listed, or **only the failed ones**. The figures above — how many in 24 hours, how many failed, how many are running and when the next job is due — are always of every kind.

### Server

Its processor, memory, system disk, load, time waiting for the disks and uptime, with the processor and the memory of the last 24 hours as a chart. The footer adds how many updates are pending.

**Disk wear** is off by default: to say it, the server has to read every disk, and that wakes the ones that are asleep.

## What it can do

**Verify** asks the server to read again the backups that have not been verified in the last month, and check that they are sound. It is off by default; turn on **Verify now** in **What to show → Actions**. It asks first, because it can take hours and keeps the disks busy. It covers the datastore and namespace the tile is about, and the server carries on by itself: the result shows up in the *Tasks* view.

The button needs three things: the switch, a Lastboard account that may control services (see [The buttons](../widgets/service.md#the-buttons)), and a token that may verify — the role **DatastoreReader** on the datastore, for the user and for the token, on top of the ones above. That role can also read what is in the backups, so give it only if you want the button. Without that permission the button is not shown.

Nothing here can delete, prune or restore a backup.

## Refresh

Every minute, every 5 minutes (the default), or every 15 minutes.

## When something is wrong

| The tile says | Meaning |
| :--- | :--- |
| **Overdue: 2 · Failed: 1** | The server answers, and there are backups to look at |
| **Not responding** | The server is off or cannot be reached. The last reading stays, with how long ago it was |
| **Credentials rejected** | The token ID or its secret is wrong, or the token has expired or is disabled |
| **A datastore is not available** | A removable datastore is not connected, or the server cannot open one. The others are still shown |
| **The token cannot see…** | A permission is missing: see [A token that sees less](#a-token-that-sees-less) |
