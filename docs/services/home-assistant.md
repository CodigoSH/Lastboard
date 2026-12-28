# Home Assistant

The [Service widget](../widgets/service.md) for Home Assistant says how the house is: what is open, which lights are on, who is home, how warm each room is and what has stopped answering. You choose which entities matter, call them what you like and put them in your order. If you ask for it, it also turns the lights and plugs you choose on and off, and launches your scenes.

![Home Assistant widgets: the summary of the house and a chart of its temperatures](../assets/w-homeassistant.png)

It has six **views**, and each tile shows one: add the widget again to have two of them on the board.

## Connecting

| Field | What to type |
| :--- | :--- |
| **Address** | Where Home Assistant answers, such as `http://192.168.1.8:8123`: the scheme, host and port, with no path |
| **Access token** | A long-lived access token |

To make the token:

1. In Home Assistant, sign in as the person the widget will read as. **An ordinary user is enough:** it does not have to be an administrator.
2. Open your profile, by your name at the bottom of the side bar, and go to the **Security** tab.
3. At the end, under **Long-lived access tokens**, press **Create token** and give it a name such as *Lastboard*.
4. Copy it before closing the box: it is not shown again.

A token can do whatever its person can, so make a user for Lastboard alone if you would rather it was not yours. Lastboard keeps the token on the server, sends it to that address and nowhere else, and never gives it back to the browser. Deleting it in the same page of Home Assistant is enough to cut it off.

**Test** answers *Connected: Home Assistant* and its version. It has been tested with Home Assistant 2025.11 and 2026.12.

### Choosing your entities

Once **Test** has answered, **Entities** lists everything the token can read, with its room and how it is now. Search by name or by its ID (`light.kitchen`), tick the ones you want, type another name for any, and drag them into your order.

They are what the *Entities*, *By room* and *Chart* views are about. With none ticked, those views show doors, windows, lights and temperatures. A calendar ticked here limits the *Agenda* to the calendars you tick.

## What it shows

Choose the **View** in **What to show**. The switches under it are those of that view.

**A thing that does not answer is never shown as off.** An entity Home Assistant calls *unavailable* has a yellow mark and says *unavailable*; one that is off, closed or locked is grey. One you chose that no longer exists says *unavailable* too, by its ID.

### Summary

The whole house, whatever you ticked in **Entities**.

| Block | What it is |
| :--- | :--- |
| **Lights on** | How many lights are on. A group of lights is not counted beside the ones in it |
| **Open doors and windows** | Doors, windows, garage doors and gates |
| **Who is home** | How many of the people Home Assistant knows. Not there if it knows none |
| **Not responding** | How many do not answer. Only when there is one |

Under them, a list of what is going on, with the room and since when: a leak, smoke or gas first, then what is open, the locks, the lights that are on, the heating with its temperature and the one it is set to, and the alarm. Each of these has its switch.

The footer says what matters most: a leak, how many are not responding, or *Everything responds*.

### Entities

The ones you chose, in your order: what each one says, its room and since when. A figure does not say since when, as it changes all the time. A tile one row high shows the first two.

### By room

The same ones, under the room each is in, with the **room temperature** beside its name: the sensor chosen for that in the area's settings, or the first temperature sensor in it. What has no room goes last. A tile one row high shows the temperature of the first two rooms.

### Chart

What your sensors said over the last 6 hours, 24 hours or 7 days, up to **four**: the first four you chose that measure something. A gap means the sensor did not answer then. The table has the lowest, the average and the highest of each.

The lines share one scale, so the chart draws the ones in the same unit as the first. The others keep their figure and their place in the table: for a chart of them, add the widget again.

Seven days are drawn with the averages Home Assistant keeps of each hour. A sensor it keeps none of is read from its history, which Home Assistant deletes after 10 days unless you changed that.

### Alerts

