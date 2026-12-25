package agent

import (
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"regexp"
	"strconv"
	"sync"
	"time"
)

// maxWaiting is how much of omp's output waits in memory for the SDK. Past it
// omp is not read, and keeps the rest on disk itself.
const maxWaiting = 64 << 20

// updateRate, in bytes a second, spaces the updates given to the SDK, which
// takes some four times as many: the rest of the time the next ones replace
// each other here. Small ones it does not hold back.
const updateRate = 32 << 20

// behindUpdate is how long another frame waits behind an update that does:
// the next update mostly comes sooner, and lets it through in place of that one.
const behindUpdate = 100 * time.Millisecond

// relay reads omp's stdout as fast as omp writes it and gives it to the SDK
// at the SDK's pace, frame by frame, in order.
//
// omp ends when 128 MiB of its output wait to be read, and a loop in a shell
// command gets it there: every tool_execution_update carries the command's
// whole trace so far, megabytes some thirty times a second, more than the SDK
// decodes. Each of them takes the place of the one before, so of those waiting
// here only the last of each call goes on. Every other frame does, whole.
type relay struct {
	src io.Reader

	mu   sync.Mutex
	cond *sync.Cond
	// queue holds the frames waiting for the SDK, those left out as nil lines.
	queue []*frame
	// last is each call's update in queue, if any.
	last map[string]*frame
	// waiting is the size of the frames in queue that cannot be left out.
	waiting int
	// rested is when the next update may go.
	rested time.Time
	// err is how src ended.
	err       error
	abandoned bool

	// rest is what the SDK has not read yet of the frame it is at. Read alone uses it.
	rest [][]byte
	// drained closes when the SDK has read to the end.
	drained  chan struct{}
	drainOne sync.Once
}

// frame is a line of omp's output, or the rpc_chunk lines a large one comes in.
type frame struct {
	// update is the call a tool_execution_update is about, "" for any other frame.
	update string
	lines  [][]byte
	size   int
	// at is when it came.
	at time.Time
}

func newRelay(src io.Reader) *relay {
	r := &relay{src: src, last: map[string]*frame{}, drained: make(chan struct{})}
	r.cond = sync.NewCond(&r.mu)
	go r.read()
	return r
}

// read moves src to the queue until it ends.
func (r *relay) read() {
	var asm assembler
	buf := make([]byte, 0, 1<<20)
	for {
		n, err := r.src.Read(buf[len(buf):cap(buf)])
		seen := len(buf)
		buf = buf[:len(buf)+n]
		for {
			i := bytes.IndexByte(buf[seen:], '\n')
			if i < 0 {
				break
			}
			end := seen + i + 1
			for _, f := range asm.add(buf[:end:end]) {
				r.push(f)
			}
			buf, seen = buf[end:], 0
		}
		if err != nil {
			// A last line cut short goes too: the SDK says what it makes of it.
			for _, f := range append(asm.flush(), &frame{lines: [][]byte{buf}, size: len(buf)}) {
				r.push(f)
			}
			r.mu.Lock()
			// The end teardown puts to a process still writing is an end as any other.
			if errors.Is(err, os.ErrClosed) {
				err = io.EOF
			}
			r.err = err
			r.cond.Broadcast()
			r.mu.Unlock()
			return
		}
		// The lines given keep the memory they were read into: the next go to another.
		if cap(buf)-len(buf) < 64<<10 {
			next := make([]byte, len(buf), max(1<<20, 2*len(buf)))
			copy(next, buf)
			buf = next
		}
	}
}

func (r *relay) push(f *frame) {
	if f.size == 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for r.waiting > maxWaiting && !r.abandoned {
		r.cond.Wait()
	}
	if r.abandoned {
		return
	}
	f.at = time.Now()
	if f.update == "" {
		r.waiting += f.size
	} else {
		if old := r.last[f.update]; old != nil {
			old.lines = nil
		}
		r.last[f.update] = f
	}
	r.queue = append(r.queue, f)
	r.cond.Broadcast()
}

// next waits for the next frame's lines.
func (r *relay) next() ([][]byte, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for {
		if r.abandoned {
			return nil, io.EOF
		}
		for len(r.queue) > 0 && r.queue[0].lines == nil {
			r.drop()
		}
		switch {
		case len(r.queue) == 0 && r.err != nil:
			return nil, r.err
		case len(r.queue) == 0:
			r.cond.Wait()
			continue
		}
		f := r.queue[0]
		if f.update == "" {
			r.waiting -= f.size
			r.drop()
			r.cond.Broadcast()
			return f.lines, nil
		}
		now := time.Now()
		if rest := r.due().Sub(now); rest > 0 && r.err == nil {
			// Under the lock, so that it cannot fire before Wait listens.
			wake := time.AfterFunc(rest, func() {
				r.mu.Lock()
				defer r.mu.Unlock()
				r.cond.Broadcast()
			})
			r.cond.Wait()
			wake.Stop()
			continue
		}
		r.rested = now.Add(time.Duration(f.size) * time.Second / updateRate)
		delete(r.last, f.update)
		r.drop()
		return f.lines, nil
	}
}

