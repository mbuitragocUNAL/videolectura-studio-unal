package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"studio/internal/project"
	"studio/internal/render"
)

// What Renderizar needs to tell the truth about the video and to hand over
// what the delivery asks for: whether the video on disk is the one the takes
// would make now, how long the next one will run and where its chapters fall,
// and the thumbnail.

/* ---------- what a render was made from ---------- */

// renderRecord sits beside final.mp4 (final.json) and says what went into it.
type renderRecord struct {
	Rendered time.Time `json:"renderizado"`
	// Takes maps each slot of the video (paragraph, plate, figure) to a hash
	// of the take that filled it: its id, cuts, cues and length.
	Takes map[string]string `json:"tomas"`
	// Prepared is a hash of what Preparar wrote and the music: change the
	// text, the figures, a voice or the track and the video is out of date.
	Prepared string    `json:"preparacion"`
	Chapters []chapter `json:"capitulos"`
	// Offsets is, for each paragraph, how much later it really starts in the
	// video than the takes' own lengths say: the stills the render adds for
	// figures shown on their own, and each piece rounded up to a frame. The
	// next estimate adds them, so it is exact for whatever has not changed.
	Offsets map[int]float64 `json:"desfase"`
}

// chapter is a section of the passage and when it starts in the video.
type chapter struct {
	At    float64 `json:"at"`
	Title string  `json:"titulo"`
}

func hashOf(v any) string {
	b, _ := json.Marshal(v)
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:8])
}

func slotOf(t project.Take) string {
	return fmt.Sprintf("%d:%t:%s", t.Paragraph, t.Plate, t.Figure)
}

// renderInputs fingerprints what a render would be made from right now.
func (s *Server) renderInputs(takes []project.Take) (map[string]string, string) {
	out := map[string]string{}
	for _, t := range takes {
		out[slotOf(t)] = hashOf(struct {
			ID       int
			Cuts     []project.Cut
			Cues     []project.Cue
			Duration float64
		}{t.ID, project.MergeCuts(t.Cuts), t.Cues, t.Duration})
	}
	// Preparar rewrites these when the text, the figures or the voices change.
	var stamps []string
	for _, name := range []string{"lectura.toml", "marcas.json", "tipografia.json", "tira.json", "audio", "figuras"} {
		if info, err := os.Stat(filepath.Join(s.cfg.ReadingDir, name)); err == nil {
			stamps = append(stamps, name+"@"+info.ModTime().UTC().Format(time.RFC3339Nano))
		}
	}
	return out, hashOf(struct {
		Stamps []string
		Music  *project.Music
	}{stamps, s.reading.Music})
}

func (s *Server) recordPath() string {
	return filepath.Join(s.cfg.DataDir, "output", "final.json")
}

func (s *Server) readRecord() (renderRecord, bool) {
	var rec renderRecord
	b, err := os.ReadFile(s.recordPath())
	if err != nil || json.Unmarshal(b, &rec) != nil || rec.Takes == nil {
		return rec, false
	}
	return rec, true
}

/* ---------- the finished video's clock ---------- */

// keptStarts is where each take would start if the video were only the
// takes, end to end, and how long that is.
func keptStarts(takes []project.Take) ([]float64, float64) {
	starts := make([]float64, len(takes))
	total := 0.0
	for i, t := range takes {
		starts[i] = total
		total += t.KeptDuration()
	}
	return starts, total
}

// withOffsets moves kept starts by what the last render measured for each
// paragraph, or for the nearest paragraph before it that it measured.
func withOffsets(takes []project.Take, starts []float64, offsets map[int]float64) []float64 {
	if len(offsets) == 0 {
		return starts
	}
	out := make([]float64, len(starts))
	for i, t := range takes {
		best, found := 0.0, -1
		for p, d := range offsets {
			if p <= t.Paragraph && p > found {
				best, found = d, p
			}
		}
		out[i] = starts[i] + best
	}
	return out
}

