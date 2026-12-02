"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

interface SessionInfo {
  userId: string;
  role: string;
  propertyId: string;
  partnerId?: string;
}

type TabKey = "fo" | "content" | "fleet";

function readCsrfCookie(): string {
  if (typeof document === "undefined") return "";
  for (const part of document.cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === "inaply_csrf") {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return "";
}

export default function CmsDashboard() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [csrfToken, setCsrfToken] = useState<string>("");
  const [activeTab, setActiveTab] = useState<TabKey>("fo");
  const [propertyId, setPropertyId] = useState<string>("prop-1");
  const [statusMsg, setStatusMsg] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);

  // Login form state
  const [email, setEmail] = useState("gm@grandhotel.id");
  const [password, setPassword] = useState("");

  // Front Office form states
  const [foRoom, setFoRoom] = useState("301");
  const [foGuest, setFoGuest] = useState("");
  const [foCheckoutAt, setFoCheckoutAt] = useState("2026-12-05T12:00:00Z");
  const [moveFromRoom, setMoveFromRoom] = useState("301");
  const [moveToRoom, setMoveToRoom] = useState("302");

  // Content & Signage states
  const [ads, setAds] = useState<Array<{ id: string; title: string; mimeType: string }>>([]);
  const [messages, setMessages] = useState<Array<{ id: string; title: string; roomId: string | null }>>([]);
  const [schedules, setSchedules] = useState<Array<{ zone: string; startHour: number; endHour: number }>>([]);
  const [adTitle, setAdTitle] = useState("");
  const [adMediaUrl, setAdMediaUrl] = useState("https://cdn.inaply.id/promo.jpg");
  const [msgTitle, setMsgTitle] = useState("");
  const [msgBody, setMsgBody] = useState("");
  const [msgRoomId, setMsgRoomId] = useState("");
  const [brandColor, setBrandColor] = useState("#1d4ed8");
  const [brandTitle, setBrandTitle] = useState("Welcome to Grand Hotel");

  // Fleet & Billing states
  const [gwId, setGwId] = useState("gw-lobby-1");
  const [rxDeviceId, setRxDeviceId] = useState("tv-301-main");
  const [rxRoomNumber, setRxRoomNumber] = useState("301");
  const [invoices, setInvoices] = useState<Array<{ id: string; partnerId: string; period: string; totalMinor: number }>>([]);
  const [invoicePeriod, setInvoicePeriod] = useState("2026-12");
  const [analyticsSummary, setAnalyticsSummary] = useState<string>("Belum dimuat");

  const apiFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      const headers = new Headers(init.headers);
      if (method !== "GET" && method !== "HEAD") {
        headers.set("content-type", "application/json");
        const token = csrfToken || readCsrfCookie();
        if (token) {
          headers.set("x-csrf-token", token);
        }
      }
      const res = await fetch(url, { ...init, headers, credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    },
    [csrfToken]
  );

  const refreshOperationalData = useCallback(
    async (propId: string, currentSession: SessionInfo) => {
      const [adsRes, msgRes, sigRes, invRes, anRes] = await Promise.all([
        apiFetch(`/api/v1/ads?propertyId=${encodeURIComponent(propId)}`),
        apiFetch(`/api/v1/messages?propertyId=${encodeURIComponent(propId)}`),
        apiFetch(`/api/v1/signage/schedules?propertyId=${encodeURIComponent(propId)}`),
        apiFetch(
          `/api/v1/billing/invoices?partnerId=${encodeURIComponent(currentSession.partnerId ?? "partner-a")}`
        ),
        apiFetch(`/api/v1/analytics/daily?propertyId=${encodeURIComponent(propId)}&date=2026-12-02`),
      ]);
      if (adsRes.ok && Array.isArray(adsRes.data.ads)) setAds(adsRes.data.ads);
      if (msgRes.ok && Array.isArray(msgRes.data.messages)) setMessages(msgRes.data.messages);
      if (sigRes.ok && Array.isArray(sigRes.data.schedules)) setSchedules(sigRes.data.schedules);
      if (invRes.ok && Array.isArray(invRes.data.invoices)) setInvoices(invRes.data.invoices);
      if (anRes.ok && anRes.data.report) {
        setAnalyticsSummary(JSON.stringify(anRes.data.report));
      }
    },
    [apiFetch]
  );

  useEffect(() => {
    void (async () => {
      const res = await apiFetch("/api/v1/auth/me");
      if (res.ok && res.data.session) {
        const s = res.data.session as SessionInfo;
        setSession(s);
        setCsrfToken(readCsrfCookie());
        if (s.propertyId) setPropertyId(s.propertyId);
        await refreshOperationalData(s.propertyId || "prop-1", s);
      }
    })();
  }, [apiFetch, refreshOperationalData]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    const res = await fetch("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatusMsg({ kind: "error", text: `Login gagal (${res.status}): ${data.error ?? "kredensial tidak valid"}` });
      return;
    }
    const s = data.session as SessionInfo;
    setSession(s);
    setCsrfToken(data.csrfToken ?? readCsrfCookie());
    if (s.propertyId) setPropertyId(s.propertyId);
    setPassword("");
    setStatusMsg({ kind: "success", text: `Masuk sebagai ${s.role} (${s.userId}).` });
    await refreshOperationalData(s.propertyId || "prop-1", s);
  }

  async function handleLogout() {
    await apiFetch("/api/v1/auth/logout", { method: "POST" });
    setSession(null);
    setCsrfToken("");
    setStatusMsg({ kind: "info", text: "Sesi telah diakhiri dan token di-revoke." });
  }

  async function handleRefreshSession() {
    const res = await apiFetch("/api/v1/auth/refresh", { method: "POST" });
    if (res.ok && res.data.csrfToken) {
      setCsrfToken(res.data.csrfToken);
      setStatusMsg({ kind: "success", text: "Token sesi dan CSRF berhasil dirotasi." });
    } else {
      setStatusMsg({ kind: "error", text: `Gagal refresh sesi (${res.status}).` });
    }
  }

  async function handleFoAction(endpoint: string, payload: Record<string, unknown>, label: string) {
    const res = await apiFetch(endpoint, { method: "POST", body: JSON.stringify(payload) });
    if (res.ok) {
      setStatusMsg({ kind: "success", text: `${label} berhasil untuk properti ${propertyId}.` });
    } else {
      setStatusMsg({ kind: "error", text: `${label} gagal (${res.status}): ${res.data.error ?? "error"}` });
    }
  }

  async function handleCreateAd(e: FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/ads", {
      method: "POST",
      body: JSON.stringify({
        propertyId,
        title: adTitle,
        mediaUrl: adMediaUrl,
        mimeType: "image/jpeg",
        targetSegments: ["all"],
        startsAt: "2026-12-01T00:00:00Z",
        endsAt: "2026-12-31T23:59:59Z",
      }),
    });
    if (res.ok) {
      setAdTitle("");
      setStatusMsg({ kind: "success", text: "Kampanye TV Ads berhasil dibuat." });
      if (session) await refreshOperationalData(propertyId, session);
    } else {
      setStatusMsg({ kind: "error", text: `Gagal membuat iklan (${res.status}): ${res.data.error ?? "error"}` });
    }
  }

  async function handleSendMessage(e: FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/messages", {
      method: "POST",
      body: JSON.stringify({
        propertyId,
        roomId: msgRoomId.trim() || null,
        title: msgTitle,
        body: msgBody,
      }),
    });
    if (res.ok) {
      setMsgTitle("");
      setMsgBody("");
      setStatusMsg({ kind: "success", text: "Pesan tamu berhasil dikirim." });
      if (session) await refreshOperationalData(propertyId, session);
    } else {
      setStatusMsg({ kind: "error", text: `Gagal mengirim pesan (${res.status}): ${res.data.error ?? "error"}` });
    }
  }

  async function handleSaveBranding(e: FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/branding", {
      method: "PUT",
      body: JSON.stringify({
        propertyId,
        primaryColor: brandColor,
        welcomeTitle: brandTitle,
      }),
    });
    setStatusMsg(
      res.ok
        ? { kind: "success", text: "Welcome Screen branding berhasil diperbarui." }
        : { kind: "error", text: `Gagal menyimpan branding (${res.status}).` }
    );
  }

  async function handleOnboardGateway(e: FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/onboarding/gateways", {
      method: "POST",
      body: JSON.stringify({ propertyId, gatewayId: gwId, label: gwId }),
    });
    setStatusMsg(
      res.ok
        ? { kind: "success", text: `Gateway ${gwId} berhasil didaftarkan.` }
        : { kind: "error", text: `Gagal mendaftarkan gateway (${res.status}).` }
    );
  }

  async function handleOnboardReceiver(e: FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/onboarding/receivers", {
      method: "POST",
      body: JSON.stringify({ propertyId, deviceId: rxDeviceId, roomNumber: rxRoomNumber }),
    });
    setStatusMsg(
      res.ok
        ? { kind: "success", text: `TV Receiver ${rxDeviceId} berhasil dipasangkan ke kamar ${rxRoomNumber}.` }
        : { kind: "error", text: `Gagal mendaftarkan receiver (${res.status}).` }
    );
  }

  async function handleGenerateInvoice(e: FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/v1/billing/invoices", {
      method: "POST",
      body: JSON.stringify({
        partnerId: session?.partnerId ?? "partner-a",
        period: invoicePeriod,
        activeRooms: 40,
        ratePerRoomMinor: 35000,
      }),
    });
    if (res.ok) {
      setStatusMsg({ kind: "success", text: `Invoice OPEX periode ${invoicePeriod} siap.` });
      if (session) await refreshOperationalData(propertyId, session);
    } else {
      setStatusMsg({ kind: "error", text: `Gagal menerbitkan invoice (${res.status}).` });
    }
  }

  if (!session) {
    return (
      <main className="login-shell">
        <div className="card">
          <h2>Inaply Cloud CMS</h2>
          <p className="muted">Masuk dengan akun staf properti atau partner untuk mengelola operasional TV &amp; Signage.</p>
          {statusMsg && <div className={`status-banner ${statusMsg.kind}`}>{statusMsg.text}</div>}
          <form className="form-grid" onSubmit={handleLogin}>
            <div className="field">
              <label htmlFor="email">Email Staf</label>
              <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn">
              Masuk ke Dashboard
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-brand">
          <span>Inaply Cloud CMS</span>
          <span className="badge">{session.role}</span>
        </div>
        <div className="row">
          <label className="muted" style={{ color: "#cbd5e1" }}>
            Properti:
            <input
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              style={{ marginLeft: 8, padding: "4px 8px", borderRadius: 6, border: "1px solid #334155" }}
            />
          </label>
          <button type="button" className="btn btn-secondary" onClick={handleRefreshSession}>
            Refresh Sesi
          </button>
          <button type="button" className="btn btn-danger" onClick={handleLogout}>
            Keluar
          </button>
        </div>
      </header>

      <main className="container">
        {statusMsg && <div className={`status-banner ${statusMsg.kind}`}>{statusMsg.text}</div>}

        <nav className="tabs" aria-label="Menu Operasional CMS">
          <button
            type="button"
            className={`tab-btn ${activeTab === "fo" ? "active" : ""}`}
            onClick={() => setActiveTab("fo")}
          >
            Front Office
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "content" ? "active" : ""}`}
            onClick={() => setActiveTab("content")}
          >
            TV Ads, Signage &amp; Branding
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "fleet" ? "active" : ""}`}
            onClick={() => setActiveTab("fleet")}
          >
            Fleet &amp; Billing OPEX
          </button>
        </nav>

        {activeTab === "fo" && (
          <section className="grid">
            <div className="card">
              <h3>Check-In / Extend Stay / Check-Out</h3>
              <div className="form-grid">
                <div className="field">
                  <label>Nomor Kamar</label>
                  <input value={foRoom} onChange={(e) => setFoRoom(e.target.value)} />
                </div>
                <div className="field">
                  <label>Nama Tamu</label>
                  <input value={foGuest} onChange={(e) => setFoGuest(e.target.value)} placeholder="Budi Santoso" />
                </div>
                <div className="field">
                  <label>Jadwal Check-Out (ISO-8601)</label>
                  <input value={foCheckoutAt} onChange={(e) => setFoCheckoutAt(e.target.value)} />
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      handleFoAction(
                        "/api/v1/fo/checkin",
                        { propertyId, roomNumber: foRoom, guestName: foGuest, checkoutAt: foCheckoutAt },
                        "Check-In"
                      )
                    }
                  >
                    Check-In
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      handleFoAction(
                        "/api/v1/fo/extend-stay",
                        { propertyId, roomNumber: foRoom, checkoutAt: foCheckoutAt },
                        "Extend Stay"
                      )
                    }
                  >
                    Extend Stay
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() =>
                      handleFoAction("/api/v1/fo/checkout", { propertyId, roomNumber: foRoom }, "Check-Out")
                    }
                  >
                    Check-Out
                  </button>
                </div>
              </div>
            </div>

            <div className="card">
              <h3>Pindah Kamar (Room Move)</h3>
              <div className="form-grid">
                <div className="field">
                  <label>Dari Kamar</label>
                  <input value={moveFromRoom} onChange={(e) => setMoveFromRoom(e.target.value)} />
                </div>
                <div className="field">
                  <label>Ke Kamar</label>
                  <input value={moveToRoom} onChange={(e) => setMoveToRoom(e.target.value)} />
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    handleFoAction(
                      "/api/v1/fo/room-move",
                      { propertyId, fromRoomNumber: moveFromRoom, toRoomNumber: moveToRoom },
                      "Room Move"
                    )
                  }
                >
                  Proses Room Move
                </button>
              </div>
            </div>
          </section>
        )}

        {activeTab === "content" && (
          <section className="grid">
            <div className="card">
              <h3>Kampanye TV Ads ({ads.length})</h3>
              <form className="form-grid" onSubmit={handleCreateAd}>
                <div className="field">
                  <label>Judul Kampanye</label>
                  <input value={adTitle} onChange={(e) => setAdTitle(e.target.value)} required />
                </div>
                <div className="field">
                  <label>Media URL</label>
                  <input value={adMediaUrl} onChange={(e) => setAdMediaUrl(e.target.value)} required />
                </div>
                <button type="submit" className="btn">
                  Simpan Kampanye
                </button>
              </form>
              <ul className="list">
                {ads.map((ad) => (
                  <li key={ad.id} className="list-item">
                    <strong>{ad.title}</strong> ({ad.mimeType})
                  </li>
                ))}
              </ul>
            </div>

            <div className="card">
              <h3>Pesan Tamu &amp; Broadcast ({messages.length})</h3>
              <form className="form-grid" onSubmit={handleSendMessage}>
                <div className="field">
                  <label>Kamar (kosongkan untuk Broadcast Properti)</label>
                  <input value={msgRoomId} onChange={(e) => setMsgRoomId(e.target.value)} placeholder="301 atau kosong" />
                </div>
                <div className="field">
                  <label>Judul Pesan</label>
                  <input value={msgTitle} onChange={(e) => setMsgTitle(e.target.value)} required />
                </div>
                <div className="field">
                  <label>Isi Pesan</label>
                  <textarea rows={2} value={msgBody} onChange={(e) => setMsgBody(e.target.value)} required />
                </div>
                <button type="submit" className="btn">
                  Kirim Pesan
                </button>
              </form>
            </div>

            <div className="card">
              <h3>Welcome Branding &amp; Inaply Sign ({schedules.length} jadwal)</h3>
              <form className="form-grid" onSubmit={handleSaveBranding}>
                <div className="field">
                  <label>Judul Welcome Screen</label>
                  <input value={brandTitle} onChange={(e) => setBrandTitle(e.target.value)} required />
                </div>
                <div className="field">
                  <label>Warna Utama (Hex)</label>
                  <input value={brandColor} onChange={(e) => setBrandColor(e.target.value)} required />
                </div>
                <button type="submit" className="btn">
                  Simpan Branding
                </button>
              </form>
            </div>
          </section>
        )}

        {activeTab === "fleet" && (
          <section className="grid">
            <div className="card">
              <h3>Onboarding Gateway &amp; TV Receiver</h3>
              <form className="form-grid" onSubmit={handleOnboardGateway} style={{ marginBottom: 14 }}>
                <div className="field">
                  <label>Gateway ID</label>
                  <input value={gwId} onChange={(e) => setGwId(e.target.value)} required />
                </div>
                <button type="submit" className="btn">
                  Daftarkan Gateway
                </button>
              </form>
              <form className="form-grid" onSubmit={handleOnboardReceiver}>
                <div className="field">
                  <label>TV Receiver Device ID</label>
                  <input value={rxDeviceId} onChange={(e) => setRxDeviceId(e.target.value)} required />
                </div>
                <div className="field">
                  <label>Nomor Kamar</label>
                  <input value={rxRoomNumber} onChange={(e) => setRxRoomNumber(e.target.value)} required />
                </div>
                <button type="submit" className="btn btn-secondary">
                  Pasangkan TV Receiver
                </button>
              </form>
            </div>

            <div className="card">
              <h3>Billing OPEX &amp; Analitik Harian</h3>
              <form className="form-grid" onSubmit={handleGenerateInvoice}>
                <div className="field">
                  <label>Periode Billing (YYYY-MM)</label>
                  <input value={invoicePeriod} onChange={(e) => setInvoicePeriod(e.target.value)} required />
                </div>
                <button type="submit" className="btn">
                  Terbitkan Invoice OPEX
                </button>
              </form>
              <p className="muted" style={{ marginTop: 12 }}>
                Ringkasan analitik harian: <code>{analyticsSummary}</code>
              </p>
              <ul className="list">
                {invoices.map((inv) => (
                  <li key={inv.id} className="list-item">
                    <strong>{inv.period}</strong> — {inv.partnerId} (Total minor: {inv.totalMinor})
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
