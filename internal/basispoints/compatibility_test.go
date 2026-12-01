package basispoints

import (
	"io"
	"strings"
	"testing"

	"github.com/xxx-holic/wishtoken-desktop/internal/testutil"
)

func TestBPS62RequestPreservesSelectedModel(t *testing.T) {
	for _, id := range []string{"gpt-6.2-astra", "gpt-6.2-sol"} {
		resolved := ResolveModel(id + "-xhigh:bps")
		if resolved.Upstream != id || resolved.Effort != "xhigh" || resolved.ForceRoute != "bps" {
			t.Fatalf("resolved model changed: %+v", resolved)
		}
		p, err := Prepare(mustJSON(t, object{"model": id, "input": "fixture", "reasoning": object{"effort": "xhigh"}}), Options{})
		if err != nil {
			t.Fatal(err)
		}
		var body object
		_ = decode(p.Body, &body)
		if body["model"] != id || body["model_selection"] != "explicit" || body["reasoning_effort"] != "xhigh" {
			t.Fatal("request silently substituted model or effort")
		}
	}
}

func TestNativeWebSearchEventsAndCitationsRoundTrip(t *testing.T) {
	tool := object{"type": "web_search", "external_web_access": true, "search_content_types": []any{"text"}}
	request := object{"model": "gpt-6.2-sol", "input": "search", "tools": []any{weatherTool(), tool}}
	if reason := NativeReason(request); reason != "" {
		t.Fatalf("live search incorrectly leaves BPS: %s", reason)
	}
	working := cloneObject(request)
	if removed := StripHostedTools(working); len(removed) != 0 {
		t.Fatalf("search declaration stripped: %v", removed)
	}
	p, err := Prepare(mustJSON(t, working), Options{})
	if err != nil {
		t.Fatal(err)
	}
	var body object
	_ = decode(p.Body, &body)
	if body["tools"] != nil || !strings.Contains(string(p.Body), "Live web search is enabled") || !p.Bridge.webSearch {
		t.Fatal("wrong native-search transport")
	}
	search := object{"id": "ws_fixture", "type": "web_search_call", "status": "completed", "action": object{"type": "search", "query": "pathlib documentation", "sources": []any{object{"type": "url", "url": "https://docs.python.org/3/library/pathlib.html"}}}}
	annotation := object{"type": "url_citation", "start_index": 0, "end_index": 7, "url": "https://docs.python.org/3/library/pathlib.html", "title": "pathlib"}
	msg := object{"id": "msg_fixture", "type": "message", "role": "assistant", "status": "completed", "content": []any{object{"type": "output_text", "text": "pathlib", "annotations": []any{annotation}}}}
	stream := testutil.SSE(
		object{"type": "response.web_search_call.searching", "item_id": "ws_fixture", "output_index": 0},
		object{"type": "response.output_item.done", "item": search, "output_index": 0},
		object{"type": "response.completed", "response": object{"id": "resp_fixture", "status": "completed", "output": []any{search, msg}}},
	)
	out, err := io.ReadAll(p.Bridge.Stream(io.NopCloser(strings.NewReader(stream))))
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"response.web_search_call.searching", "web_search_call", "url_citation", "https://docs.python.org/3/library/pathlib.html", "response.completed"} {
		if !strings.Contains(string(out), value) {
			t.Fatalf("lost %s", value)
		}
	}
	request["input"] = []any{message("user", "search"), search, msg, message("user", "continue")}
	next, err := Prepare(mustJSON(t, request), Options{})
	if err != nil || !strings.Contains(string(next.Body), "ws_fixture") || !strings.Contains(string(next.Body), "url_citation") {
		t.Fatalf("search history lost: %v", err)
	}
}

