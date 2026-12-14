# AdGuard Home

The [Service widget](../widgets/service.md) for AdGuard Home shows how your network's DNS filtering is doing and lets you pause it or switch its filters from the board, without opening AdGuard Home.

![AdGuard Home widget](../assets/w-adguard.png)

## Connecting

| Field | What to type |
| :--- | :--- |
| **Address** | Where AdGuard Home's web interface answers, such as `http://192.168.1.2:3000` |
| **Username** and **Password** | The ones you sign in to AdGuard Home with |

**Test** answers *Connected: AdGuard Home* and its version.

## What it shows

Everything comes from AdGuard Home's own statistics, over the period AdGuard Home keeps them for (a setting of AdGuard Home's).

| Block | Shown by default | What it is |
| :--- | :--- | :--- |
| **Queries** | Yes | DNS queries answered |
| **Blocked** | Yes | Queries blocked by the lists and filters |
| **% blocked** | Yes | The blocked share of all queries |
| **Average response time** | Yes | How long AdGuard Home took to answer, in milliseconds |
| **Safe browsing**, **Parental control** | Yes | How many queries each of those filters blocked |
| **Safe search** | No | How many searches were made safe |
| **Activity chart** | Yes | Queries and blocked, hour by hour for the last 24 hours, or day by day when AdGuard Home keeps statistics for longer |
| **Most blocked**, **Busiest clients** | Yes | Lists of domains and of clients, with their counts |
| **Most queried**, **Upstream DNS (responses)** | No | The domains asked for most, and how many answers each upstream server gave |
| **Rows per list** | 5 | 5 or 10 rows in each list |

The three filter figures — safe browsing, parental control, safe search — only fit on a tile of at least four columns by three rows; a smaller tile leaves them out.

The **footer** says *Protection on*, *Protection paused* (with when it comes back, if it does) or *DNS server stopped*. While protection is on it can add the number of block **lists** turned on and the **rules** in them. Version and **Open →** are optional, as on every service.

## What it can do

**Pause.** The button opens a menu: 30 seconds, 1 minute, 10 minutes, 1 hour, 8 hours, 24 hours, or *until I turn it back on*. It asks before pausing, saying when protection comes back on its own. While it is paused the footer says when — *back in 9 min* — and the button becomes **Turn back on**.

**Filters.** The **⋯** button opens *AdGuard filters*, with a switch for **safe browsing**, **parental control** and **safe search**. Turning one off asks first, saying what will no longer be blocked; turning one on does not.

Each group can be hidden in **What to show → Actions**: *Pause protection*, and *Safe browsing, parental control and safe search*. Buttons are shown only to accounts that may control services (see [The buttons](../widgets/service.md#the-buttons)).

## Refresh

Every 30 seconds, every minute (the default), or every 5 minutes.

## Coming from the API widget

An [API widget](../widgets/api.md) made with the AdGuard Home preset an earlier version had offers to become this widget, keeping its address, its credential, its place and its size. See [Coming from the API widget](../widgets/service.md#coming-from-the-api-widget).
