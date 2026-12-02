package main

import (
	"context"
	"errors"
	"flag"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/inaply/gateway/internal/api"
	"github.com/inaply/gateway/internal/assets"
	"github.com/inaply/gateway/internal/cloudsync"
	"github.com/inaply/gateway/internal/edge"
	"github.com/inaply/gateway/internal/firewall"
	"github.com/inaply/gateway/internal/mdns"
	"github.com/inaply/gateway/internal/ops"
	"github.com/inaply/gateway/internal/session"
	"github.com/inaply/gateway/internal/ssdp"
)

func main() {
	httpAddr := flag.String("addr", ":8080", "HTTP portal & API listen address")
	mdnsAddr := flag.String("mdns-addr", "127.0.0.1:5354", "mDNS proxy UDP listen address (use 0.0.0.0:5353 in production)")
	ssdpAddr := flag.String("ssdp-addr", "127.0.0.1:1901", "SSDP responder UDP listen address (use 0.0.0.0:1900 in production)")
	stateFile := flag.String("state-file", "./edge-state.json", "Path to atomic edge cache persistence file")
	fwMode := flag.String("firewall", "memory", "Firewall driver: memory | nftables")
	dryRun := flag.Bool("dry-run", true, "Run without modifying OS nftables (overrides -firewall to memory)")
	assetsDir := flag.String("assets-dir", "", "Directory for local LAN asset cache served at /assets/")
	trustedProxies := flag.String("trusted-proxies", "", "Comma-separated CIDRs or IPs of trusted reverse proxies for X-Forwarded-For")
	adminSecret := flag.String("admin-secret", "", "Shared secret for FO, PMS, and admin HTTP endpoints (or set INAPLY_ADMIN_SECRET)")
	cloudURL := flag.String("cloud-url", "", "Cloud CMS base URL for delta sync (e.g. https://cms.inaply.id)")
	propertyID := flag.String("property-id", "", "Property ID for Cloud CMS delta sync")
	gatewayToken := flag.String("gateway-token", "", "Gateway token for Cloud CMS delta sync")
	syncInterval := flag.Duration("sync-interval", 15*time.Second, "Cloud CMS delta sync polling interval")
	watchdogInterval := flag.Duration("watchdog-interval", 30*time.Second, "Receiver watchdog probe interval")
	flag.Parse()

	logger := ops.NewJSONLogger(os.Stdout)

	var fw firewall.Driver
	driverName := "memory"
	if *dryRun || *fwMode != "nftables" {
		fw = firewall.NewMemoryDriver()
		logger.Info("gateway", "initialized firewall driver", map[string]interface{}{"driver": "memory", "dry_run": true})
	} else {
		fw = firewall.NewNftablesDriver(nil)
		driverName = "nftables"
		logger.Info("gateway", "initialized firewall driver", map[string]interface{}{"driver": "nftables", "table": "inet inaply"})
	}

	health := ops.NewHealthRegistry(driverName)
	edgeStore := edge.NewFileStore(*stateFile)
	store := session.NewStore(fw, edgeStore.Save)

	if snap, err := edgeStore.Load(); err == nil {
		if loadErr := store.LoadSnapshot(*snap); loadErr != nil {
			logger.Warn("gateway", "failed restoring edge snapshot, seeding demo property", map[string]interface{}{"error": loadErr.Error()})
			store.SeedDemoProperty()
		} else {
			logger.Info("gateway", "restored edge snapshot", map[string]interface{}{"state_file": *stateFile})
		}
	} else {
		if !errors.Is(err, os.ErrNotExist) {
			logger.Warn("gateway", "could not read edge snapshot, seeding demo property", map[string]interface{}{"error": err.Error()})
		} else {
			logger.Info("gateway", "fresh start: seeding demo hotel property (rooms 301, 302, 501)", nil)
		}
		store.SeedDemoProperty()
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// Janitor cleans up expired checkouts/sessions and rotates expired fallback PINs.
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				if expired := store.ExpireStale(now); expired > 0 {
					logger.Info("janitor", "cleared expired guest sessions", map[string]interface{}{"count": expired})
				}
			}
		}
	}()

	mdnsProxy := mdns.NewProxy(store)
	go func() {
		logger.Info("mdns", "proxy listening", map[string]interface{}{"addr": *mdnsAddr})
		if err := mdnsProxy.Serve(ctx, *mdnsAddr); err != nil && ctx.Err() == nil {
			health.SetComponentStatus("mdns", false, err.Error())
			logger.Error("mdns", "proxy stopped with error", map[string]interface{}{"error": err.Error()})
		}
	}()

	ssdpResp := ssdp.NewResponder(store)
	go func() {
		logger.Info("ssdp", "responder listening", map[string]interface{}{"addr": *ssdpAddr})
		if err := ssdpResp.Serve(ctx, *ssdpAddr); err != nil && ctx.Err() == nil {
			health.SetComponentStatus("ssdp", false, err.Error())
			logger.Error("ssdp", "responder stopped with error", map[string]interface{}{"error": err.Error()})
		}
	}()

	apiServer := api.NewServer(store, fw)
	apiServer.SetHealthRegistry(health)
	if portalSecret := os.Getenv("INAPLY_PORTAL_SECRET"); portalSecret != "" {
		apiServer.SetPortalWebhookSecret(portalSecret)
	}
	if secret := strings.TrimSpace(*adminSecret); secret != "" {
		apiServer.SetAdminSecret(secret)
	} else if envSecret := os.Getenv("INAPLY_ADMIN_SECRET"); envSecret != "" {
		apiServer.SetAdminSecret(envSecret)
	}
	if *assetsDir != "" {
		apiServer.SetAssetCache(assets.NewCache(*assetsDir, nil))
		logger.Info("assets", "serving local LAN cache", map[string]interface{}{"dir": *assetsDir})
	}
	if *trustedProxies != "" {
		if err := apiServer.SetTrustedProxies(strings.Split(*trustedProxies, ",")); err != nil {
			logger.Error("gateway", "invalid -trusted-proxies", map[string]interface{}{"error": err.Error()})
			os.Exit(1)
		}
	}
	if exePath, err := os.Executable(); err == nil && exePath != "" {
		apiServer.SetSelfUpdater(ops.NewSelfUpdater(exePath, nil, nil))
	}
	httpSrv := &http.Server{
		Addr:              *httpAddr,
		Handler:           apiServer.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	go func() {
		logger.Info("http", "portal/API listening", map[string]interface{}{"addr": *httpAddr})
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("http", "server failed", map[string]interface{}{"error": err.Error()})
			os.Exit(1)
		}
	}()

	cURL := strings.TrimSpace(*cloudURL)
	if cURL == "" {
		cURL = strings.TrimSpace(os.Getenv("INAPLY_CLOUD_URL"))
	}
	pID := strings.TrimSpace(*propertyID)
	if pID == "" {
		pID = strings.TrimSpace(os.Getenv("INAPLY_PROPERTY_ID"))
	}
	gTok := strings.TrimSpace(*gatewayToken)
	if gTok == "" {
		gTok = strings.TrimSpace(os.Getenv("INAPLY_GATEWAY_TOKEN"))
	}

	var cloudClient *cloudsync.Client
	if cURL != "" && pID != "" && gTok != "" {
		cloudClient = cloudsync.NewClient(cURL, pID, gTok, nil)
		logger.Info("cloudsync", "enabled", map[string]interface{}{"property_id": pID, "url": cURL})
	}
	watchdog := ops.NewWatchdog(store, 3, func(ip string) bool {
		conn, err := net.DialTimeout("tcp", net.JoinHostPort(ip, "8009"), 2*time.Second)
		if err != nil {
			return false
		}
		_ = conn.Close()
		return true
	})
	bgDone := startBackgroundLoopsWithObserver(ctx, store, cloudClient, watchdog, *syncInterval, *watchdogInterval, health, logger)

	<-ctx.Done()
	logger.Info("gateway", "shutting down gracefully", nil)
	<-bgDone
	shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutCtx)
}