func TestSearchConstraintsAreNotSilentlyRemoved(t *testing.T) {
	for _, tool := range []object{
		{"type": "web_search", "filters": object{"allowed_domains": []any{"example.test"}}},
		{"type": "web_search", "user_location": object{"type": "approximate", "country": "GB"}},
		{"type": "web_search", "search_context_size": "high"},
		{"type": "web_search", "search_content_types": []any{"text", "image"}},
		{"type": "web_search", "external_web_access": "yes"},
		{"type": "web_search_unknown"},
	} {
		request := object{"model": "gpt-6.2-sol", "input": "search", "tools": []any{tool}}
		if NativeReason(request) != RouteWebSearch {
			t.Fatal("unsupported search constraint accepted")
		}
		StripHostedTools(request)
		if _, err := Prepare(mustJSON(t, request), Options{}); err == nil {
			t.Fatal("search constraint silently dropped")
		}
	}
	cached := object{"model": "gpt-6.2-sol", "input": "fixture", "tools": []any{object{"type": "web_search", "external_web_access": false}}}
	p, err := Prepare(mustJSON(t, cached), Options{})
	if err != nil || p.Bridge.webSearch {
		t.Fatalf("cached request turned into live search: %v", err)
	}
	if !strings.Contains(string(p.Body), "Native web search is disabled") {
		t.Fatal("disabled search not enforced in prompt")
	}
	if err := p.Bridge.translateResponse(object{"output": []any{object{"type": "web_search_call"}}}); err == nil {
		t.Fatal("unsolicited search accepted")
	}
}

func TestDisabledSearchRejectsStreamingItemsBeforeExposure(t *testing.T) {
	search := object{"type": "web_search_call", "id": "ws_blocked", "status": "completed"}
	for _, event := range []object{
		{"type": "response.web_search_call.searching", "item_id": "ws_blocked"},
		{"type": "response.output_item.added", "item": search},
		{"type": "response.output_item.done", "item": search},
		{"type": "response.created", "response": object{"output": []any{search}}},
		{"type": "response.completed", "response": object{"output": []any{search}}},
	} {
		p, err := Prepare(mustJSON(t, object{"model": "gpt-6.2-sol", "input": "fixture"}), Options{})
		if err != nil {
			t.Fatal(err)
		}
		out, err := io.ReadAll(p.Bridge.Stream(io.NopCloser(strings.NewReader(testutil.SSE(event)))))
		if err != nil || !strings.Contains(string(out), "basispoints_protocol_error") || strings.Contains(string(out), "ws_blocked") {
			t.Fatalf("unrequested search escaped validation: %v", err)
		}
	}
}

func TestClientParallelChoiceAndNativeToolTransport(t *testing.T) {
	tools := []any{object{"type": "namespace", "name": "functions", "tools": []any{
		object{"type": "function", "name": "exec_command", "parameters": object{"type": "object", "properties": object{"cmd": object{"type": "string"}}, "required": []any{"cmd"}}},
		object{"type": "custom", "name": "apply_patch", "format": object{"type": "text"}},
	}}}
	for _, parallel := range []bool{false, true} {
		req := object{"model": "gpt-6.2-sol", "input": "fixture", "tools": tools, "parallel_tool_calls": parallel}
		p, err := Prepare(mustJSON(t, req), Options{ParallelToolCalls: true})
		if err != nil {
			t.Fatal(err)
		}
		if p.Bridge.parallel != parallel {
			t.Fatal("explicit client parallel setting ignored")
		}
		cmd := "printf 'hello\\n'; cat 'path with spaces.txt'"
		patch := "*** Begin Patch\n*** Add File: fixture.txt\n+hello\n*** End Patch"
		calls := []any{
			object{"type": "function_call", "name": TransportTool, "id": "fc_1", "call_id": "call_1", "arguments": transportArgs(t, object{"name": "functions.exec_command", "arguments": object{"cmd": cmd}}, "Run command")},
			object{"type": "function_call", "name": TransportTool, "id": "fc_2", "call_id": "call_2", "arguments": transportArgs(t, patch, CustomMarker+"functions.apply_patch")},
		}
		response := object{"output": calls}
		err = p.Bridge.translateResponse(response)
		if !parallel {
			if err == nil {
				t.Fatal("serial request accepted multiple client calls")
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		translated := response["output"].([]any)
		if translated[0].(object)["name"] != "exec_command" || translated[0].(object)["namespace"] != "functions" {
			t.Fatal("function namespace lost")
		}
		if translated[1].(object)["type"] != "custom_tool_call" || translated[1].(object)["input"] != patch {
			t.Fatal("patch bytes changed")
		}
		if response["parallel_tool_calls"] != true {
			t.Fatal("parallel response metadata wrong")
		}
	}
}
