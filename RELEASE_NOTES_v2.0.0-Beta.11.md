**Pi-hole, Sonarr, Radarr and qBittorrent, and Home Assistant's lights from the board**

### Added
- **Pi-hole** in the Service widget: what it blocks and for whom, its lists and warnings, and buttons to pause the blocking and update the lists. It needs Pi-hole 6 or later.
- **Sonarr and Radarr**: what comes out next, with its covers, what is downloading, what is missing and what went wrong. You can check for new releases and search for what is missing from the board.
- **qBittorrent**: how fast it goes, what is downloading, what is being shared and why something failed. You can pause and resume everything or one download, and turn the alternative speed limits on and off. It was made with version 5.3; earlier ones have not been tried.
- **Home Assistant**: turn the lights and plugs you choose on and off, and launch your scenes. It is off until you turn it on, and nothing that opens, closes or locks can be moved from the board.
- On a shared dashboard, guests do not see the names of what you download or share, nor your Pi-hole's domains and devices, unless you turn it on, and they never get the buttons.

### Fixed
- **Immich**: when you have chosen albums, the footer says that the latest photo is the one of those albums, instead of passing for the latest of the whole library.
- The connection test of a service says what is missing when it answers but there is nothing to show, instead of only *Connected*.

The [documentation](https://codigosh.com/docs/lastboard/widgets/service) has a page for each service, with what to type to connect it.
