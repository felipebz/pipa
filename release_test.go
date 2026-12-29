package main

import (
	"encoding/json"
	"os"
	"regexp"
	"testing"
)

// The packages take their version from these files, which release-please
// bumps together (release-please-config.json): each must say build/config.yml's.
func TestPackagesShareTheVersion(t *testing.T) {
	read := func(path string) string {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	marked := regexp.MustCompile(`"(\d+\.\d+\.\d+)"\s*[#;] x-release-please-version`)
	for _, path := range []string{"build/linux/nfpm/nfpm.yaml", "build/windows/nsis/wails_tools.nsh"} {
		if m := marked.FindStringSubmatch(read(path)); m == nil || m[1] != version {
			t.Errorf("%s: %v, want %q", path, m, version)
		}
	}
	plist := regexp.MustCompile(`<string>(\d+\.\d+\.\d+)</string> <!-- x-release-please-version -->`).FindAllStringSubmatch(read("build/darwin/Info.plist"), -1)
	if len(plist) != 2 || plist[0][1] != version || plist[1][1] != version {
		t.Errorf("build/darwin/Info.plist: %v, want %q twice", plist, version)
	}
	if m := regexp.MustCompile(`(?m)^sonar\.projectVersion=([^\r\n]*)`).FindStringSubmatch(read("sonar-project.properties")); m == nil || m[1] != version {
		t.Errorf("sonar-project.properties: %v, want %q", m, version)
	}
	var info struct {
		Fixed struct {
			FileVersion    string `json:"file_version"`
			ProductVersion string `json:"product_version"`
		} `json:"fixed"`
		Info map[string]struct{ FileVersion, ProductVersion, FileDescription string } `json:"info"`
	}
	if err := json.Unmarshal([]byte(read("build/windows/info.json")), &info); err != nil {
		t.Fatal(err)
	}
	got := []string{info.Fixed.FileVersion, info.Fixed.ProductVersion, info.Info["0409"].FileVersion, info.Info["0409"].ProductVersion}
	for _, v := range got {
		if v != version {
			t.Errorf("build/windows/info.json: %v, want %q", got, version)
			break
		}
	}
	// The Task Manager calls the app by it; Wails' update:build-assets writes the description there.
	if d := info.Info["0409"].FileDescription; d != "pipa" {
		t.Errorf("build/windows/info.json: FileDescription %q, want the app's name", d)
	}
}
