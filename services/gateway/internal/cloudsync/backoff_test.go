package cloudsync

import (
	"testing"
	"time"
)

func TestBackoff_ExponentialCapJitterAndReset(t *testing.T) {
	// Fixed randFloat = 0.5 -> zero jitter offset (centered)
	b := NewBackoff(100*time.Millisecond, 500*time.Millisecond, 0.2, func() float64 { return 0.5 })

	if d := b.NextDelay(); d != 100*time.Millisecond {
		t.Fatalf("attempt 1: expected 100ms, got %v", d)
	}
	if d := b.NextDelay(); d != 200*time.Millisecond {
		t.Fatalf("attempt 2: expected 200ms, got %v", d)
	}
	if d := b.NextDelay(); d != 400*time.Millisecond {
		t.Fatalf("attempt 3: expected 400ms, got %v", d)
	}
	// Capped at Max (500ms)
	if d := b.NextDelay(); d != 500*time.Millisecond {
		t.Fatalf("attempt 4 (capped): expected 500ms, got %v", d)
	}
	if b.ConsecutiveFailures() != 4 {
		t.Fatalf("expected 4 consecutive failures, got %d", b.ConsecutiveFailures())
	}

	// Reset on success
	b.Reset()
	if b.ConsecutiveFailures() != 0 {
		t.Fatalf("expected 0 consecutive failures after reset, got %d", b.ConsecutiveFailures())
	}
	if d := b.NextDelay(); d != 100*time.Millisecond {
		t.Fatalf("after reset attempt 1: expected 100ms, got %v", d)
	}
}

func TestBackoff_JitterWithinBounds(t *testing.T) {
	low := NewBackoff(100*time.Millisecond, 1*time.Second, 0.2, func() float64 { return 0.0 })
	if d := low.NextDelay(); d != 80*time.Millisecond {
		t.Fatalf("expected 80ms at lower jitter bound, got %v", d)
	}

	high := NewBackoff(100*time.Millisecond, 1*time.Second, 0.2, func() float64 { return 1.0 })
	if d := high.NextDelay(); d != 120*time.Millisecond {
		t.Fatalf("expected 120ms at upper jitter bound, got %v", d)
	}
}
