package agent

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"fmt"
	"io"
	"math/rand/v2"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/iotest"
	"time"
)

// chunked is a frame as omp sends one past its line limit: rpc_chunk lines of
// `size` bytes of it each.
func chunked(id, frame string, size int) string {
	var parts []string
	for s := frame; s != ""; {
		n := min(size, len(s))
		parts, s = append(parts, s[:n]), s[n:]
	}
	var b strings.Builder
	for i, p := range parts {
		fmt.Fprintf(&b, `{"type":"rpc_chunk","chunkId":%q,"index":%d,"count":%d,"byteLength":%d,"data":%q}`+"\n", id, i, len(parts), len(frame), base64.StdEncoding.EncodeToString([]byte(p)))
	}
	return b.String()
}

func updateLine(call string, n int) string {
	return fmt.Sprintf(`{"type":"tool_execution_update","toolCallId":%q,"toolName":"bash","args":{},"partialResult":{"content":[{"type":"text","text":"%d %s"}]}}`, call, n, strings.Repeat("x", 700))
}

// stalled is a relay whose reader takes nothing until src is read whole.
func stalled(t *testing.T, src io.Reader) *relay {
	t.Helper()
	r := newRelay(src)
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
		r.mu.Lock()
		done := r.err != nil
		r.mu.Unlock()
		if done {
			return r
		}
		if time.Now().After(deadline) {
			t.Fatal("the relay does not read ahead of its reader")
		}
	}
}

// unit is a frame of a stream made for a test, as the lines it travels in.
type unit struct{ call, text string }

// A stream of every kind of frame, in chunks and not, with updates of three
// calls among them: whatever the pace of the reader, everything but updates
// comes out byte for byte and in order, and an update is missing only when a
// later one of the same call comes out.
func TestRelayLeavesOutOnlyReplacedUpdates(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for run := range 60 {
		var in []unit
		var src strings.Builder
		add := func(u unit) { in = append(in, u); src.WriteString(u.text) }
		calls := []string{`c1`, `call "2"`, `c3`}
		for i := range 300 {
			call := calls[rng.IntN(len(calls))]
			id := fmt.Sprintf("rpc-%d", i)
			switch k := rng.IntN(10); {
			case k < 3:
				add(unit{call, updateLine(call, i) + "\n"})
			case k < 5:
				add(unit{call, chunked(id, updateLine(call, i), 200)})
			case k == 5:
				// The same call id in a subagent is another call.
				add(unit{"Map/" + call, chunked(id, `{"type":"subagent_event","payload":{"id":"Map","event":`+updateLine(call, i)+`}}`, 300)})
			case k == 6:
				add(unit{"", chunked(id, fmt.Sprintf(`{"type":"tool_execution_end","toolCallId":%q,"n":%d,"was":%s}`, call, i, updateLine(call, i)), 250)})
			case k == 7:
				// A kind that only mentions an update is not one.
				add(unit{"", fmt.Sprintf(`{"type":"notice","message":"{\"type\":\"tool_execution_update\"} %d"}`+"\n", i)})
			default:
				add(unit{"", fmt.Sprintf(`{"type":"message_update","messageId":"m","n":%d}`+"\n", i)})
			}
		}
		var r *relay
		if run%2 == 0 {
			r = stalled(t, strings.NewReader(src.String()))
		} else {
			// Read as it comes, by an uneven reader, in pieces cut anywhere.
			r = newRelay(iotest.HalfReader(strings.NewReader(src.String())))
		}
		var out bytes.Buffer
		buf := make([]byte, 700)
		for {
			n, err := r.Read(buf[:1+rng.IntN(len(buf))])
			out.Write(buf[:n])
			if err == io.EOF {
				break
			}
			if err != nil {
				t.Fatal(err)
			}
			if run%2 == 1 && rng.IntN(50) == 0 {
				time.Sleep(time.Duration(rng.IntN(300)) * time.Microsecond)
			}
		}
		rest := out.String()
		var skipped []unit
		for i, u := range in {
			if strings.HasPrefix(rest, u.text) {
				rest = rest[len(u.text):]
				continue
			}
			if u.call == "" {
				t.Fatalf("run %d: frame %d is lost, cut or out of place:\n%s\nat\n%.200s", run, i, u.text, rest)
			}
			if !slices.ContainsFunc(in[i+1:], func(v unit) bool { return v.call == u.call }) {
				t.Fatalf("run %d: the last update of %s did not come", run, u.call)
			}
			skipped = append(skipped, u)
		}
		if rest != "" {
			t.Fatalf("run %d: more came than was sent: %.200s", run, rest)
		}
		if run%2 == 0 {
			// With all of it waiting, one update of each call is left.
			left := 0
			for _, u := range in {
				if u.call != "" {
					left++
				}
			}
			if left -= len(skipped); left > 2*len(calls) {
				t.Errorf("run %d: %d updates went to a reader that was behind", run, left)
			}
		}
	}
}

