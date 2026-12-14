**Service widgets, and every widget yours**

Widgets show more the bigger they are and can be drawn your way, and a new Service widget reads and controls AdGuard Home and MySpeed from the board.

The Clock, Weather and Server Health widgets already on your board open in a new first view. The Clock and Weather drawings you had are the views **Digital** and **Summary**, under **View** in the **Personalize** tab. Server Health's old drawing is gone: it shows the view **Panel**.

### Added
- A **Service** widget that reads a self-hosted service through its own API and controls it from the board. The first two services:
  - **AdGuard Home**: queries, blocked share, response time, an activity chart, the most blocked domains and busiest clients, and the lists and rules in use. Pause protection for a while or until you turn it back on, and switch safe browsing, parental control and safe search.
  - **MySpeed**: the last test, a chart of the last 24 hours, 7 or 30 days, minimum, average and maximum, and the tests and failures of the period. Run a test now, and pause or resume the automatic tests.
- A button that could change something by accident asks first, saying what will happen. A notice confirms when it is done.
- A permission, **Control services from their widgets**, for the buttons that change something on a service. An account with the full Homelab set gets it when you update; any other keeps it off until you turn it on.
- An API widget made with the AdGuard Home preset offers to become the AdGuard Home widget, keeping its address, credential, place and size. Nothing is converted on its own.
- **Weather, Time, Monitoring, Docker / Podman, Proxmox, API and Server Health** share the look of the Service widget. One row shows the figures, two rows add a list or a chart and a footer, and a large tile shows everything. A **What to show** tab chooses the parts, and the footer can be turned off.
- **Views**: Clock (day with the sun's way, world, countdown, hands and more), Weather (now, figures, hours, wind, week), Server Health (panel, rings, cores, disks, network), Monitoring (list, grid, response times), Docker / Podman and Proxmox (list, memory bars, grid), Notepad and Markdown (plain or lined).
- **Server Health**: disks, load, network and uptime, a chart of the last hour and the programs that use the processor most. It can be resized. Network and programs are off until you turn them on, the programs of the server Lastboard runs on are only for the administrator, and other accounts see the disks numbered, without paths or device names.
- **Docker / Podman** and **Proxmox**: start, stop and restart from the tile, for accounts allowed to control them. Stopping and restarting ask first.
- **API**: figures above a list, and a chart of the first figure over the last 30 days. The chart is off until you turn it on; the server then keeps one point an hour, also with no board open.
- **Weather** and **Time** can be resized. Weather gains the next hours, humidity, the chance of rain, sunrise and sunset, air quality and units chosen per widget. Time gains other time zones, which say their day and can be reordered.
- **Personalize** for widgets, bookmarks and sections, with a preview beside the options: quick styles, colors, background, border, corners, letter size, title position and color, transparency, shadow and, on widgets, density.
- **Figures and charts**: the number alone or with a bar, ring, gauge or small chart; lines, area, bars, steps, dots or heat map; color by value, and your own warning limits. Point at a chart, or touch it, to read the time and each value.
- **Saved styles**: keep a look under a name in your account and apply it again to the same kind of element.
- **Notepad** and **Markdown**: a letter size, one padlock in the corner that also tells you when something is not saved, a toolbar that follows the width of the tile and a button that copies a block of code. A wide Markdown shows the source beside the preview, and `- [ ]` is drawn as a task box.
- Columns of the board are chosen with a small board that follows the number.
- A new installation or account starts with one board of the basics.

### Changed
- Widgets already on your board keep their place, their size and what you had switched off.
- The settings windows of widgets, bookmarks and sections, and Settings, are drawn the same way, and all tick boxes look the same.
- The API widget has one form and no ready-made presets. It keeps a key of its own on the server, written where it goes with `{{key}}`. Widgets made with a former preset keep working and open in the same form.
- AdGuard Home is no longer in the API widget, because it has a widget of its own. The ones you already have keep working.

### Fixed
- The status dot of a bookmark is much easier to hit, with a wider area on touch screens, and a tap opens the service panel without a tooltip on top.
- The texts that ask before starting or shutting down a machine on the Proxmox page were shown as internal names.
- The border of a tile goes round its title too.
- An account that cannot edit its board is no longer told to open edit mode.

### Security
- Built with Go 1.27.5, which fixes GO-2026-7052 in the Go standard library: excessive CPU use in `ReverseProxy` when a backend sends a very large number of trailers.
