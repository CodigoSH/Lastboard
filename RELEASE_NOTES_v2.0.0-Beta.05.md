**Share a dashboard, read-only**

### Added
- The administrator can show a dashboard to other accounts, read-only. **Share**, in Manage dashboards, opens a page to choose who sees it and what each person sees of it, with a view of the dashboard as they will get it.
- What a person may not see never leaves the server. Widgets with data of your server and your services are hidden until you turn them on.

### Changed
- Renaming an account, changing its permissions or removing its second step asks for the administrator's password. Renaming yourself asks for your own.
- Turning on two-step sign-in closes the account's other sessions, and signing out ends the notifications of that browser.
- An account can store 128 MiB of new icons a day and keep 50 live connections open.
- The database is no longer readable by the other accounts of the machine. A copy made by another user of the machine needs to be in its group.
- Behind HTTPS, the browser is told to use it for the address Lastboard is served from, and no longer for its subdomains.
- Container memory leaves out the file cache, as `docker stats` does.
- The response chart of a week or a month opens faster, the board is sent compressed, and live widgets use less processor.

### Fixed
- Updating from one of the first versions no longer leaves the board empty.
- Stopping the server no longer records the services as down.
- Muted services are still muted after a restore.
- Widgets inside a section keep to its space, and a deleted item no longer comes back while a change is being saved.
- Slow Docker logs and Proxmox tasks arrive instead of being asked for again and again.
- What could not be read is said, instead of being shown as if all were well.
- The top bar can be used from the keyboard, and quiet text and words on the accent colour are easier to read.
- The tick box of a bookmark inside a section looks like every other one.
- The installer checks the port before it stops anything, starts a stopped service again and stays on the betas.

### Security
- The live connection of a page closes with its session, its account or its permission.
- A client that stops reading its answer is cut off, and imports are read one at a time.
- With sign-in through a proxy, a person with no account does not get the session left in the browser.
- `golang.org/x/net` is updated to v0.65.0.
