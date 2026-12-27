package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// McpPair is one entry of a server's env or headers in mcp.json.
type McpPair struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// McpOAuth is the oauth block of an http or sse server in mcp.json: the
// client of an app already registered with the provider, for servers that
// do not register one themselves. Empty fields are not in the file, and
// CallbackPort 0 is none.
type McpOAuth struct {
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
	Scope        string `json:"scope"`
	RedirectURI  string `json:"redirectUri"`
	CallbackPort int    `json:"callbackPort"`
	CallbackPath string `json:"callbackPath"`
	Prompt       string `json:"prompt"`
}

// mcp.json has no omp command for a server's environment variables,
// headers or oauth client: /mcp add takes none. pipa writes those three
// fields itself and nothing else in the file, which omp owns. Its auth block,
// where omp keeps what a sign-in gave, is never touched.

// McpConfigPath is the mcp.json omp reads for scope: "user" is in the
// directory omp config path names for the tab's profile, "project" in the
// tab's folder.
func (t *Tab) McpConfigPath(ctx context.Context, scope string) (string, error) {
	switch scope {
	case "project":
		return filepath.Join(t.Cwd(), ".omp", "mcp.json"), nil
	case "user":
		out, err := t.config(ctx, "path")
		if err != nil {
			return "", err
		}
		dir := strings.TrimSpace(string(out))
		if dir == "" {
			return "", errors.New("omp config path printed nothing")
		}
		return filepath.Join(dir, "mcp.json"), nil
	}
	return "", fmt.Errorf("unknown scope %q", scope)
}

// object is a JSON object that keeps its keys in the order they came and its
// values as they were written: what pipa does not touch stays as it is.
type object struct {
	keys []string
	vals map[string]json.RawMessage
}

func parseObject(b []byte) (*object, error) {
	dec := json.NewDecoder(bytes.NewReader(b))
	if tok, err := dec.Token(); err != nil {
		return nil, err
	} else if d, ok := tok.(json.Delim); !ok || d != '{' {
		return nil, errors.New("not an object")
	}
	o := &object{vals: map[string]json.RawMessage{}}
	for dec.More() {
		tok, err := dec.Token()
		if err != nil {
			return nil, err
		}
		key := tok.(string)
		var raw json.RawMessage
		if err := dec.Decode(&raw); err != nil {
			return nil, err
		}
		o.set(key, raw)
	}
	if _, err := dec.Token(); err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, errors.New("text after the object")
	}
	return o, nil
}

func (o *object) set(key string, raw json.RawMessage) {
	if _, ok := o.vals[key]; !ok {
		o.keys = append(o.keys, key)
	}
	o.vals[key] = raw
}

func (o *object) remove(key string) {
	if _, ok := o.vals[key]; !ok {
		return
	}
	delete(o.vals, key)
	for i, k := range o.keys {
		if k == key {
			o.keys = append(o.keys[:i], o.keys[i+1:]...)
			break
		}
	}
}

func jsonString(s string) []byte {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(s)
	return bytes.TrimRight(b.Bytes(), "\n")
}

func (o *object) compact() []byte {
	var b bytes.Buffer
	b.WriteByte('{')
	for i, k := range o.keys {
		if i > 0 {
			b.WriteByte(',')
		}
		b.Write(jsonString(k))
		b.WriteByte(':')
		b.Write(o.vals[k])
	}
	b.WriteByte('}')
	return b.Bytes()
}

// child is the object at key, nil when key is absent.
func (o *object) child(key string) (*object, error) {
	raw, ok := o.vals[key]
	if !ok {
		return nil, nil
	}
	c, err := parseObject(raw)
	if err != nil {
		return nil, fmt.Errorf("%s is not an object", key)
	}
	return c, nil
}

// serverEntry reads path and finds the entry of server name.
func serverEntry(path, name string) (root, servers, entry *object, err error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil, nil, fmt.Errorf("%s does not exist", path)
		}
		return nil, nil, nil, err
	}
	if root, err = parseObject(data); err != nil {
		return nil, nil, nil, fmt.Errorf("%s is not valid JSON: %w", path, err)
	}
	if servers, err = root.child("mcpServers"); err != nil {
		return nil, nil, nil, fmt.Errorf("%s: %w", path, err)
	}
	if servers != nil {
		if entry, err = servers.child(name); err != nil {
			return nil, nil, nil, fmt.Errorf("%s: server %q: %w", path, name, err)
		}
	}
	if entry == nil {
		return nil, nil, nil, fmt.Errorf("server %q is not in %s", name, path)
	}
	return root, servers, entry, nil
}

