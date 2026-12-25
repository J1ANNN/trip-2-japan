/* ==========================================================================
   Trip 2 Japan — Optional Firebase Cloud Sync (Multi-Trip)
   --------------------------------------------------------------------------
   Google sign-in + one Firestore document per trip under the user:
     users/{uid}/trips/{tripId}  →  { stateJson, title, ..., updatedAt, device, schema }
   Existing users' primary trip stays at users/{uid}/trips/tokyo-2027.
   The whole trip state (itinerary, progress, budget, checklist, ledger) is
   stored as a JSON string, so Firestore's limits on nested arrays and
   undefined values never get in the way.

   The app keeps working without this file: app.js always saves to
   localStorage first and only hands changes to window.TripCloud.push().
   ========================================================================== */

const SDK_VERSION = "13.5.0";
const SDK_BASE = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`;
const DEFAULT_TRIP_ID = "tokyo-2027";
const META_KEY = "trip2japan_cloud_meta_v1";
const BACKUP_KEY = "trip2japan_state_backup_v1";
const EDITED_AT_KEY = "trip2japan_local_edited_at_v1";
const PUSH_DELAY_MS = 700;
// If the server has not answered by then, ask it directly and show why.
const STALL_MS = 12000;
// A server probe that has not answered by then counts as no answer.
const PROBE_TIMEOUT_MS = 10000;
// Set when Firestore itself answers but the SDK's streaming channel never does
// (VPNs, content blockers, some carrier/corporate networks): use long polling.
const LONG_POLL_KEY = "trip2japan_force_long_polling_v1";

const UNREADABLE_MESSAGE = "雲端的這份行程打不開，已先暫停同步，雲端的資料沒有更動。請更新 App 後再試。";

const tripApp = window.TripApp;
let status = { status: "loading", user: null, lastSyncedAt: null, message: "" };

function setStatus(next, extra = {}) {
  status = { ...status, status: next, ...extra };
  if (tripApp) tripApp.setCloudStatus(status);
}

// Keep the default authDomain (<project>.firebaseapp.com) so Google OAuth
// works out of the box without manually registering <project>.web.app in
// Google Cloud Console. Opening the site via <project>.firebaseapp.com still
// runs same-origin auth, which avoids Safari's third-party storage blocking
// in iPhone home-screen PWAs.
function resolveConfig(config) {
  return config;
}

function isStandalone() {
  return window.navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
}

function isConfigured(config) {
  return Boolean(config && config.apiKey && config.projectId && config.appId);
}

// Small, stable fingerprint of a JSON string (FNV-1a, 32-bit).
function fingerprint(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function readMeta(tripId) {
  try {
    const raw = JSON.parse(localStorage.getItem(META_KEY)) || {};
    if (!tripId) return raw;
    const trips = raw.trips && typeof raw.trips === "object" ? raw.trips : {};
    if (trips[tripId]) {
      return { uid: raw.uid, hash: trips[tripId].hash, at: trips[tripId].at || raw.at };
    }
    if (tripId === DEFAULT_TRIP_ID && raw.hash) {
      return { uid: raw.uid, hash: raw.hash, at: raw.at };
    }
    return { uid: raw.uid, hash: "", at: raw.at };
  } catch {
    return {};
  }
}

function writeMeta(uid, hash, tripId = DEFAULT_TRIP_ID) {
  try {
    const prev = readMeta();
    const trips = prev.uid === uid && prev.trips && typeof prev.trips === "object" ? { ...prev.trips } : {};
    const now = Date.now();
    trips[tripId] = { hash, at: now };
    localStorage.setItem(META_KEY, JSON.stringify({ uid, hash, at: now, trips }));
  } catch {
    /* storage full or blocked: sync still works, only conflict hints are lost */
  }
}

function backupState(json, reason) {
  // The app keeps the last few backups; fall back to the single slot if it is not loaded
  if (tripApp && typeof tripApp.saveBackup === "function") {
    tripApp.saveBackup(json, reason);
    return;
  }
  try {
    localStorage.setItem(BACKUP_KEY, JSON.stringify({ reason, savedAt: Date.now(), stateJson: json }));
    window.dispatchEvent(new Event("trip-backup-saved"));
  } catch {
    /* ignore */
  }
}

function deviceLabel() {
  const ua = navigator.userAgent || "";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "瀏覽器";
}

function pickUser(user) {
  return {
    uid: user.uid,
    displayName: user.displayName || "",
    email: user.email || "",
    photoURL: user.photoURL || ""
  };
}

function describeError(err) {
  const code = (err && err.code) || "";
  const messages = {
    "auth/unauthorized-domain":
      "這個網址尚未加入 Firebase 授權網域：請到 Firebase Console → Authentication → 設定 → 授權網域，加入目前網站的網域。",
    "auth/operation-not-allowed": "Firebase 尚未啟用 Google 登入：請到 Authentication → 登入方式啟用 Google。",
    "auth/network-request-failed": "網路連線失敗，請確認連線後再試。",
    "auth/popup-closed-by-user": "已取消登入。",
    "auth/invalid-api-key": "firebase-config.js 的 apiKey 不正確。",
    "permission-denied": "Firestore 拒絕存取：請確認已發布 firestore.rules 的安全規則。",
    unavailable:
      "連不到雲端資料庫。若網路正常，最常見的原因是 Firebase 專案還沒建立 Firestore 資料庫（Firebase Console → Build → Firestore Database → 建立資料庫）。",
    "not-found": "Firebase 專案裡找不到 Firestore 資料庫：請到 Firebase Console → Build → Firestore Database 建立（名稱維持預設）。",
    "failed-precondition": "Firestore 資料庫無法使用：請確認建立的是 Firestore「原生模式」資料庫。",
    "deadline-exceeded": "雲端資料庫回應逾時，網路可能不穩，稍後會自動重試。",
    "probe-timeout":
      "雲端資料庫一直沒有回應。常見原因是網路不穩，或 iPhone 在背景中斷了連線。可以按「重新連線」，或把 App 完全關掉再打開。"
  };
  return messages[code] || `${code || "未知錯誤"}${err && err.message ? `：${err.message}` : ""}`;
}

async function main() {
  if (!tripApp) return;

  if (!isConfigured(window.FIREBASE_CONFIG)) {
    setStatus("disabled");
    return;
  }
  const config = resolveConfig(window.FIREBASE_CONFIG);
  const sameOriginAuth = config.authDomain === location.hostname;

  setStatus("loading");

  let appMod;
  let authMod;
  let fs;
  try {
    [appMod, authMod, fs] = await Promise.all([
      import(`${SDK_BASE}/firebase-app.js`),
      import(`${SDK_BASE}/firebase-auth.js`),
      import(`${SDK_BASE}/firebase-firestore.js`)
    ]);
  } catch (err) {
    console.warn("Firebase SDK failed to load:", err);
    setStatus("unavailable", { message: "雲端模組無法載入，可能是目前離線。" });
    return;
  }

  const app = appMod.initializeApp(config);

  const auth = authMod.initializeAuth(app, {
    persistence: [authMod.indexedDBLocalPersistence, authMod.browserLocalPersistence],
    popupRedirectResolver: authMod.browserPopupRedirectResolver
  });

  let forceLongPolling = false;
  try {
    forceLongPolling = localStorage.getItem(LONG_POLL_KEY) === "1";
  } catch {
    /* ignore */
  }
  const transport = forceLongPolling ? { experimentalForceLongPolling: true } : {};

  // Each tab / home-screen app keeps its own connection and an in-memory cache.
  // The shared multi-tab IndexedDB cache let one tab own the connection for all
  // of them; when iOS froze that tab in the background, every other one waited
  // forever on "connecting". Offline safety does not depend on Firestore's cache:
  // app.js keeps everything in localStorage, and reconcile() uploads edits made
  // offline (or while the app was closed) on the next connection.
  let db;
  try {
    db = fs.initializeFirestore(app, { ...transport, localCache: fs.memoryLocalCache() });
  } catch (err) {
    console.warn("Firestore memory cache option unavailable, using defaults:", err);
    db = forceLongPolling ? fs.initializeFirestore(app, transport) : fs.getFirestore(app);
  }

  let docRef = null;
  let currentUid = null;
  let activeTripId = (tripApp.getActiveTripId && tripApp.getActiveTripId()) || DEFAULT_TRIP_ID;
  let unsubscribe = null;
  let tripListUnsub = null;
  let reconciled = false;
  let remoteUnreadable = false; // the last cloud copy could not be opened by this version
  let pushTimer = null;
  let pendingState = null;
  let pendingTripId = null;
  let pendingSummary = null;
  let stallTimer = null;
  let probeMisses = 0; // probes in a row that got no answer at all

  // Waiting on the server ("connecting" / "syncing"): if it stays silent,
  // probe it once so the sheet can say what is wrong instead of spinning.
  function setWaiting(next) {
    if (!navigator.onLine) {
      clearTimeout(stallTimer);
      stallTimer = null;
      setStatus("offline");
      return;
    }
    if (status.status !== "stalled") setStatus(next);
    if (!stallTimer) stallTimer = setTimeout(probeServer, STALL_MS);
  }

  function setSettled(next, extra) {
    clearTimeout(stallTimer);
    stallTimer = null;
    if (next === "synced") probeMisses = 0;
    setStatus(next, extra);
  }

  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(Object.assign(new Error("probe timed out"), { code: "probe-timeout" })), ms)
      )
    ]);
  }

  // The SDK only reports "unavailable" when it cannot reach the backend, which
  // hides the real cause. Ask the REST API the same question: its answer says
  // whether the database exists, the API is enabled, or the network is the problem.
  async function diagnose(err) {
    const user = auth.currentUser;
    if (!user || !docRef) return describeError(err);
    const url =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}` +
      `/databases/(default)/documents/${docRef.path}`;
    let res;
    let body = {};
    try {
      const token = await user.getIdToken();
      res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      body = await res.json().catch(() => ({}));
    } catch (fetchErr) {
      console.warn("Firestore REST diagnosis failed:", fetchErr);
      return (
        "這台裝置連不到 Firestore 伺服器（firestore.googleapis.com）。" +
        "常見原因：VPN、廣告／內容阻擋器、iCloud 私密轉送、DNS 過濾或公司／學校網路擋住了 Google 的服務。" +
        "請先關掉這些再按「重新連線」，或換一個網路（例如改用行動數據）試試。"
      );
    }
    const e = body.error || {};
    const text = String(e.message || "");
    const reasons = (e.details || []).map((d) => d && d.reason).filter(Boolean);
    console.info("Firestore REST diagnosis:", res.status, e.status || "OK", text);

    if (res.ok || (res.status === 404 && !/database/i.test(text))) {
      // The database answers; only the SDK's streaming connection is blocked.
      if (!forceLongPolling) {
        try {
          localStorage.setItem(LONG_POLL_KEY, "1");
        } catch {
          /* ignore */
        }
        return (
          "雲端資料庫本身正常，但這個網路擋住了即時同步用的連線（常見於 VPN、內容阻擋器或部分電信／公司網路）。" +
          "已改成相容連線模式：請按「重新連線」，頁面會重新載入後再試。"
        );
      }
      return "雲端資料庫本身正常，但即使用相容連線模式還是連不上。請換個網路，或關掉 VPN／內容阻擋器後再試。";
    }
    if (res.status === 404) {
      return (
        `Firebase 專案「${config.projectId}」裡沒有名稱為 (default) 的 Firestore 資料庫。` +
        "請到 Firebase Console → Build → Firestore Database → 建立資料庫（資料庫 ID 維持預設的 (default)，地區選 asia-northeast1，以正式版模式開始），" +
        "建立後到「規則」分頁貼上 firestore.rules 並發布。若你建的資料庫 ID 不是 (default)，請刪掉重建或另建一個 (default)。"
      );
    }
    if (reasons.includes("SERVICE_DISABLED") || /has not been used|is disabled/i.test(text)) {
      return (
        `專案「${config.projectId}」尚未啟用 Cloud Firestore API。` +
        "請到 Firebase Console → Build → Firestore Database 建立資料庫（會自動啟用），或到 Google Cloud Console 啟用 Cloud Firestore API，等幾分鐘再按「重新連線」。"
      );
    }
    if (reasons.some((r) => /^API_KEY_/.test(r))) {
      return "firebase-config.js 的 API 金鑰在 Google Cloud Console 設了限制，擋住了 Firestore：請到 API 和服務 → 憑證，允許這把金鑰使用 Cloud Firestore API 與目前的網域。";
    }
    if (res.status === 403) {
      return "Firestore 拒絕存取：請到 Firebase Console → Firestore Database → 規則，貼上本專案 firestore.rules 的內容並按「發布」。";
    }
    if (res.status === 400 && /datastore mode|Datastore Mode/i.test(text)) {
      return "這個專案的資料庫是 Datastore 模式，App 需要 Firestore「原生模式」：請另建一個原生模式的 (default) 資料庫。";
    }
    return `${describeError(err)}（伺服器回應 ${res.status}${text ? `：${text}` : ""}）`;
  }

  async function probeServer() {
    stallTimer = null;
    if (!docRef || status.status === "synced") return;
    const ref = docRef;
    try {
      await withTimeout(fs.getDocFromServer(ref), PROBE_TIMEOUT_MS);
      probeMisses = 0;
      // The server answers; the listener just has not caught up yet. Restart it.
      if (ref !== docRef || status.status === "synced") return;
      await restartNetwork();
      if (ref === docRef && status.status !== "synced") stallTimer = setTimeout(probeServer, STALL_MS);
    } catch (err) {
      if (ref !== docRef || status.status === "synced") return;
      const code = (err && err.code) || "";
      console.warn("Firestore server probe failed:", err);
      if (code === "probe-timeout" && probeMisses === 0) {
        // First silence: quietly rebuild the connection once before bothering the user.
        probeMisses = 1;
        await restartNetwork();
        stallTimer = setTimeout(probeServer, STALL_MS);
        return;
      }
      probeMisses += 1;
      // Still nothing: ask the REST API why, so the sheet can name the real cause.
      const message = code === "permission-denied" ? describeError(err) : await diagnose(err);
      if (ref !== docRef || status.status === "synced") return;
      setStatus(code === "permission-denied" ? "error" : "stalled", { message });
      stallTimer = setTimeout(probeServer, STALL_MS * 2);
    }
  }

  async function restartNetwork() {
    try {
      await fs.disableNetwork(db);
      await fs.enableNetwork(db);
    } catch (err) {
      console.warn("Network restart failed:", err);
    }
  }

  async function reconnect() {
    if (!docRef) return;
    let wantLongPolling = forceLongPolling;
    try {
      wantLongPolling = localStorage.getItem(LONG_POLL_KEY) === "1";
    } catch {
      /* ignore */
    }
    // The transport is fixed when Firestore starts, so switching needs a reload.
    if (wantLongPolling !== forceLongPolling) {
      location.reload();
      return;
    }
    setStatus(navigator.onLine ? "connecting" : "offline", { message: "" });
    probeMisses = 0;
    await restartNetwork();
    clearTimeout(stallTimer);
    stallTimer = null;
    setWaiting("connecting");
  }

  // Day photos: one document per day under users/{uid}/photos, kept apart
  // from the trip document so photos never push it past Firestore's 1 MiB cap.
  // Legacy tokyo-2027 photos stay at day-{N}; other trips use {tripId}--day-{N}.
  let photosUnsub = null;
  let photosUid = null;

  function photoDocId(dayId, tripId = activeTripId) {
    const isHero = String(dayId) === "hero";
    const isDefault = !tripId || tripId === DEFAULT_TRIP_ID;
    if (isHero) return isDefault ? "hero" : `${tripId}--hero`;
    return isDefault ? `day-${dayId}` : `${tripId}--day-${dayId}`;
  }

  function parsePhotoDoc(docSnap) {
    const id = docSnap.id || "";
    const explicitTrip = docSnap.get("tripId");
    const explicitDay = docSnap.get("dayId");
    if (explicitTrip && explicitDay !== undefined && explicitDay !== null) {
      return { tripId: String(explicitTrip), dayId: String(explicitDay) };
    }
    if (id === "hero") return { tripId: DEFAULT_TRIP_ID, dayId: "hero" };
    if (id.endsWith("--hero")) return { tripId: id.slice(0, -6), dayId: "hero" };
    const sep = id.indexOf("--day-");
    if (sep > 0) {
      return { tripId: id.slice(0, sep), dayId: String(explicitDay ?? id.slice(sep + 6)) };
    }
    return { tripId: DEFAULT_TRIP_ID, dayId: String(explicitDay ?? id.replace(/^day-/, "")) };
  }

  function photoRef(uid, dayId, tripId = activeTripId) {
    return fs.doc(db, "users", uid, "photos", photoDocId(dayId, tripId));
  }

  function pushPhoto(dayId, dataUrl, tripId = activeTripId) {
    const uid = photosUid;
    if (!uid) return Promise.resolve();
    const targetTrip = tripId || DEFAULT_TRIP_ID;
    const isHero = String(dayId) === "hero";
    const ref = photoRef(uid, dayId, targetTrip);
    const write = dataUrl
      ? fs.setDoc(ref, {
          dayId: isHero ? "hero" : Number(dayId),
          tripId: targetTrip,
          dataUrl,
          updatedAt: fs.serverTimestamp(),
          device: deviceLabel()
        })
      : fs.deleteDoc(ref);
    return write.catch((err) => {
      console.warn("Photo sync failed:", err);
      tripApp.toast("照片已存在這台裝置，但上傳雲端失敗");
    });
  }

  function listenPhotos(uid) {
    photosUid = uid;
    let first = true;
    photosUnsub = fs.onSnapshot(
      fs.collection(db, "users", uid, "photos"),
      (snap) => {
        if (uid !== photosUid) return;
        if (first) {
          if (snap.metadata.fromCache) return;
          first = false;
          // Photos added on this device before signing in go up once.
          const remoteIds = new Set(snap.docs.map((d) => d.id));
          const localTrips = tripApp.getLocalTripsForUpload ? tripApp.getLocalTripsForUpload() : [{ id: activeTripId }];
          const seenTripIds = new Set(localTrips.map((t) => t.id));
          seenTripIds.add(activeTripId);
          seenTripIds.forEach((tid) => {
            const local = tripApp.getCustomPhotos ? tripApp.getCustomPhotos(tid) : {};
            Object.entries(local).forEach(([dayId, dataUrl]) => {
              if (!remoteIds.has(photoDocId(dayId, tid))) pushPhoto(dayId, dataUrl, tid);
            });
          });
          snap.docs.forEach((d) => {
            const { tripId, dayId } = parsePhotoDoc(d);
            tripApp.applyRemotePhoto(dayId, d.get("dataUrl"), tripId);
          });
          return;
        }
        snap.docChanges().forEach((change) => {
          if (change.doc.metadata.hasPendingWrites) return;
          const { tripId, dayId } = parsePhotoDoc(change.doc);
          tripApp.applyRemotePhoto(dayId, change.type === "removed" ? null : change.doc.get("dataUrl"), tripId);
        });
      },
      (err) => console.warn("Photo listener error:", err)
    );
  }

  // Personal settings (the API keys for 發票辨識: geminiKey, openaiKey, scanProvider) live in their own document,
  // users/{uid}/private/settings: never in the trip document, share links or backups.
  let settingsUnsub = null;
  let settingsUid = null;

  function settingsRef(uid) {
    return fs.doc(db, "users", uid, "private", "settings");
  }

  // Writes only the fields given
  function saveScanSettings(changes) {
    const uid = settingsUid;
    if (!uid) return Promise.resolve(false);
    return fs
      .setDoc(settingsRef(uid), { ...changes, updatedAt: fs.serverTimestamp() }, { merge: true })
      .then(() => true)
      .catch((err) => {
        console.warn("Settings write failed:", err);
        return false;
      });
  }

  function listenSettings(uid) {
    settingsUid = uid;
    let first = true;
    settingsUnsub = fs.onSnapshot(
      settingsRef(uid),
      (snap) => {
        if (uid !== settingsUid || snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
        const settings = {};
        ["geminiKey", "openaiKey", "scanProvider"].forEach((field) => {
          settings[field] = (snap.exists() && snap.get(field)) || "";
        });
        if (first) {
          first = false;
          // Keys set on this device before signing in go up once
          const local = tripApp.getScanSettings ? tripApp.getScanSettings() : {};
          const missing = Object.entries(local).filter(([field, value]) => value && !settings[field]);
          if (missing.some(([field]) => field !== "scanProvider")) {
            const changes = Object.fromEntries(missing);
            Object.assign(settings, changes);
            saveScanSettings(changes);
          }
        }
        if (tripApp.applyRemoteScanSettings) tripApp.applyRemoteScanSettings(settings);
      },
      (err) => console.warn("Settings listener error:", err)
    );
  }

  function buildTripPayload(json, summary, tripId = activeTripId) {
    const s = summary || (tripApp.getTripSummary ? tripApp.getTripSummary(tripId) : null) || {};
    return {
      stateJson: json,
      title: String(s.title || ""),
      brand: String(s.brand || ""),
      brandIcon: String(s.brandIcon || "dot"),
      landmark: String(s.landmark || "tokyo-tower"),
      hideLandmark: Boolean(s.hideLandmark),
      city: String(s.city || ""),
      dateRange: String(s.dateRange || ""),
      daysCount: Number(s.daysCount) || 0,
      updatedAt: fs.serverTimestamp(),
      device: deviceLabel(),
      schema: 1
    };
  }

  function extractTripSummary(docSnap) {
    const updated = docSnap.get("updatedAt");
    const updatedAt = updated && typeof updated.toMillis === "function" ? updated.toMillis() : Date.now();
    let title = docSnap.get("title") || "";
    let brand = docSnap.get("brand") || "";
    let brandIcon = docSnap.get("brandIcon") || "dot";
    let landmark = docSnap.get("landmark") || "tokyo-tower";
    let hideLandmark = Boolean(docSnap.get("hideLandmark"));
    let city = docSnap.get("city") || "";
    let dateRange = docSnap.get("dateRange") || "";
    let daysCount = Number(docSnap.get("daysCount")) || 0;
    if (!title) {
      try {
        const parsed = JSON.parse(docSnap.get("stateJson") || "null");
        if (parsed && typeof parsed === "object") {
          const meta = parsed.meta || {};
          title = String(meta.title || meta.brand || "");
          brand = String(meta.brand || title);
          brandIcon = String(meta.brandIcon || "dot");
          landmark = String(meta.landmark || "tokyo-tower");
          hideLandmark = Boolean(meta.hideLandmark);
          city = String(meta.city || "");
          dateRange = String(meta.dateRange || "");
          daysCount = Array.isArray(parsed.days) ? parsed.days.length : 0;
        }
      } catch {
        /* ignore malformed legacy stateJson */
      }
    }
    return {
      id: docSnap.id,
      title: title || "我的旅程",
      brand: brand || title || "我的旅程",
      brandIcon,
      landmark,
      hideLandmark,
      city,
      dateRange,
      daysCount,
      updatedAt
    };
  }

  function listenTripList(uid) {
    let uploadedOffline = false;
    tripListUnsub = fs.onSnapshot(
      fs.collection(db, "users", uid, "trips"),
      (snap) => {
        if (uid !== currentUid) return;
        const remoteIds = new Set(snap.docs.map((d) => d.id));
        if (!uploadedOffline && !snap.metadata.fromCache) {
          uploadedOffline = true;
          const locals = tripApp.getLocalTripsForUpload ? tripApp.getLocalTripsForUpload() : [];
          locals.forEach((item) => {
            if (!item || !item.id || item.id === activeTripId || remoteIds.has(item.id)) return;
            const ref = fs.doc(db, "users", uid, "trips", item.id);
            fs.setDoc(ref, buildTripPayload(item.stateJson, item.summary, item.id)).catch((err) => {
              console.warn("Uploading offline trip failed:", item.id, err);
            });
          });
        }
        const entries = snap.docs.map(extractTripSummary);
        if (tripApp.applyRemoteTripList) tripApp.applyRemoteTripList(entries);
      },
      (err) => console.warn("Trip list listener error:", err)
    );
  }

  function stopListening() {
    if (settingsUnsub) settingsUnsub();
    settingsUnsub = null;
    settingsUid = null;
    if (photosUnsub) photosUnsub();
    photosUnsub = null;
    photosUid = null;
    if (tripListUnsub) tripListUnsub();
    tripListUnsub = null;
    if (unsubscribe) unsubscribe();
    unsubscribe = null;
    docRef = null;
    currentUid = null;
    reconciled = false;
    clearTimeout(pushTimer);
    pushTimer = null;
    pendingState = null;
    pendingTripId = null;
    pendingSummary = null;
    clearTimeout(stallTimer);
    stallTimer = null;
  }

  function writeRemote(json, targetRef = docRef, summary = null, tripId = activeTripId) {
    if (!targetRef) return Promise.resolve();
    return fs
      .setDoc(targetRef, buildTripPayload(json, summary, tripId))
      .catch((err) => {
        console.warn("Cloud write failed:", err);
        setStatus("error", { message: describeError(err) });
      });
  }

  function flush() {
    clearTimeout(pushTimer);
    pushTimer = null;
    if (!pendingState || !currentUid) return;
    const targetTripId = pendingTripId || activeTripId;
    const targetRef = targetTripId === activeTripId && docRef
      ? docRef
      : fs.doc(db, "users", currentUid, "trips", targetTripId);
    const json = JSON.stringify(pendingState);
    const summary = pendingSummary;
    pendingState = null;
    pendingTripId = null;
    pendingSummary = null;
    writeRemote(json, targetRef, summary, targetTripId);
  }

  function push(state, tripId = activeTripId, summary = null) {
    if (!docRef || !reconciled) return;
    pendingState = state;
    pendingTripId = tripId || activeTripId;
    pendingSummary = summary;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(flush, PUSH_DELAY_MS);
    setWaiting("syncing");
  }

  // false: the cloud copy cannot be opened. Syncing this trip then stops (reconciled stays
  // false), so an edit made here is not uploaded over it.
  function applyRemote(json) {
    remoteUnreadable = !tripApp.applyRemoteState(json);
    if (remoteUnreadable) return false;
    // Migrations in the app may add fields; write the upgraded copy back once.
    const after = JSON.stringify(tripApp.getState());
    if (after !== json) push(tripApp.getState(), activeTripId);
    return true;
  }

  // First snapshot after sign-in or trip switch: decide whether this device or the cloud wins.
  function reconcile(snap, uid, tripId) {
    const localJson = JSON.stringify(tripApp.getState());
    const localHash = fingerprint(localJson);
    const meta = readMeta(tripId);
    const syncedBefore = meta.uid === uid && Boolean(meta.hash);
    // A device without any trip yet has nothing to upload and nothing to compare
    const empty = tripApp.isPlaceholder();

    if (!snap.exists()) {
      // Never trust "missing" from the offline cache: the server may have it.
      if (snap.metadata.fromCache) return false;
      if (empty) return true;
      writeRemote(localJson, docRef, null, tripId);
      if (tripId === DEFAULT_TRIP_ID) tripApp.toast("已將這台裝置的資料上傳到雲端");
      return true;
    }

    // A cached copy is only trusted on a device that has synced this trip before.
    if (snap.metadata.fromCache && !syncedBefore) return false;

    const remoteJson = snap.get("stateJson") || "";
    const remoteHash = fingerprint(remoteJson);

    if (empty) return applyRemote(remoteJson);

    if (remoteHash === localHash) {
      writeMeta(uid, remoteHash, tripId);
      return true;
    }

    if (syncedBefore && meta.hash === localHash) {
      // Nothing changed here since the last sync: take the cloud copy.
      return applyRemote(remoteJson);
    }

    if (syncedBefore && meta.hash === remoteHash) {
      // Only this device changed (e.g. edits while the SDK could not load).
      writeRemote(localJson, docRef, null, tripId);
      return true;
    }

    // Both sides changed: no question, the newer copy wins and the other is kept as a backup.
    const updated = snap.get("updatedAt");
    const remoteAt = updated && updated.toMillis ? updated.toMillis() : 0;
    let localAt = 0;
    try {
      localAt = Number(localStorage.getItem(EDITED_AT_KEY)) || 0;
    } catch {
      /* ignore */
    }
    if (localAt > remoteAt) {
      backupState(remoteJson, "cloud-overwritten");
      writeRemote(localJson, docRef, null, tripId);
      tripApp.toast("已用這台裝置較新的資料更新雲端（舊資料可用「還原備份」找回）");
    } else {
      backupState(localJson, "replaced-by-cloud");
      if (!applyRemote(remoteJson)) return false;
      tripApp.toast("已載入雲端較新的資料（這台原本的資料可用「還原備份」找回）");
    }
    return true;
  }

  function listenActiveTripDoc(uid, tripId, options = {}) {
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    activeTripId = tripId || DEFAULT_TRIP_ID;
    docRef = fs.doc(db, "users", uid, "trips", activeTripId);
    reconciled = Boolean(options.preReconciled);
    const targetRef = docRef;
    const targetTripId = activeTripId;

    unsubscribe = fs.onSnapshot(
      targetRef,
      { includeMetadataChanges: true },
      (snap) => {
        if (uid !== currentUid || targetRef !== docRef) return;

        remoteUnreadable = false;
        if (!reconciled) {
          reconciled = reconcile(snap, uid, targetTripId);
        } else if (snap.exists() && !snap.metadata.hasPendingWrites && !pushTimer) {
          // A change from another device (or our own write coming back).
          const remoteJson = snap.get("stateJson") || "";
          if (remoteJson && remoteJson !== JSON.stringify(tripApp.getState())) {
            reconciled = applyRemote(remoteJson);
          }
        }
        if (!reconciled) {
          if (remoteUnreadable) setSettled("error", { message: UNREADABLE_MESSAGE });
          else setWaiting("connecting");
          return;
        }

        if (snap.metadata.hasPendingWrites || pushTimer) {
          setWaiting("syncing");
        } else if (snap.metadata.fromCache) {
          setWaiting("connecting");
        } else {
          if (snap.exists()) writeMeta(uid, fingerprint(snap.get("stateJson") || ""), targetTripId);
          setSettled("synced", { lastSyncedAt: Date.now(), message: "" });
        }
      },
      (err) => {
        console.warn("Cloud listener error:", err);
        setSettled("error", { message: describeError(err) });
      }
    );
  }

  function listen(user) {
    currentUid = user.uid;
    const uid = user.uid;
    const initialTripId = (tripApp.getActiveTripId && tripApp.getActiveTripId()) || DEFAULT_TRIP_ID;
    listenPhotos(uid);
    listenSettings(uid);
    listenTripList(uid);
    listenActiveTripDoc(uid, initialTripId);
  }

  function switchTrip(nextTripId) {
    flush();
    activeTripId = nextTripId || DEFAULT_TRIP_ID;
    if (!currentUid) return;
    setWaiting("connecting");
    listenActiveTripDoc(currentUid, activeTripId);
  }

  function createOrSwitchTrip(newTripId, newState, summary = null) {
    flush();
    activeTripId = newTripId || DEFAULT_TRIP_ID;
    if (!currentUid) return;
    const nextRef = fs.doc(db, "users", currentUid, "trips", activeTripId);
    const json = JSON.stringify(newState);
    setWaiting("syncing");
    writeRemote(json, nextRef, summary, activeTripId);
    listenActiveTripDoc(currentUid, activeTripId, { preReconciled: true });
  }

  function saveTripDoc(tripId, tripState, summary = null) {
    if (!currentUid || !tripId || !tripState) return Promise.resolve();
    const ref = fs.doc(db, "users", currentUid, "trips", tripId);
    return writeRemote(JSON.stringify(tripState), ref, summary, tripId);
  }

  async function loadTripDoc(tripId) {
    if (!currentUid || !tripId) return null;
    const ref = fs.doc(db, "users", currentUid, "trips", tripId);
    try {
      const snap = await withTimeout(fs.getDocFromServer(ref), PROBE_TIMEOUT_MS);
      if (snap && snap.exists()) return snap.get("stateJson") || null;
    } catch {
      try {
        const snap = await fs.getDoc(ref);
        if (snap && snap.exists()) return snap.get("stateJson") || null;
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  async function deleteTripDoc(tripId) {
    if (!currentUid || !tripId) return;
    const ref = fs.doc(db, "users", currentUid, "trips", tripId);
    try {
      await fs.deleteDoc(ref);
    } catch (err) {
      console.warn("Deleting remote trip failed:", tripId, err);
    }
  }

  async function signIn() {
    const provider = new authMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    // Home-screen apps cannot open popups reliably; a same-origin redirect works.
    if (sameOriginAuth && isStandalone()) {
      await authMod.signInWithRedirect(auth, provider);
      return;
    }
    try {
      await authMod.signInWithPopup(auth, provider);
    } catch (err) {
      const code = err && err.code;
      if (
        code === "auth/popup-blocked" ||
        code === "auth/operation-not-supported-in-this-environment" ||
        code === "auth/web-storage-unsupported"
      ) {
        await authMod.signInWithRedirect(auth, provider);
        return;
      }
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
      setStatus("error", { message: describeError(err) });
      tripApp.toast("Google 登入失敗");
    }
  }

  async function signOut() {
    clearTimeout(pushTimer);
    if (pendingState) flush();
    stopListening();
    await authMod.signOut(auth);
    tripApp.toast("已登出，資料仍保留在這台裝置");
  }

  function makeShareId() {
    const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
    const bytes = new Uint8Array(10);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  }

  async function publishShare({ stateJson, ownerName = "", includeBudget = false, existingShareId = "" }) {
    const user = auth.currentUser;
    if (!user) {
      throw Object.assign(new Error("not signed in"), { code: "auth-required" });
    }
    const shareId = /^[a-z0-9_-]{6,32}$/i.test(existingShareId) ? existingShareId : makeShareId();
    const ref = fs.doc(db, "shares", shareId);
    try {
      await withTimeout(
        fs.setDoc(ref, {
          ownerUid: user.uid,
          ownerName: String(ownerName || user.displayName || "").trim().slice(0, 24),
          includeBudget: Boolean(includeBudget),
          stateJson: String(stateJson || ""),
          updatedAt: fs.serverTimestamp(),
          schema: 1
        }),
        PROBE_TIMEOUT_MS
      );
      return { shareId, updatedAt: Date.now() };
    } catch (err) {
      const code = (err && err.code) || "";
      if (code === "permission-denied") {
        throw Object.assign(new Error("shares rule missing"), { code: "share-rules-needed" });
      }
      throw err;
    }
  }

  async function revokeShare(shareId) {
    const user = auth.currentUser;
    if (!user || !shareId) return false;
    const ref = fs.doc(db, "shares", shareId);
    await withTimeout(fs.deleteDoc(ref), PROBE_TIMEOUT_MS);
    return true;
  }

  async function loadShare(shareId) {
    if (!/^[a-z0-9_-]{6,32}$/i.test(shareId || "")) return null;
    const ref = fs.doc(db, "shares", shareId);
    let snap;
    try {
      snap = await withTimeout(fs.getDocFromServer(ref), PROBE_TIMEOUT_MS);
    } catch (err) {
      const code = (err && err.code) || "";
      if (code === "permission-denied") {
        throw Object.assign(new Error("shares rule missing"), { code: "share-rules-needed" });
      }
      // Fall back to cached/default read if server timed out or offline
      snap = await fs.getDoc(ref);
    }
    if (!snap || !snap.exists()) return null;
    return shareData(shareId, snap);
  }

  function shareData(shareId, snap) {
    const updated = snap.get("updatedAt");
    return {
      shareId,
      ownerUid: snap.get("ownerUid") || "",
      ownerName: snap.get("ownerName") || "",
      includeBudget: Boolean(snap.get("includeBudget")),
      stateJson: snap.get("stateJson") || "",
      updatedAt: updated && typeof updated.toMillis === "function" ? updated.toMillis() : null
    };
  }

  // Live copy of a share, so a companion sees the owner's edits without reloading.
  function watchShare(shareId, onChange) {
    if (!/^[a-z0-9_-]{6,32}$/i.test(shareId || "")) return () => {};
    const ref = fs.doc(db, "shares", shareId);
    return fs.onSnapshot(
      ref,
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        onChange(snap.exists() ? shareData(shareId, snap) : null);
      },
      (err) => console.warn("Share listener error:", err)
    );
  }

  // ---------- Follow mode: a companion's own ticks on a followed share ----------
  //   users/{uid}/follows/{shareId}  →  { progressJson, updatedAt, schema }
  let followUnsub = null;
  let followRef = null;
  let followTimer = null;
  let followPending = null;

  function stopFollow() {
    if (followUnsub) followUnsub();
    followUnsub = null;
    clearTimeout(followTimer);
    if (followPending && followRef) writeFollow();
    followRef = null;
    followTimer = null;
    followPending = null;
  }

  function writeFollow() {
    if (!followRef || !followPending) return;
    const progressJson = JSON.stringify(followPending);
    followPending = null;
    fs.setDoc(followRef, { progressJson, updatedAt: fs.serverTimestamp(), schema: 1 }).catch((err) => {
      console.warn("Saving ticks failed:", err);
    });
  }

  function pushFollow(shareId, progress) {
    const user = auth.currentUser;
    if (!user || !followRef || followRef.id !== shareId) return;
    followPending = progress;
    clearTimeout(followTimer);
    followTimer = setTimeout(() => {
      followTimer = null;
      writeFollow();
    }, PUSH_DELAY_MS);
  }

  function listenFollow(user, shareId) {
    stopFollow();
    if (!user || !/^[a-z0-9_-]{6,32}$/i.test(shareId || "")) return;
    followRef = fs.doc(db, "users", user.uid, "follows", shareId);
    const ref = followRef;
    followUnsub = fs.onSnapshot(
      ref,
      { includeMetadataChanges: true },
      (snap) => {
        if (ref !== followRef || snap.metadata.hasPendingWrites || followTimer) return;
        let progress = null;
        if (snap.exists()) {
          try {
            progress = JSON.parse(snap.get("progressJson") || "null");
          } catch {
            progress = null;
          }
        }
        // A cached "no doc yet" is not an answer; wait for the server before merging.
        if (!snap.exists() && snap.metadata.fromCache) return;
        tripApp.applyFollowProgress(progress);
      },
      (err) => console.warn("Follow listener error:", err)
    );
  }

  function resumePersonalSync() {
    if (tripApp.isShareView && tripApp.isShareView()) return;
    stopFollow();
    if (tripApp.onFollowAuth) tripApp.onFollowAuth(null);
    const user = auth.currentUser;
    if (!user) {
      setStatus("signed-out", { user: null, lastSyncedAt: null });
      return;
    }
    if (docRef && currentUid === user.uid) return;
    const meta = readMeta();
    setStatus("connecting", {
      user: pickUser(user),
      message: "",
      lastSyncedAt: meta.uid === user.uid && meta.at ? meta.at : null
    });
    listen(user);
  }

  window.TripCloud = {
    signIn,
    signOut,
    push,
    flushNow: flush,
    switchTrip,
    createOrSwitchTrip,
    saveTripDoc,
    loadTripDoc,
    deleteTripDoc,
    pushPhoto,
    saveScanSettings,
    isSettingsSynced: () => Boolean(settingsUid),
    reconnect,
    publishShare,
    revokeShare,
    loadShare,
    watchShare,
    pushFollow,
    stopFollow,
    resumePersonalSync,
    isSignedIn: () => Boolean(auth.currentUser)
  };

  window.addEventListener("online", () => {
    if (docRef && status.status === "offline") setWaiting(pushTimer || pendingState ? "syncing" : "connecting");
  });
  window.addEventListener("offline", () => {
    if (docRef) setSettled("offline");
  });

  // iOS often drops the connection while the app sits in the background; when it
  // comes back without being in sync, rebuild the connection instead of waiting.
  let resumeTimer = null;
  function onResume() {
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (document.visibilityState !== "visible" || !docRef || !navigator.onLine) return;
      if (["connecting", "syncing", "stalled", "error"].includes(status.status)) reconnect();
    }, 1500);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") onResume();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) onResume();
  });

  authMod.getRedirectResult(auth).catch((err) => {
    setStatus("error", { message: describeError(err) });
  });

  authMod.onAuthStateChanged(auth, (user) => {
    stopListening();
    stopFollow();
    const followId = tripApp.getFollowShareId ? tripApp.getFollowShareId() : "";
    if (followId && tripApp.onFollowAuth) tripApp.onFollowAuth(user ? pickUser(user) : null);
    if (!user) {
      setStatus("signed-out", { user: null, lastSyncedAt: null });
      return;
    }
    const meta = readMeta();
    // While viewing someone else's read-only shared link, keep personal sync
    // paused so local/cloud personal data is never mixed with the shared trip.
    if (tripApp.isShareView && tripApp.isShareView()) {
      setStatus("signed-out", { user: pickUser(user), lastSyncedAt: meta.uid === user.uid && meta.at ? meta.at : null });
      // Following someone's trip: sync only this viewer's own ticks for it.
      if (followId) listenFollow(user, followId);
      return;
    }
    setStatus("connecting", {
      user: pickUser(user),
      message: "",
      lastSyncedAt: meta.uid === user.uid && meta.at ? meta.at : null
    });
    listen(user);
  });

  if (typeof tripApp.onCloudReady === "function") {
    tripApp.onCloudReady();
  }
}

main().catch((err) => {
  console.warn("Cloud sync failed to start:", err);
  setStatus("error", { message: describeError(err) });
});
