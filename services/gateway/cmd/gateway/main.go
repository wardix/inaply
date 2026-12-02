package main

import (
	"context"
	"errors"
	"flag"
	"log"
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

	var fw firewall.Driver
	if *dryRun || *fwMode != "nftables" {
		fw = firewall.NewMemoryDriver()
		log.Printf("[gateway] firewall driver: memory (dry-run)")
	} else {
		fw = firewall.NewNftablesDriver(nil)
		log.Printf("[gateway] firewall driver: nftables (inet inaply)")
	}

	edgeStore := edge.NewFileStore(*stateFile)
	store := session.NewStore(fw, edgeStore.Save)

	if snap, err := edgeStore.Load(); err == nil {
		if loadErr := store.LoadSnapshot(*snap); loadErr != nil {
			log.Printf("[gateway] failed restoring edge snapshot (%v), seeding demo property", loadErr)
			store.SeedDemoProperty()
		} else {
			log.Printf("[gateway] restored edge snapshot from %s", *stateFile)
		}
	} else {
		if !errors.Is(err, os.ErrNotExist) {
			log.Printf("[gateway] could not read edge snapshot (%v), seeding demo property", err)
		} else {
			log.Printf("[gateway] fresh start: seeding demo hotel property (rooms 301, 302, 501)")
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
					log.Printf("[janitor] cleared %d expired guest sessions", expired)
				}
			}
		}
	}()

	mdnsProxy := mdns.NewProxy(store)
	go func() {
		log.Printf("[mdns] proxy listening on %s", *mdnsAddr)
		if err := mdnsProxy.Serve(ctx, *mdnsAddr); err != nil && ctx.Err() == nil {
			log.Printf("[mdns] stopped with error: %v", err)
		}
	}()

	ssdpResp := ssdp.NewResponder(store)
	go func() {
		log.Printf("[ssdp] responder listening on %s", *ssdpAddr)
		if err := ssdpResp.Serve(ctx, *ssdpAddr); err != nil && ctx.Err() == nil {
			log.Printf("[ssdp] stopped with error: %v", err)
		}
	}()

	apiServer := api.NewServer(store, fw)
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
		log.Printf("[assets] serving local LAN cache from %s at /assets/", *assetsDir)
	}
	if *trustedProxies != "" {
		if err := apiServer.SetTrustedProxies(strings.Split(*trustedProxies, ",")); err != nil {
			log.Fatalf("[gateway] invalid -trusted-proxies: %v", err)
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
		log.Printf("[http] portal/API listening on %s (Portal: /portal, PIN: /pair, FO: /fo)", *httpAddr)
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("[http] server failed: %v", err)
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
		log.Printf("[cloudsync] enabled for property=%s url=%s", pID, cURL)
	}
	watchdog := ops.NewWatchdog(store, 3, func(ip string) bool {
		conn, err := net.DialTimeout("tcp", net.JoinHostPort(ip, "8009"), 2*time.Second)
		if err != nil {
			return false
		}
		_ = conn.Close()
		return true
	})
	bgDone := startBackgroundLoops(ctx, store, cloudClient, watchdog, *syncInterval, *watchdogInterval)

	<-ctx.Done()
	log.Printf("[gateway] shutting down gracefully...")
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
	done := make(chan struct{})
	var wg sync.WaitGroup

	if cloudClient != nil && syncInterval > 0 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ticker := time.NewTicker(syncInterval)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					if delta, err := cloudClient.PullDelta(store.LastSyncSeq()); err == nil {
						store.ApplyCloudDelta(delta)
					}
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
