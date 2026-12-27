// Package gateway lends the models of this machine's omp accounts to other
// machines. It runs omp's own auth broker, which keeps the accounts and renews
// them, and its auth gateway, which makes the requests to the providers: who
// holds a token of the gateway uses the models it grants, and never sees a
// credential. Both listen on loopback, on ports of their own, start with the
// first lease and end with the last.
package gateway

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/felipebz/pipa/internal/private"
	"github.com/felipebz/pipa/internal/sysenv"
	"github.com/felipebz/pipa/internal/winexec"
)

// ErrNoAccounts: this machine's omp has no account whose models it can lend.
var ErrNoAccounts = errors.New("omp has no account on this machine whose models can be lent")

// ErrUnsupported: this system cannot end the broker safely (Supported).
var ErrUnsupported = errors.New("not available on this system")

var (
	// startTimeout bounds the start of each server. The gateway asks the
	// providers for their models first.
	startTimeout = time.Minute
	// acceptTimeout bounds the wait for the gateway to know a new token: it
	// reads its clients every 10 s.
	acceptTimeout = 15 * time.Second
	// brokerGrace is how long the broker has to end: up to 125 s, when it waits
	// for a provider to answer a renewal. Killed before, it loses the login.
	brokerGrace  = 130 * time.Second
	gatewayGrace = 3 * time.Second
	// closeGrace bounds Close: what is left to the broker goes on without pipa.
	closeGrace = 3 * time.Second
	// restartDelays are the waits before each attempt to bring a server back.
	restartDelays = []time.Duration{100 * time.Millisecond, 2 * time.Second, 5 * time.Second}
)

// Service lends the accounts of each omp profile of this machine.
type Service struct {
	// Executable is the omp to run.
	Executable func() string
	// Changed tells that profile's gateway ended by itself: up is true once it
	// is back, on the same port, and false when it, or its broker, will not be.
	Changed func(profile string, up bool, detail string)

	mu sync.Mutex
	// pairs are those new leases go to; live, all that still run.
	pairs map[string]*pair
	live  []*pair
	// stops counts the pairs ending.
	stops sync.WaitGroup
}

// Lease is the use of a profile's models by one tab of a host.
type Lease struct {
	Profile string
	// Port is the gateway's, on 127.0.0.1.
	Port int
	// Token is the host's: its tabs share it. It is not to be logged, passed
	// in an argument or shown.
	Token string
	// Providers are those the gateway offers to it.
	Providers []string

	release sync.Once
	service *Service
	pair    *pair
	client  *client
}

// Acquire starts profile's servers if they are not running, and gives host a
// token. Release ends the lease.
func (s *Service) Acquire(ctx context.Context, profile, host string) (*Lease, error) {
	_, wait, err := s.Begin(ctx, profile, host)
	if err != nil {
		return nil, err
	}
	return wait()
}

// Begin is Acquire for who needs the port at once: it is the gateway's, which
// may still be starting. wait, to be called once, returns the lease.
func (s *Service) Begin(ctx context.Context, profile, host string) (port int, wait func() (*Lease, error), err error) {
	if !Supported {
		return 0, nil, ErrUnsupported
	}
	s.mu.Lock()
	p := s.pairs[profile]
	if p == nil {
		if s.pairs == nil {
			s.pairs = map[string]*pair{}
		}
		port, err := freePort()
		if err != nil {
			s.mu.Unlock()
			return 0, nil, err
		}
		p = &pair{service: s, profile: profile, port: port, quit: make(chan struct{})}
		s.pairs[profile] = p
		s.live = append(s.live, p)
	}
	p.users++
	s.mu.Unlock()
	return p.port, func() (*Lease, error) {
		l, err := p.lease(ctx, host)
		if err != nil {
			s.leave(p)
			return nil, err
		}
		return l, nil
	}, nil
}

// freePort is a port of loopback nobody listens on. One that takes it before
// the gateway does has the gateway not start, and no token is given out.
func freePort() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}

// Release revokes the host's token when no other tab uses it, and ends the
// servers with the last lease.
func (l *Lease) Release() {
	l.release.Do(func() {
		l.pair.forget(l.client)
		l.service.leave(l.pair)
	})
}

func (s *Service) leave(p *pair) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if p.users--; p.users > 0 {
		return
	}
	s.end(p)
}

// end stops p in the background. The caller holds mu.
func (s *Service) end(p *pair) {
	s.retire(p)
	s.live = slices.DeleteFunc(s.live, func(x *pair) bool { return x == p })
	s.stops.Go(p.stop)
}

// retire has the next lease start servers of its own. The caller holds mu.
func (s *Service) retire(p *pair) {
	if s.pairs[p.profile] == p {
		delete(s.pairs, p.profile)
	}
}

// Close ends every server. It does not wait for a broker that is still saving
// a renewal, which ends by itself.
func (s *Service) Close() {
	s.mu.Lock()
	for _, p := range slices.Clone(s.live) {
		s.end(p)
	}
	s.mu.Unlock()
	done := make(chan struct{})
	go func() { s.stops.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(closeGrace):
	}
}

