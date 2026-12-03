package api

import (
	"testing"

	"studio/internal/project"
)

// The estimate adds what the last render measured: a paragraph it measured
// moves by its own offset, one it did not by the nearest one before it.
func TestWithOffsets(t *testing.T) {
	takes := []project.Take{
		{Paragraph: 0, Duration: 10},
		{Paragraph: 1, Duration: 20, Cuts: []project.Cut{{From: 0, To: 5}}},
		{Paragraph: 2, Duration: 30},
		{Paragraph: 4, Duration: 5}, // recorded after the last render
	}
	starts, total := keptStarts(takes)
	if want := []float64{0, 10, 25, 55}; !equal(starts, want) {
		t.Fatalf("kept starts = %v, want %v", starts, want)
	}
	if total != 60 {
		t.Fatalf("kept total = %v, want 60", total)
	}
	got := withOffsets(takes, starts, map[int]float64{0: 0, 1: 3, 2: 3.5})
	if want := []float64{0, 13, 28.5, 58.5}; !equal(got, want) {
		t.Errorf("with offsets = %v, want %v", got, want)
	}
	if got := withOffsets(takes, starts, nil); !equal(got, starts) {
		t.Errorf("no record should leave the starts alone, got %v", got)
	}
}

func equal(a, b []float64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if d := a[i] - b[i]; d > 1e-9 || d < -1e-9 {
			return false
		}
	}
	return true
}
