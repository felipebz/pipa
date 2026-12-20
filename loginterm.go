package main

import (
	"errors"
	"os"
	"strings"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// LoginOutput is a piece of what `omp login` printed; Run says which login.
type LoginOutput struct {
	Run  int    `json:"run"`
	Text string `json:"text"`
}

// LoginExit ends a login: omp's exit status, or -1 when pipa ended it.
type LoginExit struct {
	Run  int `json:"run"`
	Code int `json:"code"`
}

// loginTerm is the `omp login` of the login dialog: one at a time.
type loginTerm struct {
	mu    sync.Mutex
	run   int
	login *agent.Login
}

// StartLogin runs `omp login` for a profile ("" for the default), in the
// same omp and environment as a tab, ending one still running. Its output
// and end come as login:output and login:exit events of the run it returns;
// SendLoginInput passes a line to it and StopLogin ends it. For a profile
// with no model to use, where omp ends before an Accounts process can serve.
func (s *OmpService) StartLogin(profile string) (int, error) {
	if profile != "" && !agent.ValidProfile(profile) {
		return 0, errors.New("invalid omp profile: " + profile)
	}
	s.StopLogin()
	r := &s.loginTerm
	r.mu.Lock()
	defer r.mu.Unlock()
	r.run++
	run := r.run
	opts := agent.Options{Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS")), Profile: profile}
	l, err := agent.StartLogin(opts, func(text string) {
		application.Get().Event.Emit("login:output", LoginOutput{Run: run, Text: text})
	}, func(code int) {
		application.Get().Event.Emit("login:exit", LoginExit{Run: run, Code: code})
	})
	if err != nil {
		return 0, err
	}
	r.login = l
	return run, nil
}

// SendLoginInput passes a line to the running login: text and a newline.
func (s *OmpService) SendLoginInput(text string) error {
	r := &s.loginTerm
	r.mu.Lock()
	l := r.login
	r.mu.Unlock()
	if l == nil {
		return errors.New("no login is running")
	}
	return l.Send(text)
}

// StopLogin ends the running login, if any.
func (s *OmpService) StopLogin() {
	r := &s.loginTerm
	r.mu.Lock()
	l := r.login
	r.login = nil
	r.mu.Unlock()
	if l != nil {
		l.Stop()
	}
}