// chaptersAt places the passage's sections on the finished video's clock:
// each starts with the first take of the paragraph its heading falls in.
// YouTube wants the first at 0:00, so it is put there.
func (s *Server) chaptersAt(takes []project.Take, starts []float64) []chapter {
	var out []chapter
	for _, sec := range s.reading.Sections {
		p := s.reading.ParagraphOfLine(sec.Line)
		if p < 0 || strings.TrimSpace(sec.Title) == "" {
			continue
		}
		for i, t := range takes {
			if t.Paragraph >= p {
				if len(out) == 0 || starts[i] > out[len(out)-1].At {
					out = append(out, chapter{At: starts[i], Title: strings.TrimSpace(sec.Title)})
				}
				break
			}
		}
	}
	if len(out) > 0 {
		out[0].At = 0
	}
	return out
}

// getEstimate is the next render's length and chapters: the takes in use with
// their cuts and the long pauses the render will shorten. Measuring the
// pauses reads every take once; after that it is cached.
func (s *Server) getEstimate(w http.ResponseWriter, r *http.Request) {
	sess := s.store.Snapshot()
	takes := sess.OrderedTakes()
	if s.cfg.Pauses.MaxPause > 0 || s.cfg.Pauses.Head > 0 {
		takes = s.tightenPauses(takes, nil)
	}
	starts, total := keptStarts(takes)
	if rec, ok := s.readRecord(); ok && len(rec.Offsets) > 0 {
		moved := withOffsets(takes, starts, rec.Offsets)
		// The end moves as much as the last paragraph does, plus its own stills.
		if n := len(takes); n > 0 {
			total += moved[n-1] - starts[n-1]
		}
		starts = moved
	}
	chapters := s.chaptersAt(takes, starts)
	if chapters == nil {
		chapters = []chapter{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"segundos": total, "capitulos": chapters})
}

/* ---------- the video on disk ---------- */

// videoState says whether final.mp4 exists, when it was made, how long it
// runs, and whether it is still what the takes would make. A video rendered
// before the studio kept final.json is judged by the takes recorded since.
func (s *Server) videoState() map[string]any {
	path := filepath.Join(s.cfg.DataDir, "output", "final.mp4")
	info, err := os.Stat(path)
	if err != nil {
		return map[string]any{"existe": false}
	}
	duration, _ := render.ProbeDuration(path)
	out := map[string]any{
		"existe": true, "modificado": info.ModTime(), "bytes": info.Size(), "duracion": duration,
	}
	sess := s.store.Snapshot()
	takes := sess.OrderedTakes()
	if rec, ok := s.readRecord(); ok {
		now, prepared := s.renderInputs(takes)
		changed := 0
		for slot, h := range now {
			if rec.Takes[slot] != h {
				changed++
			}
		}
		for slot := range rec.Takes {
			if _, ok := now[slot]; !ok {
				changed++
			}
		}
		out["actual"] = changed == 0 && prepared == rec.Prepared
		out["cambios"] = map[string]any{"tomas": changed, "preparacion": prepared != rec.Prepared}
		out["capitulos"] = rec.Chapters
		return out
	}
	newer := 0
	for _, t := range takes {
		if t.RecordedAt.After(info.ModTime()) {
			newer++
		}
	}
	if newer > 0 {
		out["actual"] = false
		out["cambios"] = map[string]any{"tomas": newer, "preparacion": false}
	}
	return out
}

func (s *Server) getLastVideo(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.videoState())
}

/* ---------- the thumbnail ---------- */

type thumbnailRequest struct {
	Title     string `json:"titulo"`
	Highlight string `json:"destacado"`
	Line      string `json:"linea"`
	Figure    string `json:"figura"`
}

func (s *Server) thumbnailPath() string {
	return filepath.Join(s.cfg.DataDir, "output", "miniatura.png")
}

