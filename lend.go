package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/gateway"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// The accounts a tab on another machine works with: "" for those of that
// machine, "here" for those of this one's default omp profile and
// "here:<profile>" for another profile's.
const accountsHere = "here"

// profileHere is the profile of this machine accounts names, false for "".
func profileHere(accounts string) (string, bool) {
	if accounts == accountsHere {
		return "", true
	}
	return strings.CutPrefix(accounts, accountsHere+":")
}

func validAccounts(host, accounts string) bool {
	if accounts == "" {
		return true
	}
	profile, ok := profileHere(accounts)
	return ok && host != "" && (profile == "" || agent.ValidProfile(profile))
}

// HostAccounts is what the UI offers for the accounts of a tab on another machine.
type HostAccounts struct {
	// Here is false where those of this machine cannot be used (gateway.Supported).
	Here bool `json:"here"`
	// Last is the choice made for each host the last time; one without uses its own.
	Last map[string]string `json:"last"`
}

// HostAccounts says which accounts can be chosen, and which were.
func (s *OmpService) HostAccounts() HostAccounts {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	out := HostAccounts{Here: gateway.Supported, Last: map[string]string{}}
	for host, a := range s.state.HostAccounts {
		if out.Here && validAccounts(host, a) {
			out.Last[host] = a
		}
	}
	return out
}

func (p *persisted) setHostAccounts(host, accounts string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.HostAccounts[host] == accounts {
		return
	}
	if accounts == "" {
		delete(p.HostAccounts, host)
	} else {
		if p.HostAccounts == nil {
			p.HostAccounts = map[string]string{}
		}
		p.HostAccounts[host] = accounts
	}
	p.save()
}

// lend starts what lets host use the models of the accounts here, for tab id
// until endLease. nil is for the host's own accounts.
func (s *OmpService) lend(ctx context.Context, id, host, accounts string) (*agent.Gateway, error) {
	profile, here := profileHere(accounts)
	if !here {
		return nil, nil
	}
	l, err := s.gateways.Acquire(ctx, profile, host)
	return s.lent(ctx, id, l, err)
}

// lendLater is lend for a tab whose omp does not start yet: the gateway starts
// meanwhile, and the token is had from Ready.
func (s *OmpService) lendLater(ctx context.Context, id, host, accounts string) (*agent.Gateway, error) {
	profile, here := profileHere(accounts)
	if !here {
		return nil, nil
	}
	port, wait, err := s.gateways.Begin(ctx, profile, host)
	if err != nil {
		return s.lent(ctx, id, nil, err)
	}
	later := sync.OnceValues(func() (*agent.Gateway, error) {
		l, err := wait()
		return s.lent(ctx, id, l, err)
	})
	go func() { _, _ = later() }()
	return &agent.Gateway{Port: port, Later: later}, nil
}

// lent makes l tab id's, or says why there is none.
func (s *OmpService) lent(ctx context.Context, id string, l *gateway.Lease, err error) (*agent.Gateway, error) {
	switch {
	case ctx.Err() != nil:
		if err == nil {
			l.Release()
		}
		return nil, &agent.HostError{Kind: agent.HostCancelled}
	case errors.Is(err, gateway.ErrNoAccounts):
		return nil, &agent.HostError{Kind: agent.HostNoAccounts}
	case err != nil:
		return nil, &agent.HostError{Kind: agent.HostAccounts, Detail: err.Error()}
	}
	s.mu.Lock()
	if s.leases == nil {
		s.leases = map[string]*gateway.Lease{}
	}
	s.leases[id] = l
	s.mu.Unlock()
	return &agent.Gateway{Port: l.Port, Token: l.Token, Providers: l.Providers}, nil
}

// endLease takes the accounts here from tab id, if it had them.
func (s *OmpService) endLease(id string) {
	s.mu.Lock()
	l := s.leases[id]
	delete(s.leases, id)
	s.mu.Unlock()
	if l != nil {
		l.Release()
	}
}

// GatewayChanged tells the tabs that use the accounts here that the gateway
// of this machine, which their models come through, ended by itself. Up says
// that it is back; else it will not be, for these tabs.
type GatewayChanged struct {
	Tabs   []string `json:"tabs"`
	Up     bool     `json:"up"`
	Detail string   `json:"detail"`
}

func (s *OmpService) gatewayChanged(profile string, up bool, detail string) {
	s.mu.Lock()
	tabs := []string{}
	for id, l := range s.leases {
		if l.Profile == profile {
			tabs = append(tabs, id)
		}
	}
	s.mu.Unlock()
	slices.Sort(tabs)
	eventSink{s: s}.emit("pipa:gateway", GatewayChanged{Tabs: tabs, Up: up, Detail: detail})
}

// UsageHere runs /usage, or /usage reset, in an omp of this machine with
// profile, and returns what it says: a tab on another machine that uses the
// accounts here cannot ask about them.
func (s *OmpService) UsageHere(profile, command string) (string, error) {
	if command != "/usage" && command != "/usage reset" && !strings.HasPrefix(command, "/usage reset ") || strings.ContainsAny(command, "\r\n") {
		return "", fmt.Errorf("not a usage command: %q", command)
	}
	if profile != "" && !agent.ValidProfile(profile) {
		return "", fmt.Errorf("invalid omp profile: %q", profile)
	}
	opts := agent.Options{Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS")), Profile: profile}
	return agent.CommandOutput(context.Background(), opts, command)
}

func init() {
	application.RegisterEvent[GatewayChanged]("pipa:gateway")
}
