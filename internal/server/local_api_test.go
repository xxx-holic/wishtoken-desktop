package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/xxx-holic/wishtoken-desktop/internal/config"
)

func localAPIFixture(t *testing.T) (*fixture, string, string) {
	t.Helper()
	cfg := config.Default()
	cfg.DesktopMode, cfg.APIKey = true, "fixture-management-key"
	f := newFixture(t, cfg, testAccount("acct_one", "one@example.test"), testAccount("acct_two", "two@example.test"))
	var member, outside string
	for _, a := range f.srv.Store.List() {
		if a.AccountID == "acct_one" {
			member = a.ID
		} else {
			outside = a.ID
		}
	}
	next := *f.srv.Config()
	next.ActiveAccountID = outside
	next.LocalAPI = config.LocalAPIConfig{Enabled: true, APIKey: "fixture-model-key", MemberIDs: []string{member}}
	f.srv.setConfig(&next)
	return f, member, outside
}

func localAPIRequest(t *testing.T, f *fixture, method, path, key string, payload any) (int, string) {
	t.Helper()
	raw, _ := json.Marshal(payload)
	r, _ := http.NewRequest(method, f.api.URL+path, bytes.NewReader(raw))
	r.Header.Set("Authorization", "Bearer "+key)
	r.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	return response.StatusCode, string(body)
}

func TestLocalAPIKeyMemberAndChannelBoundaries(t *testing.T) {
	f, member, outside := localAPIFixture(t)
	body := object{"model": "gpt-6.2-sol", "input": "fixture", "reasoning": object{"effort": "high"}}
	headers := map[string]string{"Authorization": "Bearer fixture-model-key"}
	response, data := post(t, f.api.URL+"/v1/responses", body, headers)
	if response.StatusCode != 200 || !strings.Contains(data, "response.completed") || f.bpsHdr.Load().(http.Header).Get("Chatgpt-Account-Id") != "acct_one" {
		t.Fatalf("member pool did not override desktop selection: %d %s", response.StatusCode, data)
	}
	for _, test := range []struct{ name, value string }{{"X-GPTBridge-Account", outside}, {"X-GPTBridge-Channel", "codex"}, {"X-GPTBridge-Channel", "work"}, {"X-GPTBridge-Channel", "fenjue"}} {
		headers[test.name] = test.value
		response, data = post(t, f.api.URL+"/v1/responses", body, headers)
		if response.StatusCode != 403 {
			t.Fatalf("scope escaped via %s: %d %s", test.name, response.StatusCode, data)
		}
		delete(headers, test.name)
	}
	headers["X-GPTBridge-Account"] = member
	response, _ = post(t, f.api.URL+"/v1/responses", body, headers)
	if response.StatusCode != 200 || f.codexHit.Load() != 0 || f.bpsHits.Load() != 2 {
		t.Fatal("valid member failed or rejected request reached upstream")
	}
	for _, path := range []string{"/api/accounts", "/api/local-api/credentials", "/api/settings"} {
		status, _ := localAPIRequest(t, f, "GET", path, "fixture-model-key", nil)
		if status != 403 {
			t.Fatalf("model key reached management: %s %d", path, status)
		}
	}
	status, models := localAPIRequest(t, f, "GET", "/v1/models", "fixture-model-key", nil)
	if status != 200 || !strings.Contains(models, "gpt-6.2-sol") || strings.Contains(models, "-wm") || strings.Contains(models, `"max"`) {
		t.Fatalf("wrong local catalog: %d %s", status, models)
	}
	status, view := localAPIRequest(t, f, "GET", "/api/local-api", "fixture-management-key", nil)
	if status != 200 || strings.Contains(view, "fixture-model-key") || strings.Contains(view, "fixture-management-key") || strings.Contains(view, "access_token") {
		t.Fatal("public service view exposed credentials")
	}
}

func TestLocalAPIStopEmptyMembersAndKeyRotation(t *testing.T) {
	f, member, _ := localAPIFixture(t)
	status, data := localAPIRequest(t, f, "PUT", "/api/local-api", "fixture-management-key", object{"enabled": false})
	if status != 200 {
		t.Fatalf("stop: %d %s", status, data)
	}
	status, _ = localAPIRequest(t, f, "GET", "/v1/models", "fixture-model-key", nil)
	if status != 503 {
		t.Fatal("stopped service accepted a request")
	}
	status, _ = localAPIRequest(t, f, "PUT", "/api/local-api", "fixture-management-key", object{"member_ids": []string{}, "enabled": true})
	if status != 400 {
		t.Fatal("enabled an empty service")
	}
	status, _ = localAPIRequest(t, f, "POST", "/api/local-api/rotate-key", "fixture-management-key", object{})
	if status != 200 {
		t.Fatal("rotation failed")
	}
	key := f.srv.Config().LocalAPI.APIKey
	if key == "fixture-model-key" || len(key) < 60 {
		t.Fatal("rotation did not generate a fresh key")
	}
	status, _ = localAPIRequest(t, f, "GET", "/v1/models", "fixture-model-key", nil)
	if status != 401 {
		t.Fatal("revoked key still accepted")
	}
	status, _ = localAPIRequest(t, f, "PUT", "/api/local-api", "fixture-management-key", object{"member_ids": []string{member}, "enabled": true})
	if status != 200 {
		t.Fatal("restart failed")
	}
	status, _ = localAPIRequest(t, f, "GET", "/v1/models", key, nil)
	if status != 200 {
		t.Fatal("new key failed")
	}
	saved, err := config.Load(f.srv.cfgPath)
	if err != nil || saved.LocalAPI.APIKey != key || !saved.LocalAPI.Enabled || len(saved.LocalAPI.MemberIDs) != 1 {
		t.Fatalf("service did not persist: %v", err)
	}
	if err := f.srv.updateLocalAPI(func(c *config.LocalAPIConfig) error { c.MemberIDs = []string{}; return nil }); err != nil {
		t.Fatal(err)
	}
	status, _ = localAPIRequest(t, f, "POST", "/v1/responses", key, object{"model": "gpt-6.2-sol", "input": "fixture"})
	if status != 503 || f.bpsHits.Load() != 0 {
		t.Fatal("empty pool fell through to other accounts")
	}
}

