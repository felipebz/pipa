//go:build linux

package main

import (
	"bufio"
	"os/exec"
	"strings"
	"testing"

	"github.com/godbus/dbus/v5"
)

// notifyServer is a desktop's notification server with some capabilities.
type notifyServer struct {
	caps   []string
	bodies chan string
}

func (s *notifyServer) GetCapabilities() ([]string, *dbus.Error) { return s.caps, nil }

// Its parameters are those of the desktop notifications specification.
func (s *notifyServer) Notify(_ string, _ uint32, _, _, body string, _ []string, _ map[string]dbus.Variant, _ int32) (uint32, *dbus.Error) { // NOSONAR
	s.bodies <- body
	return 1, nil
}

func TestTheBodyIsPlainTextWhateverTheServerTakes(t *testing.T) {
	bin, err := exec.LookPath("dbus-daemon")
	if err != nil {
		t.Skip("no dbus-daemon")
	}
	bus := exec.Command(bin, "--session", "--nofork", "--print-address")
	out, err := bus.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := bus.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = bus.Process.Kill(); _ = bus.Wait() })
	address, err := bufio.NewReader(out).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	connect := func() *dbus.Conn {
		conn, err := dbus.Connect(strings.TrimSpace(address))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = conn.Close() })
		return conn
	}
	server := &notifyServer{bodies: make(chan string, 1)}
	desk := connect()
	if err := desk.Export(server, notifyPath, notifyName); err != nil {
		t.Fatal(err)
	}
	if _, err := desk.RequestName(notifyName, dbus.NameFlagDoNotQueue); err != nil {
		t.Fatal(err)
	}
	n := &linuxNotifier{conn: connect(), ids: map[string]uint32{}, tabs: map[uint32]string{}}
	const text = `<b>a</b> &amp; <a href="x">b</a>`
	for _, c := range []struct {
		caps []string
		want string
	}{
		{[]string{"body", "actions"}, text},
		{[]string{"body", "body-markup"}, `&lt;b&gt;a&lt;/b&gt; &amp;amp; &lt;a href="x"&gt;b&lt;/a&gt;`},
	} {
		server.caps = c.caps
		if err := n.notify("tab-1", "title", text); err != nil {
			t.Fatal(err)
		}
		if got := <-server.bodies; got != c.want {
			t.Errorf("%v: %s", c.caps, got)
		}
	}
}
