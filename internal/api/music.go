package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"studio/internal/render"
)

/*
The background tracks (lineamiento 2.j), in one folder for every reading:
music is usually licensed to whoever downloaded it, so like the books it stays
out of git and each person keeps their own. A reading names its track in
lectura.toml's [musica], and the render lays it under the narration.
*/

var musicExt = map[string]bool{".mp3": true, ".m4a": true, ".wav": true, ".ogg": true, ".flac": true, ".aac": true, ".opus": true}

func (h *Hub) musicRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/musica", h.listMusic)
	mux.HandleFunc("POST /api/musica", h.uploadMusic)
	mux.HandleFunc("GET /api/musica/{name}", h.musicFile)
	mux.HandleFunc("PUT /api/musica/{name}/creditos", h.musicCredits)
}

func (h *Hub) musicPath(name string) (string, error) {
	if name == "" || strings.ContainsAny(name, `/\`) || strings.HasPrefix(name, ".") ||
		!musicExt[strings.ToLower(filepath.Ext(name))] {
		return "", fmt.Errorf("«%s» no es una pista de música", name)
	}
	return filepath.Join(h.cfg.MusicDir, name), nil
}

type musicEntry struct {
	Name     string  `json:"nombre"`
	Bytes    int64   `json:"bytes"`
	Duration float64 `json:"dur"`
	// Title and Artist are the file's own tags, when it has them.
	Title  string `json:"titulo,omitempty"`
	Artist string `json:"autor,omitempty"`
	// Credits is the attribution the track's licence asks for, as the reader
	// wrote it once (<track>.creditos.txt beside it) for every video to use.
	Credits string `json:"creditos,omitempty"`
}

// creditsPath is where a track's attribution is kept, beside the track.
func creditsPath(track string) string {
	return strings.TrimSuffix(track, filepath.Ext(track)) + ".creditos.txt"
}

// musicTags reads a track's title and artist.
func musicTags(path string) (title, artist string) {
	out, err := exec.Command("ffprobe", "-v", "error", "-show_entries", "format_tags=title,artist",
		"-of", "json", path).Output()
	if err != nil {
		return "", ""
	}
	var probe struct {
		Format struct {
			Tags map[string]string `json:"tags"`
		} `json:"format"`
	}
	if json.Unmarshal(out, &probe) != nil {
		return "", ""
	}
	tag := func(k string) string {
		for key, v := range probe.Format.Tags {
			if strings.EqualFold(key, k) {
				return strings.TrimSpace(v)
			}
		}
		return ""
	}
	return tag("title"), tag("artist")
}

// musicCredits saves the attribution for a track, so the description of
// every reading that uses it carries the same words.
func (h *Hub) musicCredits(w http.ResponseWriter, r *http.Request) {
	path, err := h.musicPath(r.PathValue("name"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if _, err := os.Stat(path); err != nil {
		writeError(w, http.StatusNotFound, errNotFound)
		return
	}
	var body struct {
		Text string `json:"texto"`
	}
	if err := decode(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	text := strings.TrimSpace(body.Text)
	if len(text) > 2000 {
		writeError(w, http.StatusBadRequest, errors.New("los créditos son demasiado largos"))
		return
	}
	if err := os.WriteFile(creditsPath(path), []byte(text+"\n"), 0o644); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"creditos": text})
}

func (h *Hub) listMusic(w http.ResponseWriter, r *http.Request) {
	out := []musicEntry{}
	entries, _ := os.ReadDir(h.cfg.MusicDir)
	for _, e := range entries {
		if e.IsDir() || !musicExt[strings.ToLower(filepath.Ext(e.Name()))] {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		path := filepath.Join(h.cfg.MusicDir, e.Name())
		d, _ := render.ProbeDuration(path)
		title, artist := musicTags(path)
		credits, _ := os.ReadFile(creditsPath(path))
		out = append(out, musicEntry{Name: e.Name(), Bytes: info.Size(), Duration: d,
			Title: title, Artist: artist, Credits: strings.TrimSpace(string(credits))})
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	writeJSON(w, http.StatusOK, out)
}

func (h *Hub) uploadMusic(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		writeError(w, http.StatusBadRequest, fmt.Errorf("malformed upload: %w", err))
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, fmt.Errorf("missing file: %w", err))
		return
	}
	defer file.Close()
	path, err := h.musicPath(filepath.Base(header.Filename))
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if err := os.MkdirAll(h.cfg.MusicDir, 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	dst, err := os.Create(path)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	_, copyErr := io.Copy(dst, file)
	if err := errors.Join(copyErr, dst.Close()); err != nil {
		os.Remove(path)
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	d, err := render.ProbeDuration(path)
	if err != nil || d <= 0 {
		os.Remove(path)
		writeError(w, http.StatusUnprocessableEntity, errors.New("ese archivo no se puede leer como audio"))
		return
	}
	info, _ := os.Stat(path)
	writeJSON(w, http.StatusOK, musicEntry{Name: filepath.Base(path), Bytes: info.Size(), Duration: d})
}

func (h *Hub) musicFile(w http.ResponseWriter, r *http.Request) {
	path, err := h.musicPath(r.PathValue("name"))
	if err != nil {
		writeError(w, http.StatusNotFound, err)
		return
	}
	http.ServeFile(w, r, path)
}
