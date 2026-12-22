# Personalize a widget

Every widget has a **Personalize** tab in its settings, where you choose its colors, its title, its background, its border and the size of its letters. Nothing has to be chosen: a widget you leave alone looks like the rest of the board.

Open it in edit mode: the tile's **⋮** menu, **Edit**, **Personalize**. Beside the form, on every tab, is your own widget with the data it has on the board, drawn with what you pick and write as you go, the title and **What to show** included. Above it, the sizes to try the preview at; under it, on one row, **Save as a style** (+), **My styles** (the palette) and **Save**. Nothing changes on the board until you press **Save**. What has to be asked somewhere else — another city's weather, another server or service, another address — shows once it is saved.

![The Personalize tab, with the widget drawn beside it](../assets/w-p-look.png)

## Quick style

Five styles that set the colors, the background and the border at once. They leave the letter size and what you chose under [Display](#display) as they are. Change anything you like afterwards. The Notepad and Markdown have two more: **Yellow paper** and **Blue paper**, a sheet of that color with dark letters.

| Style | What it does |
| :--- | :--- |
| **Normal** | The theme's own look. |
| **Tinted** | A light tint of one color, with a border to match. |
| **Solid** | A plain dark background, with no border. |
| **Line** | A colored line down one side and square corners. |
| **Clean** | No background and no border: the widget sits straight on the board. |

## Display

How the widget and its readings are drawn. Only what the tile can show at its size is offered: a ring needs a percentage, and a mini chart needs a past.

| Option | Choices | Where |
| :--- | :--- | :--- |
| **View** | See [Views](#views) | The Clock, Weather, Monitoring, Docker, Proxmox, the Notepad and Markdown. |
| **Figures** | **Number only**, **With a bar**, **Ring**, **Gauge**, **Mini chart** | The bar, the ring and the gauge, on percentages. The mini chart, on the figures a [service](service.md) keeps a history of and on the first figure of an [API widget](api.md) with its chart turned on. [Server Health](telemetry.md#how-the-views-are-drawn) offers what each of its views can draw. |
| **Chart** | **Line**, **Area**, **Bars**, **Steps**, **Dots**, **Heat** | Any widget with a chart on the tile. |
| **Smooth line** | Off; on in Server Health | The lines of a chart, and the mini chart, bend through their readings instead of going straight from one to the next. |
| **Mark the highest and the lowest** | Off | A point with its value on the highest and the lowest reading of the chart's first line: on the [Service](service.md), [API](api.md) and Server Health widgets, and on Weather in **Summary**. |
| **Line where it turns red** | Off; on in Server Health | A dashed red line across the chart, at the value where its figure turns red, with a faint band on the side that is too much: on Server Health, from its [Warnings](#warnings), and on an [API widget](api.md) whose charted figure is a percentage. |
| **Figures written** | **Round**, **Fixed width**, **Thin** | The letters of the figures, large and small. Every widget but the Notepad and Markdown. |
| **Color by value** | Off | Percentages in green, amber and red, from where each figure says in [Warnings](#warnings): on Docker, Proxmox and the API widget. Server Health is colored always. |

- A ring gets smaller, or is left out, where it does not fit beside its value. So does a gauge.
- The **Gauge** is three quarters of a circle, green, amber or red by where its figure stands, from its [Warnings](#warnings) or, where it has none, from 70 and 90.
- **Mark the highest and the lowest** and **Line where it turns red** draw on a chart of lines, areas, steps or dots; not on **Bars** or **Heat**.
- With **Line where it turns red** on, the chart is always tall enough for the line, even while the readings are far below it.
- Until you choose under **Figures written**, none is marked and each widget writes its figures its own way.
- **Bars** always start at zero, so a temperature that changes little looks flat. A line shows it better.
- In **Heat** each square is a reading, stronger the higher it is. Each series has its own scale.
- Pointing at the chart, touching it, or moving along it with the arrow keys says the time and the value in all six.
- In every choice of this tab (views, figures, charts, colours, borders), the arrow keys move to the next option and choose it.

### Warnings

Under **Color by value**, each figure with a percentage has its own pair of boxes: from where it turns **amber** and from where it turns **red**. They show while the box is on, and always on Server Health, which colors its figures in every view.

| Widget | Figures | Usual values |
| :--- | :--- | :--- |
| **Docker**, **Proxmox** | CPU on Docker; CPU, RAM and disk on Proxmox | Amber from 60 %, red from 90 %. Their bars use these even with the box off. |
| **API widget** | Each percentage it reads | Amber from 70 %, red from 90 %. |
| **Server Health** | CPU, RAM, temperature, disk | 60 % and 80 % for CPU and RAM, 50 °C and 70 °C for the temperature, 75 % and 90 % for the disk. |

- A box left empty keeps the usual value.
- The arrow beside them says which way the figure gets worse. **↑** is the usual: amber comes before red as it climbs. **↓** is for a figure that is worse as it falls, such as a battery or the space that is left: amber is above red, and both have to be written.
- A percentage goes from 0 to 100. The temperature is typed in the unit of your preferences.
- A [saved style](#saved-styles) does not carry them: each widget keeps its own.

### Views

The first of each widget is the one it shows while nobody chooses another.

| Widget | Views |
| :--- | :--- |
| **Clock** | **Day**, the time with the sun's way and the week; **World**, your time zones on one line of hours; **Countdown**, the time left to a day you set; **With hands**, a face whose second hand shows when the seconds are on; **Stacked**, the hours over the minutes; **Date**, the day of the month large, with its month above and the weekday and time below; **Digital**, the time large with the date, the city and your other time zones. See [the Clock widget](clock.md#views). |
| **Weather** | **Now**, the temperature large with the next 12 hours as a curve; **Figures**, the readings you chose in a grid; **Hours**, a column an hour with its rain; **Wind**, a compass with the gusts and the pressure; **Week**, a row a day with its lowest and highest on one scale; **Summary**, the figures, the coming hours and the days together. See [the Weather widget](weather.md#views). |
| **Monitoring** | **List**; **Grid**, a cell a service, red when it is down; **Latency**, how long each of the last checks took, drawn as a line, with a red mark where one got no answer. |
| **Docker** and **Proxmox** | **List**; **With bars**, the memory each one uses as a bar in its row; **Grid**, a cell each. In the grid, starting and stopping are in the foot. |
| **Notepad** and **Markdown** | **Plain**; **Lined**, ruled like a notebook, each line of text on its line. |
| **Server Health** | **Panel**, **Rings**, **Cores**, **Disks** and **Network**: see [its views](telemetry.md#views). |

A [saved style](#saved-styles) does not carry the view: each widget keeps its own.

## Options

| Option | Default | Description |
| :--- | :--- | :--- |
| **Main color** | The theme's | The highlighted figure, the bars and the main line of a chart. On the Clock, the dots of the time and the line of the minute, the working hours and now in **World**, the countdown's bar, the second hand, the minutes or the month, and the dots of **Digital**. Not on the Notepad or Markdown, which have none of them. |
| **Second chart color** | Gray | The other line or bar of a chart. On the [Service widget](service.md), whose charts have two, on Weather's rain in **Now** and **Hours**, blue until you choose, and on Server Health's RAM and upload, indigo until you choose. |
| **Background** | The theme's | The theme's, **Tinted** with a color, a **Plain color**, or **None**. |
| **Background color** | Blue | For a tinted or a plain background. |
| **Strength** | 14 % | How much of the color a tinted background takes, from 6 to 40 %. |
| **Transparency** | 0 % | How much of the board shows through the background, up to 90 %. Not with **None**. |
| **Shadow** | Soft | **None**, the theme's **Soft** one, or **Strong**. |
| **Text color** | The theme's | The words and figures of a widget. The quiet ones take a fainter shade of it. Bookmarks and sections have only **Title color**. |
| **Color of each value** | The theme's | On the API widget: a color of its own for each value it reads. It wins over the main color; a value in amber or red under **Color by value** wins over both. Saved styles do not carry it. |
| **Position**, under **Title** | On the border | The title **On the border**, **Filled** with a color there, **Inside** the tile, or **Hidden**. Offered when the widget has a title. |
| **Title shape**, under **Title** | Round | The pill of a title **On the border** or **Filled**: **Round**, **Soft** corners, **Square**, **Text only** (the letters on the border line, which breaks for them; not for a filled one), or **As the tile**, which follows **Corners**. |
| **Title color** | Gray | The title, or what a **Filled** one is filled with: your main color until you choose. |
| **Border Color** | The theme's | It goes round the name on the tile's top border too. |
| **Border Width** | Thin | None, Thin, Regular or Thick. |
| **Style** | Solid | Solid, Dashed, or One side only. |
| **Corners** | The theme's | Square, the theme's, or Rounded. |
| **Density** | Normal | **Compact**, **Normal** or **Roomy**: the air round the figures, charts and rows. Not on the Notepad and Markdown, or on views with neither. |
| **Letter size** | Medium | Small, Medium or Large. The Notepad and Markdown have theirs in **General**. |

Each color row has ten colors and, at the end, one that opens your device's own color picker. The first one, split in two, goes back to the theme's.

## Bookmarks and sections

A [bookmark](../getting-started/bookmarks.md) and a section have the same tab, with what applies to them. Their settings show on the side the one you are editing, drawn with what you pick and write, and nothing changes on the board until you press **Save**.

| Option | What it does |
| :--- | :--- |
| **Quick style** | **Normal**, **Tinted**, **Solid**, **Line** or **Clean**, as [above](#quick-style). |
| **Title color** | The name under, over or inside a bookmark, and the title of a section. |
| **Position**, under **Title** | On a section: its title **On the border**, **Filled** or **Hidden**. |
| **Title shape**, under **Title** | As on a widget, for a section and for a bookmark whose name is on the border. |
| **Background**, **Background color**, **Strength**, **Transparency**, **Shadow** | As on a widget. |
| **Border Color**, **Border Width**, **Style**, **Corners**, **Letter size** | As on a widget. The letter size is that of the title. |

The buttons under the preview are the same: [saved styles](#saved-styles) serve widgets, bookmarks and sections alike. **Back to the original**, the first row of **My styles**, puts them as the theme draws them, after you confirm.

## Size

Above the preview are the usual sizes, one icon each, and **Custom**, which swaps them for a grid of every size: click a cell, or drag over the grid and let go where you want it. The preview is redrawn at that size, because a widget shows different things in a small tile and in a large one. Once you try another size, buttons show at the top of the preview, only the ones that apply: **Undo** and **Redo** step through the sizes you have tried, and **Back to the current size** returns to the one the widget has on the board now. They only move the preview: nothing on the board changes until you press **Save**.

The size you pick is the size the widget takes when you press **Save**, if the board has room for it. Under the buttons a card says what to know about the size you are trying. The change of size (for example 3 × 4 → 2 × 2) shows on the opposite side to the buttons. In amber, when the board cannot give it: another item is in that space, it would go past the edge of the board, or the widget cannot be that small (and what the least is). In blue, for a section, how many items would leave it. In green, when it can and will be applied when you save. A section that gets smaller shows what stays inside it and, in a strip under it, what would go to the board. If you save a size the board cannot give, **Save** asks whether to keep everything else and leave the size as it is; a section that would let go of items asks first. Bookmarks have no size to choose.

## Good to know

- **Text stays readable.** Over a plain color the widget writes in white or in near-black, whichever reads better, in the light theme and in the dark one.
- **Pale colors are deepened in the light theme**, for the main and the second color, so a yellow figure is not lost on white.
- **While you edit the board** every tile wears the edit look. Yours comes back when you leave edit mode.
- **When a widget appears**, its chart lines draw themselves and its rings, gauges and bars fill, once. Not when you have asked your system for less motion.

## Saved styles

A style is the whole look on screen, kept under a name in your account: it is there on every dashboard and every device you sign in on, and your backup carries it. Each one is marked **Widget**, **Bookmark** or **Section**, after what it was saved from, and can only be applied to that kind.

- **Save as a style** (+) keeps what is on screen. Name it and press Enter.
- **My styles** (the palette) lists them all; those of another kind are greyed out. Click one and confirm to put it on what you are editing; press **Save** to keep it there.
- **Edit** renames a style and, with **Also replace its look with the current one** ticked, changes it to what is on screen. Tiles that already wear it stay as they are.
- **Delete** asks first. Tiles that wear it stay as they are.

A style carries everything in the tab except the **View** and the **Warnings**, which belong to each widget. Its data and its options are never touched. You can keep up to 50.

**Back to the original**, the first row of **My styles**, puts every option of the tab back to its default after you confirm. Press **Save** to keep it.
