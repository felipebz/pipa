package agent

import "testing"

// bunCrash has the shape of what omp prints when it dies of an error (here
// a project config.yml that does not parse): the source around the throw,
// the line that says why, the stack.
const bunCrash = `6139 |         return s.settings;
6140 |       case "invalid":
6141 |         throw new Error("Settings config is invalid: " + e + ": " + String(s.error));
                              ^
error: Settings config is invalid: /p/.omp/config.yml: SyntaxError: YAML Parse error: Multiline implicit key
      at #ot (/$bunfs/root/chunks/cli.js:6141:24)
      at async <anonymous> (/$bunfs/root/chunks/cli.js:6101:31)
`

const bunCrashLine = "error: Settings config is invalid: /p/.omp/config.yml: SyntaxError: YAML Parse error: Multiline implicit key"

func TestErrorFirst(t *testing.T) {
	for _, tc := range []struct{ name, out, want string }{
		{
			name: "the line that says why comes first, the rest under it as it came",
			out:  bunCrash,
			want: bunCrashLine + `
6139 |         return s.settings;
6140 |       case "invalid":
6141 |         throw new Error("Settings config is invalid: " + e + ": " + String(s.error));
                              ^
      at #ot (/$bunfs/root/chunks/cli.js:6141:24)
      at async <anonymous> (/$bunfs/root/chunks/cli.js:6101:31)`,
		},
		{
			name: "an error with a name of its own",
			out:  "1 | const a = undefined\n2 | a.b\n    ^\nTypeError: undefined is not an object (evaluating 'a.b')\n      at /x.js:2:1\n",
			want: "TypeError: undefined is not an object (evaluating 'a.b')\n1 | const a = undefined\n2 | a.b\n    ^\n      at /x.js:2:1",
		},
		{
			name: "Windows line ends",
			out:  "1 | boom()\r\n    ^\r\nerror: boom\r\n      at /x.js:1:1\r\n",
			want: "error: boom\n1 | boom()\n    ^\n      at /x.js:1:1",
		},
		{
			name: "already first",
			out:  "Error: Invalid value: banana. Valid values: always-ask, yolo\n",
			want: "Error: Invalid value: banana. Valid values: always-ask, yolo",
		},
		{
			name: "no such line: the text as it came",
			out:  "Unknown setting: tools.nothing\n\nRun 'omp config list' to see available keys\n",
			want: "Unknown setting: tools.nothing\n\nRun 'omp config list' to see available keys",
		},
		{
			name: "the word inside a line is not it",
			out:  "12 |   throw new Error(\"error: not this one\")\nsomething else went wrong\n",
			want: "12 |   throw new Error(\"error: not this one\")\nsomething else went wrong",
		},
		{name: "nothing printed", out: "", want: ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := errorFirst(tc.out); got != tc.want {
				t.Errorf("got:\n%s\nwant:\n%s", got, tc.want)
			}
		})
	}
}
