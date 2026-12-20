# Weather Widget

The Weather widget shows the current conditions for a place you choose, the next hours and the days ahead.

## Description

A big temperature with the sky drawn beside it, how the next 12 hours will go as a curve from cold to warm, and a row with the coming days. Five other views put the figures, the hours, the wind or the week first, and **Summary** shows the figures, the hours and the days together.

![Weather Widget](../assets/w-weather.png)

## Data Source

Weather comes from [Open-Meteo](https://open-meteo.com/). There is no API key and no registration. The request is made **by your browser**, not by the Lastboard server, so the browser you read the dashboard on needs to be able to reach `open-meteo.com`.

## Choosing locations

The settings open on their own the first time you add the widget. In the **General** tab, type a city, press **Search**, and pick a result: it joins the **Locations** list. A place is found by its name; there are no coordinates to type. **Until there is one it shows "Choose Location".**

A widget can hold up to **six** locations. Drag one by its grip, or move it with the arrow keys, to put them in order. The first is the one shown until you choose another.

With more than one, the name on the widget's top border becomes a list: press it and choose the location to show. The choice is kept in the browser you made it in, and is not saved with the board. A widget with no title of its own wears the name of the location on show; one with a title of its own shows it followed by the location.

When you add the first location, the widget's title takes its name, unless you have given it one of your own.

## Views

Choose one in **View**, in the **Personalize** tab.

| View | What it shows |
| :--- | :--- |
| **Now** | The temperature, the sky in words, today's high and low, and what it feels like and the wind. The coming days join them when the widget is tall enough, which two rows usually are. From three rows, the next 12 hours too, as a curve coloured by how warm each hour is, with the chance of rain as bars under it. |
| **Figures** | The temperature, then the figures you chose in a grid, three to a row: one row of them at two rows high, two at three, three from four. With no figure chosen, the coming days. |
| **Hours** | A column for each coming hour, from five to thirteen as the widget is wider: its sky, its temperature and its chance of rain. Above them, when rain is more likely than not and until when. |
| **Wind** | A compass whose arrow points where the wind goes, its speed and where it comes from, the gusts and the pressure with where it is heading. From three rows, the next 12 hours of wind and gusts. |
| **Week** | Today and each coming day on a row, its lowest and highest on one scale for the whole week, coloured from cold to warm, with the chance of rain when it is one in five or more. Three days at two rows high, five at three, seven from four. |
| **Summary** | The figures, the coming hours and the days together: [what each size shows](#summary). |

At one row high, every view but **Summary** shows the sky, the temperature and today's high and low.

A view that needs readings the service did not send (the hours, the wind or the forecast) is drawn as **Now** until they come.

### Summary

| Size | What it shows |
| :--- | :--- |
| **One row** | The sky, the temperature and the figures that fit: the high and low first. |
| **Two rows** | The figures, the coming days and a foot. With the forecast off, the hours take its place. |
| **Three rows or more** | The figures, the hours, the coming days and the foot. |

A wider widget has room for more figures: what it feels like, the wind, the humidity and the chance of rain. From four columns the foot adds the sunrise and sunset.

## Configuration Options


| Option | Default | Description |
| :--- | :--- | :--- |
| **Locations** | Empty | Up to six cities, found by searching their name. The first is shown until another is chosen from the widget's name. |
| **Forecast Days** | 5 | How many days the forecast holds, from **1 to 6**. A narrow widget shows two a column at most. |
| **High / Low** | On | Today's. |
| **Feels like**, **Wind**, **Humidity**, **Rain** | On | What it feels like, the wind now, the humidity now and today's chance of rain. |
| **Precipitation**, **UV index**, **Pressure**, **Visibility**, **Dew point**, **Air quality** | Off | Today's rain or snow as an amount, and the other readings now. The UV index and the air quality are said in words too, in green, amber or red. |
| **Air quality index** | European | The scale the air is measured on: European (0 to 100 and over) or the United States' (0 to 500). |
| **Hour by hour** | On | The curve of **Now**, and the chart of the next 24 hours in **Summary**. |
| **Show Forecast** | On | The row of coming days, and the view **Week**. |
| **Icons in colour** | On | The sky drawn in colour; off, in the grey of the theme. |
| **Temperature**, **Wind**, **Precipitation** units | As in the account | °C or °F; km/h, m/s, mph or knots; millimetres or inches. Pressure and visibility follow the account. |
| **Show the footer** | On | Turn it off to give its room to the rest. It comes back only while the forecast cannot be refreshed. |
| **Sky conditions** | On | The sky in words, in the foot of **Summary**. |
| **Sunrise and sunset** | On | Today's, in the foot. |

The first three are in the **General** tab, with the **Title**; the rest are in **What to show**. The figures are shown in the views **Figures** and **Summary**; the coloured icons, in every view but **Summary**. The **Personalize** tab is [how the widget looks](personalize.md). The title is a name shown on the tile's top border, like the one a section wears (leave it empty for none).

## The forecast row

In **Now** and **Summary**, the row starts with **tomorrow** — today is already the big temperature above it. Each day gives its name, an icon and the day's high, with the low beside it when there is room; hover one for the rest:

| Element | Meaning |
| :--- | :--- |
| **Date** | The full weekday, day and month. |
| **Description** | The sky for that day. |
| **High / Low** | The day's maximum and minimum temperature. |
| **Rain** | The chance of rain that day. |
| **Sunrise / Sunset** | Local times for that location. |
| **Wind** | The strongest wind expected that day. |

In **Week**, hover a day's row for the same.

## The hours

The curve of **Now** and the chart of **Wind** run from the current hour to 12 hours later, and the chart of **Summary** to 24 hours later, all in the place's own time. Move the pointer over them, or along them with the arrow keys, to read each hour.

## Notes

- Weather is refreshed every **15 minutes**, and that interval is fixed. A response is reused for those 15 minutes, so several widgets on the same place make one request between them.
- If a request fails the widget retries quietly a couple of times before showing an error state, and tries again at the next refresh.
- Temperatures, wind speeds and amounts of rain follow **Measurement Units** in your preferences (°C, km/h and mm, or °F, mph and inches) unless the widget has units of its own.
- The air quality is asked of Open-Meteo too, at `air-quality-api.open-meteo.com`, and only by a widget that shows it.
