package api

import (
	"sync"
	"time"
)

type rateBucket struct {
	count   int
	resetAt time.Time
}

// RateLimiter enforces per-key fixed-window request limits (Go 1.18 compatible).
type RateLimiter struct {
	mu      sync.Mutex
	max     int
	window  time.Duration
	nowFn   func() time.Time
	buckets map[string]*rateBucket
}

func NewRateLimiter(max int, window time.Duration, nowFn func() time.Time) *RateLimiter {
	if max <= 0 {
		max = 10
	}
	if window <= 0 {
		window = time.Minute
	}
	if nowFn == nil {
		nowFn = time.Now
	}
	return &RateLimiter{
		max:     max,
		window:  window,
		nowFn:   nowFn,
		buckets: make(map[string]*rateBucket),
	}
}

// Allow returns true if the key is within limit, otherwise false plus retry-after duration.
func (rl *RateLimiter) Allow(key string) (bool, time.Duration) {
	if rl == nil || key == "" {
		return true, 0
	}
	now := rl.nowFn()
	rl.mu.Lock()
	defer rl.mu.Unlock()

	b, ok := rl.buckets[key]
	if !ok || now.After(b.resetAt) || now.Equal(b.resetAt) {
		rl.buckets[key] = &rateBucket{
			count:   1,
			resetAt: now.Add(rl.window),
		}
		return true, 0
	}
	if b.count >= rl.max {
		retryAfter := b.resetAt.Sub(now)
		if retryAfter < time.Second {
			retryAfter = time.Second
		}
		return false, retryAfter
	}
	b.count++
	return true, 0
}
