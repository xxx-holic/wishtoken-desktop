package localcodex

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPreparedLaunchPreservesGlobalProfile(t *testing.T) {
	home := t.TempDir()
	config := []byte("model_provider = \"existing\"\n[mcp_servers.kept]\ncommand = \"node\"\n")
	auth := []byte(`{"OPENAI_API_KEY":"synthetic-only"}`)
	if err := os.WriteFile(filepath.Join(home, "config.toml"), config, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, "auth.json"), auth, 0600); err != nil {
		t.Fatal(err)
	}
	o, err := prepareLaunch(Options{Prepared: true, Home: home, Directory: t.TempDir(), Model: "must-not-rewrite"})
	if err != nil || o.Home != home {
		t.Fatalf("prepared launch: %v", err)
	}
	for name, expected := range map[string][]byte{"config.toml": config, "auth.json": auth} {
		actual, err := os.ReadFile(filepath.Join(home, name))
		if err != nil || string(actual) != string(expected) {
			t.Fatalf("changed %s", name)
		}
	}
	if _, err := prepareLaunch(Options{Prepared: true, Home: t.TempDir(), Directory: home}); err == nil {
		t.Fatal("missing configuration accepted")
	}
	if _, err := prepareLaunch(Options{Prepared: true, Home: home, Directory: "relative"}); err == nil {
		t.Fatal("relative project accepted")
	}
}

func TestGlobalHomeUsesConfiguredDesktopHome(t *testing.T) {
	home := t.TempDir()
	t.Setenv("GPTBRIDGE_MAIN_CODEX_HOME", home)
	got, err := MainHome()
	if err != nil || got != home {
		t.Fatalf("unexpected global home: %q, %v", got, err)
	}
	t.Setenv("GPTBRIDGE_MAIN_CODEX_HOME", "relative")
	if _, err := MainHome(); err == nil {
		t.Fatal("relative global home accepted")
	}
}
