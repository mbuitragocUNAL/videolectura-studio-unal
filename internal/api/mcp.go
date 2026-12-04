package api

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"studio/internal/project"
)

/*
The studio as an MCP server, so an agent the student chooses (Claude Desktop,
Claude Code, or any other MCP client) can see where the reading stands and
help with the next step.

It speaks MCP's Streamable HTTP transport at /mcp: one JSON-RPC message per
POST, answered with plain JSON, no event stream and no session. Clients that
only launch programs reach it through `studio mcp`, a stdio bridge
(BridgeMCP).

What it reads comes straight from the open reading. What it changes goes
through the studio's own API handlers, so an agent's cut is refused for the
same reasons a cut made in Montar is. Nothing it offers deletes a take or
sends a file anywhere; the MCP client asks the person before each change.
*/

const mcpVersion = "2025-06-18"

var mcpVersions = map[string]bool{"2025-11-25": true, "2025-06-18": true, "2025-03-26": true, "2024-11-05": true}

const mcpInstructions = `Videolectura Studio graba videolecturas: el estudiante lee en voz alta un pasaje de un libro, párrafo por párrafo, y el estudio arma el video con el texto, las figuras, las citas con voz sintética y la música.

El trabajo va en tres pasos: Grabar (una toma por párrafo), Montar (opcional: cortar tropiezos, elegir tomas, revisar avisos) y Renderizar (el video final y la entrega en YouTube).

Empieza con la herramienta estado: dice qué falta y cuál es el siguiente paso. La guía completa está en los recursos videolectura://docs/….

La lectura y las decisiones son del estudiante. Explica y propone; no cortes, cambies de toma ni renderices sin que la persona lo pida. Las tomas se oyen en la consola: tú solo ves sus palabras (Whisper) y sus datos.`

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

// localOrigin is true for a request a page on this computer could make. MCP
// asks servers to check it: without it, any web page could post to /mcp
// through the browser (DNS rebinding).
func localOrigin(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		return true
	}
	u, err := url.Parse(o)
	if err != nil {
		return false
	}
	switch u.Hostname() {
	case "localhost", "127.0.0.1", "::1":
		return true
	}
	return false
}

// serveMCP answers one JSON-RPC message.
func (h *Hub) serveMCP(w http.ResponseWriter, r *http.Request) {
	if !localOrigin(r) {
		writeError(w, http.StatusForbidden, errors.New("origin not allowed"))
		return
	}
	if r.Method != http.MethodPost {
		// No server-initiated stream: everything is a request and its answer.
		w.Header().Set("Allow", "POST")
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var req rpcRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, rpcResponse{JSONRPC: "2.0", ID: json.RawMessage("null"),
			Error: &rpcError{Code: -32700, Message: "parse error"}})
		return
	}
	// A notification, or a client's answer: nothing to say back.
	if len(req.ID) == 0 || req.Method == "" {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	result, rerr := h.mcpCall(r, req)
	resp := rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: result, Error: rerr}
	writeJSON(w, http.StatusOK, resp)
}