func startBackgroundLoops(
	ctx context.Context,
	store *session.Store,
	cloudClient *cloudsync.Client,
	watchdog *ops.Watchdog,
	syncInterval time.Duration,
	watchdogInterval time.Duration,
) <-chan struct{} {
	return startBackgroundLoopsWithObserver(ctx, store, cloudClient, watchdog, syncInterval, watchdogInterval, nil, nil)
}

func startBackgroundLoopsWithObserver(
	ctx context.Context,
	store *session.Store,
	cloudClient *cloudsync.Client,
	watchdog *ops.Watchdog,
	syncInterval time.Duration,
	watchdogInterval time.Duration,
	health *ops.HealthRegistry,
	logger *ops.JSONLogger,
) <-chan struct{} {
	done := make(chan struct{})
	var wg sync.WaitGroup

	if cloudClient != nil && syncInterval > 0 {
		wg.Add(1)
		maxBackoff := syncInterval * 8
		if maxBackoff < 5*time.Minute && syncInterval >= time.Second {
			maxBackoff = 5 * time.Minute
		}
		backoff := cloudsync.NewBackoff(syncInterval, maxBackoff, 0.2, nil)
		go func() {
			defer wg.Done()
			wait := syncInterval
			for {
				timer := time.NewTimer(wait)
				select {
				case <-ctx.Done():
					timer.Stop()
					return
				case <-timer.C:
					delta, err := cloudClient.PullDelta(store.LastSyncSeq())
					if err != nil {
						nextWait := backoff.NextDelay()
						health.RecordCloudSyncFailure(err, time.Now())
						logger.Error("cloudsync", "pull delta failed; backing off", map[string]interface{}{
							"error":                err.Error(),
							"consecutive_failures": backoff.ConsecutiveFailures(),
							"retry_in_ms":          nextWait.Milliseconds(),
						})
						wait = nextWait
						continue
					}
					store.ApplyCloudDelta(delta)
					backoff.Reset()
					health.RecordCloudSyncSuccess(time.Now())
					wait = syncInterval
				}
			}
		}()
	}

	if watchdog != nil && watchdogInterval > 0 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ticker := time.NewTicker(watchdogInterval)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					watchdog.ProbeOnce()
				}
			}
		}()
	}

	go func() {
		wg.Wait()
		close(done)
	}()
	return done
}
