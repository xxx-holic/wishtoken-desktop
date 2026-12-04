package localcodex

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func bpsAuthFixture(t *testing.T) Options {
	t.Helper()
	root := t.TempDir()
	o, err := Prepare(Options{Home: filepath.Join(root, "codex-home"), Directory: root, BaseURL: "http://127.0.0.1:1", APIKey: "synthetic-local-bps-key", AccountID: "acc-fixture", Channel: "bps", Model: "gpt-6.2-astra", Effort: "high", AccessToken: "upstream-token-must-stay-in-bridge", AuthAPIURL: "http://127.0.0.1:1/auth-must-not-be-used"})
	if err != nil {
		t.Fatal(err)
	}
	return o
}

func TestBPSUsesLocalAPIAuthWithoutChatGPTLogin(t *testing.T) {
	o := bpsAuthFixture(t)
	if o.AccessToken != "" || o.AuthAPIURL != "" {
		t.Fatal("BPS retained a ChatGPT login dependency")
	}
	raw, err := os.ReadFile(filepath.Join(o.Home, "auth.json"))
	var auth map[string]any
	if err != nil || json.Unmarshal(raw, &auth) != nil || len(auth) != 1 || auth["OPENAI_API_KEY"] != o.APIKey {
		t.Fatal("BPS did not store its local API credential")
	}
	if _, err := os.Stat(filepath.Join(o.Home, "bridge-identity.json")); !os.IsNotExist(err) {
		t.Fatal("BPS still depends on the App identity adapter")
	}
	config, _ := os.ReadFile(filepath.Join(o.Home, "config.toml"))
	for _, want := range []string{`requires_openai_auth = false`, `cli_auth_credentials_store = "file"`, `"X-GPTBridge-Account" = "acc-fixture"`, `"X-GPTBridge-Channel" = "bps"`} {
		if !strings.Contains(string(config), want) {
			t.Fatalf("missing %s", want)
		}
	}
	t.Setenv("OPENAI_API_KEY", "unrelated-shell-key")
	t.Setenv("CODEX_ACCESS_TOKEN", "unrelated-shell-token")
	if env := strings.Join(Environment(o), "\n"); strings.Contains(env, "unrelated-shell") || strings.Contains(env, "CODEX_AUTHAPI_BASE_URL=") {
		t.Fatal("ambient authentication leaked into the BPS terminal")
	}
}

// This uses the real released CLI on Windows, macOS and Linux in CI. No model
// request, browser login, OTP or real account is involved.
func TestInstalledCodexBPSAPIAuth(t *testing.T) {
	binary := os.Getenv("GPTBRIDGE_TEST_CODEX_BINARY")
	if binary == "" {
		t.Skip("set GPTBRIDGE_TEST_CODEX_BINARY to check the installed CLI")
	}
	o := bpsAuthFixture(t)
	env := Environment(o)
	// A plain terminal must also recognize auth.json without injected bridge keys.
	plain := make([]string, 0, len(env))
	for _, value := range env {
		if !strings.HasPrefix(value, "GPTBRIDGE_CODEX_KEY=") {
			plain = append(plain, value)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, "login", "status")
	cmd.Env, cmd.Dir = plain, o.Directory
	output, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(strings.ToLower(string(output)), "api key") {
		t.Fatalf("BPS credential not recognized: %v; %s", err, output)
	}
	t.Log("Real Codex recognizes BPS local API auth without browser login or OTP")
	if runtime.GOOS == "windows" {
		return
	}
	// Run the actual generated macOS/Linux launcher through its native shell;
	// substitute only the final interactive action with real `codex login status`.
	wrapper := filepath.Join(o.Directory, "codex-auth-probe")
	script := "#!/bin/sh\nif [ \"$1\" = '--help' ]; then exit 0; fi\n[ -z \"$OPENAI_API_KEY$CODEX_AUTHAPI_BASE_URL$CODEX_ACCESS_TOKEN\" ] || exit 91\nexec " + shellQuote(binary) + " login status\n"
	if err := os.WriteFile(wrapper, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	launcher := filepath.Join(o.Home, "auth-check.command")
	if err := os.WriteFile(launcher, []byte(macTerminalScript(o, wrapper, os.Getenv("PATH"))), 0700); err != nil {
		t.Fatal(err)
	}
	shell := "/bin/bash"
	if runtime.GOOS == "darwin" {
		shell = "/bin/zsh"
	}
	cmd = exec.CommandContext(ctx, shell, launcher)
	cmd.Env = append(plain, "OPENAI_API_KEY=unrelated", "CODEX_ACCESS_TOKEN=unrelated", "CODEX_AUTHAPI_BASE_URL=http://127.0.0.1:1")
	cmd.Stdin = strings.NewReader("\n")
	output, err = cmd.CombinedOutput()
	if err != nil || !strings.Contains(strings.ToLower(string(output)), "api key") {
		t.Fatalf("native launcher auth failed: %v; %s", err, output)
	}
	t.Log("Native shell launcher recognizes the local key and clears inherited login state")
}
