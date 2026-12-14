**A clearer list of saved styles**

Every saved style now shows what it is for, and nothing on a look is replaced without asking first. This beta also carries everything in Beta.13 to Beta.16.

### Added
- Personalize: text color, title position and color, transparency, shadow and, on widgets, density
- Saved styles: keep a look under a name in your account, put it on what you are editing, rename, replace or delete it
- A new installation or account starts with one board of the basics

### Changed
- My styles lists every saved style with a tag of its kind: widget, bookmark or section. One of another kind is greyed out and cannot be applied; one saved before Beta.16 is offered on all three
- Applying a saved style, deleting it and going back to the original look ask first
- Copying a style to every tile of its kind is gone
- The window of saved styles looks like the other dialogs
- Under the preview, three buttons (save as a style, my styles, back to the original) take the place of the two there were
- The API widget has one form and no ready-made presets; it keeps a key of its own on the server, written where it goes with `{{key}}`. Widgets made with a former preset open in the same form
- The demo has five dashboards, each about something else
- Accounts that are not administrators see the server's disks numbered, without paths or device names

### Fixed
- Saving a clock while its cities are still being looked up can no longer write it into another widget
- Weather: pointing at the Now and Wind curves reads the right hour
- In a container, the files the runtime mounts no longer show up as disks
- Remote servers: a disk mounted twice is listed once, and a core switched off no longer hides the ones after it
- A service sign-in saved without a colon stays secret
- With the keyboard: the button that copies a block of code can be reached, the column count keeps the focus while stepping, and the bookmark's options answer to the arrow keys
- A city or a server reading that could not be fetched is asked for again
- On a touch screen, a tap on the status dot opens the service panel alone, without the tooltip on top
- The status dot of a bookmark is much easier to hit, with a wider area on touch screens, and it grows a little under the pointer
- The small clock keeps its date whole, and a two-row weather shows the coming days
- An account that cannot edit its board is no longer told to open edit mode
- The headings over a figure's limits fit on one line
