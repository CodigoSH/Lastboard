**Set up your identity provider from Settings**

### Added
- The sign-in provider can now be set up in **Settings → Users → Identity provider**, with no environment variables and no restart. Lastboard checks that the provider answers before saving, asks for your password, and never shows the client secret again. If the `OIDC_*` variables are set, they still come first.
- The provider saved there, with its client secret, is part of backups.
