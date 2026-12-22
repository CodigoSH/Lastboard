**A new interface, from the board to the last page of Settings**

The first beta of the next generation. Your boards, widgets and settings stay as they are, and the database does not change.

### Added
- **Proxmox**: the tasks of every node in one list, by day, with filters for the ones running and the ones that failed. The memory is drawn beside the CPU.
- **Docker / Podman**: the Logs tab has the containers beside the log, and a filter that leaves only the lines you look for.
- **Monitoring**: the Outages tab draws when each service went down, all of them over the same time.
- **Boards**: put them in order, and choose a widget, with the keyboard. The icon picker has popular icons at hand.

### Changed
- **Proxmox, Docker / Podman and Monitoring** are new pages: one bar with the tabs and the actions, how everything stands in a sentence with its four figures, and lists instead of cards inside cards.
- **Settings**: every page opens with how its subject stands and its main action, and the rest are rows.
- **Updates**: a new window that keeps its size from start to end, shows what the version brings and each step, and offers to try again when it stops. **About** is new too.
- **Meters turn amber from 80%** instead of 60%, on those pages and on the Docker and Proxmox widgets. Limits you set yourself are kept.
- One scale of corners, one typeface for words, buttons without capitals and the same frame for every window. The button that deletes is red.
- **Lowest availability** in Monitoring is that of the last 24 hours, no longer of 30 days.

### Fixed
- Several quick reloads no longer show the board as offline, nor leave Docker and API widgets with an error.
- States and links read well on the light theme, and charts, ranges and log times in Arabic.
- The names of containers and machines are read whole when choosing them for a widget.
- A check for updates that could not be made is no longer announced as up to date.

### Removed
- Storage and tasks in Proxmox, and outages in Monitoring, no longer switch between cards and a table: each has one view.
