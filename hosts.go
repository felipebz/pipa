package main

import (
	"path"
	"strings"
)

// hostScheme starts the name a path on another machine has in state.json,
// beside this machine's paths.
const hostScheme = "ssh://"

// onHost is the name of path p on host in state.json: ssh://host/path, or p
// itself for this machine ("").
func onHost(host, p string) string {
	if host == "" || p == "" {
		return p
	}
	return hostScheme + host + path.Clean("/"+p)
}

// splitHost undoes onHost.
func splitHost(name string) (host, p string) {
	rest, ok := strings.CutPrefix(name, hostScheme)
	if !ok {
		return "", name
	}
	host, p, _ = strings.Cut(rest, "/")
	return host, "/" + p
}
