package askpass

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	if Asking() {
		os.Exit(Main(os.Args[1:]))
	}
	os.Exit(m.Run())
}

// as asks as ssh would, with env, and returns what ssh would read.
func as(t *testing.T, ctx context.Context, env []string, prompt string) (string, error) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(ctx, exe, prompt)
	cmd.Env = append(os.Environ(), env...)
	out, err := cmd.Output()
	return string(out), err
}

func listen(t *testing.T, ask func(context.Context, Question) (string, bool)) *Server {
	t.Helper()
	s, err := Listen("unused", ask)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s
}

func TestAnswersReachSSH(t *testing.T) {
	s := listen(t, func(_ context.Context, q Question) (string, bool) {
		return "to " + q.Prompt + "/" + q.Hint + " \"é", q.Prompt != "no answer"
	})
	if out, err := as(t, t.Context(), append(s.Env, "SSH_ASKPASS_PROMPT=confirm"), "a 'prompt'"); err != nil || strings.TrimRight(out, "\r\n") != `to a 'prompt'/confirm "é` {
		t.Errorf("%q, %v", out, err)
	}
	if out, err := as(t, t.Context(), s.Env, "no answer"); err == nil || out != "" {
		t.Errorf("without an answer: %q, %v", out, err)
	}
}

// Only the ssh pipa started has the token, and only while it starts.
func TestNobodyElseAsks(t *testing.T) {
	asked := false
	s := listen(t, func(context.Context, Question) (string, bool) { asked = true; return "secret", true })
	for _, token := range []string{"", "x", s.token[1:], s.token + "x"} {
		if out, err := as(t, t.Context(), append(s.Env, tokenEnv+"="+token), "password:"); err == nil || out != "" {
			t.Errorf("token %q: %q", token, out)
		}
	}
	s.Close()
	if out, err := as(t, t.Context(), s.Env, "password:"); err == nil || out != "" {
		t.Errorf("after the end: %q", out)
	}
	if asked {
		t.Error("the user was asked")
	}
	if _, err := os.Stat(s.dir); err == nil {
		t.Error("the socket's folder is left")
	}
}

func TestQuestionEndsWithSSH(t *testing.T) {
	asked, over := make(chan bool, 1), make(chan bool, 1)
	s := listen(t, func(ctx context.Context, _ Question) (string, bool) {
		asked <- true
		<-ctx.Done()
		over <- true
		return "late", true
	})
	ctx, cancel := context.WithCancel(t.Context())
	go func() { <-asked; cancel() }()
	_, _ = as(t, ctx, s.Env, "password:")
	select {
	case <-over:
	case <-time.After(5 * time.Second):
		t.Error("still asking")
	}
}
