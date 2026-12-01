package basispoints

import "strings"

// BPS supplies its own server-executed web_search tool. Its Responses endpoint
// rejects a caller tools field, so only the verified default live-search
// contract is enabled. Cached-only requests and custom search constraints are
// never silently turned into unrestricted live searches.
func webSearchMode(tool object) (live, supported bool) {
	if text(tool["type"]) != "web_search" {
		return false, false
	}
	for key, value := range tool {
		if value == nil {
			continue
		}
		switch key {
		case "type", "external_web_access":
		case "search_context_size":
			if value != "" && value != "medium" {
				return false, false
			}
		case "search_content_types":
			kinds, ok := value.([]any)
			if !ok || len(kinds) != 1 || kinds[0] != "text" {
				return false, false
			}
		default:
			return false, false
		}
	}
	if external, exists := tool["external_web_access"]; exists && external != nil {
		value, ok := external.(bool)
		if !ok {
			return false, false
		}
		return value, true
	}
	return true, true
}

func isWebSearch(kind string) bool {
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(kind)), "web_search")
}
