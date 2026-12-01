package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"

	"github.com/xxx-holic/wishtoken-desktop/internal/api"
	"github.com/xxx-holic/wishtoken-desktop/internal/basispoints"
	"github.com/xxx-holic/wishtoken-desktop/internal/config"
	"github.com/xxx-holic/wishtoken-desktop/internal/localcodex"
)

type localAPIContextKey struct{}

func localAPIScope(r *http.Request) map[string]bool {
	scope, _ := r.Context().Value(localAPIContextKey{}).(map[string]bool)
	return scope
}

func (s *Server) serveLocalAPI(next http.HandlerFunc, w http.ResponseWriter, r *http.Request, service config.LocalAPIConfig) {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	if !config.IsLoopback(host) {
		writeError(w, r, 403, "local_api_loopback", "permission_error", "Local API service only accepts loopback clients")
		return
	}
	if !service.Enabled {
		writeError(w, r, 503, "local_api_stopped", "server_error", "本地 API 服务已停止，请在 WishToken 中启动")
		return
	}
	scope := make(map[string]bool, len(service.MemberIDs))
	for _, id := range service.MemberIDs {
		scope[id] = true
	}
	if len(scope) == 0 {
		writeError(w, r, 503, "local_api_no_members", "server_error", "请先为本地 API 服务添加账号")
		return
	}
	next(w, r.WithContext(context.WithValue(r.Context(), localAPIContextKey{}, scope)))
}

func (s *Server) localAPIView() object {
	cfg := s.Config()
	service := cfg.LocalAPI
	ids := append([]string{}, service.MemberIDs...)
	masked := "尚未生成"
	if len(service.APIKey) > 4 {
		masked = "wtk_••••••••" + service.APIKey[len(service.APIKey)-4:]
	}
	ready := 0
	for _, id := range ids {
		if acc, ok := s.Store.Get(id); ok && acc.Usable() {
			ready++
		}
	}
	models := []string{}
	for _, model := range basispoints.Catalog {
		if cfg.BPSModelAllowed(model.ID) {
			models = append(models, model.ID)
		}
	}
	return object{"enabled": service.Enabled, "base_url": s.baseURL() + "/v1", "key_set": service.APIKey != "", "key_masked": masked, "member_ids": ids, "ready_members": ready, "models": models, "efforts": basispoints.Efforts, "scope": "loopback", "channel": "bps"}
}

// updateLocalAPI serializes configuration writes and publishes a new snapshot
// only after durable persistence. Existing streams retain their selected member.
func (s *Server) updateLocalAPI(change func(*config.LocalAPIConfig) error) error {
	s.cfgMu.Lock()
	defer s.cfgMu.Unlock()
	next := *s.cfg
	next.LocalAPI.MemberIDs = append([]string{}, next.LocalAPI.MemberIDs...)
	if err := change(&next.LocalAPI); err != nil {
		return err
	}
	if next.LocalAPI.APIKey == "" {
		var entropy [32]byte
		if _, err := rand.Read(entropy[:]); err != nil {
			return err
		}
		next.LocalAPI.APIKey = "wtk_" + hex.EncodeToString(entropy[:])
	}
	if s.cfgPath != "" {
		if err := next.Save(s.cfgPath); err != nil {
			return err
		}
	}
	s.cfg = &next
	return nil
}

func (s *Server) adminLocalAPI(w http.ResponseWriter, r *http.Request, action string) {
	switch {
	case action == "" && r.Method == http.MethodGet:
		api.WriteJSON(w, 200, s.localAPIView())
	case action == "/credentials" && r.Method == http.MethodGet:
		w.Header().Set("Cache-Control", "no-store")
		if s.Config().LocalAPI.APIKey == "" {
			writeError(w, r, 409, "local_api_not_configured", "invalid_request_error", "请先添加服务成员")
			return
		}
		api.WriteJSON(w, 200, object{"api_key": s.Config().LocalAPI.APIKey, "base_url": s.baseURL() + "/v1"})
	case action == "" && r.Method == http.MethodPut:
		var patch struct {
			Enabled *bool     `json:"enabled"`
			Members *[]string `json:"member_ids"`
		}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&patch); err != nil {
			writeError(w, r, 400, "invalid_local_api", "invalid_request_error", "服务设置无效")
			return
		}
		err := s.updateLocalAPI(func(service *config.LocalAPIConfig) error {
			if patch.Members != nil {
				if len(*patch.Members) > 1000 {
					return fmt.Errorf("最多添加 1000 个成员")
				}
				ids, seen := []string{}, map[string]bool{}
				for _, id := range *patch.Members {
					acc, ok := s.Store.Get(id)
					if !ok || acc.Provider == "fenjue" || !acc.HasCredentials() {
						return fmt.Errorf("服务成员必须是已导入的 ChatGPT / BPS 账号")
					}
					if !seen[id] {
						ids = append(ids, id)
						seen[id] = true
					}
				}
				service.MemberIDs = ids
			}
			if patch.Enabled != nil {
				service.Enabled = *patch.Enabled
			}
			if service.Enabled && len(service.MemberIDs) == 0 {
				return fmt.Errorf("请先添加至少一个服务成员")
			}
			return nil
		})
		if err != nil {
			writeError(w, r, 400, "local_api_settings", "invalid_request_error", err.Error())
			return
		}
		api.WriteJSON(w, 200, s.localAPIView())
	case action == "/rotate-key" && r.Method == http.MethodPost:
		if err := s.updateLocalAPI(func(service *config.LocalAPIConfig) error { service.APIKey = ""; return nil }); err != nil {
			writeError(w, r, 500, "local_api_save", "server_error", "无法保存新的本地密钥")
			return
		}
		api.WriteJSON(w, 200, s.localAPIView())
	case action == "/launch" && r.Method == http.MethodPost:
		s.adminLaunchLocalAPI(w, r)
	default:
		writeError(w, r, 404, "not_found", "invalid_request_error", "Unknown local API operation")
	}
}

func (s *Server) localAPIModels(w http.ResponseWriter, r *http.Request) {
	cfg := s.Config()
	if r.URL.Query().Get("client_version") != "" {
		var manifest object
		_ = json.Unmarshal(localcodex.Catalog(), &manifest)
		rows, _ := manifest["models"].([]any)
		filtered := []any{}
		for _, value := range rows {
			row, _ := value.(map[string]any)
			id, _ := row["slug"].(string)
			if cfg.BPSModelAllowed(basispoints.ResolveModel(id).Upstream) {
				filtered = append(filtered, row)
			}
		}
		manifest["models"] = filtered
		api.WriteJSON(w, 200, manifest)
		return
	}
	rows := []any{}
	for _, model := range basispoints.Catalog {
		if !cfg.BPSModelAllowed(model.ID) {
			continue
		}
		rows = append(rows, object{"id": model.ID, "object": "model", "owned_by": "basispoints", "reasoning_efforts": basispoints.Efforts})
	}
	api.WriteJSON(w, 200, object{"object": "list", "data": rows})
}
