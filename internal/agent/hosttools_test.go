package agent

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestOmpGetsTheToolsThatAreOnInOneList(t *testing.T) {
	for _, c := range []struct {
		suggest, notify bool
		policies        string
		want            []string
	}{
		{true, true, `{"bash":"deny"}`, []string{SuggestTool, NotifyTool}},
		{true, false, `{}`, []string{SuggestTool}},
		{false, true, `{}`, []string{NotifyTool}},
		{false, false, `{}`, nil},
		// The user's config denies one, both, or cannot be read.
		{true, true, `{"pipa_notify":"deny","pipa_suggest_conversation":"prompt"}`, []string{SuggestTool}},
		{true, true, `{"pipa_notify":"deny","pipa_suggest_conversation":"deny"}`, nil},
		{true, true, `broken`, nil},
	} {
		opts, dir := fakeOptions(t, "PIPA_FAKE_POLICIES="+c.policies)
		opts.ID, opts.Cwd, opts.ConfigOverlay = "tab-1", dir, "/overlay.yml"
		opts.Suggest, opts.Notify = func() bool { return c.suggest }, func() bool { return c.notify }
		tab, err := Start(context.Background(), opts, newTestSink())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(tab.Close)
		// The fake keeps the last list it was given, as omp does.
		b, _ := os.ReadFile(filepath.Join(dir, "set_host_tools-1"))
		var sent struct{ Tools []struct{ Name string } }
		_ = json.Unmarshal(b, &sent)
		var got []string
		for _, tool := range sent.Tools {
			got = append(got, tool.Name)
		}
		if !slices.Equal(got, c.want) {
			t.Errorf("suggest %v, notify %v, %s: %v", c.suggest, c.notify, c.policies, got)
		}
	}
}
