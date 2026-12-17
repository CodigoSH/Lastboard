**Countdowns in view, a colour for each API value and easier editing**

### Added
- **Clock**: the views other than Countdown say what is left of it, in one quiet line. It can be switched off. The editor warns about a date without a time, and about a time that does not happen that day.
- **API widget**: a colour of its own for each value it reads.
- **Status checks**: **Do not follow redirects** judges the answer of the address itself, so a redirect to a sign-in page can count as down.

### Changed
- In edit mode, the menu and the selection box of a tile sit on its corners and no longer cover its content.
- The menus and lists of the board can be used with the keyboard.
- Bookmarks and sections have one colour for their name instead of two that overlapped.
- The face of the Clock with hands is chosen in **Personalize**, with a row of buttons.
- A new installation writes its starter board in the language chosen during setup. Existing boards do not change.
- A widget added and closed without being saved is removed instead of leaving an empty tile.
- A channel's row shows the result of **Send test** apart from that of the last alert. The test webhook says `"status": "test"`.

### Fixed
- **Clock**: the countdown is centred and fits in one column, and the two dots blink in the Day and Digital views.
- Words stay readable over a see-through background.
- A tile dropped while dragging stays in the column where you left it.
- A check switched off and on again within a day still announces the recovery, and an outage under a minute is given in seconds.
- AdGuard Home and MySpeed answering that they are busy or failing are reported as unreachable.
- Two sections with the same name are no longer merged in the YAML export.
- Narrow and low widgets keep their figures and names whole: Monitoring, service widgets and the head figures of the rest.
