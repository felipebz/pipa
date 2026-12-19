package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// accountsRun is the omp process of the settings' Accounts section: one at a
// time, for the profile shown, until the dialog closes or a login is cancelled.
type accountsRun struct {
	mu   sync.Mutex
	proc *agent.Accounts
}

// accounts returns the process for profile, starting it when there is none
// for it. The lock is held while it starts, so calls wait for one process.
func (s *OmpService) accounts(profile string) (*agent.Accounts, error) {
	if profile != "" && !agent.ValidProfile(profile) {
		return nil, fmt.Errorf("invalid omp profile: %q", profile)
	}
	r := &s.accountsRun
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.proc != nil && r.proc.Profile == profile && r.proc.Alive() {
		return r.proc, nil
	}
	if r.proc != nil {
		r.proc.Close()
		r.proc = nil
	}
	opts := agent.Options{Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS")), Profile: profile}
	proc, err := agent.StartAccounts(context.Background(), opts, func(request json.RawMessage) {
		application.Get().Event.Emit("accounts:ui", request)
	})
	if err != nil {
		return nil, err
	}
	r.proc = proc
	return proc, nil
}

// LoginProviders lists the OAuth providers of an omp profile ("" for the
// default) and whether it is logged in to each.
func (s *OmpService) LoginProviders(profile string) ([]agent.LoginProvider, error) {
	a, err := s.accounts(profile)
	if err != nil {
		return nil, err
	}
	return a.Providers(context.Background())
}

// LoginAccounts lists a provider's stored credentials in a profile.
func (s *OmpService) LoginAccounts(profile, provider string) ([]agent.LoginAccount, error) {
	a, err := s.accounts(profile)
	if err != nil {
		return nil, err
	}
	return a.Accounts(context.Background(), provider)
}

// Login logs a profile in to a provider and returns once the login ended.
// Its steps come as accounts:ui events (open_url, notify, input); answer
// input with LoginRespond. CloseAccounts cancels it.
func (s *OmpService) Login(profile, provider string) error {
	a, err := s.accounts(profile)
	if err != nil {
		return err
	}
	return a.Login(context.Background(), provider)
}

// LoginRespond answers a login's input request.
func (s *OmpService) LoginRespond(response map[string]any) error {
	r := &s.accountsRun
	r.mu.Lock()
	a := r.proc
	r.mu.Unlock()
	if a == nil {
		return errors.New("no login is running")
	}
	return a.Respond(response)
}

// Logout removes one stored credential of a provider in a profile.
func (s *OmpService) Logout(profile, provider string, credentialID int64) (agent.LogoutResult, error) {
	a, err := s.accounts(profile)
	if err != nil {
		return agent.LogoutResult{}, err
	}
	return a.Logout(context.Background(), provider, credentialID)
}

// CloseAccounts ends the Accounts process, and with it a login in progress.
func (s *OmpService) CloseAccounts() {
	r := &s.accountsRun
	r.mu.Lock()
	a := r.proc
	r.proc = nil
	r.mu.Unlock()
	if a != nil {
		a.Close()
	}
}

// ReloadTab starts a tab's omp again on its session, for it to read its
// profile's credentials anew after a login or logout.
func (s *OmpService) ReloadTab(id string) error {
	tab, err := s.tab(id)
	if err != nil {
		return err
	}
	return tab.Reload()
}
