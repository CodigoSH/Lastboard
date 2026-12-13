//go:build !linux && !darwin

package util

// DiskFree has no answer on a system this is not built for. The screen says so
// rather than printing a zero, which reads as a full disk.
func DiskFree(string) (free, total uint64, ok bool) { return 0, 0, false }

// DiskUsage has no answer here either.
func DiskUsage(string) (used, size, avail uint64, ok bool) { return 0, 0, 0, false }
