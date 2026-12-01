package localcodex

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBPS62ProfilesPreserveModelAndCapabilities(t *testing.T) {
	for _, id := range []string{"gpt-6.2-astra", "gpt-6.2-sol"} {
		t.Run(id, func(t *testing.T) {
			root := t.TempDir()
			o, err := Prepare(Options{Home: filepath.Join(root, "profile"), Directory: root, BaseURL: "http://127.0.0.1:8792", Channel: "bps", Model: id, Effort: "xhigh", Speed: "standard"})
			if err != nil {
				t.Fatal(err)
			}
			config, _ := os.ReadFile(filepath.Join(o.Home, "config.toml"))
			if !strings.Contains(string(config), `web_search = "live"`) {
				t.Fatal("BPS live web search missing")
			}
			if !strings.Contains(string(config), `model = "`+id+`"`) || !strings.Contains(string(config), `"X-GPTBridge-Channel" = "bps"`) {
				t.Fatal("model or route changed")
			}
			var catalog struct {
				Models []map[string]any `json:"models"`
			}
			raw, _ := os.ReadFile(filepath.Join(o.Home, "models.json"))
			if err := json.Unmarshal(raw, &catalog); err != nil {
				t.Fatal(err)
			}
			found := false
			for _, m := range catalog.Models {
				if m["slug"] != id {
					continue
				}
				found = true
				if m["apply_patch_tool_type"] != "freeform" || len(m["service_tiers"].([]any)) != 0 {
					t.Fatal("tool or speed contract changed")
				}
				levels := m["supported_reasoning_levels"].([]any)
				if len(levels) != 4 {
					t.Fatal("unexpected BPS reasoning levels")
				}
				for _, level := range levels {
					if e := level.(map[string]any)["effort"]; e == "max" || e == "ultra" {
						t.Fatal("unverified effort advertised")
					}
				}
			}
			if !found {
				t.Fatal("selected model missing from Codex catalog")
			}
		})
	}
}