func checkField(field string) error {
	if field != "env" && field != "headers" {
		return fmt.Errorf("unknown field %q", field)
	}
	return nil
}

// ReadMcpPairs is the env or headers of server name in the mcp.json at path, in the file's order.
func ReadMcpPairs(path, name, field string) ([]McpPair, error) {
	if err := checkField(field); err != nil {
		return nil, err
	}
	_, _, entry, err := serverEntry(path, name)
	if err != nil {
		return nil, err
	}
	obj, err := entry.child(field)
	if err != nil {
		return nil, fmt.Errorf("server %q: %w", name, err)
	}
	pairs := []McpPair{}
	if obj == nil {
		return pairs, nil
	}
	for _, k := range obj.keys {
		var v string
		if err := json.Unmarshal(obj.vals[k], &v); err != nil {
			return nil, fmt.Errorf("server %q: %s.%s is not a string", name, field, k)
		}
		pairs = append(pairs, McpPair{k, v})
	}
	return pairs, nil
}

// WriteMcpPairs sets the env or headers of server name in the mcp.json at
// path, touching nothing else: the other servers, fields pipa does not know
// and the order stay. merge adds pairs to what is there (a header /mcp add
// wrote from a token stays); otherwise they replace it, and none removes the
// field. It refuses a server the file lacks and a file that is not JSON.
func WriteMcpPairs(path, name, field string, pairs []McpPair, merge bool) error {
	if err := checkField(field); err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, p := range pairs {
		if p.Key == "" {
			return errors.New("a name is empty")
		}
		if seen[p.Key] {
			return fmt.Errorf("%q is given twice", p.Key)
		}
		seen[p.Key] = true
	}
	root, servers, entry, err := serverEntry(path, name)
	if err != nil {
		return err
	}
	cur, err := entry.child(field)
	if err != nil {
		return fmt.Errorf("server %q: %w", name, err)
	}
	next := cur
	if next == nil || !merge {
		next = &object{vals: map[string]json.RawMessage{}}
	}
	for _, p := range pairs {
		next.set(p.Key, jsonString(p.Value))
	}
	if len(next.keys) == 0 {
		entry.remove(field)
	} else {
		entry.set(field, next.compact())
	}
	return saveEntry(path, root, servers, name, entry)
}

// saveEntry puts entry back as server name and writes the file.
func saveEntry(path string, root, servers *object, name string, entry *object) error {
	servers.set(name, entry.compact())
	root.set("mcpServers", servers.compact())
	var out bytes.Buffer
	if err := json.Indent(&out, root.compact(), "", "  "); err != nil {
		return err
	}
	out.WriteByte('\n')
	return replaceFile(path, out.Bytes())
}

// replaceFile writes data over path through a temporary file renamed over it,
// readable by the user only: the file can hold secrets.
func replaceFile(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".mcp-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(0o600); err != nil && !errors.Is(err, os.ErrInvalid) {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// oauthKeys are the oauth fields, in the order a new block has them.
var oauthKeys = []string{"clientId", "clientSecret", "scope", "redirectUri", "callbackPort", "callbackPath", "prompt"}

func (o McpOAuth) strings() map[string]string {
	return map[string]string{"clientId": o.ClientID, "clientSecret": o.ClientSecret, "scope": o.Scope, "redirectUri": o.RedirectURI, "callbackPath": o.CallbackPath, "prompt": o.Prompt}
}

// check is what omp itself refuses when it signs in (mcp/oauth-flow.ts), said before the file holds it.
func (o McpOAuth) check() error {
	if o.CallbackPort < 0 || o.CallbackPort > 65535 {
		return errors.New("the callback port must be from 1 to 65535")
	}
	if o.ClientSecret != "" && o.ClientID == "" {
		return errors.New("a client secret needs a client ID")
	}
	if o.RedirectURI == "" {
		return nil
	}
	u, err := url.Parse(o.RedirectURI)
	if err != nil || u.Host == "" {
		return fmt.Errorf("the redirect URI %q is not a URL", o.RedirectURI)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("the redirect URI must use http or https")
	}
	if u.Scheme == "https" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1") {
		if o.CallbackPort == 0 {
			return errors.New("an https redirect URI on localhost needs a callback port, for the local listener behind your TLS terminator")
		}
		port := 443
		if u.Port() != "" {
			port, _ = strconv.Atoi(u.Port())
		}
		if o.CallbackPort == port {
			return errors.New("an https redirect URI on localhost cannot share the callback port: terminate TLS apart and forward to it")
		}
	}
	return nil
}

