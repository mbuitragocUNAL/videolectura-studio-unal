package project

import (
	"math"
	"strings"
	"testing"
)

// The caption starts at the second «Figura 30», which Whisper hears even
// though it mangles «buckyball» and «C60». The switch goes in the pause
// before it, a breath ahead of the word.
func TestTimerPutsTheSwitchBeforeTheWord(t *testing.T) {
	said := []rune("La bonita molécula C60, mostrada en la Figura 30, FIGURA 30. Estructura de la buckyball. Es particularmente estable.")
	a := Alignment{Words: []Word{
		{"La", 49.9, 50.2}, {"bonita", 50.7, 51.1}, {"molécula", 51.1, 51.7}, {"660", 51.7, 52.3},
		{"mostrada", 53.6, 54.1}, {"en", 54.1, 54.2}, {"la", 54.2, 54.3}, {"figura", 54.3, 54.5}, {"30,", 54.5, 55.0},
		{"figura", 55.64, 55.9}, {"30,", 55.94, 56.4}, {"estructura", 56.7, 57.1}, {"de", 57.16, 57.3},
		{"la", 57.3, 57.4}, {"bakibol,", 57.4, 58.0},
		{"Es", 66.46, 66.8}, {"particularmente", 66.9, 67.7}, {"estable.", 67.8, 68.1},
	}}
	timer := a.Timer(said)
	for _, c := range []struct {
		before string
		want   float64
	}{
		{"La bonita molécula C60, mostrada en la Figura 30, ", 55.52},
		{"La bonita molécula C60, mostrada en la Figura 30, FIGURA 30. Estructura de la buckyball. ", 66.34},
	} {
		got, ok := timer(len([]rune(c.before)))
		if !ok || math.Abs(got-c.want) > 0.01 {
			t.Errorf("after %q got %.2f (%v), want %.2f", c.before, got, ok, c.want)
		}
	}
}

// A transcript that matches almost nothing is not trusted.
func TestTimerRefusesAPoorTranscript(t *testing.T) {
	a := Alignment{Words: []Word{{"nada", 0, 1}, {"que", 1, 2}, {"ver", 2, 3}}}
	if _, ok := a.Timer([]rune("La bonita molécula de carbono es estable."))(10); ok {
		t.Error("a transcript of other words was used")
	}
}

// Whisper skipped the first half of the take: what it did hear is right,
// but the start cannot be placed from it, so the timer refuses.
func TestTimerRefusesATranscriptMissingTheStart(t *testing.T) {
	text := []rune("uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte")
	var words []Word
	for i, w := range strings.Fields(string(text))[8:] {
		words = append(words, Word{Text: w, Start: 22 + float64(i), End: 22.8 + float64(i)})
	}
	if _, ok := (Alignment{Words: words}).Timer(text)(10); ok {
		t.Error("placed a moment from a transcript that missed the first eight words")
	}
}

func TestMatchMarksRepeatsAndGaps(t *testing.T) {
	text := []rune("El átomo de carbono forma cuatro enlaces con sus vecinos.")
	a := Alignment{Words: []Word{
		{"El", 0, .2}, {"átomo", .2, .6}, {"de", .6, .7},
		{"el", .9, 1.0}, {"átomo", 1.0, 1.4}, // a restart
		{"de", 1.4, 1.5}, {"carbono", 1.5, 2.0}, {"forma", 2.0, 2.3},
		{"vecinos.", 3.0, 3.5}, // «cuatro enlaces con sus» skipped
	}}
	words, missing := a.Match(text)
	if len(words) != len(a.Words) {
		t.Fatalf("got %d words, want %d", len(words), len(a.Words))
	}
	extra := 0
	for _, w := range words {
		if w.From < 0 {
			extra++
		}
	}
	if extra != 3 {
		t.Errorf("unmatched heard words = %d, want 3 (the restart «el átomo de»): %+v", extra, words)
	}
	if words[len(words)-1].From < 0 || string(text[words[len(words)-1].From:words[len(words)-1].To]) != "vecinos" {
		t.Errorf("last word placed at %d–%d", words[len(words)-1].From, words[len(words)-1].To)
	}
	if len(missing) != 1 || missing[0].Text != "cuatro enlaces con sus" {
		t.Errorf("missing = %+v, want one stretch «cuatro enlaces con sus»", missing)
	}
}

// The same three cases Montar's detector is tested on (frontend/test/useTranscripts.test.ts).
func TestSkips(t *testing.T) {
	text := []rune("uno dos tres cuatro cinco seis siete ocho")
	gap := []Unheard{{From: 8, To: 33, Text: "tres cuatro cinco seis siete"}}
	w := func(s string, a float64, from, to int) Heard {
		return Heard{Text: s, Start: a, End: a + 0.3, From: from, To: to}
	}
	_ = text

	// Said straight on: a skip.
	got := Skips([]Heard{w("uno", 0, 0, 3), w("dos", 0.4, 4, 7), w("ocho", 0.8, 34, 38)}, gap, 1.2)
	if len(got) != 1 || got[0].Words != 5 {
		t.Fatalf("want one skip of 5 words, got %+v", got)
	}
	// Misheard word for word: not a skip.
	if got := Skips([]Heard{w("uno", 0, 0, 3), w("dos", 0.4, 4, 7), w("tras", 0.8, -1, -1),
		w("cuarto", 1.2, -1, -1), w("brinco", 1.6, -1, -1), w("ocho", 2.0, 34, 38)}, gap, 2.4); len(got) != 0 {
		t.Errorf("mishearing is not skipping: %+v", got)
	}
	// Time enough to have said it (Whisper missed the opening): not a skip.
	if got := Skips([]Heard{w("uno", 0, 0, 3), w("dos", 0.4, 4, 7), w("ocho", 3.5, 34, 38)}, gap, 4); len(got) != 0 {
		t.Errorf("three seconds of voice where the words belong is not a skip: %+v", got)
	}
}
