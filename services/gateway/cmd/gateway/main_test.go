package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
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

func TestGatewayRuntime_CloudSyncBackoffLogsFailureAndResetsOnRecovery(t *testing.T) {
	fw := firewall.NewMemoryDriver()
	store := session.NewStore(fw, nil)
	store.SeedDemoProperty()

	var calls int32
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&calls, 1)
		if n <= 2 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"seq":2,"ads":[],"messages":[],"force_checkout_rooms":[]}`))
	}))
	defer ts.Close()

	var logBuf bytes.Buffer
	logger := ops.NewJSONLogger(&logBuf)
	health := ops.NewHealthRegistry("memory")
	client := cloudsync.NewClient(ts.URL, "prop-1", "tok-1", ts.Client())

	ctx, cancel := context.WithCancel(context.Background())
	done := startBackgroundLoopsWithObserver(ctx, store, client, nil, 10*time.Millisecond, 0, health, logger)

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		snap := health.Snapshot(0)
		if snap.Components.CloudSync.SuccessTotal >= 1 && snap.Components.CloudSync.ConsecutiveFailures == 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	<-done

	snap := health.Snapshot(0)
	if snap.Components.CloudSync.FailureTotal < 2 {
		t.Fatalf("expected at least 2 recorded sync failures, got %d", snap.Components.CloudSync.FailureTotal)
	}
	if snap.Components.CloudSync.SuccessTotal < 1 || snap.Components.CloudSync.ConsecutiveFailures != 0 {
		t.Fatalf("expected recovery after transient failures, got %+v", snap.Components.CloudSync)
	}
	if !strings.Contains(logBuf.String(), `"pull delta failed; backing off"`) {
		t.Fatalf("expected structured error log for cloudsync failure, got: %s", logBuf.String())
	}
}
