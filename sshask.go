package main

import (
	"context"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// SSHQuestion is something the ssh of a tab being opened asks the user, until
// AnswerSSH or an SSHQuestionOver with its ID.
type SSHQuestion struct {
	ID   int    `json:"id"`
	Host string `json:"host"`
	// Kind is one of agent's: key, passphrase, password, confirm, notice or secret.
	Kind string `json:"kind"`
	// Text is ssh's own; Again says that it did not take the answer before.
	Text  string `json:"text"`
	Again bool   `json:"again"`
}

// SSHQuestionOver takes a question back: ssh no longer waits for it.
type SSHQuestionOver struct {
	ID int `json:"id"`
}

type sshAnswer struct {
	text string
	ok   bool
}

// sshQuestions holds those waiting for the user. An answer goes from the call
// that brings it to ssh, and nowhere else.
type sshQuestions struct {
	mu      sync.Mutex
	last    int
	waiting map[int]chan sshAnswer
}

// askSSH gives the UI the questions of host's ssh.
func (s *OmpService) askSSH(host string) func(context.Context, agent.SSHQuestion) (string, bool) {
	return func(ctx context.Context, q agent.SSHQuestion) (string, bool) {
		w := &s.sshQuestions
		answer := make(chan sshAnswer, 1)
		w.mu.Lock()
		w.last++
		id := w.last
		if w.waiting == nil {
			w.waiting = map[int]chan sshAnswer{}
		}
		w.waiting[id] = answer
		w.mu.Unlock()
		eventSink{s: s}.emit("pipa:ssh-question", SSHQuestion{ID: id, Host: host, Kind: q.Kind, Text: q.Text, Again: q.Again})
		select {
		case a := <-answer:
			return a.text, a.ok
		case <-ctx.Done():
			w.mu.Lock()
			delete(w.waiting, id)
			w.mu.Unlock()
			eventSink{s: s}.emit("pipa:ssh-question-over", SSHQuestionOver{ID: id})
			return "", false
		}
	}
}

// AnswerSSH answers a question of ssh; ok false gives the connection up.
func (s *OmpService) AnswerSSH(id int, answer string, ok bool) {
	w := &s.sshQuestions
	w.mu.Lock()
	defer w.mu.Unlock()
	if to := w.waiting[id]; to != nil {
		delete(w.waiting, id)
		to <- sshAnswer{answer, ok}
	}
}

func init() {
	application.RegisterEvent[SSHQuestion]("pipa:ssh-question")
	application.RegisterEvent[SSHQuestionOver]("pipa:ssh-question-over")
}
