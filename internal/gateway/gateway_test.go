//go:build linux

package gateway

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// TestMain turns the test binary into an omp with accounts of two providers,
// when PIPA_FAKE_OMP names the folder it notes things in, and into a pipa that
// holds a lease until it is killed, with PIPA_FAKE_PIPA.
func TestMain(m *testing.M) {
	if dir := os.Getenv("PIPA_FAKE_OMP"); dir != "" && os.Getenv("PIPA_FAKE_PIPA") == "" {
		fakeOmp(dir, os.Args[1:])
		return
	}
	if os.Getenv("PIPA_FAKE_PIPA") != "" {
		_ = os.Unsetenv("PIPA_FAKE_PIPA")
		s := service()
		if _, err := s.Acquire(context.Background(), "", "box"); err != nil {
			fmt.Println(err)
			os.Exit(1)
		}
		fmt.Println("up")
		select {}
	}
	os.Exit(m.Run())
}

func service() *Service {
	return &Service{Executable: func() string { exe, _ := os.Executable(); return exe }}
}

func fakeOmp(dir string, args []string) {
	note := func(name, text string) { _ = os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600) }
	switch args[0] {
	case "models":
		if f, err := os.ReadFile(filepath.Join(dir, "models")); err == nil {
			fmt.Print(string(f))
			return
		}
		fmt.Print(`{"models":[{"provider":"web","id":"x"},{"provider":"local","id":"y"},{"provider":"beta","id":"b"},{"provider":"alpha","id":"a"},{"provider":"alpha","id":"a2"}]}`)
		return
	}
	kind := args[0]
	if _, err := os.Stat(filepath.Join(dir, "broken-"+kind)); err == nil {
		fmt.Fprintln(os.Stderr, "it broke")
		os.Exit(1)
	}
	note(kind+"-args", strings.Join(args, " "))
	note(kind+"-env", strings.Join(os.Environ(), "\n"))
	bind, clients := "", ""
	for _, a := range args {
		if v, ok := strings.CutPrefix(a, "--bind="); ok {
			bind = v
		}
		if v, ok := strings.CutPrefix(a, "--clients="); ok {
			clients = v
		}
	}
	ln, err := net.Listen("tcp", bind)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	note(kind+"-pid", strconv.Itoa(os.Getpid()))
	term := make(chan os.Signal, 1)
	signal.Notify(term, syscall.SIGTERM)
	go func() {
		<-term
		if d, err := time.ParseDuration(os.Getenv("PIPA_FAKE_SAVE")); err == nil && kind == "auth-broker" {
			time.Sleep(d)
		}
		note(kind+"-ended", "well")
		os.Exit(0)
	}()
	if kind == "auth-broker" {
		note("broker.token", "the-broker-token\n")
		fmt.Printf(`{"message":"auth-broker listening","url":"http://%s"}`+"\n", ln.Addr())
		fmt.Printf(`{"message":"auth-broker bearer token loaded","path":%q}`+"\n", filepath.Join(dir, "broker.token"))
		select {}
	}
	fmt.Printf("auth-gateway listening on http://%s\n", ln.Addr())
	_ = http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var known map[string]struct {
			TokenSHA256 string
			Models      []string
		}
		b, _ := os.ReadFile(clients)
		_ = json.Unmarshal(b, &known)
		sum := sha256.Sum256([]byte(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")))
		for _, c := range known {
			if c.TokenSHA256 == hex.EncodeToString(sum[:]) {
				rows := []string{}
				for _, m := range c.Models {
					if m != "beta/*" { // logged in to, and not served
						rows = append(rows, fmt.Sprintf(`{"id":%q},{"id":%q}`, strings.Replace(m, "*", "m/1", 1), strings.Replace(m, "*", "m2", 1)))
					}
				}
				fmt.Fprintf(w, `{"data":[%s]}`, strings.Join(rows, ","))
				return
			}
		}
		w.WriteHeader(http.StatusUnauthorized)
	}))
}

// fake has the service of a test run the fake omp; its notes are in dir.
func fake(t *testing.T) (s *Service, dir string) {
	t.Helper()
	dir = t.TempDir()
	t.Setenv("PIPA_FAKE_OMP", dir)
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	s = service()
	t.Cleanup(s.Close)
	return s, dir
}

func acquire(t *testing.T, s *Service, profile, host string) *Lease {
	t.Helper()
	l, err := s.Acquire(t.Context(), profile, host)
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func read(t *testing.T, dir, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func taken(l *Lease) bool {
	req, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("http://127.0.0.1:%d/v1/models", l.Port), nil)
	req.Header.Set("Authorization", "Bearer "+l.Token)
	res, err := direct.Do(req)
	if err != nil {
		return false
	}
	_ = res.Body.Close()
	return res.StatusCode == http.StatusOK
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); !ok(); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal(what)
		}
	}
}