func (h *Hub) mcpCall(r *http.Request, req rpcRequest) (any, *rpcError) {
	switch req.Method {
	case "initialize":
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(req.Params, &p)
		v := mcpVersion
		if mcpVersions[p.ProtocolVersion] {
			v = p.ProtocolVersion
		}
		return map[string]any{
			"protocolVersion": v,
			"capabilities": map[string]any{
				"tools": map[string]any{}, "resources": map[string]any{}, "prompts": map[string]any{},
			},
			"serverInfo":   map[string]any{"name": "videolectura-studio", "title": "Videolectura Studio UNAL", "version": "1"},
			"instructions": mcpInstructions,
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": mcpTools}, nil
	case "tools/call":
		var p struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return nil, &rpcError{Code: -32602, Message: "invalid params"}
		}
		text, err := h.mcpTool(r, p.Name, p.Arguments)
		if errors.Is(err, errUnknownTool) {
			return nil, &rpcError{Code: -32602, Message: "unknown tool: " + p.Name}
		}
		if err != nil {
			// A tool that fails says so to the model, which can read it and
			// adjust, rather than as a protocol error.
			return map[string]any{"content": []map[string]any{{"type": "text", "text": err.Error()}}, "isError": true}, nil
		}
		return map[string]any{"content": []map[string]any{{"type": "text", "text": text}}}, nil
	case "resources/list":
		return map[string]any{"resources": h.mcpResources()}, nil
	case "resources/read":
		var p struct {
			URI string `json:"uri"`
		}
		_ = json.Unmarshal(req.Params, &p)
		text, err := h.mcpReadResource(p.URI)
		if err != nil {
			return nil, &rpcError{Code: -32002, Message: err.Error()}
		}
		return map[string]any{"contents": []map[string]any{{"uri": p.URI, "mimeType": "text/markdown", "text": text}}}, nil
	case "prompts/list":
		out := make([]map[string]any, 0, len(mcpPrompts))
		for _, p := range mcpPrompts {
			out = append(out, map[string]any{"name": p.name, "title": p.title, "description": p.description})
		}
		return map[string]any{"prompts": out}, nil
	case "prompts/get":
		var p struct {
			Name string `json:"name"`
		}
		_ = json.Unmarshal(req.Params, &p)
		for _, pr := range mcpPrompts {
			if pr.name == p.Name {
				return map[string]any{"description": pr.description, "messages": []map[string]any{
					{"role": "user", "content": map[string]any{"type": "text", "text": pr.text}},
				}}, nil
			}
		}
		return nil, &rpcError{Code: -32602, Message: "unknown prompt: " + p.Name}
	}
	return nil, &rpcError{Code: -32601, Message: "method not found: " + req.Method}
}

/* ---------- tools ---------- */

var errUnknownTool = errors.New("unknown tool")

func schema(props map[string]any, required ...string) map[string]any {
	if required == nil {
		required = []string{}
	}
	return map[string]any{"type": "object", "properties": props, "required": required, "additionalProperties": false}
}

func tool(name, title, description string, input map[string]any, readOnly bool) map[string]any {
	return map[string]any{
		"name": name, "title": title, "description": description, "inputSchema": input,
		"annotations": map[string]any{"readOnlyHint": readOnly, "destructiveHint": false, "openWorldHint": false},
	}
}

var (
	takeArg  = map[string]any{"type": "integer", "description": "El id de la toma (lo dan estado y tomas)."}
	mcpTools = []map[string]any{
		tool("estado", "Estado de la lectura",
			"Dónde va la lectura: párrafos grabados y los que faltan, avisos de las tomas en el video, si el video está al día, cuánto durará y el siguiente paso. Empieza por aquí.",
			schema(map[string]any{}), true),
		tool("parrafo", "Un párrafo",
			"El texto de un párrafo tal como se lee (con el pie de una figura si se lee ahí), su cita si tiene, y la toma que usa el video.",
			schema(map[string]any{"numero": map[string]any{"type": "integer", "description": "El número del párrafo, desde 1, como en la consola (¶1)."}}, "numero"), true),
		tool("tomas", "Tomas",
			"Las tomas grabadas, con su párrafo, duración, cortes, si saturan, si suena su cita y si el video la usa. Sin párrafo, todas.",
			schema(map[string]any{"parrafo": map[string]any{"type": "integer", "description": "Solo las de este párrafo, desde 1."}}), true),
		tool("transcripcion", "Palabras de una toma",
			"Lo que Whisper oyó en una toma, con el segundo de cada palabra. Las palabras que no están en el texto van entre [corchetes] (suele ser Whisper oyendo mal un nombre) y el texto que no se oyó entre ⟨ ⟩.",
			schema(map[string]any{"toma": takeArg}, "toma"), true),
		tool("video", "El video",
			"El video renderizado: si existe, si sigue al día con las tomas, cuánto dura, sus capítulos, y el último render con las últimas líneas de su registro si falló.",
			schema(map[string]any{}), true),
		tool("cortar", "Cortar un tramo",
			"Corta un tramo de una toma, en segundos de la toma. Se deshace con quitar_corte. El estudio rechaza un corte que se trague una cita.",
			schema(map[string]any{"toma": takeArg,
				"desde": map[string]any{"type": "number", "description": "Segundo donde empieza el corte."},
				"hasta": map[string]any{"type": "number", "description": "Segundo donde termina."}}, "toma", "desde", "hasta"), false),
		tool("quitar_corte", "Quitar un corte",
			"Quita uno de los cortes de una toma, por su número en la lista que da tomas (desde 1).",
			schema(map[string]any{"toma": takeArg, "corte": map[string]any{"type": "integer", "description": "El número del corte, desde 1."}}, "toma", "corte"), false),
		tool("usar_toma", "Usar esta toma",
			"Hace que el video use esta toma para su párrafo, en vez de la más reciente.",
			schema(map[string]any{"toma": takeArg}, "toma"), false),
		tool("escuchar_toma", "Escuchar con Whisper",
			"Transcribe una toma con Whisper para ver sus palabras. Tarda unos segundos por minuto de voz.",
			schema(map[string]any{"toma": takeArg}, "toma"), false),
		tool("renderizar", "Renderizar",
			"Arranca el render del video final. Tarda minutos; el avance se ve con video o en la consola.",
			schema(map[string]any{}), false),
	}
)

