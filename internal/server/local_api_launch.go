package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/xxx-holic/wishtoken-desktop/internal/api"
	"github.com/xxx-holic/wishtoken-desktop/internal/config"
	"github.com/xxx-holic/wishtoken-desktop/internal/localcodex"
)

func (s *Server) adminLaunchLocalAPI(w http.ResponseWriter, r *http.Request) {
	cfg := s.Config()
	if !cfg.LocalAPI.Enabled || cfg.LocalAPI.APIKey == "" || len(cfg.LocalAPI.MemberIDs) == 0 {
		writeError(w, r, 409, "local_api_not_running", "invalid_request_error", "请先添加成员并启动本地 API 服务")
		return
	}
	var req struct {
		AccountID   string `json:"account_id"`
		Directory   string `json:"directory"`
		Model       string `json:"model"`
		Effort      string `json:"effort"`
		Target      string `json:"target"`
		AppMode     string `json:"app_mode"`
		PrepareOnly bool   `json:"prepare_only"`
		LaunchOnly  bool   `json:"launch_only"`
		Resume      bool   `json:"resume"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		writeError(w, r, 400, "invalid_launch", "invalid_request_error", "本地 API 启动参数无效")
		return
	}
	if req.AccountID != "" {
		member := false
		for _, id := range cfg.LocalAPI.MemberIDs {
			if id == req.AccountID {
				member = true
			}
		}
		acc, exists := s.Store.Get(req.AccountID)
		if !member || !exists || acc.Disabled || !acc.HasCredentials() {
			writeError(w, r, 400, "local_api_member", "invalid_request_error", "请选择服务内的可用账号")
			return
		}
	}
	if req.Target == "" {
		req.Target = "app"
	}
	if req.AppMode == "" {
		req.AppMode = "main"
	}
	if (req.Target != "app" && req.Target != "cli") || (req.AppMode != "main" && req.AppMode != "isolated") || (req.Target == "app" && (!req.PrepareOnly || req.Resume)) {
		writeError(w, r, 400, "invalid_target", "invalid_request_error", "启动目标或工作空间无效")
		return
	}
	if req.LaunchOnly && (req.Target != "cli" || req.AppMode != "main" || req.PrepareOnly) {
		writeError(w, r, 400, "invalid_target", "invalid_request_error", "全局终端启动参数无效")
		return
	}
	if req.Target == "cli" && req.AppMode == "main" && !req.PrepareOnly && !req.LaunchOnly {
		writeError(w, r, 400, "prepare_required", "invalid_request_error", "请通过桌面客户端准备全局配置后启动")
		return
	}
	if !cfg.BPSModelAllowed(req.Model) {
		writeError(w, r, 400, "model_unavailable", "invalid_request_error", "请选择本地服务支持的 BPS 模型")
		return
	}
	directory := strings.TrimSpace(req.Directory)
	if req.Target == "app" {
		directory, _ = os.UserHomeDir()
	}
	if directory == "" {
		writeError(w, r, 400, "directory_required", "invalid_request_error", "请先选择项目目录")
		return
	}
	directory, err := filepath.Abs(directory)
	if err != nil {
		writeError(w, r, 400, "invalid_directory", "invalid_request_error", "项目路径无效")
		return
	}
	identity := "local-api\n" + req.AccountID + "\n" + directory + "\n" + req.Target + "\n" + req.AppMode
	digest := sha256.Sum256([]byte(identity))
	instanceID := hex.EncodeToString(digest[:10])
	o := localcodex.Options{APIService: true, Home: filepath.Join(config.Home(), "codex-instances", instanceID), BaseURL: s.baseURL(), APIKey: cfg.LocalAPI.APIKey, AccountID: req.AccountID, Channel: "bps", Model: req.Model, Effort: req.Effort, Directory: directory, Resume: req.Resume}
	launchMu.Lock()
	defer launchMu.Unlock()
	if req.LaunchOnly {
		o.Home, err = localcodex.MainHome()
		o.Prepared = true
	} else {
		o, err = localcodex.Prepare(o)
	}
	if err != nil {
		writeError(w, r, 400, "codex_config", "invalid_request_error", err.Error())
		return
	}
	pid := 0
	if !req.PrepareOnly {
		pid, err = localcodex.Launch(o)
		if err != nil {
			writeError(w, r, 400, "codex_launch", "invalid_request_error", err.Error())
			return
		}
	}
	rec := launchRecord{APIService: true, ID: instanceID, AccountID: req.AccountID, Directory: directory, Home: o.Home, Model: o.Model, Effort: o.Effort, ContextWindow: o.ContextWindow, CompactLimit: o.CompactLimit, LastUsed: time.Now().UTC(), PID: pid, Target: req.Target, Channel: "bps", Speed: "standard", AppMode: req.AppMode}
	warning := ""
	if err := saveLaunch(rec); err != nil {
		warning = "无法保存最近启动记录"
	}
	api.WriteJSON(w, 200, object{"ok": true, "api_service": true, "home": o.Home, "directory": directory, "account_id": req.AccountID, "model": o.Model, "effort": o.Effort, "channel": "bps", "pid": pid, "instance_id": instanceID, "prepared_only": req.PrepareOnly, "warning": warning})
}