func alive(dir, kind string) func() bool {
	return func() bool {
		b, err := os.ReadFile(filepath.Join(dir, kind+"-pid"))
		if err != nil {
			return false
		}
		pid, _ := strconv.Atoi(string(b))
		return syscall.Kill(pid, 0) == nil
	}
}

func not(f func() bool) func() bool { return func() bool { return !f() } }

func TestOneTokenAHost(t *testing.T) {
	s, dir := fake(t)
	box, again, build := acquire(t, s, "work", "box"), acquire(t, s, "work", "box"), acquire(t, s, "work", "build")
	if box.Token != again.Token || box.Token == build.Token || box.Port != build.Port || len(box.Token) < 25 {
		t.Errorf("box %+v, again %+v, build %+v", box, again, build)
	}
	if !slices.Equal(box.Providers, []string{"alpha"}) {
		t.Errorf("providers %v", box.Providers)
	}
	args, env := read(t, dir, "auth-gateway-args"), read(t, dir, "auth-gateway-env")
	if !strings.Contains(args, fmt.Sprintf("--bind=127.0.0.1:%d", box.Port)) || strings.Contains(args+env, box.Token) || strings.Contains(args, "the-broker-token") {
		t.Errorf("arguments %q", args)
	}
	if !strings.Contains(env, "OMP_PROFILE=work\n") || !strings.Contains(env, "OMP_AUTH_BROKER_TOKEN=the-broker-token") {
		t.Errorf("environment %s", env)
	}
	files, _ := filepath.Glob(filepath.Join(os.Getenv("XDG_RUNTIME_DIR"), "*", "*"))
	for _, f := range files {
		b, _ := os.ReadFile(f)
		if strings.Contains(string(b), box.Token) || !strings.Contains(string(b), `"models":["alpha/*","beta/*"]`) {
			t.Errorf("%s: %s", f, b)
		}
	}

	box.Release()
	box.Release()
	if !taken(again) {
		t.Error("refused while another tab of the host uses it")
	}
	again.Release()
	if taken(again) || !taken(build) {
		t.Error("the token outlived its last tab, or took another host's with it")
	}
	if l := acquire(t, s, "work", "box"); l.Token == box.Token {
		t.Error("a revoked token came back")
	} else {
		l.Release()
	}
	build.Release()
	eventually(t, "the servers outlived the last tab", func() bool { return !alive(dir, "auth-gateway")() && !alive(dir, "auth-broker")() })
	if got := read(t, dir, "auth-broker-ended") + read(t, dir, "auth-gateway-ended"); got != "wellwell" {
		t.Errorf("ended %q", got)
	}
	eventually(t, "a file is left", func() bool {
		left, _ := filepath.Glob(filepath.Join(os.Getenv("XDG_RUNTIME_DIR"), "*"))
		return len(left) == 0
	})
}

func TestEachProfileHasItsServers(t *testing.T) {
	s, dir := fake(t)
	a := acquire(t, s, "", "box")
	if env := read(t, dir, "auth-broker-env"); !strings.Contains(env, "\nOMP_PROFILE=\n") {
		t.Errorf("environment %s", env)
	}
	if b := acquire(t, s, "work", "box"); a.Port == b.Port || a.Token == b.Token {
		t.Errorf("shared: %+v %+v", a, b)
	}
}