// pair is a profile's broker and gateway.
type pair struct {
	service *Service
	profile string
	// port is the gateway's.
	port int
	// users counts the leases, and those being made; service.mu guards it.
	users int
	// quit closes as the pair ends, on purpose.
	quit     chan struct{}
	quitOnce sync.Once

	mu      sync.Mutex
	started bool
	dir     string
	broker  *server
	gateway *server
	// clients are the tokens the gateway takes. The one with no host is ready
	// for the next: the gateway would take 10 s to know a new one.
	clients []*client
	// grants are the models a token gives, as patterns.
	grants []string
}

type client struct {
	name, token, host string
	tabs              int
}

func (p *pair) lease(ctx context.Context, host string) (*Lease, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.started {
		if err := p.start(ctx); err != nil {
			return nil, err
		}
		p.started = true
	}
	i := slices.IndexFunc(p.clients, func(c *client) bool { return c.host == host })
	if i < 0 {
		i = slices.IndexFunc(p.clients, func(c *client) bool { return c.host == "" })
		p.clients[i].host = host
		p.addClient()
		if err := p.writeClients(); err != nil {
			return nil, err
		}
	}
	c := p.clients[i]
	providers, err := p.providers(ctx, c.token)
	if err == nil && len(providers) == 0 {
		err = ErrNoAccounts
	}
	if err != nil {
		if c.tabs == 0 {
			p.drop(c)
		}
		return nil, err
	}
	c.tabs++
	return &Lease{Profile: p.profile, Port: p.gateway.port, Token: c.token, Providers: providers, service: p.service, pair: p, client: c}, nil
}

func (p *pair) forget(c *client) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if c.tabs--; c.tabs == 0 {
		p.drop(c)
	}
}

// drop revokes c. The caller holds mu.
func (p *pair) drop(c *client) {
	p.clients = slices.DeleteFunc(p.clients, func(x *client) bool { return x == c })
	if err := p.writeClients(); err != nil {
		// A file the gateway cannot read refuses every token.
		_ = os.Remove(p.clientsFile())
	}
}

func (p *pair) addClient() {
	var name [4]byte
	_, _ = rand.Read(name[:])
	p.clients = append(p.clients, &client{name: "pipa-" + hex.EncodeToString(name[:]), token: "pipa-" + rand.Text()})
}

func (p *pair) clientsFile() string { return filepath.Join(p.dir, "clients.json") }

// writeClients writes the file the gateway reads its clients from. It holds no
// token, only their digests.
func (p *pair) writeClients() error {
	type entry struct {
		TokenSHA256 string   `json:"tokenSha256"`
		Models      []string `json:"models"`
	}
	out := map[string]entry{}
	for _, c := range p.clients {
		sum := sha256.Sum256([]byte(c.token))
		out[c.name] = entry{hex.EncodeToString(sum[:]), p.grants}
	}
	b, err := json.Marshal(out)
	if err != nil {
		return err
	}
	return private.WriteFile(p.clientsFile(), b)
}

var (
	urlRe       = regexp.MustCompile(`http://127\.0\.0\.1:(\d+)`)
	tokenPathRe = regexp.MustCompile(`"message":"auth-broker bearer token loaded","path":("(?:[^"\\]|\\.)*")`)
)

// start runs both servers. On an error nothing of them is left.
func (p *pair) start(ctx context.Context) (err error) {
	p.clients, p.grants = nil, nil
	exe := p.service.Executable()
	env := append(sysenv.Environ(),
		"OMP_PROFILE="+p.profile,
		// They speak to each other and to pipa, never through a proxy.
		"NO_PROXY="+noProxy(), "no_proxy="+noProxy())
	base := os.Getenv("XDG_RUNTIME_DIR")
	if st, statErr := os.Stat(base); statErr != nil || !st.IsDir() {
		base = ""
	}
	sweep(base)
	if p.dir, err = os.MkdirTemp(base, fmt.Sprintf("%s%d-", dirPrefix, os.Getpid())); err != nil {
		return err
	}
	defer func() {
		if err != nil {
			p.end()
		}
	}()

	names, err := availableProviders(ctx, exe, env, p.dir)
	if err != nil {
		return fmt.Errorf("omp models: %w", err)
	}
	if len(names) == 0 {
		return ErrNoAccounts
	}
	for _, n := range names {
		p.grants = append(p.grants, n+"/*")
	}

	tokenFile := ""
	p.broker = &server{name: "auth-broker", exe: exe, dir: p.dir, env: env, args: []string{"auth-broker", "serve"}, ready: func(line string) bool {
		if m := tokenPathRe.FindStringSubmatch(line); m != nil {
			_ = json.Unmarshal([]byte(m[1]), &tokenFile)
		}
		return tokenFile != ""
	}}
	if err := p.broker.start(ctx); err != nil {
		return err
	}
	brokerToken, err := os.ReadFile(tokenFile)
	if err != nil {
		return err
	}

	// The first host's token and the next one's.
	p.addClient()
	p.addClient()
	if err := p.writeClients(); err != nil {
		return err
	}
	p.gateway = &server{name: "auth-gateway", exe: exe, dir: p.dir, port: p.port,
		env: append(slices.Clip(env),
			fmt.Sprintf("OMP_AUTH_BROKER_URL=http://127.0.0.1:%d", p.broker.port),
			"OMP_AUTH_BROKER_TOKEN="+strings.TrimSpace(string(brokerToken)),
			// No copy of the accounts on the disk beside omp's own.
			"OMP_AUTH_BROKER_SNAPSHOT_TTL_MS=0"),
		args:  []string{"auth-gateway", "serve", "--clients=" + p.clientsFile()},
		ready: func(line string) bool { return strings.HasPrefix(line, "auth-gateway listening on ") }}
	if err := p.gateway.start(ctx); err != nil {
		return err
	}
	go p.watch(p.broker)
	go p.watch(p.gateway)
	return nil
}