// What is not written as omp writes it goes through as it is, for the SDK to judge.
func TestRelayPassesOnWhatItDoesNotKnow(t *testing.T) {
	update := updateLine("c1", 1)
	cut := chunked("rpc-1", update, 200)
	firstTwo := strings.Join(strings.SplitAfter(cut, "\n")[:2], "")
	for name, in := range map[string]string{
		"a sequence cut by another frame":  firstTwo + `{"type":"notice"}` + "\n" + updateLine("c1", 2) + "\n",
		"a sequence cut by another one":    firstTwo + chunked("rpc-2", `{"type":"agent_start","pad":"`+strings.Repeat("y", 400)+`"}`, 200),
		"a sequence that skips a chunk":    strings.SplitAfter(cut, "\n")[0] + strings.SplitAfter(cut, "\n")[2],
		"a sequence cut by the end":        update + "\n" + firstTwo,
		"a sequence from the middle":       strings.SplitAfter(cut, "\n")[1],
		"fields in another order":          `{"toolCallId":"c1","type":"tool_execution_update"}` + "\n" + `{"toolCallId":"c1","type":"tool_execution_update"}` + "\n",
		"a line without its end":           `{"type":"agent_start"}` + "\n" + `{"type":"agent_e`,
		"empty lines and what is not JSON": "\n\nomp says hello\n" + update + "\n",
	} {
		got, err := io.ReadAll(stalled(t, strings.NewReader(in)))
		if err != nil || string(got) != in {
			t.Errorf("%s: %v\n got %.300q\nwant %.300q", name, err, got, in)
		}
	}
}

// An update after a large one waits its turn, but not for long with another frame behind it.
func TestRelayDoesNotHoldOtherFramesBehindAnUpdate(t *testing.T) {
	src, w := io.Pipe()
	r := newRelay(src)
	lines := bufio.NewReader(r)
	next := func() string {
		t.Helper()
		got := make(chan string, 1)
		go func() { l, _ := lines.ReadString('\n'); got <- l }()
		select {
		case l := <-got:
			return l
		case <-time.After(5 * time.Second):
			t.Fatal("a frame did not come")
			return ""
		}
	}
	large := strings.Replace(updateLine("c1", 1), "xxx", strings.Repeat("x", 32<<20), 1) + "\n"
	go func() { _, _ = io.WriteString(w, large) }()
	if next() != large {
		t.Fatal("the first update came changed")
	}
	// 32 MiB just went: alone, the next update would wait a second.
	start := time.Now()
	go func() { _, _ = io.WriteString(w, updateLine("c1", 2)+"\n"+`{"type":"agent_start"}`+"\n") }()
	if !strings.Contains(next(), `"2 x`) || !strings.Contains(next(), "agent_start") {
		t.Fatal("out of order")
	}
	if d := time.Since(start); d > 500*time.Millisecond {
		t.Errorf("another frame waited %v behind an update", d)
	}
	_ = w.Close()
}

// A reader that stops does not have the relay take in all omp writes.
func TestRelayStopsReadingAheadAtItsLimit(t *testing.T) {
	line := `{"type":"notice","message":"` + strings.Repeat("z", 1<<20) + `"}` + "\n"
	read := 0
	var over atomic.Bool
	defer over.Store(true)
	r := newRelay(readerFunc(func(p []byte) (int, error) {
		if over.Load() {
			return 0, io.EOF
		}
		n := copy(p, line[read%len(line):])
		read += n
		return n, nil
	}))
	deadline := time.Now().Add(5 * time.Second)
	for waiting := 0; waiting <= maxWaiting; time.Sleep(time.Millisecond) {
		r.mu.Lock()
		waiting = r.waiting
		r.mu.Unlock()
		if time.Now().After(deadline) {
			t.Fatalf("only %d bytes read ahead", waiting)
		}
	}
	time.Sleep(50 * time.Millisecond)
	r.mu.Lock()
	waiting := r.waiting
	r.mu.Unlock()
	if waiting > maxWaiting+2<<20 {
		t.Errorf("%d bytes wait in memory", waiting)
	}
	r.abandon()
	if _, err := r.Read(make([]byte, 1)); err != io.EOF {
		t.Errorf("abandoned, it reads %v", err)
	}
}

type readerFunc func([]byte) (int, error)

func (f readerFunc) Read(p []byte) (int, error) { return f(p) }

// The timer of an update's wait may fire before the wait begins: with nothing
// else coming, that update still goes.
func TestRelayWakesFromTheShortestWaits(t *testing.T) {
	const relays, times = 16, 20_000
	var done atomic.Int64
	ended := make(chan struct{}, relays)
	for range relays {
		src, w := io.Pipe()
		defer w.Close()
		r := newRelay(src)
		// Lets go of a relay that lost its wake-up.
		defer r.abandon()
		go func() {
			defer func() { ended <- struct{}{} }()
			for i := range times {
				r.push(&frame{update: "c1", lines: [][]byte{{'\n'}}, size: 1})
				r.mu.Lock()
				r.rested = time.Now().Add(time.Duration(i%3001) * time.Nanosecond)
				r.mu.Unlock()
				if _, err := r.next(); err != nil {
					return
				}
				done.Add(1)
			}
		}()
	}
	for left, before := relays, int64(-1); left > 0; {
		select {
		case <-ended:
			left--
		case <-time.After(3 * time.Second):
			n := done.Load()
			if n == before {
				t.Fatalf("%d relays stopped, after %d waits in all", left, n)
			}
			before = n
		}
	}
	if n := done.Load(); n != relays*times {
		t.Errorf("%d waits of %d ended", n, relays*times)
	}
}
