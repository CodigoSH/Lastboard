**Sign in with your identity provider**

### Added
- Sign in with an OpenID Connect provider, such as Authentik, with a button on the sign-in page. The provider never creates accounts: the administrator does, and each person connects theirs from **Settings → My Profile**. No two-step code is asked when signing in this way. Off unless the `OIDC_*` variables are set.

### Changed
- Certificate warnings are now chosen in each notification channel, beside outages and new versions. If you had them on, the channels that carry outages keep them. On a new channel they are off.
- Tools, libraries and build images updated.
