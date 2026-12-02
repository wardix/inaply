package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/inaply/gateway/internal/cloudsync"
	"github.com/inaply/gateway/internal/firewall"
	"github.com/inaply/gateway/internal/ops"
	"github.com/inaply/gateway/internal/session"
)

func TestGatewayRuntime_WatchdogAndCloudSyncLifecycle(t *testing.T) {
	fw := firewall.NewMemoryDriver()
	store := session.NewStore(fw, nil)
	store.SeedDemoProperty()

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"seq":1,"ads":[],"messages":[],"force_checkout_rooms":[]}`))
	}))
	defer ts.Close()

	client := cloudsync.NewClient(ts.URL, "prop-1", "tok-1", ts.Client())
	watchdog := ops.NewWatchdog(store, 30, func(ip string) bool { return true })

	ctx, cancel := context.WithCancel(context.Background())
	done := startBackgroundLoops(ctx, store, client, watchdog, 10*time.Millisecond, 10*time.Millisecond)

	time.Sleep(35 * time.Millisecond)
	cancel()

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatalf("expected background loops to stop cleanly on context cancel")
	}
}
