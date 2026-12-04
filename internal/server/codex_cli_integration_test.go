package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/xxx-holic/wishtoken-desktop/internal/basispoints"
	"github.com/xxx-holic/wishtoken-desktop/internal/config"
	"github.com/xxx-holic/wishtoken-desktop/internal/localcodex"
	"github.com/xxx-holic/wishtoken-desktop/internal/testutil"
)

// Opt-in: a real installed Codex executes tools against the real local bridge.
// Only the remote model is synthetic; no credentials or upstream API are used.
func TestInstalledCodexBPS62ToolsAndSearch(t *testing.T) {
	testInstalledCodexBPS62(t, false)
}

func TestInstalledCodexLocalAPIBPS62ToolsAndSearch(t *testing.T) {
	testInstalledCodexBPS62(t, true)
}

func testInstalledCodexBPS62(t *testing.T, apiService bool) {
	binary := os.Getenv("GPTBRIDGE_TEST_CODEX_BINARY")
	if binary == "" {
		t.Skip("set GPTBRIDGE_TEST_CODEX_BINARY to test an installed Codex")
	}
	for _, model := range []string{"gpt-6.2-astra", "gpt-6.2-sol"} {
		t.Run(model, func(t *testing.T) {
			base := filepath.Join("..", "..", "build", "validation", "codex-fixtures")
			if err := os.MkdirAll(base, 0700); err != nil {
				t.Fatal(err)
			}
			root, err := os.MkdirTemp(base, "bps62-")
			if err != nil {
				t.Fatal(err)
			}
			root, _ = filepath.Abs(root)
			t.Cleanup(func() { _ = os.RemoveAll(root) })
			if err := os.WriteFile(filepath.Join(root, "input.txt"), []byte("17 25\n"), 0600); err != nil {
				t.Fatal(err)
			}
			cfg := config.Default()
			cfg.DesktopMode = true
			cfg.APIKey = "fixture-cli-key"
			f := newFixture(t, cfg, testAccount("fixture_cli", "fixture@example.test"))
			key := cfg.APIKey
			if apiService {
				key = "fixture-local-api-cli-key"
				if err := f.srv.updateLocalAPI(func(service *config.LocalAPIConfig) error {
					service.Enabled, service.APIKey = true, key
					service.MemberIDs = []string{f.srv.Store.List()[0].ID}
					return nil
				}); err != nil {
					t.Fatal(err)
				}
			}
			handler := f.srv.Handler()
			entry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/responses") {
					if r.Header.Get("Authorization") != "Bearer "+key {
						t.Error("Codex sent the wrong local credential")
					}
					raw, _ := io.ReadAll(r.Body)
					_ = r.Body.Close()
					r.Body = io.NopCloser(strings.NewReader(string(raw)))
					var request object
					_ = json.Unmarshal(raw, &request)
					if tools, ok := request["tools"].([]any); ok {
						for _, item := range tools {
							if tool, ok := item.(map[string]any); ok && strings.HasPrefix(fmt.Sprint(tool["type"]), "web_search") {
								value, _ := json.Marshal(tool)
								t.Logf("Codex search declaration: %s", value)
							}
						}
					}
				}
				handler.ServeHTTP(w, r)
			}))
			t.Cleanup(entry.Close)
			var requests atomic.Int32
			var toolResultSeen atomic.Bool
			var mode string
			command := "awk '{print $1 + $2}' input.txt"
			if runtime.GOOS == "windows" {
				command = "$n = (Get-Content -Raw -LiteralPath 'input.txt').Trim() -split ' '; [int]$n[0] + [int]$n[1]"
			}
			patch := "*** Begin Patch\n*** Add File: result.txt\n+42\n*** End Patch"
			declared := regexp.MustCompile(`Client tool "([^"]+)" \((function|custom)\)`)
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				n := requests.Add(1)
				var body object
				if json.NewDecoder(r.Body).Decode(&body) != nil {
					http.Error(w, "bad fixture request", 400)
					return
				}
				if body["model"] != model || body["tools"] != nil {
					t.Error("model substituted or caller tools leaked to gateway")
				}
				input := fmt.Sprint(body["input"])
				if !strings.Contains(input, "Live web search is enabled") {
					t.Error("CLI did not enable live search")
				}
				if n > 1 && strings.Contains(input, "function_call_output") && strings.Contains(input, "42") {
					toolResultSeen.Store(true)
				}
				found := map[string]string{}
				for _, match := range declared.FindAllStringSubmatch(input, -1) {
					found[match[1]] = match[2]
				}
				nameFor := func(suffix string) string {
					for name := range found {
						if name == suffix || strings.HasSuffix(name, "."+suffix) {
							return name
						}
					}
					return ""
				}
				var output []any
				name, code, summary := "", "", "Fixture tool"
				if n == 1 {
					if name = nameFor("exec"); name != "" && found[name] == "custom" {
						mode = "exec"
						args, _ := json.Marshal(object{"cmd": command, "workdir": root})
						patchJSON, _ := json.Marshal(patch)
						code = "text(await tools.exec_command(" + string(args) + ")); text(await tools.apply_patch(" + string(patchJSON) + "));"
						summary = basispoints.CustomMarker + name
					} else {
						mode = "separate"
						name = nameFor("exec_command")
						arguments := object{"cmd": command, "workdir": root}
						if name == "" {
							name = nameFor("shell_command")
							arguments = object{"command": command, "workdir": root}
						}
						envelope, _ := json.Marshal(object{"name": name, "arguments": arguments})
						code = string(envelope)
					}
				} else if n == 2 && mode == "separate" {
					name = nameFor("apply_patch")
					code = patch
					summary = basispoints.CustomMarker + name
				}
				if name != "" {
					args, _ := json.Marshal(object{"summary": summary, "extended_summary": "Run the isolated Codex compatibility fixture tools.", "code": code, "destructive": false, "references": []any{}})
					output = []any{object{"type": "function_call", "id": fmt.Sprintf("fc_%d", n), "call_id": fmt.Sprintf("call_%d", n), "name": basispoints.TransportTool, "arguments": string(args), "status": "completed"}}
				} else {
					if n == 1 {
						t.Error("installed Codex exposed no supported command tool")
					}
					output = []any{object{"type": "web_search_call", "id": "ws_fixture", "status": "completed", "action": object{"type": "search", "query": "Python pathlib documentation"}}, object{"type": "message", "id": "msg_final", "role": "assistant", "status": "completed", "content": []any{object{"type": "output_text", "text": "Fixture complete: result.txt contains 42. https://docs.python.org/3/library/pathlib.html", "annotations": []any{}}}}}
				}
				w.Header().Set("Content-Type", "text/event-stream")
				events := []object{{"type": "response.created", "response": object{"id": fmt.Sprintf("resp_%d", n), "status": "in_progress", "output": []any{}}}}
				for i, item := range output {
					events = append(events, object{"type": "response.output_item.done", "output_index": i, "item": item})
				}
				events = append(events, object{"type": "response.completed", "response": object{"id": fmt.Sprintf("resp_%d", n), "status": "completed", "model": model, "output": output, "usage": object{"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}}})
				_, _ = io.WriteString(w, testutil.SSE(events...))
			}))
			t.Cleanup(upstream.Close)
			f.srv.Router.BPS.ResponsesURL = upstream.URL
			o, err := localcodex.Prepare(localcodex.Options{APIService: apiService, Home: filepath.Join(root, "codex-home"), Directory: root, BaseURL: entry.URL, APIKey: key, Channel: "bps", Model: model, Effort: "low", AccessToken: "upstream-identity-must-not-reach-codex", AuthAPIURL: "http://127.0.0.1:1/unused-identity"})
			if err != nil {
				t.Fatal(err)
			}
			file := filepath.Join(o.Home, "config.toml")
			raw, _ := os.ReadFile(file)
			_ = os.WriteFile(file, []byte(strings.Replace(string(raw), `approval_policy = "on-request"`, `approval_policy = "never"`, 1)), 0600)
			ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, binary, "exec", "--skip-git-repo-check", "--ephemeral", "--json", "-")
			cmd.Dir = root
			for _, value := range localcodex.Environment(o) {
				key, _, _ := strings.Cut(value, "=")
				if strings.HasPrefix(key, "CODEX_") && key != "CODEX_HOME" {
					continue
				}
				if strings.HasPrefix(key, "OPENAI_") {
					continue
				}
				cmd.Env = append(cmd.Env, value)
			}
			cmd.Stdin = strings.NewReader("Read input.txt with a shell command, calculate the sum, and use apply_patch to write result.txt. This is a local synthetic compatibility fixture.")
			log, err := cmd.CombinedOutput()
			if err != nil {
				t.Fatalf("Codex failed: %v\n%s", err, log)
			}
			result, err := os.ReadFile(filepath.Join(root, "result.txt"))
			if err != nil || strings.TrimSpace(string(result)) != "42" || !toolResultSeen.Load() {
				t.Fatalf("tools did not complete: file=%q err=%v toolResult=%v\n%s", result, err, toolResultSeen.Load(), log)
			}
			if requests.Load() < 2 || requests.Load() > 3 {
				t.Fatalf("unexpected retries: %d", requests.Load())
			}
			searchSeen := false
			for _, line := range strings.Split(string(log), "\n") {
				var event object
				if json.Unmarshal([]byte(line), &event) != nil {
					continue
				}
				item, _ := event["item"].(map[string]any)
				if item["type"] == "web_search" || item["type"] == "web_search_call" {
					searchSeen = true
				}
			}
			if !searchSeen {
				t.Fatalf("Codex did not surface the hosted search item\n%s", log)
			}
			t.Logf("%s: real Codex read, computed and patched; %d BPS fixture turns; search enabled", model, requests.Load())
		})
	}
}
