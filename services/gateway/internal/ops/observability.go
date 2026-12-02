package ops

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"time"
)

// JSONLogger emits structured single-line JSON logs (Go 1.18 compatible).
type JSONLogger struct {
	mu  sync.Mutex
	out io.Writer
}

func NewJSONLogger(out io.Writer) *JSONLogger {
	if out == nil {
		out = os.Stdout
	}
	return &JSONLogger{out: out}
}

func (l *JSONLogger) log(level, component, msg string, fields map[string]interface{}) {
	if l == nil {
		return
	}
	entry := map[string]interface{}{
		"timestamp": time.Now().UTC().Format(time.RFC3339Nano),
		"level":     level,
		"component": component,
		"msg":       msg,
	}
	if len(fields) > 0 {
		entry["fields"] = fields
	}
	data, err := json.Marshal(entry)
	if err != nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	_, _ = l.out.Write(append(data, '\n'))
}

func (l *JSONLogger) Info(component, msg string, fields map[string]interface{}) {
	l.log("info", component, msg, fields)
}

func (l *JSONLogger) Warn(component, msg string, fields map[string]interface{}) {
	l.log("warn", component, msg, fields)
}

func (l *JSONLogger) Error(component, msg string, fields map[string]interface{}) {
	l.log("error", component, msg, fields)
}

type ComponentStatus struct {
	Healthy   bool   `json:"healthy"`
	LastError string `json:"last_error,omitempty"`
}

type FirewallStatus struct {
	Healthy     bool   `json:"healthy"`
	Driver      string `json:"driver"`
	ActiveRules int    `json:"active_rules"`
}

type CloudSyncStatus struct {
	LastSyncAt          *time.Time `json:"last_sync_at,omitempty"`
	LastError           string     `json:"last_error,omitempty"`
	ConsecutiveFailures int        `json:"consecutive_failures"`
	SuccessTotal        uint64     `json:"success_total"`
	FailureTotal        uint64     `json:"failure_total"`
}

type HealthComponents struct {
	MDNS      ComponentStatus `json:"mdns"`
	SSDP      ComponentStatus `json:"ssdp"`
	Firewall  FirewallStatus  `json:"firewall"`
	CloudSync CloudSyncStatus `json:"cloudsync"`
}

type HealthReport struct {
	Status     string           `json:"status"`
	LastSyncAt *time.Time       `json:"last_sync_at,omitempty"`
	Components HealthComponents `json:"components"`
}

// HealthRegistry tracks live component health and metrics across the gateway.
type HealthRegistry struct {
	mu                  sync.RWMutex
	firewallDriver      string
	mdns                ComponentStatus
	ssdp                ComponentStatus
	lastSyncAt          *time.Time
	lastSyncErr         string
	consecutiveFailures int
	syncSuccessTotal    uint64
	syncFailureTotal    uint64
	pairingRateLimited  uint64
}

func NewHealthRegistry(firewallDriver string) *HealthRegistry {
	if strings.TrimSpace(firewallDriver) == "" {
		firewallDriver = "memory"
	}
	return &HealthRegistry{
		firewallDriver: firewallDriver,
		mdns:           ComponentStatus{Healthy: true},
		ssdp:           ComponentStatus{Healthy: true},
	}
}

func (h *HealthRegistry) SetComponentStatus(component string, healthy bool, errMsg string) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	status := ComponentStatus{Healthy: healthy, LastError: errMsg}
	switch strings.ToLower(strings.TrimSpace(component)) {
	case "mdns":
		h.mdns = status
	case "ssdp":
		h.ssdp = status
	}
}

func (h *HealthRegistry) RecordCloudSyncSuccess(at time.Time) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	t := at.UTC()
	h.lastSyncAt = &t
	h.lastSyncErr = ""
	h.consecutiveFailures = 0
	h.syncSuccessTotal++
}

func (h *HealthRegistry) RecordCloudSyncFailure(err error, _ time.Time) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if err != nil {
		h.lastSyncErr = err.Error()
	}
	h.consecutiveFailures++
	h.syncFailureTotal++
}

func (h *HealthRegistry) IncPairingRateLimited() {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.pairingRateLimited++
}