// api calls the open reading's own handler, the one the console uses.
func (h *Hub) api(method, path string, body any) (int, []byte) {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, rd)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.mu.RLock()
	next := h.handler
	h.mu.RUnlock()
	next.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes()
}

func apiError(code int, body []byte) error {
	var e struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &e) == nil && e.Error != "" {
		return errors.New(e.Error)
	}
	return fmt.Errorf("el estudio respondió %d", code)
}

func pretty(v any) string {
	b, _ := json.MarshalIndent(v, "", "  ")
	return string(b)
}

func (h *Hub) mcpTool(r *http.Request, name string, raw json.RawMessage) (string, error) {
	var args struct {
		Numero  int     `json:"numero"`
		Parrafo int     `json:"parrafo"`
		Toma    int     `json:"toma"`
		Desde   float64 `json:"desde"`
		Hasta   float64 `json:"hasta"`
		Corte   int     `json:"corte"`
	}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &args)
	}
	known := false
	for _, t := range mcpTools {
		known = known || t["name"] == name
	}
	if !known {
		return "", errUnknownTool
	}
	h.mu.RLock()
	s := h.current
	h.mu.RUnlock()
	if s == nil {
		return "", errors.New("no hay una lectura abierta: créala o ábrela en Lecturas, en la consola")
	}
	switch name {
	case "estado":
		return pretty(s.mcpStatus()), nil
	case "parrafo":
		return s.mcpParagraph(args.Numero - 1)
	case "tomas":
		return pretty(s.mcpTakes(args.Parrafo - 1)), nil
	case "transcripcion":
		return s.mcpTranscript(args.Toma)
	case "video":
		return pretty(s.mcpVideo()), nil
	case "cortar":
		if args.Hasta <= args.Desde {
			return "", errors.New("hasta tiene que ser mayor que desde")
		}
		sess := s.store.Snapshot()
		t, ok := sess.TakeByID(args.Toma)
		if !ok {
			return "", fmt.Errorf("no hay toma %d", args.Toma)
		}
		// The same rule as Montar (useTakeEditor.endangered): a quote plays in
		// the silence it left, so a cut over it would leave the video mute,
		// unless the same quote sounds again later in the take.
		durs := map[string]project.Quote{}
		for _, q := range s.reading.Quotes {
			durs[q.ID] = q
		}
		for _, c := range t.Cues {
			if c.At+durs[c.Quote].Duration < args.Desde || c.At > args.Hasta {
				continue
			}
			again := false
			for _, o := range t.Cues {
				again = again || (o.Quote == c.Quote && o.At > args.Hasta)
			}
			if !again {
				return "", fmt.Errorf("ese corte se tragaría la cita de %s, que suena del segundo %.1f al %.1f: el video quedaría mudo ahí",
					durs[c.Quote].Character, c.At, c.At+durs[c.Quote].Duration)
			}
		}
		cuts := append(append([]project.Cut(nil), t.Cuts...), project.Cut{From: args.Desde, To: args.Hasta})
		return h.patchCuts(args.Toma, project.MergeCuts(cuts))
	case "quitar_corte":
		sess := s.store.Snapshot()
		t, ok := sess.TakeByID(args.Toma)
		if !ok {
			return "", fmt.Errorf("no hay toma %d", args.Toma)
		}
		if args.Corte < 1 || args.Corte > len(t.Cuts) {
			return "", fmt.Errorf("la toma %d tiene %d cortes", args.Toma, len(t.Cuts))
		}
		cuts := append(append([]project.Cut(nil), t.Cuts[:args.Corte-1]...), t.Cuts[args.Corte:]...)
		return h.patchCuts(args.Toma, cuts)
	case "usar_toma":
		code, body := h.api("PATCH", fmt.Sprintf("/api/takes/%d", args.Toma), map[string]any{"elegida": true})
		if code >= 300 {
			return "", apiError(code, body)
		}
		return fmt.Sprintf("El video usa ahora la toma %d para su párrafo.", args.Toma), nil
	case "escuchar_toma":
		code, body := h.api("POST", fmt.Sprintf("/api/takes/%d/transcribe", args.Toma), nil)
		if code >= 300 {
			return "", apiError(code, body)
		}
		return s.mcpTranscript(args.Toma)
	case "renderizar":
		code, body := h.api("POST", "/api/renders", nil)
		if code >= 300 {
			return "", apiError(code, body)
		}
		return "El render arrancó. Tarda unos minutos; la herramienta video dice cuándo termina.", nil
	}
	return "", errUnknownTool
}