What needs looking at in the whole house: what is dangerous or reports a problem, what does **not respond**, batteries **under 20 %** and the **updates** waiting, with the new version. A device that is away is one line, by the name of the device. Turning one of the three off takes away its figure and its lines.

When there is nothing, the footer says *Nothing needs attention*.

### Agenda

What is in Home Assistant's calendars in the next 7 days: how many today, how many in the week, how long to the next one, and the list.

## Controls

![Home Assistant widget by room, with a switch for each light and plug and a button for the scene](../assets/w-homeassistant-controls.png)

Turn on **Turn on, turn off and launch scenes in the entities you chose**, under **Controls** in **What to show**, and the *Entities* and *By room* views have at the end of each row:

| What you ticked in **Entities** | What it has |
| :--- | :--- |
| A light, or a group of lights | A switch |
| A plug or another switch, or a group of them | A switch. Turning it off asks first, as whatever is plugged into it loses power |
| A scene | A button that launches it. The row says since when it has been launched |

They are off until you turn them on, and only what you ticked has one: with nothing ticked, the footer says *Choose what can be turned on in the settings*. Something that does not answer has none either, and a tile one row high has no room for them.

**Nothing that opens, closes or locks can be moved from the board:** no locks, alarm, garage doors, gates, blinds or valves, nor a scene that moves one of them. The server checks it each time against what Home Assistant says, whatever the browser asks for. A scene is offered only if everything in it is lights, plugs, fans, heating, media players or humidifiers. One that does not say what it moves is not offered, except those of Philips Hue, which only have lights.

A switch of the same device as a lock, a door or a blind is not offered, nor are the settings of a device, such as a child lock. **What Lastboard cannot know is what a plug feeds:** a relay that opens the garage, and that Home Assistant has as an ordinary switch, looks like any other plug. Do not tick it.

Home Assistant answers that all is well even when a plug did not respond, so Lastboard looks at the thing again, for up to 8 seconds, and tells you if it has not changed.

Who can press them:

- Accounts with the **Control services from their widgets** permission. The others see the same tile without them.
- Never the guests of a [shared dashboard](../using/dashboards.md).
- The token's person has to be allowed to control the house. An ordinary user is. One in Home Assistant's read-only group still fills the tile, and pressing a switch says *the credential is read-only*.

## On a board others see

On a [shared dashboard](../using/dashboards.md), your guests are **not told who is home, whether the doors are locked or whether the alarm is on**, nor what the motion and presence sensors say. Home Assistant's data is trimmed on the server, so none of it reaches their browser. To show it, turn on **Guests also see who is home, the locks and the alarm**, at the end of **What to show**.

Everything else on the tile is seen as you see it, including the doors and windows that are open, any other entity you chose and, in *Agenda*, the events of the calendars.

## Refresh

Every 10 seconds, 30 seconds (the default), minute or 5 minutes. The entities are asked for each time. Charts and calendars are asked for again every minute, and the rooms every 5 minutes: a thing you move to another room takes that long to move on the tile.

## When something is wrong

| The tile says | Meaning |
| :--- | :--- |
| **Starting up** | Home Assistant is still starting. The tile fills by itself |
| **Not responding** | It is off or cannot be reached. The last reading stays for a moment, and then this |
| **Credentials rejected** | The token is wrong or was deleted. The same token is not tried again for 5 minutes, so Home Assistant does not fill with warnings or ban the server |
| **it is still as it was** | You pressed a switch and the thing did not change in 8 seconds: it may be out of reach, or unplugged |
| **the credential is read-only** | You pressed a switch and the token's person may only look |
| **The rooms could not be read** | The rest is there, but plugs and the scenes of Philips Hue have no controls, as there is no telling what they are part of. Rooms are read over a WebSocket: if there is a proxy in front, it has to let `/api/websocket` through |
| **No temperature sensors**, **None of the chosen ones measures a figure** | The chart has nothing to draw: choose a sensor in **Entities** |
| **No calendars** | Home Assistant has none |