// due is when the update first in the queue goes.
func (r *relay) due() time.Time {
	if r.waiting > 0 {
		for _, f := range r.queue {
			if at := f.at.Add(behindUpdate); f.update == "" && at.Before(r.rested) {
				return at
			}
		}
	}
	return r.rested
}

// drop takes the first frame off the queue.
func (r *relay) drop() {
	r.queue[0] = nil
	r.queue = r.queue[1:]
}

// Read is the SDK's end of the relay.
func (r *relay) Read(p []byte) (int, error) {
	for len(r.rest) == 0 {
		lines, err := r.next()
		if err != nil {
			r.drainOne.Do(func() { close(r.drained) })
			return 0, err
		}
		r.rest = lines
	}
	n := copy(p, r.rest[0])
	if r.rest[0] = r.rest[0][n:]; len(r.rest[0]) == 0 {
		r.rest = r.rest[1:]
	}
	return n, nil
}

// abandon drops what waits: the next Read finds the end.
func (r *relay) abandon() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.abandoned = true
	r.queue, r.last = nil, map[string]*frame{}
	r.cond.Broadcast()
}

// assembler puts lines together in frames. What it does not know as omp
// writes it, it gives as it comes, a line a frame.
type assembler struct {
	// chunks is the rpc_chunk sequence coming in, left the lines it lacks.
	chunks *frame
	id     string
	next   int
	left   int
}

func (a *assembler) add(line []byte) []*frame {
	chunk, ok := chunkOf(line)
	if a.chunks != nil {
		if ok && chunk.id == a.id && chunk.index == a.next {
			a.chunks.lines = append(a.chunks.lines, line)
			a.chunks.size += len(line)
			a.next++
			if a.left--; a.left > 0 {
				return nil
			}
			f := a.chunks
			a.chunks = nil
			return []*frame{f}
		}
		// Cut by another line: the SDK's to judge.
		return append(a.flush(), a.add(line)...)
	}
	if !ok {
		return []*frame{{update: updateOf(line), lines: [][]byte{line}, size: len(line)}}
	}
	if chunk.index != 0 || chunk.count < 2 {
		return []*frame{{lines: [][]byte{line}, size: len(line)}}
	}
	a.chunks = &frame{update: updateOf(chunk.head), lines: [][]byte{line}, size: len(line)}
	a.id, a.next, a.left = chunk.id, 1, chunk.count-1
	return nil
}

// flush gives a sequence that will not be completed, which is no update to leave others out for.
func (a *assembler) flush() []*frame {
	if a.chunks == nil {
		return nil
	}
	f := a.chunks
	a.chunks, f.update = nil, ""
	return []*frame{f}
}

type chunkHead struct {
	id           string
	index, count int
	// head is the start of the frame the sequence carries, in its first chunk.
	head []byte
}

// frameHead is how much of a frame's start tells what it is: its type and ids, which omp writes first.
const frameHead = 600

var (
	chunkRe  = regexp.MustCompile(`^\{"type":"rpc_chunk","chunkId":"([^"\\]+)","index":(\d{1,6}),"count":(\d{1,6}),"byteLength":\d+,"data":"`)
	updateRe = regexp.MustCompile(`^(?:\{"type":"subagent_event","payload":\{"id":("(?:[^"\\]|\\.)*"),"event":)?\{"type":"tool_execution_update","toolCallId":("(?:[^"\\]|\\.)*")`)
)

func chunkOf(line []byte) (chunkHead, bool) {
	m := chunkRe.FindSubmatchIndex(line[:min(len(line), frameHead)])
	if m == nil {
		return chunkHead{}, false
	}
	c := chunkHead{id: string(line[m[2]:m[3]])}
	c.index, _ = strconv.Atoi(string(line[m[4]:m[5]]))
	c.count, _ = strconv.Atoi(string(line[m[6]:m[7]]))
	if c.index == 0 {
		data := line[m[1]:]
		data = data[:min(len(data), frameHead)/4*4]
		head := make([]byte, base64.StdEncoding.DecodedLen(len(data)))
		n, _ := base64.StdEncoding.Decode(head, data)
		c.head = head[:n]
	}
	return c, true
}

// updateOf is the call a frame starting with head updates, in the subagent
// that makes it; "" for a frame of any other kind.
func updateOf(head []byte) string {
	m := updateRe.FindSubmatch(head[:min(len(head), frameHead)])
	if m == nil {
		return ""
	}
	return string(m[1]) + string(m[2])
}
