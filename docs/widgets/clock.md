# Clock Widget

The Clock widget shows the current time and date for a city you choose. It is listed as **Time** in the widget picker.

## Description

You pick a location and the widget keeps its clock on that city's time zone, so one dashboard can hold several clocks for the places you care about. The time, the date and the city name follow the language Lastboard is set to, and grow with the widget.

![Clock Widget](../assets/w-time.png)

## Choosing a location

The settings open on their own the first time you add the widget. Type a city, press **Search**, and pick one of the results: the matching time zone is worked out for you, so there is no time zone list to scan.

**Until you pick a location the widget shows "Choose Location" and no clock at all.** Without a location there is no zone to show, and a clock silently running on someone else's time is worse than no clock.

The search uses one online service (Open-Meteo, the same one the Weather widget uses), and it gives the time zone along with the city, so your browser needs internet access at that moment. After that the clock runs on its own and needs no network to keep time.

If you type a city name and save without picking a result, Lastboard still tries to resolve it. When that fails the widget falls back to the time zone of the device you are reading it on. Saving again without changing the city — to show seconds, say — keeps the time zone the clock already has.

When you pick a city, the widget's title takes its name, unless you have given it one of your own.

## What each size shows

Drag the corner in Edit Mode to resize it. It is at least two columns wide.

| Size | What it shows |
| :--- | :--- |
| **One row** | The time, the date and the city. |
| **Two rows or more** | The same, larger, over a foot with the distance from UTC and, if you turned them on, the sunrise and sunset. |
| **Four columns wide, or three rows tall** | Your other time zones too, beside the time or under it. |

The city is written inside only when the widget's title does not already say it.

## Configuration Options


| Option | Default | Description |
| :--- | :--- | :--- |
| **Location** | Empty | The city whose time is shown. Search for it and pick from the results. |
| **12-Hour Clock** | Off | 12-hour time with AM/PM instead of 24-hour. |
| **Show Date** | On | Weekday, day and month, under the time. |
| **Show City** | On | The city name, above the time. |
| **Show Seconds** | Off | Add seconds to the time. |
| **Show the footer** | On | Turn it off to give its room to the time. |
| **Sunrise and sunset** | Off | Today's, in the foot, at the city's own time. |
| **Other time zones** | None | Up to six more cities. Each shows its time, and **+1** or **−1** when it is on another day. Drag a city by its grip, or move it with the arrow keys, to put them in the order you want. |

The city and the **Title** are in the **General** tab, the rest in **What to show**. The **Personalize** tab is [how the widget looks](personalize.md). The title is a name shown on the tile's top border, like the one a section wears (leave it empty for none).

## Notes

- The clock is redrawn every second, whether or not seconds are shown.
- The date is the weekday, the day and the month. There is no year.
- The sunrise and sunset are worked out in your browser from the city's coordinates, to within a couple of minutes. A clock saved before this option existed looks its city up once, when you turn it on. Where the sun does not rise or set that day, none is shown.
