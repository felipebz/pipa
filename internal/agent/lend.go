package agent

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/felipebz/pipa/internal/gateway"
)

// Gateway is this machine's auth gateway, for the omp of a Host to use the
// models of the accounts here. It reaches it through the tab's own ssh, which
// listens on the host's loopback.
type Gateway struct {
	// Port is the gateway's, on 127.0.0.1 here.
	Port int
	// Token is the host's. It goes to the host through ssh's input, into a file
	// of the user's that is gone once omp read it: no argument, variable or log
	// has it.
	Token string
	// Providers are those the gateway offers.
	Providers []string
	// Later gives the token and the providers when they are not here yet: only
	// the omp of a conversation waits for them.
	Later func() (*Gateway, error)
}

// Ready is g with its token.
func (g *Gateway) Ready() (*Gateway, error) {
	if g.Later == nil {
		return g, nil
	}
	return g.Later()
}

//go:embed lend.ts
var lendExtension string

// tunnelTimeout bounds the wait for ssh to say how the tunnel went, once the
// script there runs: it knows by then.
const tunnelTimeout = 10 * time.Second

// tunnel is how the port ssh was asked to open on the host went, from its messages.
type tunnel struct {
	allocated *regexp.Regexp

	once sync.Once
	// known closes when it is known; port is then the host's, 0 when it refused.
	known chan struct{}
	port  int
	// refused is what ssh said of the refusal.
	refused string
}

var tunnelRefusedRe = regexp.MustCompile(`(?m)^.*(?:remote port forwarding failed|administratively prohibited).*$`)

func newTunnel(here int) *tunnel {
	return &tunnel{
		allocated: regexp.MustCompile(fmt.Sprintf(`Allocated port (\d+) for remote forward to 127\.0\.0\.1:%d\b`, here)),
		known:     make(chan struct{}),
	}
}

// look reads ssh's messages so far.
func (t *tunnel) look(text []byte) {
	if m := t.allocated.FindSubmatch(text); m != nil {
		t.once.Do(func() { t.port, _ = strconv.Atoi(string(m[1])); close(t.known) })
	} else if line := tunnelRefusedRe.Find(text); line != nil {
		t.once.Do(func() { t.refused = strings.TrimSpace(string(line)); close(t.known) })
	}
}

func (t *tunnel) wait() (int, error) {
	select {
	case <-t.known:
	case <-time.After(tunnelTimeout):
	}
	select {
	case <-t.known:
		if t.port != 0 {
			return t.port, nil
		}
		return 0, &HostError{Kind: HostNoTunnel, Detail: t.refused}
	default:
		return 0, &HostError{Kind: HostNoTunnel}
	}
}

// sshArgs asks for the tunnel, for a port the host has free.
func (g *Gateway) sshArgs() []string {
	return []string{
		"-R", fmt.Sprintf("127.0.0.1:0:127.0.0.1:%d", g.Port),
		"-o", "ClearAllForwardings=no",
		// The port comes in a message.
		"-o", "LogLevel=INFO",
		// In a connection the user's terminals share, the tunnel would outlive the tab.
		"-o", "ControlPath=none",
	}
}

// remoteLend is the part of the remote script that takes the files omp runs
// with there, into a folder of the user's alone. It says "send" first, with the
// providers the omp there offers by itself and those its config turns off, and
// reads the sizes and then the files, to the byte: what follows is omp's.
func remoteLend() []string {
	return []string{
		// The tunnel is on loopback: no proxy leads there.
		`NO_PROXY=${NO_PROXY:-$no_proxy}; NO_PROXY=${NO_PROXY:+$NO_PROXY,}127.0.0.1; no_proxy=$NO_PROXY; export NO_PROXY no_proxy`,
		`p=$(omp models --json --kind all </dev/null 2>/dev/null | grep -o '"provider": *"[^"]*"' | sort -u | tr -d '\n')`,
		`o=$(omp config get disabledProviders --json </dev/null 2>/dev/null | tr -d '\n')`,
		`u=$(umask); umask 077`,
		`t=$XDG_RUNTIME_DIR; [ -d "$t" ] && [ -w "$t" ] || t=${TMPDIR:-/tmp}`,
		`d=$(mktemp -d "$t/pipa-$` + runEnv + `-XXXXXX") || exit 1`,
		`say "send $p $o"`,
		`read -r a b c`,
		`dd bs=1 count="$a" of="$d/lend.ts" 2>/dev/null`,
		`dd bs=1 count="$b" of="$d/config.yml" 2>/dev/null`,
		`dd bs=1 count="$c" of="$d/gateway.json" 2>/dev/null`,
		// Cut short, the connection is gone.
		`[ -s "$d/gateway.json" ] || { rm -rf "$d"; exit 1; }`,
		`umask "$u"`,
	}
}

// files is what the script reads, for the tunnel at port there. said is what
// the omp there said of itself.
func (g *Gateway) files(port int, said string) ([]byte, error) {
	config, err := g.config(said)
	if err != nil {
		return nil, err
	}
	secret, err := json.Marshal(map[string]any{"port": port, "token": g.Token, "providers": g.Providers})
	if err != nil {
		return nil, err
	}
	head := fmt.Sprintf("%d %d %d\n", len(lendExtension), len(config), len(secret))
	return slices.Concat([]byte(head), []byte(lendExtension), config, secret), nil
}

var providerRe = regexp.MustCompile(`"provider": *"([^"]*)"`)

// config is the omp config the tab runs with, over the host's: the accounts
// there are left out, for every role a model may have, and so is what limits
// the choice of models. JSON is YAML too.
func (g *Gateway) config(said string) ([]byte, error) {
	own, off, _ := strings.Cut(said, " {")
	names := providerRe.FindAllStringSubmatch(own, -1)
	if names == nil {
		// omp always offers some: what is left out is then not known.
		return nil, &HostError{Kind: HostFailed, Detail: "omp models --json --kind all: " + said}
	}
	disabled := []any{}
	var config struct{ Value []any }
	if json.Unmarshal([]byte("{"+off), &config) == nil {
		for _, v := range config.Value {
			if name, ok := v.(string); !ok || !slices.Contains(g.Providers, name) {
				disabled = append(disabled, v)
			}
		}
	}
	for _, m := range names {
		if !gateway.Keyless(m[1]) && !slices.Contains(g.Providers, m[1]) {
			disabled = append(disabled, m[1])
		}
	}
	return json.Marshal(map[string]any{"disabledProviders": disabled, "enabledModels": []string{}})
}

// hide takes the token out of a text that may be shown.
func (g *Gateway) hide(text string) string {
	if g == nil || g.Token == "" {
		return text
	}
	return strings.ReplaceAll(text, g.Token, "…")
}

// hostErrorOf is err as a HostError.
func hostErrorOf(err error) *HostError {
	var h *HostError
	if errors.As(err, &h) {
		return h
	}
	return &HostError{Kind: HostFailed, Detail: err.Error()}
}
