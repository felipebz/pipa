// Package askpass brings the questions of an ssh to the program that started
// it. ssh runs the program SSH_ASKPASS names for each: that is the same
// executable, which finds in its environment where to ask (Main), and hands
// ssh the answer. Nothing of an answer is kept, or put where another process
// sees it: it goes over a socket only the user can open, then to ssh's pipe.
package askpass

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const (
	socketEnv = "PIPA_ASKPASS_SOCKET"
	tokenEnv  = "PIPA_ASKPASS_TOKEN"
)

// Question is what ssh asks.
type Question struct {
	// Prompt is ssh's text. Part of it may be the server's own.
	Prompt string `json:"prompt"`
	// Hint is SSH_ASKPASS_PROMPT: "confirm" for a yes or no, "none" for a
	// text that waits for no answer, "" for a line of text.
	Hint string `json:"hint"`
}

type request struct {
	Token string `json:"token"`
	Question
}

type reply struct {
	OK     bool   `json:"ok"`
	Answer string `json:"answer"`
}

// Server takes the questions of one ssh, and of those it runs to get through
// other machines: whoever holds its token, until Close.
type Server struct {
	// Env is what the ssh needs in its environment.
	Env []string

	token  string
	dir    string
	ln     net.Listener
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

// Listen starts a server. ask gets each question and returns the answer, or
// false for none; its ctx ends when ssh no longer waits, or with Close.
// program is what ssh runs to ask: this executable, or what starts it.
func Listen(program string, ask func(ctx context.Context, q Question) (string, bool)) (*Server, error) {
	base := os.Getenv("XDG_RUNTIME_DIR")
	if st, err := os.Stat(base); err != nil || !st.IsDir() {
		base = ""
	}
	// Made for the user alone.
	dir, err := os.MkdirTemp(base, "pipa-ssh-")
	if err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "ask")
	ln, err := net.Listen("unix", path)
	if err != nil {
		_ = os.RemoveAll(dir)
		return nil, err
	}
	s := &Server{token: rand.Text(), dir: dir, ln: ln}
	s.Env = []string{
		"SSH_ASKPASS=" + program,
		// Never the terminal pipa was started from.
		"SSH_ASKPASS_REQUIRE=force",
		socketEnv + "=" + path,
		tokenEnv + "=" + s.token,
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel
	s.wg.Go(func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			s.wg.Go(func() { s.serve(ctx, conn, ask) })
		}
	})
	return s, nil
}

func (s *Server) serve(ctx context.Context, conn net.Conn, ask func(context.Context, Question) (string, bool)) {
	defer conn.Close()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer context.AfterFunc(ctx, func() { _ = conn.Close() })()
	in := json.NewDecoder(io.LimitReader(conn, 64<<10))
	var r request
	if in.Decode(&r) != nil || subtle.ConstantTimeCompare([]byte(r.Token), []byte(s.token)) != 1 {
		return
	}
	go func() {
		// The other end says nothing more: this returns as it goes.
		_, _ = conn.Read(make([]byte, 1))
		cancel()
	}()
	answer, ok := ask(ctx, r.Question)
	if ctx.Err() == nil {
		_ = json.NewEncoder(conn).Encode(reply{OK: ok, Answer: answer})
	}
}

// Close ends the server and the questions waiting.
func (s *Server) Close() {
	s.cancel()
	_ = s.ln.Close()
	s.wg.Wait()
	_ = os.RemoveAll(s.dir)
}

// Asking reports whether this process was started by ssh, to ask.
func Asking() bool { return os.Getenv(socketEnv) != "" }

// Main asks what ssh gave in args and prints the answer for it; it returns the
// exit status, which tells ssh whether there is one.
func Main(args []string) int {
	conn, err := net.Dial("unix", os.Getenv(socketEnv))
	if err != nil {
		return 1
	}
	defer conn.Close()
	q := Question{Prompt: strings.Join(args, " "), Hint: os.Getenv("SSH_ASKPASS_PROMPT")}
	if json.NewEncoder(conn).Encode(request{Token: os.Getenv(tokenEnv), Question: q}) != nil {
		return 1
	}
	var r reply
	if json.NewDecoder(conn).Decode(&r) != nil || !r.OK {
		return 1
	}
	fmt.Println(r.Answer)
	return 0
}