// postThumbnail draws the YouTube thumbnail with preparar/miniatura.py, the
// same face every reading has: 1280x720, in output/ beside the video.
func (s *Server) postThumbnail(w http.ResponseWriter, r *http.Request) {
	if len(s.cfg.Thumbnail) == 0 {
		writeError(w, http.StatusServiceUnavailable, errors.New("este estudio no tiene preparar/miniatura.py"))
		return
	}
	var body thumbnailRequest
	if err := decode(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if strings.TrimSpace(body.Title) == "" {
		writeError(w, http.StatusBadRequest, errors.New("falta el título"))
		return
	}
	argv := append(append([]string(nil), s.cfg.Thumbnail...), s.cfg.ReadingDir, "--titulo", body.Title,
		"--destacado", body.Highlight, "--linea", body.Line, "--salida", s.thumbnailPath())
	if body.Figure != "" {
		// Only a figure of this reading, by its name: never a path.
		name := filepath.Base(body.Figure)
		if _, err := os.Stat(filepath.Join(s.cfg.ReadingDir, "figuras", name+".png")); err != nil {
			writeError(w, http.StatusBadRequest, fmt.Errorf("no encuentro la figura «%s»", name))
			return
		}
		argv = append(argv, "--figura", filepath.Join("figuras", name+".png"))
	}
	out, err := exec.CommandContext(r.Context(), argv[0], argv[1:]...).CombinedOutput()
	if err != nil {
		log.Printf("studio: miniatura: %v: %s", err, strings.TrimSpace(string(out)))
		msg := strings.TrimSpace(string(out))
		if i := strings.LastIndex(msg, "\n"); i >= 0 {
			msg = msg[i+1:]
		}
		writeError(w, http.StatusInternalServerError, fmt.Errorf("no pude dibujar la miniatura: %s", msg))
		return
	}
	writeJSON(w, http.StatusOK, s.thumbnailState())
}

func (s *Server) thumbnailState() map[string]any {
	info, err := os.Stat(s.thumbnailPath())
	if err != nil {
		return map[string]any{"existe": false}
	}
	return map[string]any{"existe": true, "modificado": info.ModTime()}
}

func (s *Server) getThumbnail(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.thumbnailState())
}

func (s *Server) getThumbnailFile(w http.ResponseWriter, r *http.Request) {
	path := s.thumbnailPath()
	if _, err := os.Stat(path); err != nil {
		writeError(w, http.StatusNotFound, errNotFound)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, path)
}

// writeRecord is the render's Done hook: what went into the video just made,
// and where each take really starts in it, from the encoded pieces (each
// piece-NN.mov is plan entry NN-1; an empty entry has no file).
func (s *Server) writeRecord(inputs map[string]string, prepared string, takes []project.Take,
	planned []render.TakePlan, firstOf []int, workDir string) error {
	at := make([]float64, len(planned)+1)
	for i := range planned {
		d, err := render.ProbeDuration(filepath.Join(workDir, fmt.Sprintf("piece-%02d.mov", i+1)))
		if err != nil {
			d = 0
		}
		at[i+1] = at[i] + d
	}
	kept, _ := keptStarts(takes)
	real := make([]float64, len(takes))
	offsets := map[int]float64{}
	for ti, t := range takes {
		if ti < len(firstOf) {
			real[ti] = at[firstOf[ti]]
		}
		if _, seen := offsets[t.Paragraph]; !seen {
			offsets[t.Paragraph] = real[ti] - kept[ti]
		}
	}
	b, err := json.MarshalIndent(renderRecord{
		Rendered: time.Now().UTC(), Takes: inputs, Prepared: prepared,
		Chapters: s.chaptersAt(takes, real), Offsets: offsets,
	}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.recordPath(), b, 0o644)
}

/* ---------- the description ---------- */

// The description lives beside the video (output/descripcion-youtube.txt),
// where lectura 22 already kept one by hand: the console drafts it, the
// reader completes it, and it stays with the reading.

func (s *Server) descriptionPath() string {
	return filepath.Join(s.cfg.DataDir, "output", "descripcion-youtube.txt")
}

func (s *Server) getDescription(w http.ResponseWriter, r *http.Request) {
	b, err := os.ReadFile(s.descriptionPath())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"existe": false})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"existe": true, "texto": string(b)})
}

func (s *Server) putDescription(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Text string `json:"texto"`
	}
	if err := decode(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	// YouTube's own limit for a description.
	if len([]rune(body.Text)) > 5000 {
		writeError(w, http.StatusBadRequest, errors.New("YouTube no acepta descripciones de más de 5000 caracteres"))
		return
	}
	if err := os.MkdirAll(filepath.Dir(s.descriptionPath()), 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if err := os.WriteFile(s.descriptionPath(), []byte(body.Text), 0o644); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"existe": true, "texto": body.Text})
}