func (h *Hub) patchCuts(take int, cuts []project.Cut) (string, error) {
	if cuts == nil {
		cuts = []project.Cut{}
	}
	code, body := h.api("PATCH", fmt.Sprintf("/api/takes/%d", take), map[string]any{"cuts": cuts})
	if code >= 300 {
		return "", apiError(code, body)
	}
	return pretty(map[string]any{"toma": take, "cortes": cutList(cuts)}), nil
}

func cutList(cuts []project.Cut) []map[string]any {
	out := []map[string]any{}
	for i, c := range cuts {
		out = append(out, map[string]any{"n": i + 1, "desde": round2(c.From), "hasta": round2(c.To)})
	}
	return out
}

func round2(x float64) float64 { return float64(int(x*100+0.5)) / 100 }

/* ---------- what the tools read ---------- */

// quoteParagraphs maps each paragraph with a quote to the quote's clip id.
func (s *Server) quoteParagraphs() map[int]project.Quote {
	out := map[int]project.Quote{}
	for _, q := range s.reading.Quotes {
		if p := s.reading.ParagraphOfLine(q.Line); p >= 0 {
			out[p] = q
		}
	}
	return out
}

func (s *Server) takeNotes(t project.Take, quotes map[int]project.Quote) []string {
	var notes []string
	if t.Clips > 0 {
		notes = append(notes, fmt.Sprintf("satura %d veces (suena rasgada: conviene repetirla)", t.Clips))
	}
	if q, ok := quotes[t.Paragraph]; ok && !t.Plate {
		heard := false
		for _, c := range t.Cues {
			if c.Quote == q.ID {
				heard = true
			}
		}
		if !heard {
			notes = append(notes, fmt.Sprintf("no sonó la cita de %s (falta pulsar N al grabar)", q.Character))
		}
	}
	// Too short for its words to have been read whole (Montar's «incompleta»:
	// more than 400 words a minute, the quote's own time left out).
	if !t.Plate && t.Paragraph >= 0 && t.Paragraph < len(s.reading.Paragraphs()) {
		_, said, _ := s.reading.Beats(s.reading.Paragraphs()[t.Paragraph], map[string]bool{})
		words := len(strings.Fields(string(said)))
		quote := 0.0
		if q, ok := quotes[t.Paragraph]; ok {
			quote = q.Duration
			words -= len(strings.Fields(q.Text))
		}
		if kept := t.KeptDuration() - quote; kept > 0 && float64(words)/kept*60 > 400 {
			notes = append(notes, fmt.Sprintf("parece incompleta: dura %.0f s para %d palabras", t.KeptDuration(), words))
		}
	}
	// Only what Montar would flag as skipped: Whisper mishears names all the
	// time, and a word it got wrong is not a word the reader left out.
	if tr, ok := s.transcriptOf(t, s.store.Snapshot().Takes); ok {
		for _, k := range project.Skips(tr.Words, tr.Missing, t.Duration) {
			notes = append(notes, fmt.Sprintf("parece que se saltó «%s» (%d palabras, hacia el segundo %.0f)", k.Text, k.Words, k.At))
		}
	}
	return notes
}

