**Safer accounts, safer imports and steadier alerts**

### Added
- Each bookmark can choose how its status is checked: automatic, HTTP only or the port only, with the HTTP codes that count as up.
- With 24/7 monitoring on, you are warned before a monitored service's certificate expires: once when it has two weeks left and once when it has expired. A certificate that lasts four weeks or less (a local CA's) gets no early warning, only one if it expires. On a webhook its `status` is `certificate_expiring` or `certificate_expired`, not `down`.
- The status page says why a service did not answer.
- Removing another account's two-step sign-in is written to the log.

### Changed
- A service behind a proxy that answers 502, 503 or 504 now shows as down. Some that showed as up may turn red after updating: they were not answering.
- Your password is now asked to download or restore a backup, to add a user or give a user a new password, to add or remove a passkey, and to turn on two-step sign-in. Renaming a user or changing what they may do does not ask for it. A tab left open from before the update has to be reloaded before it can do these.
- Where your password is asked again, five wrong ones within an hour, not a minute, make the account wait 5 minutes. A right one clears the count.
- After five wrong two-step codes within an hour, the account waits 15 minutes before another code is looked at.
- After any of these waits ends, a single wrong try within the next window makes it wait again; a window with no failures starts over.
- A successful sign-in no longer clears the failed attempts made from the same address; they run out after a minute as before. Failed sign-ins over IPv6 are counted against the whole /64.
- When turning on two-step sign-in, the code has to be typed within 15 minutes of starting, and five wrong ones make it wait 15 minutes.
- Changing your password, or closing your other sessions, ends a sign-in that was waiting for its two-step code.
- A new password given by the administrator also removes the account's passkeys.
- The administrator's own two-step sign-in can no longer be removed from Settings → Users; it is turned off from My Profile, with the password.
- A saved Proxmox secret, agent token, notification token, widget key or Server Health password is only sent to the server it was typed for, not to another one when the address beside it changes.
- A member's agent needs its token and has to answer as an agent each time it is used.
- An account without the local network is also refused the networks the server's own interfaces are on, `0.0.0.0/8` and local addresses written through NAT64.
- A Docker or Proxmox address with a `?` or a `#` is refused when saved.
- A request body has 2 minutes to arrive, 15 for a restore or an import, and an idle connection is closed after 3.
- The web updater installs only a version newer than the one running.

### Fixed

**Backups, imports and updates**
- A backup that can be downloaded can be restored, and past the limit it says so. A restore that cannot rebuild a board fails whole, and a monitoring widget keeps its services.
- A file that would take the server's memory is refused, whether by what its YAML aliases unfold into or by its number of parts.
- Editing an imported bookmark keeps its description and no longer turns its status dot off.
- The copy taken before an upgrade keeps the changes still in the database log and is not taken of a running database.
- A reset also deletes the copies of the database taken before updates.
- The installer checks, tries and installs the download from a folder only root can write to, and with no terminal to ask on it keeps its defaults instead of stopping.

**Alerts and status checks**
- An alert counts only once a channel takes it, so a service already down, a restart, a failing channel or a channel turned on late no longer lose it.
- A channel pointed somewhere else is told again what it has to know, one slow account no longer delays the others, and an alert on its way is let finish when the server stops.
- A send that fails is logged without the address it was sent to.
- A status check the server does not answer (rate limit, expired session, proxy in front) no longer turns every dot of the group red.
- Dots are no longer drawn from stale saved colours, and they are asked again when what a bookmark checks changes or a board is shown.
- Outages in the side panel stay current, their cause is shown whole, and the monitoring page says when it could not refresh.

**Boards, widgets and notes**
- Text not saved in the notepad or Markdown is no longer lost when a search, touch mode, switching boards or moving the tile takes it off the screen, and neither widget overwrites what was saved on another device.
- Adding, editing or moving something that the server refuses or cannot take is undone and says why, instead of saying it was saved.
- Switching boards while one is still loading no longer mixes their items or the copies kept of them.
- Preferences, monitoring settings and alert channels send only what changed, one change after another, so quick changes or a second device no longer undo each other.
- Dialogs no longer lose what was typed, send twice or save onto another item when an answer arrives late.
- Code in Markdown is shown as typed, and links with underscores or asterisks are no longer broken.
- A stored title or border setting can no longer add markup or styles of its own to the board, and a form can only be sent to the instance itself.
- A row with three readings drops their labels in a narrow tile instead of running them together.

**Docker and Proxmox**
- Stopping or restarting a container that takes its time is no longer reported as failed, and a failed order is logged.
- A host that cannot be read says why, including that the account may not use the local network.
- Network limits of an account hold on every call, kept connections and cached readings included.
- A Docker widget removed while loading no longer leaves a poll running.

**Accounts and server**
- Limits on wrong passwords and two-step codes hold when many tries arrive at the same moment.
- A wrong password on the system reset says so instead of blaming the connection.
- The Services tab opened by its address no longer stays on Loading.
- Writes wait their turn instead of failing with "database is locked", and the daily removal of old checks no longer holds the others.
- Sessions that have run out are also forgotten where everybody signs in through a proxy.
