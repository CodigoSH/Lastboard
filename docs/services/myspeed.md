# MySpeed

The [Service widget](../widgets/service.md) for MySpeed shows your internet connection's speed as MySpeed measures it — the last test and how the period went — and lets you run a test or pause the automatic ones from the board.

![MySpeed widget](../assets/w-myspeed.png)

## Connecting

| Field | What to type |
| :--- | :--- |
| **Address** | Where MySpeed answers, such as `http://192.168.1.9:5216` |
| **Password** *(optional)* | MySpeed's password, if it has one. Empty if it has none |

Without a password, the widget shows the figures where MySpeed lets anybody look, but no buttons: MySpeed only takes them from someone with the whole password. **Test** answers *Connected: MySpeed* and its version, where MySpeed says it.

## What it shows

| Block | Shown by default | What it is |
| :--- | :--- | :--- |
| **Download**, **Upload** | Yes | The last test that finished, in Mb/s |
| **Ping** | Yes | The same test's latency, in ms |
| **Jitter** | Yes | How much that latency varied, in ms. Only where MySpeed reports it — not every version does — and only on a tile of at least four columns by three rows |
| **Period** | 7 days | What the chart, the table and the count cover: 24 hours, 7 days or 30 days |
| **Download and upload chart** | Yes | Every test of the period; a failed test is a gap in the line, not a drop to zero |
| **Ping on the chart** | No | Adds ping as a third line |
| **Minimum, average and maximum** | Yes | A table with the three for download, upload and ping over the period |
| **Tests and failures** | Yes | How many tests the period had, how many failed, and a mark for each of the latest |

A failed test does not replace the figures of the last good one.

The **footer** says when the last test was — *16 min ago* — while the tests run as they should. While a test runs it says *Testing now…*; while the automatic tests are paused, *Automatic tests paused*. Version and **Open →** are optional, as on every service.

## What it can do

**Test now** starts a speed test. It takes as long as a test does, usually some tens of seconds; meanwhile the footer shows it running, and the tile shows the result when it is done. It does not ask first: a test changes nothing.

**Pause** stops the automatic tests until you resume them. It asks first. While they are paused the button becomes **Resume**.

Each can be hidden in **What to show → Actions**. Buttons are shown only to accounts that may control services (see [The buttons](../widgets/service.md#the-buttons)), and only with the password.

## Refresh

Every minute, every 5 minutes (the default), or every 15 minutes. MySpeed tests on its own schedule; reading it more often than it tests shows nothing new.