func (s *Server) mcpStatus() map[string]any {
	sess := s.store.Snapshot()
	ordered := sess.OrderedTakes()
	paragraphs := s.reading.Paragraphs()
	quotes := s.quoteParagraphs()

	recorded := map[int]bool{}
	for _, t := range ordered {
		recorded[t.Paragraph] = true
	}
	var missing []int
	for _, p := range paragraphs {
		if !recorded[p.Index] && !s.quoteTail(p) {
			missing = append(missing, p.Index+1)
		}
	}
	var notes []map[string]any
	for _, t := range ordered {
		if n := s.takeNotes(t, quotes); len(n) > 0 {
			notes = append(notes, map[string]any{"parrafo": t.Paragraph + 1, "toma": t.ID, "avisos": n})
		}
	}
	_, total := keptStarts(ordered)
	video := s.videoState()

	next := "Renderiza el video."
	switch {
	case len(missing) > 0:
		next = fmt.Sprintf("Graba el ¶%d (faltan %d párrafos).", missing[0], len(missing))
	case len(notes) > 0:
		next = fmt.Sprintf("Revisa el ¶%v en Montar: %s.", notes[0]["parrafo"], strings.Join(notes[0]["avisos"].([]string), "; "))
	case video["existe"] == true && video["actual"] != false:
		next = "El video está al día: míralo con la lista de revisión de Renderizar y completa la descripción para YouTube."
	case video["existe"] == true:
		next = "Vuelve a renderizar: el video quedó desactualizado."
	}

	var about map[string]any
	_ = json.Unmarshal(s.reading.About, &about)
	return map[string]any{
		"lectura":           about,
		"parrafos":          len(paragraphs),
		"grabados":          len(paragraphs) - len(missing),
		"faltan":            orEmpty(missing),
		"tomas_en_el_video": len(ordered),
		"tomas_grabadas":    len(sess.Takes),
		"duracion_tomas":    clockOf(total),
		"avisos":            orEmptyMaps(notes),
		"video":             video,
		"siguiente_paso":    next,
	}
}

// quoteTail is a paragraph that is only the rest of a quote: nobody records it.
func (s *Server) quoteTail(p project.Paragraph) bool {
	for _, q := range s.reading.Quotes {
		if q.LastLine == nil {
			continue
		}
		first, last := s.reading.Lines[p.From].Number, s.reading.Lines[p.To].Number
		if first > q.Line && last <= *q.LastLine {
			return true
		}
	}
	return false
}

