package cloudsync

import (
	"math/rand"
	"sync"
	"time"
)

// Backoff computes exponential retry delays with bounded jitter (Go 1.18 compatible).
type Backoff struct {
	mu             sync.Mutex
	base           time.Duration
	max            time.Duration
	jitterFraction float64
	randFloat      func() float64
	failures       int
}

func NewBackoff(base, max time.Duration, jitterFraction float64, randFloat func() float64) *Backoff {
	if base <= 0 {
		base = time.Second
	}
	if max < base {
		max = base
	}
	if jitterFraction < 0 {
		jitterFraction = 0
	}
	if jitterFraction > 1 {
		jitterFraction = 1
	}
	if randFloat == nil {
		rng := rand.New(rand.NewSource(time.Now().UnixNano()))
		var rmu sync.Mutex
		randFloat = func() float64 {
			rmu.Lock()
			defer rmu.Unlock()
			return rng.Float64()
		}
	}
	return &Backoff{
		base:           base,
		max:            max,
		jitterFraction: jitterFraction,
		randFloat:      randFloat,
	}
}

// NextDelay increments consecutive failures and returns the next wait duration.
func (b *Backoff) NextDelay() time.Duration {
	b.mu.Lock()
	defer b.mu.Unlock()

	delay := b.base
	for i := 0; i < b.failures; i++ {
		if delay >= b.max/2 {
			delay = b.max
			break
		}
		delay *= 2
	}
	if delay > b.max {
		delay = b.max
	}
	b.failures++

	if b.jitterFraction > 0 {
		// Map [0, 1] -> [-jitterFraction, +jitterFraction]
		factor := (b.randFloat()*2.0 - 1.0) * b.jitterFraction
		jittered := time.Duration(float64(delay) * (1.0 + factor))
		if jittered > 0 {
			delay = jittered
		}
	}
	return delay
}

// Reset clears the failure counter after a successful sync.
func (b *Backoff) Reset() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.failures = 0
}

// ConsecutiveFailures returns the current failure streak count.
func (b *Backoff) ConsecutiveFailures() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.failures
}
