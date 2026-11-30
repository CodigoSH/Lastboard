package api

// SetMaxBackupBytes lowers the ceiling of a backup for a test, and returns what
// puts it back.
func SetMaxBackupBytes(n int) func() {
	before := maxBackupBytes
	maxBackupBytes = n
	return func() { maxBackupBytes = before }
}
