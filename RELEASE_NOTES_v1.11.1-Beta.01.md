**Safer accounts and clearer service checks**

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
- A successful sign-in no longer clears the failed attempts made from the same address; they run out after a minute as before.
- When turning on two-step sign-in, the code has to be typed within 15 minutes of starting.
- Changing your password, or closing your other sessions, ends a sign-in that was waiting for its two-step code.
- The administrator's own two-step sign-in can no longer be removed from Settings → Users; it is turned off from My Profile, with the password.

### Fixed
- Limits on wrong passwords and two-step codes hold when many tries arrive at the same moment.
- The cause of an outage is shown whole instead of being cut short.
- Editing a bookmark that came from an import no longer turns its status dot off.
- The Services tab opened by its address no longer stays on Loading.
