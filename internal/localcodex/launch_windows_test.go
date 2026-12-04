package localcodex

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestWindowsDaemonCompatibilityAndResume(t *testing.T) {
	for _, supported := range []bool{true, false} {
		t.Run(map[bool]string{true: "new", false: "legacy"}[supported], func(t *testing.T) {
			dir := t.TempDir()
			bin := filepath.Join(dir, "codex-test.ps1")
			help := "legacy"
			if supported {
				help = "--no-daemon"
			}
			script := "if ($args -contains '--help') { Write-Output '" + help + "'; exit 0 }; $args | ConvertTo-Json -Compress"
			if err := os.WriteFile(bin, []byte(script), 0600); err != nil {
				t.Fatal(err)
			}
			for _, resume := range []bool{false, true} {
				// Match Launch: retain the user's execution policy. This locally
				// generated fixture does not need an execution-policy override.
				out, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedCommand(windowsTerminalScript(Options{Directory: dir, Resume: resume}, bin))).CombinedOutput()
				if err != nil {
					t.Fatalf("%v: %s", err, out)
				}
				if strings.Contains(string(out), "--no-daemon") != supported {
					t.Fatalf("wrong compatibility: %s", out)
				}
				if strings.Contains(string(out), "resume") != resume {
					t.Fatalf("resume lost: %s", out)
				}
			}
		})
	}
}

func TestWindowsPreparedTerminalUsesGlobalProfile(t *testing.T) {
	if os.Getenv("GPTBRIDGE_TEST_TERMINAL") != "1" {
		t.Skip("interactive terminal acceptance is opt-in")
	}
	home, project := t.TempDir(), t.TempDir()
	config := []byte("model_provider = \"fixture\"\n[mcp_servers.kept]\ncommand = \"node\"\n")
	if err := os.WriteFile(filepath.Join(home, "config.toml"), config, 0600); err != nil {
		t.Fatal(err)
	}
	result := filepath.Join(home, "terminal-receipt.json")
	bin := filepath.Join(home, "fixture-codex.cmd")
	receiptCommand := "@{home=$env:CODEX_HOME; directory=(Get-Location).Path; arguments=@($env:GPTBRIDGE_FIXTURE_ARGS.Split(' '))} | ConvertTo-Json -Compress | Set-Content -Encoding utf8 -LiteralPath " + psQuote(result)
	script := "@echo off\r\nif \"%~1\"==\"--help\" (echo --no-daemon & exit /b 0)\r\nset \"GPTBRIDGE_FIXTURE_ARGS=%*\"\r\npowershell.exe -NoProfile -NonInteractive -EncodedCommand " + encodedCommand(receiptCommand) + "\r\n"
	if err := os.WriteFile(bin, []byte(script), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GPTBRIDGE_CODEX_BIN", bin)
	pid, err := Launch(Options{Prepared: true, Home: home, Directory: project, Channel: "bps", APIKey: "synthetic-local-key", Resume: true})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = exec.Command("taskkill.exe", "/PID", strconv.Itoa(pid), "/T", "/F").Run() }()
	var raw []byte
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(100 * time.Millisecond) {
		raw, err = os.ReadFile(result)
		if err == nil && json.Valid([]byte(strings.TrimPrefix(string(raw), "\ufeff"))) {
			break
		}
	}
	var receipt struct {
		Home      string   `json:"home"`
		Directory string   `json:"directory"`
		Arguments []string `json:"arguments"`
	}
	if err := json.Unmarshal([]byte(strings.TrimPrefix(string(raw), "\ufeff")), &receipt); err != nil {
		t.Fatal(err)
	}
	if receipt.Home != home || !strings.EqualFold(receipt.Directory, project) || strings.Join(receipt.Arguments, " ") != "--no-daemon resume --last" {
		t.Fatalf("unexpected terminal receipt: %+v", receipt)
	}
	actual, _ := os.ReadFile(filepath.Join(home, "config.toml"))
	if string(actual) != string(config) {
		t.Fatal("global configuration rewritten")
	}
}