func (s *Server) mcpParagraph(i int) (string, error) {
	paragraphs := s.reading.Paragraphs()
	if i < 0 || i >= len(paragraphs) {
		return "", fmt.Errorf("la lectura tiene %d párrafos", len(paragraphs))
	}
	p := paragraphs[i]
	sess := s.store.Snapshot()
	_, said, _ := s.reading.Beats(p, map[string]bool{})
	out := map[string]any{
		"parrafo": i + 1,
		"lineas":  fmt.Sprintf("%d a %d", s.reading.Lines[p.From].Number, s.reading.Lines[p.To].Number),
		"texto":   string(said),
	}
	if q, ok := s.quoteParagraphs()[i]; ok {
		out["cita"] = map[string]any{"personaje": q.Character, "texto": q.Text, "segundos": round2(q.Duration)}
	}
	for _, t := range sess.OrderedTakes() {
		if t.Paragraph == i && !t.Plate {
			out["toma_en_el_video"] = t.ID
		}
	}
	return pretty(out), nil
}

func (s *Server) mcpTakes(paragraph int) []map[string]any {
	sess := s.store.Snapshot()
	inVideo := map[int]bool{}
	for _, t := range sess.OrderedTakes() {
		inVideo[t.ID] = true
	}
	quotes := s.quoteParagraphs()
	takes := append([]project.Take(nil), sess.Takes...)
	sort.Slice(takes, func(i, j int) bool {
		if takes[i].Paragraph != takes[j].Paragraph {
			return takes[i].Paragraph < takes[j].Paragraph
		}
		return takes[i].ID < takes[j].ID
	})
	out := []map[string]any{}
	for _, t := range takes {
		if paragraph >= 0 && t.Paragraph != paragraph {
			continue
		}
		_, heard := s.heardAlignment(t)
		out = append(out, map[string]any{
			"toma": t.ID, "parrafo": t.Paragraph + 1, "lamina": t.Plate,
			"grabada": t.RecordedAt.Format("2006-01-02 15:04"),
			"dura":    round2(t.Duration), "tras_los_cortes": round2(t.KeptDuration()),
			"cortes": cutList(t.Cuts), "en_el_video": inVideo[t.ID], "elegida": t.Chosen,
			"avisos": orEmptyStrings(s.takeNotes(t, quotes)), "transcrita": heard,
		})
	}
	return out
}

func (s *Server) mcpTranscript(id int) (string, error) {
	sess := s.store.Snapshot()
	t, ok := sess.TakeByID(id)
	if !ok {
		return "", fmt.Errorf("no hay toma %d", id)
	}
	tr, ok := s.transcriptOf(*t, sess.Takes)
	if !ok {
		return "", fmt.Errorf("la toma %d no está transcrita: usa escuchar_toma", id)
	}
	var b strings.Builder
	fmt.Fprintf(&b, "Toma %d, ¶%d. Cada palabra con el segundo en que empieza.\n\n", t.ID, t.Paragraph+1)
	missingAt := map[int][]string{}
	for _, m := range tr.Missing {
		i := len(tr.Words)
		for k, w := range tr.Words {
			if w.From >= m.To {
				i = k
				break
			}
		}
		missingAt[i] = append(missingAt[i], strings.TrimSpace(m.Text))
	}
	for k, w := range tr.Words {
		for _, m := range missingAt[k] {
			fmt.Fprintf(&b, "⟨%s⟩ ", m)
		}
		word := w.Text
		if w.From < 0 {
			word = "[" + word + "]"
		}
		fmt.Fprintf(&b, "%s@%.1f ", word, w.Start)
	}
	for _, m := range missingAt[len(tr.Words)] {
		fmt.Fprintf(&b, "⟨%s⟩ ", m)
	}
	return strings.TrimSpace(b.String()), nil
}

func (s *Server) mcpVideo() map[string]any {
	out := s.videoState()
	jobs := s.runner.List()
	if len(jobs) > 0 {
		j := jobs[0]
		last := map[string]any{"estado": j.State, "avance": round2(j.Progress), "paso": j.Step}
		if j.Error != "" {
			last["error"] = j.Error
			if job, ok := s.runner.Get(j.ID); ok {
				log := job.Log()
				if len(log) > 30 {
					log = log[len(log)-30:]
				}
				last["registro"] = log
			}
		}
		out["ultimo_render"] = last
	}
	return out
}