func (h *HealthRegistry) Snapshot(activeFirewallRules int) HealthReport {
	h.mu.RLock()
	defer h.mu.RUnlock()

	var syncCopy *time.Time
	if h.lastSyncAt != nil {
		t := *h.lastSyncAt
		syncCopy = &t
	}

	status := "ok"
	if !h.mdns.Healthy || !h.ssdp.Healthy {
		status = "degraded"
	}

	return HealthReport{
		Status:     status,
		LastSyncAt: syncCopy,
		Components: HealthComponents{
			MDNS: h.mdns,
			SSDP: h.ssdp,
			Firewall: FirewallStatus{
				Healthy:     true,
				Driver:      h.firewallDriver,
				ActiveRules: activeFirewallRules,
			},
			CloudSync: CloudSyncStatus{
				LastSyncAt:          syncCopy,
				LastError:           h.lastSyncErr,
				ConsecutiveFailures: h.consecutiveFailures,
				SuccessTotal:        h.syncSuccessTotal,
				FailureTotal:        h.syncFailureTotal,
			},
		},
	}
}

func boolToGauge(v bool) int {
	if v {
		return 1
	}
	return 0
}

// PrometheusMetrics formats gateway counters and gauges in Prometheus text exposition format.
func (h *HealthRegistry) PrometheusMetrics(rooms, sessions, receivers, firewallRules int) string {
	h.mu.RLock()
	defer h.mu.RUnlock()

	var b strings.Builder
	b.WriteString("# HELP inaply_gateway_rooms_total Total configured hotel rooms.\n")
	b.WriteString("# TYPE inaply_gateway_rooms_total gauge\n")
	fmt.Fprintf(&b, "inaply_gateway_rooms_total %d\n", rooms)

	b.WriteString("# HELP inaply_gateway_sessions_active Active guest casting sessions.\n")
	b.WriteString("# TYPE inaply_gateway_sessions_active gauge\n")
	fmt.Fprintf(&b, "inaply_gateway_sessions_active %d\n", sessions)

	b.WriteString("# HELP inaply_gateway_receivers_total Registered TV receivers.\n")
	b.WriteString("# TYPE inaply_gateway_receivers_total gauge\n")
	fmt.Fprintf(&b, "inaply_gateway_receivers_total %d\n", receivers)

	b.WriteString("# HELP inaply_gateway_firewall_rules_active Active dynamic firewall allow rules.\n")
	b.WriteString("# TYPE inaply_gateway_firewall_rules_active gauge\n")
	fmt.Fprintf(&b, "inaply_gateway_firewall_rules_active %d\n", firewallRules)

	b.WriteString("# HELP inaply_gateway_cloudsync_success_total Total successful cloud delta syncs.\n")
	b.WriteString("# TYPE inaply_gateway_cloudsync_success_total counter\n")
	fmt.Fprintf(&b, "inaply_gateway_cloudsync_success_total %d\n", h.syncSuccessTotal)

	b.WriteString("# HELP inaply_gateway_cloudsync_failure_total Total failed cloud delta syncs.\n")
	b.WriteString("# TYPE inaply_gateway_cloudsync_failure_total counter\n")
	fmt.Fprintf(&b, "inaply_gateway_cloudsync_failure_total %d\n", h.syncFailureTotal)

	b.WriteString("# HELP inaply_gateway_cloudsync_consecutive_failures Current consecutive cloud sync failures.\n")
	b.WriteString("# TYPE inaply_gateway_cloudsync_consecutive_failures gauge\n")
	fmt.Fprintf(&b, "inaply_gateway_cloudsync_consecutive_failures %d\n", h.consecutiveFailures)

	b.WriteString("# HELP inaply_gateway_pairing_rate_limited_total Total pairing attempts rejected with HTTP 429.\n")
	b.WriteString("# TYPE inaply_gateway_pairing_rate_limited_total counter\n")
	fmt.Fprintf(&b, "inaply_gateway_pairing_rate_limited_total %d\n", h.pairingRateLimited)

	b.WriteString("# HELP inaply_gateway_component_up Component health status (1=up, 0=down).\n")
	b.WriteString("# TYPE inaply_gateway_component_up gauge\n")
	fmt.Fprintf(&b, "inaply_gateway_component_up{component=\"mdns\"} %d\n", boolToGauge(h.mdns.Healthy))
	fmt.Fprintf(&b, "inaply_gateway_component_up{component=\"ssdp\"} %d\n", boolToGauge(h.ssdp.Healthy))
	fmt.Fprintf(&b, "inaply_gateway_component_up{component=\"firewall\"} 1\n")

	return b.String()
}
