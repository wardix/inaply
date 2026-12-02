package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/inaply/gateway/internal/firewall"
	"github.com/inaply/gateway/internal/ops"
	"github.com/inaply/gateway/internal/session"
)

func TestPairingRateLimit_BlocksAbusiveIPWithoutAffectingOtherRooms(t *testing.T) {
	fw := firewall.NewMemoryDriver()
	store := session.NewStore(fw, nil)
	store.SeedDemoProperty()

	srv := NewServer(store, fw)
	srv.SetPairingRateLimit(2, time.Minute)
	h := srv.Handler()

	// IP A tries invalid PIN twice (allowed -> 401/400), 3rd attempt must be 429
	for i := 1; i <= 3; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/pair/pin", bytes.NewBufferString(`{"pin":"000000","guest_ip":"10.20.1.10"}`))
		req.RemoteAddr = "10.20.1.10:50000"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if i <= 2 && rec.Code == http.StatusTooManyRequests {
			t.Fatalf("attempt %d from IP A should not be rate limited yet", i)
		}
		if i == 3 && rec.Code != http.StatusTooManyRequests {
			t.Fatalf("attempt 3 from IP A expected 429 Too Many Requests, got %d", rec.Code)
		}
	}

	// IP B (another room/guest) must NOT be blocked
	reqB := httptest.NewRequest(http.MethodPost, "/api/v1/pair/pin", bytes.NewBufferString(`{"pin":"000000","guest_ip":"10.20.2.20"}`))
	reqB.RemoteAddr = "10.20.2.20:51000"
	recB := httptest.NewRecorder()
	h.ServeHTTP(recB, reqB)
	if recB.Code == http.StatusTooManyRequests {
		t.Fatalf("IP B should not be blocked by IP A rate limit")
	}
}

func TestHealthReadyAndMetricsEndpoints(t *testing.T) {
	fw := firewall.NewMemoryDriver()
	store := session.NewStore(fw, nil)
	store.SeedDemoProperty()

	hr := ops.NewHealthRegistry("memory")
	hr.SetComponentStatus("mdns", true, "")
	hr.SetComponentStatus("ssdp", true, "")
	syncAt := time.Date(2026, 12, 2, 7, 30, 0, 0, time.UTC)
	hr.RecordCloudSyncSuccess(syncAt)

	srv := NewServer(store, fw)
	srv.SetHealthRegistry(hr)
	h := srv.Handler()

	// /healthz returns detailed JSON including components & last_sync_at
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /healthz, got %d", rec.Code)
	}
	var healthBody ops.HealthReport
	if err := json.Unmarshal(rec.Body.Bytes(), &healthBody); err != nil {
		t.Fatalf("failed decoding /healthz: %v", err)
	}
	if healthBody.Status != "ok" || !healthBody.Components.MDNS.Healthy || !healthBody.Components.SSDP.Healthy {
		t.Fatalf("unexpected health body: %+v", healthBody)
	}
	if healthBody.LastSyncAt == nil || !healthBody.LastSyncAt.Equal(syncAt) {
		t.Fatalf("expected last_sync_at=%v, got %v", syncAt, healthBody.LastSyncAt)
	}

	// /readyz returns 503 when mDNS is down
	hr.SetComponentStatus("mdns", false, "udp bind error")
	recReady := httptest.NewRecorder()
	h.ServeHTTP(recReady, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if recReady.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 on /readyz when mdns unhealthy, got %d", recReady.Code)
	}

	// /metrics returns Prometheus text
	recMetrics := httptest.NewRecorder()
	h.ServeHTTP(recMetrics, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if recMetrics.Code != http.StatusOK {
		t.Fatalf("expected 200 on /metrics, got %d", recMetrics.Code)
	}
	if !strings.Contains(recMetrics.Body.String(), "inaply_gateway_cloudsync_success_total 1") {
		t.Fatalf("unexpected /metrics body:\n%s", recMetrics.Body.String())
	}
}