func clockOf(seconds float64) string {
	s := int(seconds + 0.5)
	return fmt.Sprintf("%d:%02d", s/60, s%60)
}

func orEmpty(x []int) []int {
	if x == nil {
		return []int{}
	}
	return x
}

func orEmptyStrings(x []string) []string {
	if x == nil {
		return []string{}
	}
	return x
}

func orEmptyMaps(x []map[string]any) []map[string]any {
	if x == nil {
		return []map[string]any{}
	}
	return x
}

/* ---------- resources: the guide ---------- */

func (h *Hub) mcpResources() []map[string]any {
	out := []map[string]any{}
	files, _ := filepath.Glob(filepath.Join(h.cfg.DocsDir, "*.md"))
	sort.Strings(files)
	for _, f := range files {
		name := filepath.Base(f)
		title := name
		if b, err := os.ReadFile(f); err == nil {
			if line, _, _ := strings.Cut(string(b), "\n"); strings.HasPrefix(line, "# ") {
				title = strings.TrimPrefix(line, "# ")
			}
		}
		out = append(out, map[string]any{"uri": "videolectura://docs/" + name, "name": name, "title": title, "mimeType": "text/markdown"})
	}
	return out
}

func (h *Hub) mcpReadResource(uri string) (string, error) {
	name, ok := strings.CutPrefix(uri, "videolectura://docs/")
	if !ok || name == "" || strings.ContainsAny(name, `/\`) || !strings.HasSuffix(name, ".md") {
		return "", fmt.Errorf("no conozco %s", uri)
	}
	b, err := os.ReadFile(filepath.Join(h.cfg.DocsDir, name))
	if err != nil {
		return "", fmt.Errorf("no conozco %s", uri)
	}
	return string(b), nil
}

/* ---------- prompts ---------- */

var mcpPrompts = []struct{ name, title, description, text string }{
	{"que-sigo", "¿Qué sigo?", "Mira cómo va la lectura y di cuál es el siguiente paso.",
		"Usa la herramienta estado de Videolectura Studio y dime, en pocas frases, cómo va mi lectura y qué hago ahora. Si hay avisos, explícame qué significa cada uno y cómo se arregla en la consola. No cambies nada."},
	{"revisar-montaje", "Revisar el montaje", "Repasa las tomas con avisos y propone qué hacer con cada una.",
		"Revisa mi montaje en Videolectura Studio: usa estado y, para cada toma con avisos, tomas y transcripcion. Propón qué haría con cada una (repetirla, cortar un tramo concreto con sus segundos, usar otra toma) y por qué. No cortes ni cambies nada hasta que te lo pida."},
	{"por-que-fallo", "¿Por qué falló el render?", "Lee el último render y explica el error.",
		"El render de Videolectura Studio falló. Usa la herramienta video, lee el error y el registro, y explícame en palabras simples qué pasó y qué hago. Si la guía (videolectura://docs/…) lo explica, cítala."},
}

/* ---------- the stdio bridge ---------- */

// BridgeMCP relays MCP over stdio (one JSON message per line, as clients that
// launch a program speak it) to the studio's /mcp endpoint at url.
func BridgeMCP(in io.Reader, out io.Writer, url string) error {
	sc := bufio.NewScanner(in)
	sc.Buffer(make([]byte, 1<<20), 8<<20)
	for sc.Scan() {
		line := bytes.TrimSpace(sc.Bytes())
		if len(line) == 0 {
			continue
		}
		resp, err := http.Post(url, "application/json", bytes.NewReader(line))
		if err != nil {
			return fmt.Errorf("no llego al estudio en %s: %w", url, err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if body = bytes.TrimSpace(body); len(body) > 0 && resp.StatusCode != http.StatusAccepted {
			if _, err := out.Write(append(body, '\n')); err != nil {
				return err
			}
		}
	}
	return sc.Err()
}
