package api

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"studio/internal/project"
)

// Montar edits a take by its words: what Whisper heard, laid over the text
// the reader was reading, so a repeated phrase or a skipped line can be seen
// and cut as words rather than hunted for in the waveform.
//
// The transcripts are the same files the render writes (alineacion/); a take
// heard here is not heard again at render time, and the other way round.

// transcript is one take's words for the console.
type transcript struct {
	// Text is what the reader was reading (captions read inside the
	// paragraph included), which the words' offsets point into.
	Text    string            `json:"texto"`
	Words   []project.Heard   `json:"palabras"`
	Missing []project.Unheard `json:"faltan"`
}

// spoken is the text a take reads, as the render cuts it (Reading.Beats).
// Plate takes, which read a caption on its own, have none here.
func (s *Server) spoken(t project.Take, takes []project.Take) []rune {
	paragraphs := s.reading.Paragraphs()
	if t.Plate || t.Paragraph < 0 || t.Paragraph >= len(paragraphs) {
		return nil
	}
	recorded := map[string]bool{}
	for _, o := range takes {
		if o.Plate {
			recorded[o.Figure] = true
		}
	}
	_, said, _ := s.reading.Beats(paragraphs[t.Paragraph], recorded)
	return said
}

func (s *Server) transcriptOf(t project.Take, takes []project.Take) (transcript, bool) {
	a, ok := s.heardAlignment(t)
	if !ok {
		return transcript{}, false
	}
	said := s.spoken(t, takes)
	if len(said) == 0 {
		return transcript{}, false
	}
	words, missing := a.Match(said)
	if words == nil {
		words = []project.Heard{}
	}
	if missing == nil {
		missing = []project.Unheard{}
	}
	return transcript{Text: string(said), Words: words, Missing: missing}, true
}

// getTranscripts answers every take that has been heard, keyed by take id,
// and whether this studio can hear more (Whisper is installed).
func (s *Server) getTranscripts(w http.ResponseWriter, r *http.Request) {
	takes := s.store.Snapshot().Takes
	out := map[string]transcript{}
	for _, t := range takes {
		if tr, ok := s.transcriptOf(t, takes); ok {
			out[strconv.Itoa(t.ID)] = tr
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"disponible": len(s.cfg.Aligner) > 0,
		"tomas":      out,
	})
}

var errNoAligner = errors.New("este estudio no tiene Whisper instalado")

// postTranscribe hears one take now, instead of waiting for the render. It
// takes as long as Whisper does (seconds per minute of take on a laptop), so
// the console asks for one take at a time.
func (s *Server) postTranscribe(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if len(s.cfg.Aligner) == 0 {
		writeError(w, http.StatusServiceUnavailable, errNoAligner)
		return
	}
	takes := s.store.Snapshot().Takes
	var take project.Take
	found := false
	for _, t := range takes {
		if t.ID == id {
			take, found = t, true
		}
	}
	if !found {
		writeError(w, http.StatusNotFound, errNotFound)
		return
	}
	said := s.spoken(take, takes)
	if len(said) == 0 {
		writeError(w, http.StatusBadRequest, errors.New("esta toma no lee texto del pasaje"))
		return
	}
	if _, ok := s.heardAlignment(take); !ok {
		if err := s.transcribe(take, said); err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
	}
	tr, ok := s.transcriptOf(take, takes)
	if !ok {
		writeError(w, http.StatusInternalServerError, errors.New("Whisper terminó sin dejar transcripción"))
		return
	}
	writeJSON(w, http.StatusOK, tr)
}

// transcribe runs the aligner on one take. One at a time across the studio:
// two Whisper models loaded at once would only slow both down.
func (s *Server) transcribe(t project.Take, said []rune) error {
	s.alignMu.Lock()
	defer s.alignMu.Unlock()
	// Someone else may have heard it while this one waited.
	if _, ok := s.heardAlignment(t); ok {
		return nil
	}
	argv := append(append([]string(nil), s.cfg.Aligner...),
		filepath.Join(s.cfg.DataDir, "takes", t.File), s.alignmentPath(t),
		"--texto", string(said))
	out, err := exec.Command(argv[0], argv[1:]...).CombinedOutput()
	if err != nil {
		log.Printf("studio: no pude transcribir la toma %d: %v: %s", t.ID, err, strings.TrimSpace(string(out)))
		return fmt.Errorf("no pude transcribir la toma %d: %v", t.ID, err)
	}
	return nil
}
