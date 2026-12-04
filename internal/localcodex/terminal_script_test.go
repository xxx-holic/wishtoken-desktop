package localcodex

import (
	"strings"
	"testing"
)

func TestMacTerminalQuoting(t *testing.T) {
	o := Options{Home: "/Users/test/a'b", Directory: "/tmp/项目 $(touch forbidden)", APIKey: "local-key", Resume: true}
	script := macTerminalScript(o, "/tmp/codex space/bin/codex", "/opt/homebrew/bin:/usr/bin")
	for _, want := range []string{"CODEX_HOME='/Users/test/a'\\''b'", "cd -- '/tmp/项目 $(touch forbidden)'", "'/tmp/codex space/bin/codex' \"${codex_args[@]}\" resume --last", "codex_args+=(--no-daemon)", "/bin/rm -f -- \"$0\"", "unset GPTBRIDGE_CODEX_KEY"} {
		if !strings.Contains(script, want) {
			t.Fatalf("missing safely quoted fragment %q", want)
		}
	}
}

func TestMacTerminalAuthEnvironment(t *testing.T) {
	o := Options{Home: "/tmp/profile", Directory: "/tmp", Channel: "codex", AuthAPIURL: "http://127.0.0.1:8792/private'identity"}
	script := macTerminalScript(o, "/tmp/codex", "/usr/bin")
	if !strings.Contains(script, "export CODEX_AUTHAPI_BASE_URL='http://127.0.0.1:8792/private'\\''identity'") {
		t.Fatal("macOS native launch dropped the identity adapter environment")
	}
	o.Channel = "bps"
	script = macTerminalScript(o, "/tmp/codex", "/usr/bin")
	if strings.Contains(script, "export CODEX_AUTHAPI_BASE_URL=") || !strings.Contains(script, "unset CODEX_AUTHAPI_BASE_URL OPENAI_API_KEY OPENAI_BASE_URL CODEX_API_KEY CODEX_ACCESS_TOKEN") {
		t.Fatal("BPS inherited native login state")
	}
}