func (o McpOAuth) trimmed() McpOAuth {
	o.ClientID, o.ClientSecret, o.Scope = strings.TrimSpace(o.ClientID), strings.TrimSpace(o.ClientSecret), strings.TrimSpace(o.Scope)
	o.RedirectURI, o.CallbackPath, o.Prompt = strings.TrimSpace(o.RedirectURI), strings.TrimSpace(o.CallbackPath), strings.TrimSpace(o.Prompt)
	return o
}

// httpEntry is serverEntry for a server that has an oauth block to have: http or sse.
func httpEntry(path, name string) (root, servers, entry *object, err error) {
	root, servers, entry, err = serverEntry(path, name)
	if err != nil {
		return
	}
	var typ string
	if raw, ok := entry.vals["type"]; ok {
		_ = json.Unmarshal(raw, &typ)
	}
	if typ != "http" && typ != "sse" {
		return nil, nil, nil, fmt.Errorf("server %q is not an http or sse server: oauth is for those", name)
	}
	return
}

// ReadMcpOAuth is the oauth block of server name in the mcp.json at path; all empty when it has none.
func ReadMcpOAuth(path, name string) (McpOAuth, error) {
	var o McpOAuth
	_, _, entry, err := httpEntry(path, name)
	if err != nil {
		return o, err
	}
	obj, err := entry.child("oauth")
	if err != nil {
		return o, fmt.Errorf("server %q: %w", name, err)
	}
	if obj == nil {
		return o, nil
	}
	for k, raw := range obj.vals {
		switch k {
		case "callbackPort":
			if err := json.Unmarshal(raw, &o.CallbackPort); err != nil {
				return o, fmt.Errorf("server %q: oauth.callbackPort is not a number", name)
			}
		case "clientId", "clientSecret", "scope", "redirectUri", "callbackPath", "prompt":
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return o, fmt.Errorf("server %q: oauth.%s is not a string", name, k)
			}
			switch k {
			case "clientId":
				o.ClientID = v
			case "clientSecret":
				o.ClientSecret = v
			case "scope":
				o.Scope = v
			case "redirectUri":
				o.RedirectURI = v
			case "callbackPath":
				o.CallbackPath = v
			case "prompt":
				o.Prompt = v
			}
		}
	}
	return o, nil
}

// WriteMcpOAuth sets the oauth block of server name in the mcp.json at path:
// the fields given, none that is empty, and no block when none is left. What
// else is in the block, and in the file, stays, and so does the auth block,
// which is omp's.
func WriteMcpOAuth(path, name string, o McpOAuth) error {
	o = o.trimmed()
	if err := o.check(); err != nil {
		return err
	}
	root, servers, entry, err := httpEntry(path, name)
	if err != nil {
		return err
	}
	obj, err := entry.child("oauth")
	if err != nil {
		return fmt.Errorf("server %q: %w", name, err)
	}
	if obj == nil {
		obj = &object{vals: map[string]json.RawMessage{}}
	}
	for _, k := range oauthKeys {
		if k == "callbackPort" {
			if o.CallbackPort == 0 {
				obj.remove(k)
			} else {
				obj.set(k, json.RawMessage(strconv.Itoa(o.CallbackPort)))
			}
			continue
		}
		if v := o.strings()[k]; v == "" {
			obj.remove(k)
		} else {
			obj.set(k, jsonString(v))
		}
	}
	if len(obj.keys) == 0 {
		entry.remove("oauth")
	} else {
		entry.set("oauth", obj.compact())
	}
	return saveEntry(path, root, servers, name, entry)
}
