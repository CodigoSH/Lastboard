package database

import (
	"database/sql"
	"fmt"
)

// Signing in with an OpenID Connect provider.
//
// user_identities is the account at the provider each account here has joined,
// named as the provider names it: its issuer and subject. The email is only for
// showing. No account is ever created from the provider's side.
//
// oidc_flows is a sign-in that has gone to the provider and not come back, by
// the hash of its state: what it was for and the secrets its answer must match.
const oidcTables = `
CREATE TABLE IF NOT EXISTS user_identities (
	user_id      INTEGER PRIMARY KEY,
	issuer       TEXT NOT NULL,
	subject      TEXT NOT NULL,
	email        TEXT NOT NULL DEFAULT '',
	linked_at    INTEGER NOT NULL,
	last_used_at INTEGER,
	UNIQUE(issuer, subject),
	FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS oidc_flows (
	state_hash   TEXT PRIMARY KEY,
	user_id      INTEGER,
	nonce        TEXT NOT NULL,
	verifier     TEXT NOT NULL,
	redirect_uri TEXT NOT NULL,
	remember     INTEGER NOT NULL DEFAULT 0,
	expires_at   INTEGER NOT NULL,
	FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);`

// migrateOIDC creates the tables. Nobody is joined to a provider until they do it.
func migrateOIDC(db *sql.DB) error {
	if _, err := db.Exec(oidcTables); err != nil {
		return fmt.Errorf("oidc (tables): %w", err)
	}
	return nil
}
