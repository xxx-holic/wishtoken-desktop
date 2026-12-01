package basispoints

import (
	"io"
	"strings"
	"testing"

	"github.com/xxx-holic/wishtoken-desktop/internal/testutil"
)

func collaborationCatalog(description, argument string) []any {
	return []any{object{"type": "namespace", "name": "collaboration", "tools": []any{
		object{"type": "function", "name": "spawn_agent", "description": description, "parameters": object{
			"type": "object", "properties": object{argument: object{"type": "string"}}, "required": []any{argument}, "additionalProperties": false,
		}},
	}}}
}

func TestAdditionalToolHistoryUsesLatestContractWithImage(t *testing.T) {
	old := collaborationCatalog("old-agent-definition", "old_message")
	latest := collaborationCatalog("current-agent-definition", "message")
	input := []any{
		object{"type": "additional_tools", "tools": old},
		message("user", "previous question"),
		object{"type": "function_call", "namespace": "collaboration", "name": "spawn_agent", "call_id": "call_old", "arguments": `{"old_message":"previous work"}`},
		object{"type": "function_call_output", "call_id": "call_old", "output": "previous work completed"},
		object{"type": "additional_tools", "tools": latest},
		object{"type": "message", "role": "user", "content": []any{
			object{"type": "input_text", "text": "Inspect this screenshot"},
			object{"type": "input_image", "file_id": "file-fixture-screen", "detail": "original"},
		}},
	}
	p, err := Prepare(mustJSON(t, object{"model": "gpt-6.2-astra", "input": input}), Options{})
	if err != nil {
		t.Fatal(err)
	}
	text := string(p.Body)
	if strings.Count(text, `Client tool \"collaboration.spawn_agent\"`) != 1 || strings.Contains(text, "old-agent-definition") || !strings.Contains(text, "current-agent-definition") {
		t.Fatal("catalog did not retain exactly the current definition")
	}
	for _, retained := range []string{"file-fixture-screen", "Inspect this screenshot", "previous work completed", "old_message"} {
		if !strings.Contains(text, retained) {
			t.Fatalf("history or screenshot lost: %s", retained)
		}
	}
	native := object{"type": "function_call", "name": TransportTool, "id": "fc_new", "call_id": "call_new", "arguments": transportArgs(t, object{"name": "collaboration.spawn_agent", "arguments": object{"message": "inspect screenshot"}}, "Inspect screenshot")}
	stream := testutil.SSE(object{"type": "response.completed", "response": object{"id": "resp_new", "status": "completed", "output": []any{native}}})
	out, err := io.ReadAll(p.Bridge.Stream(io.NopCloser(strings.NewReader(stream))))
	if err != nil || !strings.Contains(string(out), `"namespace":"collaboration"`) || !strings.Contains(string(out), `"name":"spawn_agent"`) || strings.Contains(string(out), "basispoints_protocol_error") {
		t.Fatalf("current tool contract did not round trip: %v\n%s", err, out)
	}
}

func TestCurrentToolsTakePrecedenceOverHistoricalAdditions(t *testing.T) {
	p, err := Prepare(mustJSON(t, object{"model": "gpt-6.2-sol", "tools": collaborationCatalog("request-current", "message"), "input": []any{
		object{"type": "additional_tools", "tools": collaborationCatalog("history-old", "old_message")}, message("user", "continue"),
	}}), Options{})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(p.Body), "history-old") || !strings.Contains(string(p.Body), "request-current") {
		t.Fatal("historical declaration overrode current request tools")
	}
}

func TestConflictingToolsWithinOneSnapshotRemainRejected(t *testing.T) {
	tools := append(collaborationCatalog("first", "first"), collaborationCatalog("second", "second")...)
	_, err := Prepare(mustJSON(t, object{"model": "gpt-6.2-sol", "tools": tools, "input": "fixture"}), Options{})
	if err == nil || !strings.Contains(err.Error(), "conflicting duplicate client tool") {
		t.Fatal("ambiguous duplicate in one current snapshot was accepted")
	}
}
