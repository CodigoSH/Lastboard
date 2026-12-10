# Personalize a widget

Every widget has a **Personalize** tab in its settings, where you choose its colors, its background, its border and the size of its letters. Nothing has to be chosen: a widget you leave alone looks like the rest of the board.

Open it in edit mode: the tile's **⋮** menu, **Edit**, **Personalize**. Beside the options is your own widget, with the data it has on the board, drawn with what you pick. Nothing changes on the board until you press **Save Changes**.

## Quick style

Five styles that set the colors, the background and the border at once. They leave the letter size and what you chose under [Display](#display) as they are. Change anything you like afterwards.

| Style | What it does |
| :--- | :--- |
| **Normal** | The theme's own look. |
| **Tinted** | A light tint of one color, with a border to match. |
| **Solid** | A plain dark background, with no border. |
| **Line** | A colored line down one side and square corners. |
| **Clean** | No background and no border: the widget sits straight on the board. |

## Display

How the readings are drawn. Only what the tile can show at its size is offered: a ring needs a percentage, and a mini chart needs a past.

| Option | Choices | Where |
| :--- | :--- | :--- |
| **Figures** | **Number only**, **With a bar**, **Ring**, **Mini chart** | The bar and the ring, on percentages. The mini chart, on Server Health, on the figures a [service](service.md) keeps a history of, and on the first figure of an [API widget](api.md) with its chart turned on. |
| **Chart** | **Line**, **Area**, **Bars**, **Steps**, **Dots**, **Heat** | Any widget with a chart on the tile. |
| **Color by value** | Off | Percentages in green, amber from 70 % and red from 90 %, on Server Health, Docker, Proxmox and the API widget. |

- A ring gets smaller, or is left out, where it does not fit beside its value.
- **Bars** always start at zero, so a temperature that changes little looks flat. A line shows it better.
- In **Heat** each square is a reading, stronger the higher it is. Each series has its own scale.
- Pointing at the chart, or touching it, says the time and the value in all six.

## Options

| Option | Default | Description |
| :--- | :--- | :--- |
| **Main color** | The theme's | The highlighted figure, the bars and the main line of a chart. Not on the Clock, the Notepad or Markdown, which have none of them. |
| **Second chart color** | Gray | The other line or bar of a chart. On the [Service widget](service.md), whose charts have two. |
| **Background** | The theme's | The theme's, **Tinted** with a color, a **Plain color**, or **None**. |
| **Background color** | Blue | For a tinted or a plain background. |
| **Strength** | 14 % | How much of the color a tinted background takes, from 6 to 40 %. |
| **Border Color** | The theme's | It goes round the name on the tile's top border too. |
| **Border Width** | Thin | None, Thin, Regular or Thick. |
| **Style** | Solid | Solid, Dashed, or One side only. |
| **Corners** | The theme's | Square, the theme's, or Rounded. |
| **Letter size** | Medium | Small, Medium or Large. The Notepad and Markdown have theirs in **General**. |

Each color row has ten colors and, at the end, one that opens your device's own color picker. The first one, split in two, goes back to the theme's.

## Good to know

- **Text stays readable.** Over a plain color the widget writes in white or in near-black, whichever reads better, in the light theme and in the dark one.
- **Pale colors are deepened in the light theme**, for the main and the second color, so a yellow figure is not lost on white.
- **While you edit the board** every tile wears the edit look. Yours comes back when you leave edit mode.

## The same look on the whole dashboard

**Copy to the other widgets…** gives what is on screen to every widget of the dashboard, after asking. It takes the place of the look each one had, and there is no undo. Their data and their options are not touched, and neither are bookmarks and sections, which have [their own border](../getting-started/bookmarks.md).

**Back to the original** puts every option of the tab back to its default. Press **Save Changes** to keep it.
