# Weather Widget

The Weather widget shows the current conditions for a place you choose, the next 24 hours and the days ahead.

## Description

The current temperature with as many figures beside it as the widget has room for, a chart of the next 24 hours and a row with the coming days.

![Weather Widget](../assets/w-weather.png)

## Data Source

Weather comes from [Open-Meteo](https://open-meteo.com/). There is no API key and no registration. The request is made **by your browser**, not by the Lastboard server, so the browser you read the dashboard on needs to be able to reach `open-meteo.com`.

## Choosing a location

The settings open on their own the first time you add the widget. Type a city, press **Search**, and pick a result — the coordinates fill in for you. You can also type the latitude and longitude yourself, which is the way to point the widget at somewhere no search will find.

The coordinates are what the widget actually uses. **Until they are set it shows "Choose Location".** The city name is only a label: change it and the weather stays the same.

When you pick a city, the widget's title takes its name, unless you have given it one of your own.

## What each size shows

Drag the corner in Edit Mode to resize it. It is at least two columns wide.

| Size | What it shows |
| :--- | :--- |
| **One row** | The sky, the temperature and the figures that fit: the high and low first. |
| **Two rows** | The figures, the coming days and a foot. With the forecast off, the hours take its place. |
| **Three rows or more** | The figures, the hours, the coming days and the foot. |

A wider widget has room for more figures: what it feels like, the wind, the humidity and the chance of rain. From four columns the foot adds the sunrise and sunset.

## Configuration Options


| Option | Default | Description |
| :--- | :--- | :--- |
| **City** | Empty | The name shown on the widget, and what the search box looks up. |
| **Coords** | Empty | Latitude and longitude. Filled in by the search, editable by hand. |
| **Forecast Days** | 5 | How many days the forecast holds, from **1 to 6**. A narrow widget shows two a column at most. |
| **High / Low** | On | Today's, as a figure or in the foot. |
| **Feels like and wind** | On | Two figures. |
| **Humidity and rain** | On | Two figures: the humidity now, and today's chance of rain. |
| **Hour by hour** | On | The chart of the next 24 hours. |
| **Show Forecast** | On | The row of coming days. |
| **Show the footer** | On | Turn it off to give its room to the rest. It comes back only while the forecast cannot be refreshed. |
| **Sky conditions** | On | The sky in words, in the foot. |
| **Sunrise and sunset** | On | Today's, in the foot. |

The first three are in the **General** tab, with the **Title**; the rest are in **What to show**. The **Personalize** tab adds a border color and a border width (Thin, Regular or Thick) for the widget's card. The title is a name shown on the tile's top border, like the one a section wears (leave it empty for none).

## The forecast row

The row starts with **tomorrow** — today is already the big temperature above it. Each day gives its name, an icon and the day's high, with the low beside it when there is room; hover one for the rest:

| Element | Meaning |
| :--- | :--- |
| **Date** | The full weekday, day and month. |
| **Description** | The sky for that day. |
| **High / Low** | The day's maximum and minimum temperature. |
| **Rain** | The chance of rain that day. |
| **Sunrise / Sunset** | Local times for that location. |
| **Wind** | The strongest wind expected that day. |

## The hours

The chart runs from the current hour to 24 hours later, in the place's own time. Move the pointer over it to read the temperature at each hour.

## Notes

- Weather is refreshed every **15 minutes**, and that interval is fixed. A response is reused for those 15 minutes, so several widgets on the same coordinates make one request between them.
- If a request fails the widget retries quietly a couple of times before showing an error state, and tries again at the next refresh.
- Temperatures and wind speeds follow **Measurement Units** in your preferences: °C and km/h, or °F and mph.
- This widget has no resize handle in Edit Mode: it keeps the size it was added at, and its contents scale to fit.