func TestLocalAPIStandardCodexProfileHasNoOAuthIdentity(t *testing.T) {
	f, _, _ := localAPIFixture(t)
	home := t.TempDir()
	t.Setenv("GPTBRIDGE_HOME", home)
	status, data := localAPIRequest(t, f, "POST", "/api/local-api/launch", "fixture-management-key", object{"target": "app", "app_mode": "isolated", "prepare_only": true, "model": "gpt-6.2-sol", "effort": "high"})
	if status != 200 {
		t.Fatalf("prepare failed: %d %s", status, data)
	}
	var result struct {
		Home string `json:"home"`
	}
	_ = json.Unmarshal([]byte(data), &result)
	text, err := os.ReadFile(filepath.Join(result.Home, "config.toml"))
	if err != nil || !strings.Contains(string(text), "requires_openai_auth = false") || !strings.Contains(string(text), `web_search = "live"`) {
		t.Fatalf("not a standard provider profile: %v", err)
	}
	auth, _ := os.ReadFile(filepath.Join(result.Home, "auth.json"))
	var credentials map[string]string
	_ = json.Unmarshal(auth, &credentials)
	if credentials["OPENAI_API_KEY"] != "fixture-model-key" || len(credentials) != 1 {
		t.Fatal("profile did not use its separate model key")
	}
	if _, err := os.Stat(filepath.Join(result.Home, "bridge-identity.json")); !os.IsNotExist(err) {
		t.Fatal("API profile projected OAuth identity")
	}
	if strings.Contains(data, "fixture-model-key") || strings.Contains(data, "access_token") {
		t.Fatal("launch response exposed a credential")
	}
	status, _ = localAPIRequest(t, f, "POST", "/api/local-api/launch", "fixture-management-key", object{"target": "app", "prepare_only": true, "model": "gpt-6.2-sol", "effort": "max"})
	if status != 400 {
		t.Fatal("unverified effort silently mapped")
	}
}

func TestLocalAPIImageWithUpdatedHistoricalTools(t *testing.T) {
	f, _, _ := localAPIFixture(t)
	imageBytes := []byte("synthetic screen bytes")
	uploads := 0
	attachments := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		uploads++
		file, _, err := r.FormFile("file")
		if err != nil {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		defer file.Close()
		if r.MultipartForm != nil {
			defer r.MultipartForm.RemoveAll()
		}
		data, _ := io.ReadAll(file)
		if !bytes.Equal(data, imageBytes) || r.Header.Get("Chatgpt-Account-Id") != "acct_one" {
			t.Error("attachment bytes or member changed")
		}
		_, _ = io.WriteString(w, `{"file_id":"file-service-screen"}`)
	}))
	defer attachments.Close()
	f.srv.Router.BPS.AttachmentsURL = attachments.URL
	tool := func(description string) []any {
		return []any{object{"type": "namespace", "name": "collaboration", "tools": []any{object{"type": "function", "name": "spawn_agent", "description": description, "parameters": object{"type": "object", "properties": object{"task": object{"type": "string"}}}}}}}
	}
	body := object{"model": "gpt-6.2-astra", "stream": true, "input": []any{
		object{"type": "additional_tools", "tools": tool("old-contract")},
		object{"type": "function_call", "namespace": "collaboration", "name": "spawn_agent", "call_id": "old-call", "arguments": `{"task":"previous"}`},
		object{"type": "function_call_output", "call_id": "old-call", "output": "previous result retained"},
		object{"type": "additional_tools", "tools": tool("current-contract")},
		object{"role": "user", "content": []any{object{"type": "input_text", "text": "Inspect screenshot"}, object{"type": "input_image", "image_url": "data:image/png;base64," + base64.StdEncoding.EncodeToString(imageBytes), "detail": "original"}}},
	}}
	response, data := post(t, f.api.URL+"/v1/responses", body, map[string]string{"Authorization": "Bearer fixture-model-key"})
	if response.StatusCode != 200 || !strings.Contains(data, "response.completed") {
		t.Fatalf("image/tool history failed: %d %s", response.StatusCode, data)
	}
	sent, _ := json.Marshal(f.bpsBody.Load())
	for _, value := range []string{"current-contract", "file-service-screen", "previous result retained", "Inspect screenshot"} {
		if !strings.Contains(string(sent), value) {
			t.Fatalf("lost %s", value)
		}
	}
	if strings.Contains(string(sent), "old-contract") || uploads != 1 || f.codexHit.Load() != 0 {
		t.Fatal("stale tools, wrong upload count or channel fallback")
	}
}
