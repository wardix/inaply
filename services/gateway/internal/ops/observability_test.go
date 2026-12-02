package ops

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestJSONLogger_EmitsStructuredJSON(t *testing.T) {
	var buf bytes.Buffer
	logger := NewJSONLogger(&buf)
	logger.Error("cloudsync", "pull delta failed", map[string]interface{}{
		"attempt": 2,
		"error":   "dial tcp timeout",
	})

	var entry map[string]interface{}
	if err := json.Unmarshal(buf.Bytes(), &entry); err != nil {
		t.Fatalf("expected valid JSON log line, got %q (err=%v)", buf.String(), err)
	}
	if entry["level"] != "error" || entry["component"] != "cloudsync" || entry["msg"] != "pull delta failed" {
		t.Fatalf("unexpected log fields: %+v", entry)
	}
}

func TestHealthRegistry_TracksComponentsAndPrometheusMetrics(t *testing.T) {
	hr := NewHealthRegistry("nftables")
	hr.SetComponentStatus("mdns", true, "")
	hr.SetComponentStatus("ssdp", true, "")

	syncTime := time.Date(2026, 12, 2, 6, 0, 0, 0, time.UTC)
	hr.RecordCloudSyncSuccess(syncTime)
	hr.RecordCloudSyncFailure(errors.New("timeout"), syncTime.Add(15*time.Second))
	hr.IncPairingRateLimited()

	snap := hr.Snapshot(3)
	if snap.Status != "ok" {
		t.Fatalf("expected status ok when core components are up, got %s", snap.Status)
	}
	if !snap.Components.MDNS.Healthy || !snap.Components.SSDP.Healthy {
		t.Fatalf("expected mdns and ssdp healthy: %+v", snap.Components)
	}
	if snap.Components.Firewall.Driver != "nftables" || snap.Components.Firewall.ActiveRules != 3 {
		t.Fatalf("unexpected firewall status: %+v", snap.Components.Firewall)
	}
	if snap.LastSyncAt == nil || !snap.LastSyncAt.Equal(syncTime) {
		t.Fatalf("expected last_sync_at=%v, got %v", syncTime, snap.LastSyncAt)
	}

	metrics := hr.PrometheusMetrics(10, 4, 10, 3)
	for _, want := range []string{
		"inaply_gateway_rooms_total 10",
		"inaply_gateway_sessions_active 4",
		"inaply_gateway_firewall_rules_active 3",
		"inaply_gateway_cloudsync_success_total 1",
		"inaply_gateway_cloudsync_failure_total 1",
		"inaply_gateway_pairing_rate_limited_total 1",
		`inaply_gateway_component_up{component="mdns"} 1`,
	} {
		if !strings.Contains(metrics, want) {
			t.Fatalf("expected prometheus output to contain %q, got:\n%s", want, metrics)
		}
	}
}
