//go:build !windows

package main

// allowForeground does nothing: only Windows keeps the foreground from other processes this way.
func allowForeground() {}
