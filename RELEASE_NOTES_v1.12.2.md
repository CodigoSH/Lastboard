**Mute a service's alerts, weather in several places and sizes tried before saving**

### Added
- **Mute a service's alerts** from its panel on the status page: for 1, 5 or 10 minutes, a time of your own, or until you turn them back on. Checks and history go on, and a service still down when the mute ends is told of then.
- **Weather**: up to six locations in one widget, chosen from the name on the tile.
- **Try a size before saving**: the settings of a widget or a section draw it at any size, with undo and redo, and say whether the board has room for it. The size you pick is applied when you save.
- **Title shape** in **Personalize**, for widgets, sections and bookmarks: round, soft corners, square, text only or as the tile.
- **Certificate warning**: a switch, and the number of days before the expiry, from 1 to 90, for each account.

### Changed
- **The certificate warning is now off until you turn it on**, also on an installation that is updated. If you want to go on receiving it, switch it on in **Settings → Notifications → Alerts**, which shows once you have a channel. The status page still lists certificates about to expire.
- The days of the certificate warning hold for every certificate. One that lasts a few weeks or less no longer has a rule of its own.
- Searches ignore accents: `cafe` finds *Café* on the board, in the lists of Docker, Proxmox and the status page, and in the pickers.
- **Weather**: a location is found by its name. The latitude and longitude fields are gone, and the location you had is kept.
- **Proxmox**: the **System log** tab shows only when the token has `Sys.Syslog`.
- Saved styles, **Back to the original** and **Save** share one row under the preview.
- Every label of the interface has the same softly squared corners. The titles of your tiles stay as they were.
- **Settings → Data** says that a backup does not include the monitoring history, and that the YAML export holds bookmarks and sections.
- On a phone, a new version is a red dot in the settings menu.

### Fixed
- The settings menu works from the keyboard, focus shows on every button, and Tab no longer reaches the board behind the window. On a phone the menu shows the open section.
- In the settings, the windows and the Docker, Proxmox and status pages, text in the accent colour and in green is easier to read in the light and dark themes, whatever accent you pick. Small labels in the settings and in sections are larger, and the help and show password buttons are easier to press on a touch screen.
- **Server health**: 100% and 100 °C are no longer cut beside a ring or a dial, and the two speeds of a narrow network tile no longer overflow.
- The cards of the Docker, Proxmox and status pages fill the whole row.
- The preview of a bookmark inside a section shows its whole name.