func TestNothingToLend(t *testing.T) {
	s, dir := fake(t)
	if err := os.WriteFile(filepath.Join(dir, "models"), []byte(`{"models":[{"provider":"web","id":"x"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Acquire(t.Context(), "", "box"); !errors.Is(err, ErrNoAccounts) {
		t.Errorf("no account: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "models"), []byte(`{"models":[{"provider":"beta","id":"x"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Acquire(t.Context(), "", "box"); !errors.Is(err, ErrNoAccounts) {
		t.Errorf("none the gateway serves: %v", err)
	}
	eventually(t, "the servers are left", func() bool { return !alive(dir, "auth-gateway")() && !alive(dir, "auth-broker")() })
}

func TestAServerThatDoesNotStart(t *testing.T) {
	for _, kind := range []string{"auth-broker", "auth-gateway"} {
		s, dir := fake(t)
		broken := filepath.Join(dir, "broken-"+kind)
		if err := os.WriteFile(broken, nil, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Acquire(t.Context(), "", "box"); err == nil || !strings.Contains(err.Error(), "it broke") {
			t.Errorf("%s: %v", kind, err)
		}
		eventually(t, "the broker is left", not(alive(dir, "auth-broker")))
		_ = os.Remove(broken)
		if l := acquire(t, s, "", "box"); !taken(l) {
			t.Error("the next one does not work")
		}
	}
}

func kill(t *testing.T, dir, kind string) {
	t.Helper()
	pid, err := strconv.Atoi(read(t, dir, kind+"-pid"))
	if err != nil {
		t.Fatal(err)
	}
	_ = syscall.Kill(pid, syscall.SIGKILL)
	eventually(t, "it survived", func() bool { return syscall.Kill(pid, 0) != nil })
}

// The tunnels lead to the port, and the hosts hold the token: both stay.
func TestAGatewayThatDiesComesBack(t *testing.T) {
	old := restartDelays
	restartDelays = []time.Duration{0, 10 * time.Millisecond}
	t.Cleanup(func() { restartDelays = old })
	s, dir := fake(t)
	changed := make(chan bool, 4)
	s.Changed = func(profile string, up bool, detail string) { changed <- up }
	l := acquire(t, s, "work", "box")
	kill(t, dir, "auth-gateway")
	select {
	case up := <-changed:
		if !up || !taken(l) {
			t.Errorf("up %v, token taken %v", up, taken(l))
		}
	case <-time.After(10 * time.Second):
		t.Fatal("nobody was told")
	}
	kill(t, dir, "auth-broker")
	eventually(t, "the broker is not back", alive(dir, "auth-broker"))
	if len(changed) != 0 {
		t.Error("told of a broker that is back")
	}

	if err := os.WriteFile(filepath.Join(dir, "broken-auth-gateway"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	kill(t, dir, "auth-gateway")
	select {
	case up := <-changed:
		if up {
			t.Error("told it is back")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("nobody was told")
	}
	_ = os.Remove(filepath.Join(dir, "broken-auth-gateway"))
	if l := acquire(t, s, "work", "box"); !taken(l) {
		t.Error("a new tab does not get servers of its own")
	}
}

// A renewal the broker is saving outlives pipa's patience, never the broker.
func TestCloseLeavesTheBrokerToSave(t *testing.T) {
	old := closeGrace
	closeGrace = 300 * time.Millisecond
	t.Cleanup(func() { closeGrace = old })
	s, dir := fake(t)
	t.Setenv("PIPA_FAKE_SAVE", "1500ms")
	acquire(t, s, "", "box")
	start := time.Now()
	s.Close()
	if d := time.Since(start); d > time.Second {
		t.Errorf("took %v", d)
	}
	if !alive(dir, "auth-broker")() {
		t.Error("the broker was cut short")
	}
	eventually(t, "the broker did not save", func() bool {
		b, _ := os.ReadFile(filepath.Join(dir, "auth-broker-ended"))
		return string(b) == "well"
	})
	s.stops.Wait()
}

func TestKilledPipaLeavesNoOrphan(t *testing.T) {
	s, dir := fake(t)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	pipa := exec.Command(exe)
	pipa.Env = append(os.Environ(), "PIPA_FAKE_PIPA=1")
	out, err := pipa.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := pipa.Start(); err != nil {
		t.Fatal(err)
	}
	if line, _ := bufio.NewReader(out).ReadString('\n'); line != "up\n" {
		t.Fatalf("pipa: %q", line)
	}
	if !alive(dir, "auth-broker")() || !alive(dir, "auth-gateway")() {
		t.Fatal("not running")
	}
	_ = pipa.Process.Kill()
	_ = pipa.Wait()
	folder := func() []string {
		left, _ := filepath.Glob(filepath.Join(os.Getenv("XDG_RUNTIME_DIR"), fmt.Sprintf("pipa-gateway-%d-*", pipa.Process.Pid)))
		return left
	}
	if len(folder()) != 1 {
		t.Errorf("its folder: %v", folder())
	}
	eventually(t, "orphans", func() bool { return !alive(dir, "auth-broker")() && !alive(dir, "auth-gateway")() })
	if got := read(t, dir, "auth-broker-ended") + read(t, dir, "auth-gateway-ended"); got != "wellwell" {
		t.Errorf("ended %q", got)
	}
	// The next pipa takes away what it left.
	acquire(t, s, "", "box")
	if len(folder()) != 0 {
		t.Errorf("left: %v", folder())
	}
}

func TestCancelledStart(t *testing.T) {
	s, dir := fake(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := s.Acquire(ctx, "", "box"); err == nil {
		t.Error("started")
	}
	eventually(t, "a server is left", func() bool { return !alive(dir, "auth-gateway")() && !alive(dir, "auth-broker")() })
}

// The port is known while the servers still start, and is the gateway's.
func TestBeginDoesNotWait(t *testing.T) {
	s, dir := fake(t)
	port, wait, err := s.Begin(context.Background(), "work", "box")
	if err != nil || port == 0 {
		t.Fatal(port, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "auth-gateway-args")); err == nil {
		t.Error("it waited for the gateway")
	}
	l, err := wait()
	if err != nil || l.Port != port || l.Token == "" {
		t.Fatalf("%+v, %v", l, err)
	}
	l.Release()
}
