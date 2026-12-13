**Choose how each widget is drawn**

### Added
- New in this beta: **a View for each widget**, in the Display group of the Personalize tab. It only offers what the tile can show at its size, and the first view is the one the widget always had.
  - Clock: digital, with hands, the hours over the minutes, or the date in large.
  - Weather: the days, the range of each day on one scale for the week, or the next hours with the chance of rain behind them.
  - Monitoring: a list, a grid with a cell for each service, or how long each check took to answer, drawn as a line.
  - Docker / Podman and Proxmox: a list, a list with the memory of each row as a bar, or a grid.
  - Notepad and Markdown: plain or lined, each line of text on its line, and two more quick styles, yellow paper and blue paper.
  - **Copy to the other widgets…** gives the view only to widgets of the same kind. The others keep their own.
- **A Display group in the Personalize tab**, to choose how the readings are drawn.
  - Figures: the number alone, with a bar, with a ring, or with a small chart of its past.
  - Charts in six ways, in one row: line, area, bars, steps, dots and heat. Pointing at one, or touching it, still says the time and the value.
  - **Color by value**: percentages in green, amber from 70 % and red from 90 %, on Server Health, Docker / Podman, Proxmox and the API widget. It is off until you turn it on.
- **Every widget has a full Personalize tab**, with the widget itself beside the options, drawn with what you pick:
  - Five one-click styles: Normal, Tinted, Solid, Line and Clean.
  - The main color of the figures and charts, and the second color of the charts in service widgets. The Notepad and Markdown have no main color, and the Clock has one in its other views.
  - The background: the theme's, tinted with a strength you choose, a plain color, or none. Over a plain color the text turns light or dark by itself.
  - The border (color, width or none, dashed, one side only), the corners and the letter size. The Notepad and Markdown keep their letter size in **General**.
  - **Copy to the other widgets…** gives one look to the whole dashboard, after asking. It cannot be undone.
  - **Back to the original** returns the tab to its defaults.
- **A button that copies a block of code**, in the Notepad and in Markdown. Point at the block, or touch it, and it appears in its corner. It works with the note locked too.
- **The footer of a widget can be turned off**, to give its room to the rest. The switch is **Show the footer**, in the **What to show** tab of every widget that has one. Its buttons and its link go with it, and a reading that fails is still said.
- **Weather, Time, Monitoring, Docker / Podman, Proxmox, API and Server Health** share the look of the Service widget. One row shows the figures, two rows add a list or a chart and a footer, and a large tile shows everything. A **What to show** tab chooses the parts.
- **Server Health**: the disk, the load, the network and how long the server has been up, a chart of the last hour, and the programs that use the processor most. It can be resized. Network and programs are off until you turn them on, and the programs of the server Lastboard runs on are only for the administrator.
- **Docker / Podman** and **Proxmox**: start, stop and restart from the tile, for accounts allowed to control them. Stopping and restarting ask first.
- **Monitoring**: what is down comes first, and the footer says since when.
- **API**: figures above a list, and a chart of the first figure over the last 30 days. The chart is off until you turn it on; the server then keeps one point an hour, also with no board open.
- **Weather** and **Time** can be resized. Weather gains the next 24 hours, humidity, the chance of rain, sunrise and sunset. Time gains other time zones and the sunrise and sunset of its city.
- **Notepad** and **Markdown**: a letter size, one padlock in the corner that also tells you when something is not saved, and a toolbar that follows the width of the tile. A wide Markdown shows the source beside the preview, and `- [ ]` is drawn as a task box.
- A **Service** widget that reads a self-hosted service through its own API and controls it from the board. The first two services are **AdGuard Home** and **MySpeed**.
- Point at a chart, or touch it, to read the time and the value of each line.
- A permission, **Control services from their widgets**, for the buttons that change something on a service. An account with the full Homelab set gets it when you update; any other keeps it off until you turn it on.
- An API widget made with the AdGuard Home preset offers to become the AdGuard Home widget, keeping its address, credential, place and size. Nothing is converted on its own.

### Changed
- A widget you do not personalize looks as it did.
- Widgets already on your board keep their place, their size and what you had switched off.
- Saving the settings of Server Health no longer changes its size.
- AdGuard Home is no longer in the API widget's list of presets, because it has a widget of its own. The ones you already have keep working.
- All tick boxes look the same.

### Fixed
- The texts that ask before starting or shutting down a machine on the Proxmox page were shown as internal names.
- The border of a tile goes round its title too.
- Service widgets: only one action runs at a time, a reply that is too large is refused instead of read in part, and a tile moved on the board keeps reading.
