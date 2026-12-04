package config

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestSaveDuringTransientWindowsRead(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	cfg := Default()
	if err := cfg.Save(path); err != nil {
		t.Fatal(err)
	}
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		t.Fatal(err)
	}
	handle, err := syscall.CreateFile(name, syscall.GENERIC_READ, syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE, nil, syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		t.Fatal(err)
	}
	closed := make(chan struct{})
	go func() { time.Sleep(80 * time.Millisecond); syscall.CloseHandle(handle); close(closed) }()
	t.Cleanup(func() { <-closed })
	cfg.DefaultModel = "gpt-6.2-sol"
	if err := cfg.Save(path); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(path)
	if err != nil || len(raw) == 0 {
		t.Fatal("configuration was lost")
	}
	loaded, err := Load(path)
	if err != nil || loaded.DefaultModel != cfg.DefaultModel {
		t.Fatal("updated configuration was not persisted")
	}
	leftovers, _ := filepath.Glob(filepath.Join(filepath.Dir(path), "*.tmp*"))
	if len(leftovers) != 0 {
		t.Fatal("temporary configuration was left behind")
	}
}

func TestSavePreservesOriginalWhenWindowsLockPersists(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	cfg := Default()
	if err := cfg.Save(path); err != nil {
		t.Fatal(err)
	}
	original, _ := os.ReadFile(path)
	name, _ := syscall.UTF16PtrFromString(path)
	handle, err := syscall.CreateFile(name, syscall.GENERIC_READ, syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE, nil, syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer syscall.CloseHandle(handle)
	cfg.DefaultModel = "gpt-6.2-sol"
	if err := cfg.Save(path); err == nil {
		t.Fatal("persistent sharing lock was ignored")
	}
	current, _ := os.ReadFile(path)
	if string(current) != string(original) {
		t.Fatal("failed save modified the original configuration")
	}
	leftovers, _ := filepath.Glob(filepath.Join(filepath.Dir(path), "*.tmp*"))
	if len(leftovers) != 0 {
		t.Fatal("failed save left a temporary credential file")
	}
}
