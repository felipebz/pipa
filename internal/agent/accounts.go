package agent

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// loginTimeout bounds a login: omp answers it only once the provider's flow
// ends, which waits for the browser and for the code the user pastes (omp
// gives that input ten minutes).
const loginTimeout = 30 * time.Minute

// LoginProvider is an OAuth provider omp can log in to.
type LoginProvider struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Available is false when the provider cannot log in here.
	Available     bool `json:"available"`
	Authenticated bool `json:"authenticated"`
}

// LoginAccount is a stored credential logout can remove.
type LoginAccount struct {
	CredentialID int64  `json:"credentialId"`
	Label        string `json:"label"`
	Detail       string `json:"detail"`
	// Type is oauth or api_key.
	Type string `json:"type"`
	// Active marks credentials the session may be using.
	Active bool `json:"active"`
}

// LogoutResult says what still authenticates the provider after a logout.
type LogoutResult struct {
	// RemainingSource names the source that still authenticates it: another
	// stored credential, an environment variable or a config key; "" for none.
	RemainingSource string `json:"remainingSource"`
	// SignOutError says why signing out at the provider failed; the
	// credential is removed regardless.
	SignOutError string `json:"signOutError"`
}

// Accounts is a short-lived omp process that logs a profile in and out of
// providers: `omp --mode rpc --no-session`, so it works without a tab and
// leaves nothing in a conversation. Credentials live in the profile, shared
// by every omp process that runs it.
type Accounts struct {
	Profile string
	p       *process
	done    chan struct{}
}

// StartAccounts starts the process for opts' profile. ui receives the
// extension_ui_request frames of a login (open_url, notify, input) as omp
// writes them.
func StartAccounts(ctx context.Context, opts Options, ui func(request json.RawMessage)) (*Accounts, error) {
	exe := opts.Executable
	if exe == "" {
		exe = "omp"
	}
	profile, fromArgs := ProfileArg(opts.ExtraArgs)
	env := opts.Env
	if !fromArgs {
		profile = opts.Profile
		env = append(env[:len(env):len(env)], "OMP_PROFILE="+profile)
	}
	// --no-ui keeps extensions headless: the only UI requests are the login's.
	args := append([]string{"--mode", "rpc", "--no-session", "--no-ui"}, opts.ExtraArgs...)
	p, err := startProcess(ctx, exe, args, os.TempDir(), env, nil)
	if err != nil {
		return nil, err
	}
	a := &Accounts{Profile: profile, p: p, done: make(chan struct{})}
	go func() {
		defer close(a.done)
		for frame := range p.client.Frames() {
			if _, ok := frame.Value.(omprpc.ExtensionUiRequest); !ok {
				continue
			}
			if b, err := json.Marshal(frame); err == nil {
				ui(b)
			}
		}
	}()
	return a, nil
}

// CommandOutput runs a command that omp answers by itself, as /usage, in an
// omp of its own with opts' profile, and returns what it says.
func CommandOutput(ctx context.Context, opts Options, command string) (string, error) {
	exe := opts.Executable
	if exe == "" {
		exe = "omp"
	}
	args := append([]string{"--mode", "rpc", "--no-session", "--no-ui"}, opts.ExtraArgs...)
	p, err := startProcess(ctx, exe, args, os.TempDir(), append(opts.Env[:len(opts.Env):len(opts.Env)], "OMP_PROFILE="+opts.Profile), nil)
	if err != nil {
		return "", err
	}
	defer p.stop()
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	said := make(chan string, 1)
	go func() {
		for frame := range p.client.Frames() {
			if out, ok := frame.Value.(omprpc.CommandOutputEvent); ok {
				select {
				case said <- out.Text:
				default:
				}
			}
		}
		close(said)
	}()
	data, err := p.client.Call(ctx, "prompt", map[string]any{"message": command}, 0)
	if err != nil {
		return "", err
	}
	var r struct{ AgentInvoked bool }
	if json.Unmarshal(data, &r) == nil && r.AgentInvoked {
		return "", errors.New("omp does not have " + command)
	}
	select {
	case text, ok := <-said:
		if !ok {
			return "", errors.New(p.stop())
		}
		return text, nil
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// Alive reports whether the process still runs.
func (a *Accounts) Alive() bool {
	return a.p.client.Err() == nil
}

// Providers lists the OAuth providers and whether the profile is logged in to each.
func (a *Accounts) Providers(ctx context.Context) ([]LoginProvider, error) {
	var out struct {
		Providers []LoginProvider `json:"providers"`
	}
	err := a.call(ctx, "get_login_providers", nil, 0, &out)
	return out.Providers, err
}

// Login runs a provider's login. It returns once the login ended; meanwhile
// its requests reach ui. A failure carries omp's message as it is.
func (a *Accounts) Login(ctx context.Context, providerID string) error {
	return a.call(ctx, "login", map[string]any{"providerId": providerID}, loginTimeout, nil)
}

// Accounts lists the stored credentials of a provider, active ones first.
func (a *Accounts) Accounts(ctx context.Context, providerID string) ([]LoginAccount, error) {
	var out struct {
		Accounts []LoginAccount `json:"accounts"`
	}
	err := a.call(ctx, "get_logout_accounts", map[string]any{"providerId": providerID}, 0, &out)
	return out.Accounts, err
}

// Logout removes one stored credential.
func (a *Accounts) Logout(ctx context.Context, providerID string, credentialID int64) (LogoutResult, error) {
	var out LogoutResult
	err := a.call(ctx, "logout", map[string]any{"providerId": providerID, "credentialId": credentialID}, 0, &out)
	return out, err
}

// Respond answers a login's input request; see Tab.Respond.
func (a *Accounts) Respond(raw map[string]any) error {
	variant, err := uiResponse(raw)
	if err != nil {
		return err
	}
	return a.p.client.Send(variant)
}

// Close ends the process; a login in progress fails.
func (a *Accounts) Close() {
	a.p.stop()
	<-a.done
}

// call runs command and decodes its data into out. omp's refusal comes back
// as its own message; the process ending, with how it ended.
func (a *Accounts) call(ctx context.Context, command string, params any, timeout time.Duration, out any) error {
	data, err := a.p.client.Call(ctx, command, params, timeout)
	if err != nil {
		var failed *omprpc.CommandError
		if errors.As(err, &failed) {
			return errors.New(failed.Message)
		}
		if a.p.client.Err() != nil {
			return errors.New(a.p.stop())
		}
		return err
	}
	if out == nil || len(data) == 0 {
		return nil
	}
	return json.Unmarshal(data, out)
}
