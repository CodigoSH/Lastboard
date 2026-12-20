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

## Views

Choose one in **View**, in the **Personalize** tab.

| View | What it shows |
| :--- | :--- |
| **Day** | The date, the time in thin figures with its two dots in the main colour, and a line that fills as the minute goes by. Under it, the sun's way from sunrise to sunset with the sun where it is now, and your other time zones. The foot says the city, the distance from UTC, the week of the year, and how much sun is left or, at night, how long the day was. |
| **World** | A row for your city and one for each of your other time zones, each with its time and a line of 24 hours on your city's day: lighter while the sun is up there, marked from 9 to 18 there, and crossed by a line at now. It shows when the widget has other time zones. |
| **Countdown** | The days, hours and minutes left to a day and time you set (under a day, the hours, minutes and seconds), a bar of how far it has come since you set it, and the day it counts to. When it arrives it says so. It shows when the widget has a day to count to. The other views say what is left in one quiet line, unless **Show it in the other views too** is off. |
| **With hands** | A face with hands, its marks, numbers or four dots as you choose; the second hand shows when the seconds are on. |
| **Stacked** | The hours over the minutes. |
| **Date** | The day of the month large, with its month above and the weekday and time below. |
| **Digital** | The time large, with the date, the city and your other time zones: [what each size shows](#digital). |

At one row high, **Day** and **World** show the time with the weekday, the date and the city beside it. A shorter widget leaves out first the other zones under the time, then the sun's way, then the date: the time always stays. **World** shows as many rows as fit.

The sun's way and the daylight in **World** are worked out in your browser from where each city is. A clock or a zone saved before these views existed looks its city up when a view needs it, and keeps it the next time you save its settings; until it is found those parts are left out.

### Digital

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
| **Show Date** | On | The date, over or under the time. |
| **Date format** | Long | **Long**, the weekday, the day and the month in words; **Short**, the same abbreviated; **Numbers**, the day, the month and the year in figures, in the order of your language. |
| **Show City** | On | The city name, above the time or in the foot. |
| **Show Seconds** | Off | Add seconds to the time. |
| **Show the footer** | On | Turn it off to give its room to the time. |
| **Face with hands** | Marks | In the **Personalize** tab, with the **With hands** view. What the face has around it: **Marks**, a line for each minute; **Numbers**, the twelve hours in the figures of your language; **Minimal**, four dots. |
| **Count to** | Empty | The day and time of **Countdown**, at the clock's own time zone. Its name is the widget's **Title**. |
| **Show it in the other views too** | On | A line under the other views with what is left, and for a day after it arrives, that it did. Left out where the tile is too low for it. |
| **Repeat every year** | Off | When the day has passed, count to the same day the next year: a birthday, an anniversary. |
| **Sunrise and sunset** | Off | Today's, in the foot of **With hands**, **Stacked**, **Date** and **Digital**, at the city's own time. **Day** always draws the sun's way. |
| **Other time zones** | None | Up to six more cities. Each shows its time, and whether it is yesterday or tomorrow there; where the widget has the height, and in **World**, also today and how many hours behind or ahead it is. **World** shows them all. Drag a city by its grip, or move it with the arrow keys, to put them in the order you want. |

The city, your other time zones and the **Title** are in the **General** tab, the rest in **What to show**. The **Personalize** tab is [how the widget looks](personalize.md). The title is a name shown on the tile's top border, like the one a section wears (leave it empty for none).

## Notes

- The clock is redrawn every second, whether or not seconds are shown.
- The date has the year only in the **Numbers** format.
- A countdown needs both the day and the time: with only one of them the window says so and does not save. A time that does not happen that day (the hour skipped when summer time begins) is counted as the one after the jump, and the window says which.
- The countdown's bar starts on the day you set it; changing the day starts it again. One that repeats every year counts from the same day the year before.
- The sunrise and sunset are worked out in your browser from the city's coordinates, to within a couple of minutes. A clock saved before this option existed looks its city up when you save its settings. Where the sun does not rise or set that day, none is shown.
