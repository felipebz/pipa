package winexec

import "testing"

func TestBatchCommandLine(t *testing.T) {
	got, err := batchCommandLine(`C:\Windows\System32\cmd.exe`, `C:\VS Code\bin\code.cmd`, []string{"-g", `C:\src\R&D (1)\a^b.go:3:1`})
	want := `"C:\Windows\System32\cmd.exe" /d /s /c ""C:\VS Code\bin\code.cmd" "-g" "C:\src\R&D (1)\a^b.go:3:1""`
	if err != nil || got != want {
		t.Fatalf("got %s, %v\nwant %s", got, err, want)
	}
	// What quotes cannot keep from cmd is refused.
	for _, arg := range []string{`C:\src\%PATH%.go`, `C:\src\a!b.go`, `C:\src\a".go`, "a\nb", `C:\src\`, ""} {
		if _, err := batchCommandLine(`cmd.exe`, `code.cmd`, []string{arg}); err == nil {
			t.Errorf("%q: no error", arg)
		}
	}
}