const dirPrefix = "pipa-gateway-"

// sweep removes the folders of pipas that were killed: they hold digests of
// tokens nothing takes any more.
func sweep(base string) {
	if base == "" {
		base = os.TempDir()
	}
	left, _ := filepath.Glob(filepath.Join(base, dirPrefix+"*-*"))
	for _, dir := range left {
		pid, _, _ := strings.Cut(strings.TrimPrefix(filepath.Base(dir), dirPrefix), "-")
		if n, err := strconv.Atoi(pid); err == nil && !running(n) {
			_ = os.RemoveAll(dir)
		}
	}
}

func noProxy() string {
	const here = "127.0.0.1,localhost"
	for _, k := range []string{"NO_PROXY", "no_proxy"} {
		if v := os.Getenv(k); v != "" {
			return v + "," + here
		}
	}
	return here
}

// watch brings s back, on its port, when it ends by itself.
func (p *pair) watch(s *server) {
	for {
		ended := s.current()
		select {
		case <-p.quit:
			return
		case <-ended.exited:
		}
		detail := ended.how(s.name)
		back := false
		for _, d := range restartDelays {
			select {
			case <-p.quit:
				return
			case <-time.After(d):
			}
			// Ended meanwhile, s refuses to start or ends what it started.
			err := s.start(context.Background())
			if err == nil {
				back = true
				break
			}
			detail = err.Error()
		}
		select {
		case <-p.quit:
			return
		default:
		}
		if !back {
			p.service.mu.Lock()
			p.service.retire(p)
			p.service.mu.Unlock()
		}
		// A broker back in a moment changed nothing for anyone.
		if p.service.Changed != nil && (!back || s == p.gateway) {
			p.service.Changed(p.profile, back, detail)
		}
		if !back {
			return
		}
	}
}

// stop ends both servers, for good.
func (p *pair) stop() {
	p.quitOnce.Do(func() { close(p.quit) })
	p.mu.Lock()
	defer p.mu.Unlock()
	p.end()
}

func (p *pair) end() {
	if p.gateway != nil {
		p.gateway.stop(gatewayGrace)
	}
	if p.broker != nil {
		p.broker.stop(brokerGrace)
	}
	if p.dir != "" {
		_ = os.RemoveAll(p.dir)
	}
}

var direct = &http.Client{Transport: &http.Transport{Proxy: nil, DisableKeepAlives: true}, Timeout: 10 * time.Second}

// providers asks the gateway what token gives, until it knows the token.
func (p *pair) providers(ctx context.Context, token string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, acceptTimeout)
	defer cancel()
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("http://127.0.0.1:%d/v1/models", p.gateway.port), nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		var out struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		res, err := direct.Do(req)
		if err == nil {
			if res.StatusCode == http.StatusOK {
				err = json.NewDecoder(res.Body).Decode(&out)
			} else {
				err = fmt.Errorf("the gateway answered %s", res.Status)
			}
			_ = res.Body.Close()
		}
		if err == nil {
			names := []string{}
			for _, m := range out.Data {
				if name, _, ok := strings.Cut(m.ID, "/"); ok && !slices.Contains(names, name) {
					names = append(names, name)
				}
			}
			slices.Sort(names)
			return names, nil
		}
		select {
		case <-ctx.Done():
			return nil, fmt.Errorf("the gateway of this machine did not take the token: %w", err)
		case <-time.After(200 * time.Millisecond):
		}
	}
}

// availableProviders lists the providers omp has an account for, whatever
// kind of model they serve.
func availableProviders(ctx context.Context, exe string, env []string, dir string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, startTimeout)
	defer cancel()
	cmd, err := winexec.Command(ctx, exe, "models", "--json", "--kind", "all")
	if err != nil {
		return nil, err
	}
	cmd.Env, cmd.Dir = env, dir
	out, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	var list struct {
		Models []struct {
			Provider string `json:"provider"`
		} `json:"models"`
	}
	if err := json.Unmarshal(out, &list); err != nil {
		return nil, err
	}
	names := []string{}
	for _, m := range list.Models {
		if !Keyless(m.Provider) && !slices.Contains(names, m.Provider) {
			names = append(names, m.Provider)
		}
	}
	slices.Sort(names)
	return names, nil
}

// Keyless reports whether a provider in omp's list of models stands for no
// account: its web searches and the small models it runs by itself.
func Keyless(provider string) bool { return provider == "web" || provider == "local" }
