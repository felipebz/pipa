package agent

import "context"

// Plugins is what omp plugin list --json prints for the tab: the plugins
// installed from npm and from marketplaces, in its profile. Which ones are the
// project's depends on the folder omp runs in, the tab's. The text is left as
// omp gives it: the screen shows it whole when it is not the list it knows.
func (t *Tab) Plugins(ctx context.Context) (string, error) {
	out, err := t.cli(ctx, "plugin", "list", "--json")
	return string(out), err
}
