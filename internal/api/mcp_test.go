package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// mcpHub is a studio with no reading open, its guide in a folder of its own.
func mcpHub(t *testing.T) http.Handler {
	t.Helper()
	dir := t.TempDir()
	docs := filepath.Join(dir, "docs")
	if err := os.MkdirAll(docs, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(docs, "4-grabar.md"), []byte("# 4 · Grabar\n\nUna toma es un párrafo.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	h, err := NewHub(HubConfig{
		Config:      Config{WebDir: dir},
		LecturasDir: filepath.Join(dir, "lecturas"),
		LibrosDir:   filepath.Join(dir, "libros"),
		DocsDir:     docs,
	})
	if err != nil {
		t.Fatal(err)
	}
	return h.Routes()
}

func rpc(t *testing.T, h http.Handler, body string) (int, map[string]any) {
	t.Helper()
	rec := call(t, h, "POST", "/mcp", body)
	var out map[string]any
	if rec.Body.Len() > 0 {
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("not JSON: %s", rec.Body)
		}
	}
	return rec.Code, out
}

func TestMCPHandshakeAndLists(t *testing.T) {
	h := mcpHub(t)
	code, out := rpc(t, h, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test","version":"0"}}}`)
	if code != 200 {
		t.Fatalf("initialize answered %d", code)
	}
	res := out["result"].(map[string]any)
	if res["protocolVersion"] != "2025-03-26" {
		t.Errorf("a version the server speaks should be echoed, got %v", res["protocolVersion"])
	}
	if !strings.Contains(res["instructions"].(string), "estado") {
		t.Error("the instructions should point the agent at the estado tool")
	}

	// The client's «initialized» is a notification: accepted, no body.
	if code, _ := rpc(t, h, `{"jsonrpc":"2.0","method":"notifications/initialized"}`); code != http.StatusAccepted {
		t.Errorf("a notification answered %d, want 202", code)
	}

	_, out = rpc(t, h, `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	tools := out["result"].(map[string]any)["tools"].([]any)
	names := map[string]bool{}
	for _, tl := range tools {
		names[tl.(map[string]any)["name"].(string)] = true
	}
	for _, want := range []string{"estado", "parrafo", "tomas", "transcripcion", "video", "cortar", "quitar_corte", "usar_toma", "escuchar_toma", "renderizar"} {
		if !names[want] {
			t.Errorf("tools/list is missing %s", want)
		}
	}

	_, out = rpc(t, h, `{"jsonrpc":"2.0","id":3,"method":"resources/list"}`)
	rs := out["result"].(map[string]any)["resources"].([]any)
	if len(rs) != 1 || rs[0].(map[string]any)["title"] != "4 · Grabar" {
		t.Errorf("the guide should be one resource titled by its heading: %v", rs)
	}
	_, out = rpc(t, h, `{"jsonrpc":"2.0","id":4,"method":"resources/read","params":{"uri":"videolectura://docs/4-grabar.md"}}`)
	text := out["result"].(map[string]any)["contents"].([]any)[0].(map[string]any)["text"].(string)
	if !strings.Contains(text, "Una toma es un párrafo") {
		t.Errorf("resources/read gave %q", text)
	}
	// Only files of the guide, never a path out of it.
	_, out = rpc(t, h, `{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"videolectura://docs/../../etc/passwd"}}`)
	if out["error"] == nil {
		t.Error("a path out of the guide should be refused")
	}

	_, out = rpc(t, h, `{"jsonrpc":"2.0","id":6,"method":"prompts/get","params":{"name":"que-sigo"}}`)
	if out["result"] == nil {
		t.Error("the que-sigo prompt should exist")
	}
}

func TestMCPToolsWithoutAReading(t *testing.T) {
	h := mcpHub(t)
	_, out := rpc(t, h, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"estado","arguments":{}}}`)
	res := out["result"].(map[string]any)
	if res["isError"] != true || !strings.Contains(res["content"].([]any)[0].(map[string]any)["text"].(string), "Lecturas") {
		t.Errorf("with no reading the tool should say to open one: %v", res)
	}
	_, out = rpc(t, h, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"borrar_todo","arguments":{}}}`)
	if out["error"] == nil {
		t.Error("an unknown tool is a protocol error")
	}
	_, out = rpc(t, h, `{"jsonrpc":"2.0","id":3,"method":"nada"}`)
	if e, _ := out["error"].(map[string]any); e == nil || e["code"].(float64) != -32601 {
		t.Errorf("an unknown method should be -32601: %v", out)
	}
}

// A page on another site cannot reach the studio's agent endpoint through the browser.
func TestMCPRefusesOtherOrigins(t *testing.T) {
	h := mcpHub(t)
	req := httptest.NewRequest("POST", "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"ping"}`))
	req.Header.Set("Origin", "https://evil.example")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Errorf("another origin answered %d, want 403", rec.Code)
	}
	req = httptest.NewRequest("POST", "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"ping"}`))
	req.Header.Set("Origin", "http://localhost:8100")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("the studio's own origin answered %d", rec.Code)
	}
}

// The stdio bridge passes each line through and leaves notifications unanswered.
func TestBridgeMCP(t *testing.T) {
	srv := httptest.NewServer(mcpHub(t))
	defer srv.Close()
	in := strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"ping"}` + "\n" +
		`{"jsonrpc":"2.0","method":"notifications/initialized"}` + "\n" +
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}` + "\n")
	var out bytes.Buffer
	if err := BridgeMCP(in, &out, srv.URL+"/mcp"); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("want two answers (ping, tools/list), got %d: %s", len(lines), out.String())
	}
	if !strings.Contains(lines[1], `"estado"`) {
		t.Errorf("the second answer should list the tools: %s", lines[1])
	}
}
