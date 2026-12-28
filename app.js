/* ==========================================================================
   Tokyo 8 Days — Interactive Application Logic
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEY = "trip2japan_state_v6";
  const THEME_KEY = "trip2japan_theme_v1";
  const SHARE_META_KEY = "trip2japan_share_meta_v1";
  const BACKUP_KEY = "trip2japan_state_backup_v1"; // older single-backup slot, read once and folded in
  const BACKUPS_KEY = "trip2japan_state_backups_v2"; // newest first, at most MAX_BACKUPS
  const MAX_BACKUPS = 3;

  function readBackups() {
    let list = [];
    try {
      const raw = JSON.parse(localStorage.getItem(BACKUPS_KEY));
      if (Array.isArray(raw)) list = raw;
    } catch {
      /* ignore */
    }
    try {
      const old = JSON.parse(localStorage.getItem(BACKUP_KEY));
      if (old && typeof old.stateJson === "string") {
        list.push(old);
        list.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
        list = list.slice(0, MAX_BACKUPS);
        localStorage.setItem(BACKUPS_KEY, JSON.stringify(list));
        localStorage.removeItem(BACKUP_KEY);
      }
    } catch {
      /* ignore */
    }
    return list.filter((b) => b && typeof b.stateJson === "string");
  }

  function pushBackup(stateJson, reason) {
    if (typeof stateJson !== "string" || !stateJson) return;
    let list = readBackups().filter((b) => b.stateJson !== stateJson);
    list.unshift({ reason, savedAt: Date.now(), stateJson });
    list = list.slice(0, MAX_BACKUPS);
    // If storage is full, drop the oldest copies until it fits
    while (list.length) {
      try {
        localStorage.setItem(BACKUPS_KEY, JSON.stringify(list));
        break;
      } catch {
        list.pop();
      }
    }
    window.dispatchEvent(new Event("trip-backup-saved"));
  }

  // A save this version cannot open is kept as it is, before anything else takes its place.
  let unreadableFound = false; // one was just kept, and the user has not been told yet
  function keepUnreadable(raw) {
    if (!raw || readBackups().some((b) => b.reason === "unreadable" && b.stateJson === raw)) return;
    pushBackup(raw, "unreadable");
    unreadableFound = true;
  }

  // A companion who opened a cloud share link keeps following it (also from the home screen).
  const FOLLOW_KEY = "trip2japan_follow_v1";
  // A companion's own ticks on a followed trip, one entry per share link.
  const FOLLOW_PROGRESS_PREFIX = "trip2japan_follow_progress_v1:";
  // After the owner edits, wait this long before refreshing the shared copy.
  const SHARE_REPUBLISH_DELAY_MS = 4000;
  const EDITED_AT_KEY = "trip2japan_local_edited_at_v1";

  const APP_VERSION = "v151"; // the same as CACHE_NAME in sw.js
  const DEFAULT_BUDGET_CAP = 150000; // yen
  const WEEKDAY_ZH = ["日", "一", "二", "三", "四", "五", "六"];
  const DEFAULT_RATE = 0.209; // NT$ per yen, until a real rate has been fetched
  const DEFAULT_BRAND = "我的旅程"; // for a trip without a name
  const DEFAULT_TRIP_ID = "tokyo-2027"; // the first trip's id, from before there could be several
  const ACTIVE_TRIP_ID_KEY = "trip2japan_active_trip_v1";
  const TRIP_INDEX_KEY = "trip2japan_trips_index_v1";
  const TRIP_STATE_PREFIX = "trip2japan_trip_v1:";

  const CATEGORY_LABELS = {
    sight: "景點",
    food: "餐飲",
    shop: "購物",
    transit: "交通",
    stay: "住宿"
  };

  let activeTripId = readActiveTripId();
  let tripLibraryIndex = readTripIndex();
  let state = loadState();
  ensureActiveTripInLibrary();
  let activeView = "overview";
  let activeDayId = 1;
  let activeCategory = "all";
  let searchQuery = "";
  let itinFiltersOpen = false;
  let itinMapOpen = false; // phones / tablets only: the map stays tucked away until asked for
  let itinToolsOpen = false; // banner tools (photo / transit / search / map) fold away to the right
  let itinBannerExpanded = false; // phones: day tips hidden until the chevron is tapped
  const expandedDoneStops = new Set(); // finished stops fold to one line unless reopened here
  const expandedNoteStops = new Set(); // a stop's small-print notes stay folded until opened
  let activeChecklistTab = "全部";
  let toastTimer = null;

  // Cloud sync status, reported by cloud.js through window.TripApp
  let cloudInfo = { status: "local" };

  // Read-only shared link viewing state (never writes to localStorage or cloud)
  function blankShareView() {
    return {
      active: false,
      loading: false,
      source: "", // "cloud" | "hash"
      follow: false, // cloud links: itinerary follows the owner, ticks are the viewer's own
      ownerUid: "",
      shareId: "",
      ownerName: "",
      includeBudget: false,
      updatedAt: null,
      error: ""
    };
  }
  let shareView = blankShareView();

  // Follow mode: the owner's latest shared trip (without anyone's ticks) and the viewer's own ticks.
  let followBase = null;
  let followProgress = { stops: [], checks: [], updatedAt: 0 };
  let followUser = null; // the signed-in viewer, as reported by cloud.js
  let followCloudMerged = false; // the first cloud copy of the ticks has been merged
  let unwatchShare = null;
  let shareRepublishTimer = null;
  let lastGeneratedShareUrl = "";
  let lastGeneratedShareMode = ""; // "cloud" | "hash"
  let lastGeneratedShareAt = 0; // when the (hash) link in the sheet was made
  const shareOwnershipChecked = new Set(); // trip ids whose share link was reconciled this session

  // Daily Map State
  let selectedStopId = null;
  let mapMode = "real"; // "real" (Leaflet) | "virtual" (SVG schematic)
  let leafletMap = null;
  let leafletLayerGroup = null;
  let leafletBaseLayers = null;
  let leafletBaseTheme = null;
  let leafletVectorLayer = null;
  let leafletMarkersById = new Map();
  let lastRenderedMapDayKey = "";

  // ---------- Helpers ----------

  // The app comes with no trip of its own. Until there is one, this empty stand-in keeps
  // the screens drawable behind the welcome page; it is never saved or uploaded.
  function placeholderTrip() {
    const now = new Date();
    return normalizeState({
      meta: { placeholder: true, title: DEFAULT_BRAND, hideHeroPhoto: true, hideDateRange: true, hideCountdown: true, budgetCapJpy: 0 },
      days: [{ id: 1, date: formatIsoToDayLabel(formatDateToIso(now)), shortTitle: "Day 1", title: "第 1 天", stops: [] }]
    });
  }

  function isPlaceholder(trip = state) {
    return Boolean(trip && trip.meta && trip.meta.placeholder);
  }

  function starter(key) {
    return JSON.parse(JSON.stringify(window.STARTER_DATA[key]));
  }

  function genericEssentials() {
    const copy = starter("essentials");
    // 住宿 fills itself from the trip's hotels, and stays out of sight until there is one
    copy.splice(
      1,
      0,
      { id: "ess-transit", title: "交通轉乘", short: "交通", tag: "大眾運輸＋巴士", moves: true },
      { id: "ess-stay", title: "住宿", short: "住宿", tag: "入住／退房", stays: true }
    );
    return copy;
  }

  function ensureLedger(parsed) {
    const defaults = { members: [{ id: "m1", name: "我" }], entries: [] };
    if (!parsed.ledger || typeof parsed.ledger !== "object") {
      parsed.ledger = JSON.parse(JSON.stringify(defaults));
    }
    if (!Array.isArray(parsed.ledger.members) || parsed.ledger.members.length === 0) {
      parsed.ledger.members = JSON.parse(JSON.stringify(defaults.members));
    }
    if (!Array.isArray(parsed.ledger.entries)) {
      parsed.ledger.entries = [];
    }
    parsed.ledger.entries = parsed.ledger.entries.filter((e) => e && typeof e === "object" && e.id);
    parsed.ledger.entries.forEach((e) => {
      if (!Array.isArray(e.split)) e.split = [];
      if ("tags" in e && !Array.isArray(e.tags)) delete e.tags;
    });
    const b = parsed.ledger.budget;
    if (b !== undefined && (!b || typeof b !== "object" || Array.isArray(b))) delete parsed.ledger.budget;
    return parsed;
  }

  // Lodging as one entry per hotel (older data only had one combined text block)
  function ensureHotels(parsed) {
    if (!Array.isArray(parsed.meta.hotels)) parsed.meta.hotels = [];
    parsed.meta.hotels = parsed.meta.hotels.filter((h) => h && typeof h === "object");
    parsed.meta.hotels.forEach((h) => {
      if (typeof h.phone !== "string") h.phone = "";
    });
    return parsed;
  }

  // Every entry keeps the exchange rate of the day it was written down. Entries from before
  // that get the rate they were shown with until now, so no old amount changes.
  function stampEntryRates(parsed) {
    const rate = Number(parsed.meta.exchangeRate) || DEFAULT_RATE;
    [...parsed.ledger.entries, ...parsed.expenses].forEach((e) => {
      if (!(Number(e.rate) > 0)) e.rate = rate;
    });
    const budget = parsed.ledger.budget;
    if (budget && budget.days && typeof budget.days === "object") {
      if (!budget.dayRates || typeof budget.dayRates !== "object") budget.dayRates = {};
      Object.keys(budget.days).forEach((date) => {
        if (!(Number(budget.dayRates[date]) > 0)) budget.dayRates[date] = rate;
      });
    }
  }

  // 入住／退房 times written in a note: 「入住 16:00 起…／退房 10:00」
  function parseStayTimes(note) {
    const pick = (word) => {
      const m = new RegExp(`${word}\\s*(\\d{1,2}:\\d{2})`).exec(String(note || ""));
      return m ? m[1].padStart(5, "0") : "";
    };
    return { checkIn: pick("入住"), checkOut: pick("退房") };
  }

  // "1/6–1/8" or "1/6 (三)" → "1/6"
  function monthDay(text) {
    const m = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(String(text || ""));
    return m ? `${Number(m[1])}/${Number(m[2])}` : "";
  }

  // meta.hotels is the one place lodging is kept. Each hotel remembers its 「入住」 stop
  // (stopId) so both stay in step; older data is linked here by the arrival date.
  function linkHotels(parsed) {
    const taken = new Set(parsed.meta.hotels.map((h) => h.stopId).filter(Boolean));
    const findStop = (id) => {
      for (const day of parsed.days) {
        const stop = (day.stops || []).find((s) => s.id === id);
        if (stop) return stop;
      }
      return null;
    };
    parsed.meta.hotels.forEach((h) => {
      if (typeof h.stopId !== "string") {
        const start = monthDay(h.when);
        const day = start && parsed.days.find((d) => monthDay(d.date) === start);
        const stop = day && (day.stops || []).find((s) => isCheckInStop(s) && !taken.has(s.id));
        if (stop) {
          h.stopId = stop.id;
          taken.add(stop.id);
        }
      }
      const stop = h.stopId ? findStop(h.stopId) : null;
      if (typeof h.checkIn !== "string" || typeof h.checkOut !== "string") {
        const fromStop = parseStayTimes(stop && stop.note);
        const fromNote = parseStayTimes(h.note);
        h.checkIn = fromStop.checkIn || fromNote.checkIn;
        h.checkOut = fromStop.checkOut || fromNote.checkOut;
      }
    });
    return parsed;
  }

  function cleanEssCard(c) {
    const str = (v, max) => String(v ?? "").slice(0, max);
    return {
      id: str(c.id, 60),
      title: str(c.title, 30),
      short: str(c.short || c.title, 8),
      tag: str(c.tag, 24),
      ...(c.kind === "phrases" ? { kind: "phrases" } : {}),
      ...(c.stays ? { stays: true } : {}), // lists the trip's hotels by itself
      ...(c.moves ? { moves: true } : {}), // lists the trip's rides by itself
      dials: (Array.isArray(c.dials) ? c.dials : [])
        .filter((d) => d && typeof d === "object")
        .map((d) => ({ label: str(d.label, 20), number: str(d.number, 24), urgent: Boolean(d.urgent) })),
      rows: (Array.isArray(c.rows) ? c.rows : [])
        .filter((r) => r && typeof r === "object")
        .map((r) => ({ k: str(r.k, 30), v: str(r.v, 300) }))
    };
  }

  // 實用資訊 cards: older saves have none (the page used to be fixed HTML).
  function ensureEssentials(parsed) {
    if (!Array.isArray(parsed.essentials)) parsed.essentials = genericEssentials();
    parsed.essentials = parsed.essentials.filter((c) => c && typeof c === "object" && c.id).map(cleanEssCard);
    if (!Array.isArray(parsed.phrases)) parsed.phrases = starter("phrases");
    // Trips from before the 交通轉乘 card listed the rides by itself get it once
    if (!parsed.meta.transitLinesAdded) {
      const at = parsed.essentials.findIndex((c) => c.stays);
      if (at >= 0 && !parsed.essentials.some((c) => c.id === "ess-transit")) {
        parsed.essentials.splice(at, 0, cleanEssCard(genericEssentials().find((c) => c.moves)));
      }
      parsed.meta.transitLinesAdded = true;
    }
    return parsed;
  }

  // Up to v139 the app itself carried the first trip, and showed these three texts whenever
  // that trip had none of its own. Now they are written into the trip, so nothing on it
  // changes. Can go once every phone with that trip has opened v140 or later.
  function keepOldDefaults(parsed) {
    const meta = parsed.meta;
    if (!parsed.days.some((d) => (d.stops || []).some((s) => /^d\d-\d$/.test(s.id)))) return;
    if (meta.heroPhoto === undefined) meta.heroPhoto = "assets/tokyo-hero.jpg";
    if (meta.heroCaption === undefined) meta.heroCaption = "Tokyo Winter 2027 · Sony a7C II + Tamron 28-75mm";
    if (meta.checklistDesc === undefined) {
      meta.checklistDesc = "含 12/8 巴士訂票、12/28 搶澀谷 Sky、未查證住宿與冬季防寒攝影裝備，狀態自動儲存。";
    }
  }

  // Shared by local load, JSON import and Firebase sync so every source of
  // state goes through the same migrations.
  function normalizeState(parsed) {
    if (!parsed || !parsed.meta || !Array.isArray(parsed.days)) return null;
    if (!Array.isArray(parsed.expenses)) parsed.expenses = [];
    parsed.expenses = parsed.expenses.filter((x) => x && typeof x === "object" && x.id);
    parsed.expenses.forEach((x) => {
      if ("tags" in x && !Array.isArray(x.tags)) delete x.tags;
    });
    if (!Array.isArray(parsed.checklist)) parsed.checklist = [];
    parsed.days.forEach((d) => {
      if (!Array.isArray(d.stops)) d.stops = [];
    });
    delete parsed.transitGuide;
    delete parsed.transitStations;
    ensureLedger(parsed);
    ensureEssentials(parsed);
    ensureHotels(parsed);
    linkHotels(parsed);
    keepOldDefaults(parsed);
    stampEntryRates(parsed);
    return parsed;
  }

  function readActiveTripId() {
    try {
      const id = String(localStorage.getItem(ACTIVE_TRIP_ID_KEY) || "").trim();
      if (/^[a-z0-9_-]{3,48}$/i.test(id)) return id;
    } catch {
      /* ignore */
    }
    return DEFAULT_TRIP_ID;
  }

  function writeActiveTripId(id) {
    activeTripId = id || DEFAULT_TRIP_ID;
    try {
      localStorage.setItem(ACTIVE_TRIP_ID_KEY, activeTripId);
    } catch {
      /* ignore */
    }
  }

  function readTripIndex() {
    try {
      const raw = JSON.parse(localStorage.getItem(TRIP_INDEX_KEY));
      if (Array.isArray(raw)) {
        return raw.filter((item) => item && typeof item === "object" && typeof item.id === "string" && item.id);
      }
    } catch {
      /* ignore */
    }
    return [];
  }

  function writeTripIndex(list) {
    tripLibraryIndex = Array.isArray(list) ? list : [];
    try {
      localStorage.setItem(TRIP_INDEX_KEY, JSON.stringify(tripLibraryIndex));
    } catch {
      /* ignore */
    }
  }

  function makeTripSummary(id, tripState, extra = {}) {
    const meta = (tripState && tripState.meta) || {};
    const days = (tripState && Array.isArray(tripState.days) && tripState.days) || [];
    const title = String(meta.title || meta.brand || DEFAULT_BRAND).trim() || DEFAULT_BRAND;
    return {
      id: String(id || DEFAULT_TRIP_ID),
      title,
      brand: String(meta.brand || title.replace(/[。.]$/, "").slice(0, 16) || DEFAULT_BRAND),
      brandIcon: String(meta.brandIcon || "dot"),
      landmark: String(meta.landmark || "tokyo-tower"),
      hideLandmark: Boolean(meta.hideLandmark),
      city: String(meta.city || ""),
      dateRange: String(meta.dateRange || "").trim(),
      daysCount: days.length,
      updatedAt: Number(extra.updatedAt) || Date.now(),
      cloudOnly: Boolean(extra.cloudOnly)
    };
  }

  function makeTripId(cityId) {
    const safeCity = String(cityId || "japan")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 12) || "japan";
    const rand = Math.random().toString(36).slice(2, 6);
    return `trip-${safeCity}-${Date.now().toString(36)}${rand}`;
  }

  function readStored(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  // null: not a trip, or not one this version can open
  function parseTrip(json) {
    try {
      return normalizeState(JSON.parse(json));
    } catch (err) {
      console.warn("Unable to read saved trip:", err);
      return null;
    }
  }

  function readTripState(id) {
    const raw = readStored(`${TRIP_STATE_PREFIX}${id}`);
    return raw ? parseTrip(raw) : null;
  }

  function upsertTripSummary(summary) {
    const idx = tripLibraryIndex.findIndex((item) => item.id === summary.id);
    const next = [...tripLibraryIndex];
    if (idx >= 0) {
      next[idx] = { ...next[idx], ...summary, cloudOnly: Boolean(summary.cloudOnly) };
    } else {
      next.unshift(summary);
    }
    writeTripIndex(next);
  }

  function writeTripState(id, tripState, options = {}) {
    if (!id || !tripState || isPlaceholder(tripState)) return;
    const json = JSON.stringify(tripState);
    try {
      localStorage.setItem(`${TRIP_STATE_PREFIX}${id}`, json);
    } catch (err) {
      console.warn("Unable to store trip copy:", id, err);
    }
    const existing = tripLibraryIndex.find((item) => item.id === id);
    const updatedAt = options.touch ? Date.now() : (existing && existing.updatedAt) || Date.now();
    upsertTripSummary(makeTripSummary(id, tripState, { updatedAt, cloudOnly: false }));
  }

  function ensureActiveTripInLibrary() {
    if (!state) return;
    writeTripState(activeTripId, state, { touch: false });
  }

  function mergeRemoteTripList(remoteEntries) {
    if (!Array.isArray(remoteEntries)) return;
    const byId = new Map(tripLibraryIndex.map((item) => [item.id, { ...item }]));
    remoteEntries.forEach((entry) => {
      if (!entry || !entry.id) return;
      const existing = byId.get(entry.id);
      const hasLocalCopy = Boolean(localStorage.getItem(`${TRIP_STATE_PREFIX}${entry.id}`));
      if (!existing) {
        byId.set(entry.id, {
          id: entry.id,
          title: entry.title || DEFAULT_BRAND,
          brand: entry.brand || entry.title || DEFAULT_BRAND,
          brandIcon: entry.brandIcon || "dot",
          landmark: entry.landmark || "tokyo-tower",
          hideLandmark: Boolean(entry.hideLandmark),
          city: entry.city || "",
          dateRange: entry.dateRange || "",
          daysCount: Number(entry.daysCount) || 0,
          updatedAt: Number(entry.updatedAt) || Date.now(),
          cloudOnly: !hasLocalCopy
        });
      } else if ((Number(entry.updatedAt) || 0) >= (Number(existing.updatedAt) || 0) && entry.id !== activeTripId) {
        byId.set(entry.id, {
          ...existing,
          ...entry,
          cloudOnly: !hasLocalCopy
        });
      }
    });
    writeTripIndex(Array.from(byId.values()));
    if (document.getElementById("cloudModal")?.classList.contains("is-open")) {
      renderCloudStatus();
    }
  }

  function resetTransientTripUi() {
    lastGeneratedShareUrl = "";
    lastGeneratedShareMode = "";
    lastGeneratedShareAt = 0;
    activeDayId = (state.days && state.days[0] && state.days[0].id) || 1;
    lastRenderedLandmarkId = "";
    ledgerSplit.ledgerForm = null;
    ledgerBudgetDate = null;
    ledgerFilter = { ...EMPTY_LEDGER_FILTER };
    const searchInput = document.getElementById("ledgerSearchInput");
    if (searchInput) searchInput.value = "";
    closeStaleLedgerSheets();
  }

  async function switchToTrip(targetId, options = {}) {
    if (shareView.active || !targetId) return;
    if (targetId === activeTripId && !options.force) {
      closeModal("cloudModal");
      return;
    }
    // Preserve current trip first before switching (unless we just deleted it)
    if (!options.skipSaveCurrent) {
      flushShareRepublish(); // a pending update of this trip's shared copy goes out before we leave
      writeTripState(activeTripId, state, { touch: false });
      if (window.TripCloud && typeof window.TripCloud.flushNow === "function") {
        window.TripCloud.flushNow();
      }
    }

    let nextState = readTripState(targetId);
    const unreadable = nextState ? null : readStored(`${TRIP_STATE_PREFIX}${targetId}`);
    if (!nextState && window.TripCloud && typeof window.TripCloud.loadTripDoc === "function") {
      showToast("正在從雲端載入行程…");
      try {
        const remoteJson = await window.TripCloud.loadTripDoc(targetId);
        if (remoteJson) {
          nextState = normalizeState(JSON.parse(remoteJson));
        }
      } catch (err) {
        console.warn("Unable to load remote trip:", targetId, err);
      }
    }
    if (!nextState) {
      if (unreadable) showToast("這份行程打不開，資料還留在這台裝置，請更新 App 後再試", 3600);
      else showToast("找不到這份行程資料，請確認網路連線後再試");
      return;
    }
    keepUnreadable(unreadable); // the cloud copy takes its place

    writeActiveTripId(targetId);
    state = nextState;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
    writeTripState(activeTripId, state, { touch: false });
    resetTransientTripUi();
    if (window.TripCloud && typeof window.TripCloud.switchTrip === "function") {
      window.TripCloud.switchTrip(activeTripId, state);
    }
    renderAll();
    closeModal("cloudModal");
    navigateTo(options.view || "overview", { force: true, freshScroll: true });
    const label = String((state.meta && state.meta.title) || DEFAULT_BRAND).replace(/[。.]$/, "");
    showToast(`已切換至「${label}」`);
    tellUnreadable();
  }

  // fill: puts what an import brought into the new trip before it is saved
  function createNewTrip({ title, startIso, count, cityId, landmarkId, hideLandmark, fill = null }) {
    const isFirst = isPlaceholder();
    // Keep the current trip safely saved in the Trip Library before creating the new one
    flushShareRepublish();
    writeTripState(activeTripId, state, { touch: false });
    if (window.TripCloud && typeof window.TripCloud.flushNow === "function") {
      window.TripCloud.flushNow();
    }

    const days = Array.from({ length: count }, (_, i) => {
      const iso = shiftIsoDate(startIso, i);
      return {
        id: i + 1,
        date: formatIsoToDayLabel(iso),
        shortTitle: `Day ${i + 1}`,
        title: `第 ${i + 1} 天`,
        area: "",
        summary: "",
        highlights: {},
        photo: "",
        stops: []
      };
    });

    const newId = makeTripId(cityId || "custom");
    const prevRate = getRate();
    const prevBrandIcon = (state && state.meta && state.meta.brandIcon) || "dot";
    const prevHankoAuto = !(state && state.meta && state.meta.brandHankoAuto === false);
    const nextState = {
      meta: {
        title,
        brand: title.replace(/[。.]$/, "").slice(0, 16) || DEFAULT_BRAND,
        brandIcon: prevBrandIcon,
        brandHankoAuto: prevHankoAuto,
        city: cityId || "", // "": not on the list
        landmark: landmarkId || "tokyo-tower",
        hideLandmark: Boolean(hideLandmark),
        hideHeroPhoto: true,
        heroPhoto: "",
        heroCaption: "",
        subtitle: "",
        dateRange: "",
        travelers: "",
        hideDateRange: false,
        countdownDate: startIso,
        hideCountdown: false,
        exchangeRate: prevRate,
        budgetCapJpy: DEFAULT_BUDGET_CAP,
        hotelDeparturesAdded: true,
        flight: { outbound: "", inbound: "", note: "" },
        hotels: []
      },
      days,
      expenses: [],
      checklist: [],
      phrases: starter("phrases"),
      essentials: genericEssentials(),
      ledger: {
        members: [{ id: "m1", name: "我" }],
        entries: []
      }
    };

    writeActiveTripId(newId);
    state = nextState;
    syncDateRangeFromDays(Number(startIso.slice(0, 4)));
    if (fill) fill();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      localStorage.setItem(EDITED_AT_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    writeTripState(newId, state, { touch: true });
    resetTransientTripUi();
    if (window.TripCloud && typeof window.TripCloud.createOrSwitchTrip === "function") {
      window.TripCloud.createOrSwitchTrip(newId, state, makeTripSummary(newId, state));
    }
    renderAll();
    closeModal("blankTripModal");
    navigateTo("overview", { force: true, freshScroll: true });
    if (fill) showToast(isFirst ? "行程匯入好了" : "已匯入成新行程，原本的行程還在「我的行程」");
    else showToast(isFirst ? "行程建好了，到「行程」按 ＋ 加入景點" : "已建立新行程，原本的行程還在「我的行程」");
  }

  // ---------- Import with the user's own AI (trip-import.js) ----------

  let aiPlan = null; // what the pasted or chosen answer holds, once it can be read

  function openAiImport(text = "") {
    document.getElementById("aiPromptText").value = window.TRIP_IMPORT.buildPrompt();
    document.getElementById("aiPromptMore").open = false;
    document.getElementById("aiJsonInput").value = text;
    document.getElementById("aiStartInput").value = "";
    readAiAnswer();
    document.querySelector("#aiImportModal .modal-body").scrollTop = 0;
    openModal("aiImportModal");
  }

  function readAiAnswer() {
    const text = document.getElementById("aiJsonInput").value;
    const result = document.getElementById("aiImportResult");
    aiPlan = null;
    let error = "";
    if (text.trim()) {
      try {
        aiPlan = window.TRIP_IMPORT.parse(text);
      } catch (err) {
        error = err.message;
      }
    }
    result.hidden = !text.trim();
    result.classList.toggle("is-error", Boolean(error));
    if (aiPlan) {
      const { title, start, days, hotels, checklist, expenses } = aiPlan;
      const label = (iso) => formatIsoToDayLabel(iso);
      const dates = start ? (days.length > 1 ? `${label(start)} — ${label(shiftIsoDate(start, days.length - 1))}` : label(start)) : "";
      const stops = days.reduce((n, d) => n + d.stops.length, 0);
      const counts = [
        `${days.length} 天`,
        `${stops} 個景點`,
        hotels.length ? `${hotels.length} 間住宿` : "",
        checklist.length ? `${checklist.length} 項清單` : "",
        expenses.length ? `${expenses.length} 筆固定支出` : ""
      ].filter(Boolean);
      result.innerHTML = `
        <span class="ai-result-title">${escapeHtml(title)}</span>
        ${dates ? `<span class="setting-note tabular">${escapeHtml(dates)}</span>` : ""}
        <span class="setting-note tabular">${escapeHtml(counts.join(" · "))}</span>`;
    } else {
      result.textContent = error;
    }
    document.getElementById("aiStartField").hidden = !aiPlan || Boolean(aiPlan.start);
    syncAiSubmit();
  }

  function syncAiSubmit() {
    const start = aiPlan && (aiPlan.start || document.getElementById("aiStartInput").value);
    document.getElementById("aiImportSubmit").disabled = !start;
  }

  function createTripFromAi(plan, startIso) {
    createNewTrip({
      title: plan.title,
      startIso,
      count: plan.days.length,
      cityId: plan.city ? plan.city.id : "",
      landmarkId: plan.city ? plan.city.defaultLandmark : "tokyo-tower",
      hideLandmark: !plan.city,
      fill() {
        const { meta } = state;
        meta.travelers = plan.travelers;
        meta.flight.outbound = plan.outbound ? flightLineFromFields(plan.outbound) : "";
        meta.flight.inbound = plan.inbound ? flightLineFromFields(plan.inbound) : "";
        state.days.forEach((day, i) => {
          const from = plan.days[i];
          if (from.title) {
            day.title = from.title;
            day.shortTitle = from.title.slice(0, 12);
          }
          day.area = from.area;
          day.summary = from.summary;
          day.stops = from.stops.map((s) => ({ id: makeId("stop"), ...s, mapQuery: s.mapQuery || buildDefaultPlaceQuery(s.title.replace(/^入住\s*/, "")), done: false }));
        });

        // Each hotel takes the 入住 stop of its first day, or gets one if the answer left it out
        meta.hotels = plan.hotels.map(({ date, ...h }, i) => ({
          id: makeId("hotel"),
          ...h,
          when: hotelWhenText(date || (i === 0 ? startIso : ""), h.nights),
          mapQuery: h.mapQuery || [h.name, h.address].filter(Boolean).join(" ")
        }));
        linkHotels(state);
        meta.hotels.forEach((h) => {
          const found = h.stopId && findStopAndDayById(h.stopId);
          if (found) h.mapQuery = found.stop.mapQuery;
        });
        syncStopsFromHotels([], meta.hotels);

        state.checklist = plan.checklist.map((c) => {
          const item = { id: makeId("chk"), text: c.text, category: c.category === "衣物與日常" ? "冬日衣物與日常" : c.category, done: false };
          setCheckDue(item, c.due, "");
          return item;
        });
        const rate = getRate();
        state.expenses = plan.expenses.map((x) => ({
          id: makeId("exp"),
          name: x.name,
          category: x.category,
          jpy: x.currency === "TWD" ? Math.round(x.amount / rate) : x.amount,
          ...(x.currency === "TWD" ? { currency: "TWD", twd: x.amount } : {}),
          rate
        }));
      }
    });
    closeModal("aiImportModal");
  }

  function duplicateTrip(sourceId) {
    if (shareView.active || !sourceId) return;
    const src = sourceId === activeTripId ? state : readTripState(sourceId);
    if (!src) {
      showToast("請先切換載入這份行程後再複製");
      return;
    }
    const copy = JSON.parse(JSON.stringify(src));
    if (copy.meta) {
      delete copy.meta.shareLink;
      const baseTitle = String(copy.meta.title || DEFAULT_BRAND).replace(/[。.]$/, "").trim();
      copy.meta.title = `${baseTitle.slice(0, 16)} 副本`;
      copy.meta.brand = copy.meta.title.slice(0, 16);
    }
    const newId = makeTripId((copy.meta && copy.meta.city) || "copy");
    writeTripState(newId, copy, { touch: true });
    if (window.TripCloud && typeof window.TripCloud.saveTripDoc === "function") {
      window.TripCloud.saveTripDoc(newId, copy, makeTripSummary(newId, copy));
    }
    renderCloudStatus();
    showToast(`已另存「${copy.meta.title}」到行程清單`);
  }

  async function deleteTrip(targetId) {
    if (shareView.active || !targetId) return;
    if (tripLibraryIndex.length <= 1) {
      showToast("至少需保留一份行程");
      return;
    }
    const entry = tripLibraryIndex.find((item) => item.id === targetId);
    const name = (entry && entry.title) || "這份行程";
    if (!(await askConfirm(`刪除「${name}」？`, { text: "刪除前會先在這台裝置留一份備份。", ok: "刪除", danger: true }))) return;

    const rawCopy = targetId === activeTripId ? JSON.stringify(state) : localStorage.getItem(`${TRIP_STATE_PREFIX}${targetId}`);
    if (rawCopy) {
      pushBackup(rawCopy, "before-delete-trip");
    }

    const remaining = tripLibraryIndex.filter((item) => item.id !== targetId);
    writeTripIndex(remaining);
    try {
      localStorage.removeItem(`${TRIP_STATE_PREFIX}${targetId}`);
    } catch {
      /* ignore */
    }
    if (window.TripCloud && typeof window.TripCloud.deleteTripDoc === "function") {
      window.TripCloud.deleteTripDoc(targetId);
    }

    if (targetId === activeTripId && remaining.length) {
      await switchToTrip(remaining[0].id, { force: true, skipSaveCurrent: true });
      showToast(`已刪除「${name}」，並切換至「${remaining[0].title}」`);
      return;
    }
    renderCloudStatus();
    showToast(`已刪除「${name}」`);
  }

  // Runs before most of this file: a const it needs must be declared above `let state`.
  function loadState() {
    for (const key of [`${TRIP_STATE_PREFIX}${activeTripId}`, STORAGE_KEY]) {
      const raw = readStored(key);
      const trip = raw ? parseTrip(raw) : null;
      if (trip) return trip;
      keepUnreadable(raw);
    }
    return placeholderTrip();
  }

  // Said once per save that could not be opened, and not on top of someone else's shared trip
  async function tellUnreadable() {
    if (!unreadableFound || shareView.active) return;
    unreadableFound = false;
    const text = "原始資料已經另存成備份，之後可以到「雲朵 → 備份與還原 → 還原備份」找回。";
    if (await askConfirm("這台裝置存的行程打不開", { text, ok: "看備份" })) {
      document.getElementById("restoreBackupBtn").click();
    }
  }

  // Persists locally, then hands the state to the optional Firebase layer
  // (cloud.js). skipCloud is used when the change itself came from the cloud.
  function saveState(options = {}) {
    if (shareView.active) {
      // On a followed trip only the viewer's own ticks are kept, never the trip itself.
      if (isFollowing()) saveFollowProgress();
      return;
    }
    if (isPlaceholder()) return;
    if (!options.skipCloud && !state.meta.rateLocked && autoRate) {
      // Along with a real edit, so devices that never fetched a rate have a recent one
      state.meta.exchangeRate = Number(autoRate.rate);
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      // Time of the last edit made on this device (cloud sync uses it to pick the newer copy)
      if (!options.skipCloud) localStorage.setItem(EDITED_AT_KEY, String(Date.now()));
    } catch (err) {
      console.warn("Unable to persist trip state:", err);
    }
    writeTripState(activeTripId, state, { touch: !options.skipCloud });
    if (!options.skipCloud && window.TripCloud && typeof window.TripCloud.push === "function") {
      window.TripCloud.push(state, activeTripId, makeTripSummary(activeTripId, state));
    }
    if (!options.skipCloud) scheduleShareRepublish();
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatJpy(amount) {
    const num = Math.round(Number(amount) || 0);
    return `¥${num.toLocaleString("en-US")}`;
  }

  // Yen is converted at today's rate; a Money (ledger sums) carries its own NT$ value.
  function formatTwd(amount) {
    const twd = amount instanceof Money ? amount.twd : (Number(amount) || 0) * getRate();
    return `NT$${Math.round(twd).toLocaleString("en-US")}`;
  }

  // ---------- Day photos chosen by the user ----------
  // Kept out of the trip state on purpose: the whole state is one Firestore
  // document (1 MiB cap), so each photo lives in IndexedDB on this device and,
  // when signed in, in its own users/{uid}/photos document (isolated per trip).
  const PHOTO_DB_NAME = "trip2japan_photos_v1";
  const PHOTO_MAX_EDGE = 1600;
  const PHOTO_MAX_CHARS = 700000;
  const HERO_PHOTO_KEY = "hero";
  let customPhotos = {};

  function photoStorageKey(dayId, tripId = activeTripId) {
    const id = String(tripId || DEFAULT_TRIP_ID);
    return id === DEFAULT_TRIP_ID ? String(dayId) : `${id}::${dayId}`;
  }

  function getCustomPhotosForTrip(tripId = activeTripId) {
    const id = String(tripId || DEFAULT_TRIP_ID);
    const out = {};
    if (id === DEFAULT_TRIP_ID) {
      Object.entries(customPhotos).forEach(([k, v]) => {
        if (!k.includes("::")) out[k] = v;
      });
      return out;
    }
    const prefix = `${id}::`;
    Object.entries(customPhotos).forEach(([k, v]) => {
      if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
    });
    return out;
  }

  function openPhotoDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("no indexedDB"));
      const req = indexedDB.open(PHOTO_DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("photos");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function photoDbRun(mode, fn) {
    const db = await openPhotoDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("photos", mode);
      const result = fn(tx.objectStore("photos"));
      tx.oncomplete = () => {
        db.close();
        resolve(result && "result" in result ? result.result : undefined);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function loadCustomPhotos() {
    try {
      const db = await openPhotoDb();
      const photos = await new Promise((resolve, reject) => {
        const out = {};
        const req = db.transaction("photos", "readonly").objectStore("photos").openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return resolve(out);
          out[cur.key] = cur.value;
          cur.continue();
        };
        req.onerror = () => reject(req.error);
      });
      db.close();
      customPhotos = { ...photos, ...customPhotos };
      renderDayBanner();
      renderHeroMedia();
    } catch (err) {
      console.warn("Unable to read saved photos:", err);
    }
  }

  function storeCustomPhoto(dayId, dataUrl, tripId = activeTripId) {
    const key = photoStorageKey(dayId, tripId);
    if (dataUrl) customPhotos[key] = dataUrl;
    else delete customPhotos[key];
    return photoDbRun("readwrite", (store) => (dataUrl ? store.put(dataUrl, key) : store.delete(key))).catch((err) =>
      console.warn("Unable to save photo:", err)
    );
  }

  function getDayPhoto(day) {
    if (!shareView.active && customPhotos[photoStorageKey(day.id)]) return customPhotos[photoStorageKey(day.id)];
    return day.photo || "";
  }

  function getHeroPhotoSrc() {
    const meta = (state && state.meta) || {};
    if (meta.hideHeroPhoto) return "";
    if (!shareView.active && customPhotos[photoStorageKey(HERO_PHOTO_KEY)]) {
      return customPhotos[photoStorageKey(HERO_PHOTO_KEY)];
    }
    return String(meta.heroPhoto || "");
  }

  function getHeroCaptionText() {
    const meta = (state && state.meta) || {};
    return String(meta.heroCaption || "").trim();
  }

  function renderHeroMedia() {
    const mediaEl = document.getElementById("heroMedia");
    const imgEl = document.getElementById("heroMediaImg");
    const capEl = document.getElementById("heroCaption");
    const addBar = document.getElementById("heroMediaAddBar");
    if (!mediaEl || !imgEl) return;

    const src = getHeroPhotoSrc();
    const hasPhoto = Boolean(src) && !(state && state.meta && state.meta.hideHeroPhoto);
    mediaEl.hidden = !hasPhoto;
    if (hasPhoto) {
      if (imgEl.getAttribute("src") !== src) imgEl.src = src;
      const cap = getHeroCaptionText();
      if (capEl) {
        capEl.textContent = cap;
        capEl.hidden = !cap;
      }
    }
    if (addBar) addBar.hidden = hasPhoto || Boolean(shareView.active);
  }

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("decode failed"));
      };
      img.src = url;
    });
  }

  // Shrink to at most 1600px on the long edge and re-encode as JPEG small
  // enough for one Firestore document.
  async function compressPhoto(file) {
    const { img, url } = await loadImageFile(file);
    try {
      let edge = PHOTO_MAX_EDGE;
      let quality = 0.82;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        if (dataUrl.length <= PHOTO_MAX_CHARS) return dataUrl;
        if (quality > 0.6) quality -= 0.1;
        else edge = Math.round(edge * 0.8);
      }
      throw new Error("too large");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function setDayPhotoFromFile(dayId, file) {
    if (!file) return;
    if (file.type && !file.type.startsWith("image/")) {
      showToast("請選擇圖片檔");
      return;
    }
    showToast("照片處理中…");
    let dataUrl;
    try {
      dataUrl = await compressPhoto(file);
    } catch (err) {
      console.warn("Photo compress failed:", err);
      showToast("無法讀取這張照片，請換一張（建議 JPG／PNG）");
      return;
    }
    await storeCustomPhoto(dayId, dataUrl);
    if (window.TripCloud && typeof window.TripCloud.pushPhoto === "function") {
      window.TripCloud.pushPhoto(dayId, dataUrl, activeTripId);
    }
    renderDayBanner();
    showToast(`已設定 Day ${dayId} 的照片`);
  }

  // Backups made after photos were added carry { dayId: dataUrl } (plus optional "hero").
  // When the file has that field it becomes the full set; older backups leave photos as they are.
  function restoreBackupPhotos(photos) {
    if (!photos || typeof photos !== "object" || Array.isArray(photos)) return 0;
    const validIds = new Set([...state.days.map((d) => String(d.id)), HERO_PHOTO_KEY]);
    const valid = Object.entries(photos).filter(
      ([dayId, url]) =>
        validIds.has(String(dayId)) && typeof url === "string" && url.startsWith("data:image/") && url.length <= 1000000
    );
    const keep = new Set(valid.map(([dayId]) => String(dayId)));
    const push = window.TripCloud && typeof window.TripCloud.pushPhoto === "function" ? window.TripCloud.pushPhoto : null;
    const currentTripPhotos = getCustomPhotosForTrip(activeTripId);
    Object.keys(currentTripPhotos)
      .filter((dayId) => !keep.has(dayId))
      .forEach((dayId) => {
        storeCustomPhoto(dayId, null);
        if (push) push(dayId, null, activeTripId);
      });
    valid.forEach(([dayId, url]) => {
      if (currentTripPhotos[String(dayId)] === url) return;
      storeCustomPhoto(dayId, url);
      if (push) push(dayId, url, activeTripId);
    });
    return valid.length;
  }

  async function removeDayPhoto(dayId) {
    const day = state.days.find((d) => d.id === Number(dayId));
    const hasCustom = Boolean(customPhotos[photoStorageKey(dayId)]);
    const hasDefault = Boolean(day && day.photo);
    if (!hasCustom && !hasDefault) return;
    if (!(await askConfirm(`刪除 Day ${dayId} 的照片？`, { ok: "刪除", danger: true }))) return;
    if (hasCustom) {
      await storeCustomPhoto(dayId, null);
      if (window.TripCloud && typeof window.TripCloud.pushPhoto === "function") {
        window.TripCloud.pushPhoto(dayId, null, activeTripId);
      }
    }
    if (day && (day.photo || day.photoCaption)) {
      day.photo = "";
      day.photoCaption = "";
      saveState();
    }
    renderDayBanner();
    showToast("已刪除照片");
  }

  function showToast(message, duration = 2200) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.classList.remove("has-action");
    toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("is-visible", "has-action");
    }, duration);
  }

  function showActionToast(message, label, onTap, duration) {
    showToast(message, duration);
    const toast = document.getElementById("toast");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-action";
    btn.textContent = label;
    btn.addEventListener("click", onTap);
    toast.append(btn);
    toast.classList.add("has-action");
  }

  // Deleting a stop, an entry or a list item happens right away; for 5 seconds the toast
  // can bring it back. restore() works on the current state, so it is dropped if the trip
  // was switched in the meantime.
  const UNDO_MS = 5000;
  function showUndoToast(message, restore) {
    const tripId = activeTripId;
    const undo = () => {
      if (shareView.active || activeTripId !== tripId) {
        showToast("已切換行程，無法復原");
        return;
      }
      if (restore() === false) return;
      saveState();
      renderAll();
      showToast("已復原");
    };
    showActionToast(message, "復原", undo, UNDO_MS);
  }

  // Puts a removed item back where it was (unless it is already there again)
  function putBack(list, item, index) {
    if (list.some((x) => x.id === item.id)) return;
    list.splice(Math.min(index, list.length), 0, item);
  }

  // The trip's name, safe to use in a file name
  function tripFileName() {
    const name = String((state.meta && (state.meta.brand || state.meta.title)) || "trip");
    return name.replace(/[\\/:*?"<>|。.\s]+/g, "-").replace(/^-+|-+$/g, "") || "trip";
  }

  function makeId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function getActiveDay() {
    return state.days.find((d) => d.id === activeDayId) || state.days[0];
  }

  function getItineraryTotalJpy() {
    return state.days.reduce(
      (sum, day) => sum + day.stops.reduce((dSum, s) => dSum + (Number(s.cost) || 0), 0),
      0
    );
  }

  function getFixedExpenses() {
    return sumMoney(state.expenses);
  }

  function getFixedExpensesJpy() {
    return getFixedExpenses().jpy;
  }

  // ---------- Theme ----------

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    syncLeafletBasemap();
    const metaTheme = document.getElementById("themeColorMeta");
    if (metaTheme) {
      metaTheme.setAttribute("content", theme === "dark" ? "#12110f" : "#f7f4ee");
    }
  }

  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  // "light" | "dark" | "auto". A shared trip has no settings sheet, so it follows the phone.
  function getThemeChoice() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light" || saved === "auto") return saved;
    return shareView.active ? "auto" : "light";
  }

  function initTheme() {
    const choice = getThemeChoice();
    applyTheme(choice === "auto" ? (systemDark.matches ? "dark" : "light") : choice);
    document.querySelectorAll("#themeChoice [data-theme-choice]").forEach((btn) => {
      const on = btn.dataset.themeChoice === choice;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-checked", String(on));
    });
  }

  // ---------- Rendering: Overview ----------

  // Auto-derived first and last trip day from dateRange year + day 1/last labels.
  function getAutoTripDates() {
    const yearMatch = /(\d{4})/.exec(state.meta.dateRange || "");
    if (!yearMatch || !state.days.length) return null;
    const year = Number(yearMatch[1]);
    const parse = (day) => {
      const m = /^(\d{1,2})\/(\d{1,2})/.exec(String(day.date || ""));
      return m ? new Date(year, Number(m[1]) - 1, Number(m[2])) : null;
    };
    const first = parse(state.days[0]);
    const last = parse(state.days[state.days.length - 1]);
    if (!first || !last) return null;
    if (last < first) last.setFullYear(year + 1); // a trip over New Year
    return { first, last };
  }

  // First and last trip day as local dates (custom countdownDate takes priority if set).
  function getTripDates() {
    const customStart = parseIsoDate(state && state.meta && state.meta.countdownDate);
    if (customStart) {
      const span = Math.max(0, ((state.days && state.days.length) || 1) - 1);
      const last = new Date(customStart.getFullYear(), customStart.getMonth(), customStart.getDate() + span);
      return { first: customStart, last };
    }
    return getAutoTripDates();
  }

  function formatCountdownState(first, totalDays) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const DAY_MS = 86400000;
    const untilStart = Math.round((first - today) / DAY_MS);
    if (untilStart >= 1) {
      return { text: `D−${untilStart}`, label: `倒數 ${untilStart} 天` };
    }
    if (-untilStart < Math.max(1, totalDays || 1)) {
      const dayNum = 1 - untilStart;
      return { text: `D${dayNum}`, label: `旅程第 ${dayNum} 天` };
    }
    return { text: "FIN", label: "旅程已結束" };
  }

  function renderCountdown() {
    const el = document.getElementById("heroCountdown");
    if (!el) return;
    if (state && state.meta && state.meta.hideCountdown) {
      el.hidden = true;
      return;
    }
    const range = getTripDates();
    if (!range) {
      el.hidden = true;
      return;
    }
    const DAY_MS = 86400000;
    const totalDays = Math.round((range.last - range.first) / DAY_MS) + 1;
    const { text, label } = formatCountdownState(range.first, totalDays);
    el.textContent = text;
    el.setAttribute("aria-label", label);
    el.hidden = false;
  }

  // ---------- Where they sleep: one row per hotel, from the itinerary's 「入住…」 stops ----------

  function isCheckInStop(stop) {
    return stop && stop.category === "stay" && /^\s*入住/.test(stop.title || "");
  }

  function shortDate(day) {
    const m = /^(\d{1,2}\/\d{1,2})/.exec(String((day && day.date) || ""));
    return m ? m[1] : `DAY ${day ? day.id : ""}`;
  }

  // Each check-in stop covers its own night up to the night before the next check-in.
  // The last one ends before the final day when that day checks out (the flight home).
  function getStays() {
    const days = state.days || [];
    const checkIns = [];
    days.forEach((day, idx) => {
      const stop = (day.stops || []).find(isCheckInStop);
      if (stop) checkIns.push({ idx, day, stop });
    });
    const lastDay = days[days.length - 1];
    const lastDayLeaves = lastDay && (lastDay.stops || []).some((s) => /退房/.test(s.title || "")) && !(lastDay.stops || []).some(isCheckInStop);
    return checkIns.map((entry, i) => {
      const nextIdx = i + 1 < checkIns.length ? checkIns[i + 1].idx : lastDayLeaves ? days.length - 1 : days.length;
      const nightDays = days.slice(entry.idx, Math.max(entry.idx + 1, nextIdx));
      const note = String(entry.stop.note || "");
      const address = (/地址[:：]\s*([^（(\n]+)/.exec(note) || [])[1];
      const checkIn = (/入住\s*(\d{1,2}:\d{2})/.exec(note) || [])[1];
      const checkOut = (/退房\s*(\d{1,2}:\d{2})/.exec(note) || [])[1];
      const first = nightDays[0];
      const last = nightDays[nightDays.length - 1];
      return {
        stopId: entry.stop.id,
        dayIds: nightDays.map((d) => d.id),
        firstDayId: first.id,
        name: String(entry.stop.title || "").replace(/^\s*入住\s*/, ""),
        dates: nightDays.length > 1 ? `${shortDate(first)}–${shortDate(last)}` : shortDate(first),
        nights: nightDays.length,
        place: (address || entry.stop.transit || "").trim(),
        checkIn,
        checkOut,
        unconfirmed: /未確認/.test(note),
        mapQuery: stopPlaceQuery(entry.stop)
      };
    });
  }

  function getStayForDay(dayId) {
    return getStays().find((stay) => stay.dayIds.includes(dayId)) || null;
  }

  // ---------- Lodging: kept once in meta.hotels, shown in three places ----------
  // 首頁 lists meta.hotels, 行程 has one 「入住」 stop per hotel (hotel.stopId), and the 住宿
  // card in 實用資訊 lists the hotels by itself. Editing the hotel or its stop updates all three.

  function stayTimesText(h) {
    return [h.checkIn ? `入住 ${h.checkIn}` : "", h.checkOut ? `退房 ${h.checkOut}` : ""].filter(Boolean).join("／");
  }

  function hotelStartIso(h) {
    const start = monthDay(h && h.when);
    if (!start) return "";
    const day = state.days.find((d) => monthDay(d.date) === start);
    if (day) return dayIsoDate(day);
    const [month, date] = start.split("/");
    return `${getTripYear()}-${month.padStart(2, "0")}-${date.padStart(2, "0")}`;
  }

  // "2027-01-06" for 2 nights → "1/6–1/8"
  function hotelWhenText(iso, nights) {
    const label = (value) => {
      const d = parseIsoDate(value);
      return d ? `${d.getMonth() + 1}/${d.getDate()}` : "";
    };
    if (!label(iso)) return "";
    return nights > 0 ? `${label(iso)}–${label(shiftIsoDate(iso, nights))}` : label(iso);
  }

  // 「入住 A」 → 「入住 B」, 「從 A 出發」 → 「從 B 出發」, 「A 退房・出發」 → 「B 退房・出發」
  function renameHotelInTitle(title, oldName, name) {
    const text = String(title || "");
    if (/^\s*入住/.test(text)) return `入住 ${name}`;
    if (/^從\s*.+出發$/.test(text)) {
      const latin = /[\x21-\x7e]/;
      return `從${latin.test(name[0]) ? " " : ""}${name}${latin.test(name.slice(-1)) ? " " : ""}出發`;
    }
    const out = /^([^・]+?)\s*退房(.*)$/.exec(text);
    if (out) return `${name} 退房${out[2]}`;
    return oldName ? text.split(oldName).join(name) : text;
  }

  // Updates only the address and time parts of the stop's note; the rest is the user's text
  function updateStayNote(note, prev, h) {
    let text = String(note || "");
    const oldAddress = (prev && prev.address) || "";
    if (h.address !== oldAddress) {
      // The whole line goes: directions written after the old address no longer apply
      if (/^地址[:：].*$/m.test(text)) text = text.replace(/^地址[:：].*$/m, () => `地址：${h.address}`);
      else if (oldAddress && text.includes(oldAddress)) text = text.split(oldAddress).join(h.address);
      else text += `\n地址：${h.address}`;
    }
    const missing = [];
    [["入住", "checkIn"], ["退房", "checkOut"]].forEach(([word, key]) => {
      if (h[key] === ((prev && prev[key]) || "")) return;
      const written = new RegExp(`${word}\\s*\\d{1,2}:\\d{2}`);
      if (written.test(text)) text = text.replace(written, h[key] ? `${word} ${h[key]}` : word);
      else if (h[key]) missing.push(`${word} ${h[key]}`);
    });
    if (missing.length) text += `\n${missing.join("／")}`;
    return text
      .split("\n")
      .filter((line) => line.trim() && !/^地址[:：]\s*$/.test(line))
      .join("\n");
  }

  // Other stops at the same hotel (從…出發, 退房) follow a new name or place
  function retargetHotelStops(prev, h) {
    if (!prev.mapQuery) return;
    const moved = prev.mapQuery !== h.mapQuery;
    const renamed = prev.name !== h.name;
    if (!moved && !renamed) return;
    state.days.forEach((day) =>
      (day.stops || []).forEach((stop) => {
        if (stop.mapQuery !== prev.mapQuery) return;
        if (renamed) stop.title = renameHotelInTitle(stop.title, prev.name, h.name);
        if (moved) {
          stop.mapQuery = h.mapQuery;
          delete stop.lat;
          delete stop.lng;
          queueStopGeocode(stop, { force: true });
        }
      })
    );
  }

  // After the lodging sheet is saved: bring the 「入住」 stops in line with it.
  function syncStopsFromHotels(prevHotels, hotels) {
    const keptIds = new Set(hotels.map((h) => String(h.id)));
    prevHotels.forEach((h) => {
      if (keptIds.has(String(h.id)) || !h.stopId) return;
      const found = findStopAndDayById(h.stopId);
      if (found) found.day.stops = found.day.stops.filter((s) => s !== found.stop);
    });
    hotels.forEach((h) => {
      const prev = prevHotels.find((p) => String(p.id) === String(h.id)) || null;
      const changed = !prev || ["when", "nights", "name", "address", "checkIn", "checkOut", "mapQuery"].some((k) => prev[k] !== h[k]);
      if (!changed || !h.name) return;
      if (prev) retargetHotelStops(prev, h);
      const start = monthDay(h.when);
      const day = start ? state.days.find((d) => monthDay(d.date) === start) : null;
      const found = h.stopId ? findStopAndDayById(h.stopId) : null;
      if (found) {
        const { stop } = found;
        stop.title = `入住 ${h.name}`;
        stop.note = updateStayNote(stop.note, prev, h);
        if (prev && prev.checkIn && stop.time === prev.checkIn && h.checkIn) stop.time = h.checkIn;
        if (day && day !== found.day) {
          found.day.stops = found.day.stops.filter((s) => s !== stop);
          day.stops.push(stop);
        }
      } else if (day && h.stopId !== "") {
        // "" means its stop was deleted from the itinerary on purpose
        const stop = {
          id: makeId("stop"),
          time: h.checkIn || "16:00",
          title: `入住 ${h.name}`,
          category: "stay",
          cost: 0,
          transit: "",
          note: updateStayNote("", null, h),
          mapQuery: h.mapQuery,
          done: false
        };
        day.stops.push(stop);
        h.stopId = stop.id;
        queueStopGeocode(stop, { force: true });
      }
    });
  }

  // After a stop is saved in the itinerary: an 「入住」 stop updates its hotel, or adds one.
  // Returns true when the lodging list changed.
  function syncHotelFromStop(stop, before, day) {
    if (!isCheckInStop(stop)) return false;
    const name = stop.title.replace(/^\s*入住\s*/, "").trim();
    if (!name) return false;
    const hotels = state.meta.hotels || (state.meta.hotels = []);
    const start = monthDay(day.date);
    let h = hotels.find((x) => x.stopId === stop.id);
    if (!h) h = hotels.find((x) => !x.stopId && start && monthDay(x.when) === start);
    const times = parseStayTimes(stop.note);
    const address = ((/^地址[:：]\s*(.+)$/m.exec(String(stop.note || "")) || [])[1] || "").trim();
    if (!h) {
      const stay = getStays().find((s) => s.stopId === stop.id);
      // Without a 退房 stop the stay runs through the last day; you still leave on that day
      const nightsLeft = state.days.length - 1 - state.days.indexOf(day);
      const nights = Math.max(1, Math.min(stay ? stay.nights : 1, nightsLeft));
      hotels.push({
        id: makeId("h"),
        when: hotelWhenText(dayIsoDate(day), nights),
        nights,
        name,
        address,
        note: "",
        phone: "",
        mapQuery: stop.mapQuery || name,
        stopId: stop.id,
        ...times
      });
      hotels.sort((x, y) => hotelStartIso(x).localeCompare(hotelStartIso(y)));
      return true;
    }
    const prev = { ...h };
    h.stopId = stop.id;
    if (!before || before.title !== stop.title) h.name = name;
    if (before && before.mapQuery !== stop.mapQuery && stop.mapQuery) h.mapQuery = stop.mapQuery;
    if (before && before.note !== stop.note) {
      const old = parseStayTimes(before.note);
      if (times.checkIn !== old.checkIn) h.checkIn = times.checkIn;
      if (times.checkOut !== old.checkOut) h.checkOut = times.checkOut;
      const oldAddress = ((/^地址[:：]\s*(.+)$/m.exec(String(before.note || "")) || [])[1] || "").trim();
      if (address !== oldAddress) h.address = address;
    }
    if (start && monthDay(h.when) !== start) h.when = hotelWhenText(dayIsoDate(day), Number(h.nights) || 0);
    retargetHotelStops(prev, h);
    return JSON.stringify(prev) !== JSON.stringify(h);
  }

  // Days were re-dated or moved: the hotels keep to the day their 「入住」 stop is on
  function refreshHotelDates() {
    (state.meta.hotels || []).forEach((h) => {
      const found = h.stopId ? findStopAndDayById(h.stopId) : null;
      const start = found && monthDay(found.day.date);
      if (start && monthDay(h.when) !== start) h.when = hotelWhenText(dayIsoDate(found.day), Number(h.nights) || 0);
    });
  }

  // ---------- Now / next stop (top of the overview) ----------

  function sortedStops(day) {
    return [...((day && day.stops) || [])].sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  }

  // What matters right now: before the trip the first meeting point, during it the next stop.
  function getNowInfo() {
    const range = getTripDates();
    if (!range || !state.days.some((d) => d.stops.length)) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const DAY_MS = 86400000;
    const offset = Math.round((today - range.first) / DAY_MS);
    const totalDays = Math.round((range.last - range.first) / DAY_MS) + 1;
    if (offset >= totalDays) return null;
    // Nothing before departure day: the countdown above already covers it
    if (offset < 0) return null;

    // On day 1 until the flight leaves: the outbound flight comes first.
    const outbound = String((state.meta.flight && state.meta.flight.outbound) || "").trim();
    const departAt = timeToMinutes((/(\d{1,2}:\d{2})/.exec(outbound) || [])[1]);
    if (offset < 0 || (offset === 0 && outbound && departAt !== null && nowMinutes() < departAt)) {
      const day = state.days[0];
      const firstStop = sortedStops(day).find((s) => s.time) || sortedStops(day)[0];
      const label = offset === 0 ? "今天出發" : offset === -1 ? "明天出發" : `還有 ${-offset} 天出發`;
      if (!outbound) {
        if (!firstStop) return null;
        return { kind: "before", label, day, stop: firstStop, when: `${shortDate(day)} ${firstStop.time || ""}`.trim() };
      }
      const terminal = /TPE\s*T(\d)/i.exec(outbound);
      return {
        kind: "flight",
        label,
        day,
        stop: firstStop,
        flightText: outbound.replace(/^\d{1,2}\/\d{1,2}\s*/, ""),
        when: shortDate(day),
        airportQuery: terminal ? `Taoyuan International Airport Terminal ${terminal[1]}` : ""
      };
    }

    const day = state.days.find((d) => d.id === getTodayTripDayId());
    if (!day) return null;
    const now = nowMinutes();
    const ordered = sortedStops(day);
    const next = getNextStop(day);
    const current = [...ordered].reverse().find((s) => {
      const t = timeToMinutes(s.time);
      return t !== null && t <= now && (!next || s.id !== next.id);
    });
    const stay = getStayForDay(day.id);
    if (next) {
      return {
        kind: "next",
        label: "下一站",
        day,
        stop: next,
        when: next.time || "",
        until: formatUntil(timeToMinutes(next.time) - now),
        current: current && !current.done ? current : null,
        stay
      };
    }
    const tomorrow = state.days[state.days.indexOf(day) + 1];
    const first = tomorrow ? sortedStops(tomorrow).find((s) => s.time) || sortedStops(tomorrow)[0] : null;
    return {
      kind: "done-today",
      label: first ? "明天第一站" : "今天是最後一天",
      day: first ? tomorrow : day,
      stop: first,
      when: first ? `${shortDate(tomorrow)} ${first.time || ""}`.trim() : "",
      stay
    };
  }

  function renderNowCard() {
    const card = document.getElementById("nowCard");
    if (!card) return;
    const info = getNowInfo();
    if (!info) {
      card.hidden = true;
      card.innerHTML = "";
      delete card.dataset.key;
      return;
    }
    const stop = info.stop;
    // Paying usually happens where you are now, not where you are heading
    const logStop = info.kind === "next" ? info.current || stop : null;
    const key = JSON.stringify([info.kind, info.label, info.flightText, stop && stop.id, stop && stop.title, stop && stop.transit, info.until, info.current && info.current.id, info.stay && info.stay.name]);
    if (card.dataset.key === key && !card.hidden) return;
    card.dataset.key = key;
    card.hidden = false;
    if (info.kind === "flight") {
      const airportUrl = info.airportQuery
        ? `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination: info.airportQuery, travelmode: "transit" })}`
        : "";
      card.innerHTML = `
        <div class="now-head"><span class="now-label">${escapeHtml(info.label)}</span></div>
        <p class="now-title"><span class="now-time tabular">${escapeHtml(info.when)}</span>${escapeHtml(info.flightText)}</p>
        ${stop ? `<p class="now-line"><span class="now-tag">落地後</span>${escapeHtml(stop.transit || stop.title)}</p>` : ""}
        <div class="now-actions">
          ${airportUrl ? `<a class="btn btn-primary btn-sm" href="${airportUrl}" target="_blank" rel="noopener noreferrer">導航到機場</a>` : ""}
          <button type="button" class="btn btn-secondary btn-sm" data-now-day="${info.day.id}"${stop ? ` data-now-stop="${escapeHtml(stop.id)}"` : ""}>看第一天行程</button>
        </div>
      `;
      return;
    }
    const lines = [];
    if (stop && stop.transit) lines.push(`<p class="now-how"><span class="now-tag">怎麼去</span><span>${escapeHtml(stop.transit)}${timetableLinkHtml(stop, info.day)}</span></p>`);
    if (info.current) lines.push(`<p class="now-line"><span class="now-tag">現在</span>${escapeHtml(info.current.title)}</p>`);
    if (info.stay && info.kind !== "before") {
      lines.push(`<p class="now-line"><span class="now-tag">今晚住</span>${escapeHtml(info.stay.name)}</p>`);
    }
    card.innerHTML = `
      <div class="now-head">
        <span class="now-label">${escapeHtml(info.label)}</span>
        ${info.until ? `<span class="now-until tabular">${escapeHtml(info.until)}</span>` : ""}
      </div>
      ${
        stop
          ? `<p class="now-title"><span class="now-time tabular">${escapeHtml(info.when)}</span>${escapeHtml(stop.title)}</p>`
          : `<p class="now-title">今天的行程都走完了</p>`
      }
      ${lines.join("")}
      ${
        stop
          ? `<div class="now-actions">
              <a class="btn btn-primary btn-sm" href="${directionsUrl(null, stop)}" target="_blank" rel="noopener noreferrer">導航過去</a>
              <button type="button" class="btn btn-secondary btn-sm" data-now-day="${info.day.id}" data-now-stop="${escapeHtml(stop.id)}">看這天行程</button>
              ${logStop ? `<button type="button" class="btn btn-secondary btn-sm" data-now-log="${escapeHtml(logStop.id)}" aria-label="記一筆「${escapeHtml(logStop.title)}」的花費">¥ 記帳</button>` : ""}
            </div>`
          : ""
      }
    `;
  }

  // The title font sets 、。，． in a full-width box, so each gets a span that CSS
  // tightens. Whatever follows the first 、 or ， (「八日間。」) is set smaller,
  // and that 、 itself is dropped.
  function renderHeroTitle(el, title) {
    el.replaceChildren();
    let target = el;
    for (const part of String(title || "").split(/([、。，．])/)) {
      if (!part) continue;
      if (/^[、。，．]$/.test(part)) {
        const span = document.createElement("span");
        span.className = "hero-punct";
        span.textContent = part;
        if (target === el && (part === "、" || part === "，")) {
          // The first 、 or ， only marks where the smaller part starts; it isn't shown
          target = document.createElement("span");
          target.className = "hero-title-sub";
          el.append(target);
        } else {
          target.append(span);
        }
      } else {
        target.append(part);
      }
    }
    if (target !== el && !target.childNodes.length) target.remove();
  }

  const PLANE_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 11 22 2 13 21 11 13 3 11"></polygon></svg>`;
  const expandedHotels = new Set();
  let flightNoteOpen = false;

  function hotelDaySpanLabel(whenText, nights) {
    const m = /^(\d{1,2})\s*\/\s*(\d{1,2})/.exec(String(whenText || "").trim());
    if (!m || !state || !Array.isArray(state.days) || !state.days.length) return "";
    const target = `${Number(m[1])}/${Number(m[2])}`;
    const startIdx = state.days.findIndex((d) => {
      const dm = /^(\d{1,2})\s*\/\s*(\d{1,2})/.exec(String(d.date || "").trim());
      return dm && `${Number(dm[1])}/${Number(dm[2])}` === target;
    });
    if (startIdx < 0) return "";
    const startDay = state.days[startIdx].id;
    const n = Number(nights) || 0;
    if (n > 1) {
      const endDay = Math.min(state.days[state.days.length - 1].id, startDay + n - 1);
      return endDay > startDay ? `DAY ${startDay}–${endDay}` : `DAY ${startDay}`;
    }
    return `DAY ${startDay}`;
  }

  // ---------- Flight boarding passes (航班資訊) ----------

  // Airline logo marks (assets/airlines/*.png, cut from the trip owner's logo
  // files without the wordmarks), chosen from the flight number prefix.
  const AIRLINES = {
    CI: { zh: "中華航空", en: "China Airlines", logo: "assets/airlines/ci.png" },
    BR: { zh: "長榮航空", en: "EVA Air", logo: "assets/airlines/br.png" },
    JX: { zh: "星宇航空", en: "STARLUX", logo: "assets/airlines/jx.png" },
    IT: { zh: "台灣虎航", en: "tigerair Taiwan", logo: "assets/airlines/it.png" }
  };


  const FLIGHT_LEGS = [
    { key: "outbound", label: "去程" },
    { key: "inbound", label: "回程" }
  ];

  // "5/1 BR198 · TPE T2 08:50 → NRT T1 13:15" → structured leg (any piece may be missing)
  function parseFlightLeg(text) {
    const t = String(text || "").trim();
    if (!t) return null;
    const date = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(t);
    const flight = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/.exec(t.replace(/\b[A-Z]{3}\b/g, " "));
    const [left, right] = t.split(/→|->|—>|＞|>/);
    const end = (part) => {
      if (!part) return null;
      const codes = [...part.matchAll(/\b([A-Z]{3})\b/g)];
      const code = codes.length ? codes[codes.length - 1][1] : "";
      const term = /\bT\s?(\d)\b/i.exec(part);
      const time = /(\d{1,2}:\d{2})/.exec(part);
      return code || time ? { code, terminal: term ? `T${term[1]}` : "", time: time ? time[1] : "" } : null;
    };
    return {
      raw: t,
      month: date ? Number(date[1]) : null,
      day: date ? Number(date[2]) : null,
      carrier: flight ? flight[1] : "",
      number: flight ? flight[2] : "",
      from: end(left),
      to: right !== undefined ? end(right) : null
    };
  }

  // Edit form ⇄ flight line. Fields per leg: date, flight no., airline, from / to
  // airport + terminal + time. Saved back as the one-line form the pass reads.
  const FLIGHT_FIELD_KEYS = ["Date", "FlightNo", "FromCode", "FromTerm", "FromTime", "ToCode", "ToTerm", "ToTime"];

  function flightFieldsFromLine(text) {
    const leg = parseFlightLeg(text);
    const pad = (n) => String(n).padStart(2, "0");
    let date = "";
    if (leg && leg.month) {
      const trip = getTripDates();
      let year = trip ? trip.first.getFullYear() : new Date().getFullYear();
      if (trip && leg.month < trip.first.getMonth() + 1) year += 1;
      date = `${year}-${pad(leg.month)}-${pad(leg.day)}`;
    }
    const time = (t) => (t ? t.padStart(5, "0") : "");
    return {
      Date: date,
      FlightNo: leg && leg.carrier ? `${leg.carrier}${leg.number}` : "",
      FromCode: (leg && leg.from && leg.from.code) || "",
      FromTerm: (leg && leg.from && leg.from.terminal) || "",
      FromTime: time(leg && leg.from && leg.from.time),
      ToCode: (leg && leg.to && leg.to.code) || "",
      ToTerm: (leg && leg.to && leg.to.terminal) || "",
      ToTime: time(leg && leg.to && leg.to.time)
    };
  }

  function flightLineFromFields(f) {
    const up = (v) => String(v || "").trim().toUpperCase().replace(/\s+/g, "");
    const term = (v) => {
      const t = up(v).replace(/^T/, "");
      return t ? `T${t}` : "";
    };
    const md = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f.Date || "");
    const date = md ? `${Number(md[2])}/${Number(md[3])}` : "";
    const end = (code, t, time) => [up(code).slice(0, 3), term(t), time || ""].filter(Boolean).join(" ");
    const from = end(f.FromCode, f.FromTerm, f.FromTime);
    const to = end(f.ToCode, f.ToTerm, f.ToTime);
    const head = [date, up(f.FlightNo)].filter(Boolean).join(" ");
    const route = from || to ? `${from}${from && to ? " → " : to ? "→ " : ""}${to}` : "";
    return [head, route].filter(Boolean).join(" · ");
  }

  function readFlightFields(prefix) {
    const out = {};
    FLIGHT_FIELD_KEYS.forEach((k) => {
      out[k] = document.getElementById(`meta${prefix}${k}`).value;
    });
    return out;
  }

  function flightLegExtras(key) {
    const legs = (state.meta.flight && state.meta.flight.legs) || {};
    return legs[key] || {};
  }

  function legAirline(leg, extras) {
    const pick = extras.airline && extras.airline !== "auto" ? extras.airline : leg && leg.carrier;
    return AIRLINES[pick] ? { code: pick, ...AIRLINES[pick] } : null;
  }

  function passDateText(leg) {
    if (!leg || !leg.month) return "N/A";
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const trip = getTripDates();
    let year = trip ? trip.first.getFullYear() : null;
    // a return flight in January after a December departure belongs to the next year
    if (year && trip && leg.month < trip.first.getMonth() + 1) year += 1;
    return `${leg.day} ${MONTHS[leg.month - 1]}${year ? ` ${year}` : ""}`;
  }

  function boardingPassHtml(text, legInfo, index, total) {
    const leg = parseFlightLeg(text);
    const extras = flightLegExtras(legInfo.key);
    const airline = legAirline(leg, extras);
    const na = (v) => (v ? escapeHtml(v) : '<span class="bp-na">N/A</span>');
    const endHtml = (end, side) => `
      <div class="bp-end is-${side}">
        <span class="bp-code">${end && end.code ? escapeHtml(end.code) : "—"}</span>
        <span class="bp-when tabular">${[end && end.time, end && end.terminal].filter(Boolean).map(escapeHtml).join(" · ") || "&nbsp;"}</span>
      </div>`;
    const logo = airline
      ? `<span class="bp-airline has-logo is-${airline.code.toLowerCase()}"><img class="bp-logo" src="${airline.logo}" alt="${escapeHtml(`${airline.zh} ${airline.en}`)}" title="${escapeHtml(airline.zh)}" draggable="false" /></span>`
      : `<span class="bp-airline is-generic"><svg class="bp-mark" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13.2 21 6.5l-5.2 12.3-3.4-4.7L3 13.2z"></path><path d="M12.4 14.1 21 6.5"></path></svg><span class="bp-airline-name"><span class="bp-airline-en">${leg && leg.carrier ? escapeHtml(leg.carrier) : "FLIGHT"}</span></span></span>`;
    const parsedOk = leg && leg.from && leg.to && (leg.from.code || leg.to.code);
    const editable = !shareView.active;
    const editBtn = (field, value, label) =>
      editable
        ? `<button type="button" class="bp-value bp-edit" data-action="edit-pass" data-leg="${legInfo.key}" data-field="${field}" aria-label="編輯${label}">${na(value)}</button>`
        : `<span class="bp-value">${na(value)}</span>`;
    return `
      <article class="bp" data-leg="${legInfo.key}" aria-label="${legInfo.label}登機證" aria-roledescription="slide">
        <header class="bp-head">
          ${logo}
          <div class="bp-term">
            <span class="bp-label">${legInfo.label}${total > 1 ? ` · ${index + 1}/${total}` : ""}</span>
            <span class="bp-term-value tabular">${leg && leg.from && leg.from.terminal ? escapeHtml(leg.from.terminal.replace("T", "TERMINAL ")) : "TERMINAL N/A"}</span>
          </div>
        </header>
        ${
          parsedOk
            ? `<div class="bp-route">
                ${endHtml(leg.from, "from")}
                <svg class="bp-plane" viewBox="0 0 24 24" width="30" height="30" fill="currentColor" aria-hidden="true"><path d="M21.5 13.4 13 9.6V4.2a1.6 1.6 0 0 0-3.2 0v5.4l-7.6 3.8v1.9l7.6-1.9v4.1l-2 1.4v1.5l3.6-.9 3.6.9v-1.5l-2-1.4v-4.1l8.5 1.9z" transform="rotate(90 12 12)"/></svg>
                ${endHtml(leg.to, "to")}
              </div>`
            : `<p class="bp-raw">${escapeHtml(text)}</p>`
        }
        <div class="bp-tear" aria-hidden="true"></div>
        <dl class="bp-grid">
          <div><dt class="bp-label">FLIGHT</dt><dd class="bp-value tabular">${leg && leg.carrier ? escapeHtml(leg.carrier + leg.number) : na("")}</dd></div>
          <div><dt class="bp-label">DATE</dt><dd class="bp-value tabular">${passDateText(leg).replace("N/A", '<span class="bp-na">N/A</span>')}</dd></div>
          <div><dt class="bp-label">ZONE</dt><dd>${editBtn("zone", extras.zone, "登機區（Zone）")}</dd></div>
          <div><dt class="bp-label">SEAT</dt><dd>${editBtn("seat", extras.seat, "座位")}</dd></div>
        </dl>
      </article>`;
  }

  // Distance between two passes in the swipe track (pass width + gap)
  function passStep(track) {
    const passes = track.querySelectorAll(".bp");
    return passes.length > 1 ? passes[1].offsetLeft - passes[0].offsetLeft : Math.max(1, track.clientWidth);
  }

  function renderFlightPasses() {
    const wrap = document.getElementById("flightPasses");
    if (!wrap) return;
    const flight = state.meta.flight || {};
    const legs = FLIGHT_LEGS.map((l) => ({ ...l, text: String(flight[l.key] || "").trim() })).filter((l) => l.text);
    if (!legs.length) {
      wrap.innerHTML = `<p class="logistics-main bp-empty">尚未填寫航班</p>`;
      return;
    }
    const prevIndex = Number(wrap.dataset.index) || 0;
    const index = Math.min(prevIndex, legs.length - 1);
    wrap.innerHTML = `
      <div class="bp-track" role="region" aria-label="登機證${legs.length > 1 ? "，左右滑動切換去回程" : ""}">
        ${legs.map((l, i) => boardingPassHtml(l.text, l, i, legs.length)).join("")}
      </div>
      ${
        legs.length > 1
          ? `<div class="bp-dots" role="tablist" aria-label="切換航段">${legs
              .map(
                (l, i) =>
                  `<button type="button" class="bp-dot${i === index ? " is-active" : ""}" role="tab" aria-selected="${i === index}" data-pass-index="${i}">${l.label}</button>`
              )
              .join("")}</div>`
          : ""
      }`;
    wrap.dataset.index = String(index);
    if (index) {
      const track = wrap.querySelector(".bp-track");
      requestAnimationFrame(() => {
        track.scrollLeft = index * passStep(track);
      });
    }
  }

  function renderHotels() {
    const hotels = state.meta.hotels || [];
    const nights = hotels.reduce((sum, h) => sum + (Number(h.nights) || 0), 0);
    document.getElementById("hotelKicker").textContent = hotels.length
      ? `下榻住宿（${hotels.length} 間${nights ? `・共 ${nights} 晚` : ""}）`
      : "下榻住宿";
    document.getElementById("hotelList").innerHTML = hotels.length
      ? hotels
          .map((h, idx) => {
            const daySpan = hotelDaySpanLabel(h.when, h.nights);
            const whenMeta = [h.when, Number(h.nights) ? `${Number(h.nights)} 晚` : ""].filter(Boolean).join(" · ");
            const times = /入住\s*\d/.test(h.note || "") ? "" : stayTimesText(h);
            const sub = [h.address, times, h.note].filter(Boolean).join(" · ");
            const query = h.mapQuery || [h.name, h.address].filter(Boolean).join(" ");
            const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`;
            const phone = (h.phone || "").trim();
            const tel = phone.replace(/[^\d+]/g, "");
            const hasDetails = Boolean(sub || tel);
            const open = expandedHotels.has(idx);
            const phoneHtml = tel
              ? `<a class="hotel-phone tabular" href="tel:${tel.startsWith("+") ? tel : `+81${tel.replace(/^0/, "")}`}" aria-label="打電話給 ${escapeHtml(h.name || "住宿")}">☎ ${escapeHtml(phone)}</a>`
              : "";
            return `
              <div class="hotel-row${hasDetails ? " has-notes" : ""}" data-hotel-idx="${idx}">
                <div class="hotel-info">
                  ${
                    daySpan || whenMeta
                      ? `<div class="hotel-when tabular">${daySpan ? `<span class="hotel-day-tag">${escapeHtml(daySpan)}</span>` : ""}${whenMeta ? `<span>${escapeHtml(whenMeta)}</span>` : ""}</div>`
                      : ""
                  }
                  <p class="hotel-name">${escapeHtml(h.name || "未命名住宿")}</p>
                  ${
                    hasDetails
                      ? `<div class="stop-notes logistics-notes${open ? " is-open" : ""}">
                          <button type="button" class="stop-notes-toggle" data-action="toggle-hotel-notes" data-hotel-idx="${idx}" aria-expanded="${open}" aria-label="${open ? "收起住宿詳情" : "展開住宿詳情"}">
                            <span class="stop-notes-chevron" aria-hidden="true"></span>
                          </button>
                          <div class="stop-notes-body">
                            <div class="hotel-details">
                              ${sub ? `<p class="hotel-sub">${escapeHtml(sub)}</p>` : ""}
                              ${phoneHtml}
                            </div>
                          </div>
                        </div>`
                      : ""
                  }
                </div>
                <a class="stop-map-link hotel-nav" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="導航到 ${escapeHtml(h.name || "住宿")}">${PLANE_SVG}</a>
              </div>`;
          })
          .join("")
      : `<p class="logistics-detail">尚未填寫住宿，長按此區新增。</p>`;
  }

  // ---------- Date & Day Helpers ----------


  function getTripYear() {
    const cd = parseIsoDate(state && state.meta && state.meta.countdownDate);
    if (cd) return cd.getFullYear();
    const m = /(\d{4})/.exec(String((state && state.meta && state.meta.dateRange) || ""));
    return m ? Number(m[1]) : new Date().getFullYear();
  }

  function parseIsoDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "").trim());
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function formatDateToIso(d) {
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "";
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatIsoToDayLabel(iso) {
    const d = parseIsoDate(iso);
    if (!d) return "";
    return `${d.getMonth() + 1}/${d.getDate()} (${WEEKDAY_ZH[d.getDay()]})`;
  }

  function shiftIsoDate(iso, deltaDays) {
    const d = parseIsoDate(iso);
    if (!d) return "";
    d.setDate(d.getDate() + deltaDays);
    return formatDateToIso(d);
  }

  function diffIsoDays(fromIso, toIso) {
    const a = parseIsoDate(fromIso);
    const b = parseIsoDate(toIso);
    if (!a || !b) return null;
    return Math.round((b - a) / 86400000);
  }

  // Sync state.meta.dateRange from the first and last dated days.
  function syncDateRangeFromDays(preferredYear) {
    const year = Number(preferredYear) || getTripYear();
    const dated = state.days
      .map((day) => {
        const m = /^(\d{1,2})\s*\/\s*(\d{1,2})/.exec(String(day.date || ""));
        return m ? { month: Number(m[1]), day: Number(m[2]) } : null;
      })
      .filter(Boolean);
    if (!dated.length) return;
    const first = new Date(year, dated[0].month - 1, dated[0].day);
    const lastPart = dated[dated.length - 1];
    const last = new Date(year, lastPart.month - 1, lastPart.day);
    if (last < first) last.setFullYear(year + 1);
    const pad = (n) => String(n).padStart(2, "0");
    const firstStr = `${first.getFullYear()} / ${pad(first.getMonth() + 1)} / ${pad(first.getDate())} (${WEEKDAY_ZH[first.getDay()]})`;
    if (dated.length === 1 || first.getTime() === last.getTime()) {
      state.meta.dateRange = firstStr;
    } else {
      const lastYearPrefix = last.getFullYear() !== first.getFullYear() ? `${last.getFullYear()} / ` : "";
      const lastStr = `${lastYearPrefix}${pad(last.getMonth() + 1)} / ${pad(last.getDate())} (${WEEKDAY_ZH[last.getDay()]})`;
      state.meta.dateRange = `${firstStr} — ${lastStr}`;
    }
    refreshHotelDates();
  }

  // Renumber day.id sequentially (1..N) and keep customPhotos paired with their day.
  function renumberDaysAndPhotos() {
    const oldPhotos = getCustomPhotosForTrip(activeTripId);
    const nextPhotos = {};
    state.days.forEach((day, idx) => {
      const oldId = String(day.id);
      const newId = idx + 1;
      day.id = newId;
      if (oldPhotos[oldId]) nextPhotos[String(newId)] = oldPhotos[oldId];
    });
    const push = !shareView.active && window.TripCloud && typeof window.TripCloud.pushPhoto === "function"
      ? window.TripCloud.pushPhoto
      : null;
    const allKeys = new Set([...Object.keys(oldPhotos), ...Object.keys(nextPhotos)]);
    allKeys.forEach((k) => {
      if (k === HERO_PHOTO_KEY) return;
      const nextVal = nextPhotos[k] || null;
      if ((oldPhotos[k] || null) !== nextVal) {
        storeCustomPhoto(k, nextVal, activeTripId);
        if (push) push(k, nextVal, activeTripId);
      }
    });
  }

  let lastRenderedLandmarkId = "";

  function renderBrandMarkEl(markEl, iconId, brandText, hankoAuto) {
    if (!markEl) return;
    const visuals = window.TRIP_VISUALS;
    if (visuals && typeof visuals.renderBrandMark === "function") {
      markEl.innerHTML = visuals.renderBrandMark(iconId || visuals.DEFAULT_BRAND_ICON, brandText, hankoAuto);
    }
  }

  function getActiveCityInfo() {
    const visuals = window.TRIP_VISUALS;
    const fallback = {
      id: "tokyo",
      name: "東京都",
      shortName: "東京",
      prefecture: "東京都",
      enName: "Tokyo",
      lat: 35.6812,
      lng: 139.7671,
      defaultLandmark: "tokyo-tower"
    };
    if (!visuals || typeof visuals.getCity !== "function") return fallback;
    const meta = (state && state.meta) || {};
    if (meta.city) return visuals.getCity(meta.city);
    if (meta.landmark && typeof visuals.getLandmark === "function") {
      const lm = visuals.getLandmark(meta.landmark);
      if (lm && lm.cityId) return visuals.getCity(lm.cityId);
    }
    return visuals.getCity(visuals.DEFAULT_CITY);
  }

  function buildDefaultPlaceQuery(title) {
    const clean = String(title || "").trim();
    if (!clean) return "";
    const city = getActiveCityInfo();
    return `${clean} ${city.enName}`;
  }

  function isAutoDefaultPlaceQuery(query, title) {
    const q = String(query || "").trim();
    const t = String(title || "").trim();
    if (!q || !t) return false;
    if (q === `${t} Tokyo` || q === buildDefaultPlaceQuery(t)) return true;
    const visuals = window.TRIP_VISUALS;
    if (visuals && Array.isArray(visuals.CITIES)) {
      return visuals.CITIES.some((c) => q === `${t} ${c.enName}`);
    }
    return false;
  }

  function renderHeroLandmark(meta) {
    const svgEl = document.getElementById("heroLandmark");
    if (!svgEl) return;
    const hide = Boolean(meta && meta.hideLandmark);
    svgEl.toggleAttribute("hidden", hide);
    if (hide) {
      lastRenderedLandmarkId = "";
      return;
    }
    const visuals = window.TRIP_VISUALS;
    if (!visuals || typeof visuals.getLandmark !== "function") return;
    const lm = visuals.getLandmark(meta && meta.landmark);
    if (lastRenderedLandmarkId !== lm.id) {
      svgEl.innerHTML = lm.svg;
      svgEl.setAttribute("aria-label", lm.ariaLabel || lm.name);
      lastRenderedLandmarkId = lm.id;
    }
  }

  // ---------- Current weather for the trip's city (top of the overview) ----------
  // Kept on this device like the exchange rate, never in the trip. Only coordinates rounded
  // to about 1 km are sent to Open-Meteo (free, no key; credited in README.md).
  const WEATHER_KEY = "trip2japan_weather_v1"; // { place, temp, code, isDay, at, hours, days }
  const WEATHER_DAYS = 16; // today included; the most Open-Meteo has
  const WEATHER_REFRESH_MS = 15 * 60 * 1000; // how often Open-Meteo updates current conditions
  const WEATHER_RETRY_MS = 2 * 60 * 1000;
  const WEATHER_DATED_MS = 60 * 60 * 1000; // older than this: say what time it is from
  const WEATHER_MAX_AGE_MS = 3 * 60 * 60 * 1000; // older than this: no longer "now"

  let weather = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(WEATHER_KEY));
      if (saved && Number.isFinite(saved.temp) && Number.isFinite(saved.at)) return saved;
    } catch {
      /* ignore */
    }
    return null;
  })();
  let weatherTried = { place: "", at: 0 };
  let weatherFetching = false;

  // The city picked for the trip. A trip to a city that is not on the list has none:
  // go by where its stops are instead (the middle one, so an airport far away doesn't count).
  function getWeatherPlace() {
    if (isPlaceholder()) return null;
    const city = getActiveCityInfo();
    let place = { name: city.shortName, lat: city.lat, lng: city.lng };
    if (state.meta.hideLandmark) {
      const stops = state.days.flatMap((d) => d.stops).filter((s) => typeof s.lat === "number" && typeof s.lng === "number");
      const middle = (key) => stops.map((s) => s[key]).sort((a, b) => a - b)[Math.floor(stops.length / 2)];
      const elsewhere = !state.meta.city || !stops.some((s) => approxKm(s, city) < 100);
      if (stops.length && elsewhere) place = { name: "行程所在地", lat: middle("lat"), lng: middle("lng") };
      else if (!state.meta.city) return null;
    }
    return { ...place, id: `${place.lat.toFixed(2)},${place.lng.toFixed(2)}` };
  }

  // WMO weather code → [picture, words]
  function describeWeather(code) {
    if (code === 0) return ["clear", "晴"];
    if (code === 1) return ["partly", "晴時多雲"];
    if (code === 2) return ["partly", "多雲"];
    if (code === 3) return ["cloudy", "陰"];
    if (code === 45 || code === 48) return ["fog", "有霧"];
    if (code >= 51 && code <= 55) return ["drizzle", "毛毛雨"];
    if (code === 56 || code === 57 || code === 66 || code === 67) return ["rain", "凍雨"];
    if (code === 61) return ["drizzle", "小雨"];
    if (code === 63) return ["rain", "下雨"];
    if (code === 65) return ["rain", "大雨"];
    if (code === 71) return ["snow", "小雪"];
    if (code === 73 || code === 77) return ["snow", "下雪"];
    if (code === 75) return ["snow", "大雪"];
    if (code === 80 || code === 81) return ["rain", "陣雨"];
    if (code === 82) return ["rain", "強陣雨"];
    if (code === 85 || code === 86) return ["snow", "陣雪"];
    if (code >= 95 && code <= 99) return ["thunder", "雷雨"];
    return ["cloudy", ""];
  }

  // words: said aloud where the picture has no text next to it
  function weatherArt(kind, isDay, words = "") {
    const rays = (cx, cy, from, to, angles) =>
      angles.map((i) => {
        const a = (i * Math.PI) / 4;
        const at = (r) => `${(cx + Math.cos(a) * r).toFixed(1)} ${(cy + Math.sin(a) * r).toFixed(1)}`;
        return `M${at(from)} L${at(to)}`;
      }).join(" ");
    const sun = (cx, cy, r, angles) => `<circle class="wx-sun" cx="${cx}" cy="${cy}" r="${r}" /><path class="wx-ray" d="${rays(cx, cy, r + 4, r + 7.5, angles)}" />`;
    const moon = (shift = "") => `<path class="wx-moon" d="M27 8 A16 16 0 1 0 40 29 A13.5 13.5 0 0 1 27 8 Z"${shift} />`;
    const cloud = (shift = "") =>
      `<path class="wx-cloud" d="M14 37 A8 8 0 0 1 13.4 21.03 A11.5 11.5 0 0 1 35.6 19.6 A8.8 8.8 0 0 1 35 37 Z"${shift} />`;
    const up = ' transform="translate(0 -6)"';
    const low = ' transform="translate(-1 10) scale(0.88)"';
    const pictures = {
      clear: isDay ? sun(24, 24, 9.5, [0, 1, 2, 3, 4, 5, 6, 7]) : `${moon()}<path class="wx-star" d="M37 9 V15 M34 12 H40" />`,
      // two rays left out: they would stick out from behind the cloud
      partly: (isDay ? sun(32, 16, 7.5, [0, 1, 4, 5, 6, 7]) : moon(' transform="translate(18 0) scale(0.66)"')) + cloud(low),
      cloudy: `<path class="wx-cloud is-far" d="M14 37 A8 8 0 0 1 13.4 21.03 A11.5 11.5 0 0 1 35.6 19.6 A8.8 8.8 0 0 1 35 37 Z" transform="translate(17 1) scale(0.66)" />${cloud(low)}`,
      fog: `${cloud(up)}<path class="wx-mist" d="M8 37 H32 M37 37 H40 M14 43 H18 M23 43 H42" />`,
      drizzle: `${cloud(up)}<path class="wx-rain" d="M19 37 L17.5 41 M30 37 L28.5 41" />`,
      rain: `${cloud(up)}<path class="wx-rain" d="M15 36 L12.5 43 M22 36 L19.5 43 M29 36 L26.5 43 M36 36 L33.5 43" />`,
      snow: `${cloud(up)}<path class="wx-snow" d="M15 37 V37.01 M24 37 V37.01 M33 37 V37.01 M19.5 43 V43.01 M28.5 43 V43.01" />`,
      thunder: `${cloud(up)}<path class="wx-rain" d="M14 36 L11.5 43 M35 36 L32.5 43" /><path class="wx-bolt" d="M26 27 L20 37 H25 L22 45 L31 34 H25.5 L29 27 Z" />`
    };
    return `<svg class="weather-art" viewBox="0 0 48 48" data-weather="${kind}${isDay ? "" : "-night"}" ${words ? `role="img" aria-label="${words}"` : 'aria-hidden="true"'}>${pictures[kind]}</svg>`;
  }

  // When the weather on show was fetched, on this phone's clock
  function weatherClock() {
    const at = new Date(weather.at);
    return `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  }

  // Full hours still to come. Open-Meteo gives them in Japan time ("2027-01-07T14:00").
  function getComingHours() {
    return (Array.isArray(weather.hours) ? weather.hours : []).filter((h) => Date.parse(`${h.time}:00+09:00`) > Date.now());
  }

  function weatherRain(rain) {
    if (!Number.isFinite(rain)) return "";
    return `<span class="weather-rain tabular${rain >= 30 ? " is-likely" : ""}"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" role="img" aria-label="降雨機率"><path d="M12 2 C8 8 5 11.5 5 15 a7 7 0 0 0 14 0 C19 11.5 16 8 12 2 Z" /></svg>${rain}%</span>`;
  }

  // Hours side by side; midnight is where the next day starts
  function weatherStrip(hours) {
    const cells = hours.map((h, i) => {
      const [kind, words] = describeWeather(h.code);
      const time = h.time.slice(11);
      const label = i > 0 && time === "00:00" ? "明天" : time;
      return `<li class="weather-hour"><time class="weather-hour-time tabular">${escapeHtml(label)}</time>${weatherArt(kind, h.isDay, words)}<span class="weather-hour-temp tabular">${Math.round(h.temp)}°</span>${weatherRain(h.rain)}</li>`;
    });
    return `<ol class="weather-strip">${cells.join("")}</ol>`;
  }

  function weatherDayRow(date, forecast, tags, open) {
    const label = `<span class="weather-date tabular">${formatLedgerDate(date)}${tags ? `<span class="weather-day-tag">${tags}</span>` : ""}</span>`;
    if (!forecast) {
      const from = shiftIsoDate(date, 1 - WEATHER_DAYS); // the first day this date is within reach
      const when = from > todayIso() ? `${formatLedgerDate(from)} 起會有` : "";
      return `<div class="weather-day is-empty">${label}<span class="weather-words tabular"><span>還沒有預報</span>${when ? `<span class="weather-from">${when}</span>` : ""}</span></div>`;
    }
    const [kind, words] = describeWeather(forecast.code);
    const [low, high] = [Math.round(forecast.low), Math.round(forecast.high)];
    return `
      <details class="weather-day" data-date="${date}"${open ? " open" : ""}>
        <summary>
          ${label}
          ${weatherArt(kind, true)}
          <span class="weather-words"><span>${words}</span>${weatherRain(forecast.rain)}</span>
          <span class="weather-range tabular"><span class="weather-low" aria-label="最低 ${low} 度">${low}°</span><span aria-label="最高 ${high} 度">${high}°</span></span>
        </summary>
      </details>`;
  }

  // The sheet behind the weather line: the next 24 hours, the next 7 days, and whichever
  // days of the trip those leave out. A day opens to its own hours, drawn only then.
  function renderWeatherSheet() {
    const place = getWeatherPlace();
    const body = document.getElementById("weatherForecast");
    if (!place || !weather || weather.place !== place.id) return;
    const dated = Date.now() - weather.at > WEATHER_DATED_MS;
    document.getElementById("weatherModalTitle").textContent = `${place.name}天氣`;
    document.getElementById("weatherModalNote").textContent = `日本時間${dated ? ` · ${weatherClock()} 更新` : ""}`;

    const hours = getComingHours();
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); // in Japan
    const shown = JSON.stringify([weather.at, weather.place, hours.length, today, activeTripId]);
    if (body.dataset.shown === shown) return;
    body.dataset.shown = shown;
    const open = new Set([...body.querySelectorAll("details[open]")].map((el) => el.dataset.date));

    const forecasts = new Map((Array.isArray(weather.days) ? weather.days : []).map((d) => [d.date, d]));
    const trip = new Map(state.days.map((d) => [dayIsoDate(d), d.id]));
    const week = Array.from({ length: 7 }, (_, i) => shiftIsoDate(today, i));
    const rest = [...trip.keys()].filter((date) => date > week[6]).sort();
    const rows = (dates) =>
      dates
        .map((date) => {
          const tags = [date === today ? "今天" : "", trip.has(date) ? `DAY ${trip.get(date)}` : ""].filter(Boolean).join(" · ");
          return weatherDayRow(date, forecasts.get(date), tags, open.has(date));
        })
        .join("");
    body.innerHTML = `
      <section><h4 class="weather-heading">接下來 24 小時</h4>${weatherStrip(hours.slice(0, 24))}</section>
      <section><h4 class="weather-heading">未來 7 天</h4>${rows(week)}</section>
      ${rest.length ? `<section><h4 class="weather-heading">${week.some((date) => trip.has(date)) ? "其餘旅遊日期" : "旅遊日期"}</h4>${rows(rest)}<p class="weather-note">一週後的預報只適合參考，出發前再看一次。</p></section>` : ""}`;
    body.querySelectorAll("details[open]").forEach(fillWeatherDay);
  }

  // True when the hours have just been added
  function fillWeatherDay(el) {
    if (!el.open || el.childElementCount > 1) return false;
    const hours = getComingHours().filter((h) => h.time.startsWith(el.dataset.date));
    el.insertAdjacentHTML("beforeend", hours.length ? weatherStrip(hours) : `<p class="weather-note">這天沒有逐時資料。</p>`);
    return true;
  }

  function renderWeather() {
    const el = document.getElementById("heroWeather");
    if (!el) return;
    const place = getWeatherPlace();
    el.hidden = !place;
    if (!place) return;
    const age = weather && weather.place === place.id ? Math.abs(Date.now() - weather.at) : Infinity;
    let html;
    el.disabled = !(age < WEATHER_MAX_AGE_MS && getComingHours().length);
    if (document.getElementById("weatherModal").classList.contains("is-open")) renderWeatherSheet();
    if (age < WEATHER_MAX_AGE_MS) {
      const [kind, words] = describeWeather(weather.code);
      const from = age > WEATHER_DATED_MS ? `${weatherClock()} 的天氣` : "";
      html = `${weatherArt(kind, weather.isDay)}
        <span class="weather-temp tabular">${Math.round(weather.temp)}°C</span>
        <span class="weather-text"><span class="weather-city">${escapeHtml(place.name)}</span><span>${[words, from].filter(Boolean).join("・")}</span></span>`;
    } else {
      // Same height as with an answer, so nothing below moves when it arrives
      html = `<span class="weather-art is-empty">${weatherArt("cloudy", true)}</span>
        <span class="weather-temp is-empty">—</span>
        <span class="weather-text"><span class="weather-city">${escapeHtml(place.name)}</span><span>${weatherFetching ? "更新中…" : "暫時沒有天氣資料"}</span></span>`;
    }
    if (el.dataset.shown === html) return;
    el.dataset.shown = html;
    el.innerHTML = html;
  }

  // Open-Meteo's hourly answer is one list per value → one entry per hour
  function readWeatherHours(hourly) {
    if (!hourly || !Array.isArray(hourly.time)) return [];
    const at = (key, i) => (Array.isArray(hourly[key]) ? hourly[key][i] : undefined);
    return hourly.time
      .map((time, i) => ({
        time: String(time),
        temp: at("temperature_2m", i),
        code: at("weather_code", i),
        rain: at("precipitation_probability", i),
        isDay: at("is_day", i) !== 0
      }))
      .filter((h) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(h.time) && Number.isFinite(h.temp) && Number.isFinite(h.code));
  }

  function readWeatherDays(daily) {
    if (!daily || !Array.isArray(daily.time)) return [];
    const at = (key, i) => (Array.isArray(daily[key]) ? daily[key][i] : undefined);
    return daily.time
      .map((date, i) => ({
        date: String(date),
        code: at("weather_code", i),
        high: at("temperature_2m_max", i),
        low: at("temperature_2m_min", i),
        rain: at("precipitation_probability_max", i)
      }))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date) && [d.code, d.high, d.low].every(Number.isFinite));
  }

  async function refreshWeather() {
    const place = getWeatherPlace();
    if (!place || weatherFetching || document.hidden || navigator.onLine === false) return;
    // (an answer saved by v149–v150 has no days yet: ask again)
    if (weather && weather.days && weather.place === place.id && Math.abs(Date.now() - weather.at) < WEATHER_REFRESH_MS) return;
    if (weatherTried.place === place.id && Math.abs(Date.now() - weatherTried.at) < WEATHER_RETRY_MS) return;
    weatherTried = { place: place.id, at: Date.now() };
    weatherFetching = true;
    renderWeather();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 8000);
    try {
      const [latitude, longitude] = place.id.split(",");
      const query = new URLSearchParams({
        latitude,
        longitude,
        current: "temperature_2m,weather_code,is_day",
        hourly: "temperature_2m,weather_code,precipitation_probability,is_day",
        daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
        forecast_days: String(WEATHER_DAYS),
        timezone: "Asia/Tokyo"
      });
      const res = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: abort.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
      const { current: now, hourly, daily } = res.ok ? await res.json() : {};
      if (now && Number.isFinite(now.temperature_2m) && Number.isFinite(now.weather_code)) {
        weather = { place: place.id, temp: now.temperature_2m, code: now.weather_code, isDay: now.is_day !== 0, at: Date.now(), hours: readWeatherHours(hourly), days: readWeatherDays(daily) };
        try {
          localStorage.setItem(WEATHER_KEY, JSON.stringify(weather));
        } catch {
          /* private mode: fetched again next time */
        }
      }
    } catch {
      /* offline or no answer: tried again later */
    } finally {
      clearTimeout(timer);
      weatherFetching = false;
      syncWeather(); // the trip may have been switched to another city meanwhile
    }
  }

  function syncWeather() {
    renderWeather();
    refreshWeather();
  }

  function renderOverview() {
    const { meta } = state;
    syncWeather();
    const dateRangeText = String(meta.dateRange || "").trim();
    const dateRangeEl = document.getElementById("heroDateRange");
    const eyebrowEl = dateRangeEl && dateRangeEl.closest(".hero-eyebrow");
    if (dateRangeEl) dateRangeEl.textContent = dateRangeText;
    if (eyebrowEl) eyebrowEl.hidden = Boolean(meta.hideDateRange) || !dateRangeText;
    renderCountdown();
    renderHeroLandmark(meta);
    renderHeroMedia();
    renderHeroTitle(document.getElementById("heroTitle"), meta.title);
    const brandText = meta.brand || String(meta.title || "").replace(/[。.]$/, "").slice(0, 16) || DEFAULT_BRAND;
    document.getElementById("brandText").textContent = brandText;
    renderBrandMarkEl(
      document.getElementById("brandMark"),
      meta.brandIcon,
      brandText,
      meta.brandHankoAuto !== false
    );
    const cleanTitle = String(meta.title || DEFAULT_BRAND).replace(/[。.]$/, "").trim();
    if (cleanTitle) document.title = `${cleanTitle} — 極簡旅程指南 | Trip to Japan`;
    document.getElementById("heroSubtitle").textContent = meta.subtitle;
    const travelersEl = document.getElementById("heroTravelers");
    if (travelersEl) {
      const travelersText = String(meta.travelers || "").trim();
      travelersEl.textContent = travelersText;
      travelersEl.hidden = !travelersText;
    }

    const dayCount = state.days.length;
    const heroTripDaysEl = document.getElementById("heroTripDays");
    if (heroTripDaysEl) {
      heroTripDaysEl.textContent = dayCount > 1 ? `${dayCount} 天 ${dayCount - 1} 夜` : `${dayCount} 天`;
    }
    const overviewDaysKickerEl = document.getElementById("overviewDaysKicker");
    if (overviewDaysKickerEl) {
      overviewDaysKickerEl.textContent = `${dayCount} 日行程`;
    }
    const quickItinSubEl = document.getElementById("quickItinSub");
    if (quickItinSubEl) {
      const stripWeekday = (s) => String(s || "").replace(/\s*[（(][^)）]*[)）]/, "").trim();
      const d0 = state.days[0] ? stripWeekday(state.days[0].date) : "";
      const dLast = state.days.length > 1 ? stripWeekday(state.days[state.days.length - 1].date) : "";
      quickItinSubEl.textContent = d0 && dLast ? `${d0}–${dLast} 路線` : d0 ? `${d0} 路線` : `${dayCount} 日路線`;
    }

    const outbound = (meta.flight && meta.flight.outbound) || "";
    const inbound = (meta.flight && meta.flight.inbound) || "";
    const flightNote = (meta.flight && meta.flight.note) || "";
    const noteEl = document.getElementById("flightNote");
    const noteWrap = document.getElementById("flightNoteWrap");
    const noteToggle = document.getElementById("flightNoteToggle");
    const flightCard = document.getElementById("flightCard");
    renderFlightPasses();
    const isEmptyFlight = !outbound && !inbound;
    const noteText = flightNote || (isEmptyFlight ? "長按此區輸入去回程班機。" : "");
    noteEl.textContent = noteText;
    if (noteWrap) {
      noteWrap.hidden = !noteText;
      const open = isEmptyFlight || flightNoteOpen;
      noteWrap.classList.toggle("is-open", open);
      if (noteToggle) {
        noteToggle.hidden = isEmptyFlight;
        noteToggle.setAttribute("aria-expanded", String(open));
        noteToggle.setAttribute("aria-label", open ? "收起航班備註" : "展開航班備註");
      }
      if (flightCard) flightCard.classList.toggle("has-notes", Boolean(noteText) && !isEmptyFlight);
    } else {
      noteEl.hidden = !noteText;
    }

    renderHotels();
    renderNowCard();

    const allStops = state.days.flatMap((d) => d.stops);
    const doneStops = allStops.filter((s) => s.done).length;
    document.getElementById("metricProgress").textContent = `${doneStops} / ${allStops.length}`;

    renderSpendMetric();

    const totalChecks = state.checklist.length;
    const doneChecks = state.checklist.filter((c) => c.done).length;
    const pct = totalChecks ? Math.round((doneChecks / totalChecks) * 100) : 0;
    document.getElementById("metricChecklist").textContent = `${pct}%`;

    const overviewDaysEl = document.getElementById("overviewDaysList");
    if (overviewDaysEl) {
      overviewDaysEl.innerHTML = state.days
        .map((day) => {
          const total = day.stops.length;
          const done = day.stops.filter((s) => s.done).length;
          const status = total && done === total ? "is-complete" : done > 0 ? "is-partial" : "";
          return `
            <li class="tl-item ${status}">
              <button type="button" class="tl-node" data-jump-day="${day.id}">
                <span class="tl-dot" aria-hidden="true">${status === "is-complete" ? "✓" : day.id}</span>
                <span class="tl-body">
                  <span class="tl-date tabular">${escapeHtml(day.date || `DAY ${day.id}`)}</span>
                  <span class="tl-title">${escapeHtml(day.shortTitle)}</span>
                  <span class="tl-meta tabular">${done}/${total} 項</span>
                </span>
              </button>
            </li>
          `;
        })
        .join("");
    }
  }

  // ---------- Rendering: Itinerary ----------

  function getTodayTripDayId() {
    const day = getTripDayForDate(todayIso());
    return day ? day.id : null;
  }

  function renderDayStrip() {
    const strip = document.getElementById("dayStrip");
    const todayId = getTodayTripDayId();
    const dayPills = state.days
      .map((day) => {
        const isActive = day.id === activeDayId;
        const isToday = day.id === todayId;
        const allDone = day.stops.length > 0 && day.stops.every((s) => s.done);
        const classes = ["day-pill", isActive ? "is-active" : "", isToday ? "is-today" : "", allDone ? "is-complete" : ""]
          .filter(Boolean)
          .join(" ");
        const dateLabel = day.date ? escapeHtml(String(day.date).replace(/\s*[（(][^)）]*[)）]/, "")) : "";
        return `
          <button
            class="${classes}"
            type="button"
            role="tab"
            aria-selected="${isActive}"
            tabindex="${isActive ? "0" : "-1"}"
            data-day-id="${day.id}"
          >
            <span class="day-pill-num tabular">DAY ${day.id}${dateLabel ? ` · ${dateLabel}` : ""}</span>
            <span class="day-pill-title">${escapeHtml(day.shortTitle)}${isToday ? '<span class="day-pill-today">今天</span>' : ""}</span>
          </button>
        `;
      })
      .join("");
    // Adding days is the owner's; a shared copy is read-only
    const addBtn = shareView.active ? "" : `
      <button class="day-add-btn" type="button" data-action="add-day" aria-label="新增一天" title="新增一天">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <line x1="12" y1="5" x2="12" y2="19"></line>
          <line x1="5" y1="12" x2="19" y2="12"></line>
        </svg>
      </button>
    `;
    strip.innerHTML = dayPills + addBtn;
  }

  // Centre the active day inside the strip without moving the page itself.
  function scrollActiveDayPill(behavior = "smooth") {
    const strip = document.getElementById("dayStrip");
    const pill = strip && strip.querySelector(".day-pill.is-active");
    if (!pill || !strip.clientWidth) return;
    const left = pill.offsetLeft - (strip.clientWidth - pill.offsetWidth) / 2;
    strip.scrollTo({ left: Math.max(0, left), behavior });
  }

  function isItinFiltered() {
    return activeCategory !== "all" || searchQuery.trim() !== "";
  }

  function renderDayBanner() {
    const day = getActiveDay();
    const banner = document.getElementById("dayBanner");
    const dayCost = day.stops.reduce((sum, s) => sum + (Number(s.cost) || 0), 0);
    const doneCount = day.stops.filter((s) => s.done).length;
    const photoSrc = getDayPhoto(day);
    const hasPhoto = Boolean(photoSrc);
    const isCustomPhoto = !shareView.active && Boolean(customPhotos[photoStorageKey(day.id)]);
    const isToday = day.id === getTodayTripDayId();
    // DAY + date repeat the day row above, so phones hide that part (.day-meta-when)
    const whenText = [`DAY ${day.id}`, day.date].filter(Boolean).map(escapeHtml).join(" · ");
    // Group size (「（4 人團）」) is not shown on the day row
    const area = String(day.area || "").replace(/\s*[（(]\s*\d+\s*人團\s*[）)]\s*/g, "").trim();
    const metaHtml = area
      ? `<span class="day-meta-when">${whenText} · </span>${escapeHtml(area)}`
      : whenText;
    const hl = day.highlights || {};
    const tips = [
      ["拍照", hl.photo],
      ["購物", hl.shop],
      ["提醒", hl.tip]
    ]
      .filter(([, text]) => text)
      .map(([label, text]) => `<li class="day-tip"><span class="day-tip-label">${label}</span>${escapeHtml(text)}</li>`);

    // A plain shared copy shows neither the owner's ticks nor their cost estimates.
    const showDone = !shareView.active || isFollowing();
    const facts = [
      showDone ? `<span class="day-fact">完成 <strong class="tabular">${doneCount}/${day.stops.length}</strong></span>` : ""
    ].filter(Boolean);
    // The day's estimate sits on the right, just above the divider line
    const costHtml =
      dayCost > 0 && !shareView.active
        ? `<span class="day-fact day-cost">預估 <strong class="tabular">${formatJpy(dayCost)}</strong> <span class="day-fact-sub tabular">${formatTwd(dayCost)}</span></span>`
        : "";
    const stay = getStayForDay(day.id);

    const filtered = isItinFiltered();
    const hasMore = tips.length > 0;

    banner.innerHTML = `
      <div class="day-banner-inner${hasPhoto ? " has-photo" : ""}${isCustomPhoto ? " has-custom-photo" : ""}">
        <div class="day-banner-copy">
          <div class="day-banner-meta">
            <span class="tabular">${metaHtml}</span>
            ${isToday ? `<span class="day-today-badge">今天</span>` : ""}
          </div>
          <div class="day-banner-title-row">
            <h3 class="day-banner-title"${shareView.active ? "" : ' title="長按編輯這一天"'}>${escapeHtml(day.title)}</h3>
          </div>
          ${
            stay && !(shareView.active && day.hideStay)
              ? `<p class="day-stay${day.hideStay ? " is-hidden" : ""}"${shareView.active ? "" : ' title="長按可選擇是否顯示住宿"'} aria-label="${day.hideStay ? "當晚住宿已隱藏（長按顯示）" : `今晚住 ${escapeHtml(stay.name)}`}">
                  <svg class="day-stay-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3 10.5L12 3l9 7.5"></path>
                    <path d="M5 9.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"></path>
                  </svg>${day.hideStay ? "" : `<span>${escapeHtml(stay.name)}</span>`}
                </p>`
              : ""
          }
          <div id="dayNext" class="day-next-slot" hidden></div>
          ${
            tips.length
              ? `<div id="dayMore" class="day-more${itinBannerExpanded ? " is-expanded" : ""}">
                  <ul class="day-tips">${tips.join("")}</ul>
                </div>`
              : ""
          }
          ${
            hasMore || costHtml
              ? `<div class="day-banner-subrow">
                  ${
                    hasMore
                      ? `<button type="button" class="day-more-btn" data-action="toggle-banner-more" aria-expanded="${itinBannerExpanded}" aria-controls="dayMore" aria-label="備忘"><span class="day-more-chevron" aria-hidden="true"></span></button>`
                      : ""
                  }
                  ${costHtml}
                </div>`
              : ""
          }
          <div class="day-banner-footer">
            ${facts.length ? `<p class="day-facts">${facts.join("")}</p>` : `<span class="day-facts"></span>`}
            <div class="day-tools${itinToolsOpen ? " is-open" : ""}">
              <div id="dayToolsTray" class="day-tools-tray"${itinToolsOpen ? "" : " inert"}>
                <button
                  type="button"
                  class="day-tool-btn day-tool-photo"
                  data-action="pick-photo"
                  aria-label="${isCustomPhoto ? "更換這天的照片" : "加入這天的照片"}"
                  title="${isCustomPhoto ? "更換照片" : "加入照片"}"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="3"></rect>
                    <circle cx="8.5" cy="8.5" r="1.6"></circle>
                    <polyline points="21 15 16 10 5 21"></polyline>
                  </svg>
                </button>
                <button
                  type="button"
                  class="day-tool-btn${itinFiltersOpen ? " is-active" : ""}${filtered ? " has-dot" : ""}"
                  data-action="toggle-filters"
                  aria-expanded="${itinFiltersOpen}"
                  aria-controls="itinToolbar"
                  aria-label="搜尋與篩選"
                  title="搜尋與篩選"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
                    <circle cx="11" cy="11" r="7"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                  </svg>
                </button>
                <button
                  type="button"
                  class="day-tool-btn day-tool-map${itinMapOpen ? " is-active" : ""}"
                  data-action="toggle-map"
                  aria-expanded="${itinMapOpen}"
                  aria-controls="dayMapPanel"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                    <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>
                    <line x1="8" y1="2" x2="8" y2="18"></line>
                    <line x1="16" y1="6" x2="16" y2="22"></line>
                  </svg>
                  <span>${itinMapOpen ? "收起地圖" : "地圖"}</span>
                </button>
              </div>
              <button
                type="button"
                class="day-tool-btn day-tools-toggle${!itinToolsOpen && filtered ? " has-dot" : ""}"
                data-action="toggle-day-tools"
                aria-expanded="${itinToolsOpen}"
                aria-controls="dayToolsTray"
                aria-label="${itinToolsOpen ? "收起工具" : "展開工具：照片、搜尋、地圖"}"
                title="${itinToolsOpen ? "收起" : "更多工具"}"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="15 6 9 12 15 18"></polyline>
                </svg>
              </button>
            </div>
          </div>
        </div>
        ${
          hasPhoto
            ? `<div class="day-banner-photo${isCustomPhoto ? " is-custom" : ""}" title="長按更換或刪除照片"><img src="${escapeHtml(photoSrc)}" alt="${escapeHtml(day.title)}" loading="lazy" draggable="false" />${
                !isCustomPhoto && day.photoCaption
                  ? `<span class="day-banner-photo-caption">${escapeHtml(day.photoCaption)}</span>`
                  : ""
              }</div>`
            : ""
        }
      </div>
    `;
    updateNextStopUi();
  }

  // ---------- Today: which stop is next ----------

  function timeToMinutes(time) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(time || ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  function nowMinutes() {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  // The first stop still ahead today that isn't ticked off. Only on the trip day that is today.
  function getNextStop(day) {
    if (!day || day.id !== getTodayTripDayId()) return null;
    const now = nowMinutes();
    return (
      [...day.stops]
        .sort((a, b) => (a.time || "").localeCompare(b.time || ""))
        .find((s) => {
          const t = timeToMinutes(s.time);
          return !s.done && t !== null && t >= now;
        }) || null
    );
  }

  function formatUntil(mins) {
    if (mins <= 0) return "就是現在";
    if (mins < 60) return `${mins} 分後`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h} 小時 ${m} 分後` : `${h} 小時後`;
  }

  // Cheap refresh (no re-render): the banner chip and the list's "下一站" marker.
  function updateNextStopUi() {
    const next = getNextStop(getActiveDay());
    document.querySelectorAll("#timelineList .timeline-item").forEach((el) => {
      el.classList.toggle("is-next", Boolean(next) && el.dataset.stopId === next.id);
    });
    const slot = document.getElementById("dayNext");
    if (!slot) return next;
    if (!next) {
      slot.hidden = true;
      slot.innerHTML = "";
      delete slot.dataset.key;
      return null;
    }
    slot.hidden = false;
    const until = formatUntil(timeToMinutes(next.time) - nowMinutes());
    const key = `${next.id}|${next.time}|${next.title}|${until}`;
    // The 30-second refresh only touches the DOM when something changed (keeps focus on the chip)
    if (slot.dataset.key === key && slot.firstElementChild) return next;
    slot.dataset.key = key;
    slot.innerHTML = `
      <button type="button" class="day-next" data-action="jump-next" data-stop-id="${escapeHtml(next.id)}">
        <span class="day-next-label">下一站</span>
        <span class="day-next-time tabular">${escapeHtml(next.time)}</span>
        <span class="day-next-title">${escapeHtml(next.title)}</span>
        <span class="day-next-until tabular">${until}</span>
      </button>
    `;
    return next;
  }

  function findTimelineItem(stopId) {
    return document.querySelector(`#timelineList .timeline-item[data-stop-id="${CSS.escape(stopId)}"]`);
  }

  // Bring a stop to the top of the list (below the sticky day row, and the map when it is pinned).
  function scrollToStop(stopId, behavior = "smooth") {
    let item = findTimelineItem(stopId);
    if (!item && isItinFiltered()) {
      setItinFiltersOpen(false);
      item = findTimelineItem(stopId);
    }
    if (!item) return;
    selectStop(stopId, { panMap: true });
    syncItinOffsets();
    item.scrollIntoView({ behavior, block: "start" });
  }

  // Sticky offsets for CSS: the navbar + day row (and the pinned map on narrow screens).
  function syncItinOffsets() {
    const section = document.getElementById("itinerary");
    if (!section || activeView !== "itinerary") return;
    const nav = document.querySelector(".navbar");
    const stripWrap = section.querySelector(".day-strip-wrap");
    const mapCard = document.getElementById("dayMapPanel");
    const top = (nav ? nav.offsetHeight : 0) + (stripWrap ? stripWrap.offsetHeight : 0);
    section.style.setProperty("--itin-top", `${top}px`);
    const mapPinned = itinMapOpen && mapCard && window.matchMedia("(max-width: 960px)").matches;
    section.style.setProperty("--itin-map-h", `${mapPinned ? mapCard.offsetHeight : 0}px`);
  }

  // Line icons for the previous / next day buttons. They are kinds of days rather than
  // places, so any destination can use them; getDayIconKey picks one from the day's words
  // (a day can also set `icon` to one of these keys).
  const DAY_ICONS = {
    plane:
      '<path d="M3 13.2 21 6.5l-5.2 12.3-3.4-4.7L3 13.2z"></path><path d="M12.4 14.1 21 6.5"></path>',
    train:
      '<rect x="6" y="3" width="12" height="14" rx="3"></rect><path d="M6 11h12M12 3v8"></path><path d="M9 14h.01M15 14h.01"></path><path d="M9 17l-2 4M15 17l2 4M8 19.2h8"></path>',
    sun:
      '<path d="M3 18h18"></path><path d="M7 18a5 5 0 0 1 10 0"></path><path d="M12 6v3M5.6 9.6l1.8 1.8M18.4 9.6l-1.8 1.8"></path>',
    torii:
      '<path d="M3 6.2c3.2 1 14.8 1 18 0"></path><path d="M5 10h14"></path><path d="M7 7v13M17 7v13"></path><path d="M12 7.3V10"></path>',
    temple:
      '<path d="M12 2.5V5"></path><path d="M6 9.2C8.6 8.6 10.7 7.3 12 5c1.3 2.3 3.4 3.6 6 4.2z"></path><path d="M8.5 9.2V13M15.5 9.2V13"></path><path d="M3.8 16.6c2.4-.6 4-1.8 5-3.6h6.4c1 1.8 2.6 3 5 3.6z"></path><path d="M6.5 16.6V21M17.5 16.6V21M10 21v-2.2h4V21M4 21h16"></path>',
    castle:
      '<path d="M4 20l2-4h12l2 4H4z"></path><path d="M6.5 16v-3.5L5 11.5h14l-1.5 1V16"></path><path d="M8.5 11.5V8.5L7.5 7.5h9l-1 1v3"></path><path d="M9.5 7.5 12 4.5l2.5 3"></path>',
    lantern:
      '<path d="M9.5 3h5M9.5 21h5"></path><path d="M12 3v1.6M12 19.4V21"></path><ellipse cx="12" cy="12" rx="5.6" ry="7.4"></ellipse><path d="M6.7 9.4h10.6M6.7 14.6h10.6"></path>',
    fuji:
      '<path d="M2 19 9.6 8h4.8L22 19z"></path><path d="M7.4 11.2 9.6 12.6 12 11l2.4 1.6 2.2-1.4"></path>',
    wave:
      '<path d="M5 14.5c1.6-3.3 3.9-5 7-5s5.4 1.7 7 5"></path><path d="M12 9.5V4.8"></path><path d="M10.7 4.8h2.6"></path><path d="M2 18.5c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"></path>',
    flower:
      '<circle cx="12" cy="6.8" r="3"></circle><circle cx="16.95" cy="10.4" r="3"></circle><circle cx="15.05" cy="16.2" r="3"></circle><circle cx="8.95" cy="16.2" r="3"></circle><circle cx="7.05" cy="10.4" r="3"></circle><path d="M12 12h.01"></path>',
    snow:
      '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"></path><path d="M9.8 4.8 12 7l2.2-2.2M9.8 19.2 12 17l2.2 2.2M17.1 6.5l-.8 3 3 .8M6.9 17.5l.8-3-3-.8M6.9 6.5l.8 3-3 .8M17.1 17.5l-.8-3 3-.8"></path>',
    onsen:
      '<path d="M6 12.8c-1.9.9-3 2.1-3 3.5 0 2.6 4 4.2 9 4.2s9-1.6 9-4.2c0-1.4-1.1-2.6-3-3.5"></path><path d="M8 15c-1.5-1.8 1.4-3.2 0-5s1-2.9.2-4.4M12 15.6c-1.5-2 1.4-3.8 0-5.8s1-3.6.2-5.6M16 15c-1.5-1.8 1.4-3.2 0-5s1-2.9.2-4.4"></path>',
    park:
      '<circle cx="12" cy="10" r="7"></circle><circle cx="12" cy="10" r="1.4"></circle><path d="M12 3v5.6M12 11.4V17M5 10h5.6M13.4 10H19"></path><path d="M11 11 7.5 21M13 11l3.5 10M5.5 21h13"></path>',
    aquarium:
      '<path d="M2.5 12c2.2-3.5 4.9-5.2 8-5.2s5.6 1.7 7 5.2c-1.4 3.5-3.9 5.2-7 5.2s-5.8-1.7-8-5.2z"></path><path d="M17.5 12l4-3.8v7.6z"></path><path d="M6.8 11h.01M10.4 9.6c.9 1.6.9 3.2 0 4.8"></path>',
    museum:
      '<path d="M3 9.5 12 4l9 5.5z"></path><path d="M5.5 9.5V17M10 9.5V17M14 9.5V17M18.5 9.5V17"></path><path d="M4 17h16M3 20.5h18"></path>',
    tower:
      '<path d="M12 2v3"></path><path d="M10.6 5h2.8l.6 5h-4z"></path><path d="M8.6 10h6.8"></path><path d="M10 10c-.5 4.5-1.9 8-4.4 11M14 10c.5 4.5 1.9 8 4.4 11"></path><path d="M8.7 15.2h6.6M9.6 21a2.4 2.4 0 0 1 4.8 0"></path>',
    food:
      '<path d="M3 11.5h18c0 3.7-2.2 6.8-5.5 8.2h-7C5.2 18.3 3 15.2 3 11.5z"></path><path d="M10 11.5 18 3M13.8 11.5 20.5 5"></path>',
    shop:
      '<path d="M5.5 8.5h13l1 12h-15z"></path><path d="M9 11.5V7a3 3 0 0 1 6 0v4.5"></path>',
    city:
      '<path d="M3 21h18"></path><path d="M5 21V10.5l4-2V21"></path><path d="M9 21V4h6v17"></path><path d="M15 21V9l4 2v10"></path><path d="M11.5 8h1M11.5 12h1M11.5 16h1"></path>',
    pin:
      '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"></path><circle cx="12" cy="10" r="2.3"></circle>'
  };

  // What the day is about. The first rule that matches wins, so the more telling ones come first.
  const DAY_THEME_RULES = [
    ["plane", /回台|返台|返國|回國|回程|回家|機場|空港|搭機|飛機|航班|成田(?!山)|羽田|關空|新千歲|KIX|NRT|HND/i],
    ["sun", /日出|日落|夕陽|朝陽|夕日/],
    ["park", /環球影城|迪士尼|樂園|富士急|豪斯登堡|吉卜力公園|哈利波特|摩天輪|USJ|Disney|Universal Studios/i],
    ["aquarium", /水族館|海遊館|海生館|美麗海|美ら海|Aquarium/i],
    ["museum", /博物館|美術館|藝術|科學館|紀念館|資料館|展覽|teamLab|Museum/i],
    ["onsen", /溫泉|温泉|泡湯|錢湯|湯布院|由布院|有馬|草津|別府|城崎|登別|Onsen/i],
    ["snow", /滑雪|賞雪|玩雪|雪祭|雪場|雪地|樹冰|藏王|蔵王|二世古|合掌村|白川鄉|白川郷|Ski/i],
    ["castle", /大阪城|熊本城|名古屋城|首里城|二條城|二条城|金澤城|金沢城|姫路城|姬路城|松本城|青葉城|城堡|城跡|天守閣|守禮門|Castle/i],
    ["lantern", /淺草|浅草|雷門/],
    ["torii", /神宮|神社|大社|天滿宮|八幡宮|鳥居|稻荷|伏見|太宰府|嚴島|宮島|熱田|二見浦|Shrine/i],
    ["temple", /寺|清水|金閣|銀閣|五重塔|大佛|高野山|成田山|Temple/i],
    ["fuji", /富士|河口湖|忍野|箱根|阿蘇|嵐山|洞爺|立山|上高地|輕井澤|櫻島|湖|登山|健行|爬山|纜車|高原|峽谷|溪谷|瀑布|火山/],
    ["tower", /晴空塔|東京鐵塔|東京塔|通天閣|電視塔|港塔|展望台|瞭望台|夜景|藍天大廈|空中庭園|Skytree|Tower/i],
    ["lantern", /上野|祇園|產寧坂|産寧坂|二年坂|三年坂|道頓堀|新世界|大須|屋台|茶屋街|老街|古街|祭典|夏祭|花火|煙火/],
    ["flower", /櫻花|賞櫻|夜櫻|桜|梅花|紅葉|楓|銀杏|薰衣草|花海|花田|花園|公園|庭園|植物園|兼六園|富良野|美瑛/],
    ["wave", /海(?!鮮|關|外|報|道)|江之島|江ノ島|鎌倉|湘南|沖繩|沖縄|那霸|那覇|美國村|古宇利|小樽|松島|博多灣|糸島|台場|沙灘|浮潛|潛水|遊船|渡輪|運河|港(?!式|區)|Beach/i],
    ["shop", /購物|逛街|血拼|暢貨|百貨|商店街|藥妝|伴手禮|採買|Outlet|Shopping/i],
    ["food", /美食|拉麵|市場|壽司|燒肉|居酒屋|咖啡|甜點|夜市|小吃|料理|餐廳|吃到飽|海鮮|Food/i],
    ["train", /新幹線|移動日|拉車|搭車|電車|鐵道|自駕|包車/],
    ["city", /澀谷|渋谷|新宿|銀座|築地|池袋|秋葉原|原宿|表參道|六本木|梅田|難波|心齋橋|心斎橋|天神|中洲|薄野|狸小路|大通|河原町|三宮|國際通/]
  ];

  // Only says which city it is, so the day's own stops get a say before these do
  const DAY_PLACE_RULES = [
    ["temple", /京都|奈良|日光/],
    ["city", /東京|大阪|神戶|神戸|橫濱|横浜|名古屋|札幌|仙台|博多|福岡|金澤|金沢|熊本|廣島|広島|首爾|釜山|台北|香港|上海|曼谷|新加坡|市區|市中心|City/i]
  ];

  const matchDayIcon = (rules, text) => (rules.find(([, re]) => re.test(text)) || [""])[0];
  // 香港 and 上海 are cities, not a harbour and a sea
  const matchDayTheme = (text) => matchDayIcon(DAY_THEME_RULES, String(text || "").replace(/香港|上海/g, " "));

  // The key that comes up most often; the earliest one when tied
  function mostCommon(keys) {
    const counts = new Map();
    keys.filter(Boolean).forEach((key) => counts.set(key, (counts.get(key) || 0) + 1));
    return [...counts].reduce((best, item) => (item[1] > best[1] ? item : best), ["", 0])[0];
  }

  // The day's title first, then its stops, then the city it is in
  function getDayIconKey(day) {
    if (day.icon && DAY_ICONS[day.icon]) return day.icon;
    const idx = state.days.indexOf(day);
    const isFirst = idx === 0;
    const isTripEnd = state.days.length > 1 && (isFirst || idx === state.days.length - 1);
    const title = `${day.shortTitle || ""} ${day.title || ""}`;
    const stops = day.stops || [];
    const visits = stops.filter((s) => s.category !== "transit" && s.category !== "stay");
    const flies = () => stops.some((s) => s.category === "transit" && matchDayTheme(`${s.title} ${s.transit || ""}`) === "plane");
    return (
      (isFirst && /抵達|出發/.test(title) && "plane") ||
      matchDayTheme(title) ||
      matchDayTheme(day.area) ||
      (isTripEnd && (!stops.length || flies()) && "plane") ||
      mostCommon(visits.map((s) => matchDayTheme(s.title))) ||
      matchDayIcon(DAY_PLACE_RULES, `${title} ${day.area || ""}`) ||
      mostCommon(visits.map((s) => (s.category === "food" || s.category === "shop" ? s.category : ""))) ||
      "pin"
    );
  }

  function renderDayPager() {
    const pager = document.getElementById("dayPager");
    if (!pager) return;
    const idx = state.days.findIndex((d) => d.id === activeDayId);
    const prev = idx > 0 ? state.days[idx - 1] : null;
    const next = idx >= 0 && idx < state.days.length - 1 ? state.days[idx + 1] : null;
    const btn = (day, dir) => {
      if (!day) return `<span class="day-pager-spacer"></span>`;
      const icon = getDayIconKey(day);
      const name = `DAY ${day.id} · ${day.shortTitle}`;
      const label = dir === "prev" ? `← DAY ${day.id}` : `DAY ${day.id} →`;
      return `
        <button
          type="button"
          class="day-hop is-${dir}"
          data-day-id="${day.id}"
          data-dir="${dir}"
          aria-label="${dir === "prev" ? "前一天" : "下一天"}：${escapeHtml(name)}"
          title="${escapeHtml(name)}"
        >
          <span class="day-hop-orb" aria-hidden="true">
            <svg data-icon="${icon}" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${DAY_ICONS[icon]}</svg>
          </span>
          <span class="day-hop-label tabular" aria-hidden="true">${label}</span>
        </button>
      `;
    };
    pager.innerHTML = btn(prev, "prev") + btn(next, "next");
  }

  // The arrow sits behind the title, the notes themselves open underneath it
  function stopNotes(stop) {
    const lines = String(stop.note || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!lines.length) return { toggle: "", body: "" };
    // While searching, show the notes so the matching text is visible.
    const open = expandedNoteStops.has(stop.id) || searchQuery.trim() !== "";
    return {
      toggle: `<button type="button" class="stop-notes-toggle" data-action="toggle-notes" data-stop-id="${escapeHtml(stop.id)}" aria-expanded="${open}" aria-label="${notesLabel(open, lines.length)}"><span class="stop-notes-chevron" aria-hidden="true"></span></button>`,
      body: `
        <div class="stop-notes${open ? " is-open" : ""}">
          <div class="stop-notes-body"><ul class="stop-bullets">${lines.map((l) => `<li>${linkifyNote(l)}</li>`).join("")}</ul></div>
        </div>`
    };
  }

  function notesLabel(open, count) {
    return open ? "收起備註" : `展開備註（${count} 則）`;
  }

  function setNotesOpen(item, stopId, open) {
    if (open) expandedNoteStops.add(stopId);
    else expandedNoteStops.delete(stopId);
    const wrap = item && item.querySelector(".stop-notes");
    if (!wrap) return;
    wrap.classList.toggle("is-open", open);
    const btn = item.querySelector(".stop-notes-toggle");
    btn.setAttribute("aria-expanded", String(open));
    btn.setAttribute("aria-label", notesLabel(open, wrap.querySelectorAll(".stop-bullets li").length));
  }

  // A pasted link (a timetable, a booking) opens from the note; only its site is shown
  function linkifyNote(line) {
    const m = /https?:\/\/[^\s，。；、）)「」]+/.exec(line);
    if (!m) return linkifyAddress(line);
    let site = "";
    try {
      site = new URL(m[0]).hostname.replace(/^www\./, "");
    } catch {
      return escapeHtml(line);
    }
    return `${escapeHtml(line.slice(0, m.index))}<a class="stop-addr" href="${escapeHtml(m[0])}" target="_blank" rel="noopener noreferrer">${escapeHtml(site)} ↗</a>${escapeHtml(line.slice(m.index + m[0].length))}`;
  }

  // "地址：神宮前 4-24-14（…）" → the address part opens Google Maps (prefixed with active city if needed)
  function linkifyAddress(line) {
    const m = /^(地址\s*[:：]\s*)([^（(，,；;]+)(.*)$/.exec(line);
    if (!m) return escapeHtml(line);
    const addr = m[2].trim();
    if (!addr) return escapeHtml(line);
    const hasRegion = /東京|大阪|京都|福岡|沖繩|沖縄|札幌|北海道|名古屋|仙台|熊本|金澤|金沢|都|県|縣|府|市|道/.test(addr);
    const cityPrefix = getActiveCityInfo().prefecture || "東京都";
    const query = hasRegion ? addr : `${cityPrefix} ${addr}`;
    const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
    return `${escapeHtml(m[1])}<a class="stop-addr" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="在 Google Maps 開啟 ${escapeHtml(addr)}">${escapeHtml(addr)}</a>${escapeHtml(m[3])}`;
  }

  function getFilteredStops() {
    const day = getActiveDay();
    const query = searchQuery.trim().toLowerCase();
    return [...day.stops]
      .sort((a, b) => (a.time || "").localeCompare(b.time || ""))
      .filter((stop) => {
        if (activeCategory !== "all" && stop.category !== activeCategory) {
          return false;
        }
        if (query) {
          const hay = `${stop.title} ${stop.note} ${stop.transit}`.toLowerCase();
          return hay.includes(query);
        }
        return true;
      });
  }

  // ---------- Transit motion (交通動畫): a vehicle passes along a thin track ----------

  // Which vehicle a transit note describes. Order matters:
  // - "快速巴士 / 特急巴士" must match bus before express.
  // - "步行至 Busta 新宿" is walking to the terminal, not riding the bus yet.
  function transitVehicle(text) {
    const t = String(text || "");
    if (/航空|航班|JX\s?\d|飛機|班機/.test(t)) return "plane";
    if (/巴士|公車|客運|接駁車|ふじっ湖|[Bb]us(?!ta)/.test(t)) return "bus";
    if (/^(?:.*?)?(?:步行|走路|徒步)(?:至|前往|到|回)/.test(t)) return "walk";
    if (/Busta/.test(t)) return "bus";
    // "TX 淺草站步行約 5 分": walking from a station, not riding (no →, 搭, 轉, 直達)
    if (/步行|走路|徒步/.test(t) && !/→|搭|轉|直達/.test(t)) return "walk";
    if (/新幹線|特快|特急|N'?EX|Skyliner|HARUKA|はるか|Rapi:?t|ラピート|雷鳥|サンダーバード|Thunderbird|μSKY|ミュースカイ|ソニック|Sonic|快速/i.test(t)) {
      return "express";
    }
    if (/線|JR|TX|電車|地鐵|地下鐵|單軌|モノレール|ゆいレール|Yui-?Rail|市電|路面電車|嵐電|轉車|小田急|京急|京成|南海|阪急|京阪|近鐵|近鉄|阪神|西鐵|西鉄|名鐵|名鉄|搭/i.test(t)) {
      return "train";
    }
    if (/步行|走路|徒步/.test(t)) return "walk";
    return null;
  }

  const VEHICLE_LABELS = { express: "快速列車", train: "電車", bus: "公車／巴士", plane: "飛機", walk: "步行" };

  // Real line colours (official line / livery colours) so each train animation
  // and its badge read like the station signs. shape: "ring" = subway-style
  // circle symbol, "square" = JR / private railway symbol. body: lines whose
  // trains are painted all over in the line colour. Shared line names (東西線,
  // 南北線, 中央線) use `cities` so the active trip city's livery wins.
  const RAIL_LINES = [
    // --- Shinkansen & Airport Expresses ---
    { id: "SK_H", code: "北", name: "北陸新幹線", re: /北陸新幹線/, color: "#1A4D8F", shape: "square", body: "#FFFFFF", shared: "shinkansen" },
    { id: "SK_K", code: "九", name: "九州新幹線", re: /九州新幹線/, color: "#C8102E", shape: "square", body: "#FFFFFF", shared: "shinkansen" },
    { id: "SK_T", code: "東", name: "東北新幹線", re: /東北新幹線|はやぶさ/, color: "#008E62", shape: "square", body: "#FFFFFF", shared: "shinkansen" },
    { id: "SK", code: "新", name: "新幹線", re: /新幹線/, color: "#1F4FA2", shape: "square", body: "#FFFFFF", shared: "shinkansen", generic: true },
    { id: "NEX", code: "N'EX", name: "成田特快 N'EX", re: /N'?EX|成田特快|成田エクスプレス/, color: "#C8102E", shape: "square", body: "#FFFFFF", ink: "#16120d" },
    { id: "HARUKA", code: "遙", name: "JR 關空特急 HARUKA", re: /HARUKA|はるか|關空特急|関空特急/i, color: "#0072BC", shape: "square", body: "#FFFFFF" },
    { id: "RAPIT", code: "R", name: "南海特急 Rapi:t", re: /Rapi:?t|ラピート/i, color: "#1B3B82", shape: "square", body: "#1B3B82" },
    { id: "TBIRD", code: "雷", name: "特急雷鳥號 Thunderbird", re: /雷鳥|サンダーバード|Thunderbird/i, color: "#0068B7", shape: "square", body: "#FFFFFF" },
    { id: "MUSKY", code: "μ", name: "名鐵特急 μSKY", re: /μSKY|ミュースカイ|名鐵特急|名鉄特急/i, color: "#0067B1", shape: "square", body: "#FFFFFF" },

    // --- Tokyo / Kanto ---
    { id: "JY", code: "JY", name: "JR 山手線", re: /山手線/, color: "#9ACD32", shape: "square" },
    { id: "JC", code: "JC", name: "JR 中央線快速", re: /中央線/, color: "#F15A22", shape: "square", shared: "chuo", cities: ["tokyo"] },
    { id: "JB", code: "JB", name: "JR 總武線", re: /總武線|総武線/, color: "#FFD400", shape: "square" },
    { id: "G", code: "G", name: "東京Metro 銀座線", re: /銀座線/, color: "#F39700", shape: "ring", body: "#F39700" },
    { id: "M", code: "M", name: "東京Metro 丸之內線", re: /丸之內線|丸ノ内線|丸の内線/, color: "#E60012", shape: "ring", body: "#E60012" },
    { id: "H", code: "H", name: "東京Metro 日比谷線", re: /日比谷線/, color: "#9CAEB7", shape: "ring" },
    { id: "T", code: "T", name: "東京Metro 東西線", re: /東西線/, color: "#00A7DB", shape: "ring", shared: "tozai", cities: ["tokyo"] },
    { id: "C", code: "C", name: "東京Metro 千代田線", re: /千代田線/, color: "#009944", shape: "ring" },
    { id: "Y", code: "Y", name: "東京Metro 有樂町線", re: /有樂町線|有楽町線/, color: "#D7C447", shape: "ring" },
    { id: "Z", code: "Z", name: "東京Metro 半藏門線", re: /半藏門線|半蔵門線/, color: "#9B7CB6", shape: "ring" },
    { id: "N", code: "N", name: "東京Metro 南北線", re: /南北線/, color: "#00ADA9", shape: "ring", shared: "namboku", cities: ["tokyo"] },
    { id: "F", code: "F", name: "東京Metro 副都心線", re: /副都心線/, color: "#BB641D", shape: "ring" },
    { id: "A", code: "A", name: "都營淺草線", re: /淺草線|浅草線/, color: "#E85298", shape: "ring" },
    { id: "E", code: "E", name: "都營大江戶線", re: /大江戶線|大江戸線/, color: "#B6007A", shape: "ring" },
    { id: "TX", code: "TX", name: "筑波快線 TX", re: /TX|筑波快線|つくばエクスプレス/, color: "#1F4E9A", shape: "square" },
    { id: "OH", code: "OH", name: "小田急線", re: /小田急|片瀨江之島|片瀬江ノ島/, color: "#2288CC", shape: "square" },
    { id: "KS", code: "KS", name: "京成線／Skyliner", re: /京成|Skyliner/i, color: "#005AAA", shape: "square" },
    { id: "KK", code: "KK", name: "京急線", re: /京急/, color: "#E5171F", shape: "square" },

    // --- Osaka & Kyoto (Kansai) ---
    { id: "OSK_M", code: "M", name: "大阪Metro 御堂筋線", re: /御堂筋線/, color: "#E5171F", shape: "ring" },
    { id: "OSK_T", code: "T", name: "大阪Metro 谷町線", re: /谷町線/, color: "#522886", shape: "ring" },
    { id: "OSK_Y", code: "Y", name: "大阪Metro 四橋線", re: /四橋線|四つ橋線/, color: "#0078BA", shape: "ring" },
    { id: "OSK_C", code: "C", name: "大阪Metro 中央線", re: /中央線/, color: "#019A66", shape: "ring", shared: "chuo", cities: ["osaka"] },
    { id: "OSK_K", code: "K", name: "大阪Metro 堺筋線", re: /堺筋線/, color: "#814721", shape: "ring" },
    { id: "OSK_S", code: "S", name: "大阪Metro 千日前線", re: /千日前線/, color: "#E44D93", shape: "ring" },
    { id: "OSK_N", code: "N", name: "大阪Metro 長堀鶴見綠地線", re: /長堀鶴見綠地線|長堀鶴見緑地線/, color: "#A9CC51", shape: "ring" },
    { id: "JR_O", code: "O", name: "JR 大阪環狀線", re: /大阪環狀線|大阪環状線|環狀線|環状線/, color: "#E7342F", shape: "square" },
    { id: "JR_D", code: "D", name: "JR 奈良線", re: /奈良線/, color: "#A66A2C", shape: "square" },
    { id: "JR_E", code: "E", name: "JR 嵯峨野線", re: /嵯峨野線/, color: "#8763A3", shape: "square" },
    { id: "NANKAI", code: "NK", name: "南海電鐵", re: /南海(?!特急)/, color: "#0075C2", shape: "square" },
    { id: "HANKYU", code: "HK", name: "阪急電鐵", re: /阪急/, color: "#7B2431", shape: "square", body: "#7B2431" },
    { id: "KEIHAN", code: "KH", name: "京阪電車", re: /京阪/, color: "#008055", shape: "square" },
    { id: "KINTETSU", code: "KT", name: "近鐵電車", re: /近鐵|近鉄/, color: "#E60012", shape: "square" },
    { id: "HANSHIN", code: "HS", name: "阪神電車", re: /阪神/, color: "#1A5AA8", shape: "square" },
    { id: "KYT_K", code: "K", name: "京都市營 烏丸線", re: /烏丸線/, color: "#31A354", shape: "ring" },
    { id: "KYT_T", code: "T", name: "京都市營 東西線", re: /東西線/, color: "#E8523A", shape: "ring", shared: "tozai", cities: ["kyoto"] },
    { id: "RANDEN", code: "嵐", name: "嵐電（京福電鐵）", re: /嵐電|京福/, color: "#6A3A8E", shape: "square" },

    // --- Fukuoka & Kumamoto (Kyushu) ---
    { id: "FUK_K", code: "K", name: "福岡地鐵 機場線", re: /機場線|空港線/, color: "#F06E28", shape: "ring" },
    { id: "FUK_H", code: "H", name: "福岡地鐵 箱崎線", re: /箱崎線/, color: "#0072BC", shape: "ring" },
    { id: "FUK_N", code: "N", name: "福岡地鐵 七隈線", re: /七隈線/, color: "#009944", shape: "ring" },
    { id: "NISHITETSU", code: "西", name: "西鐵電車", re: /西鐵|西鉄/, color: "#0068B7", shape: "square" },
    { id: "KMT_TRAM", code: "電", name: "熊本市電", re: /熊本市電|市電|路面電車/, color: "#008248", shape: "square" },

    // --- Okinawa ---
    { id: "YUI", code: "ゆ", name: "沖繩都市單軌 Yui-Rail", re: /ゆいレール|Yui-?Rail|沖繩單軌|沖縄都市モノレール|單軌電車/i, color: "#D62828", shape: "ring" },

    // --- Sapporo (Hokkaido) ---
    { id: "SAP_N", code: "N", name: "札幌地鐵 南北線", re: /南北線/, color: "#00A968", shape: "ring", shared: "namboku", cities: ["sapporo"] },
    { id: "SAP_T", code: "T", name: "札幌地鐵 東西線", re: /東西線/, color: "#F39800", shape: "ring", shared: "tozai", cities: ["sapporo"] },
    { id: "SAP_H", code: "H", name: "札幌地鐵 東豐線", re: /東豐線|東豊線/, color: "#007BC7", shape: "ring" },
    { id: "JR_AP", code: "AP", name: "JR 快速 Airport", re: /快速\s*Airport|快速エアポート/i, color: "#0072BC", shape: "square" },

    // --- Nagoya (Chubu) ---
    { id: "NGO_H", code: "H", name: "名古屋地鐵 東山線", re: /東山線/, color: "#F6B319", shape: "ring" },
    { id: "NGO_M", code: "M", name: "名古屋地鐵 名城線", re: /名城線/, color: "#8B5DA5", shape: "ring" },
    { id: "NGO_S", code: "S", name: "名古屋地鐵 櫻通線", re: /櫻通線|桜通線/, color: "#C92434", shape: "ring" },
    { id: "NGO_T", code: "T", name: "名古屋地鐵 鶴舞線", re: /鶴舞線/, color: "#0093D0", shape: "ring" },
    { id: "MEITETSU", code: "名", name: "名鐵電車", re: /名鐵|名鉄/, color: "#D70C18", shape: "square", body: "#D70C18" },

    // --- Sendai (Tohoku) ---
    { id: "SDJ_N", code: "N", name: "仙台地鐵 南北線", re: /南北線/, color: "#00894C", shape: "ring", shared: "namboku", cities: ["sendai"] },
    { id: "SDJ_T", code: "T", name: "仙台地鐵 東西線", re: /東西線/, color: "#008FD5", shape: "ring", shared: "tozai", cities: ["sendai"] },
    { id: "SDJ_AP", code: "空", name: "仙台機場線", re: /仙台機場線|仙台空港アクセス/, color: "#1C75BC", shape: "square" }
  ];

  // Rail lines named in a transit note, in the order they appear.
  // For shared line names (東西線 / 南北線 / 中央線 / 新幹線), prefer explicit mention or active city.
  function railLinesIn(text) {
    const t = String(text || "");
    const activeCityId = getActiveCityInfo().id;
    const matches = RAIL_LINES.map((line) => ({ line, at: t.search(line.re) })).filter((m) => m.at >= 0);
    const byShared = new Map();
    const result = [];
    matches.forEach((m) => {
      if (!m.line.shared) {
        result.push(m);
        return;
      }
      const key = m.line.shared;
      const existing = byShared.get(key);
      let score = m.line.generic ? 0 : 1;
      if (Array.isArray(m.line.cities)) {
        const isCityMatch = m.line.cities.includes(activeCityId);
        const explicitCityPrefix =
          (m.line.cities.includes("tokyo") && /東京|JR/.test(t)) ||
          (m.line.cities.includes("osaka") && /大阪/.test(t)) ||
          (m.line.cities.includes("kyoto") && /京都/.test(t)) ||
          (m.line.cities.includes("sapporo") && /札幌/.test(t)) ||
          (m.line.cities.includes("sendai") && /仙台/.test(t));
        score = (explicitCityPrefix ? 4 : 0) + (isCityMatch ? 2 : 0) + (m.line.cities.includes("tokyo") ? 1 : 0);
      }
      if (!existing || score > existing.score) {
        byShared.set(key, { ...m, score });
      }
    });
    byShared.forEach((m) => result.push(m));
    return result.sort((a, b) => a.at - b.at).map((m) => m.line);
  }

  function lineBadgeHtml(line) {
    return `<span class="line-badge is-${line.shape}" style="--line:${line.color}" title="${escapeHtml(line.name)}" aria-label="${escapeHtml(line.name)}">${escapeHtml(line.code)}</span>`;
  }

  function lineStyleAttrs(line) {
    if (!line) return "";
    const vars = [`--line:${line.color}`];
    if (line.body) vars.push(`--line-body:${line.body}`);
    if (line.ink) vars.push(`--line-ink:${line.ink}`);
    return ` data-line="${line.id}"${line.body ? " data-line-body" : ""} style="${vars.join(";")};`;
  }

  // Original line drawings (ink outline, paper fill, a vermilion accent), facing right.
  const VEHICLE_SVGS = {
    express:
      '<svg viewBox="0 0 86 20" width="86" height="20"><path d="M2 6.5h52c11 0 19 4 28 10.5v1H2z" class="v-body"/><path d="M57 8.2c6.5.4 12.5 3 17.5 6.8H57z" class="v-ink"/><path d="M8 10h40" class="v-windows"/><path d="M2 15h76" class="v-stripe"/><path d="M27 6.5v11.5" class="v-line"/></svg>',
    train:
      '<svg viewBox="0 0 78 20" width="78" height="20"><rect x="2" y="4" width="34" height="13.5" rx="2.5" class="v-body"/><rect x="39" y="4" width="34" height="13.5" rx="3.5" class="v-body"/><path d="M6 8.5h26M43 8.5h24" class="v-windows"/><path d="M2 14h34M39 14h34" class="v-stripe"/><path d="M68.5 5.5v6.5h4" class="v-line"/></svg>',
    bus:
      '<svg viewBox="0 0 64 24" width="64" height="24"><rect x="17" y="2.2" width="16" height="2.4" rx="1" class="v-body"/><path d="M3 7.5A3 3 0 0 1 6 4.5h49a4 4 0 0 1 4 3.6l1.2 9.4H3z" class="v-body"/><rect x="7" y="7.2" width="9" height="4.8" rx="0.8" class="v-line"/><rect x="18.5" y="7.2" width="9" height="4.8" rx="0.8" class="v-line"/><rect x="30" y="7.2" width="9" height="4.8" rx="0.8" class="v-line"/><rect x="41.5" y="7.2" width="6.5" height="9.8" rx="0.8" class="v-line"/><path d="M50.5 7.2h7.6l.8 5.2h-8.4z" class="v-ink"/><path d="M3 14.5h38M48.5 14.5h11.3" class="v-stripe"/><circle cx="14.5" cy="18.2" r="3.1" class="v-wheel"/><circle cx="49" cy="18.2" r="3.1" class="v-wheel"/></svg>',
    plane:
      '<svg viewBox="0 0 54 22" width="54" height="22"><path d="M3 12.5c0-1.6 1.3-2.5 3-2.5h33l9 2c2.2.5 2.2 2.5 0 3l-9 1H6c-1.7 0-3-1.6-3-3.5z" class="v-body"/><path d="M19 10.5 27 3h4l-4 7.5M21 16l5 5h3.5l-2.5-5M4.5 10 2 5h3l5 5" class="v-body"/><path d="M12 13h22" class="v-windows"/></svg>'
  };

  // vehicles: one or more in travel order (the day preview chains them).
  // lines: the rail line for each vehicle (same order), so trains wear real colours.
  // Walking has no vehicle, so it draws nothing.
  function transitLaneHtml(vehicles, key, extraClass = "", lines = []) {
    const raw = Array.isArray(vehicles) ? vehicles : [vehicles];
    const lineList = Array.isArray(lines) ? lines : [lines];
    const list = raw.map((v, i) => ({ v, line: lineList[i] || null })).filter((x) => VEHICLE_SVGS[x.v]);
    if (!list.length) return "";
    const inner = list
      .map(({ v, line }, i) =>
        line
          ? `<span class="transit-vehicle" data-v="${v}"${lineStyleAttrs(line)}--seq:${i}">${VEHICLE_SVGS[v]}</span>`
          : `<span class="transit-vehicle" data-v="${v}" style="--seq:${i}">${VEHICLE_SVGS[v]}</span>`
      )
      .join("");
    const label = list.map(({ v, line }) => (line ? line.name : VEHICLE_LABELS[v])).join(" → ");
    return `<span class="transit-lane ${extraClass}" data-lane-key="${escapeHtml(key)}" data-count="${list.length}" title="${escapeHtml(label)}（點一下再看一次）"><span class="transit-track"></span>${inner}</span>`;
  }

  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function playLane(lane) {
    if (!lane || prefersReducedMotion()) return;
    lane.classList.remove("is-playing");
    void lane.offsetWidth; // restart the CSS animation
    lane.style.setProperty("--travel", `${lane.clientWidth + 96}px`);
    // How long the dashed track stays visible: the whole run, then it fades away again
    const count = Number(lane.dataset.count) || 1;
    lane.style.setProperty("--track-dur", `${((count - 1) * 2.4 + 4.2).toFixed(2)}s`);
    lane.classList.add("is-playing");
  }

  // Each lane plays by itself once per visit, when it scrolls into view; tapping replays it.
  const playedLanes = new Set();
  const laneObserver =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          (entries) => {
            const visible = entries.filter((en) => en.isIntersecting && en.intersectionRatio >= 0.6);
            visible.forEach((en, i) => {
              const lane = en.target;
              laneObserver.unobserve(lane);
              const key = lane.dataset.laneKey;
              if (playedLanes.has(key)) return;
              playedLanes.add(key);
              setTimeout(() => playLane(lane), 250 + i * 900);
            });
          },
          // ignore the strip under the phone's bottom tab bar (and the top nav)
          { threshold: [0.6], rootMargin: "-64px 0px -96px 0px" }
        )
      : null;

  function observeLanes(root) {
    if (!laneObserver || !root) return;
    root.querySelectorAll(".transit-lane[data-lane-key]").forEach((lane) => {
      if (!playedLanes.has(lane.dataset.laneKey)) laneObserver.observe(lane);
    });
  }

  function renderTimeline() {
    const list = document.getElementById("timelineList");
    const filtered = getFilteredStops();
    const addRow = `
      <button type="button" class="timeline-add" data-action="add-stop">
        <span class="timeline-add-icon" aria-hidden="true">＋</span>
        <span>新增景點到這天</span>
        ${filtered.length && !shareView.active ? `<span class="timeline-hint">長按景點可編輯</span>` : ""}
      </button>
    `;

    if (!filtered.length) {
      const day = getActiveDay();
      const message = day.stops.length && isItinFiltered()
        ? `沒有符合條件的行程。<button type="button" class="empty-state-link" data-action="clear-filters">清除篩選</button>`
        : "這天還沒有排行程。";
      list.innerHTML = `<div class="empty-state">${message}</div>${addRow}`;
      renderDayMap([]);
      return;
    }

    if (!filtered.some((s) => s.id === selectedStopId)) {
      const firstPlotted = filtered.find((s) => typeof s.lat === "number" && typeof s.lng === "number");
      selectedStopId = (firstPlotted || filtered[0]).id;
    }

    list.innerHTML =
      filtered
        .map((stop, idx) => {
          const catLabel = CATEGORY_LABELS[stop.category] || "景點";
          const prevStop = idx > 0 ? filtered[idx - 1] : null;
          const mapUrl = directionsUrl(prevStop, stop);
          const legText = prevStop ? `${idx}→${idx + 1}` : `→${idx + 1}`;
          const legLabel = prevStop
            ? `從第 ${idx} 站 ${prevStop.title} 導航到第 ${idx + 1} 站 ${stop.title}`
            : `從目前位置導航到 ${stop.title}`;
          const cost = Number(stop.cost) || 0;
          const costHtml =
            cost > 0
              ? `<button type="button" class="stop-cost" data-action="edit-stop-cost" data-stop-id="${escapeHtml(stop.id)}" aria-label="修改預估花費 ${formatJpy(cost)}">
                  <span class="stop-cost-jpy tabular">${formatJpy(cost)}</span>
                  <span class="stop-cost-twd tabular">${formatTwd(cost)}</span>
                </button>`
              : `<button type="button" class="stop-cost is-empty" data-action="edit-stop-cost" data-stop-id="${escapeHtml(stop.id)}">＋ 預估花費</button>`;
          const isSelected = stop.id === selectedStopId;
          const isCollapsed = stop.done && !expandedDoneStops.has(stop.id);
          const notes = stopNotes(stop);

          return `
            <article class="timeline-item${stop.done ? " is-done" : ""}${isCollapsed ? " is-collapsed" : ""}${isSelected ? " is-selected" : ""}${idx === filtered.length - 1 ? " is-last" : ""}" data-stop-id="${escapeHtml(stop.id)}"${stop.done ? ` aria-expanded="${!isCollapsed}"` : ""}>
              <div class="stop-rail" aria-hidden="true">
                <span class="stop-pin-badge" title="地圖編號 ${idx + 1}">${idx + 1}</span>
              </div>

              <div class="stop-body">
                <div class="stop-kicker">
                  <time class="stop-time tabular">${escapeHtml(stop.time)}</time>
                  <span class="stop-cat" data-cat="${escapeHtml(stop.category)}">${catLabel}</span>
                </div>
                <h4 class="stop-title">${escapeHtml(stop.title)}${notes.toggle}</h4>
                ${notes.body}
                ${
                  stop.transit
                    ? (() => {
                        const v =
                          transitVehicle(stop.transit) ||
                          (stop.category === "transit" ? transitVehicle(stop.title) : null);
                        const rails = v === "train" || v === "express" ? railLinesIn(stop.transit) : [];
                        const badges = rails.length ? `<span class="line-badges">${rails.map(lineBadgeHtml).join("")}</span>` : "";
                        return `<p class="stop-transit"${VEHICLE_SVGS[v] ? ` data-action="play-transit" role="button" tabindex="0"` : ""}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 10 20 15 15 20"></polyline><path d="M4 4v7a4 4 0 0 0 4 4h12"></path></svg>${badges}<span>${escapeHtml(stop.transit)}</span>${timetableLinkHtml(stop, getActiveDay())}</p>${transitLaneHtml(v, `${activeDayId}:${stop.id}`, "", rails.slice(0, 1))}`;
                      })()
                    : ""
                }
                <div class="stop-foot">
                  ${costHtml}
                  <div class="stop-actions">
                    <button
                      class="stop-log-btn"
                      type="button"
                      data-action="log-stop"
                      data-stop-id="${escapeHtml(stop.id)}"
                      aria-label="記一筆「${escapeHtml(stop.title)}」的花費"
                      title="記帳"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M6 4l6 8 6-8"></path>
                        <line x1="12" y1="12" x2="12" y2="21"></line>
                        <line x1="7" y1="14" x2="17" y2="14"></line>
                        <line x1="7" y1="18" x2="17" y2="18"></line>
                      </svg>
                    </button>
                    <a class="stop-map-link" href="${mapUrl}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(legLabel)}">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <polygon points="3 11 22 2 13 21 11 13 3 11"></polygon>
                      </svg>
                      <span class="nav-leg tabular">${legText}</span>
                    </a>
                  </div>
                </div>
              </div>

              <button
                class="check-circle${stop.done ? " is-checked" : ""}"
                type="button"
                data-action="toggle-stop"
                data-stop-id="${escapeHtml(stop.id)}"
                aria-pressed="${stop.done}"
                aria-label="${stop.done ? "取消完成" : "標記完成"} ${escapeHtml(stop.title)}"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="20 6 9 17 4 12"></polyline>
                </svg>
              </button>
            </article>
          `;
        })
        .join("") + addRow;

    renderDayMap(filtered);
    observeLanes(list);
    updateNextStopUi();
  }

  // Everything that changes when another day is picked, in one place.
  function setActiveDay(dayId, options = {}) {
    const { direction = 0, scroll = true } = options;
    if (!state.days.some((d) => d.id === dayId)) return;
    const changed = dayId !== activeDayId;
    activeDayId = dayId;
    renderDayStrip();
    renderDayBanner();
    renderTimeline();
    renderDayPager();
    scrollActiveDayPill();
    if (!changed) return;

    if (direction) {
      const cls = direction > 0 ? "is-entering-next" : "is-entering-prev";
      ["dayBanner", "timelineList", "dayPager"].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.remove("is-entering-next", "is-entering-prev");
        void el.offsetWidth; // restart the animation
        el.classList.add(cls);
      });
    }

    if (scroll && activeView === "itinerary") {
      // If the reader has scrolled down into the list, bring the new day's header back into view.
      const dayEl = document.getElementById("itinDay");
      const nav = document.querySelector(".navbar");
      const stripWrap = document.querySelector(".day-strip-wrap");
      if (dayEl) {
        const offset = (nav ? nav.offsetHeight : 0) + (stripWrap ? stripWrap.offsetHeight : 0) + 8;
        const top = dayEl.getBoundingClientRect().top + window.scrollY - offset;
        if (window.scrollY > top + 4) window.scrollTo({ top, behavior: "smooth" });
      }
    }
  }

  function stepActiveDay(delta) {
    const idx = state.days.findIndex((d) => d.id === activeDayId);
    const next = state.days[idx + delta];
    if (next) setActiveDay(next.id, { direction: delta });
    return Boolean(next);
  }

  function setItinFiltersOpen(open) {
    itinFiltersOpen = open;
    const toolbar = document.getElementById("itinToolbar");
    if (toolbar) toolbar.hidden = !open;
    if (!open && isItinFiltered()) {
      // Closing the panel drops the filter, so stops never stay hidden out of sight.
      activeCategory = "all";
      searchQuery = "";
      document.getElementById("stopSearchInput").value = "";
      document.querySelectorAll("#categoryFilter .filter-pill").forEach((el) => {
        el.classList.toggle("is-active", el.dataset.filter === "all");
      });
      renderTimeline();
    }
    renderDayBanner();
    // Jump straight into the search box with a mouse; on phones the pop-up keyboard would hide the list
    if (open && window.matchMedia("(hover: hover)").matches) {
      document.getElementById("stopSearchInput").focus({ preventScroll: true });
    }
  }

  function setItinMapOpen(open) {
    itinMapOpen = open;
    const section = document.getElementById("itinerary");
    if (section) section.classList.toggle("is-map-open", open);
    renderDayBanner();
    requestAnimationFrame(() => {
      syncItinOffsets();
      if (!open) return;
      if (leafletMap) leafletMap.invalidateSize();
      renderDayMap(getFilteredStops(), { refit: true });
    });
  }

  // ---------- Rendering: Daily Interactive Map & Virtual Route Map ----------

  // Extract coordinates directly from "lat, lng" or Google Maps URLs (!3d...!4d..., @lat,lng, ?q=lat,lng)
  function parseCoordsFromInput(raw) {
    const text = String(raw || "").trim();
    if (!text) return null;
    const valid = (lat, lng) =>
      Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
        ? { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }
        : null;

    // Google Maps place pin (!3dLAT!4dLNG) is more exact than @viewport
    const pinMatch = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text);
    if (pinMatch) return valid(Number(pinMatch[1]), Number(pinMatch[2]));

    const atMatch = /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(text);
    if (atMatch) return valid(Number(atMatch[1]), Number(atMatch[2]));

    const paramMatch = /[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(text);
    if (paramMatch) return valid(Number(paramMatch[1]), Number(paramMatch[2]));

    const directMatch = /^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/.exec(text);
    if (directMatch) return valid(Number(directMatch[1]), Number(directMatch[2]));

    return null;
  }

  function extractPlaceFromGmapsUrl(raw) {
    const text = String(raw || "").trim();
    const m = /google\.[^/]+\/maps\/place\/([^/@?]+)/i.exec(text);
    if (!m) return "";
    try {
      return decodeURIComponent(m[1].replace(/\+/g, " ")).trim();
    } catch {
      return m[1].replace(/\+/g, " ").trim();
    }
  }

  // ---------- Auto-geocoding for custom stops (Nominatim + Photon fallback) ----------

  const geocodeCache = new Map(); // queryKey -> { lat, lng } | null
  const geocodeAttempted = new Set(); // `${stop.id}|${signature}`
  const geocodePending = new Set(); // stop.id currently queued / fetching
  const geocodeQueue = [];
  let geocodeWorkerActive = false;

  function stopGeocodeSignature(stop) {
    return `${stop.title || ""}|${stop.mapQuery || ""}|${stop.note || ""}`;
  }

  function approxKm(a, b) {
    const dLat = (a.lat - b.lat) * 111;
    const dLng = (a.lng - b.lng) * 111 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
    return Math.hypot(dLat, dLng);
  }

  function getDayMapBias(day) {
    const collect = (stops) => stops.filter((s) => typeof s.lat === "number" && typeof s.lng === "number");
    const dayPlotted = day ? collect(day.stops || []) : [];
    const pool = dayPlotted.length ? dayPlotted : collect((state.days || []).flatMap((d) => d.stops || []));
    if (!pool.length) {
      const city = getActiveCityInfo();
      return { lat: city.lat, lng: city.lng };
    }
    const lat = pool.reduce((sum, s) => sum + s.lat, 0) / pool.length;
    const lng = pool.reduce((sum, s) => sum + s.lng, 0) / pool.length;
    return { lat, lng };
  }

  function cleanStopPlaceTitle(title) {
    let s = String(title || "").trim();
    const fromMatch = /^從\s*(.+?)\s*出發$/.exec(s);
    if (fromMatch) s = fromMatch[1];
    s = s.replace(/[（(][^）)]*[）)]/g, " ");
    s = s.replace(/^(?:抵達|入住|前往|出發前往|回到|返回|逛|吃|參觀|造訪)\s*/, "");
    return s.replace(/\s+/g, " ").trim();
  }

  function extractAddressFromNote(note) {
    const m = /(?:地址|住所)\s*[：:]\s*([^\n（(]+)/.exec(String(note || ""));
    return m ? m[1].trim() : "";
  }

  function buildGeocodeQueries(stop, day) {
    const queries = [];
    const add = (q) => {
      const cleaned = String(q || "").replace(/\s+/g, " ").trim();
      if (cleaned && !queries.includes(cleaned)) queries.push(cleaned);
    };

    const customMapQuery = String(stop.mapQuery || "").trim();
    if (customMapQuery && !isAutoDefaultPlaceQuery(customMapQuery, stop.title)) {
      const urlPlace = extractPlaceFromGmapsUrl(customMapQuery);
      if (urlPlace) add(urlPlace);
      else if (!/^https?:\/\//i.test(customMapQuery)) add(customMapQuery);
    }

    const noteAddr = extractAddressFromNote(stop.note);
    if (noteAddr) add(noteAddr);

    const cleanTitle = cleanStopPlaceTitle(stop.title);
    const city = getActiveCityInfo();
    if (cleanTitle) {
      add(`${cleanTitle} ${city.shortName}`);
      add(cleanTitle);
    }

    const areaRaw = String((day && day.area) || "")
      .replace(/[（(][^）)]*[）)]/g, "")
      .trim();
    const firstArea = areaRaw.split(/[·・、,/\s]+/).filter(Boolean)[0] || "";
    if (cleanTitle && firstArea && !cleanTitle.includes(firstArea)) {
      add(`${cleanTitle} ${firstArea}`);
    }

    if (cleanTitle && /[・·、/]/.test(cleanTitle)) {
      const firstPart = cleanTitle.split(/[・·、/]/)[0].trim();
      if (firstPart.length >= 2) add(firstPart);
    }

    if (stop.title && stop.title !== cleanTitle) add(stop.title);
    return queries.slice(0, 4);
  }

  function pickBestCandidate(candidates, bias) {
    if (!candidates.length) return null;
    if (!bias) return candidates[0];
    const nearby = candidates
      .map((c) => ({ ...c, dist: approxKm(c, bias) }))
      .filter((c) => c.dist <= 150)
      .sort((a, b) => a.dist - b.dist);
    return nearby.length ? { lat: nearby[0].lat, lng: nearby[0].lng } : { lat: candidates[0].lat, lng: candidates[0].lng };
  }

  async function queryNominatim(q, bias, countryCodes) {
    const params = new URLSearchParams({
      format: "jsonv2",
      limit: "5",
      "accept-language": "zh-TW,ja,en",
      q
    });
    if (countryCodes) params.set("countrycodes", countryCodes);
    if (bias) {
      const pad = 0.45;
      params.set("viewbox", `${(bias.lng - pad).toFixed(4)},${(bias.lat + pad).toFixed(4)},${(bias.lng + pad).toFixed(4)},${(bias.lat - pad).toFixed(4)}`);
    }
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      headers: { Accept: "application/json" }
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data
      .map((item) => ({ lat: Number(item.lat), lng: Number(item.lon) }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  }

  async function queryPhoton(q, bias) {
    const params = new URLSearchParams({ q, limit: "5" });
    if (bias) {
      params.set("lat", bias.lat.toFixed(4));
      params.set("lon", bias.lng.toFixed(4));
    }
    const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
      headers: { Accept: "application/json" }
    });
    if (!res.ok) return [];
    const data = await res.json();
    const feats = data && Array.isArray(data.features) ? data.features : [];
    return feats
      .map((f) => {
        const coords = f && f.geometry && Array.isArray(f.geometry.coordinates) ? f.geometry.coordinates : null;
        return coords ? { lat: Number(coords[1]), lng: Number(coords[0]) } : null;
      })
      .filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  }

  async function geocodePlaceQueries(queries, bias) {
    for (const q of queries) {
      const cacheKey = `${q}|${bias ? `${bias.lat.toFixed(1)},${bias.lng.toFixed(1)}` : ""}`;
      if (geocodeCache.has(cacheKey)) {
        const hit = geocodeCache.get(cacheKey);
        if (hit) return hit;
        continue;
      }
      let picked = null;
      try {
        let list = await queryNominatim(q, bias, "jp");
        if (!list.length) list = await queryNominatim(q, bias, "");
        picked = pickBestCandidate(list, bias);
      } catch {
        /* try fallback provider */
      }
      if (!picked) {
        try {
          const list = await queryPhoton(q, bias);
          picked = pickBestCandidate(list, bias);
        } catch {
          /* ignore network/offline errors */
        }
      }
      geocodeCache.set(cacheKey, picked);
      if (picked) return picked;
    }
    return null;
  }

  function findStopAndDayById(stopId) {
    for (const day of state.days || []) {
      const stop = (day.stops || []).find((s) => s.id === stopId);
      if (stop) return { day, stop };
    }
    return null;
  }

  async function drainGeocodeQueue() {
    if (geocodeWorkerActive) return;
    geocodeWorkerActive = true;
    try {
      while (geocodeQueue.length) {
        const job = geocodeQueue.shift();
        const live = findStopAndDayById(job.stopId);
        if (!live || typeof live.stop.lat === "number" || stopGeocodeSignature(live.stop) !== job.signature) {
          geocodePending.delete(job.stopId);
          continue;
        }
        const bias = getDayMapBias(live.day);
        const queries = buildGeocodeQueries(live.stop, live.day);
        const coords = queries.length ? await geocodePlaceQueries(queries, bias) : null;
        geocodePending.delete(job.stopId);

        // Re-check live state after async fetch so we never overwrite a newer edit
        const latest = findStopAndDayById(job.stopId);
        if (!latest || stopGeocodeSignature(latest.stop) !== job.signature) continue;

        if (coords) {
          latest.stop.lat = Number(coords.lat.toFixed(6));
          latest.stop.lng = Number(coords.lng.toFixed(6));
          if (!shareView.active) saveState();
          if (latest.day.id === activeDayId) {
            renderDayMap(getFilteredStops(), { refit: true });
          }
          if (job.notify) showToast(`已在地圖標記「${latest.stop.title}」`);
        } else {
          if (latest.day.id === activeDayId) renderDayMapFocus(getFilteredStops());
          if (job.notify) showToast(`找不到「${latest.stop.title}」位置，可於編輯補充地址或連結`);
        }

        if (geocodeQueue.length) {
          await new Promise((resolve) => setTimeout(resolve, 450));
        }
      }
    } finally {
      geocodeWorkerActive = false;
    }
  }

  function queueStopGeocode(stop, options = {}) {
    if (!stop || !stop.id) return;
    if (typeof stop.lat === "number" && typeof stop.lng === "number") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    // Try instant coordinate parsing from mapQuery or note first
    const instant = parseCoordsFromInput(stop.mapQuery) || parseCoordsFromInput(stop.note);
    if (instant) {
      stop.lat = instant.lat;
      stop.lng = instant.lng;
      if (!shareView.active) saveState();
      return;
    }

    const signature = stopGeocodeSignature(stop);
    const attemptKey = `${stop.id}|${signature}`;
    if (!options.force && (geocodeAttempted.has(attemptKey) || geocodePending.has(stop.id))) return;

    geocodeAttempted.add(attemptKey);
    geocodePending.add(stop.id);
    geocodeQueue.push({ stopId: stop.id, signature, notify: Boolean(options.notify) });
    drainGeocodeQueue();
  }

  function buildDayRouteUrl(stops) {
    const distinct = [];
    stops.forEach((item) => {
      const stop = item && item.stop ? item.stop : item;
      if (!stop) return;
      const hasCoords = typeof stop.lat === "number" && typeof stop.lng === "number";
      const val = hasCoords ? `${stop.lat},${stop.lng}` : stopPlaceQuery(stop);
      const key = hasCoords ? `${stop.lat.toFixed(4)},${stop.lng.toFixed(4)}` : val;
      if (!distinct.length || distinct[distinct.length - 1].key !== key) {
        distinct.push({ key, val });
      }
    });
    if (!distinct.length) {
      const city = getActiveCityInfo();
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${city.enName} Japan`)}`;
    }
    if (distinct.length === 1) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(distinct[0].val)}`;
    }
    const origin = distinct[0].val;
    const destination = distinct[distinct.length - 1].val;
    const waypoints = distinct
      .slice(1, -1)
      .map((p) => p.val)
      .join("|");
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}${waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : ""}&travelmode=transit`;
  }

  // ---------- Point-to-point directions (點到點導航) ----------

  // What Google Maps should look for: the curated search name if there is one
  // (shows a real place name), else the pin's coordinates, else the title.
  function stopPlaceQuery(stop) {
    if (stop.mapQuery && !/^https?:\/\//i.test(stop.mapQuery)) return stop.mapQuery;
    if (typeof stop.lat === "number" && typeof stop.lng === "number") return `${stop.lat},${stop.lng}`;
    return buildDefaultPlaceQuery(stop.title);
  }

  // fromStop null = start from wherever the phone is.
  function directionsUrl(fromStop, toStop, mode = "transit") {
    const params = new URLSearchParams({ api: "1", destination: stopPlaceQuery(toStop), travelmode: mode });
    if (fromStop) params.set("origin", stopPlaceQuery(fromStop));
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  // Numbers are the map pin numbers (position in the current list). "here" = current location.
  let routeFrom = "here";
  let routeTo = "1";
  let routeMode = "transit";
  let routeDayId = null; // the day the current choice belongs to

  function setRouteLegFor(stopId, filtered) {
    const idx = filtered.findIndex((s) => s.id === stopId);
    if (idx < 0) return;
    routeTo = String(idx + 1);
    routeFrom = idx > 0 ? String(idx) : "here";
  }

  function renderRoutePlanner(filtered) {
    const panel = document.getElementById("routePlanner");
    if (!panel) return;
    panel.hidden = !filtered.length;
    if (!filtered.length) return;
    if (routeDayId !== activeDayId) {
      routeDayId = activeDayId;
      setRouteLegFor(selectedStopId, filtered);
    }
    const max = filtered.length;
    if (!(Number(routeTo) >= 1 && Number(routeTo) <= max)) routeTo = String(Math.min(max, 2));
    if (routeFrom !== "here" && !(Number(routeFrom) >= 1 && Number(routeFrom) <= max)) routeFrom = "1";

    const short = (t) => (t.length > 14 ? `${t.slice(0, 14)}…` : t);
    const options = filtered
      .map((st, i) => `<option value="${i + 1}">${i + 1}　${escapeHtml(short(st.title))}</option>`)
      .join("");
    const fromEl = document.getElementById("routeFrom");
    const toEl = document.getElementById("routeTo");
    fromEl.innerHTML = `<option value="here">目前位置</option>${options}`;
    toEl.innerHTML = options;
    fromEl.value = routeFrom;
    toEl.value = routeTo;
    document.getElementById("routeMode").value = routeMode;
    updateRouteLink(filtered);
  }

  function updateRouteLink(filtered = getFilteredStops()) {
    const go = document.getElementById("routeGoBtn");
    if (!go || !filtered.length) return;
    const to = filtered[Number(routeTo) - 1];
    const from = routeFrom === "here" ? null : filtered[Number(routeFrom) - 1];
    const same = from && from === to;
    go.href = to ? directionsUrl(from, to, routeMode) : "#";
    go.classList.toggle("is-disabled", Boolean(same) || !to);
    go.setAttribute("aria-disabled", String(Boolean(same) || !to));
    const legSummary = `${routeFrom === "here" ? "目前位置" : routeFrom} → ${routeTo}`;
    document.getElementById("routeGoText").textContent = same ? "起點和終點相同" : `導航 ${legSummary}`;
    const peekEl = document.getElementById("routePlannerPeek");
    if (peekEl) peekEl.textContent = same ? "" : legSummary;
    if (to) {
      go.setAttribute(
        "aria-label",
        `用 Google Maps 導航：從${from ? `第 ${routeFrom} 站 ${from.title}` : "目前位置"}到第 ${routeTo} 站 ${to.title}`
      );
    }
  }

  function renderDayMapFocus(filtered) {
    const focusEl = document.getElementById("dayMapFocus");
    if (!focusEl) return;
    const idx = filtered.findIndex((s) => s.id === selectedStopId);
    const stop = idx >= 0 ? filtered[idx] : filtered[0];
    if (!stop) {
      focusEl.innerHTML = `<div class="day-map-focus-info"><div class="day-map-focus-sub">目前沒有可顯示的行程點</div></div>`;
      return;
    }
    const num = idx >= 0 ? idx + 1 : 1;
    const hasCoords = typeof stop.lat === "number" && typeof stop.lng === "number";
    const locStatusHtml = !hasCoords
      ? geocodePending.has(stop.id)
        ? `<div class="day-map-focus-sub">正在地圖上定位…</div>`
        : `<button type="button" class="day-map-locate-btn" data-action="locate-stop" data-stop-id="${escapeHtml(stop.id)}">尚未定位 · 補充地址或連結</button>`
      : "";
    focusEl.innerHTML = `
      <div class="day-map-focus-info">
        <div class="day-map-focus-title"><span class="day-map-focus-num">${num}</span>${escapeHtml(stop.time)} · ${escapeHtml(stop.title)}</div>
        ${stop.transit ? `<div class="day-map-focus-sub">${escapeHtml(stop.transit)}</div>` : ""}
        ${locStatusHtml}
      </div>
    `;
  }

  function renderVirtualMap(plottedStops) {
    const container = document.getElementById("dayVirtualMap");
    if (!container) return;

    if (!plottedStops.length) {
      container.innerHTML = `<div class="vmap-empty">此篩選條件下無座標點可顯示</div>`;
      return;
    }

    // Draw to the box's own shape so a tall desktop panel isn't letterboxed
    const box = container.getBoundingClientRect();
    const W = 380;
    const H = box.width > 0 && box.height > 0 ? Math.round(Math.min(680, Math.max(220, (W * box.height) / box.width))) : 300;
    const padX = 40;
    const padY = 40;

    // Half real geography, half rank order: a far-away leg (河口湖 → 東京) no longer
    // squashes the nearby stops into one blob, but north/east still read correctly.
    const lats = plottedStops.map((p) => p.stop.lat);
    const lngs = plottedStops.map((p) => p.stop.lng);
    const normalize = (vals) => {
      const min = Math.min(...vals);
      const span = Math.max(...vals) - min;
      const uniq = [...new Set(vals.map((v) => v.toFixed(4)))].sort((a, b) => Number(a) - Number(b));
      return vals.map((v) => {
        const linear = span > 0.0005 ? (v - min) / span : 0.5;
        const rank = uniq.length > 1 ? uniq.indexOf(v.toFixed(4)) / (uniq.length - 1) : 0.5;
        return linear * 0.5 + rank * 0.5;
      });
    };
    const nx = normalize(lngs);
    const ny = normalize(lats);

    const points = plottedStops.map((item, i) => ({
      ...item,
      x: plottedStops.length === 1 ? W / 2 : padX + nx[i] * (W - padX * 2),
      y: plottedStops.length === 1 ? H / 2 : H - padY - ny[i] * (H - padY * 2)
    }));

    // Push apart any stops still sitting on top of each other
    const MIN_GAP = 32;
    const clampX = (v) => Math.min(W - 22, Math.max(22, v));
    const clampY = (v) => Math.min(H - 22, Math.max(22, v));
    for (let pass = 0; pass < 60; pass++) {
      let moved = false;
      for (let i = 0; i < points.length; i++) {
        for (let j = i + 1; j < points.length; j++) {
          let dx = points[j].x - points[i].x;
          let dy = points[j].y - points[i].y;
          let dist = Math.hypot(dx, dy);
          if (dist >= MIN_GAP) continue;
          if (dist < 0.5) {
            const angle = (j * Math.PI) / 3 + 0.5;
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            dist = 1;
          }
          const push = (MIN_GAP - dist) / 2 + 0.5;
          const ux = dx / dist;
          const uy = dy / dist;
          points[i].x = clampX(points[i].x - ux * push);
          points[i].y = clampY(points[i].y - uy * push);
          points[j].x = clampX(points[j].x + ux * push);
          points[j].y = clampY(points[j].y + uy * push);
          moved = true;
        }
      }
      if (!moved) break;
    }

    const pathD = points
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");

    const gridLines =
      [1, 2, 3, 4]
        .map((k) => {
          const y = ((H / 5) * k).toFixed(1);
          return `<line x1="16" y1="${y}" x2="${W - 16}" y2="${y}" stroke="currentColor" stroke-opacity="0.06" stroke-width="1" />`;
        })
        .join("") +
      [1, 2, 3, 4]
        .map((k) => {
          const x = ((W / 5) * k).toFixed(1);
          return `<line x1="${x}" y1="16" x2="${x}" y2="${H - 16}" stroke="currentColor" stroke-opacity="0.06" stroke-width="1" />`;
        })
        .join("");

    // Only the selected stop carries a name, so labels never pile up; the rest show their number.
    // The selected node is drawn last so its name sits on top.
    const isSelectedPoint = (p) => (p.stop.id === selectedStopId ? 1 : 0);
    const nodesHtml = [...points]
      .sort((a, b) => isSelectedPoint(a) - isSelectedPoint(b))
      .map((p) => {
        const isSel = p.stop.id === selectedStopId;
        let labelHtml = "";
        if (isSel) {
          const label = p.stop.title.length > 14 ? p.stop.title.slice(0, 14) + "…" : p.stop.title;
          const labelY = p.y < 48 ? p.y + 30 : p.y - 22;
          const anchor = p.x < 110 ? "start" : p.x > W - 110 ? "end" : "middle";
          const labelX = anchor === "start" ? p.x - 10 : anchor === "end" ? p.x + 10 : p.x;
          labelHtml = `<text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${anchor}" class="vmap-label">${escapeHtml(label)}</text>`;
        }
        return `
          <g class="vmap-node${isSel ? " is-selected" : ""}" data-stop-id="${escapeHtml(p.stop.id)}" role="button" tabindex="0" aria-label="${p.num}. ${escapeHtml(p.stop.title)}">
            <title>${p.num}. ${escapeHtml(p.stop.time || "")} ${escapeHtml(p.stop.title)}</title>
            ${isSel ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="18" fill="var(--accent)" fill-opacity="0.18" />` : ""}
            <circle
              cx="${p.x.toFixed(1)}"
              cy="${p.y.toFixed(1)}"
              r="${isSel ? 13 : 11}"
              fill="${isSel ? "var(--accent)" : "var(--text-primary)"}"
              stroke="var(--bg-elevated)"
              stroke-width="2.5"
              opacity="${p.stop.done ? "0.55" : "1"}"
            />
            <text
              x="${p.x.toFixed(1)}"
              y="${(p.y + 4).toFixed(1)}"
              text-anchor="middle"
              font-size="10.5"
              font-weight="700"
              fill="${isSel ? "#ffffff" : "var(--bg-page)"}"
            >${p.num}</text>
            ${labelHtml}
          </g>
        `;
      })
      .join("");

    container.innerHTML = `
      <svg class="virtual-map-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="本日虛擬路線圖">
        ${gridLines}
        <text x="${W - 24}" y="28" text-anchor="end" font-size="10" font-weight="600" fill="var(--text-tertiary)" letter-spacing="0.08em">N ↑</text>
        ${points.length > 1 ? `<path d="${pathD}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-dasharray="5 5" stroke-opacity="0.65" stroke-linecap="round" stroke-linejoin="round" />` : ""}
        ${nodesHtml}
      </svg>
    `;
  }

  // ---------- Map libraries, loaded after the page is up ----------
  // Leaflet + MapLibre are ~1 MB from unpkg. Loading them as blocking tags held the whole app
  // (every list on every tab) until they arrived — painful on a weak subway signal. Now the page
  // renders straight away with the schematic route diagram, and the real map swaps in when ready.
  const MAP_STYLES = [
    { href: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", integrity: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" },
    { href: "https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.css", integrity: "sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK" }
  ];
  const MAP_SCRIPTS = [
    { src: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", integrity: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=", required: true },
    // MapLibre GL 5.x (latest UMD build; v6 is ESM-only) + Leaflet bridge: the OpenFreeMap vector basemap (raster fallback without them)
    { src: "https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.js", integrity: "sha384-nXMl9YiLoSG5KBPTFgvxVuIqQQcqIvo0bFrvoEaGJC6r7IibIzF1S36Zbf/sKBtL" },
    { src: "https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.4/leaflet-maplibre-gl.js", integrity: "sha384-tXYNKOHx4T02jMP7YYCtBxPIv1B5gaA5mcVPBzqMp6d7VzWzxJgI2aWF/nJLrQdS" }
  ];
  let mapLibsState = typeof window.L !== "undefined" ? "ready" : "idle"; // idle | loading | ready | failed
  let mapLibsPromise = null;

  function loadAsset(tag, attrs) {
    return new Promise((resolve, reject) => {
      const el = document.createElement(tag);
      Object.assign(el, attrs);
      el.crossOrigin = "anonymous";
      el.onload = () => resolve();
      el.onerror = () => reject(new Error(`failed: ${attrs.src || attrs.href}`));
      (tag === "link" ? document.head : document.body).appendChild(el);
    });
  }

  function loadMapLibs() {
    if (mapLibsPromise) return mapLibsPromise;
    if (mapLibsState === "ready") return (mapLibsPromise = Promise.resolve(true));
    mapLibsState = "loading";
    const styles = Promise.all(
      MAP_STYLES.map((st) => loadAsset("link", { rel: "stylesheet", href: st.href, integrity: st.integrity }).catch(() => {}))
    );
    // Scripts in order (the bridge needs both); only Leaflet itself is required
    const scripts = MAP_SCRIPTS.reduce(
      (chain, sc) =>
        chain.then(() =>
          loadAsset("script", { src: sc.src, integrity: sc.integrity }).catch((err) => {
            if (sc.required) throw err;
          })
        ),
      Promise.resolve()
    );
    mapLibsPromise = Promise.all([styles, scripts])
      .then(() => {
        mapLibsState = typeof window.L !== "undefined" ? "ready" : "failed";
        if (mapLibsState === "ready" && activeView === "itinerary") {
          renderDayMap(getFilteredStops(), { refit: true });
          requestAnimationFrame(() => {
            if (leafletMap) leafletMap.invalidateSize();
          });
        }
        return mapLibsState === "ready";
      })
      .catch(() => {
        mapLibsState = "failed";
        return false;
      });
    return mapLibsPromise;
  }

  function ensureLeafletMap() {
    if (typeof window.L === "undefined") return false;
    const mapEl = document.getElementById("dayLeafletMap");
    if (!mapEl) return false;
    if (!leafletMap) {
      leafletMap = window.L.map(mapEl, {
        zoomControl: true,
        scrollWheelZoom: false,
        attributionControl: true
      }).setView([35.6812, 139.7671], 12);

      syncLeafletBasemap();

      leafletLayerGroup = window.L.layerGroup().addTo(leafletMap);
    }
    return true;
  }

  // Basemap: OpenFreeMap vector tiles (Positron / Dark) rendered with
  // MapLibre GL inside Leaflet. Keyless, no Referer requirement, and themed
  // per light/dark mode. tile.openstreetmap.org blocks Referer-less requests
  // and CARTO now requires an API key, so neither is usable here.
  const OFM_STYLES = {
    light: "https://tiles.openfreemap.org/styles/positron",
    dark: "https://tiles.openfreemap.org/styles/dark"
  };
  const OFM_ATTRIBUTION =
    '<a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
  // Road-number shields and one-way arrows add clutter without helping a
  // walking itinerary, so they are hidden.
  const OFM_HIDDEN_LAYERS = /shield|highway_name_motorway|oneway/;

  // Fallback when WebGL / MapLibre is unavailable: Esri Light / Dark Gray
  // Canvas raster tiles (also keyless), base + label layers.
  const ESRI_CANVAS = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/";
  const ESRI_ATTRIBUTION = "&copy; Esri, HERE, Garmin, OpenStreetMap";

  function canUseVectorBasemap() {
    if (typeof window.maplibregl === "undefined" || typeof window.L.maplibreGL !== "function") {
      return false;
    }
    try {
      const canvas = document.createElement("canvas");
      return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
    } catch (err) {
      return false;
    }
  }

  function hideBasemapClutter(glMap) {
    const style = glMap.getStyle();
    if (!style || !style.layers) return;
    style.layers.forEach((layer) => {
      if (OFM_HIDDEN_LAYERS.test(layer.id) && glMap.getLayoutProperty(layer.id, "visibility") !== "none") {
        glMap.setLayoutProperty(layer.id, "visibility", "none");
      }
    });
  }

  function createEsriCanvasLayers(variant) {
    const opts = { attribution: ESRI_ATTRIBUTION, maxNativeZoom: 16, maxZoom: 19 };
    return [
      window.L.tileLayer(`${ESRI_CANVAS}World_${variant}_Gray_Base/MapServer/tile/{z}/{y}/{x}`, opts),
      window.L.tileLayer(`${ESRI_CANVAS}World_${variant}_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, {
        ...opts,
        attribution: ""
      })
    ];
  }

  function syncLeafletBasemap() {
    if (!leafletMap) return;
    const theme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    if (theme === leafletBaseTheme) return;

    if (leafletVectorLayer || (!leafletBaseLayers && canUseVectorBasemap())) {
      if (!leafletVectorLayer) {
        leafletVectorLayer = window.L.maplibreGL({
          style: OFM_STYLES[theme],
          attribution: OFM_ATTRIBUTION
        }).addTo(leafletMap);
        const glMap = leafletVectorLayer.getMaplibreMap();
        glMap.on("styledata", () => hideBasemapClutter(glMap));
      } else {
        leafletVectorLayer.getMaplibreMap().setStyle(OFM_STYLES[theme]);
      }
      leafletBaseTheme = theme;
      return;
    }

    if (!leafletBaseLayers) {
      leafletBaseLayers = {
        light: createEsriCanvasLayers("Light"),
        dark: createEsriCanvasLayers("Dark")
      };
    }
    if (leafletBaseTheme) {
      leafletBaseLayers[leafletBaseTheme].forEach((layer) => leafletMap.removeLayer(layer));
    }
    leafletBaseLayers[theme].forEach((layer) => layer.addTo(leafletMap));
    leafletBaseTheme = theme;
  }

  function renderLeafletMap(plottedStops, refit) {
    if (!ensureLeafletMap()) return false;

    leafletLayerGroup.clearLayers();
    leafletMarkersById.clear();

    if (!plottedStops.length) return true;

    const coords = [];
    const seenCoordCounts = new Map();

    plottedStops.forEach((item) => {
      const baseKey = `${item.stop.lat.toFixed(4)},${item.stop.lng.toFixed(4)}`;
      const dupCount = seenCoordCounts.get(baseKey) || 0;
      seenCoordCounts.set(baseKey, dupCount + 1);

      const offsetLat = dupCount > 0 ? dupCount * 0.00055 : 0;
      const offsetLng = dupCount > 0 ? dupCount * 0.00065 : 0;
      const latlng = [item.stop.lat + offsetLat, item.stop.lng + offsetLng];
      coords.push(latlng);

      const isSel = item.stop.id === selectedStopId;
      const icon = window.L.divIcon({
        className: "",
        html: `<div class="map-pin-marker${isSel ? " is-selected" : ""}${item.stop.done ? " is-done" : ""}">${item.num}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        popupAnchor: [0, -14]
      });

      const marker = window.L.marker(latlng, { icon, zIndexOffset: isSel ? 400 : 0 });
      marker.bindPopup(
        `<div class="map-popup-time">#${item.num} · ${escapeHtml(item.stop.time)}</div>
         <div class="map-popup-title">${escapeHtml(item.stop.title)}</div>
         ${item.stop.transit ? `<div class="map-popup-transit">${escapeHtml(item.stop.transit)}</div>` : ""}`,
        { closeButton: false, offset: [0, -2] }
      );
      marker.on("click", () => {
        selectStop(item.stop.id, { scrollToTimeline: true, panMap: false });
      });
      marker.addTo(leafletLayerGroup);
      leafletMarkersById.set(item.stop.id, marker);
    });

    if (coords.length > 1) {
      window.L.polyline(coords, {
        color: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#a63d26",
        weight: 3,
        opacity: 0.72,
        dashArray: "6 6",
        lineJoin: "round"
      }).addTo(leafletLayerGroup);
    }

    const coordSig = plottedStops.map((p) => `${p.stop.id}:${p.stop.lat.toFixed(4)},${p.stop.lng.toFixed(4)}`).join(";");
    const dayKey = `${activeDayId}|${activeCategory}|${searchQuery}|${coordSig}`;
    if (refit || dayKey !== lastRenderedMapDayKey) {
      lastRenderedMapDayKey = dayKey;
      if (coords.length === 1) {
        leafletMap.setView(coords[0], 14, { animate: false });
      } else {
        leafletMap.fitBounds(window.L.latLngBounds(coords), { padding: [34, 34], maxZoom: 15, animate: false });
      }
    }

    return true;
  }

  function renderDayMap(filteredStops, options = {}) {
    const titleEl = document.getElementById("dayMapTitle");
    const routeBtn = document.getElementById("dayRouteGmapsBtn");
    const leafletEl = document.getElementById("dayLeafletMap");
    const virtualEl = document.getElementById("dayVirtualMap");
    if (!leafletEl || !virtualEl) return;

    const plottedStops = [];
    filteredStops.forEach((stop, idx) => {
      if (typeof stop.lat !== "number" || typeof stop.lng !== "number") {
        queueStopGeocode(stop);
      }
      if (typeof stop.lat === "number" && typeof stop.lng === "number") {
        plottedStops.push({ stop, num: idx + 1 });
      }
    });

    if (titleEl) {
      titleEl.textContent = `路線地圖 · ${plottedStops.length} 處`;
    }
    if (routeBtn) {
      routeBtn.href = buildDayRouteUrl(filteredStops);
    }

    renderDayMapFocus(filteredStops);
    renderRoutePlanner(filteredStops);

    const canUseLeaflet = typeof window.L !== "undefined";
    const effectiveMode = mapMode === "real" && canUseLeaflet ? "real" : "virtual";

    document.querySelectorAll(".map-mode-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.mapMode === effectiveMode);
    });

    if (effectiveMode === "real") {
      leafletEl.hidden = false;
      virtualEl.hidden = true;
      renderLeafletMap(plottedStops, Boolean(options.refit));
    } else {
      leafletEl.hidden = true;
      virtualEl.hidden = false;
      renderVirtualMap(plottedStops);
    }
  }

  function selectStop(stopId, options = {}) {
    selectedStopId = stopId;
    const filtered = getFilteredStops();
    setRouteLegFor(stopId, filtered);

    document.querySelectorAll("#timelineList .timeline-item").forEach((el) => {
      el.classList.toggle("is-selected", el.dataset.stopId === stopId);
    });

    renderDayMap(filtered, { refit: false });

    const item = document.querySelector(`#timelineList .timeline-item[data-stop-id="${CSS.escape(stopId)}"]`);
    if (item) playLane(item.querySelector(".transit-lane"));

    if (options.panMap && mapMode === "real" && leafletMap && leafletMarkersById.has(stopId)) {
      const marker = leafletMarkersById.get(stopId);
      leafletMap.panTo(marker.getLatLng(), { animate: true, duration: 0.35 });
      marker.openPopup();
    }

    if (options.scrollToTimeline) {
      const target = document.querySelector(`#timelineList .timeline-item[data-stop-id="${CSS.escape(stopId)}"]`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  // ---------- Rendering: Budget & Converter ----------

  // Collapsed card summaries (收折時的摘要)
  function syncConverterFromJpy() {
    const jpyInput = document.getElementById("jpyInput");
    const twdInput = document.getElementById("twdInput");
    const taxFree = document.getElementById("taxFreeToggle").checked;
    const rate = getRate();

    const rawJpy = Number(jpyInput.value) || 0;
    const effectiveJpy = taxFree ? rawJpy / 1.1 : rawJpy;
    const twd = Math.round(effectiveJpy * rate);

    twdInput.value = twd;
    document.getElementById("taxStatusLabel").textContent = taxFree ? "含稅輸入（已扣 10% 稅）" : "含稅原價";
    document.getElementById("effectiveJpyHint").textContent = taxFree
      ? `退稅後 ${formatJpy(effectiveJpy)}`
      : "";
  }

  function syncConverterFromTwd() {
    const jpyInput = document.getElementById("jpyInput");
    const twdInput = document.getElementById("twdInput");
    const taxFree = document.getElementById("taxFreeToggle").checked;
    const rate = getRate();

    const twd = Number(twdInput.value) || 0;
    const baseJpy = rate > 0 ? twd / rate : 0;
    const displayJpy = Math.round(taxFree ? baseJpy * 1.1 : baseJpy);

    jpyInput.value = displayJpy;
    document.getElementById("effectiveJpyHint").textContent = taxFree
      ? `退稅後 ${formatJpy(baseJpy)}`
      : "";
  }

  function renderBudget() {
    const itineraryJpy = getItineraryTotalJpy();
    const fixed = getFixedExpenses();
    const fixedJpy = fixed.jpy;
    const grandTotalJpy = fixedJpy + itineraryJpy;
    const grandTotal = fixed.plus(moneyAt(itineraryJpy)); // NT$ at each expense's own rate
    const cap = Number(state.meta.budgetCapJpy) || 230000;
    const ratio = Math.min(100, Math.round((grandTotalJpy / cap) * 100));
    renderSpendMetric();

    renderRateStatus();
    document.getElementById("budgetTotalJpy").textContent = formatJpy(grandTotalJpy);
    document.getElementById("budgetCapText").textContent = `上限 ${formatJpy(cap)}`;
    document.getElementById("budgetTotalTwd").textContent = `${formatTwd(grandTotal)}（固定支出 ${formatJpy(fixedJpy)} ＋ 行程預估 ${formatJpy(itineraryJpy)}）`;

    const bar = document.getElementById("budgetProgressBar");
    bar.style.width = `${ratio}%`;
    bar.classList.toggle("is-over", grandTotalJpy > cap);

    const peek = document.getElementById("budgetPeek");
    if (peek) {
      const over = grandTotalJpy > cap;
      peek.innerHTML = `
        <span>${formatTwd(grandTotal)} / 上限 ${formatTwd(cap)} · <span class="${over ? "is-over" : ""}">${over ? `超出 ${formatTwd(grandTotal.plus(moneyAt(cap), -1).floor())}` : `${Math.round((grandTotalJpy / cap) * 100)}%`}</span></span>
        <span class="peek-bar${over ? " is-over" : ""}" aria-hidden="true"><span style="width: ${ratio}%"></span></span>`;
    }

    const list = document.getElementById("expenseList");
    const itineraryRow = `
      <button class="expense-row expense-row-btn" type="button" data-action="go-itinerary">
        <span class="expense-info">
          <span class="expense-name">${state.days.length} 日行程景點與餐飲預估</span>
          <span class="expense-cat">自動加總每日行程 · 點此到每日行程修改各站花費</span>
        </span>
        <span class="expense-amount tabular">
          <span class="expense-jpy">${formatJpy(itineraryJpy)}</span>
          <span class="expense-twd">${formatTwd(itineraryJpy)}</span>
        </span>
        ${CHEVRON_SVG}
      </button>
    `;

    const customRows = state.expenses
      .map((exp) => {
        const amount = formatEntryAmount(exp);
        return `
        <button class="expense-row expense-row-btn" type="button" data-action="edit-expense" data-expense-id="${escapeHtml(exp.id)}" aria-label="編輯「${escapeHtml(exp.name)}」">
          <span class="expense-info">
            <span class="expense-name">${escapeHtml(exp.name)}</span>
            <span class="expense-cat">${escapeHtml(exp.category)}</span>
            ${renderTagPills(exp.tags)}
          </span>
          <span class="expense-amount tabular">
            <span class="expense-jpy">${amount.main}</span>
            <span class="expense-twd">${amount.sub}</span>
          </span>
          ${CHEVRON_SVG}
        </button>
      `;
      })
      .join("");

    list.innerHTML =
      itineraryRow +
      (customRows || `<p class="ledger-muted budget-empty">還沒有固定支出。機票、住宿這類出發前就確定的花費，可以加在這裡。</p>`);
  }

  // ---------- Rendering: Travel Ledger (旅途記帳＋分帳) ----------

  const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];
  const LEDGER_CATEGORIES = ["餐飲", "交通", "購物", "門票體驗", "住宿", "其他"];
  const LEDGER_METHODS = ["現金", "信用卡", "Suica", "PayPay", "其他"];
  const SETTLE_METHODS = ["現金", "銀行轉帳", "LINE Pay", "街口支付", "其他"];
  const SETTLE_FILTER = "__settle";
  // Each category keeps one color everywhere (ring, legend, stats). Validated
  // for color-blind separation in light and dark, including the ring's wrap-around.
  const CATEGORY_COLOR_KEYS = { 餐飲: "food", 交通: "transit", 購物: "shop", 門票體驗: "ticket", 住宿: "stay", 其他: "other" };

  function categoryColor(cat) {
    return `var(--cat-${CATEGORY_COLOR_KEYS[cat] || "other"})`;
  }

  function todayIso() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function formatLedgerDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!m) return "未填日期";
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return `${d.getMonth() + 1}/${d.getDate()} (${WEEKDAYS_ZH[d.getDay()]})`;
  }

  // "2027-01-08" → "2027/01/08 星期五" (day cards)
  function formatCardDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!m) return "未填日期";
    return `${m[1]}/${m[2]}/${m[3]} 星期${WEEKDAYS_ZH[new Date(+m[1], +m[2] - 1, +m[3]).getDay()]}`;
  }

  function formatStamp(ts) {
    if (!ts) return "";
    return new Date(ts).toLocaleString("zh-TW", {
      hour12: false,
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  // ---------- Exchange rate ----------
  // Fetched once a day into this device's own storage, never into the trip: writing it to
  // the trip would count as an edit and could overwrite newer data from another phone.
  // A rate the user typed in (meta.rateLocked) always wins.
  const AUTO_RATE_KEY = "trip2japan_auto_rate_v1"; // { rate, date, fetchedOn }
  const RATE_SOURCES = [
    "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/jpy.min.json",
    "https://latest.currency-api.pages.dev/v1/currencies/jpy.min.json"
  ];
  const RATE_RETRY_MS = 10 * 60 * 1000;

  // Yen has been worth NT$0.15–0.35 for decades: anything far outside is a broken answer
  const isSaneRate = (rate) => rate > 0.05 && rate < 1;

  let autoRate = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(AUTO_RATE_KEY));
      if (saved && isSaneRate(Number(saved.rate))) return saved;
    } catch {
      /* ignore */
    }
    return null;
  })();
  let rateTriedAt = 0;
  let rateFetching = false;

  function getRate() {
    if (!state.meta.rateLocked && autoRate) return Number(autoRate.rate);
    return Number(state.meta.exchangeRate) || DEFAULT_RATE;
  }

  async function refreshRate({ force = false } = {}) {
    if (state.meta.rateLocked || rateFetching || navigator.onLine === false) return;
    if (!force && autoRate && autoRate.fetchedOn === todayIso()) return;
    if (!force && Date.now() - rateTriedAt < RATE_RETRY_MS) return;
    rateTriedAt = Date.now();
    rateFetching = true;
    try {
      for (const url of RATE_SOURCES) {
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 8000);
        try {
          const res = await fetch(url, { signal: abort.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
          const data = res.ok ? await res.json() : null;
          const rate = Math.round(Number(data && data.jpy && data.jpy.twd) * 10000) / 10000;
          if (!isSaneRate(rate)) continue;
          autoRate = { rate, date: /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : todayIso(), fetchedOn: todayIso() };
          try {
            localStorage.setItem(AUTO_RATE_KEY, JSON.stringify(autoRate));
          } catch {
            /* private mode: fetched again next time */
          }
          renderRateDependents();
          return;
        } catch {
          /* try the next source */
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      rateFetching = false;
      renderRateStatus();
    }
  }

  function renderRateDependents() {
    renderOverview();
    renderDayBanner();
    renderTimeline();
    renderBudget();
    renderLedger();
    // Leave the converter alone while someone is typing in it
    if (document.activeElement !== document.getElementById("twdInput")) syncConverterFromJpy();
    else syncConverterFromTwd();
  }

  function renderRateStatus() {
    const input = document.getElementById("exchangeRateInput");
    const note = document.getElementById("rateNote");
    const auto = document.getElementById("rateAutoToggle");
    if (!input || !note || !auto) return;
    const locked = Boolean(state.meta.rateLocked);
    if (document.activeElement !== input) input.value = getRate();
    auto.checked = !locked;
    const d = autoRate && parseIsoDate(autoRate.date);
    note.textContent = locked
      ? "已鎖定你輸入的匯率"
      : d
        ? `${d.getMonth() + 1}/${d.getDate()} 的匯率${autoRate.fetchedOn === todayIso() ? "" : "，有網路時會更新"}`
        : "有網路時會自動更新";
  }

  // An amount in both currencies. Ledger sums add up what each entry was worth at its own
  // rate, so a new rate never changes an old total. Compared or divided like a number, it
  // counts as its yen value.
  class Money {
    constructor(jpy = 0, twd = 0) {
      this.jpy = jpy;
      this.twd = twd;
    }
    valueOf() {
      return this.jpy;
    }
    plus(other, times = 1) {
      return new Money(this.jpy + other.jpy * times, this.twd + other.twd * times);
    }
    times(k) {
      return new Money(this.jpy * k, this.twd * k);
    }
    // Never below zero, in either currency
    floor() {
      return this.jpy > 0 ? new Money(this.jpy, Math.max(0, this.twd)) : new Money();
    }
  }

  function entryRate(entry) {
    return Number(entry && entry.rate) || getRate();
  }

  function entryMoney(entry) {
    const jpy = entryJpy(entry);
    const twd = entry.currency === "TWD" && Number(entry.twd) > 0 ? Number(entry.twd) : jpy * entryRate(entry);
    return new Money(jpy, twd);
  }

  function sumMoney(entries) {
    return entries.reduce((sum, e) => sum.plus(entryMoney(e)), new Money());
  }

  // A budget set in yen, at the rate of the day it was set
  function moneyAt(jpy, rate = getRate()) {
    return new Money(Number(jpy) || 0, (Number(jpy) || 0) * rate);
  }

  function formatTwdAmount(twd) {
    return `NT$${Math.round(Number(twd) || 0).toLocaleString("en-US")}`;
  }

  function isSettle(entry) {
    return entry.kind === "settle";
  }

  // An entry paid in NT$ keeps the amount actually paid; its yen value uses the rate of the
  // day it was recorded. `jpy` is still stored for older app versions.
  function entryJpy(entry) {
    if (entry.currency === "TWD" && Number(entry.twd) > 0) return Number(entry.twd) / entryRate(entry);
    return Number(entry.jpy) || 0;
  }

  // Which currency the ledger shows first (a display choice for this device only)
  const PRIMARY_CURRENCY_KEY = "trip2japan_primary_currency_v1";
  let primaryCurrency = "JPY";
  try {
    if (localStorage.getItem(PRIMARY_CURRENCY_KEY) === "TWD") primaryCurrency = "TWD";
  } catch {
    /* ignore */
  }

  function formatEntryAmount(entry) {
    const isTwd = entry.currency === "TWD" && Number(entry.twd) > 0;
    if (primaryCurrency === "TWD") {
      return isTwd
        ? { main: formatTwdAmount(entry.twd), sub: formatJpy(entryJpy(entry)) }
        : { main: formatTwd(entryMoney(entry)), sub: formatJpy(entry.jpy) };
    }
    if (isTwd) {
      return { main: formatTwdAmount(entry.twd), sub: `≈ ${formatJpy(entryJpy(entry))}` };
    }
    return { main: formatJpy(entry.jpy), sub: formatTwd(entryMoney(entry)) };
  }

  // "2027-01-08" → Day 3 of the itinerary (matched on the day's "1/8 (五)" label).
  function getTripDayForDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!m) return null;
    const tripYear = /(\d{4})/.exec(state.meta.dateRange || "");
    if (tripYear && tripYear[1] !== m[1]) return null;
    const month = Number(m[2]);
    const day = Number(m[3]);
    return (
      state.days.find((d) => {
        const dm = /^(\d{1,2})\/(\d{1,2})/.exec(String(d.date || ""));
        return dm && Number(dm[1]) === month && Number(dm[2]) === day;
      }) || null
    );
  }

  function getLedgerMembers() {
    return state.ledger.members;
  }

  function getMemberName(id) {
    const m = getLedgerMembers().find((x) => x.id === id);
    return m ? m.name : "（已移除）";
  }

  function getSettleTo(entry) {
    return (entry.split || [])[0];
  }

  // ---------- Tags (標籤): shared by ledger entries and fixed expenses ----------

  const MAX_TAGS = 8;
  const formTags = {}; // form id → Set of tags being edited

  function cleanTag(tag) {
    return String(tag || "")
      .replace(/^[#＃\s]+/, "")
      .trim()
      .slice(0, 12);
  }

  function normalizeTagList(list) {
    return [...new Set((Array.isArray(list) ? list : []).map(cleanTag).filter(Boolean))].slice(0, MAX_TAGS);
  }

  // Every tag in use, most used first, so the usual ones are one tap away.
  function getAllTags() {
    const counts = new Map();
    [...state.ledger.entries, ...state.expenses].forEach((item) => {
      normalizeTagList(item.tags).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hant")).map(([t]) => t);
  }

  function renderTagPills(tags) {
    const list = normalizeTagList(tags);
    if (!list.length) return "";
    return `<span class="tag-pills">${list.map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join("")}</span>`;
  }

  function getFormTags(form) {
    if (!formTags[form.id]) formTags[form.id] = new Set();
    return formTags[form.id];
  }

  function setFormTags(form, tags) {
    formTags[form.id] = new Set(normalizeTagList(tags));
    const input = form.querySelector("[data-tag-input]");
    if (input) input.value = "";
    renderTagField(form);
  }

  function renderTagField(form) {
    const chips = form.querySelector("[data-tag-chips]");
    if (!chips) return;
    const selected = getFormTags(form);
    const tags = [...new Set([...getAllTags(), ...selected])];
    chips.innerHTML = tags.length
      ? tags
          .map((t) => {
            const on = selected.has(t);
            return `<button type="button" class="tag-chip${on ? " is-on" : ""}" data-tag="${escapeHtml(t)}" aria-pressed="${on}">#${escapeHtml(t)}</button>`;
          })
          .join("")
      : `<span class="tag-empty">還沒有任何標籤，在下面輸入第一個。</span>`;
  }

  // Commits whatever is typed in the tag box (commas or 、 separate several).
  function addTagsFromInput(form) {
    const input = form.querySelector("[data-tag-input]");
    if (!input) return;
    const parts = input.value.split(/[,，、;；]+/).map(cleanTag).filter(Boolean);
    input.value = "";
    if (!parts.length) return;
    const selected = getFormTags(form);
    for (const tag of parts) {
      if (!selected.has(tag) && selected.size >= MAX_TAGS) {
        showToast(`每一筆最多 ${MAX_TAGS} 個標籤`);
        break;
      }
      selected.add(tag);
    }
    renderTagField(form);
  }

  function readFormTags(form) {
    addTagsFromInput(form);
    return [...getFormTags(form)];
  }

  function bindTagField(form) {
    const field = form.querySelector("[data-tag-field]");
    if (!field) return;
    field.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-tag]");
      if (chip) {
        const selected = getFormTags(form);
        const tag = chip.dataset.tag;
        if (selected.has(tag)) selected.delete(tag);
        else if (selected.size >= MAX_TAGS) {
          showToast(`每一筆最多 ${MAX_TAGS} 個標籤`);
          return;
        } else selected.add(tag);
        renderTagField(form);
        return;
      }
      if (e.target.closest("[data-tag-add]")) addTagsFromInput(form);
    });
    field.querySelector("[data-tag-input]").addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault(); // Enter adds the tag instead of submitting the form
      addTagsFromInput(form);
    });
  }

  // Split selection per entry form (add form / edit sheet); null = everyone.
  const ledgerSplit = { ledgerForm: null };

  function getSplitSelection(form) {
    const ids = getLedgerMembers().map((m) => m.id);
    const selection = ledgerSplit[form.id];
    if (!selection) return new Set(ids);
    const kept = new Set([...selection].filter((id) => ids.includes(id)));
    return kept.size ? kept : new Set(ids);
  }

  function setSelectValue(select, value) {
    if (!value) return;
    if (![...select.options].some((o) => o.value === value)) {
      select.insertAdjacentHTML("beforeend", `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`);
    }
    select.value = value;
  }

  function renderMemberSelect(select, fallbackId) {
    const members = getLedgerMembers();
    const prev = select.value;
    select.innerHTML = members
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`)
      .join("");
    if (members.some((m) => m.id === prev)) select.value = prev;
    else if (members.some((m) => m.id === fallbackId)) select.value = fallbackId;
    else if (members[0]) select.value = members[0].id;
  }

  function initLedgerSelects() {
    const fill = (selector, values) =>
      document.querySelectorAll(selector).forEach((select) => {
        select.innerHTML = values
          .map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`)
          .join("");
      });
    fill("[data-ledger-categories]", LEDGER_CATEGORIES);
    fill("[data-ledger-methods]", LEDGER_METHODS);
    fill("[data-settle-methods]", SETTLE_METHODS);
  }

  function readAmount(form) {
    return {
      currency: form.elements.currency.value === "TWD" ? "TWD" : "JPY",
      amount: Math.round(Number(form.elements.amount.value))
    };
  }

  // A sheet works at the rate of the entry it edits; a new entry gets today's
  function formRate(form) {
    return Number(form.dataset.rate) || getRate();
  }

  function setFormRate(form, entry) {
    if (entry) form.dataset.rate = entryRate(entry);
    else delete form.dataset.rate;
  }

  function updateAmountHint(form) {
    const hint = form.querySelector("[data-amount-hint]");
    if (!hint) return;
    const { currency, amount } = readAmount(form);
    if (!(amount > 0)) {
      hint.textContent = "";
      return;
    }
    const rate = formRate(form);
    hint.textContent = currency === "TWD" ? `≈ ${formatJpy(amount / rate)}` : `≈ ${formatTwd(moneyAt(amount, rate))}`;
  }

  function updateSplitHint(form) {
    const hint = form.querySelector("[data-split-hint]");
    if (!hint) return;
    const selection = getSplitSelection(form);
    const { currency, amount } = readAmount(form);
    if (selection.size === 1) {
      hint.textContent = `只算在 ${getMemberName([...selection][0])} 身上`;
    } else if (amount > 0) {
      const each = amount / selection.size;
      hint.textContent = `${selection.size} 人均分，每人 ${currency === "TWD" ? formatTwdAmount(each) : formatJpy(each)}`;
    } else {
      hint.textContent = `${selection.size} 人均分`;
    }
  }

  function renderSplitChips(form) {
    const selection = getSplitSelection(form);
    form.querySelector("[data-split-chips]").innerHTML = getLedgerMembers()
      .map(
        (m) => `
        <button
          type="button"
          class="ledger-chip${selection.has(m.id) ? " is-on" : ""}"
          data-split-member="${escapeHtml(m.id)}"
          aria-pressed="${selection.has(m.id)}"
        >${escapeHtml(m.name)}</button>`
      )
      .join("");
    updateSplitHint(form);
    if (form.id === "ledgerForm") updateDetailsSummary();
  }

  function renderEntryForm(form) {
    renderMemberSelect(form.elements.paidBy);
    renderMemberSelect(form.querySelector("[data-settle-from]"));
    renderMemberSelect(form.elements.to);
    renderSplitChips(form);
    renderTagField(form);
    if (!form.elements.date.value) form.elements.date.value = todayIso();
    renderSheetDate();
    updateAmountHint(form);
  }

  // Reads the entry sheet into expense fields; null (and a hint) when invalid.
  function readEntryForm(form) {
    commitKeypad();
    const { currency, amount } = readAmount(form);
    if (!(amount > 0)) {
      showToast("請先用鍵盤輸入金額");
      return null;
    }
    const category = form.elements.category.value || "其他";
    const title = form.elements.title.value.trim() || category; // the category name when left blank
    const note = form.elements.note.value.trim();
    const tags = readFormTags(form);
    return {
      date: form.elements.date.value || todayIso(),
      title,
      jpy: currency === "TWD" ? Math.round(amount / formRate(form)) : amount,
      ...(currency === "TWD" ? { currency: "TWD", twd: amount } : {}),
      rate: formRate(form),
      category,
      paidBy: form.elements.paidBy.value,
      method: form.elements.method.value,
      split: [...getSplitSelection(form)],
      ...(note ? { note } : {}),
      ...(tags.length ? { tags } : {})
    };
  }

  function fillAmount(form, entry) {
    const isTwd = entry.currency === "TWD" && Number(entry.twd) > 0;
    form.elements.currency.value = isTwd ? "TWD" : "JPY";
    form.elements.amount.value = isTwd ? Math.round(entry.twd) : Math.round(Number(entry.jpy) || 0);
  }

  function fillEntryForm(form, entry) {
    ledgerSplit[form.id] = new Set(entry.split && entry.split.length ? entry.split : [entry.paidBy]);
    form.elements.date.value = entry.date || todayIso();
    renderEntryForm(form);
    form.elements.title.value = entry.title || "";
    fillAmount(form, entry);
    keypadExpr = String(form.elements.amount.value || "");
    keypadPrefilled = false;
    form.elements.category.value = entry.category || "其他";
    setSelectValue(form.elements.method, entry.method || "現金");
    if (getLedgerMembers().some((m) => m.id === entry.paidBy)) form.elements.paidBy.value = entry.paidBy;
    form.elements.note.value = entry.note || "";
    setFormTags(form, entry.tags);
    updateAmountHint(form);
    updateSplitHint(form);
  }

  // Who paid what, who owes what, and the fewest transfers that settle it.
  // Repayments ("settle" entries) move money between members but are not spending.
  function computeLedger() {
    const members = getLedgerMembers();
    const paid = {};
    const share = {};
    const sent = {};
    const received = {};
    members.forEach((m) => {
      paid[m.id] = new Money();
      share[m.id] = new Money();
      sent[m.id] = new Money();
      received[m.id] = new Money();
    });

    let total = new Money();
    state.ledger.entries.forEach((entry) => {
      const amount = entryMoney(entry);
      if (isSettle(entry)) {
        const to = getSettleTo(entry);
        if (entry.paidBy in sent && to in received && to !== entry.paidBy) {
          sent[entry.paidBy] = sent[entry.paidBy].plus(amount);
          received[to] = received[to].plus(amount);
        }
        return;
      }
      total = total.plus(amount);
      if (entry.paidBy in paid) paid[entry.paidBy] = paid[entry.paidBy].plus(amount);
      const parts = (entry.split || []).filter((id) => id in share);
      const sharers = parts.length ? parts : [entry.paidBy].filter((id) => id in share);
      if (!sharers.length) return;
      const each = amount.times(1 / sharers.length);
      sharers.forEach((id) => {
        share[id] = share[id].plus(each);
      });
    });

    const balances = members.map((m) => ({
      id: m.id,
      name: m.name,
      paid: paid[m.id],
      share: share[m.id],
      sent: sent[m.id],
      received: received[m.id],
      net: paid[m.id].plus(share[m.id], -1).plus(sent[m.id]).plus(received[m.id], -1)
    }));

    const debtors = balances.filter((b) => b.net < -0.5).map((b) => ({ ...b, left: -b.net }));
    const creditors = balances.filter((b) => b.net > 0.5).map((b) => ({ ...b, left: b.net }));
    debtors.sort((a, b) => b.left - a.left);
    creditors.sort((a, b) => b.left - a.left);

    const transfers = [];
    let i = 0;
    let j = 0;
    while (i < debtors.length && j < creditors.length) {
      const amount = Math.min(debtors[i].left, creditors[j].left);
      if (amount >= 1) {
        transfers.push({
          fromId: debtors[i].id,
          toId: creditors[j].id,
          from: debtors[i].name,
          to: creditors[j].name,
          jpy: amount,
          money: debtShare(debtors[i].net, amount)
        });
      }
      debtors[i].left -= amount;
      creditors[j].left -= amount;
      if (debtors[i].left < 0.5) i += 1;
      if (creditors[j].left < 0.5) j += 1;
    }

    return { total, balances, transfers };
  }

  // Part of what someone owes, in NT$ at the rates their entries were recorded with
  function debtShare(net, jpy) {
    const rate = net.twd / net.jpy;
    const today = getRate();
    return moneyAt(jpy, rate > today / 2 && rate < today * 2 ? rate : today);
  }

  function describeSplit(entry) {
    const members = getLedgerMembers();
    const split = (entry.split || []).filter((id) => members.some((m) => m.id === id));
    if (!split.length || (split.length === 1 && split[0] === entry.paidBy)) return "個人";
    if (split.length === 1) return `${getMemberName(split[0])} 負擔`;
    if (split.length === members.length) return `全員 ${split.length} 人分攤`;
    return `${split.map(getMemberName).join("、")} 分攤`;
  }

  const CHEVRON_SVG = `<svg class="ledger-row-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"></polyline></svg>`;

  const METHOD_ICON_PATHS = {
    現金: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5h.01M18 14.5h.01"/>',
    信用卡: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.2"/><path d="M2.5 10h19M6.5 14.5h3.5"/>',
    Suica: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.2"/><path d="M9.5 10a3.5 3.5 0 0 1 0 4M12.5 8.5a6 6 0 0 1 0 7M15.5 7.5a8 8 0 0 1 0 9"/>',
    PayPay: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10 18h4M9.5 8h2v2h-2zM12.5 11h2v2h-2z"/>',
    銀行轉帳: '<path d="M3 10h18M5 10v8M10 10v8M14 10v8M19 10v8M3 18h18M3 10l9-6 9 6"/>',
    "LINE Pay": '<path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L4 20l1.1-4.1A8.5 8.5 0 1 1 21 11.5z"/><path d="M9.5 11.5h5M12 9v5"/>',
    街口支付: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><rect x="8.5" y="8.5" width="7" height="7" rx="1"/>',
    其他: '<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2.5 2.5 0 0 1-2.5-2.5z"/><path d="M16 12h4"/>'
  };

  const META_PERSON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20v-1.5a4.5 4.5 0 0 1 4.5-4.5h5a4.5 4.5 0 0 1 4.5 4.5V20"/></svg>`;
  const META_GROUP_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="3.6"/><path d="M22 21v-2a4 4 0 0 0-3-3.8"/><path d="M16 3.2a3.6 3.6 0 0 1 0 7.1"/></svg>`;

  function methodIconSvg(method, size = 14) {
    const path = METHOD_ICON_PATHS[method] || METHOD_ICON_PATHS["其他"];
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  }

  function renderLedgerRowMeta(entry) {
    const items = [];
    if (isSettle(entry)) {
      if (entry.method) {
        const label = `還款 · ${entry.method}`;
        items.push(`<span class="ledger-meta-chip" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${methodIconSvg(entry.method)}</span>`);
      }
      return items.join("");
    }

    const members = getLedgerMembers();
    const meId = members[0]?.id;
    const paidByName = getMemberName(entry.paidBy);
    const split = (entry.split || []).filter((id) => members.some((m) => m.id === id));
    const isPersonal = !split.length || (split.length === 1 && split[0] === entry.paidBy);
    const splitLabel = `${paidByName}付 · ${describeSplit(entry)}`;

    if (isPersonal) {
      items.push(
        `<span class="ledger-meta-chip" title="${escapeHtml(splitLabel)}" aria-label="${escapeHtml(splitLabel)}">${META_PERSON_SVG}${entry.paidBy !== meId ? `<span class="ledger-meta-text">${escapeHtml(paidByName)}</span>` : ""}</span>`
      );
    } else if (split.length === 1) {
      const targetName = getMemberName(split[0]);
      const arrowText = entry.paidBy === meId ? `→ ${targetName}` : `${paidByName} → ${targetName}`;
      items.push(
        `<span class="ledger-meta-chip" title="${escapeHtml(splitLabel)}" aria-label="${escapeHtml(splitLabel)}">${META_PERSON_SVG}<span class="ledger-meta-text">${escapeHtml(arrowText)}</span></span>`
      );
    } else {
      const payerText = entry.paidBy !== meId ? `<span class="ledger-meta-text">${escapeHtml(paidByName)}</span>` : "";
      items.push(
        `<span class="ledger-meta-chip" title="${escapeHtml(splitLabel)}" aria-label="${escapeHtml(splitLabel)}">${META_GROUP_SVG}<span class="ledger-meta-text tabular">${split.length}</span>${payerText}</span>`
      );
    }

    if (entry.method) {
      items.push(
        `<span class="ledger-meta-chip" title="${escapeHtml(entry.method)}" aria-label="${escapeHtml(entry.method)}">${methodIconSvg(entry.method)}</span>`
      );
    }
    return items.join("");
  }

  function renderLedgerRow(entry) {
    const amount = formatEntryAmount(entry);
    const note = entry.note ? `<span class="ledger-row-note">${escapeHtml(entry.note)}</span>` : "";
    const amountHtml = `
      <span class="ledger-row-amount tabular">
        <span class="expense-jpy">${amount.main}</span>
        <span class="expense-twd">${amount.sub}</span>
      </span>`;
    const metaHtml = renderLedgerRowMeta(entry);

    if (isSettle(entry)) {
      return `
        <button type="button" class="ledger-row is-settle" data-ledger-id="${escapeHtml(entry.id)}" aria-label="編輯還款紀錄">
          ${categoryIconHtml("還款")}
          <span class="ledger-row-main">
            <span class="ledger-row-title">${escapeHtml(getMemberName(entry.paidBy))}<span class="settle-arrow" aria-hidden="true">→</span>${escapeHtml(getMemberName(getSettleTo(entry)))}</span>
            ${metaHtml ? `<span class="ledger-row-meta">${metaHtml}</span>` : ""}
            ${note}
          </span>
          ${amountHtml}
        </button>`;
    }

    return `
      <button type="button" class="ledger-row" data-ledger-id="${escapeHtml(entry.id)}" aria-label="編輯「${escapeHtml(entry.title)}」">
        ${categoryIconHtml(entry.category)}
        <span class="ledger-row-main">
          <span class="ledger-row-title">${escapeHtml(entry.title)}</span>
          ${metaHtml ? `<span class="ledger-row-meta">${metaHtml}</span>` : ""}
          ${note}
          ${renderTagPills(entry.tags)}
        </span>
        ${amountHtml}
      </button>`;
  }

  const EMPTY_LEDGER_FILTER = { query: "", category: "all", member: "all", tag: "all", date: "all" };
  let ledgerFilter = { ...EMPTY_LEDGER_FILTER };

  function isLedgerFiltered() {
    return (
      Boolean(ledgerFilter.query.trim()) ||
      ledgerFilter.category !== "all" ||
      ledgerFilter.member !== "all" ||
      ledgerFilter.tag !== "all" ||
      ledgerFilter.date !== "all"
    );
  }

  function entryMatchesFilter(entry) {
    if (ledgerFilter.date !== "all" && entry.date !== ledgerFilter.date) return false;
    if (ledgerFilter.category === SETTLE_FILTER) {
      if (!isSettle(entry)) return false;
    } else if (ledgerFilter.category !== "all") {
      if (isSettle(entry) || entry.category !== ledgerFilter.category) return false;
    }
    if (ledgerFilter.tag !== "all" && !normalizeTagList(entry.tags).includes(ledgerFilter.tag)) return false;
    const member = ledgerFilter.member;
    if (member !== "all" && entry.paidBy !== member && !(entry.split || []).includes(member)) return false;
    const q = ledgerFilter.query.trim().toLowerCase();
    if (q) {
      const haystack = [
        entry.title,
        entry.note,
        entry.category,
        entry.method,
        ...normalizeTagList(entry.tags).map((t) => `#${t}`),
        getMemberName(entry.paidBy),
        ...(entry.split || []).map(getMemberName)
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  }

  function formatShortFilterDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    return m ? `${Number(m[2])}/${Number(m[3])}` : String(iso || "");
  }

  function renderLedgerDateFilterModal() {
    const listEl = document.getElementById("ledgerDateFilterList");
    const pickerEl = document.getElementById("ledgerDatePickerInput");
    if (!listEl) return;
    if (pickerEl) {
      pickerEl.value = ledgerFilter.date !== "all" ? ledgerFilter.date : "";
    }
    const entries = state.ledger.entries;
    const dateCounts = new Map();
    entries.forEach((e) => {
      if (!e.date) return;
      dateCounts.set(e.date, (dateCounts.get(e.date) || 0) + 1);
    });
    const dates = [...dateCounts.keys()].sort((a, b) => String(b).localeCompare(String(a)));
    const allActive = ledgerFilter.date === "all";
    const rows = [
      `<button type="button" class="ledger-date-option${allActive ? " is-active" : ""}" data-filter-date="all" role="option" aria-selected="${allActive}">
        <span class="ledger-date-option-main">全部日期</span>
        <span class="ledger-date-option-count tabular">${entries.length} 筆</span>
      </button>`,
      ...dates.map((d) => {
        const active = ledgerFilter.date === d;
        const tripDay = getTripDayForDate(d);
        return `
          <button type="button" class="ledger-date-option${active ? " is-active" : ""}" data-filter-date="${escapeHtml(d)}" role="option" aria-selected="${active}">
            <span class="ledger-date-option-main tabular">${escapeHtml(formatCardDate(d))}${tripDay ? `<span class="ledger-day-tag">DAY ${tripDay.id}</span>` : ""}</span>
            <span class="ledger-date-option-count tabular">${dateCounts.get(d)} 筆</span>
          </button>`;
      })
    ];
    listEl.innerHTML = rows.join("");
  }

  function renderLedgerFilters() {
    const entries = state.ledger.entries;
    const hasEntries = entries.length > 0;
    document.getElementById("ledgerListTools").hidden = !hasEntries;
    const exportBar = document.getElementById("ledgerExportBar");
    if (exportBar) exportBar.classList.toggle("is-empty", !hasEntries);

    const members = getLedgerMembers();
    if (ledgerFilter.member !== "all" && !members.some((m) => m.id === ledgerFilter.member)) {
      ledgerFilter.member = "all";
    }
    const memberSelect = document.getElementById("ledgerMemberFilter");
    memberSelect.innerHTML =
      `<option value="all">全部成員</option>` +
      members.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)} 相關</option>`).join("");
    memberSelect.value = ledgerFilter.member;
    const memberWrap = document.getElementById("ledgerMemberWrap");
    const memberLabel = document.getElementById("ledgerMemberLabel");
    if (memberWrap && memberLabel) {
      const hasMember = ledgerFilter.member !== "all";
      const memberName = hasMember ? getMemberName(ledgerFilter.member) : "";
      memberWrap.classList.toggle("is-active", hasMember);
      memberWrap.title = hasMember ? `${memberName} 相關（點此切換）` : "全部成員（點此依成員篩選）";
      memberLabel.textContent = memberName;
      memberLabel.hidden = !hasMember;
    }

    const counts = new Map();
    let settleCount = 0;
    entries.forEach((e) => {
      if (isSettle(e)) settleCount += 1;
      else counts.set(e.category, (counts.get(e.category) || 0) + 1);
    });
    const cats = [
      ...LEDGER_CATEGORIES.filter((c) => counts.has(c)),
      ...[...counts.keys()].filter((c) => !LEDGER_CATEGORIES.includes(c))
    ];
    const valid = ["all", ...cats, ...(settleCount ? [SETTLE_FILTER] : [])];
    if (!valid.includes(ledgerFilter.category)) ledgerFilter.category = "all";

    const pill = (value, label, count, iconHtml = "") => `
      <button type="button" class="filter-pill${iconHtml ? " is-icon-pill" : ""}${ledgerFilter.category === value ? " is-active" : ""}" data-ledger-cat="${escapeHtml(value)}"${iconHtml ? ` aria-label="${escapeHtml(label)}${count !== undefined ? `（${count} 筆）` : ""}" title="${escapeHtml(label)}"` : ""}>
        ${iconHtml ? `<span class="filter-pill-icon">${iconHtml}</span>` : escapeHtml(label)}${count !== undefined ? `<span class="filter-pill-count tabular">${count}</span>` : ""}
      </button>`;
    const hasDate = ledgerFilter.date !== "all";
    const dateBtn = document.getElementById("ledgerDateFilterBtn");
    const dateLabel = document.getElementById("ledgerDateFilterLabel");
    dateBtn.classList.toggle("is-active", hasDate);
    dateBtn.setAttribute("aria-label", hasDate ? `已依日期 ${ledgerFilter.date} 篩選，點此變更` : "依日期篩選");
    dateBtn.title = hasDate ? `篩選日期：${ledgerFilter.date}` : "依日期篩選";
    dateLabel.textContent = hasDate ? formatShortFilterDate(ledgerFilter.date) : "";
    dateLabel.hidden = !hasDate;
    document.getElementById("ledgerCategoryFilter").innerHTML = [
      pill("all", "all"),
      ...cats.map((c) => pill(c, c, counts.get(c), ICON_PATHS[c] ? categoryIconSvg(c, 16) : "")),
      ...(settleCount ? [pill(SETTLE_FILTER, "還款", settleCount)] : [])
    ].join("");

    const tagCounts = new Map();
    entries.forEach((e) => normalizeTagList(e.tags).forEach((t) => tagCounts.set(t, (tagCounts.get(t) || 0) + 1)));
    if (ledgerFilter.tag !== "all" && !tagCounts.has(ledgerFilter.tag)) ledgerFilter.tag = "all";
    const tagEl = document.getElementById("ledgerTagFilter");
    tagEl.hidden = tagCounts.size === 0;
    tagEl.innerHTML = tagCounts.size
      ? `<span class="ledger-tag-filter-label">標籤</span>` +
        [...tagCounts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hant"))
          .map(
            ([t, n]) => `
          <button type="button" class="filter-pill tag-filter-pill${ledgerFilter.tag === t ? " is-active" : ""}" data-ledger-tag="${escapeHtml(t)}" aria-pressed="${ledgerFilter.tag === t}">
            #${escapeHtml(t)}<span class="filter-pill-count tabular">${n}</span>
          </button>`
          )
          .join("")
      : "";
  }

  function renderLedgerEntries() {
    renderLedgerFilters();
    const entriesEl = document.getElementById("ledgerEntries");
    const summaryEl = document.getElementById("ledgerFilterSummary");
    const all = state.ledger.entries;

    if (!all.length) {
      summaryEl.hidden = true;
      entriesEl.innerHTML = `<div class="ledger-empty">還沒有任何記帳。旅途中每次付款後記一筆，系統會自動算出分帳；記錯了點一下那筆就能修改。</div>`;
      return;
    }

    const entries = all
      .filter(entryMatchesFilter)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.createdAt || 0) - (a.createdAt || 0));

    if (isLedgerFiltered()) {
      const spend = entries.filter((e) => !isSettle(e));
      const sum = spend.reduce((s, e) => s + entryJpy(e), 0);
      let text = ledgerFilter.date !== "all" ? `${formatCardDate(ledgerFilter.date)} · 符合 ${entries.length} 筆` : `符合 ${entries.length} 筆`;
      if (ledgerFilter.category === SETTLE_FILTER) {
        text += ` · 還款合計 ${formatJpy(entries.reduce((s, e) => s + entryJpy(e), 0))}`;
      } else {
        text += ` · 支出合計 ${formatJpy(sum)}`;
      }
      if (ledgerFilter.member !== "all" && ledgerFilter.category !== SETTLE_FILTER) {
        const mine = spend.reduce((s, e) => {
          const parts = (e.split || []).length ? e.split : [e.paidBy];
          return parts.includes(ledgerFilter.member) ? s + entryJpy(e) / parts.length : s;
        }, 0);
        text += ` · ${getMemberName(ledgerFilter.member)} 的分攤 ${formatJpy(mine)}`;
      }
      summaryEl.innerHTML = `<span>${escapeHtml(text)}</span><button type="button" class="btn btn-ghost" data-action="clear-ledger-filter">清除篩選</button>`;
      summaryEl.hidden = false;
    } else {
      summaryEl.hidden = true;
    }

    if (!entries.length) {
      entriesEl.innerHTML = `<div class="ledger-empty">沒有符合條件的記帳。</div>`;
      return;
    }

    const groups = new Map();
    entries.forEach((e) => {
      if (!groups.has(e.date)) groups.set(e.date, []);
      groups.get(e.date).push(e);
    });
    entriesEl.innerHTML = [...groups.entries()]
      .map(([date, list]) => {
        const dayTotal = sumMoney(list.filter((e) => !isSettle(e)));
        // What I actually spent this day: what I paid, plus repayments I made, minus repayments I got
        const meId = getLedgerMembers()[0]?.id;
        const myNet = list
          .reduce((sum, e) => {
            if (isSettle(e) && getSettleTo(e) === meId) return sum.plus(entryMoney(e), -1);
            return e.paidBy === meId ? sum.plus(entryMoney(e)) : sum;
          }, new Money())
          .floor();
        const showNet = Math.round(myNet) !== Math.round(dayTotal);
        const totalHtml = showNet
          ? `<span class="ledger-day-net" title="我實際花的（已扣還款）">${formatMain(myNet)}</span><s class="ledger-day-gross">${formatMain(dayTotal)}</s>`
          : dayTotal > 0
            ? formatMain(dayTotal)
            : "";
        const tripDay = getTripDayForDate(date);
        return `
          <div class="ledger-day">
            <button type="button" class="ledger-day-head" data-budget-date="${escapeHtml(date)}" title="看這天的預算與分類">
              <span class="ledger-day-date tabular">${escapeHtml(formatCardDate(date))}${tripDay ? `<span class="ledger-day-tag">DAY ${tripDay.id}</span>` : ""}</span>
              <span class="ledger-day-total tabular">${totalHtml}</span>
            </button>
            ${list.map(renderLedgerRow).join("")}
          </div>`;
      })
      .join("");
  }

  // ---------- Collapsible bar lists (收折) ----------
  // Bar lists start folded; what the user opens stays open across re-renders and visits.
  const UI_KEY = "trip2japan_ui_v1";
  let foldOpen = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(UI_KEY));
      return saved && typeof saved.open === "object" && saved.open ? saved.open : {};
    } catch {
      return {};
    }
  })();

  function saveFoldState() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ open: foldOpen }));
    } catch {
      /* private mode: folds just reset next visit */
    }
  }

  function renderFold(key, summaryHtml, bodyHtml) {
    return `
      <details class="fold" data-fold="${escapeHtml(key)}"${foldOpen[key] ? " open" : ""}>
        <summary class="fold-summary">
          <span class="fold-summary-main">${summaryHtml}</span>
          <svg class="fold-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </summary>
        <div class="fold-body">${bodyHtml}</div>
      </details>`;
  }

  function foldTop(rows, total) {
    if (!rows.length) return "";
    const [label, value] = rows[0];
    const pct = total > 0 ? Math.round((value / total) * 100) : 0;
    return `<span class="fold-peek">最多：${escapeHtml(label)} ${pct}%${rows.length > 1 ? ` · 共 ${rows.length} 項` : ""}</span>`;
  }

  function renderStatBars(rows, total, colorFor) {
    return `<div class="stat-bars">${rows
      .map(([label, value]) => {
        const fillStyle = colorFor ? ` background: ${colorFor(label)};` : "";
        const pct = total > 0 ? (value / total) * 100 : 0;
        const pctText = pct >= 1 || pct === 0 ? `${Math.round(pct)}%` : "<1%";
        return `
          <div class="stat-bar-row" title="${escapeHtml(label)} ${formatMain(value)}（${pctText}）">
            <div class="stat-bar-label">
              <span class="stat-bar-name">${escapeHtml(label)}</span>
              <span class="stat-bar-value tabular">${formatMain(value)}<span class="stat-bar-pct">${pctText}</span></span>
            </div>
            <div class="stat-bar-track"><div class="stat-bar-fill" style="width: ${pct.toFixed(1)}%;${fillStyle}"></div></div>
          </div>`;
      })
      .join("")}</div>`;
  }

  // Adds an amount to a category → Money map
  function addTo(map, key, money) {
    map.set(key, (map.get(key) || new Money()).plus(money));
  }

  function renderLedgerStats() {
    const el = document.getElementById("ledgerStats");
    const expenses = state.ledger.entries.filter((e) => !isSettle(e));
    if (!expenses.length) {
      el.innerHTML = `<p class="ledger-muted">記帳後會在這裡看到日均花費，以及各分類、付款方式的比例。</p>`;
      return;
    }

    const byCat = new Map();
    const byMethod = new Map();
    const byDate = new Map();
    const byTag = new Map();
    let total = new Money();
    let biggest = expenses[0];
    expenses.forEach((e) => {
      const v = entryMoney(e);
      total = total.plus(v);
      addTo(byCat, e.category || "其他", v);
      addTo(byMethod, e.method || "其他", v);
      addTo(byDate, e.date, v);
      normalizeTagList(e.tags).forEach((t) => addTo(byTag, t, v));
      if (v > entryJpy(biggest)) biggest = e;
    });
    const sortDesc = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]);
    const [topDate, topDay] = sortDesc(byDate)[0];

    el.innerHTML = `
      <div class="stat-figures">
        <div class="stat-figure">
          <span class="stat-figure-label">日均（${byDate.size} 天）</span>
          <span class="stat-figure-value tabular">${formatMain(total.times(1 / byDate.size))}</span>
        </div>
        <div class="stat-figure">
          <span class="stat-figure-label">最高單日 · ${escapeHtml(formatLedgerDate(topDate))}</span>
          <span class="stat-figure-value tabular">${formatMain(topDay)}</span>
        </div>
      </div>
      <p class="stat-note">單筆最高：${escapeHtml(biggest.title)} ${formatMain(entryMoney(biggest))}</p>
      ${renderFold("stats-cat", `<span class="fold-title">依分類</span>${foldTop(sortDesc(byCat), total)}`, renderStatBars(sortDesc(byCat), total, categoryColor))}
      ${renderFold("stats-method", `<span class="fold-title">依付款方式</span>${foldTop(sortDesc(byMethod), total)}`, renderStatBars(sortDesc(byMethod), total))}
      ${
        byTag.size
          ? renderFold(
              "stats-tag",
              `<span class="fold-title">依標籤</span>${foldTop(sortDesc(byTag), total)}`,
              `<p class="stat-group-hint fold-hint">一筆有多個標籤時會分別計入</p>${renderStatBars(sortDesc(byTag), total)}`
            )
          : ""
      }
    `;
  }

  // Overview "支出": what the ledger has recorded so far against the budget cap.
  // What I (the first member, 本人) have actually spent: what I paid, plus what I paid back
  // to others, minus what others paid back to me.
  function computeMySpending(ledger = computeLedger()) {
    const me = ledger.balances[0];
    if (!me) return new Money();
    return me.paid.plus(me.sent).plus(me.received, -1).floor();
  }

  // Amounts in the ledger follow the ¥ / NT$ switch (a yen number or a Money)
  function formatMain(jpy) {
    return primaryCurrency === "TWD" ? formatTwd(jpy) : formatJpy(jpy);
  }

  function formatOther(jpy) {
    return primaryCurrency === "TWD" ? formatJpy(jpy) : formatTwd(jpy);
  }

  function renderSpendMetric() {
    const el = document.getElementById("metricTotalSpend");
    if (!el) return;
    const spent = computeMySpending();
    const cap = Number(state.meta.budgetCapJpy) || 230000;
    const ratio = cap > 0 ? Math.min(100, (spent / cap) * 100) : 0;
    const overSub = spent > cap ? `<span class="metric-sub">已超出上限 ${formatJpy(spent - cap)}</span>` : "";
    el.innerHTML =
      `${formatJpy(spent)}<span class="metric-denom"> / ${formatJpy(cap)}</span>` +
      `<span class="metric-bar${spent > cap ? " is-over" : ""}" aria-hidden="true"><span style="width:${ratio.toFixed(1)}%"></span></span>` +
      overSub;
    el.setAttribute("aria-label", `已記帳支出 ${formatJpy(spent)}，預算上限 ${formatJpy(cap)}`);
  }

  function renderLedger() {
    renderSpendMetric();
    if (!document.getElementById("ledgerCard")) return;
    renderEntryForm(document.getElementById("ledgerForm"));

    const ledger = computeLedger();
    const { balances, transfers } = ledger;
    const me = balances[0];

    const spent = computeMySpending(ledger);
    const mainTotal = formatMain(spent);
    const subTotal = formatOther(spent);
    document.getElementById("ledgerTotalJpy").textContent = mainTotal;
    document.getElementById("ledgerTotalTwd").textContent = subTotal;
    const currencyBtn = document.getElementById("ledgerCurrencyBtn");
    currencyBtn.querySelector(".lt-currency-sym").textContent = primaryCurrency === "TWD" ? "¥" : "NT$";
    currencyBtn.setAttribute("aria-label", primaryCurrency === "TWD" ? "改為日幣為主顯示" : "改為台幣為主顯示");
    document.getElementById("ledgerMyShareLabel").textContent = `${me ? me.name : "我"}的分攤`;
    document.getElementById("ledgerMyShareJpy").textContent = formatJpy(me ? me.share : 0);
    document.getElementById("ledgerMyShareTwd").textContent = formatTwd(me ? me.share : 0);

    renderLedgerEntries();

    // Settlement
    const settleEl = document.getElementById("ledgerSettlement");
    settleEl.innerHTML = transfers.length
      ? transfers
          .map(
            (t) => `
          <div class="settle-row">
            <span class="settle-who">${escapeHtml(t.from)}<span class="settle-arrow" aria-hidden="true">→</span>${escapeHtml(t.to)}</span>
            <span class="settle-amount tabular">${formatMain(t.money)}<span class="settle-twd">${formatOther(t.money)}</span></span>
            <button type="button" class="settle-done-btn" data-action="settle-transfer" data-from="${escapeHtml(t.fromId)}" data-to="${escapeHtml(t.toId)}" data-jpy="${Math.round(t.jpy)}" aria-label="記錄 ${escapeHtml(t.from)} 已還給 ${escapeHtml(t.to)}">已還</button>
          </div>`
          )
          .join("")
      : `<p class="ledger-muted">${state.ledger.entries.length ? "已平衡，不需轉帳" : "記帳後會顯示誰該給誰多少"}</p>`;

    // Per-member balances: members with no activity collapse into one line
    const isIdle = (b) => b.paid < 0.5 && b.share < 0.5 && b.sent < 0.5 && b.received < 0.5;
    const idle = balances.filter(isIdle);
    const active = balances.filter((b) => !isIdle(b));
    document.getElementById("ledgerBalances").innerHTML =
      active
      .map((b) => {
        const net = Math.sign(b.net) * Math.round(Math.abs(b.net)); // round half away from zero, like the share
        const cls = net > 0 ? "is-plus" : net < 0 ? "is-minus" : "";
        const owed = formatMain(debtShare(b.net, Math.abs(net)));
        const netText = net > 0 ? `應收 ${owed}` : net < 0 ? `應付 ${owed}` : "已平衡";
        const parts = [];
        if (b.paid >= 0.5) parts.push(`付 ${formatMain(b.paid)}`);
        if (b.share >= 0.5) parts.push(`攤 ${formatMain(b.share)}`);
        if (b.sent >= 0.5) parts.push(`已還 ${formatMain(b.sent)}`);
        if (b.received >= 0.5) parts.push(`已收 ${formatMain(b.received)}`);
        return `
          <div class="balance-row">
            <div class="balance-info">
              <span class="balance-name">${escapeHtml(b.name)}</span>
              <span class="balance-sub tabular">${parts.join(" · ")}</span>
            </div>
            <span class="balance-net tabular ${cls}">${netText}</span>
          </div>`;
      })
      .join("") +
      (idle.length
        ? `<p class="balance-idle">${idle.map((b) => escapeHtml(b.name)).join("、")}${active.length ? "：尚無花費" : " 尚無花費"}</p>`
        : "");

    renderLedgerStats();
    renderLedgerDayBudget();
    renderLedgerTripRing();

    // Members
    document.getElementById("ledgerMembers").innerHTML = getLedgerMembers()
      .map(
        (m, idx) => `
        <span class="member-chip">
          <button type="button" class="member-name" data-action="rename-member" data-member-id="${escapeHtml(m.id)}" title="點擊改名">${escapeHtml(m.name)}${idx === 0 ? '<span class="member-self">本人</span>' : ""}</button>
          ${
            idx === 0
              ? ""
              : `<button type="button" class="member-remove" data-action="remove-member" data-member-id="${escapeHtml(m.id)}" aria-label="移除 ${escapeHtml(m.name)}">×</button>`
          }
        </span>`
      )
      .join("");
  }

  function resetLedgerForm() {
    const form = document.getElementById("ledgerForm");
    form.elements.title.value = "";
    form.elements.amount.value = "";
    form.elements.note.value = "";
    form.elements.currency.value = "JPY";
    keypadExpr = "";
    keypadPrefilled = false;
    setFormTags(form, []);
    updateAmountHint(form);
    updateSplitHint(form);
    renderSheetAmount();
  }

  // ---------- Entry sheet (記一筆): category grid + keypad, for add / edit / repayment ----------

  const ICON_PATHS = {
    餐飲: '<path d="M7 3v7.5M4.5 3v4.5a2.5 2.5 0 0 0 5 0V3M7 11v10"/><path d="M17.5 21V3c-2.4 1.4-3.5 4.4-3.5 8.5h3.5"/>',
    交通: '<rect x="5" y="3" width="14" height="14" rx="3.5"/><path d="M5 10.5h14M8.5 21l1.6-4M15.5 21l-1.6-4"/><circle cx="9" cy="13.8" r="0.9" fill="currentColor"/><circle cx="15" cy="13.8" r="0.9" fill="currentColor"/>',
    購物: '<path d="M5 8.5h14l-1.2 12.5H6.2z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
    門票體驗: '<path d="M3.5 7h17v3.2a1.8 1.8 0 0 0 0 3.6V17h-17v-3.2a1.8 1.8 0 0 0 0-3.6z"/><path d="M14.5 7.5v1.6M14.5 11.2v1.6M14.5 14.9v1.6"/>',
    住宿: '<path d="M3 19V6.5M3 15h18v4M21 15v-2.5a3 3 0 0 0-3-3h-7.5V15"/><circle cx="6.8" cy="11.8" r="1.9"/>',
    其他: '<circle cx="6" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="18" cy="12" r="1.6" fill="currentColor"/>',
    還款: '<path d="M4 8.5h14.5L15 5M20 15.5H5.5L9 19"/>'
  };

  function categoryIconSvg(cat, size = 26) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[cat] || ICON_PATHS["其他"]}</svg>`;
  }

  // Ink icon over a soft dot in the category's color (the same color as the ring).
  function categoryIconHtml(cat, size = 26) {
    const color = cat === "還款" ? "var(--green)" : categoryColor(cat);
    return `<span class="cat-icon" style="--dot: ${color}">${categoryIconSvg(cat, size)}</span>`;
  }

  let keypadExpr = "";
  let keypadPrefilled = false; // the amount shown is a suggestion, not something typed
  let sheetKind = "expense";

  // Tiny arithmetic for the keypad: numbers with + - * / (× ÷ first), nothing else.
  function evalKeypad(expr) {
    const tokens = String(expr).match(/\d+(?:\.\d*)?|\.\d+|[+\-*/]/g);
    if (!tokens) return 0;
    while (tokens.length && /[+\-*/]/.test(tokens[tokens.length - 1])) tokens.pop();
    if (!tokens.length) return 0;
    const out = [Number(tokens[0]) || 0];
    const ops = [];
    for (let i = 1; i < tokens.length; i += 2) {
      const op = tokens[i];
      const n = Number(tokens[i + 1]) || 0;
      if (op === "*") out[out.length - 1] *= n;
      else if (op === "/") out[out.length - 1] = n ? out[out.length - 1] / n : out[out.length - 1];
      else {
        ops.push(op);
        out.push(n);
      }
    }
    return out.reduce((sum, n, i) => (i === 0 ? n : ops[i - 1] === "+" ? sum + n : sum - n), 0);
  }

  function keypadValue() {
    return Math.max(0, Math.round(evalKeypad(keypadExpr)));
  }

  function commitKeypad() {
    const form = document.getElementById("ledgerForm");
    const v = keypadValue();
    form.elements.amount.value = v > 0 ? v : "";
  }

  function pressKey(key) {
    const isOp = /^[+\-*/]$/.test(key);
    if (keypadPrefilled && /^[\d.]+$/.test(key)) keypadExpr = "";
    keypadPrefilled = false;
    if (key === "AC") keypadExpr = "";
    else if (key === "back") keypadExpr = keypadExpr.slice(0, -1);
    else if (isOp) {
      if (!keypadExpr) return;
      keypadExpr = /[+\-*/]$/.test(keypadExpr) ? keypadExpr.slice(0, -1) + key : keypadExpr + key;
    } else if (key === ".") {
      const last = keypadExpr.split(/[+\-*/]/).pop();
      if (last.includes(".")) return;
      keypadExpr += last ? "." : "0.";
    } else {
      if (keypadExpr.replace(/[^\d]/g, "").length >= 12) return;
      keypadExpr += key;
    }
    commitKeypad();
    renderSheetAmount();
  }

  const OP_GLYPH = { "*": "×", "/": "÷", "-": "−", "+": "+" };

  function renderSheetAmount() {
    const form = document.getElementById("ledgerForm");
    const currency = form.elements.currency.value === "TWD" ? "TWD" : "JPY";
    const value = keypadValue();
    const hasOp = /[+\-*/]/.test(keypadExpr.replace(/^-/, ""));
    form.querySelector("[data-entry-amount]").textContent =
      `${currency === "TWD" ? "NT$" : "¥"}${value.toLocaleString("en-US")}`;
    form.querySelector("[data-entry-expr]").textContent = hasOp
      ? keypadExpr.replace(/[+\-*/]/g, (op) => ` ${OP_GLYPH[op]} `)
      : keypadPrefilled && sheetKind === "expense"
        ? "預估金額，按數字可直接改"
        : "";
    form.querySelector("[data-currency-toggle]").textContent = currency;
    updateAmountHint(form);
    updateSplitHint(form);
  }

  function renderSheetDate() {
    const form = document.getElementById("ledgerForm");
    const date = form.elements.date.value || todayIso();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const text = m ? `${m[1]}/${m[2]}/${m[3]} 星期${WEEKDAYS_ZH[new Date(+m[1], +m[2] - 1, +m[3]).getDay()]}` : date;
    const tripDay = getTripDayForDate(date);
    form.querySelector("[data-date-text]").textContent =
      `${date === todayIso() ? "今日 " : ""}${text}${tripDay ? ` · DAY ${tripDay.id}` : ""}`;
  }

  // ---------- 發票辨識 (Beta): photo of a receipt → Google Gemini or OpenAI → fills the sheet ----------
  // The API keys are kept in localStorage and, when signed in, in the user's own
  // users/{uid}/private/settings document: never in the trip data, share links or backups.
  const SCAN_PROVIDERS = {
    gemini: { name: "Gemini", storage: "trip2japan_gemini_key_v1", read: readReceiptWithGemini },
    openai: { name: "OpenAI", storage: "trip2japan_openai_key_v1", read: readReceiptWithOpenAi }
  };
  const SCAN_PROVIDER_STORAGE = "trip2japan_scan_provider_v1"; // the one to use when both have a key
  // Tried in order; a model Google has retired (404) falls through to the next one
  const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-flash-latest", "gemini-2.0-flash", "gemini-flash-lite-latest"];
  const GEMINI_LAST_MODEL_KEY = "trip2japan_gemini_model_v1";
  // A model that has not answered by then is treated as stuck and the next one is tried
  const SCAN_TIMEOUT_MS = 20000;

  // Start with the model that last worked on this device
  function geminiModelOrder() {
    let last = "";
    try {
      last = localStorage.getItem(GEMINI_LAST_MODEL_KEY) || "";
    } catch {
      /* ignore */
    }
    return GEMINI_MODELS.includes(last) ? [last, ...GEMINI_MODELS.filter((m) => m !== last)] : GEMINI_MODELS;
  }
  let scanBusy = false;

  function getScanKey(provider) {
    try {
      return localStorage.getItem(SCAN_PROVIDERS[provider].storage) || "";
    } catch {
      return "";
    }
  }

  // The chosen provider if it has a key, otherwise whichever has one; "" when neither does
  function activeScanProvider() {
    let chosen = "";
    try {
      chosen = localStorage.getItem(SCAN_PROVIDER_STORAGE) || "";
    } catch {
      /* ignore */
    }
    const ready = Object.keys(SCAN_PROVIDERS).filter(getScanKey);
    return ready.includes(chosen) ? chosen : ready[0] || "";
  }

  // As stored in the cloud: { geminiKey, openaiKey, scanProvider }
  function getScanSettings() {
    return { geminiKey: getScanKey("gemini"), openaiKey: getScanKey("openai"), scanProvider: activeScanProvider() };
  }

  function isKeySynced() {
    return Boolean(window.TripCloud && window.TripCloud.isSettingsSynced && window.TripCloud.isSettingsSynced());
  }

  // Changes only the fields given. fromCloud: they arrived from another device, so don't send them back up
  function setScanSettings(changes, { fromCloud = false } = {}) {
    const stores = {
      geminiKey: SCAN_PROVIDERS.gemini.storage,
      openaiKey: SCAN_PROVIDERS.openai.storage,
      scanProvider: SCAN_PROVIDER_STORAGE
    };
    try {
      Object.entries(changes).forEach(([field, value]) => {
        if (value) localStorage.setItem(stores[field], value);
        else localStorage.removeItem(stores[field]);
      });
    } catch {
      /* ignore */
    }
    if (!fromCloud && isKeySynced()) window.TripCloud.saveScanSettings(changes);
    renderScanKeyStatus();
  }

  function renderScanKeyStatus() {
    const form = document.getElementById("ledgerForm");
    if (!form) return;
    const active = activeScanProvider();
    form.querySelector("[data-scan-key-status]").textContent = !active
      ? "尚未設定"
      : `使用 ${SCAN_PROVIDERS[active].name}${isKeySynced() ? "・已同步到你的雲端" : ""}`;
    form.querySelectorAll("[data-scan-provider]").forEach((row) => {
      const provider = row.dataset.scanProvider;
      const key = getScanKey(provider);
      row.querySelector("[data-scan-key-tail]").textContent = key ? `已設定（…${key.slice(-4)}）` : "尚未設定";
      row.querySelector("[data-scan-key-edit]").textContent = key ? "更換" : "設定 API key";
      row.querySelector("[data-scan-key-use]").hidden = !key || provider === active;
      row.querySelector("[data-scan-key-remove]").hidden = !key;
    });
  }

  const SCAN_KEY_HELP = {
    gemini: "Gemini：有免費額度，到 aistudio.google.com/apikey 用 Google 帳號建立。",
    openai: "OpenAI：到 platform.openai.com/api-keys 建立（sk- 開頭），依用量付費，要先儲值；ChatGPT 的訂閱不包含 API。"
  };

  // provider "" (nothing set up yet): either key will do. The key itself says whose it is,
  // so one pasted in the wrong place is never sent to the other company.
  async function askScanKey(provider = "") {
    const pasted = await askText(provider ? `${SCAN_PROVIDERS[provider].name} API key` : "Gemini 或 OpenAI 的 API key", {
      text:
        `發票辨識（Beta）需要，${provider ? "" : "選一家就好，"}照片會直接傳給那一家辨識。\n` +
        `${provider ? SCAN_KEY_HELP[provider] : `${SCAN_KEY_HELP.gemini}\n${SCAN_KEY_HELP.openai}`}\n` +
        "登入雲端同步時，key 會存在你自己的帳號裡，其他裝置自動帶入；不會出現在分享連結或備份檔。",
      value: provider ? getScanKey(provider) : "",
      placeholder: "貼上 API key"
    });
    if (pasted === null) return false;
    const key = pasted.trim();
    if (!key) {
      showToast("沒有輸入 API key");
      return false;
    }
    if (!/^[\x21-\x7e]{20,}$/.test(key) || key.startsWith("sk-ant-")) {
      showToast("API key 格式看起來不對");
      return false;
    }
    const owner = key.startsWith("sk-") ? "openai" : "gemini";
    if (provider === "openai" && owner !== "openai") {
      showToast("OpenAI 的 API key 是 sk- 開頭");
      return false;
    }
    setScanSettings({ [`${owner}Key`]: key, scanProvider: owner });
    showToast(`已儲存，發票辨識使用 ${SCAN_PROVIDERS[owner].name}`);
    return true;
  }

  // Shrink the photo before upload: faster, and well within the free tier's limits
  function receiptToJpegBase64(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const max = 1600;
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", 0.82).split(",")[1]);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("讀不到這張照片"));
      };
      img.src = url;
    });
  }

  const RECEIPT_PROMPT =
    "這是一張收據或發票的照片，多半來自日本，也可能是台灣。請讀出：\n" +
    "- title：店名，簡短即可，保留原文（例如「一蘭 新宿店」「ローソン」）\n" +
    "- title_zh：店名的繁體中文（台灣用語）說法，有常見中文名就用常見名（ローソン → LAWSON 羅森、ドン・キホーテ → 唐吉訶德）；本來就是中文就照抄\n" +
    "- total：實際支付的總金額（含稅合計）。日本收據看「合計」「お買上計」「税込」，不要用小計、「お預り」（付了多少）或「お釣り」（找零）\n" +
    "- currency：JPY 或 TWD\n" +
    "- date：YYYY-MM-DD 的西元日期，讀不到就給空字串。台灣發票常用民國年（例如「115年12月19日」「115/12/19」），民國年加 1911 就是西元年（115 → 2026）；發票上方的「115年11-12月」是開立期別，不是消費日期，要用實際的開立日期\n" +
    `- category：從 ${LEDGER_CATEGORIES.join("、")} 選最符合的一個（便利商店、超市買吃的算餐飲；藥妝、伴手禮算購物）\n` +
    "- items：收據上每一個品項（最多 30 項，折扣、稅金、小計不算品項）：name 是收據上的原文；zh 是翻成台灣人看得懂的繁體中文（例如 おにぎり 鮭 → 鮭魚飯糰、ポカリスエット → 寶礦力水得），看不出是什麼就依字面翻譯；price 是這一行印的金額（數字，讀不到就 0）；qty 是數量（沒寫就 1）\n" +
    "如果照片不是收據，total 給 0。\n" +
    '只回傳一個 JSON 物件，不要其他文字：{"title":"","title_zh":"","total":0,"currency":"JPY","date":"","category":"","items":[{"name":"","zh":"","price":0,"qty":1}]}';

  // Request settings, from fastest to plainest. A model that answers "invalid argument"
  // to one is asked again with the next; what worked is remembered for this session.
  const GEMINI_VARIANTS = [
    { id: "fast", label: "無思考＋固定格式", noThinking: true, schema: true },
    { id: "schema", label: "固定格式", noThinking: false, schema: true },
    { id: "plain", label: "純 JSON", noThinking: false, schema: false }
  ];
  const geminiVariantFor = new Map(); // model → index of the first variant to try

  // One try at a model. → { res, data }, or { timeout: true } when it did not answer in time.
  // Throws AbortError on 取消, and an error to show when the network fails.
  async function postForReceipt(url, headers, body, { signal, timeoutMs, company, model }) {
    if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
    // Per-attempt controller: aborted by 取消 or by the timeout
    const attempt = new AbortController();
    const onCancel = () => attempt.abort();
    if (signal) signal.addEventListener("abort", onCancel, { once: true });
    let timeout = false;
    const timer = setTimeout(() => {
      timeout = true;
      attempt.abort();
    }, timeoutMs);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body,
        signal: attempt.signal
      });
      const data = await res.json().catch((err) => {
        if (err && err.name === "AbortError") throw err;
        return {};
      });
      return { res, data: data || {} };
    } catch (err) {
      if (timeout) return { timeout: true };
      if (err && err.name === "AbortError") throw err;
      const netErr = new Error(`連不上 ${company}，請檢查網路`);
      netErr.detail = `${model} · ${(err && err.message) || "network error"}`;
      netErr.unreachable = true;
      throw netErr;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onCancel);
    }
  }

  // Some replies wrap the JSON in ```json fences
  function parseReceiptJson(text) {
    return JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
  }

  async function readReceiptWithGemini(key, base64, signal) {
    const schema = {
      type: "OBJECT",
      properties: {
        title: { type: "STRING" },
        title_zh: { type: "STRING" },
        total: { type: "NUMBER" },
        currency: { type: "STRING", enum: ["JPY", "TWD"] },
        date: { type: "STRING" },
        category: { type: "STRING", enum: LEDGER_CATEGORIES },
        items: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              name: { type: "STRING" },
              zh: { type: "STRING" },
              price: { type: "NUMBER" },
              qty: { type: "NUMBER" }
            },
            required: ["name"]
          }
        }
      },
      required: ["total"]
    };
    const makeBody = (v) => {
      const generationConfig = { temperature: 0, responseMimeType: "application/json" };
      if (v.schema) generationConfig.responseSchema = schema;
      // Reading a receipt needs no step-by-step reasoning; skipping it saves several seconds
      if (v.noThinking) generationConfig.thinkingConfig = { thinkingBudget: 0 };
      return JSON.stringify({
        contents: [{ parts: [{ inlineData: { mimeType: "image/jpeg", data: base64 } }, { text: RECEIPT_PROMPT }] }],
        generationConfig
      });
    };
    const timeoutMs = window.__TRIP_GEMINI_TIMEOUT_MS || SCAN_TIMEOUT_MS; // override is for tests only
    const report = []; // one line per model, shown if everything fails
    let lastError = null;

    for (const model of geminiModelOrder()) {
      for (let vi = geminiVariantFor.get(model) || 0; vi < GEMINI_VARIANTS.length; vi += 1) {
        const v = GEMINI_VARIANTS[vi];
        const { timeout, res, data } = await postForReceipt(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          { "x-goog-api-key": key },
          makeBody(v),
          { signal, timeoutMs, company: "Google", model }
        );
        if (timeout) {
          report.push(`${model}：${Math.round(timeoutMs / 1000)} 秒沒回應`);
          lastError = new Error("Google 太久沒回應，請稍後再試");
          break; // next model
        }
        const msg = (data.error && data.error.message) || "";
        if (res.status === 404) {
          report.push(`${model}：找不到這個模型`);
          lastError = lastError || new Error("找不到可用的 Gemini 模型");
          break;
        }
        // Overloaded right now: the next model may have room
        if (res.status === 503 || res.status === 500) {
          report.push(`${model}：HTTP ${res.status} 忙線`);
          lastError = new Error("Google 忙線中，請稍後再試");
          break;
        }
        const keyProblem = res.status === 401 || res.status === 403 || /API key|API_KEY/i.test(msg);
        // A setting this model doesn't take: same model, plainer request
        if (res.status === 400 && !keyProblem && vi < GEMINI_VARIANTS.length - 1) {
          report.push(`${model}（${v.label}）：400 ${msg.slice(0, 60)}`);
          continue;
        }
        if (!res.ok) {
          const err = new Error(
            res.status === 429
              ? "免費額度暫時用完了，請稍後再試"
              : /referer|referrer/i.test(msg)
                ? "API key 的網站限制擋下了這個網址"
                : /not been used|disabled|SERVICE_DISABLED/i.test(msg)
                  ? "這把 key 的專案還沒啟用 Gemini API"
                  : /location|region|country/i.test(msg)
                    ? "Gemini API 不支援目前所在的地區"
                    : keyProblem
                      ? "API key 無效或沒有權限"
                      : `辨識失敗（${res.status}）`
          );
          err.badKey = (/API key|API_KEY/i.test(msg) && !/referer|referrer/i.test(msg)) || res.status === 401;
          report.push(`${model}（${v.label}）：HTTP ${res.status} ${msg.slice(0, 160) || JSON.stringify(data).slice(0, 160)}`);
          err.detail = report.join("\n");
          // These are about the key or account, not the model: no point trying others
          if (res.status === 429 || keyProblem || /referer|referrer|not been used|disabled|location|region/i.test(msg)) throw err;
          lastError = err;
          break; // next model
        }
        const cand = data.candidates?.[0];
        const text = cand?.content?.parts?.map((p) => (p.thought ? "" : p.text || "")).join("") || "";
        try {
          const parsed = parseReceiptJson(text);
          geminiVariantFor.set(model, vi);
          try {
            localStorage.setItem(GEMINI_LAST_MODEL_KEY, model);
          } catch {
            /* ignore */
          }
          return parsed;
        } catch {
          const err = new Error(
            data.promptFeedback?.blockReason
              ? "Google 拒絕處理這張照片"
              : cand?.finishReason === "MAX_TOKENS"
                ? "收據太長，回答被截斷了"
                : "看不懂辨識結果，請再拍一次"
          );
          report.push(`${model}（${v.label}）：finish ${cand?.finishReason || "—"} ${text.slice(0, 80)}`);
          err.detail = report.join("\n");
          lastError = err;
          break; // next model
        }
      }
    }
    const err = lastError || new Error("辨識失敗");
    err.detail = report.join("\n");
    throw err;
  }

  // Tried in order; a model that is retired or not open to this key falls through to the next one
  const OPENAI_MODELS = ["gpt-6-luna", "gpt-5.6-luna", "gpt-5.4-mini"];

  async function readReceiptWithOpenAi(key, base64, signal) {
    // OpenAI's strict format wants every field listed as required
    const object = (properties) => ({
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false
    });
    const string = { type: "string" };
    const number = { type: "number" };
    const schema = object({
      title: string,
      title_zh: string,
      total: number,
      currency: { type: "string", enum: ["JPY", "TWD"] },
      date: string,
      category: { type: "string", enum: LEDGER_CATEGORIES },
      items: { type: "array", items: object({ name: string, zh: string, price: number, qty: number }) }
    });
    // Fastest first; a model that answers "invalid argument" is asked again more plainly
    const variants = [
      {
        label: "無思考＋固定格式",
        settings: {
          reasoning_effort: "none",
          response_format: { type: "json_schema", json_schema: { name: "receipt", strict: true, schema } }
        }
      },
      { label: "純 JSON", settings: { response_format: { type: "json_object" } } }
    ];
    const messages = [
      {
        role: "user",
        content: [
          { type: "text", text: RECEIPT_PROMPT },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64}`, detail: "high" } }
        ]
      }
    ];
    const report = []; // one line per try, shown if everything fails
    let lastError = null;

    for (const model of OPENAI_MODELS) {
      for (const [vi, v] of variants.entries()) {
        let reply;
        try {
          reply = await postForReceipt(
            "https://api.openai.com/v1/chat/completions",
            { Authorization: `Bearer ${key}` },
            JSON.stringify({ model, messages, store: false, ...v.settings }),
            { signal, timeoutMs: SCAN_TIMEOUT_MS, company: "OpenAI", model }
          );
        } catch (err) {
          if (!err.unreachable) throw err;
          // OpenAI refuses a bad key without CORS headers, so the browser hides the answer and
          // it looks just like a lost connection. Say both, and offer to set the key again.
          report.push(err.detail);
          lastError = new Error("OpenAI 沒有接受：API key 可能無效，或網路不穩");
          lastError.badKey = true;
          break; // next model
        }
        const { timeout, res, data } = reply;
        if (timeout) {
          report.push(`${model}：${Math.round(SCAN_TIMEOUT_MS / 1000)} 秒沒回應`);
          lastError = new Error("OpenAI 太久沒回應，請稍後再試");
          break; // next model
        }
        if (!res.ok) {
          const code = String((data.error && (data.error.code || data.error.type)) || "");
          const msg = String((data.error && data.error.message) || "");
          report.push(`${model}（${v.label}）：HTTP ${res.status} ${msg.slice(0, 160) || code}`);
          if (res.status === 400 && vi < variants.length - 1) continue; // same model, plainer request
          if (res.status === 404 || code === "model_not_found") {
            lastError = lastError || new Error("這把 key 找不到可用的 OpenAI 模型");
            break;
          }
          if (res.status >= 500) {
            lastError = new Error("OpenAI 忙線中，請稍後再試");
            break;
          }
          if (res.status === 400) {
            lastError = new Error("辨識失敗（400）");
            break;
          }
          // The rest are about the key or account, not the model: no point trying others
          const err = new Error(
            code === "insufficient_quota" || res.status === 402
              ? "OpenAI 帳戶的額度用完了，請到 OpenAI 儲值"
              : res.status === 429
                ? "OpenAI 用量達到上限，請稍後再試"
                : /unsupported_country/.test(code)
                  ? "OpenAI API 不支援目前所在的地區"
                  : res.status === 401 || res.status === 403
                    ? "API key 無效或沒有權限"
                    : `辨識失敗（${res.status}）`
          );
          err.badKey = (res.status === 401 || res.status === 403) && !/unsupported_country/.test(code);
          err.detail = report.join("\n");
          throw err;
        }
        const choice = data.choices?.[0];
        const text = choice?.message?.content || "";
        try {
          return parseReceiptJson(text);
        } catch {
          lastError = new Error(
            choice?.message?.refusal || choice?.finish_reason === "content_filter"
              ? "OpenAI 拒絕處理這張照片"
              : choice?.finish_reason === "length"
                ? "收據太長，回答被截斷了"
                : "看不懂辨識結果，請再拍一次"
          );
          report.push(`${model}（${v.label}）：finish ${choice?.finish_reason || "—"} ${text.slice(0, 80)}`);
          break; // next model
        }
      }
    }
    const err = lastError || new Error("辨識失敗");
    err.detail = report.join("\n");
    throw err;
  }

  // Item lines as {orig, zh, price, qty}; older replies used plain strings
  function receiptItems(r) {
    return (Array.isArray(r.items) ? r.items : [])
      .map((x) => {
        if (typeof x === "string") return { orig: x.trim(), zh: "", price: 0, qty: 1 };
        if (!x || typeof x !== "object") return null;
        return {
          orig: String(x.name || "").trim(),
          zh: String(x.zh || "").trim(),
          price: Math.round(Number(x.price) || 0),
          qty: Math.max(1, Math.round(Number(x.qty) || 1))
        };
      })
      .filter((x) => x && (x.orig || x.zh))
      .slice(0, 30);
  }

  // lang: "zh" (Chinese only), "both" (Chinese + original) or "orig"
  function receiptItemLabel(item, lang) {
    const zh = item.zh && item.zh !== item.orig ? item.zh : "";
    if (lang === "orig" || !zh) return item.orig || item.zh;
    if (lang === "both") return `${zh}（${item.orig}）`;
    return zh;
  }

  function normalizeReceiptDate(raw) {
    let date = String(raw || "").trim();
    // Safety net for a 民國 year the model left unconverted (e.g. "115-12-19")
    const roc = /^(\d{2,3})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(date);
    if (roc && Number(roc[1]) < 200) {
      date = `${Number(roc[1]) + 1911}-${roc[2].padStart(2, "0")}-${roc[3].padStart(2, "0")}`;
    }
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? date : "";
  }

  function applyReceiptToSheet(r, lang = "zh") {
    const form = document.getElementById("ledgerForm");
    const total = Math.round(Number(r.total) || 0);
    if (total <= 0) {
      showToast("看不出這是收據，請拍清楚一點再試");
      return;
    }
    const currency = r.currency === "TWD" ? "TWD" : "JPY";
    form.elements.currency.value = currency;
    keypadExpr = String(total);
    keypadPrefilled = false;
    commitKeypad();
    renderSheetAmount();
    const orig = String(r.title || "").trim();
    const zh = String(r.title_zh || "").trim();
    const title = (lang === "orig" ? orig || zh : zh || orig).slice(0, 60);
    if (title) form.elements.title.value = title;
    if (LEDGER_CATEGORIES.includes(r.category)) {
      form.elements.category.value = r.category;
      renderSheetCats();
    }
    const date = normalizeReceiptDate(r.date);
    if (date) {
      form.elements.date.value = date;
      renderSheetDate();
    }
    const sym = currency === "TWD" ? "NT$" : "¥";
    const lines = [];
    if (lang !== "orig" && orig && zh && orig !== zh) lines.push(`店名原文：${orig}`);
    receiptItems(r).forEach((item) => {
      const qty = item.qty > 1 ? ` ×${item.qty}` : "";
      const price = item.price > 0 ? ` ${sym}${item.price.toLocaleString("en-US")}` : "";
      lines.push(`${receiptItemLabel(item, lang)}${qty}${price}`);
    });
    if (lines.length && !form.elements.note.value.trim()) {
      form.elements.note.value = lines.join("\n").slice(0, 600);
    }
    updateDetailsSummary();
    showToast("已匯入發票，請確認金額後按 OK");
  }

  // ---------- Review sheet: what was read, with Chinese names, before importing ----------
  let pendingReceipt = null;
  let receiptLang = "zh";

  function renderReceiptReview() {
    const modal = document.getElementById("receiptReviewModal");
    const r = pendingReceipt;
    if (!r) return;
    const currency = r.currency === "TWD" ? "TWD" : "JPY";
    const sym = currency === "TWD" ? "NT$" : "¥";
    const orig = String(r.title || "").trim();
    const zh = String(r.title_zh || "").trim();
    modal.querySelector("[data-rr-store-zh]").textContent = (receiptLang === "orig" ? orig || zh : zh || orig) || "（讀不到店名）";
    modal.querySelector("[data-rr-store-orig]").textContent =
      receiptLang !== "orig" && orig && zh && orig !== zh ? orig : "";
    const total = Math.round(Number(r.total) || 0);
    modal.querySelector("[data-rr-total]").innerHTML =
      `${sym}${total.toLocaleString("en-US")}` +
      (currency === "JPY" ? `<span class="rr-total-sub">約 ${escapeHtml(formatTwd(total))}</span>` : "");
    const date = normalizeReceiptDate(r.date);
    modal.querySelector("[data-rr-meta]").textContent = [
      date ? date.replace(/-/g, "/") : "讀不到日期",
      LEDGER_CATEGORIES.includes(r.category) ? r.category : ""
    ]
      .filter(Boolean)
      .join(" · ");
    modal.querySelectorAll("[data-rr-lang]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.rrLang === receiptLang);
    });
    const items = receiptItems(r);
    modal.querySelector("[data-rr-items]").innerHTML = items.length
      ? items
          .map((item) => {
            const zhName = item.zh && item.zh !== item.orig ? item.zh : "";
            const main = receiptLang === "orig" ? item.orig || item.zh : zhName || item.orig;
            const sub = receiptLang === "both" && zhName ? item.orig : "";
            return `
              <li class="rr-item">
                <div class="rr-item-name">
                  <span class="rr-item-main">${escapeHtml(main)}${item.qty > 1 ? `<span class="rr-item-qty"> ×${item.qty}</span>` : ""}</span>
                  ${sub ? `<span class="rr-item-orig">${escapeHtml(sub)}</span>` : ""}
                </div>
                <span class="rr-item-price tabular">${item.price > 0 ? `${sym}${item.price.toLocaleString("en-US")}` : ""}</span>
              </li>`;
          })
          .join("")
      : `<li class="rr-empty">沒有讀到品項</li>`;
  }

  // Inline edit of the store name: saves into the field shown for the current language
  function startReceiptTitleEdit() {
    const modal = document.getElementById("receiptReviewModal");
    const input = modal.querySelector("[data-rr-store-input]");
    const label = modal.querySelector("[data-rr-store-zh]");
    input.value = label.textContent === "（讀不到店名）" ? "" : label.textContent;
    label.hidden = true;
    modal.querySelector("[data-rr-edit-title]").hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
  }

  function finishReceiptTitleEdit(save) {
    const modal = document.getElementById("receiptReviewModal");
    const input = modal.querySelector("[data-rr-store-input]");
    if (input.hidden) return;
    if (save && pendingReceipt) {
      const value = input.value.trim().slice(0, 60);
      if (receiptLang === "orig") pendingReceipt.title = value;
      else pendingReceipt.title_zh = value;
    }
    input.hidden = true;
    modal.querySelector("[data-rr-store-zh]").hidden = false;
    modal.querySelector("[data-rr-edit-title]").hidden = false;
    renderReceiptReview();
  }

  function openReceiptReview(r) {
    finishReceiptTitleEdit(false);
    pendingReceipt = r;
    renderReceiptReview();
    openModal("receiptReviewModal");
  }


  // 辨識中 overlay: the photo with a sweeping scan line, rotating step text and a cancel button
  const SCAN_STEPS = ["找店名…", "找合計金額…", "看日期…", "判斷分類…", "整理品項…"];
  let scanAbort = null;
  let scanTicker = null;

  function showScanOverlay(base64) {
    const form = document.getElementById("ledgerForm");
    const overlay = form.querySelector("[data-scan-overlay]");
    const step = form.querySelector("[data-scan-step]");
    const time = form.querySelector("[data-scan-time]");
    form.querySelector("[data-scan-thumb]").src = `data:image/jpeg;base64,${base64}`;
    overlay.classList.remove("is-done", "is-leaving", "is-error");
    overlay.querySelector("[data-scan-cancel]").textContent = "取消";
    overlay.querySelector("[data-scan-rekey]").hidden = true;
    overlay.hidden = false;
    const started = Date.now();
    let i = 0;
    step.textContent = "上傳照片…";
    time.textContent = "";
    clearInterval(scanTicker);
    scanTicker = setInterval(() => {
      const secs = Math.floor((Date.now() - started) / 1000);
      time.textContent = `${secs} 秒`;
      if (secs > 0 && secs % 2 === 0) {
        step.textContent = SCAN_STEPS[i % SCAN_STEPS.length];
        i += 1;
      }
    }, 1000);
  }

  function hideScanOverlay(done) {
    const overlay = document.querySelector("#ledgerForm [data-scan-overlay]");
    clearInterval(scanTicker);
    scanTicker = null;
    if (done) {
      overlay.classList.add("is-done");
      overlay.querySelector("[data-scan-step]").textContent = "讀好了";
      overlay.querySelector("[data-scan-time]").textContent = "";
      setTimeout(() => {
        overlay.classList.add("is-leaving");
        setTimeout(() => {
          overlay.hidden = true;
          overlay.classList.remove("is-done", "is-leaving");
        }, 260);
      }, 650);
    } else {
      overlay.hidden = true;
    }
  }

  async function scanReceipt(file) {
    const btn = document.getElementById("ledgerScanBtn");
    const provider = activeScanProvider();
    scanBusy = true;
    btn.classList.add("is-busy");
    btn.disabled = true;
    scanAbort = new AbortController();
    let done = false;
    let failed = null;
    try {
      const base64 = await receiptToJpegBase64(file);
      showScanOverlay(base64);
      const result = await SCAN_PROVIDERS[provider].read(getScanKey(provider), base64, scanAbort.signal);
      done = Number(result && result.total) > 0;
      if (done) {
        // Let the check mark show, then hand over to the review sheet
        setTimeout(() => openReceiptReview(result), 700);
      } else {
        showToast("看不出這是收據，請拍清楚一點再試", 4000);
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        showToast("已取消辨識");
      } else {
        failed = err;
      }
    } finally {
      if (failed) showScanError(failed);
      else hideScanOverlay(done);
      scanAbort = null;
      scanBusy = false;
      btn.classList.remove("is-busy");
      btn.disabled = false;
    }
  }

  // Failure stays on screen with the provider's own words, so it can be read or screenshotted
  function showScanError(err) {
    const overlay = document.querySelector("#ledgerForm [data-scan-overlay]");
    clearInterval(scanTicker);
    scanTicker = null;
    overlay.hidden = false;
    overlay.classList.remove("is-done", "is-leaving");
    overlay.classList.add("is-error");
    overlay.querySelector("[data-scan-step]").textContent = err.message || "辨識失敗";
    overlay.querySelector("[data-scan-time]").textContent = err.detail || "";
    overlay.querySelector("[data-scan-cancel]").textContent = "關閉";
    overlay.querySelector("[data-scan-rekey]").hidden = !err.badKey;
  }

  function closeScanOverlay() {
    const overlay = document.querySelector("#ledgerForm [data-scan-overlay]");
    overlay.hidden = true;
    overlay.classList.remove("is-error", "is-done", "is-leaving");
    overlay.querySelector("[data-scan-cancel]").textContent = "取消";
    overlay.querySelector("[data-scan-rekey]").hidden = true;
  }

  function cancelScan() {
    if (scanAbort) scanAbort.abort();
    else closeScanOverlay();
  }


  function bindReceiptScan() {
    const form = document.getElementById("ledgerForm");
    const input = document.getElementById("ledgerScanInput");
    document.getElementById("ledgerScanBtn").addEventListener("click", async () => {
      if (scanBusy) return;
      if (!navigator.onLine) {
        showToast("離線中，無法辨識發票");
        return;
      }
      if (!activeScanProvider()) {
        // Browsers only open the file picker straight from a tap, not after a dialog,
        // so the first time we save the key and ask for one more tap.
        if (await askScanKey()) showToast("已儲存 API key，再點一次掃描按鈕選照片");
        return;
      }
      input.click();
    });
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      input.value = "";
      if (file) scanReceipt(file);
    });
    form.querySelector("[data-scan-cancel]").addEventListener("click", cancelScan);
    form.querySelector("[data-scan-rekey]").addEventListener("click", () => {
      closeScanOverlay();
      askScanKey(activeScanProvider());
    });
    const review = document.getElementById("receiptReviewModal");
    const titleInput = review.querySelector("[data-rr-store-input]");
    titleInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        finishReceiptTitleEdit(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finishReceiptTitleEdit(false);
      }
    });
    titleInput.addEventListener("blur", () => finishReceiptTitleEdit(true));
    review.addEventListener("click", (e) => {
      if (e.target.closest("[data-rr-edit-title]")) {
        startReceiptTitleEdit();
        return;
      }
      const lang = e.target.closest("[data-rr-lang]");
      if (lang) {
        finishReceiptTitleEdit(true);
        receiptLang = lang.dataset.rrLang;
        renderReceiptReview();
        return;
      }
      if (e.target.closest("[data-rr-import]") && pendingReceipt) {
        finishReceiptTitleEdit(true);
        applyReceiptToSheet(pendingReceipt, receiptLang);
        pendingReceipt = null;
        closeModal("receiptReviewModal");
      }
    });
    form.querySelectorAll("[data-scan-provider]").forEach((row) => {
      const provider = row.dataset.scanProvider;
      const { name } = SCAN_PROVIDERS[provider];
      row.querySelector("[data-scan-key-edit]").addEventListener("click", () => askScanKey(provider));
      row.querySelector("[data-scan-key-use]").addEventListener("click", () => {
        setScanSettings({ scanProvider: provider });
        showToast(`發票辨識改用 ${name}`);
      });
      row.querySelector("[data-scan-key-remove]").addEventListener("click", async () => {
        const text = isKeySynced() ? "已同步的其他裝置也會一起移除。" : "";
        if (!(await askConfirm(`移除 ${name} 的 API key？`, { text, ok: "移除", danger: true }))) return;
        setScanSettings({ [`${provider}Key`]: "" });
        showToast(`已移除 ${name} 的 API key`);
      });
    });
    renderScanKeyStatus();
  }

  function renderSheetCats() {
    const form = document.getElementById("ledgerForm");
    const current = form.elements.category.value;
    form.querySelector('[data-entry-panel="cats"]').innerHTML = LEDGER_CATEGORIES.map(
      (c) => `
        <button type="button" class="lt-cat${c === current ? " is-on" : ""}" data-cat="${escapeHtml(c)}" role="radio" aria-checked="${c === current}">
          ${categoryIconHtml(c, 30)}
          <span class="lt-cat-name">${escapeHtml(c)}</span>
        </button>`
    ).join("") + transitLaneHtml("express", "", "lt-cat-lane");
    form.querySelector("[data-entry-icon]").innerHTML =
      sheetKind === "settle" ? categoryIconHtml("還款", 30) : categoryIconHtml(current || "其他", 30);
  }

  // Quick chips: the titles used most often, each remembering its category.
  function renderSheetChips() {
    const form = document.getElementById("ledgerForm");
    const el = form.querySelector("[data-entry-chips]");
    if (sheetKind === "settle") {
      el.innerHTML = "";
      return;
    }
    const counts = new Map();
    state.ledger.entries.forEach((e) => {
      if (isSettle(e) || !e.title || e.title === e.category) return;
      const prev = counts.get(e.title) || { n: 0, category: e.category };
      counts.set(e.title, { n: prev.n + 1, category: e.category });
    });
    const top = [...counts.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8);
    el.innerHTML =
      top
        .map(([title, { category }]) =>
          `<button type="button" class="lt-chip" data-chip-title="${escapeHtml(title)}" data-chip-cat="${escapeHtml(category)}">${escapeHtml(title)}</button>`
        )
        .join("") +
      `<button type="button" class="lt-chip is-more" data-open-details aria-label="詳細設定：誰付的、分攤、付款方式、標籤、備註"><span data-details-summary></span> <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg></button>`;
  }

  // "我付 · 全員 2 人分攤" on the 詳細設定 chip, so the split is never hidden.
  function updateDetailsSummary() {
    const form = document.getElementById("ledgerForm");
    const el = form.querySelector("[data-details-summary]");
    if (!el) return;
    const payer = form.elements.paidBy.value;
    const split = [...getSplitSelection(form)];
    el.textContent = `${getMemberName(payer)}付 · ${describeSplit({ paidBy: payer, split })}`;
  }

  function showSheetPanel(name) {
    const form = document.getElementById("ledgerForm");
    const panel = name || (sheetKind === "settle" ? "settle" : "cats");
    form.querySelectorAll("[data-entry-panel]").forEach((el) => {
      el.hidden = el.dataset.entryPanel !== panel;
    });
    document.getElementById("ledgerSheetMore").setAttribute("aria-expanded", String(panel === "details"));
    form.querySelector(".lt-sheet-scroll").scrollTop = 0;
  }

  function setSheetKind(kind) {
    const form = document.getElementById("ledgerForm");
    sheetKind = kind === "settle" ? "settle" : "expense";
    form.elements.kind.value = sheetKind;
    form.querySelectorAll("[data-kind]").forEach((btn) => {
      const on = btn.dataset.kind === sheetKind;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-selected", String(on));
    });
    form.querySelectorAll("[data-expense-only]").forEach((el) => {
      el.hidden = sheetKind === "settle";
    });
    const method = form.elements.method;
    const keep = method.value;
    const list = sheetKind === "settle" ? SETTLE_METHODS : LEDGER_METHODS;
    method.innerHTML = list.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
    method.value = list.includes(keep) ? keep : list[0];
    form.elements.title.placeholder = sheetKind === "settle" ? "備註（選填）" : "輸入項目";
    form.elements.title.hidden = sheetKind === "settle";
    renderSheetCats();
    renderSheetChips();
    updateDetailsSummary();
    showSheetPanel();
  }

  const STOP_TO_LEDGER_CATEGORY = { sight: "門票體驗", food: "餐飲", shop: "購物", transit: "交通", stay: "住宿" };

  // 記帳 from a stop: name, category, day and estimate are already filled in
  function openLedgerForStop(stopId) {
    if (shareView.active) return;
    const found = findStopAndDayById(stopId);
    if (!found) return;
    openLedgerSheet({
      title: cleanStopPlaceTitle(found.stop.title) || found.stop.title,
      category: STOP_TO_LEDGER_CATEGORY[found.stop.category] || "其他",
      date: dayIsoDate(found.day),
      jpy: Number(found.stop.cost) || 0
    });
  }

  // entry: edit it (expense or repayment). Otherwise kind "settle" starts a repayment
  // (optionally prefilled from a settlement suggestion), anything else a new expense.
  function openLedgerSheet({ entry = null, kind = "expense", from = "", to = "", jpy = 0, title = "", category = "", date = "" } = {}) {
    const form = document.getElementById("ledgerForm");
    const members = getLedgerMembers();
    ledgerEditingId = entry ? entry.id : null;
    setFormRate(form, entry);
    if (entry) {
      fillEntryForm(form, entry);
      setSheetKind(isSettle(entry) ? "settle" : "expense");
      if (isSettle(entry)) {
        form.querySelector("[data-settle-from]").value = entry.paidBy;
        form.elements.to.value = getSettleTo(entry);
        form.elements.title.value = "";
        setSelectValue(form.elements.method, entry.method || SETTLE_METHODS[0]);
      }
      renderEntryStamp(entry);
    } else {
      ledgerSplit.ledgerForm = null;
      resetLedgerForm();
      if (title) form.elements.title.value = title;
      if (category) form.elements.category.value = category;
      if (date) form.elements.date.value = date;
      setSheetKind(kind);
      renderEntryForm(form);
      // A new expense starts as personal (only the payer); tap 全員 or names to split
      ledgerSplit.ledgerForm = new Set([form.elements.paidBy.value]);
      renderSplitChips(form);
      updateSplitHint(form);
      if (kind === "settle") {
        form.querySelector("[data-settle-from]").value = from || (members[1] || members[0]).id;
        form.elements.to.value = to || members[0].id;
      }
      if (jpy > 0) {
        keypadExpr = String(Math.round(jpy));
        keypadPrefilled = true; // the first digit typed replaces it
        commitKeypad();
      }
      document.getElementById("ledgerEntryStamp").textContent = "";
    }
    updateDetailsSummary();
    document.getElementById("ledgerSheetDelete").hidden = !entry;
    document.getElementById("ledgerEntryDuplicateBtn").hidden = !entry || isSettle(entry);
    renderSheetDate();
    renderSheetAmount();
    openModal("ledgerSheet");
  }

  function saveLedgerSheet() {
    const form = document.getElementById("ledgerForm");
    const editing = ledgerEditingId ? state.ledger.entries.findIndex((x) => x.id === ledgerEditingId) : -1;
    if (ledgerEditingId && editing < 0) {
      closeModal("ledgerSheet");
      showToast("這筆記帳已不存在（可能已在其他裝置刪除）");
      return;
    }
    let fields;
    if (sheetKind === "settle") {
      commitKeypad();
      const from = form.querySelector("[data-settle-from]").value;
      const to = form.elements.to.value;
      const { currency, amount } = readAmount(form);
      if (from === to) {
        showToast("還錢的人和收款人不能是同一位");
        return;
      }
      if (!(amount > 0)) {
        showToast("請先用鍵盤輸入金額");
        return;
      }
      const note = form.elements.note.value.trim();
      fields = {
        kind: "settle",
        date: form.elements.date.value || todayIso(),
        title: "還款",
        jpy: currency === "TWD" ? Math.round(amount / formRate(form)) : amount,
        ...(currency === "TWD" ? { currency: "TWD", twd: amount } : {}),
        rate: formRate(form),
        category: "還款",
        paidBy: from,
        method: form.elements.method.value,
        split: [to],
        ...(note ? { note } : {})
      };
    } else {
      fields = readEntryForm(form);
      if (!fields) return;
    }
    if (editing >= 0) {
      const prev = state.ledger.entries[editing];
      state.ledger.entries[editing] = { id: prev.id, createdAt: prev.createdAt, ...fields, updatedAt: Date.now() };
      showToast(sheetKind === "settle" ? "已更新還款紀錄" : "已更新這筆記帳");
    } else {
      state.ledger.entries.push({ id: makeId(sheetKind === "settle" ? "set" : "led"), createdAt: Date.now(), ...fields });
      showToast(
        sheetKind === "settle"
          ? `已記錄 ${getMemberName(fields.paidBy)} 還給 ${getMemberName(fields.split[0])}`
          : fields.currency === "TWD"
            ? `已記帳 ${formatTwdAmount(fields.twd)}`
            : `已記帳 ${formatJpy(fields.jpy)}`
      );
    }
    saveState();
    closeModal("ledgerSheet");
    renderLedger();
  }

  // ---------- Day budget (當天預算): progress bar + per-category breakdown ----------

  let ledgerBudgetDate = null; // null = today

  function getLedgerBudget() {
    const b = state.ledger.budget || {};
    const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
    return {
      daily: Math.max(0, Number(b.daily) || 0),
      basis: b.basis === "mine" ? "mine" : "all",
      categories: obj(b.categories), // last-used category amounts, only to prefill the sheet
      days: obj(b.days), // date -> that day's budget; a day without one has no budget
      dayCats: obj(b.dayCats), // date -> that day's category budgets
      dayRates: obj(b.dayRates) // date -> exchange rate when that budget was set
    };
  }

  // A day only has a budget if one was set for that very day: nothing carries over
  // from other days or from the last-used amount.
  function getDayBudget(date) {
    const v = Number(getLedgerBudget().days[date]);
    const rate = Number(getLedgerBudget().dayRates[date]) || getRate();
    return v > 0 ? { amount: v, rate, custom: true } : { amount: 0, rate, custom: false };
  }

  function getDayCatBudgets(date, cap) {
    return cap > 0 ? getLedgerBudget().dayCats[date] || {} : {};
  }

  function shiftIsoDate(iso, delta) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
    d.setDate(d.getDate() + delta);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // What counts toward the budget: the whole entry, or only the first member's share.
  function budgetValue(entry, basis) {
    const amount = entryMoney(entry);
    if (basis !== "mine") return amount;
    const me = getLedgerMembers()[0];
    const valid = (entry.split || []).filter((id) => getLedgerMembers().some((m) => m.id === id));
    const parts = valid.length ? valid : [entry.paidBy];
    return me && parts.includes(me.id) ? amount.times(1 / parts.length) : new Money();
  }

  function getDaySpending(date, basis) {
    const byCat = new Map();
    let total = new Money();
    state.ledger.entries.forEach((e) => {
      if (isSettle(e) || e.date !== date) return;
      const v = budgetValue(e, basis);
      if (v <= 0) return;
      total = total.plus(v);
      addTo(byCat, e.category || "其他", v);
    });
    return { total, byCat };
  }

  // Ring: the full circle is the day's budget (or the day's total when there is
  // no budget / it is exceeded); each category is one segment, in fixed order.
  const RING_LABELS = { 門票體驗: "門票" }; // short names that fit on a segment

  function renderBudgetRing(segments, base, over) {
    const R = 49;
    const C = 2 * Math.PI * R;
    const GAP = 1.4; // ≈2px surface gap between segments at the rendered size
    const LABEL_SIZE = 7.2; // viewBox units (≈11px at the rendered size)
    // Label point on the ring's centre line, from the arc's start and length.
    const labelAt = (start, len) => {
      const angle = ((start + len / 2) / C) * 2 * Math.PI - Math.PI / 2;
      return { x: 60 + R * Math.cos(angle), y: 60 + R * Math.sin(angle) };
    };
    const fits = (text, len) => len >= text.length * LABEL_SIZE + 6;

    let offset = 0;
    const arcs = [];
    const labels = [];
    if (base > 0) {
      segments.forEach(({ cat, value }) => {
        const len = (value / base) * C;
        const drawn = Math.max(0, len - (segments.length > 1 ? GAP : 0));
        if (drawn > 0) {
          arcs.push(`<circle class="ring-seg" cx="60" cy="60" r="${R}" stroke="${categoryColor(cat)}"
            stroke-dasharray="${drawn.toFixed(2)} ${(C - drawn).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}">
            <title>${escapeHtml(cat)} ${formatJpy(value)}</title></circle>`);
          const text = RING_LABELS[cat] || cat;
          if (fits(text, drawn)) {
            const { x, y } = labelAt(offset, drawn);
            labels.push(`<text class="ring-label" x="${x.toFixed(2)}" y="${y.toFixed(2)}">${escapeHtml(text)}</text>`);
          }
        }
        offset += len;
      });
      // Unspent budget (the grey track) gets a quiet label too.
      const left = C - offset;
      if (!over && left > 0 && fits("剩餘", left)) {
        const { x, y } = labelAt(offset, left);
        labels.push(`<text class="ring-label is-left" x="${x.toFixed(2)}" y="${y.toFixed(2)}">剩餘</text>`);
      }
    }
    return `
      <svg class="budget-ring${over ? " is-over" : ""}" viewBox="0 0 120 120" aria-hidden="true">
        ${over ? `<circle class="ring-over" cx="60" cy="60" r="59.1"></circle>` : ""}
        <circle class="ring-track" cx="60" cy="60" r="${R}"></circle>
        <g transform="rotate(-90 60 60)">${arcs.join("")}</g>
        <circle class="ring-edge" cx="60" cy="60" r="${R + 8.5}"></circle>
        <circle class="ring-edge" cx="60" cy="60" r="${R - 8.5}"></circle>
        <g class="ring-labels" style="font-size: ${LABEL_SIZE}px">${labels.join("")}</g>
      </svg>`;
  }

  // A slide's breakdown sits beside its ring on wide screens. On phones it goes
  // under the cards instead, so one slide's list never stretches the other card.
  const ledgerPhoneLayout = window.matchMedia("(max-width: 768px)");

  function placeSlideDetail(slide, html) {
    const below = document.querySelector(`#ledgerSlideDetails [data-slide-detail="${slide}"] .day-budget-side`);
    const isPhone = ledgerPhoneLayout.matches;
    below.innerHTML = isPhone ? html.trim() : "";
    return isPhone ? "" : `<div class="day-budget-side">${html}</div>`;
  }

  function renderLedgerDayBudget() {
    const el = document.getElementById("ledgerDayBudget");
    if (!el) return;
    const date = ledgerBudgetDate || todayIso();
    const isToday = date === todayIso();
    const budget = getLedgerBudget();
    const { amount: capJpy, rate: capRate } = getDayBudget(date);
    const cap = moneyAt(capJpy, capRate);
    const left = (limit, used) => limit.plus(used, -1).floor();
    const { total, byCat } = getDaySpending(date, budget.basis);
    const tripDay = getTripDayForDate(date);
    const over = cap > 0 && total > cap + 0.5;
    const catBudgets = getDayCatBudgets(date, capJpy);

    const cats = [
      ...LEDGER_CATEGORIES,
      ...[...byCat.keys()].filter((c) => !LEDGER_CATEGORIES.includes(c))
    ].filter((c) => byCat.has(c) || Number(catBudgets[c]) > 0);
    const segments = cats.filter((c) => byCat.get(c) > 0).map((c) => ({ cat: c, value: byCat.get(c) }));
    const base = cap > 0 ? Math.max(cap, total) : total.jpy;

    // The line under the amount doubles as the budget button (pencil = editable)
    const PENCIL = `<svg class="ring-edit-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>`;
    const noteText = cap > 0 ? (over ? `超支 ${formatMain(left(total, cap))}` : `剩 ${formatMain(left(cap, total))}`) : "未設預算";
    const centerSub = `<button type="button" class="ring-center-note ring-edit${over ? " is-over" : ""}" data-action="edit-day-budget" aria-label="${cap > 0 ? "調整預算" : "設定預算"}">${noteText}${PENCIL}</button>`;

    const overCats = cats.filter((c) => {
      const catCap = Number(catBudgets[c]) || 0;
      return catCap > 0 && (byCat.get(c) || 0) > catCap + 0.5;
    }).length;
    const legend = cats
      .map((c) => {
        const spent = byCat.get(c) || new Money();
        const catCap = moneyAt(catBudgets[c], capRate);
        const catOver = catCap > 0 && spent > catCap + 0.5;
        const share = total > 0 ? Math.round((spent / total) * 100) : 0;
        const note = catCap > 0
          ? catOver
            ? `<span class="day-budget-cat-note is-over">超支 ${formatMain(left(spent, catCap))}</span>`
            : `<span class="day-budget-cat-note">剩 ${formatMain(left(catCap, spent))}</span>`
          : spent > 0
            ? `<span class="day-budget-cat-note">${share}%</span>`
            : "";
        const bar = catCap > 0
          ? `<div class="stat-bar-track has-cap"><div class="stat-bar-fill" style="width: ${Math.min(100, (spent / catCap) * 100).toFixed(1)}%; background: ${catOver ? "var(--red)" : categoryColor(c)}"></div></div>`
          : "";
        return `
          <div class="day-budget-cat${catOver ? " is-over" : ""}" title="${escapeHtml(c)} ${formatMain(spent)}${catCap > 0 ? ` / 預算 ${formatMain(catCap)}` : ""}">
            <div class="stat-bar-label">
              <span class="stat-bar-name"><span class="cat-swatch" style="background: ${categoryColor(c)}"></span>${escapeHtml(c)}${note}</span>
              <span class="stat-bar-value tabular">${formatMain(spent)}${catCap > 0 ? `<span class="day-budget-cat-cap"> / ${formatMain(catCap)}</span>` : ""}</span>
            </div>
            ${bar}
          </div>`;
      })
      .join("");

    // Only the non-default basis is worth a word; "all members" is the norm.
    const basisNote = budget.basis === "mine" ? ` · 只算${escapeHtml(getLedgerMembers()[0]?.name || "我")}的分攤` : "";
    const pct = cap > 0 ? Math.round((total / cap) * 100) : null;
    const sideHtml = `
      ${
        cap > 0
          ? `<p class="day-budget-summary tabular">${over ? `<strong class="is-over">已用 ${pct}%</strong>` : `<strong>已用 ${pct}%</strong>`} · ${formatOther(total)}${basisNote}</p>`
          : basisNote // the ring already says 未設預算; only the non-default basis needs a word
            ? `<p class="day-budget-empty">${basisNote.replace(/^ · /, "")}</p>`
            : ""
      }
      ${
        legend
          ? renderFold(
              "day-cats",
              `<span class="fold-title">分類明細</span>
               <span class="fold-swatches" aria-hidden="true">${cats
                 .filter((c) => byCat.get(c) > 0)
                 .map((c) => `<span class="cat-swatch" style="background: ${categoryColor(c)}"></span>`)
                 .join("")}</span>
               <span class="fold-peek">${cats.length} 類${
                 overCats ? `<span class="fold-alert"> · ${overCats} 類超支</span>` : ""
               }</span>`,
              `<div class="day-budget-cats">${legend}</div>`
            )
          : ""
      }`;
    el.innerHTML = `
      <div class="day-budget-head">
        <div class="day-budget-stepper">
          <button type="button" class="icon-btn" data-budget-nav="-1" aria-label="前一天">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"></polyline></svg>
          </button>
          <label class="day-budget-date day-budget-date-picker tabular" title="選擇日期">
            <svg class="day-budget-cal-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="3.5" y="5" width="17" height="15" rx="2.5"></rect>
              <line x1="3.5" y1="10" x2="20.5" y2="10"></line>
              <line x1="8" y1="3" x2="8" y2="6.5"></line>
              <line x1="16" y1="3" x2="16" y2="6.5"></line>
            </svg>
            <span class="day-budget-date-text">${escapeHtml(formatLedgerDate(date))}${tripDay ? `<span class="ledger-day-tag">DAY ${tripDay.id}</span>` : ""}${isToday ? `<span class="day-budget-today">今天</span>` : ""}</span>
            <input type="date" class="day-budget-date-input" data-budget-date-input value="${escapeHtml(date)}" aria-label="選擇要查看預算的日期" />
          </label>
          <button type="button" class="icon-btn" data-budget-nav="1" aria-label="後一天">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"></polyline></svg>
          </button>
        </div>
        ${isToday ? "" : `<button type="button" class="btn btn-ghost day-budget-jump" data-budget-nav="today">回到今天</button>`}
      </div>
      <div class="day-budget-body">
        <div class="ring-wrap" role="img" aria-label="${isToday ? "今天" : "這天"}花了 ${formatMain(total)}${cap > 0 ? `，預算 ${formatMain(cap)}，${over ? `超支 ${formatMain(left(total, cap))}` : `剩 ${formatMain(left(cap, total))}`}` : ""}">
          ${renderBudgetRing(segments, base, over)}
          <div class="ring-center tabular">
            <span class="ring-center-label">${isToday ? "今天花了" : "這天花了"}</span>
            <span class="ring-center-value">${formatMain(total)}</span>
            ${centerSub}
          </div>
        </div>
        ${placeSlideDetail(0, sideHtml)}
      </div>
    `;
  }

  // Slide 2: the whole trip so far (my actual spending), one segment per category.
  function renderLedgerTripRing() {
    const el = document.getElementById("ledgerTripRing");
    if (!el) return;
    const total = computeMySpending();
    const byCat = new Map();
    let catTotal = new Money();
    const days = new Set();
    state.ledger.entries.forEach((e) => {
      if (isSettle(e)) return;
      const v = budgetValue(e, "mine");
      if (v <= 0) return;
      catTotal = catTotal.plus(v);
      days.add(e.date);
      addTo(byCat, e.category || "其他", v);
    });
    const cats = [...LEDGER_CATEGORIES, ...[...byCat.keys()].filter((c) => !LEDGER_CATEGORIES.includes(c))].filter((c) => byCat.get(c) > 0);
    const segments = cats.map((c) => ({ cat: c, value: byCat.get(c) }));
    const legend = cats
      .map((c) => {
        const v = byCat.get(c);
        return `
          <div class="day-budget-cat">
            <div class="stat-bar-label">
              <span class="stat-bar-name"><span class="cat-swatch" style="background: ${categoryColor(c)}"></span>${escapeHtml(c)}<span class="day-budget-cat-note">${Math.round((v / catTotal) * 100)}%</span></span>
              <span class="stat-bar-value tabular">${formatMain(v)}</span>
            </div>
          </div>`;
      })
      .join("");
    el.innerHTML = `
      <div class="day-budget-head">
        <span class="day-budget-date">整趟旅程</span>
        <span class="day-budget-today">${days.size ? `記帳 ${days.size} 天` : ""}</span>
      </div>
      <div class="day-budget-body">
        <div class="ring-wrap" role="img" aria-label="整趟旅程花了 ${formatMain(total)}">
          ${renderBudgetRing(segments, catTotal.jpy, false)}
          <div class="ring-center tabular">
            <span class="ring-center-label">總花費</span>
            <span class="ring-center-value">${formatMain(total)}</span>
          </div>
        </div>
        ${placeSlideDetail(1, legend ? `<div class="day-budget-cats">${legend}</div>` : `<p class="day-budget-none">尚無記帳</p>`)}
      </div>`;
  }

  function openLedgerBudgetModal() {
    const form = document.getElementById("ledgerBudgetForm");
    const date = ledgerBudgetDate || todayIso();
    const budget = getLedgerBudget();
    const own = Number(budget.days[date]) || 0;
    const ownCats = budget.dayCats[date] || {};
    form.elements.currency.value = "JPY";
    form.elements.amount.value = own > 0 ? Math.round(own) : "";
    document.getElementById("ledgerBudgetModalTitle").textContent = `${formatLedgerDate(date)} 的預算`;
    const tripDay = getTripDayForDate(date);
    const est = tripDay ? tripDay.stops.reduce((sum, st) => sum + (Number(st.cost) || 0), 0) : 0;
    document.getElementById("ledgerBudgetDayHint").textContent = est > 0
      ? `參考：DAY ${tripDay.id} 行程各站預估花費合計 ${formatJpy(est)}`
      : "";
    form.elements.basis.value = budget.basis;
    form.querySelectorAll('input[name="cat"]').forEach((input) => {
      const v = Number(ownCats[input.dataset.cat]) || 0;
      input.value = v > 0 ? Math.round(v) : "";
    });
    // Reusing the last numbers is an explicit tap, never automatic
    const fill = document.getElementById("ledgerBudgetFillBtn");
    const hasLast = budget.daily > 0;
    fill.hidden = own > 0 || !hasLast;
    fill.textContent = `帶入上次的 ${formatJpy(budget.daily)}`;
    fill.onclick = () => {
      form.elements.currency.value = "JPY";
      form.elements.amount.value = Math.round(budget.daily);
      form.querySelectorAll('input[name="cat"]').forEach((input) => {
        const v = Number(budget.categories[input.dataset.cat]) || 0;
        input.value = v > 0 ? Math.round(v) : "";
      });
      updateAmountHint(form);
      fill.hidden = true;
    };
    updateAmountHint(form);
    openModal("ledgerBudgetModal");
  }

  // ---------- Ledger sheets: edit entry / repayment / fixed expense ----------

  let ledgerEditingId = null;
  let expenseEditingId = null;

  function findLedgerEntry(id) {
    return state.ledger.entries.find((e) => e.id === id) || null;
  }

  function renderEntryStamp(entry) {
    const parts = [];
    if (entry.createdAt) parts.push(`建立於 ${formatStamp(entry.createdAt)}`);
    if (entry.updatedAt) parts.push(`最後修改 ${formatStamp(entry.updatedAt)}`);
    document.getElementById("ledgerEntryStamp").textContent = parts.join(" · ");
  }

  // id = edit that fixed expense; no id = add a new one
  function openExpenseModal(id) {
    const form = document.getElementById("expenseEditForm");
    const exp = id ? state.expenses.find((x) => x.id === id) : null;
    if (id && !exp) return;
    expenseEditingId = exp ? exp.id : null;
    setFormRate(form, exp);
    form.elements.title.value = exp ? exp.name || "" : "";
    setSelectValue(form.elements.category, exp ? exp.category || "其他" : "購物");
    if (exp) fillAmount(form, exp);
    else {
      form.elements.currency.value = "JPY";
      form.elements.amount.value = "";
    }
    setFormTags(form, exp ? exp.tags : []);
    updateAmountHint(form);
    document.getElementById("expenseModalTitle").textContent = exp ? "編輯固定支出" : "新增固定支出";
    document.getElementById("expenseDeleteBtn").hidden = !exp;
    openModal("expenseModal");
  }

  // One sheet edits three things: the trip title (hero), the logo text (top-left
  // brand) and a day's titles (banner title + the short one on the day tabs).
  let titleEditTarget = { kind: "trip" };
  let draftBrandIcon = "dot";
  let draftBrandHankoAuto = true;
  let draftLandmarkId = "tokyo-tower";
  let draftLandmarkFilter = "all";

  function updateBrandPreview() {
    const visuals = window.TRIP_VISUALS;
    if (!visuals) return;
    const textInput = document.getElementById("metaTitle");
    const previewMark = document.getElementById("brandPreviewMark");
    const previewText = document.getElementById("brandPreviewText");
    const hankoWrap = document.getElementById("brandHankoAutoWrap");
    const txt = (textInput && textInput.value.trim()) || DEFAULT_BRAND;
    if (previewText) previewText.textContent = txt;
    renderBrandMarkEl(previewMark, draftBrandIcon, txt, draftBrandHankoAuto);
    if (hankoWrap) hankoWrap.hidden = draftBrandIcon !== "hanko";
    const grid = document.getElementById("brandIconGrid");
    if (grid) {
      const hankoOptionMark = grid.querySelector('[data-brand-icon="hanko"] .brand-icon-option-mark');
      if (hankoOptionMark) {
        renderBrandMarkEl(hankoOptionMark, "hanko", txt, draftBrandHankoAuto);
      }
    }
  }

  function renderBrandIconGrid() {
    const grid = document.getElementById("brandIconGrid");
    const visuals = window.TRIP_VISUALS;
    if (!grid || !visuals) return;
    const textInput = document.getElementById("metaTitle");
    const txt = (textInput && textInput.value.trim()) || state.meta.brand || DEFAULT_BRAND;
    grid.innerHTML = visuals.BRAND_ICONS.map((icon) => {
      const active = icon.id === draftBrandIcon;
      const svg = visuals.renderBrandMark(icon.id, txt, draftBrandHankoAuto);
      return `
        <button
          type="button"
          class="brand-icon-option${active ? " is-active" : ""}"
          data-brand-icon="${escapeHtml(icon.id)}"
          role="radio"
          aria-checked="${active}"
          title="${escapeHtml(icon.desc || icon.name)}"
        >
          <span class="brand-icon-option-mark" aria-hidden="true">${svg}</span>
          <span class="brand-icon-option-name">${escapeHtml(icon.name)}</span>
        </button>`;
    }).join("");
  }

  function openTitleModal(target = { kind: "trip" }) {
    const day = target.kind === "day" ? state.days.find((d) => d.id === target.dayId) : null;
    if (target.kind === "day" && !day) return;
    titleEditTarget = target;
    const input = document.getElementById("metaTitle");
    const brandGroup = document.getElementById("metaBrandIconGroup");
    const hankoCheck = document.getElementById("brandHankoAutoCheck");
    const dateGroup = document.getElementById("metaDateRangeGroup");
    const dateInput = document.getElementById("metaTitleDateRange");
    const hideDateCheck = document.getElementById("metaHideDateRange");
    const shortGroup = document.getElementById("metaShortTitleGroup");
    const shortInput = document.getElementById("metaShortTitle");
    const openLandmarkBtn = document.getElementById("titleOpenLandmarkBtn");
    const isTrip = target.kind === "trip";
    const isBrand = target.kind === "brand";
    const copy = {
      trip: { heading: "編輯主題", label: "主題字", placeholder: "例如：京都五日、大阪行", max: 20, value: state.meta.title, required: true },
      brand: { heading: "自訂 Logo", label: "Logo 文字", placeholder: "旅程名稱", max: 16, value: state.meta.brand || DEFAULT_BRAND, required: true },
      travelers: { heading: "編輯同行／備註小字", label: "小字內容（留白即不顯示）", placeholder: "例如：2 人自由行、獨旅", max: 40, value: state.meta.travelers || "", required: false },
      checklistDesc: { heading: "編輯清單說明小字", label: "說明內容（留白即不顯示）", placeholder: "例如：出發前確認票券與行李", max: 120, value: getChecklistDesc(), required: false },
      day: day && { heading: `編輯 Day ${day.id} 標題`, label: "當天標題", placeholder: day.shortTitle || "", max: 40, value: day.title, required: true }
    }[target.kind];
    document.getElementById("titleModalTitle").textContent = copy.heading;
    document.querySelector('#titleModal label[for="metaTitle"]').textContent = copy.label;
    input.placeholder = copy.placeholder;
    input.maxLength = copy.max;
    input.required = copy.required !== false;
    input.value = copy.value || "";
    if (brandGroup) {
      brandGroup.hidden = !isBrand;
      if (isBrand) {
        const visuals = window.TRIP_VISUALS;
        draftBrandIcon = (state.meta && state.meta.brandIcon) || (visuals ? visuals.DEFAULT_BRAND_ICON : "dot");
        draftBrandHankoAuto = !(state.meta && state.meta.brandHankoAuto === false);
        if (hankoCheck) hankoCheck.checked = draftBrandHankoAuto;
        renderBrandIconGrid();
        updateBrandPreview();
      }
    }
    if (dateGroup && dateInput && hideDateCheck) {
      dateGroup.hidden = !isTrip;
      dateInput.value = isTrip ? state.meta.dateRange || "" : "";
      const isHidden = isTrip && Boolean(state.meta.hideDateRange);
      hideDateCheck.checked = isHidden;
      dateInput.disabled = isHidden;
    }
    if (openLandmarkBtn) {
      openLandmarkBtn.hidden = !(isTrip && state.meta.hideLandmark);
    }
    shortGroup.hidden = !day;
    shortInput.required = Boolean(day);
    shortInput.value = day ? day.shortTitle || "" : "";
    openModal("titleModal");
    if (isTrip && target.focus === "date" && dateInput && !dateInput.disabled) {
      setTimeout(() => dateInput.focus(), 40);
    }
  }

  function updateCountdownPreview() {
    const dateInput = document.getElementById("countdownDateInput");
    const hideCheck = document.getElementById("countdownHideCheck");
    const hint = document.getElementById("countdownPreviewHint");
    if (!dateInput || !hideCheck || !hint) return;
    dateInput.disabled = hideCheck.checked;
    if (hideCheck.checked) {
      hint.textContent = "將隱藏倒數（之後可長按右側城市圖標，點左下角「設定倒數」重新開啟）";
      return;
    }
    const picked = parseIsoDate(dateInput.value);
    if (!picked) {
      const auto = getAutoTripDates();
      if (auto) {
        const total = Math.round((auto.last - auto.first) / 86400000) + 1;
        const { text, label } = formatCountdownState(auto.first, total);
        hint.textContent = `未指定日期時跟隨行程首日（${formatDateToIso(auto.first)} · ${text} ${label}）`;
      } else {
        hint.textContent = "選擇出發日期即可顯示倒數";
      }
      return;
    }
    const totalDays = Math.max(1, (state.days && state.days.length) || 1);
    const { text, label } = formatCountdownState(picked, totalDays);
    hint.textContent = `預覽：${text}（${label}）`;
  }

  function openCountdownModal() {
    const dateInput = document.getElementById("countdownDateInput");
    const hideCheck = document.getElementById("countdownHideCheck");
    const autoBtn = document.getElementById("countdownAutoBtn");
    const openLandmarkBtn = document.getElementById("countdownOpenLandmarkBtn");
    if (!dateInput || !hideCheck) return;
    const autoRange = getAutoTripDates();
    const autoIso = autoRange ? formatDateToIso(autoRange.first) : "";
    const currentIso = String(state.meta.countdownDate || "").trim();
    dateInput.value = currentIso || autoIso || todayIso();
    hideCheck.checked = Boolean(state.meta.hideCountdown);
    const showAuto = Boolean(currentIso && autoIso);
    if (autoBtn) autoBtn.hidden = !showAuto;
    if (openLandmarkBtn) openLandmarkBtn.hidden = !(state.meta.hideLandmark && !showAuto);
    updateCountdownPreview();
    openModal("countdownModal");
  }

  function updateLandmarkPreview() {
    const visuals = window.TRIP_VISUALS;
    if (!visuals) return;
    const lm = visuals.getLandmark(draftLandmarkId);
    const hideCheck = document.getElementById("landmarkHideCheck");
    const isHidden = Boolean(hideCheck && hideCheck.checked);
    const stage = document.getElementById("landmarkPreviewStage");
    const badge = document.getElementById("landmarkPreviewBadge");
    const nameEl = document.getElementById("landmarkPreviewName");
    const subEl = document.getElementById("landmarkPreviewSub");
    const artEl = document.getElementById("landmarkPreviewArt");
    const gridWrap = document.getElementById("landmarkGridWrap");
    if (stage) stage.classList.toggle("is-hidden-state", isHidden);
    if (gridWrap) gridWrap.classList.toggle("is-disabled", isHidden);
    if (badge) badge.textContent = isHidden ? "已隱藏" : lm.badge || lm.city;
    if (nameEl) nameEl.textContent = lm.name;
    if (subEl) {
      subEl.textContent = isHidden
        ? "儲存後將不顯示右側圖標（之後可長按主標題或倒數重新開啟）"
        : lm.subtitle;
    }
    if (artEl) {
      artEl.innerHTML = `<svg class="landmark-svg landmark-preview-svg" viewBox="0 0 140 172" aria-hidden="true">${lm.svg}</svg>`;
    }
  }

  function renderLandmarkGrid() {
    const wrap = document.getElementById("landmarkGridWrap");
    const visuals = window.TRIP_VISUALS;
    if (!wrap || !visuals) return;
    const list = visuals.LANDMARKS;
    const renderCards = (items) =>
      `<div class="landmark-grid">${items
        .map((lm) => {
          const active = lm.id === draftLandmarkId;
          return `
            <button
              type="button"
              class="landmark-card${active ? " is-active" : ""}"
              data-landmark-id="${escapeHtml(lm.id)}"
              role="radio"
              aria-checked="${active}"
            >
              <span class="landmark-card-art" aria-hidden="true">
                <svg class="landmark-svg" viewBox="0 0 140 172">${lm.svg}</svg>
              </span>
              <span class="landmark-card-meta">
                <span class="landmark-card-title">${escapeHtml(lm.name)}</span>
                <span class="landmark-card-sub">${escapeHtml(lm.subtitle)}</span>
              </span>
            </button>`;
        })
        .join("")}</div>`;

    if (draftLandmarkFilter === "cities") {
      wrap.innerHTML = renderCards(list.filter((lm) => lm.group === "city"));
    } else if (draftLandmarkFilter === "tokyo") {
      wrap.innerHTML = renderCards(list.filter((lm) => lm.isTokyo));
    } else {
      const cities = list.filter((lm) => lm.group === "city");
      const tokyoAreas = list.filter((lm) => lm.group === "tokyo-area");
      wrap.innerHTML = `
        <div>
          <p class="landmark-group-label">日本 10 大城市</p>
          ${renderCards(cities)}
        </div>
        <div>
          <p class="landmark-group-label">東京都其他區域</p>
          ${renderCards(tokyoAreas)}
        </div>`;
    }

    const pills = document.getElementById("landmarkFilterPills");
    if (pills) {
      pills.querySelectorAll("[data-lm-filter]").forEach((btn) => {
        const on = btn.dataset.lmFilter === draftLandmarkFilter;
        btn.classList.toggle("is-active", on);
        btn.setAttribute("aria-selected", String(on));
      });
    }
  }

  function openLandmarkModal() {
    const visuals = window.TRIP_VISUALS;
    if (!visuals) return;
    draftLandmarkId = visuals.getLandmark(state.meta && state.meta.landmark).id;
    draftLandmarkFilter = "all";
    const hideCheck = document.getElementById("landmarkHideCheck");
    if (hideCheck) hideCheck.checked = Boolean(state.meta && state.meta.hideLandmark);
    renderLandmarkGrid();
    updateLandmarkPreview();
    openModal("landmarkModal");
  }

  function openBudgetCapModal() {
    const form = document.getElementById("budgetCapForm");
    form.elements.currency.value = "JPY";
    form.elements.amount.value = Math.round(Number(state.meta.budgetCapJpy) || 230000);
    const planned = getFixedExpensesJpy() + getItineraryTotalJpy();
    document.getElementById("budgetCapHint").textContent =
      `目前固定支出加行程預估共 ${formatJpy(planned)}（${formatTwd(planned)}）。上限只用來顯示進度條，不會影響其他金額。`;
    updateAmountHint(form);
    openModal("budgetCapModal");
  }

  // Sheets editing something that disappeared (deleted on another device, reset, import).
  function closeStaleLedgerSheets() {
    let closed = false;
    if (ledgerEditingId && !findLedgerEntry(ledgerEditingId)) {
      closeModal("ledgerSheet");
      closed = true;
    }
    if (expenseEditingId && !state.expenses.some((x) => x.id === expenseEditingId)) {
      closeModal("expenseModal");
      closed = true;
    }
    return closed;
  }

  function exportLedgerCsv() {
    const entries = [...state.ledger.entries].sort(
      (a, b) => String(a.date).localeCompare(String(b.date)) || (a.createdAt || 0) - (b.createdAt || 0)
    );
    if (!entries.length) {
      showToast("還沒有記帳可以匯出");
      return;
    }
    // Quote when needed; a leading = + - @ would run as a spreadsheet formula.
    const cell = (value) => {
      let s = String(value ?? "");
      if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ["日期", "類型", "項目", "分類", "金額 (JPY)", "原幣", "原幣金額", "付款人", "分攤成員", "每人分攤 (JPY)", "付款方式", "標籤", "備註", "匯率"];
    const rows = entries.map((e) => {
      const jpy = Math.round(entryJpy(e));
      const isTwd = e.currency === "TWD" && Number(e.twd) > 0;
      const original = [isTwd ? "TWD" : "JPY", isTwd ? Math.round(e.twd) : jpy];
      if (isSettle(e)) {
        const to = getMemberName(getSettleTo(e));
        return [e.date, "還款", `${getMemberName(e.paidBy)} → ${to}`, "", jpy, ...original, getMemberName(e.paidBy), to, "", e.method, "", e.note, entryRate(e)];
      }
      const split = (e.split || []).length ? e.split : [e.paidBy];
      return [
        e.date,
        "支出",
        e.title,
        e.category,
        jpy,
        ...original,
        getMemberName(e.paidBy),
        split.map(getMemberName).join("、"),
        Math.round(jpy / split.length),
        e.method,
        normalizeTagList(e.tags).join("、"),
        e.note,
        entryRate(e)
      ];
    });
    const csv = [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${tripFileName()}-記帳-${todayIso()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已匯出 ${entries.length} 筆記帳`);
  }

  // ---------- Pure-JS Offline Excel (.xlsx) Export ----------

  let xlsxCrcTable = null;
  function crc32Bytes(bytes) {
    if (!xlsxCrcTable) {
      xlsxCrcTable = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        xlsxCrcTable[i] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = xlsxCrcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function buildZipBlob(files, mimeType) {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
    const dosDate = ((Math.max(0, now.getFullYear() - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0xf) << 5) | (now.getDate() & 0x1f);
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    files.forEach((file) => {
      const nameBytes = enc.encode(file.name);
      const dataBytes = typeof file.data === "string" ? enc.encode(file.data) : file.data;
      const crc = crc32Bytes(dataBytes);
      const size = dataBytes.length;

      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 flag
      lv.setUint16(8, 0, true); // STORED (no compression — synchronous & universal)
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      localParts.push(local, dataBytes);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      central.set(nameBytes, 46);
      centralParts.push(central);

      offset += local.length + size;
    });

    const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...localParts, ...centralParts, eocd], { type: mimeType });
  }

  function xlsxEscape(value) {
    return String(value ?? "")
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function xlsxColLetter(index) {
    let n = index + 1;
    let out = "";
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  function xlsxDisplayWidth(text) {
    let w = 0;
    for (const ch of String(text ?? "")) {
      w += ch.charCodeAt(0) > 255 ? 2.1 : 1.05;
    }
    return w;
  }

  function buildXlsxStylesXml() {
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<numFmts count="5">` +
      `<numFmt numFmtId="164" formatCode="&quot;¥&quot;#,##0;-&quot;¥&quot;#,##0;&quot;¥&quot;0"/>` +
      `<numFmt numFmtId="165" formatCode="&quot;NT$&quot;#,##0;-&quot;NT$&quot;#,##0;&quot;NT$&quot;0"/>` +
      `<numFmt numFmtId="166" formatCode="#,##0"/>` +
      `<numFmt numFmtId="167" formatCode="0.0%"/>` +
      `<numFmt numFmtId="168" formatCode="0.000"/>` +
      `</numFmts>` +
      `<fonts count="6">` +
      `<font><sz val="11"/><color rgb="FF1B1A17"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="11"/><color rgb="FF1B1A17"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="12"/><color rgb="FF1B1A17"/><name val="Calibri"/></font>` +
      `<font><sz val="10"/><color rgb="FF6B655B"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="11"/><color rgb="FF2E5A3E"/><name val="Calibri"/></font>` +
      `<font><b/><sz val="11"/><color rgb="FFA63D26"/><name val="Calibri"/></font>` +
      `</fonts>` +
      `<fills count="5">` +
      `<fill><patternFill patternType="none"/></fill>` +
      `<fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFEFEBE3"/><bgColor indexed="64"/></patternFill></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFF7F4EE"/><bgColor indexed="64"/></patternFill></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFE5EFE8"/><bgColor indexed="64"/></patternFill></fill>` +
      `</fills>` +
      `<borders count="4">` +
      `<border><left/><right/><top/><bottom/><diagonal/></border>` +
      `<border>` +
      `<left style="thin"><color rgb="FFDDD6C8"/></left>` +
      `<right style="thin"><color rgb="FFDDD6C8"/></right>` +
      `<top style="thin"><color rgb="FFDDD6C8"/></top>` +
      `<bottom style="thin"><color rgb="FFDDD6C8"/></bottom>` +
      `<diagonal/>` +
      `</border>` +
      `<border>` +
      `<left style="thin"><color rgb="FFDDD6C8"/></left>` +
      `<right style="thin"><color rgb="FFDDD6C8"/></right>` +
      `<top style="thin"><color rgb="FFC9C0B1"/></top>` +
      `<bottom style="medium"><color rgb="FF8D877C"/></bottom>` +
      `<diagonal/>` +
      `</border>` +
      `<border>` +
      `<left style="thin"><color rgb="FFDDD6C8"/></left>` +
      `<right style="thin"><color rgb="FFDDD6C8"/></right>` +
      `<top style="thin"><color rgb="FF8D877C"/></top>` +
      `<bottom style="double"><color rgb="FF1B1A17"/></bottom>` +
      `<diagonal/>` +
      `</border>` +
      `</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="19">` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>` +
      `<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
      `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="167" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="0" fontId="1" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
      `<xf numFmtId="164" fontId="1" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="165" fontId="1" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="166" fontId="1" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
      `<xf numFmtId="164" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="164" fontId="5" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="168" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>` +
      `<xf numFmtId="167" fontId="1" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
      `</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `</styleSheet>`
    );
  }

  function buildXlsxSheetXml(sheet) {
    const rows = sheet.rows || [];
    const maxCols = rows.reduce((m, r) => Math.max(m, (r.cells || []).length), 1);
    const widths = Array.from({ length: maxCols }, (_, i) => (sheet.minWidths && sheet.minWidths[i]) || 8);

    const rowXmls = rows.map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const cells = row.cells || [];
      const ht = row.height ? ` ht="${row.height}" customHeight="1"` : "";
      const cellXmls = cells.map((cell, cIdx) => {
        if (cell === null || cell === undefined) return "";
        const obj = typeof cell === "object" && !Array.isArray(cell) ? cell : { v: cell };
        const ref = `${xlsxColLetter(cIdx)}${rowNum}`;
        const sAttr = obj.s ? ` s="${obj.s}"` : "";

        if (obj.f) {
          const val = Number.isFinite(obj.v) ? `<v>${obj.v}</v>` : "";
          widths[cIdx] = Math.max(widths[cIdx], xlsxDisplayWidth(String(obj.v ?? "")) + 5);
          return `<c r="${ref}"${sAttr}><f>${xlsxEscape(obj.f)}</f>${val}</c>`;
        }
        if (typeof obj.v === "number" && Number.isFinite(obj.v)) {
          widths[cIdx] = Math.max(widths[cIdx], xlsxDisplayWidth(String(Math.round(obj.v))) + 6);
          return `<c r="${ref}"${sAttr}><v>${obj.v}</v></c>`;
        }
        const text = String(obj.v ?? "");
        if (!text) return sAttr ? `<c r="${ref}"${sAttr}/>` : "";
        const lineMax = text.split(/\r?\n/).reduce((m, line) => Math.max(m, xlsxDisplayWidth(line)), 0);
        widths[cIdx] = Math.max(widths[cIdx], lineMax + 3);
        const preserve = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : "";
        return `<c r="${ref}" t="inlineStr"${sAttr}><is><t${preserve}>${xlsxEscape(text)}</t></is></c>`;
      });
      return `<row r="${rowNum}"${ht}>${cellXmls.join("")}</row>`;
    });

    const colsXml = widths
      .map((w, i) => {
        const clamped = Math.min(Math.max(w, 8), (sheet.maxWidths && sheet.maxWidths[i]) || 36);
        return `<col min="${i + 1}" max="${i + 1}" width="${clamped.toFixed(1)}" customWidth="1"/>`;
      })
      .join("");

    const paneXml = sheet.freezeHeader
      ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>`
      : "";
    const dimRef = `A1:${xlsxColLetter(maxCols - 1)}${Math.max(1, rows.length)}`;
    const autoFilterXml = sheet.autoFilter ? `<autoFilter ref="${sheet.autoFilter}"/>` : "";

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<dimension ref="${dimRef}"/>` +
      `<sheetViews><sheetView workbookViewId="0">${paneXml}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="21"/>` +
      `<cols>${colsXml}</cols>` +
      `<sheetData>${rowXmls.join("")}</sheetData>` +
      autoFilterXml +
      `</worksheet>`
    );
  }

  function buildXlsxBlob(sheets) {
    const sheetOverrides = sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join("");
    const contentTypes =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      sheetOverrides +
      `</Types>`;

    const rootRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`;

    const workbookSheets = sheets
      .map((s, i) => `<sheet name="${xlsxEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join("");
    const workbook =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${workbookSheets}</sheets>` +
      `</workbook>`;

    const sheetRels = sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join("");
    const stylesRelId = sheets.length + 1;
    const workbookRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheetRels +
      `<Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`;

    const files = [
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rootRels },
      { name: "xl/workbook.xml", data: workbook },
      { name: "xl/_rels/workbook.xml.rels", data: workbookRels },
      { name: "xl/styles.xml", data: buildXlsxStylesXml() },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: buildXlsxSheetXml(s) }))
    ];

    return buildZipBlob(files, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  }

  function exportLedgerXlsx() {
    const entries = [...state.ledger.entries].sort(
      (a, b) => String(a.date).localeCompare(String(b.date)) || (a.createdAt || 0) - (b.createdAt || 0)
    );
    if (!entries.length) {
      showToast("還沒有記帳可以匯出");
      return;
    }

    const rate = getRate();
    const { total, balances, transfers } = computeLedger();
    const expenses = entries.filter((e) => !isSettle(e));
    const settlements = entries.filter(isSettle);

    // Style index shorthand (matches buildXlsxStylesXml cellXfs order)
    const S = {
      HDR: 1,
      TXT: 2,
      CTR: 3,
      JPY: 4,
      TWD: 5,
      INT: 6,
      PCT: 7,
      TOT_LBL: 8,
      TOT_JPY: 9,
      TOT_TWD: 10,
      TOT_INT: 11,
      SEC: 12,
      POS: 13,
      NEG: 14,
      RATE: 15,
      MUTE: 16,
      WRAP: 17,
      TOT_PCT: 18
    };

    const entryTwd = (e) => Math.round(entryMoney(e).twd);

    // --- Sheet 1: 記帳明細 ---
    const detailHeaders = [
      "日期",
      "行程天數",
      "類型",
      "項目",
      "分類",
      "金額 (JPY)",
      "換算台幣 (TWD)",
      "原幣",
      "原幣金額",
      "付款人",
      "分攤成員",
      "每人分攤 (JPY)",
      "付款方式",
      "標籤",
      "備註",
      "匯率"
    ];
    let expenseJpySum = 0;
    let expenseTwdSum = 0;
    let settleJpySum = 0;
    let settleTwdSum = 0;

    const detailRows = [
      { height: 26, cells: detailHeaders.map((h) => ({ v: h, s: S.HDR })) },
      ...entries.map((e) => {
        const jpy = Math.round(entryJpy(e));
        const twd = entryTwd(e);
        const isTwd = e.currency === "TWD" && Number(e.twd) > 0;
        const tripDay = getTripDayForDate(e.date);
        const dayLabel = tripDay ? `DAY ${tripDay.id}` : "";
        const origCur = isTwd ? "TWD" : "JPY";
        const origAmt = isTwd ? Math.round(Number(e.twd)) : jpy;

        if (isSettle(e)) {
          settleJpySum += jpy;
          settleTwdSum += twd;
          const to = getMemberName(getSettleTo(e));
          return {
            cells: [
              { v: e.date || "", s: S.CTR },
              { v: dayLabel, s: S.CTR },
              { v: "還款", s: S.CTR },
              { v: `${getMemberName(e.paidBy)} → ${to}`, s: S.TXT },
              { v: "", s: S.CTR },
              { v: jpy, s: S.JPY },
              { v: twd, s: S.TWD },
              { v: origCur, s: S.CTR },
              { v: origAmt, s: isTwd ? S.TWD : S.JPY },
              { v: getMemberName(e.paidBy), s: S.CTR },
              { v: to, s: S.TXT },
              { v: "", s: S.TXT },
              { v: e.method || "", s: S.CTR },
              { v: "", s: S.TXT },
              { v: e.note || "", s: S.WRAP },
              { v: entryRate(e), s: S.RATE }
            ]
          };
        }

        expenseJpySum += jpy;
        expenseTwdSum += twd;
        const split = (e.split || []).length ? e.split : [e.paidBy];
        return {
          cells: [
            { v: e.date || "", s: S.CTR },
            { v: dayLabel, s: S.CTR },
            { v: "支出", s: S.CTR },
            { v: e.title || "", s: S.TXT },
            { v: e.category || "其他", s: S.CTR },
            { v: jpy, s: S.JPY },
            { v: twd, s: S.TWD },
            { v: origCur, s: S.CTR },
            { v: origAmt, s: isTwd ? S.TWD : S.JPY },
            { v: getMemberName(e.paidBy), s: S.CTR },
            { v: split.map(getMemberName).join("、"), s: S.TXT },
            { v: Math.round(jpy / split.length), s: S.JPY },
            { v: e.method || "", s: S.CTR },
            { v: normalizeTagList(e.tags).join("、"), s: S.TXT },
            { v: e.note || "", s: S.WRAP },
            { v: entryRate(e), s: S.RATE }
          ]
        };
      })
    ];

    const lastDataRow = entries.length + 1;
    detailRows.push({
      height: 24,
      cells: [
        { v: "支出總計", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: `${expenses.length} 筆`, s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { f: `SUMIF(C2:C${lastDataRow},"支出",F2:F${lastDataRow})`, v: expenseJpySum, s: S.TOT_JPY },
        { f: `SUMIF(C2:C${lastDataRow},"支出",G2:G${lastDataRow})`, v: expenseTwdSum, s: S.TOT_TWD },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL },
        { v: "", s: S.TOT_LBL }
      ]
    });

    if (settlements.length) {
      detailRows.push({
        height: 22,
        cells: [
          { v: "還款總計", s: S.MUTE },
          { v: "", s: S.MUTE },
          { v: `${settlements.length} 筆`, s: S.MUTE },
          { v: "（還款不計入旅費總支出）", s: S.MUTE },
          { v: "", s: S.MUTE },
          { f: `SUMIF(C2:C${lastDataRow},"還款",F2:F${lastDataRow})`, v: settleJpySum, s: S.JPY },
          { f: `SUMIF(C2:C${lastDataRow},"還款",G2:G${lastDataRow})`, v: settleTwdSum, s: S.TWD }
        ]
      });
    }

    // --- Sheet 2: 分帳結算 ---
    const settleRows = [
      { height: 26, cells: [{ v: "旅程記帳總覽", s: S.SEC }, { v: "", s: S.SEC }, { v: "", s: S.SEC }, { v: "", s: S.SEC }] },
      { cells: [{ v: "旅程名稱", s: S.HDR }, { v: (state.meta && state.meta.title) || DEFAULT_BRAND, s: S.TXT }, { v: "匯出日期", s: S.HDR }, { v: todayIso(), s: S.CTR }] },
      { cells: [{ v: "目前匯率 (1 JPY → TWD)", s: S.HDR }, { v: rate, s: S.RATE }, { v: "記帳筆數", s: S.HDR }, { v: settlements.length ? `支出 ${expenses.length} 筆 · 還款 ${settlements.length} 筆` : `支出 ${expenses.length} 筆`, s: S.CTR }] },
      { cells: [{ v: "旅費總支出 (JPY)", s: S.HDR }, { v: Math.round(total), s: S.TOT_JPY }, { v: "換算台幣 (TWD)", s: S.HDR }, { v: Math.round(total.twd), s: S.TOT_TWD }] },
      { cells: [] },
      { height: 26, cells: [{ v: "每人收支", s: S.SEC }, ...Array(7).fill({ v: "", s: S.SEC })] },
      {
        height: 25,
        cells: ["成員", "已付 (JPY)", "應分攤 (JPY)", "已還 (JPY)", "已收 (JPY)", "淨額 (JPY)", "淨額 (TWD)", "結算狀態"].map((h) => ({ v: h, s: S.HDR }))
      },
      ...balances.map((b) => {
        const net = Math.sign(b.net) * Math.round(Math.abs(b.net));
        const netStyle = net > 0 ? S.POS : net < 0 ? S.NEG : S.JPY;
        const status = net > 0 ? `應收 ¥${net.toLocaleString("en-US")}` : net < 0 ? `應付 ¥${(-net).toLocaleString("en-US")}` : "已平衡";
        return {
          cells: [
            { v: b.name, s: S.TXT },
            { v: Math.round(b.paid), s: S.JPY },
            { v: Math.round(b.share), s: S.JPY },
            { v: Math.round(b.sent), s: S.JPY },
            { v: Math.round(b.received), s: S.JPY },
            { v: net, s: netStyle },
            { v: Math.sign(net) * Math.round(debtShare(b.net, Math.abs(net)).twd), s: S.TWD },
            { v: status, s: S.CTR }
          ]
        };
      }),
      {
        height: 24,
        cells: [
          { v: "合計", s: S.TOT_LBL },
          { v: Math.round(balances.reduce((s, b) => s + b.paid.jpy, 0)), s: S.TOT_JPY },
          { v: Math.round(balances.reduce((s, b) => s + b.share.jpy, 0)), s: S.TOT_JPY },
          { v: Math.round(balances.reduce((s, b) => s + b.sent.jpy, 0)), s: S.TOT_JPY },
          { v: Math.round(balances.reduce((s, b) => s + b.received.jpy, 0)), s: S.TOT_JPY },
          { v: 0, s: S.TOT_JPY },
          { v: 0, s: S.TOT_TWD },
          { v: "", s: S.TOT_LBL }
        ]
      },
      { cells: [] },
      { height: 26, cells: [{ v: "結算建議（最少轉帳次數）", s: S.SEC }, { v: "", s: S.SEC }, { v: "", s: S.SEC }, { v: "", s: S.SEC }] },
      {
        height: 25,
        cells: ["付款人", "收款人", "金額 (JPY)", "換算台幣 (TWD)"].map((h) => ({ v: h, s: S.HDR }))
      },
      ...(transfers.length
        ? transfers.map((t) => ({
            cells: [
              { v: t.from, s: S.CTR },
              { v: t.to, s: S.CTR },
              { v: Math.round(t.jpy), s: S.JPY },
              { v: Math.round(t.money.twd), s: S.TWD }
            ]
          }))
        : [{ cells: [{ v: "目前帳目已平衡，不需要互相轉帳。", s: S.MUTE }] }])
    ];

    // --- Sheet 3: 花費統計 ---
    const byCat = new Map();
    const byDate = new Map();
    const byMethod = new Map();
    const byTag = new Map();
    let statTotal = 0;

    expenses.forEach((e) => {
      const v = entryJpy(e);
      const twd = entryTwd(e);
      statTotal += v;
      const add = (map, key) => {
        const cur = map.get(key) || { count: 0, jpy: 0, twd: 0 };
        cur.count += 1;
        cur.jpy += v;
        cur.twd += twd;
        map.set(key, cur);
      };
      add(byCat, e.category || "其他");
      add(byDate, e.date || "未指定");
      add(byMethod, e.method || "其他");
      normalizeTagList(e.tags).forEach((t) => add(byTag, `#${t}`));
    });

    const catList = [...byCat.entries()].sort((a, b) => b[1].jpy - a[1].jpy);
    const dateList = [...byDate.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const methodList = [...byMethod.entries()].sort((a, b) => b[1].jpy - a[1].jpy);
    const tagList = [...byTag.entries()].sort((a, b) => b[1].jpy - a[1].jpy);

    const statsRows = [];
    if (!expenses.length) {
      statsRows.push({ cells: [{ v: "目前尚無支出紀錄可統計。", s: S.MUTE }] });
    } else {
      statsRows.push(
        { height: 26, cells: [{ v: "依分類統計", s: S.SEC }, ...Array(4).fill({ v: "", s: S.SEC })] },
        { height: 25, cells: ["分類", "筆數", "金額 (JPY)", "換算台幣 (TWD)", "佔比"].map((h) => ({ v: h, s: S.HDR })) },
        ...catList.map(([label, d]) => ({
          cells: [
            { v: label, s: S.TXT },
            { v: d.count, s: S.INT },
            { v: Math.round(d.jpy), s: S.JPY },
            { v: Math.round(d.twd), s: S.TWD },
            { v: statTotal > 0 ? d.jpy / statTotal : 0, s: S.PCT }
          ]
        })),
        {
          height: 24,
          cells: [
            { v: "合計", s: S.TOT_LBL },
            { v: expenses.length, s: S.TOT_INT },
            { v: Math.round(statTotal), s: S.TOT_JPY },
            { v: expenseTwdSum, s: S.TOT_TWD },
            { v: 1, s: S.TOT_PCT }
          ]
        },
        { cells: [] },
        { height: 26, cells: [{ v: "依日期統計", s: S.SEC }, ...Array(4).fill({ v: "", s: S.SEC })] },
        { height: 25, cells: ["日期", "行程天數", "筆數", "金額 (JPY)", "換算台幣 (TWD)"].map((h) => ({ v: h, s: S.HDR })) },
        ...dateList.map(([date, d]) => {
          const tripDay = getTripDayForDate(date);
          return {
            cells: [
              { v: date, s: S.CTR },
              { v: tripDay ? `DAY ${tripDay.id}` : "", s: S.CTR },
              { v: d.count, s: S.INT },
              { v: Math.round(d.jpy), s: S.JPY },
              { v: Math.round(d.twd), s: S.TWD }
            ]
          };
        }),
        {
          height: 24,
          cells: [
            { v: `日均（${dateList.length} 天）`, s: S.TOT_LBL },
            { v: "", s: S.TOT_LBL },
            { v: expenses.length, s: S.TOT_INT },
            { v: Math.round(statTotal / Math.max(1, dateList.length)), s: S.TOT_JPY },
            { v: Math.round(expenseTwdSum / Math.max(1, dateList.length)), s: S.TOT_TWD }
          ]
        },
        { cells: [] },
        { height: 26, cells: [{ v: "依付款方式統計", s: S.SEC }, ...Array(4).fill({ v: "", s: S.SEC })] },
        { height: 25, cells: ["付款方式", "筆數", "金額 (JPY)", "換算台幣 (TWD)", "佔比"].map((h) => ({ v: h, s: S.HDR })) },
        ...methodList.map(([label, d]) => ({
          cells: [
            { v: label, s: S.TXT },
            { v: d.count, s: S.INT },
            { v: Math.round(d.jpy), s: S.JPY },
            { v: Math.round(d.twd), s: S.TWD },
            { v: statTotal > 0 ? d.jpy / statTotal : 0, s: S.PCT }
          ]
        }))
      );

      if (tagList.length) {
        statsRows.push(
          { cells: [] },
          { height: 26, cells: [{ v: "依標籤統計（一筆多標籤會分別計入）", s: S.SEC }, ...Array(4).fill({ v: "", s: S.SEC })] },
          { height: 25, cells: ["標籤", "筆數", "金額 (JPY)", "換算台幣 (TWD)", "佔比"].map((h) => ({ v: h, s: S.HDR })) },
          ...tagList.map(([label, d]) => ({
            cells: [
              { v: label, s: S.TXT },
              { v: d.count, s: S.INT },
              { v: Math.round(d.jpy), s: S.JPY },
              { v: Math.round(d.twd), s: S.TWD },
              { v: statTotal > 0 ? d.jpy / statTotal : 0, s: S.PCT }
            ]
          }))
        );
      }
    }

    const blob = buildXlsxBlob([
      {
        name: "記帳明細",
        rows: detailRows,
        freezeHeader: true,
        autoFilter: `A1:P${lastDataRow}`,
        minWidths: [12, 10, 8, 18, 11, 14, 15, 8, 14, 10, 16, 15, 11, 14, 22, 9],
        maxWidths: [14, 12, 10, 34, 14, 16, 16, 10, 16, 14, 26, 16, 14, 24, 42, 11]
      },
      {
        name: "分帳結算",
        rows: settleRows,
        minWidths: [20, 15, 15, 14, 14, 14, 15, 16]
      },
      {
        name: "花費統計",
        rows: statsRows,
        minWidths: [18, 12, 15, 16, 11]
      }
    ]);

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${tripFileName()}-記帳-${todayIso()}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已匯出 Excel（${entries.length} 筆記帳，含結算與統計）`);
  }

  // ---------- Phone calendar (.ics) ----------
  // One file with every stop, flight and dated list item. Each event keeps the same UID, so
  // importing a newer file updates the calendar instead of adding everything twice.

  function icsText(value) {
    return String(value || "")
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r?\n/g, "\\n");
  }

  // Lines may be at most 75 bytes; longer ones continue after a space
  function icsFold(line) {
    const bytes = new TextEncoder();
    let out = "";
    let width = 0;
    for (const ch of line) {
      const n = bytes.encode(ch).length;
      if (width + n > 74) {
        out += "\r\n ";
        width = 1;
      }
      out += ch;
      width += n;
    }
    return out;
  }

  const icsStamp = (date) => date.toISOString().replace(/[-:]|\.\d{3}/g, "");

  // A wall-clock time at UTC+offset; without an offset, the time on this phone
  function icsMoment(iso, time, offset) {
    const [y, mo, d] = iso.split("-").map(Number);
    const [h, mi] = time.split(":").map(Number);
    return offset === undefined ? new Date(y, mo - 1, d, h, mi) : new Date(Date.UTC(y, mo - 1, d, h - offset, mi));
  }

  const JAPAN_OFFSET = 9;
  const AIRPORT_OFFSETS = { TPE: 8, TSA: 8, RMQ: 8, KHH: 8, TNN: 8, HKG: 8, MFM: 8, SIN: 8, PVG: 8, BKK: 7 };

  function buildTripIcs() {
    const events = [];
    const add = ({ id, title, start, end, date, place, notes, alarms = [] }) => {
      const lines = [
        "BEGIN:VEVENT",
        `UID:${activeTripId}-${id}@trip-2-japan`,
        `DTSTAMP:${icsStamp(new Date())}`,
        `SEQUENCE:${Math.floor(Date.now() / 60000)}`,
        ...(date
          ? [`DTSTART;VALUE=DATE:${date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${shiftIsoDate(date, 1).replace(/-/g, "")}`, "TRANSP:TRANSPARENT"]
          : [`DTSTART:${icsStamp(start)}`, `DTEND:${icsStamp(end)}`]),
        `SUMMARY:${icsText(title)}`,
        ...(place ? [`LOCATION:${icsText(place)}`] : []),
        ...(notes ? [`DESCRIPTION:${icsText(notes)}`] : []),
        ...alarms.flatMap((trigger) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(title)}`, `TRIGGER:${trigger}`, "END:VALARM"]),
        "END:VEVENT"
      ];
      events.push(lines);
    };

    // Flights: a day ahead and three hours ahead
    const flightStarts = new Map(); // "2027-01-13 13:45" → flight number
    ["outbound", "inbound"].forEach((key) => {
      const f = flightFieldsFromLine(state.meta.flight && state.meta.flight[key]);
      if (!f.Date || !f.FromTime) return;
      const offsetOf = (code) => AIRPORT_OFFSETS[code] ?? JAPAN_OFFSET;
      const start = icsMoment(f.Date, f.FromTime, offsetOf(f.FromCode));
      let end = f.ToTime ? icsMoment(f.Date, f.ToTime, offsetOf(f.ToCode)) : new Date(start.getTime() + 3 * 3600000);
      if (end <= start) end = new Date(end.getTime() + 86400000);
      flightStarts.set(`${f.Date} ${f.FromTime}`, f.FlightNo);
      add({
        id: `flight-${key}`,
        title: [f.FlightNo, [f.FromCode, f.ToCode].filter(Boolean).join(" → ")].filter(Boolean).join(" ") || "航班",
        start,
        end,
        place: [f.FromCode, f.FromTerm].filter(Boolean).join(" "),
        notes: state.meta.flight.note || "",
        alarms: ["-PT24H", "-PT3H"]
      });
    });

    // Stops: until the next one, at most two hours. Getting somewhere rings 30 minutes ahead.
    state.days.forEach((day) => {
      const iso = dayIsoDate(day);
      if (!iso) return;
      const stops = sortedStops(day).filter((s) => timeToMinutes(s.time) !== null);
      stops.forEach((stop, i) => {
        const time = stop.time.padStart(5, "0");
        const flightNo = flightStarts.get(`${iso} ${time}`);
        if (flightNo && stop.title.includes(flightNo)) return; // already there as the flight
        const next = stops[i + 1];
        const gap = next ? timeToMinutes(next.time) - timeToMinutes(stop.time) : 60;
        const start = icsMoment(iso, time, JAPAN_OFFSET);
        add({
          id: stop.id,
          title: stop.title,
          start,
          end: new Date(start.getTime() + Math.min(120, Math.max(15, gap)) * 60000),
          place: stop.mapQuery || "",
          notes: [stop.transit, stop.note].filter(Boolean).join("\n"),
          alarms: stop.category === "transit" ? ["-PT30M"] : []
        });
      });
    });

    // List items with a deadline that are still open, in this phone's own time
    openChecks().forEach((item) => {
      if (!parseIsoDate(item.due)) return;
      if (item.dueTime) {
        const start = icsMoment(item.due, item.dueTime);
        add({ id: item.id, title: item.text, start, end: new Date(start.getTime() + 30 * 60000), alarms: ["-PT30M", "-PT5M"] });
      } else {
        add({ id: item.id, title: item.text, date: item.due, alarms: ["PT9H"] }); // 9 in the morning
      }
    });

    const text = [
      ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//trip-2-japan//ZH-TW", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(tripFileName())}`],
      ...events,
      ["END:VCALENDAR"]
    ]
      .flat()
      .map(icsFold)
      .join("\r\n");
    return { text: `${text}\r\n`, count: events.length };
  }

  function exportTripIcs() {
    const { text, count } = buildTripIcs();
    if (!count) {
      showToast("還沒有排好時間的行程可以匯出");
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${tripFileName()}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已匯出 ${count} 個項目，打開檔案就能加入行事曆`, 3600);
  }

  // ---------- Rendering: Cloud Sync Status ----------

  const CLOUD_STATUS_TEXT = {
    local: "僅存本機",
    disabled: "尚未設定 Firebase",
    loading: "連線中…",
    unavailable: "雲端暫時無法使用",
    "signed-out": "未登入",
    connecting: "正在連線雲端…",
    syncing: "正在上傳修改…",
    synced: "已同步",
    stalled: "連不到雲端資料庫",
    offline: "離線中",
    error: "同步發生錯誤"
  };

  function renderTripThumbSvg(item) {
    const visuals = window.TRIP_VISUALS;
    if (visuals && !item.hideLandmark) {
      const lm = visuals.getLandmark(item.landmark || "tokyo-tower");
      if (lm) {
        return `<svg class="landmark-svg trip-lib-thumb-svg" viewBox="0 0 140 172" aria-hidden="true">${lm.svg}</svg>`;
      }
    }
    return `<svg class="trip-lib-thumb-svg is-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polygon points="15.5 8.5 13.6 13.6 8.5 15.5 10.4 10.4 15.5 8.5"/></svg>`;
  }

  // First time here: make a trip, or bring one back from the account or a backup file
  function renderWelcome() {
    const show = isPlaceholder() && !shareView.active;
    document.getElementById("welcome").hidden = !show;
    document.body.classList.toggle("is-welcome", show);
    if (!show) return;
    const { status = "local", user, message = "" } = cloudInfo;
    const failed = status === "stalled" || status === "error";
    const note = !user ? "" : failed ? message : status === "synced" ? "這個帳號裡還沒有行程。" : "正在帶回你的行程…";
    document.getElementById("welcomeRestoreBtn").hidden = !readBackups().length;
    const noteEl = document.getElementById("welcomeStatus");
    noteEl.textContent = note;
    noteEl.hidden = !note;
    document.getElementById("welcomeSignInBtn").hidden = Boolean(user) || !(status === "signed-out" || status === "error");
  }

  function renderCloudStatus() {
    const status = cloudInfo.status || "local";
    const text = CLOUD_STATUS_TEXT[status] || status;
    const btn = document.getElementById("cloudBtn");
    if (btn) {
      btn.dataset.status = status;
      btn.setAttribute("aria-label", `帳號、行程與設定（${text}）`);
      btn.title = `帳號、行程與設定（${text}）`;
    }

    renderWelcome();
    renderAccount(status, text);
    renderTripLibrary();
  }

  // "今天 09:58", or "12/18 21:30" for another day
  function formatSyncTime(ms) {
    const at = new Date(ms);
    const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
    const isToday = at.toDateString() === new Date().toDateString();
    return `${isToday ? "今天" : `${at.getMonth() + 1}/${at.getDate()}`} ${time}`;
  }

  // Top of the settings page: who is signed in, with 登入 / 登出 right there, and the sync state
  function renderAccount(status, text) {
    const info = document.getElementById("accountInfo");
    if (!info) return;
    const { user, message = "", lastSyncedAt } = cloudInfo;
    const failed = status === "stalled" || status === "error";

    let avatar = `<span class="account-avatar is-empty"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></svg></span>`;
    let name = "尚未登入";
    let detail = "登入後，手機與電腦會自動同步";
    if (user) {
      name = user.displayName || "Google 帳號";
      detail = user.email || "";
      avatar = user.photoURL
        ? `<img class="account-avatar" src="${escapeHtml(user.photoURL)}" alt="" referrerpolicy="no-referrer" />`
        : `<span class="account-avatar">${escapeHtml((user.displayName || user.email || "?").slice(0, 1))}</span>`;
    } else if (status === "loading" || status === "connecting") {
      name = text;
      detail = "正在確認登入狀態";
    } else if (status === "unavailable") {
      name = text;
      detail = "修改先存在這台裝置，恢復連線後重新開啟就能登入同步";
    } else if (status === "local" || status === "disabled") {
      name = "資料存在這台裝置";
      detail = "要跨裝置同步，請先完成 Firebase 設定（步驟見 README）";
    }
    info.innerHTML = `
      ${avatar}
      <span class="setting-text">
        <span class="account-name">${escapeHtml(name)}</span>
        <span class="account-detail${user ? " is-email" : ""}">${escapeHtml(detail)}</span>
      </span>`;

    let note = "";
    if (failed) note = message || (status === "stalled" ? "雲端資料庫一直沒有回應。" : "請稍後再試。");
    else if (status === "offline") note = "修改先存在這台裝置，恢復連線後自動上傳";
    document.getElementById("accountSync").hidden = !user && !failed;
    document.getElementById("accountSyncText").innerHTML = `
      <span class="account-sync-line">
        <span class="cloud-dot" data-status="${escapeHtml(status)}"></span>
        <span>${user ? escapeHtml(text) : "無法登入"}</span>
        ${user && lastSyncedAt ? `<span class="account-sync-time tabular">${status === "synced" ? "" : "上次同步 "}${formatSyncTime(lastSyncedAt)}</span>` : ""}
      </span>
      ${note ? `<span class="setting-note${failed ? " is-error" : ""}">${escapeHtml(note)}</span>` : ""}
      ${failed && user ? `<span class="setting-note">修改都已存在這台裝置，不會遺失</span>` : ""}`;

    document.getElementById("cloudSignInBtn").hidden = Boolean(user) || !(status === "signed-out" || status === "error");
    document.getElementById("cloudSignOutBtn").hidden = !user;
    document.getElementById("cloudReconnectBtn").hidden = !(user && failed);
  }

  function renderTripLibrary() {
    const list = document.getElementById("tripLibraryList");
    if (!list) return;
    const visuals = window.TRIP_VISUALS;
    const sortedTrips = [...tripLibraryIndex].sort((a, b) => {
      if (a.id === activeTripId) return -1;
      if (b.id === activeTripId) return 1;
      return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
    });
    const canDelete = sortedTrips.length > 1;
    list.innerHTML = sortedTrips
      .map((item) => {
        const isActive = item.id === activeTripId;
        const cleanTitle = String(item.title || DEFAULT_BRAND).replace(/[。.]$/, "").trim();
        const cityInfo = visuals && item.city ? visuals.getCity(item.city) : null;
        // "2027 / 01 / 06 (三) — 01 / 13 (三)" → "2027/01/06 — 01/13", so it fits on a phone
        const dates = String(item.dateRange || "")
          .replace(/\s*\/\s*/g, "/")
          .replace(/\s*[(（][^)）]*[)）]/g, "")
          .trim();
        const metaParts = [];
        if (item.daysCount) metaParts.push(`${item.daysCount} 天`);
        if (dates) metaParts.push(dates);
        else if (cityInfo) metaParts.push(cityInfo.shortName);
        return `
          <div class="trip-lib-row" data-trip-id="${escapeHtml(item.id)}">
            <button type="button" class="trip-lib-main" data-trip-switch="${escapeHtml(item.id)}" aria-current="${isActive ? "true" : "false"}">
              <span class="trip-lib-thumb">${renderTripThumbSvg(item)}</span>
              <span class="trip-lib-info">
                <span class="trip-lib-title-row">
                  <span class="trip-lib-title">${escapeHtml(cleanTitle)}</span>
                  ${isActive ? `<span class="trip-lib-badge">使用中</span>` : ""}
                  ${item.cloudOnly ? `<span class="trip-lib-badge is-cloud">雲端</span>` : ""}
                </span>
                <span class="trip-lib-meta tabular">${escapeHtml(metaParts.join(" · ") || "日本行程")}</span>
              </span>
            </button>
            <button type="button" class="icon-btn trip-lib-icon-btn" data-trip-duplicate="${escapeHtml(item.id)}" aria-label="複製行程「${escapeHtml(cleanTitle)}」" title="另存副本">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            </button>
            ${
              canDelete
                ? `<button type="button" class="icon-btn trip-lib-icon-btn is-danger" data-trip-delete="${escapeHtml(item.id)}" aria-label="刪除行程「${escapeHtml(cleanTitle)}」" title="刪除行程">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                  </button>`
                : ""
            }
          </div>`;
      })
      .join("");
  }

  // ---------- Read-Only Trip Sharing (Cloud Short Link + Compact Hash Fallback) ----------

  function isBudgetHiddenInShare() {
    return shareView.active && !shareView.includeBudget;
  }

  function readShareMeta() {
    try {
      return JSON.parse(localStorage.getItem(SHARE_META_KEY)) || {};
    } catch {
      return {};
    }
  }

  function writeShareMeta(next) {
    try {
      localStorage.setItem(SHARE_META_KEY, JSON.stringify(next || {}));
    } catch {
      /* ignore */
    }
  }

  function buildShareSnapshot(srcState, includeBudget) {
    const copy = JSON.parse(JSON.stringify(srcState));
    if (copy.meta) delete copy.meta.shareLink;
    if (!includeBudget) {
      copy.expenses = [];
      copy.ledger = { members: [{ id: "m1", name: "我" }], entries: [] };
      if (copy.meta) copy.meta.budgetCapJpy = 0;
    }
    return copy;
  }

  function bytesToBase64Url(bytes) {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64UrlToBytes(str) {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function deflateBytes(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function inflateBytes(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function encodeShareHash(snapshot, { ownerName, includeBudget }) {
    const payload = {
      v: 2,
      o: String(ownerName || "").trim().slice(0, 24),
      b: includeBudget ? 1 : 0,
      at: Date.now(),
      s: snapshot
    };
    const rawBytes = new TextEncoder().encode(JSON.stringify(payload));
    if (typeof CompressionStream === "function") {
      try {
        const compressed = await deflateBytes(rawBytes);
        if (compressed.length < rawBytes.length) {
          return `z.${bytesToBase64Url(compressed)}`;
        }
      } catch {
        /* fall back to plain utf-8 base64url */
      }
    }
    return `j.${bytesToBase64Url(rawBytes)}`;
  }

  async function decodeShareHash(encoded) {
    if (!encoded || encoded.length < 4) return null;
    const prefix = encoded.slice(0, 2);
    const body = encoded.slice(2);
    if (prefix !== "z." && prefix !== "j.") return null;
    const bytes = base64UrlToBytes(body);
    const jsonBytes = prefix === "z." ? await inflateBytes(bytes) : bytes;
    const payload = JSON.parse(new TextDecoder().decode(jsonBytes));
    // Links from before v140 only held the differences from a trip the app no longer carries
    if (payload && payload.v === 1) return { outdated: true };
    if (!payload || payload.v !== 2 || !payload.s) return null;
    const includeBudget = Boolean(payload.b);
    const normalized = normalizeState(buildShareSnapshot(payload.s, includeBudget));
    if (!normalized) return null;
    return {
      state: normalized,
      ownerName: String(payload.o || "").trim(),
      includeBudget,
      updatedAt: Number(payload.at) || null
    };
  }

  function buildShareUrl({ mode, shareId, hashPayload }) {
    const base = `${location.origin}${location.pathname}`;
    if (mode === "cloud" && shareId) {
      return `${base}?share=${encodeURIComponent(shareId)}`;
    }
    return `${base}#share=${hashPayload}`;
  }

  function formatShareTime(ms) {
    if (!ms) return "";
    return new Date(ms).toLocaleString("zh-TW", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    });
  }

  function renderShareBanner() {
    const banner = document.getElementById("shareBanner");
    if (!banner) return;
    document.body.classList.toggle("is-share-view", shareView.active);
    document.body.classList.toggle("is-share-no-budget", isBudgetHiddenInShare());
    document.body.classList.toggle("is-follow-view", isFollowing());

    if (!shareView.active) {
      banner.hidden = true;
      return;
    }

    banner.hidden = false;
    const badgeEl = document.getElementById("shareBannerBadge");
    const titleEl = document.getElementById("shareBannerTitle");
    const metaEl = document.getElementById("shareBannerMeta");
    const saveBtn = document.getElementById("saveSharedTripBtn");
    const signInBtn = document.getElementById("followSignInBtn");
    const exitBtn = document.getElementById("exitSharedTripBtn");
    if (signInBtn) signInBtn.hidden = true;
    if (exitBtn) exitBtn.textContent = isFollowing() ? "不再跟隨" : "回到我的行程";

    if (shareView.loading) {
      badgeEl.textContent = "載入中";
      titleEl.textContent = "正在載入分享行程…";
      metaEl.textContent = "免登入即可瀏覽，不會更動你的本機資料";
      saveBtn.hidden = true;
      return;
    }

    if (shareView.error) {
      badgeEl.textContent = "無法開啟";
      titleEl.textContent = shareView.error;
      metaEl.textContent = "你可以點右側按鈕回到自己的行程";
      saveBtn.hidden = true;
      return;
    }

    if (isFollowing()) {
      const owner = shareView.ownerName || "朋友";
      const isOwner = Boolean(followUser && shareView.ownerUid && followUser.uid === shareView.ownerUid);
      if (isOwner || new URLSearchParams(location.search).get("preview") === "1") {
        // The owner looking at their own link: say so, and don't keep them following it.
        if (isOwner && readFollow()?.shareId === shareView.shareId) {
          writeFollow(null);
          setManifestForShare("");
        }
        badgeEl.textContent = "預覽";
        titleEl.textContent = "旅伴打開連結會看到這個畫面";
        metaEl.textContent = "勾選在這裡不會改到你的行程 · 看完按「回到我的行程」";
        saveBtn.hidden = true;
        if (exitBtn) exitBtn.textContent = "回到我的行程";
        return;
      }
      badgeEl.textContent = "跟著行程";
      titleEl.textContent = `${owner}的行程`;
      const followParts = [`${owner}改行程後，這裡會自動更新`];
      if (shareView.updatedAt) followParts.push(`更新於 ${formatShareTime(shareView.updatedAt)}`);
      followParts.push(
        followUser
          ? `你的勾選存在 ${followUser.displayName || followUser.email || "你的 Google 帳號"}`
          : "你的勾選目前只存在這台裝置"
      );
      metaEl.textContent = followParts.join(" · ");
      saveBtn.hidden = true;
      const canSignIn = !followUser && window.TripCloud && typeof window.TripCloud.signIn === "function";
      if (signInBtn) signInBtn.hidden = !canSignIn;
      return;
    }

    badgeEl.textContent = "唯讀分享";
    const sharedName = shareView.loading
      ? ""
      : String((state.meta && state.meta.title) || "").replace(/[。.]$/, "").trim();
    const ownerLabel = shareView.ownerName
      ? `來自 ${shareView.ownerName} 的${sharedName ? `「${sharedName}」` : "行程"}`
      : sharedName
        ? `朋友分享的「${sharedName}」`
        : "朋友分享的行程";
    titleEl.textContent = ownerLabel;

    const parts = [];
    if (shareView.updatedAt) {
      parts.push(`${shareView.source === "cloud" ? "更新於" : "建立於"} ${formatShareTime(shareView.updatedAt)}`);
    }
    parts.push(shareView.includeBudget ? "含旅費與記帳" : "已隱藏記帳與預算");
    parts.push("可點「另存成我的行程」帶走編輯");
    metaEl.textContent = parts.join(" · ");
    saveBtn.hidden = false;
  }

  function renderShareModal() {
    // A share link belongs to one trip: only this trip's own link is shown here.
    // The saved owner name is a shared preference; the budget switch starts off for a trip with no link yet.
    const link = getActiveShareLink();
    const prefs = readShareMeta();
    const meta = {
      ownerName: (link && link.ownerName) || prefs.ownerName || "",
      includeBudget: Boolean(link && link.includeBudget),
      updatedAt: link ? link.updatedAt : lastGeneratedShareAt
    };
    const tripNameEl = document.getElementById("shareTripName");
    if (tripNameEl) {
      const title = String((state.meta && state.meta.title) || DEFAULT_BRAND).replace(/[。.]$/, "").trim();
      const nDays = (state.days || []).length;
      tripNameEl.textContent = `分享的行程：${title}${nDays ? `（${nDays} 天）` : ""}`;
    }
    const ownerInput = document.getElementById("shareOwnerInput");
    const budgetToggle = document.getElementById("shareIncludeBudgetToggle");
    const linkBox = document.getElementById("shareLinkBox");
    const modeBadge = document.getElementById("shareLinkModeBadge");
    const linkMeta = document.getElementById("shareLinkMeta");
    const urlInput = document.getElementById("shareUrlInput");
    const previewLink = document.getElementById("sharePreviewLink");
    const nativeBtn = document.getElementById("shareNativeBtn");
    const revokeBtn = document.getElementById("shareRevokeBtn");
    const publishBtn = document.getElementById("sharePublishBtn");
    const noticeEl = document.getElementById("shareNotice");

    if (!ownerInput.value) {
      ownerInput.value = meta.ownerName || (cloudInfo.user && cloudInfo.user.displayName) || "";
    }
    budgetToggle.checked = Boolean(meta.includeBudget);

    const activeLink = getActiveShareLink();
    const hasCloudShare = Boolean(activeLink);
    const activeUrl = lastGeneratedShareUrl || (hasCloudShare ? buildShareUrl({ mode: "cloud", shareId: activeLink.shareId }) : "");
    const activeMode = lastGeneratedShareMode || (hasCloudShare ? "cloud" : "");

    if (activeUrl) {
      linkBox.hidden = false;
      urlInput.value = activeUrl;
      previewLink.href = activeMode === "cloud" ? `${activeUrl}&preview=1` : activeUrl;
      modeBadge.textContent = activeMode === "cloud" ? "雲端短網址" : "免登入快照連結";
      const metaParts = [];
      if (meta.updatedAt) metaParts.push(`更新於 ${formatShareTime(meta.updatedAt)}`);
      metaParts.push(meta.includeBudget ? "含旅費記帳" : "不含記帳");
      if (activeMode === "cloud") metaParts.push("你改行程後會自動更新");
      linkMeta.textContent = metaParts.join(" · ");
      nativeBtn.hidden = typeof navigator.share !== "function";
    } else {
      linkBox.hidden = true;
    }

    const signedIn = Boolean(window.TripCloud && typeof window.TripCloud.isSignedIn === "function" && window.TripCloud.isSignedIn());
    revokeBtn.hidden = !(hasCloudShare && signedIn);
    publishBtn.textContent = hasCloudShare && signedIn ? "更新分享連結" : activeUrl ? "重新產生連結" : "建立分享連結";
    if (!noticeEl.textContent) noticeEl.hidden = true;
  }

  function openShareModal() {
    if (shareView.active) {
      // In read-only view, copy the current shared link directly
      copyShareText(location.href, "已複製這份分享連結");
      return;
    }
    const noticeEl = document.getElementById("shareNotice");
    if (noticeEl) {
      noticeEl.textContent = "";
      noticeEl.hidden = true;
    }
    renderShareModal();
    openModal("shareModal");
  }

  function copyShareText(text, successMsg) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast(successMsg || "已複製分享連結"))
        .catch(() => {
          fallbackCopyText(text, successMsg);
        });
    } else {
      fallbackCopyText(text, successMsg);
    }
  }

  function fallbackCopyText(text, successMsg) {
    const input = document.getElementById("shareUrlInput");
    if (input && input.value === text) {
      input.focus();
      input.select();
      try {
        document.execCommand("copy");
        showToast(successMsg || "已複製分享連結");
        return;
      } catch {
        /* ignore */
      }
    }
    showToast("請手動長按連結複製");
  }

  async function publishShareLink() {
    const ownerInput = document.getElementById("shareOwnerInput");
    const budgetToggle = document.getElementById("shareIncludeBudgetToggle");
    const publishBtn = document.getElementById("sharePublishBtn");
    const noticeEl = document.getElementById("shareNotice");

    const ownerName = (ownerInput.value || "").trim().slice(0, 24) || "旅人";
    const includeBudget = Boolean(budgetToggle.checked);
    const prevLink = getActiveShareLink();
    const prevMeta = { shareId: prevLink ? prevLink.shareId : "" };
    const publishingTripId = activeTripId;
    const snapshot = buildShareSnapshot(state, includeBudget);
    const signedIn = Boolean(window.TripCloud && typeof window.TripCloud.isSignedIn === "function" && window.TripCloud.isSignedIn());

    publishBtn.disabled = true;
    publishBtn.textContent = "產生中…";
    noticeEl.hidden = true;
    noticeEl.textContent = "";

    try {
      if (signedIn && typeof window.TripCloud.publishShare === "function") {
        try {
          const res = await window.TripCloud.publishShare({
            stateJson: JSON.stringify(snapshot),
            ownerName,
            includeBudget,
            existingShareId: prevMeta.shareId || ""
          });
          writeShareMeta({ ownerName, includeBudget });
          if (publishingTripId !== activeTripId) return; // switched trips meanwhile: don't tag the wrong one
          // Kept in the trip itself, so edits on any of the owner's signed-in devices refresh it.
          state.meta.shareLink = { shareId: res.shareId, ownerName, includeBudget, updatedAt: res.updatedAt };
          saveState();
          clearTimeout(shareRepublishTimer); // just published; no need to send it again
          shareRepublishTimer = null;
          lastGeneratedShareMode = "cloud";
          lastGeneratedShareUrl = buildShareUrl({ mode: "cloud", shareId: res.shareId });
          renderShareModal();
          showToast(prevMeta.shareId ? "已更新雲端分享內容" : "已建立唯讀分享連結");
          return;
        } catch (err) {
          console.warn("Cloud share fallback to hash:", err);
          const hashPayload = await encodeShareHash(snapshot, { ownerName, includeBudget });
          writeShareMeta({ ownerName, includeBudget });
          lastGeneratedShareAt = Date.now();
          lastGeneratedShareMode = "hash";
          lastGeneratedShareUrl = buildShareUrl({ mode: "hash", hashPayload });
          renderShareModal();
          noticeEl.hidden = false;
          noticeEl.textContent =
            err && err.code === "share-rules-needed"
              ? "已先產生免登入快照連結（現在就能直接分享）。若想改用可隨時更新／停用的超短網址，請到 Firebase Console → Firestore Database → 規則，貼上最新 firestore.rules 並按「發布」。"
              : "目前無法連上雲端，已先產生免登入快照連結，朋友直接打開即可瀏覽。";
          showToast("已產生唯讀快照連結");
          return;
        }
      }

      const hashPayload = await encodeShareHash(snapshot, { ownerName, includeBudget });
      writeShareMeta({ ownerName, includeBudget });
      lastGeneratedShareAt = Date.now();
      lastGeneratedShareMode = "hash";
      lastGeneratedShareUrl = buildShareUrl({ mode: "hash", hashPayload });
      renderShareModal();
      noticeEl.hidden = false;
      noticeEl.textContent = "已產生免登入快照連結，朋友不用登入即可瀏覽。若先登入右上角 Google 雲端同步，可建立更短且可隨時更新／停用的雲端短網址。";
      showToast("已建立唯讀分享連結");
    } catch (err) {
      console.warn("Share link creation failed:", err);
      showToast("產生分享連結失敗，請稍後再試");
    } finally {
      publishBtn.disabled = false;
      renderShareModal();
    }
  }

  async function revokeShareLink() {
    const meta = getActiveShareLink() || {};
    if (!meta.shareId) return;
    if (!(await askConfirm("停用分享連結？", { text: "原本的連結會失效，朋友無法再打開。", ok: "停用", danger: true }))) return;
    const revokeBtn = document.getElementById("shareRevokeBtn");
    revokeBtn.disabled = true;
    try {
      if (window.TripCloud && typeof window.TripCloud.revokeShare === "function") {
        await window.TripCloud.revokeShare(meta.shareId);
      }
      writeShareMeta({ ownerName: meta.ownerName || "" });
      clearTimeout(shareRepublishTimer);
      shareRepublishTimer = null;
      if (state.meta.shareLink) {
        delete state.meta.shareLink;
        saveState();
      }
      lastGeneratedShareUrl = "";
      lastGeneratedShareMode = "";
      renderShareModal();
      showToast("已停用分享連結");
    } catch (err) {
      console.warn("Revoke share failed:", err);
      showToast("停用失敗，請確認網路或稍後再試");
    } finally {
      revokeBtn.disabled = false;
    }
  }

  // ---------- Follow mode: the trip follows the owner, the ticks are the viewer's ----------

  function isFollowing() {
    return shareView.active && shareView.follow && Boolean(shareView.shareId);
  }

  function readFollow() {
    try {
      const saved = JSON.parse(localStorage.getItem(FOLLOW_KEY));
      return saved && /^[a-z0-9_-]{6,32}$/i.test(saved.shareId || "") ? saved : null;
    } catch {
      return null;
    }
  }

  function writeFollow(next) {
    try {
      if (next) localStorage.setItem(FOLLOW_KEY, JSON.stringify(next));
      else localStorage.removeItem(FOLLOW_KEY);
    } catch {
      /* ignore */
    }
  }

  function cleanProgress(raw) {
    const ids = (list) => (Array.isArray(list) ? [...new Set(list.filter((x) => typeof x === "string" && x))] : []);
    return {
      stops: ids(raw && raw.stops),
      checks: ids(raw && raw.checks),
      updatedAt: Number(raw && raw.updatedAt) || 0
    };
  }

  function readFollowProgress(shareId) {
    try {
      return cleanProgress(JSON.parse(localStorage.getItem(FOLLOW_PROGRESS_PREFIX + shareId)));
    } catch {
      return cleanProgress(null);
    }
  }

  function writeFollowProgress(shareId, progress) {
    try {
      localStorage.setItem(FOLLOW_PROGRESS_PREFIX + shareId, JSON.stringify(progress));
    } catch {
      /* ignore */
    }
  }

  function sameProgress(a, b) {
    const key = (p) => JSON.stringify([[...p.stops].sort(), [...p.checks].sort()]);
    return key(a) === key(b);
  }

  // The shared trip with the viewer's own ticks in place of the owner's.
  function withFollowProgress(base) {
    const view = JSON.parse(JSON.stringify(base));
    const stops = new Set(followProgress.stops);
    const checks = new Set(followProgress.checks);
    (view.days || []).forEach((day) => (day.stops || []).forEach((stop) => (stop.done = stops.has(stop.id))));
    (view.checklist || []).forEach((item) => (item.done = checks.has(item.id)));
    return view;
  }

  // Called through saveState() after a tick on a followed trip.
  function saveFollowProgress() {
    if (!isFollowing() || shareView.loading || shareView.error) return;
    const next = cleanProgress({
      stops: state.days.flatMap((d) => d.stops.filter((s) => s.done).map((s) => s.id)),
      checks: state.checklist.filter((c) => c.done).map((c) => c.id),
      updatedAt: Date.now()
    });
    // Keep ticks on stops the owner may bring back later; only this trip's ids are shown anyway.
    const known = new Set(state.days.flatMap((d) => d.stops.map((s) => s.id)));
    followProgress.stops.forEach((id) => {
      if (!known.has(id) && !next.stops.includes(id)) next.stops.push(id);
    });
    followProgress = next;
    writeFollowProgress(shareView.shareId, followProgress);
    if (followUser && window.TripCloud && typeof window.TripCloud.pushFollow === "function") {
      window.TripCloud.pushFollow(shareView.shareId, followProgress);
    }
  }

  function redrawFollowView() {
    if (!followBase) return;
    state = withFollowProgress(followBase);
    if (!state.days.some((d) => d.id === activeDayId)) activeDayId = state.days[0]?.id || 1;
    renderAll();
  }

  // The ticks saved in the viewer's account arrived (null: none saved there yet).
  function applyFollowCloudProgress(remote) {
    if (!isFollowing()) return;
    const remoteProgress = remote ? cleanProgress(remote) : null;
    let next;
    if (!followCloudMerged) {
      // First contact: keep ticks made on this device before signing in, too.
      followCloudMerged = true;
      next = cleanProgress({
        stops: [...followProgress.stops, ...(remoteProgress ? remoteProgress.stops : [])],
        checks: [...followProgress.checks, ...(remoteProgress ? remoteProgress.checks : [])],
        updatedAt: Math.max(followProgress.updatedAt, remoteProgress ? remoteProgress.updatedAt : 0)
      });
      if (!remoteProgress || !sameProgress(next, remoteProgress)) {
        if (next.stops.length || next.checks.length) window.TripCloud.pushFollow(shareView.shareId, next);
      }
    } else {
      if (!remoteProgress) return;
      next = remoteProgress;
    }
    const changed = !sameProgress(next, followProgress);
    followProgress = next;
    writeFollowProgress(shareView.shareId, followProgress);
    if (changed) redrawFollowView();
  }

  // Points "add to home screen" at this share link, so the home-screen app opens the same trip.
  function setManifestForShare(shareId) {
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) return;
    if (!link.dataset.defaultHref) link.dataset.defaultHref = link.getAttribute("href") || "manifest.json";
    if (!shareId) {
      link.setAttribute("href", link.dataset.defaultHref);
      return;
    }
    const base = `${location.origin}${location.pathname}`;
    const manifest = {
      name: "旅程 — 旅伴版",
      short_name: "旅程",
      start_url: `${base}?share=${encodeURIComponent(shareId)}`,
      scope: base.replace(/[^/]*$/, ""),
      display: "standalone",
      background_color: "#F7F4EE",
      theme_color: "#F7F4EE",
      icons: [
        { src: new URL("assets/icon-180.png", base).href, sizes: "180x180", type: "image/png" },
        { src: new URL("assets/icon-512.png", base).href, sizes: "512x512", type: "image/png" }
      ]
    };
    link.setAttribute("href", `data:application/manifest+json,${encodeURIComponent(JSON.stringify(manifest))}`);
  }

  // A cloud share arrived (first load or a later update by its owner).
  function applySharedTrip(data, { isUpdate = false } = {}) {
    const parsed = normalizeState(JSON.parse(data.stateJson));
    if (!parsed) {
      if (isUpdate) return;
      shareView.loading = false;
      shareView.error = "這份分享資料格式無法讀取。";
      renderShareBanner();
      return;
    }
    const firstLoad = shareView.loading;
    followBase = buildShareSnapshot(parsed, data.includeBudget);
    shareView.loading = false;
    shareView.ownerName = data.ownerName || "";
    shareView.ownerUid = data.ownerUid || "";
    shareView.includeBudget = Boolean(data.includeBudget);
    shareView.updatedAt = data.updatedAt;
    shareView.error = "";
    state = shareView.follow ? withFollowProgress(followBase) : followBase;
    if (!state.days.some((d) => d.id === activeDayId)) activeDayId = state.days[0]?.id || 1;
    renderShareBanner();
    if (isBudgetHiddenInShare() && activeView === "budget") activeView = "overview";
    renderAll();
    if (firstLoad) {
      initTheme();
      switchView(activeView, { freshScroll: true });
    }
    if (isUpdate) showToast(`${shareView.ownerName || "對方"}更新了行程`);
  }

  async function loadCloudShareIntoView(shareId) {
    if (!shareView.active || shareView.shareId !== shareId) return;
    if (!window.TripCloud || typeof window.TripCloud.loadShare !== "function") return;
    try {
      const data = await window.TripCloud.loadShare(shareId);
      if (!shareView.active || shareView.shareId !== shareId) return;
      if (!data || !data.stateJson) {
        shareView.loading = false;
        shareView.error = "找不到這份分享行程，可能已被建立者停用或連結有誤。";
        if (readFollow()?.shareId === shareId) writeFollow(null);
        renderShareBanner();
        return;
      }
      applySharedTrip(data);
      if (shareView.error) return;
      // Later edits by the owner show up on their own.
      if (typeof window.TripCloud.watchShare === "function" && !unwatchShare) {
        let lastStamp = data.updatedAt;
        unwatchShare = window.TripCloud.watchShare(shareId, (next) => {
          if (!shareView.active || shareView.shareId !== shareId) return;
          if (!next || !next.stateJson) return;
          if (next.updatedAt && next.updatedAt === lastStamp) return;
          if (followBase && next.stateJson === JSON.stringify(followBase)) return;
          lastStamp = next.updatedAt;
          applySharedTrip(next, { isUpdate: true });
        });
      }
    } catch (err) {
      console.warn("Load cloud share failed:", err);
      shareView.loading = false;
      shareView.error =
        err && err.code === "share-rules-needed"
          ? "雲端分享尚未啟用公開讀取權限（請建立者發布最新 firestore.rules）。"
          : "無法載入這份分享行程，請確認網路連線後重新整理。";
      renderShareBanner();
    }
  }

  function stopFollowing() {
    if (unwatchShare) unwatchShare();
    unwatchShare = null;
    if (window.TripCloud && typeof window.TripCloud.stopFollow === "function") window.TripCloud.stopFollow();
    followBase = null;
    followProgress = cleanProgress(null);
    followCloudMerged = false;
    writeFollow(null);
    setManifestForShare("");
  }

  // ---------- Owner: keep the shared copy in step with the trip ----------

  // Each trip has its own share link, kept in that trip (state.meta.shareLink).
  // Older versions kept one link in a global slot and showed it on every trip, so
  // sharing or updating from a second trip overwrote the first trip's shared copy.
  // This hands such a link back to the trip it belongs to (once per trip per visit).
  function ensureShareLinkOwnership() {
    if (shareView.active || !state || !state.meta || shareOwnershipChecked.has(activeTripId)) return;
    shareOwnershipChecked.add(activeTripId);

    const claimedBy = new Map(); // shareId -> other trip id
    tripLibraryIndex.forEach((item) => {
      if (item.id === activeTripId) return;
      const other = readTripState(item.id);
      const otherLink = other && other.meta && other.meta.shareLink;
      if (otherLink && otherLink.shareId) claimedBy.set(otherLink.shareId, item.id);
    });

    const link = state.meta.shareLink;
    const legacy = readShareMeta();
    let republish = false;

    if (link && link.shareId && claimedBy.has(link.shareId)) {
      // Two trips ended up with one link. The original trip keeps it; otherwise the smaller id does.
      const other = claimedBy.get(link.shareId);
      const keeper = [activeTripId, other].sort((x, y) =>
        x === DEFAULT_TRIP_ID ? -1 : y === DEFAULT_TRIP_ID ? 1 : x.localeCompare(y)
      )[0];
      if (keeper === activeTripId) {
        republish = true; // its shared copy may hold the other trip's content: put this trip's back
      } else {
        delete state.meta.shareLink;
        saveState();
      }
    } else if (!(link && link.shareId) && legacy.shareId && activeTripId === DEFAULT_TRIP_ID && !claimedBy.has(legacy.shareId)) {
      state.meta.shareLink = {
        shareId: legacy.shareId,
        ownerName: legacy.ownerName || "",
        includeBudget: Boolean(legacy.includeBudget),
        updatedAt: legacy.updatedAt || 0
      };
      saveState();
    }

    if (legacy.shareId) writeShareMeta({ ownerName: legacy.ownerName || "" });
    if (republish) scheduleShareRepublish();
  }

  function getActiveShareLink() {
    ensureShareLinkOwnership();
    const link = state && state.meta && state.meta.shareLink;
    return link && link.shareId ? link : null;
  }

  // Send the current trip's content to its shared copy. The snapshot is taken now,
  // so a trip switch right after can't change what gets sent.
  function publishShareUpdate() {
    const current = getActiveShareLink();
    const cloud = window.TripCloud;
    if (!current || shareView.active || !cloud || typeof cloud.publishShare !== "function" || !cloud.isSignedIn()) {
      return Promise.resolve();
    }
    const tripId = activeTripId;
    return cloud
      .publishShare({
        stateJson: JSON.stringify(buildShareSnapshot(state, current.includeBudget)),
        ownerName: current.ownerName || "",
        includeBudget: Boolean(current.includeBudget),
        existingShareId: current.shareId
      })
      .then((res) => {
        if (tripId !== activeTripId || !state.meta.shareLink) return;
        state.meta.shareLink.updatedAt = res.updatedAt;
        writeTripState(activeTripId, state, { touch: false });
      })
      .catch((err) => {
        console.warn("Auto share update failed:", err);
      });
  }

  function flushShareRepublish() {
    if (!shareRepublishTimer) return;
    clearTimeout(shareRepublishTimer);
    shareRepublishTimer = null;
    publishShareUpdate();
  }

  function scheduleShareRepublish() {
    if (shareView.active) return;
    clearTimeout(shareRepublishTimer);
    shareRepublishTimer = null;
    const link = getActiveShareLink();
    const cloud = window.TripCloud;
    if (!link || !cloud || typeof cloud.publishShare !== "function" || !cloud.isSignedIn()) return;
    shareRepublishTimer = setTimeout(() => {
      shareRepublishTimer = null;
      publishShareUpdate();
    }, SHARE_REPUBLISH_DELAY_MS);
  }

  async function initIncomingShare() {
    const params = new URLSearchParams(location.search);
    const hashMatch = /^#share=(.+)$/.exec(location.hash || "");
    // A link opened before keeps opening, also from the home screen.
    const remembered = !hashMatch ? readFollow() : null;
    const cloudShareId = (params.get("share") || "").trim() || (remembered ? remembered.shareId : "");

    if (cloudShareId) {
      shareView = {
        ...blankShareView(),
        active: true,
        loading: true,
        source: "cloud",
        follow: true,
        shareId: cloudShareId
      };
      followProgress = readFollowProgress(cloudShareId);
      // The owner's own preview (from the share sheet) shows the companion view without sticking.
      if (params.get("preview") !== "1") {
        writeFollow({ shareId: cloudShareId, since: (remembered && remembered.since) || Date.now() });
        setManifestForShare(cloudShareId);
      }
      // Nothing to show until the shared copy arrives
      state = placeholderTrip();
      renderShareBanner();
      if (window.TripCloud && typeof window.TripCloud.loadShare === "function") {
        loadCloudShareIntoView(cloudShareId);
      }
      return;
    }

    if (hashMatch) {
      shareView = {
        ...blankShareView(),
        active: true,
        loading: true,
        source: "hash",
        shareId: ""
      };
      state = placeholderTrip();
      renderShareBanner();
      try {
        const decoded = await decodeShareHash(hashMatch[1]);
        if (!decoded || decoded.outdated) {
          shareView.loading = false;
          shareView.error = decoded
            ? "這條分享連結是舊格式，請對方重新分享一次。"
            : "這條分享連結不完整或格式有誤，請對方重新複製完整網址。";
          renderShareBanner();
          return;
        }
        state = decoded.state;
        shareView.loading = false;
        shareView.ownerName = decoded.ownerName;
        shareView.includeBudget = decoded.includeBudget;
        shareView.updatedAt = decoded.updatedAt;
        shareView.error = "";
        if (!state.days.some((d) => d.id === activeDayId)) activeDayId = state.days[0]?.id || 1;
        renderShareBanner();
        if (isBudgetHiddenInShare() && activeView === "budget") activeView = "overview";
        renderAll();
        switchView(activeView, { freshScroll: true });
      } catch (err) {
        console.warn("Decode share hash failed:", err);
        shareView.loading = false;
        shareView.error = "無法解析這條分享連結，請對方重新分享一次。";
        renderShareBanner();
      }
    }
  }

  function clearShareUrl() {
    try {
      history.replaceState(null, "", location.pathname);
    } catch {
      /* ignore */
    }
  }

  async function saveSharedCopyToLocal() {
    if (!shareView.active || shareView.loading || shareView.error) return;
    let existingRaw = null;
    try {
      existingRaw = localStorage.getItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    if (existingRaw) {
      if (!(await askConfirm("另存成我的行程？", { text: "這台裝置原本的行程會先自動備份。", ok: "另存" }))) return;
      pushBackup(existingRaw, "replaced-by-shared-copy");
    }

    const copied = JSON.parse(JSON.stringify(state));
    if (copied.meta) delete copied.meta.shareLink;
    if (!shareView.includeBudget) {
      copied.meta.budgetCapJpy = DEFAULT_BUDGET_CAP;
      copied.expenses = [];
      copied.ledger = { members: [{ id: "m1", name: "我" }], entries: [] };
    }

    stopFollowing();
    shareView = blankShareView();
    clearShareUrl();
    state = normalizeState(copied) || placeholderTrip();
    if (!state.days.some((d) => d.id === activeDayId)) activeDayId = state.days[0]?.id || 1;
    saveState();
    renderShareBanner();
    renderAll();
    switchView(activeView, { freshScroll: true });
    if (window.TripCloud && typeof window.TripCloud.resumePersonalSync === "function") {
      window.TripCloud.resumePersonalSync();
    }
    showToast("已另存為你的行程，現在可以自由編輯");
  }

  async function exitShareView() {
    if (!shareView.active) return;
    const isPreview =
      new URLSearchParams(location.search).get("preview") === "1" ||
      Boolean(followUser && shareView.ownerUid && followUser.uid === shareView.ownerUid);
    if (isFollowing() && !isPreview) {
      const text = "之後要再看，重新打開對方給你的連結就好，你的勾選會保留。";
      if (!(await askConfirm("不再跟著這份行程？", { text, ok: "不再跟著" }))) return;
    }
    stopFollowing();
    shareView = blankShareView();
    initTheme();
    clearShareUrl();
    state = loadState();
    if (!state.days.some((d) => d.id === activeDayId)) activeDayId = state.days[0]?.id || 1;
    renderShareBanner();
    renderAll();
    switchView(activeView, { freshScroll: true });
    if (window.TripCloud && typeof window.TripCloud.resumePersonalSync === "function") {
      window.TripCloud.resumePersonalSync();
    }
    showToast("已回到你的行程");
    tellUnreadable();
  }

  // ---------- Rendering: Checklist ----------

  function getChecklistDesc() {
    return String(state.meta.checklistDesc || "");
  }

  // The last category is stored under the name it had on a winter trip
  function checklistCategoryLabel(cat) {
    return cat === "冬日衣物與日常" ? "衣物與日常" : cat;
  }

  // An item's deadline: { text: "12/27 (日) 23:00", rel: "5 天後", tone: "soon" | "late" | "" }
  function describeDue(item) {
    const due = parseIsoDate(item && item.due);
    if (!due) return null;
    const today = parseIsoDate(todayIso());
    const days = Math.round((due - today) / 86400000);
    const rel = days < 0 ? `過期 ${-days} 天` : days === 0 ? "今天" : days === 1 ? "明天" : `${days} 天後`;
    return {
      text: [formatLedgerDate(item.due), item.dueTime || ""].filter(Boolean).join(" "),
      rel,
      tone: days < 0 ? "late" : days <= 3 ? "soon" : ""
    };
  }

  // What is left to do: dated items first (soonest on top), the rest in their own order
  function openChecks(list = state.checklist) {
    const key = (c) => (c.due ? `${c.due} ${c.dueTime || "24:00"}` : "9999");
    return list
      .map((item, i) => ({ item, i }))
      .filter(({ item }) => !item.done)
      .sort((a, b) => key(a.item).localeCompare(key(b.item)) || a.i - b.i)
      .map(({ item }) => item);
  }

  let checklistDoneOpen = false; // 「已完成 N 項」 starts folded
  let checklistRenderTimer = null;

  function renderCheckRow(item) {
    const due = item.done ? null : describeDue(item);
    return `
        <div class="check-row${item.done ? " is-checked" : ""}" data-check-id="${escapeHtml(item.id)}">
          <div class="check-row-left" data-action="toggle-check" data-check-id="${escapeHtml(item.id)}">
            <button
              class="check-circle${item.done ? " is-checked" : ""}"
              type="button"
              aria-pressed="${Boolean(item.done)}"
              aria-label="${item.done ? "取消完成" : "完成"} ${escapeHtml(item.text)}"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            </button>
            <span class="check-row-body">
              <span class="check-row-text">${escapeHtml(item.text)}</span>
              ${due ? `<span class="check-due tabular${due.tone ? ` is-${due.tone}` : ""}">${escapeHtml(due.text)} · ${escapeHtml(due.rel)}</span>` : ""}
            </span>
          </div>
        </div>`;
  }

  function renderChecklist() {
    clearTimeout(checklistRenderTimer);
    document.querySelectorAll('#checklistTabs [data-cat="冬日衣物與日常"]').forEach((btn) => {
      const label = checklistCategoryLabel(btn.dataset.cat);
      btn.title = label;
      btn.setAttribute("aria-label", label);
      btn.querySelector(".chk-tab-label").textContent = label;
    });
    document.querySelectorAll('#checklist option[value="冬日衣物與日常"], #checkModal option[value="冬日衣物與日常"]').forEach((opt) => {
      opt.textContent = checklistCategoryLabel(opt.value);
    });
    const descEl = document.getElementById("checklistDesc");
    if (descEl) {
      const descText = getChecklistDesc().trim();
      descEl.textContent = descText;
      descEl.hidden = !descText;
    }

    const grid = document.getElementById("checklistGrid");
    const items =
      activeChecklistTab === "全部"
        ? state.checklist
        : state.checklist.filter((c) => c.category === activeChecklistTab);

    const totalDone = state.checklist.filter((c) => c.done).length;
    document.getElementById("checklistProgressText").textContent =
      `已完成 ${totalDone} / ${state.checklist.length} 項`;
    const meterFill = document.getElementById("checklistMeterFill");
    if (meterFill) {
      meterFill.style.width = `${state.checklist.length ? Math.round((totalDone / state.checklist.length) * 100) : 0}%`;
    }

    if (!items.length) {
      grid.innerHTML = `<p class="checklist-empty">此分類尚無項目。</p>`;
      return;
    }

    const open = openChecks(items);
    const done = items.filter((c) => c.done);
    grid.innerHTML =
      (open.length ? open.map(renderCheckRow).join("") : `<p class="checklist-empty">都完成了。</p>`) +
      (done.length
        ? `<button type="button" class="check-done-toggle" data-action="toggle-done" aria-expanded="${checklistDoneOpen}">
            <span class="tabular">已完成 ${done.length} 項</span>
            <svg class="fold-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
          </button>${checklistDoneOpen ? done.map(renderCheckRow).join("") : ""}`
        : "");
  }

  // One sheet for a list item: ＋ adds one, a long press changes or deletes it
  let checkEditingId = null;

  function openCheckModal(id = null) {
    const item = id ? state.checklist.find((c) => c.id === id) : null;
    if (id && !item) return;
    checkEditingId = id;
    const { text = "", category = activeChecklistTab === "全部" ? "行前待辦" : activeChecklistTab, due = "", dueTime = "" } = item || {};
    document.getElementById("checkModalTitle").textContent = item ? "編輯清單項目" : "新增清單項目";
    document.getElementById("checkTextInput").value = text;
    setSelectValue(document.getElementById("checkCategoryInput"), category || "行前待辦");
    document.getElementById("checkDueInput").value = due;
    document.getElementById("checkDueTimeInput").value = dueTime;
    document.getElementById("checkDeleteBtn").hidden = !item;
    document.getElementById("checkCancelBtn").textContent = "取消";
    document.getElementById("checkSubmitBtn").textContent = item ? "儲存" : "新增";
    openModal("checkModal");
    if (!item) document.getElementById("checkTextInput").focus({ preventScroll: true });
  }

  // Keeps `due` / `dueTime` off items that have no deadline
  function setCheckDue(item, due, time) {
    delete item.due;
    delete item.dueTime;
    if (!parseIsoDate(due)) return;
    item.due = due;
    if (/^\d{2}:\d{2}$/.test(time || "")) item.dueTime = time;
  }

  function toggleCheck(id) {
    const item = state.checklist.find((c) => c.id === id);
    if (!item) return null;
    item.done = !item.done;
    saveState();
    renderOverview();
    return item;
  }

  // ---------- Rendering: 實用資訊 (long-press any card to edit it) ----------

  let essFilter = "all";

  function telHref(number) {
    return `tel:${String(number).replace(/[^\d+]/g, "")}`;
  }

  function renderEssCard(raw, hidden) {
    const card = { ...raw, dials: raw.dials || [], rows: raw.rows || [] };
    const id = escapeHtml(card.id);
    const auto = autoRows(card);
    const tag = card.tag ? `<span class="ess-card-tag">${escapeHtml(card.tag)}</span>` : "";
    const dials = card.dials.length
      ? `<div class="ess-quick-dials tabular">${card.dials
          .map(
            (d, i) => `<a class="ess-dial-chip${d.urgent ? " is-urgent" : ""}" href="${escapeHtml(telHref(d.number))}" data-ess-part="dials" data-ess-idx="${i}"><span class="ess-dial-k">${escapeHtml(d.label)}</span><span class="ess-dial-v">${escapeHtml(d.number)}</span></a>`
          )
          .join("")}</div>`
      : "";
    const rows = card.rows.length || auto.length
      ? `<dl class="ess-kv-list tabular">${auto
          .map((r) => `<div class="ess-kv" data-ess-part="${r.stopId ? "moves" : "stays"}"${r.stopId ? ` data-stop-id="${escapeHtml(r.stopId)}"` : ""}><dt>${escapeHtml(r.k)}</dt><dd>${escapeHtml(r.v)}</dd></div>`)
          .join("")}${card.rows
          .map(
            (r, i) => `<div class="ess-kv" data-ess-part="rows" data-ess-idx="${i}"><dt>${escapeHtml(r.k)}</dt><dd>${escapeHtml(r.v)}</dd></div>`
          )
          .join("")}</dl>`
      : "";
    const phrases = card.kind === "phrases" ? `<div id="phraseList" class="essential-list ess-phrase-list"></div>` : "";
    const empty = !dials && !rows && !phrases ? `<p class="ess-card-empty">長按這裡加入內容</p>` : "";
    return `
      <article class="essential-card ess-compact-card" id="${id}" data-ess-id="${id}"${hidden ? " hidden" : ""}>
        <header class="ess-card-head" data-ess-part="head">
          <span class="card-title">${escapeHtml(card.title)}</span>
          ${tag}
        </header>
        ${dials}${rows}${phrases}${empty}
      </article>`;
  }

  // The 住宿 card's own lines: one per hotel, straight from meta.hotels
  function stayRows() {
    return (state.meta.hotels || [])
      .filter((h) => h.name)
      .map((h) => ({ k: h.when || "住宿", v: [h.name, stayTimesText(h)].filter(Boolean).join(" · ") }));
  }

  // The 交通轉乘 card's own lines: every ride in the itinerary that names its stations
  function moveRows() {
    return state.days.flatMap((day) =>
      sortedStops(day)
        .filter((s) => s.category === "transit" && parseRoute(s.transit))
        .map((s) => ({ k: [monthDay(day.date), s.time].filter(Boolean).join(" "), v: s.transit, stopId: s.id }))
    );
  }

  function autoRows(card) {
    return card.stays ? stayRows() : card.moves ? moveRows() : [];
  }

  function renderEssentials() {
    const grid = document.getElementById("essentialsGrid");
    const index = document.getElementById("essIndex");
    if (!grid || !index) return;
    // A card that fills itself stays away until it has something to show
    const cards = (state.essentials || []).filter((c) => !(c.stays || c.moves) || (c.rows || []).length || autoRows(c).length);
    if (essFilter !== "all" && !cards.some((c) => c.id === essFilter)) essFilter = "all";
    const tab = (value, label) => {
      const on = essFilter === value;
      return `<button class="ess-index-link${on ? " is-active" : ""}" type="button" role="tab" aria-selected="${on}" data-ess-filter="${escapeHtml(value)}">${escapeHtml(label)}</button>`;
    };
    index.innerHTML = tab("all", "全部") + cards.map((c) => tab(c.id, c.short || c.title)).join("");
    const isSingle = essFilter !== "all";
    document.getElementById("aiImportBtn").hidden = shareView.active || isSingle;
    grid.classList.toggle("is-single", isSingle);
    grid.innerHTML =
      cards.map((c) => renderEssCard(c, isSingle && c.id !== essFilter)).join("") +
      (shareView.active || isSingle
        ? ""
        : `<button type="button" class="ess-add-card" data-action="ess-add-card">＋ 新增區塊</button>`);
  }

  // ---------- 實用資訊 editor ----------

  let essDraft = null; // working copy while the sheet is open; saved only on 儲存

  function essDraftFrom(card) {
    return {
      id: card.id,
      isNew: false,
      kind: card.kind,
      stays: Boolean(card.stays),
      moves: Boolean(card.moves),
      title: card.title,
      tag: card.tag,
      short: card.short,
      dials: (card.dials || []).map((d) => ({ ...d })),
      rows: (card.rows || []).map((r) => ({ ...r })),
      phrases: card.kind === "phrases" ? state.phrases.map((p) => ({ ...p })) : []
    };
  }

  const ESS_FIELDS = {
    dials: [
      { f: "label", ph: "名稱（例如 警察）", max: 20 },
      { f: "number", ph: "電話號碼", max: 24, type: "tel" }
    ],
    rows: [
      { f: "k", ph: "小標（例如 1/6 進市區）", max: 30 },
      { f: "v", ph: "內容", max: 300, area: true }
    ],
    phrases: [
      { f: "jp", ph: "日文", max: 60 },
      { f: "romaji", ph: "拼音", max: 80 },
      { f: "zh", ph: "中文意思", max: 60 }
    ]
  };

  function renderEssEditorLists() {
    const form = document.getElementById("essEditForm");
    form.querySelector('[data-ess-section="phrases"]').hidden = essDraft.kind !== "phrases";
    form.querySelector('[data-ess-section="dials"]').hidden = essDraft.kind === "phrases";
    form.querySelector('[data-ess-section="rows"]').hidden = essDraft.kind === "phrases";
    Object.keys(ESS_FIELDS).forEach((list) => {
      const items = essDraft[list];
      const el = form.querySelector(`[data-ess-list="${list}"]`);
      el.innerHTML = items.length
        ? items
            .map((item, i) => {
              const inputs = ESS_FIELDS[list]
                .map(({ f, ph, max, type, area }) =>
                  area
                    ? `<textarea class="input-field" rows="2" maxlength="${max}" placeholder="${ph}" data-list="${list}" data-idx="${i}" data-field="${f}">${escapeHtml(item[f] || "")}</textarea>`
                    : `<input class="input-field" type="${type || "text"}" maxlength="${max}" placeholder="${ph}" data-list="${list}" data-idx="${i}" data-field="${f}" value="${escapeHtml(item[f] || "")}" />`
                )
                .join("");
              const urgent =
                list === "dials"
                  ? `<label class="ess-edit-urgent"><input type="checkbox" data-list="dials" data-idx="${i}" data-field="urgent"${item.urgent ? " checked" : ""} /> 紅色緊急</label>`
                  : "";
              return `
                <div class="ess-edit-item" data-item="${list}-${i}">
                  <div class="ess-edit-fields">${inputs}${urgent}</div>
                  <div class="ess-edit-tools">
                    <button type="button" class="icon-btn" data-ess-move="-1" data-list="${list}" data-idx="${i}" aria-label="上移"${i === 0 ? " disabled" : ""}>↑</button>
                    <button type="button" class="icon-btn" data-ess-move="1" data-list="${list}" data-idx="${i}" aria-label="下移"${i === items.length - 1 ? " disabled" : ""}>↓</button>
                    <button type="button" class="icon-btn ess-edit-del" data-ess-del data-list="${list}" data-idx="${i}" aria-label="刪除這一項">×</button>
                  </div>
                </div>`;
            })
            .join("")
        : `<p class="ess-edit-empty">還沒有${list === "dials" ? "電話" : list === "rows" ? "內容" : "句子"}</p>`;
    });
  }

  function fillEssEditor() {
    document.getElementById("essEditTitle").textContent = essDraft.isNew ? "新增區塊" : "編輯區塊";
    document.getElementById("essEditCardTitle").value = essDraft.title;
    document.getElementById("essEditTag").value = essDraft.tag;
    document.getElementById("essEditShort").value = essDraft.short;
    const hasDefault = window.STARTER_DATA.essentials.some((c) => c.id === essDraft.id);
    document.getElementById("essEditRestore").hidden = essDraft.isNew || !hasDefault;
    document.getElementById("essEditDelete").hidden = essDraft.isNew;
    const autoNote = document.getElementById("essEditAutoNote");
    autoNote.hidden = !(essDraft.stays || essDraft.moves);
    autoNote.textContent = essDraft.moves
      ? "行程裡的交通會自動列在這張卡片最上面，要改請長按那一行，或直接改行程。"
      : "住宿會自動列在這張卡片最上面，要改請長按那一行，或到首頁長按住宿。";
    renderEssEditorLists();
  }

  // focus: { part: "rows" | "dials" | "phrases" | "head", idx }
  function openEssEditor(cardId, focus = null) {
    const card = (state.essentials || []).find((c) => c.id === cardId);
    if (!card) return;
    essDraft = essDraftFrom(card);
    fillEssEditor();
    openModal("essEditModal");
    const part = focus && focus.part === "phrases" ? "phrases" : focus && focus.part;
    if (part && part !== "head" && Number.isInteger(focus.idx)) {
      const target = document.querySelector(`#essEditForm [data-item="${part}-${focus.idx}"]`);
      if (target) {
        target.classList.add("is-focus");
        setTimeout(() => target.scrollIntoView({ block: "center", behavior: "smooth" }), 220);
      }
    }
  }

  function openNewEssCard() {
    essDraft = { id: makeId("ess"), isNew: true, title: "", tag: "", short: "", dials: [], rows: [{ k: "", v: "" }], phrases: [] };
    fillEssEditor();
    openModal("essEditModal");
    setTimeout(() => document.getElementById("essEditCardTitle").focus(), 260);
  }

  function saveEssEditor() {
    const title = document.getElementById("essEditCardTitle").value.trim();
    if (!title) {
      document.getElementById("essEditCardTitle").focus();
      showToast("請輸入標題");
      return;
    }
    const card = {
      id: essDraft.id,
      title,
      tag: document.getElementById("essEditTag").value.trim(),
      short: document.getElementById("essEditShort").value.trim() || title.slice(0, 8),
      ...(essDraft.kind === "phrases" ? { kind: "phrases" } : {}),
      ...(essDraft.stays ? { stays: true } : {}),
      ...(essDraft.moves ? { moves: true } : {}),
      dials: essDraft.dials
        .map((d) => ({ label: d.label.trim(), number: d.number.trim(), urgent: Boolean(d.urgent) }))
        .filter((d) => d.number),
      rows: essDraft.rows.map((r) => ({ k: r.k.trim(), v: r.v.trim() })).filter((r) => r.k || r.v)
    };
    if (essDraft.kind === "phrases") {
      state.phrases = essDraft.phrases
        .map((p) => ({ jp: (p.jp || "").trim(), romaji: (p.romaji || "").trim(), zh: (p.zh || "").trim() }))
        .filter((p) => p.jp);
    }
    const idx = state.essentials.findIndex((c) => c.id === card.id);
    if (idx >= 0) state.essentials[idx] = card;
    else state.essentials.push(card);
    saveState();
    closeModal("essEditModal");
    renderEssentials();
    renderPhrases();
    showToast(essDraft.isNew ? "已新增區塊" : "已更新");
    essDraft = null;
  }

  // ---------- Rendering: Phrases ----------

  function renderPhrases() {
    const container = document.getElementById("phraseList");
    if (!container) return;
    container.innerHTML = state.phrases
      .map(
        (p, idx) => `
        <button class="phrase-btn" type="button" data-phrase-index="${idx}">
          <span class="phrase-jp">${escapeHtml(p.jp)}</span>
          <span class="phrase-sub">
            <span>${escapeHtml(p.zh)}</span>
            <span>${escapeHtml(p.romaji)}</span>
          </span>
        </button>
      `
      )
      .join("");
  }

  // Where each tab was scrolled to, so coming back to a tab picks up where you left it
  const scrollMemory = {};
  const SCROLL_MEMORY_MS = 15 * 60 * 1000;

  // A phone quietly closes apps in the background. Coming back within a quarter of an
  // hour (or after an update) opens the same page, day and spot again.
  const PLACE_KEY = "trip2japan_last_place_v1";

  function rememberPlace() {
    if (shareView.active) return;
    try {
      const place = { view: activeView, day: activeDayId, y: Math.round(window.scrollY), trip: activeTripId, at: Date.now() };
      localStorage.setItem(PLACE_KEY, JSON.stringify(place));
    } catch {
      /* ignore */
    }
  }

  function takeRememberedPlace() {
    try {
      const place = JSON.parse(localStorage.getItem(PLACE_KEY));
      const fresh = place && Date.now() - place.at < SCROLL_MEMORY_MS && place.trip === activeTripId;
      return fresh && document.querySelector(`main > section[id="${CSS.escape(place.view)}"]`) ? place : null;
    } catch {
      return null;
    }
  }

  // Tab changes from the nav: cross-fade with the View Transitions API where the browser has it.
  // Tapping the tab you're already on scrolls back to the top, like iOS.
  function navigateTo(viewId, options = {}) {
    if (viewId === activeView && !options.force) {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "instant" : "smooth" });
      return;
    }
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      if (options.before) options.before();
      switchView(viewId, options);
    };
    // On a phone tabs simply switch, as in any app; two pages melting together is a website thing
    const isPhone = window.matchMedia("(max-width: 768px)").matches;
    if (!isPhone && document.startViewTransition && !prefersReducedMotion()) {
      const transition = document.startViewTransition(go);
      // A transition can be cut short (e.g. the phone rotates mid-fade). Swallow that, and make
      // sure the tab still changes even if the browser skipped the update.
      const settle = () => go();
      transition.updateCallbackDone.catch(settle);
      transition.ready.catch(() => {});
      transition.finished.then(settle, settle);
    } else {
      go();
    }
  }

  function showsPageTitle() {
    return document.getElementById("navTitle").offsetParent !== null;
  }

  // Phones: the top bar carries the name of the page, the same word as its tab
  const VIEW_TITLES = { itinerary: "行程", budget: "記帳", checklist: "清單", essentials: "資訊" };
  const NAV_ADD_LABELS = { itinerary: "新增景點", checklist: "新增項目" };

  function switchView(viewId, options = {}) {
    if (viewId === "budget" && isBudgetHiddenInShare()) {
      viewId = "overview";
    }
    if (activeView && activeView !== viewId) {
      scrollMemory[activeView] = { y: window.scrollY, t: Date.now() };
    }
    const saved = options.freshScroll ? null : scrollMemory[viewId];
    const restoreY = saved && Date.now() - saved.t < SCROLL_MEMORY_MS ? saved.y : null;
    activeView = viewId;
    document.querySelectorAll("main > section[id]").forEach((sec) => {
      sec.classList.toggle("is-active-view", sec.id === viewId);
    });
    document.querySelectorAll(".nav-link[data-view]").forEach((btn) => {
      const isActive = btn.dataset.view === viewId;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    });
    document.querySelectorAll("#mobileTabbar .tab-item").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.tab === viewId);
    });
    window.scrollTo({ top: restoreY || 0, behavior: "instant" });
    document.body.dataset.view = viewId;
    document.getElementById("navTitle").textContent = VIEW_TITLES[viewId] || "";
    const addLabel = NAV_ADD_LABELS[viewId] || "";
    const addBtn = document.getElementById("navAddBtn");
    addBtn.setAttribute("aria-label", addLabel);
    addBtn.querySelector("span").textContent = addLabel;
    rememberPlace();
    const fab = document.getElementById("ledgerFab");
    if (fab) fab.hidden = viewId !== "budget" || shareView.active;
    if (viewId === "itinerary") {
      loadMapLibs();
      requestAnimationFrame(() => {
        scrollActiveDayPill("instant");
        syncItinOffsets();
        if (leafletMap && mapMode === "real") {
          leafletMap.invalidateSize();
        }
        renderDayMap(getFilteredStops(), { refit: true });
        // On today's day, open at the stop that's coming up rather than the top of the page
        // (unless we're returning to a spot the reader left a moment ago)
        const next = updateNextStopUi();
        if (next && restoreY === null) {
          const sorted = getFilteredStops();
          if (sorted.length && sorted[0].id !== next.id) scrollToStop(next.id, "instant");
        }
      });
    }
  }

  let activePhraseJp = "";

  function openPhraseModal(index) {
    const phrase = state.phrases[index];
    if (!phrase) return;
    activePhraseJp = phrase.jp;
    document.getElementById("phraseModalJp").textContent = phrase.jp;
    document.getElementById("phraseModalRomaji").textContent = phrase.romaji;
    document.getElementById("phraseModalZh").textContent = phrase.zh;
    openModal("phraseModal");
  }

  // ---------- 查班次: a timetable search from a stop's own 交通方式 ----------
  // 「銀座線 淺草 → 上野（約 5 分）」 is all it needs: the stations around the arrow, with the
  // stop's date and time. Nothing else has to be filled in, so it works on any trip.

  // Yahoo! 乗換案内 only knows the Japanese spelling of a station
  const KANJI_TW =
    "淺澀橫濱澤鐵國廣櫻關藝萬榮靜縣戶邊齋瀨觀覽德總圓寶條來樂壽豐藏繩兩學會區號稻鹽黑黃龜參臺廳姬輕歲霸戀瀧處灣螢莊蘆彌惠綠奧巢嚴攝氣傳圖佛假驛";
  const KANJI_JP =
    "浅渋横浜沢鉄国広桜関芸万栄静県戸辺斎瀬観覧徳総円宝条来楽寿豊蔵縄両学会区号稲塩黒黄亀参台庁姫軽歳覇恋滝処湾蛍荘芦弥恵緑奥巣厳摂気伝図仏仮駅";

  function stationToJp(name, line) {
    const jp = [...name]
      .map((ch) => (KANJI_TW.includes(ch) ? KANJI_JP[KANJI_TW.indexOf(ch)] : ch))
      .join("")
      .replace(/^Busta\s*/i, "バスタ")
      .replace(/機場/g, "空港")
      .replace(/之/g, "ノ")
      .replace(/(?:車站|站|駅)$/, "");
    if (/^成田(?:空港)?\s*(?:T[23]|第\s*[23]\s*航廈)$/.test(jp)) return "成田空港第２ビル";
    if (/^成田(?:空港)?\s*(?:T1|第\s*1\s*航廈)$/.test(jp)) return "成田空港";
    if (jp === "浅草" && /TX|筑波/.test(line)) return "浅草(つくばエクスプレス)";
    return jp.replace(/\s+/g, "");
  }

  // → { from, to } in Japanese, or null when the text does not name two stations
  function parseRoute(text) {
    const line = String(text || "");
    const parts = line.split(/\s*(?:→|⇒|➔|->)\s*/);
    if (parts.length < 2) return null;
    const vehicle = transitVehicle(line);
    if (vehicle === "plane" || vehicle === "walk") return null;
    const TERMINAL = "[^\\s（(，,、；;／/]*(?:機場|空港|成田|羽田)\\s*(?:T\\d|第\\s*\\d\\s*航廈)|Busta\\s*[^\\s（(，,、；;／/]+";
    // The last word before the first arrow, without the name of the line in front of it
    const before = (new RegExp(`(?:${TERMINAL}|\\S+)$`, "i").exec(parts[0].trim()) || [""])[0].replace(
      /^.*(?:線|巴士|特快|特急|急行|快速|列車|新幹線|直達)(?=.)/,
      ""
    );
    // The first word after the last one
    const after = (new RegExp(`^(?:${TERMINAL}|[^\\s（(，,、；;／/]+)`, "i").exec(parts[parts.length - 1].trim()) || [""])[0].replace(
      /(?:直達)?(?:高速)?(?:巴士|電車)$/,
      ""
    );
    const isStation = (s) =>
      s.length > 0 &&
      s.length <= 14 &&
      !/(?:線|巴士|特快|特急|急行|快速|電車|列車|地鐵|JR|N'?EX|TX)$/i.test(s) &&
      !/步行|走路|轉|搭|回|附近|周邊|飯店|酒店/.test(s) &&
      !/^[A-Z]{3}$/.test(s);
    if (!isStation(before) || !isStation(after) || before === after) return null;
    return { from: stationToJp(before, line), to: stationToJp(after, line) };
  }

  function timetableUrl(stop, day) {
    const route = parseRoute(stop.transit);
    if (!route) return "";
    // A ride leaves at the stop's time; anywhere else you want to have arrived by then
    const leaves = stop.category === "transit" || /返回|出發/.test(stop.title || "");
    let date = dayIsoDate(day);
    let time = /^\d{1,2}:\d{2}$/.test(stop.time || "") ? stop.time.padStart(5, "0") : "";
    let type = !time ? "5" : leaves ? "1" : "4";
    // Already past that time today: what matters is the next one from now
    if (date === todayIso() && time && timeToMinutes(time) < nowMinutes()) {
      const now = new Date();
      time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      type = "1";
    }
    const params = new URLSearchParams({ from: route.from, to: route.to, type });
    if (date) {
      const [y, m, d] = date.split("-");
      params.set("y", y);
      params.set("m", m);
      params.set("d", d);
    }
    if (time) {
      params.set("hh", time.slice(0, 2));
      params.set("m1", time[3]);
      params.set("m2", time[4]);
    }
    // Limited expresses, highway and local buses count too
    ["shin", "ex", "hb", "lb", "sr"].forEach((key) => params.set(key, "1"));
    return `https://transit.yahoo.co.jp/search/result?${params}`;
  }

  function timetableLinkHtml(stop, day) {
    const url = timetableUrl(stop, day);
    if (!url) return "";
    return `<a class="stop-timetable" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" data-timetable="${escapeHtml(stop.id)}" aria-label="查「${escapeHtml(stop.transit)}」的班次（Yahoo! 乗換案内）">查班次</a>`;
  }

  // "1/8 (五)" → "2027-01-08", using the trip's year (and handling New Year rollover).
  function dayIsoDate(day) {
    const m = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(String((day && day.date) || ""));
    if (!m) return "";
    let year = getTripYear();
    const month = Number(m[1]);
    const dayNum = Number(m[2]);
    const first = state.days && state.days[0];
    if (first && first !== day) {
      const fm = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(String(first.date || ""));
      if (fm && month < Number(fm[1]) && Number(fm[1]) - month >= 6) {
        year += 1;
      }
    }
    return `${year}-${String(month).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
  }

  function renderAll() {
    renderShareBanner();
    renderOverview();
    renderDayStrip();
    renderDayBanner();
    renderTimeline();
    renderDayPager();
    renderBudget();
    renderLedger();
    syncConverterFromJpy();
    renderChecklist();
    renderEssentials();
    renderPhrases();
    renderCloudStatus();
  }

  // ---------- Modals ----------

  const READONLY_BLOCKED_MODALS = new Set([
    "stopModal",
    "checkModal",
    "dayModal",
    "photoActionModal",
    "heroPhotoModal",
    "blankTripModal",
    "aiImportModal",
    "logisticsModal",
    "ledgerSheet",
    "expenseModal",
    "budgetCapModal",
    "ledgerBudgetModal",
    "titleModal",
    "countdownModal",
    "landmarkModal",
    "stayActionModal",
    "essEditModal",
    "cloudModal"
  ]);

  let photoActionDayId = null;
  let stayActionDayId = null;
  let draftHeroPhotoDataUrl = undefined;

  function updateHeroPhotoModalPreview() {
    const imgEl = document.getElementById("heroPhotoPreviewImg");
    const emptyEl = document.getElementById("heroPhotoPreviewEmpty");
    const removeBtn = document.getElementById("heroPhotoRemoveBtn");
    const src = draftHeroPhotoDataUrl !== undefined ? draftHeroPhotoDataUrl || "" : getHeroPhotoSrc();
    const hasPhoto = Boolean(src);
    if (imgEl) {
      imgEl.hidden = !hasPhoto;
      if (hasPhoto) imgEl.src = src;
      else imgEl.removeAttribute("src");
    }
    if (emptyEl) emptyEl.hidden = hasPhoto;
    if (removeBtn) removeBtn.hidden = !hasPhoto;
  }

  function openHeroPhotoModal() {
    draftHeroPhotoDataUrl = undefined;
    const capInput = document.getElementById("heroPhotoCaptionInput");
    if (capInput) capInput.value = getHeroCaptionText();
    const fileInput = document.getElementById("heroPhotoFileInput");
    if (fileInput) fileInput.value = "";
    updateHeroPhotoModalPreview();
    openModal("heroPhotoModal");
  }

  function openPhotoActionModal(dayId) {
    photoActionDayId = dayId;
    const titleEl = document.getElementById("photoActionModalTitle");
    if (titleEl) titleEl.textContent = `Day ${dayId} 封面照片`;
    openModal("photoActionModal");
  }

  function openStayActionModal(dayId) {
    stayActionDayId = dayId;
    const day = state.days.find((d) => d.id === dayId);
    const titleEl = document.getElementById("stayActionModalTitle");
    const showBtn = document.getElementById("stayShowBtn");
    const hideBtn = document.getElementById("stayHideBtn");
    if (titleEl) titleEl.textContent = `Day ${dayId} 今晚住宿`;
    const isHidden = Boolean(day && day.hideStay);
    if (showBtn) {
      showBtn.textContent = isHidden ? "顯示住宿" : "顯示住宿（目前顯示中）";
      showBtn.classList.toggle("btn-primary", isHidden);
      showBtn.classList.toggle("btn-secondary", !isHidden);
    }
    if (hideBtn) {
      hideBtn.textContent = isHidden ? "隱藏住宿（目前已隱藏）" : "隱藏住宿";
      hideBtn.classList.toggle("btn-primary", !isHidden);
      hideBtn.classList.toggle("btn-secondary", isHidden);
    }
    openModal("stayActionModal");
  }

  // Phones: pull a sheet down by its header to close it
  function bindSheetDrag() {
    let drag = null;
    document.addEventListener(
      "touchstart",
      (e) => {
        const header = e.touches.length === 1 && e.target.closest(".modal-header, .budget-drawer-header");
        const sheet = header && !e.target.closest("button, a, input") && header.closest(".modal-sheet, .budget-drawer");
        // Only the ones that come up from the bottom, not full pages or centred dialogs
        if (!sheet || getComputedStyle(sheet, "::before").content === "none") return;
        drag = { sheet, startY: e.touches[0].clientY, y: 0, at: Date.now() };
      },
      { passive: true }
    );
    document.addEventListener(
      "touchmove",
      (e) => {
        if (!drag) return;
        drag.y = Math.max(0, e.touches[0].clientY - drag.startY);
        drag.sheet.style.transition = "none";
        drag.sheet.style.transform = `translateY(${drag.y}px)`;
      },
      { passive: true } // the header has touch-action: none, so nothing scrolls along
    );
    const release = () => {
      if (!drag) return;
      const { sheet, y, at } = drag;
      drag = null;
      sheet.style.transition = "";
      sheet.style.transform = "";
      const fast = y > 40 && y / (Date.now() - at) > 0.5;
      if (y > sheet.offsetHeight * 0.3 || fast) closeModal(sheet.closest(".modal-backdrop").id);
    };
    document.addEventListener("touchend", release);
    document.addEventListener("touchcancel", release);
  }

  // ---------- Questions: the app's own dialog instead of the browser's ----------
  // Both answer later: `if (!(await askConfirm(…))) return;`

  let settleAsk = null; // answers the question that is open

  function ask({ title, text = "", ok = "確定", danger = false, input = null }) {
    if (settleAsk) settleAsk(null);
    const field = document.getElementById("askInput");
    const okBtn = document.getElementById("askOkBtn");
    document.getElementById("askTitle").textContent = title;
    const body = document.getElementById("askText");
    body.textContent = text;
    body.hidden = !text;
    field.hidden = !input;
    field.value = input ? input.value || "" : "";
    field.placeholder = (input && input.placeholder) || "";
    field.setAttribute("aria-label", title);
    okBtn.textContent = ok;
    okBtn.classList.toggle("is-danger", danger);
    openModal("askModal");
    if (input) {
      field.focus({ preventScroll: true });
      field.select();
    } else {
      document.getElementById("askCancelBtn").focus({ preventScroll: true });
    }
    return new Promise((resolve) => {
      settleAsk = (answer) => {
        settleAsk = null;
        closeModal("askModal");
        resolve(answer);
      };
    });
  }

  // → true / false. danger: a red button, for things that are gone afterwards
  function askConfirm(title, { text, ok, danger } = {}) {
    return ask({ title, text, ok, danger }).then(Boolean);
  }

  // → what was typed, or null when cancelled
  function askText(title, { text, ok = "儲存", value, placeholder } = {}) {
    return ask({ title, text, ok, input: { value, placeholder } });
  }

  function openModal(id) {
    if (shareView.active && READONLY_BLOCKED_MODALS.has(id)) {
      showToast("唯讀分享模式無法編輯，請先點「另存成我的行程」");
      return;
    }
    document.getElementById(id).classList.add("is-open");
    document.body.style.overflow = "hidden";
  }

  function closeModal(id) {
    document.getElementById(id).classList.remove("is-open");
    if (!document.querySelector(".modal-backdrop.is-open")) {
      document.body.style.overflow = "";
    }
    if (id === "ledgerSheet") ledgerEditingId = null;
    if (id === "expenseModal") expenseEditingId = null;
    if (id === "askModal" && settleAsk) settleAsk(null); // closed without an answer
  }

  function goToDay(dayId) {
    // A specific day was asked for: show it from the top, not from the remembered scroll spot
    navigateTo("itinerary", { force: true, freshScroll: true, before: () => setActiveDay(dayId, { scroll: false }) });
  }

  function openDayPreview(dayId) {
    const day = state.days.find((d) => d.id === dayId);
    if (!day) return;
    const done = day.stops.filter((s) => s.done).length;

    document.getElementById("dayPreviewDate").textContent =
      `DAY ${day.id}${day.date ? ` · ${day.date}` : ""} · ${done}/${day.stops.length} 項`;
    document.getElementById("dayPreviewTitle").textContent = day.title || day.shortTitle;

    const summaryEl = document.getElementById("dayPreviewSummary");
    summaryEl.textContent = day.summary || "";
    summaryEl.hidden = !day.summary;

    const stops = [...day.stops].sort((a, b) => (a.time || "").localeCompare(b.time || ""));
    document.getElementById("dayPreviewStops").innerHTML = stops.length
      ? stops
          .map((stop) => {
            const catLabel = CATEGORY_LABELS[stop.category] || "景點";
            return `
              <li class="day-preview-stop${stop.done ? " is-done" : ""}">
                <time class="day-preview-time tabular">${escapeHtml(stop.time || "—")}</time>
                <span class="day-preview-stop-title">${escapeHtml(stop.title)}</span>
                <span class="tag" data-cat="${escapeHtml(stop.category)}">${catLabel}</span>
              </li>
            `;
          })
          .join("")
      : `<li class="day-preview-empty">這天還沒有排行程</li>`;

    // The day's ways of getting around, in order (repeats of the same vehicle merged)
    const vehicles = [];
    const lines = [];
    stops.forEach((st) => {
      const v = transitVehicle(st.transit);
      if (!v) return;
      const line = v === "train" || v === "express" ? railLinesIn(st.transit)[0] || null : null;
      const last = vehicles.length - 1;
      if (vehicles[last] === v && (lines[last] ? lines[last].id : null) === (line ? line.id : null)) return;
      vehicles.push(v);
      lines.push(line);
    });
    const laneWrap = document.getElementById("dayPreviewLane");
    laneWrap.innerHTML = vehicles.length
      ? `${transitLaneHtml(vehicles, `preview:${day.id}`, "is-wide", lines)}<p class="day-preview-modes">交通：${vehicles
          .map((v, i) => (lines[i] ? `${lineBadgeHtml(lines[i])}${escapeHtml(lines[i].name)}` : VEHICLE_LABELS[v]))
          .join(" → ")}</p>`
      : "";
    laneWrap.hidden = !vehicles.length;

    document.getElementById("dayPreviewGoBtn").dataset.dayId = String(day.id);
    openModal("dayPreviewModal");
    if (vehicles.length) setTimeout(() => playLane(laneWrap.querySelector(".transit-lane")), 320);
  }

  function populateDaySelect(selectedDayId) {
    const select = document.getElementById("stopDaySelect");
    select.innerHTML = state.days
      .map((d) => {
        const datePart = d.date ? ` (${escapeHtml(d.date)})` : "";
        return `<option value="${d.id}"${d.id === selectedDayId ? " selected" : ""}>Day ${d.id}${datePart} · ${escapeHtml(d.shortTitle)}</option>`;
      })
      .join("");
  }

  function updateStopLocationHint(existingStop) {
    const input = document.getElementById("stopLocationInput");
    const hint = document.getElementById("stopLocationHint");
    if (!input || !hint) return;
    const raw = input.value.trim();
    const parsed = parseCoordsFromInput(raw);
    if (parsed) {
      hint.textContent = `已解析座標 ${parsed.lat.toFixed(4)}, ${parsed.lng.toFixed(4)}`;
      return;
    }
    if (raw) {
      hint.textContent = "儲存後自動定位";
      return;
    }
    if (existingStop && typeof existingStop.lat === "number" && typeof existingStop.lng === "number") {
      hint.textContent = "已定位";
      return;
    }
    hint.textContent = "儲存後自動定位";
  }

  // One hour after the day's last stop, on the half hour; 10:00 for an empty day
  function suggestStopTime(day) {
    const times = ((day && day.stops) || []).map((s) => timeToMinutes(s.time)).filter((t) => t !== null);
    if (!times.length) return "10:00";
    const next = Math.min(23 * 60 + 30, Math.ceil((Math.max(...times) + 60) / 30) * 30);
    return `${String(Math.floor(next / 60)).padStart(2, "0")}:${String(next % 60).padStart(2, "0")}`;
  }

  // Adding needs three fields; everything else waits under 「更多」
  function setStopModalMode(editing, day) {
    document.getElementById("stopModalTitle").textContent = editing
      ? "編輯行程景點"
      : `新增到 Day ${day.id}${day.date ? ` · ${day.date}` : ""}`;
    document.getElementById("stopMore").open = editing;
  }

  function openAddStopModal() {
    const day = getActiveDay();
    setStopModalMode(false, day);
    document.getElementById("stopEditId").value = "";
    populateDaySelect(day.id);
    const timeInput = document.getElementById("stopTimeInput");
    timeInput.value = suggestStopTime(day);
    timeInput.dataset.suggested = timeInput.value;
    document.getElementById("stopTitleInput").value = "";
    document.getElementById("stopLocationInput").value = "";
    updateStopLocationHint(null);
    document.getElementById("stopCategorySelect").value = "sight";
    document.getElementById("stopCostInput").value = "0";
    updateStopCostHint();
    document.getElementById("stopTransitInput").value = "";
    document.getElementById("stopNoteInput").value = "";
    document.getElementById("stopDeleteBtn").hidden = true;
    openModal("stopModal");
    document.getElementById("stopTitleInput").focus({ preventScroll: true });
  }

  function updateStopCostHint() {
    const jpy = Number(document.getElementById("stopCostInput").value) || 0;
    document.getElementById("stopCostHint").textContent = jpy > 0 ? formatTwd(jpy) : "";
  }

  function openEditStopModal(stopId) {
    const day = getActiveDay();
    const stop = day.stops.find((s) => s.id === stopId);
    if (!stop) return;
    setStopModalMode(true, day);
    document.getElementById("stopEditId").value = stop.id;
    populateDaySelect(day.id);
    document.getElementById("stopTimeInput").value = stop.time || "10:00";
    delete document.getElementById("stopTimeInput").dataset.suggested;
    document.getElementById("stopTitleInput").value = stop.title || "";
    const customLoc = stop.mapQuery && !isAutoDefaultPlaceQuery(stop.mapQuery, stop.title) ? stop.mapQuery : "";
    document.getElementById("stopLocationInput").value = customLoc;
    updateStopLocationHint(stop);
    document.getElementById("stopCategorySelect").value = stop.category || "sight";
    document.getElementById("stopCostInput").value = stop.cost || 0;
    updateStopCostHint();
    document.getElementById("stopTransitInput").value = stop.transit || "";
    document.getElementById("stopNoteInput").value = stop.note || "";
    document.getElementById("stopDeleteBtn").hidden = false;
    openModal("stopModal");
  }

  function suggestDateForPosition(position) {
    const first = state.days[0];
    const last = state.days[state.days.length - 1];
    const active = getActiveDay();
    if (position === "start") {
      const iso = dayIsoDate(first);
      return iso ? shiftIsoDate(iso, -1) : todayIso();
    }
    if (position === "before") {
      const iso = dayIsoDate(active);
      return iso ? shiftIsoDate(iso, -1) : todayIso();
    }
    if (position === "after") {
      const iso = dayIsoDate(active);
      return iso ? shiftIsoDate(iso, 1) : todayIso();
    }
    const iso = dayIsoDate(last);
    return iso ? shiftIsoDate(iso, 1) : todayIso();
  }

  function openAddDayModal(defaultPos = "end") {
    document.getElementById("dayModalTitle").textContent = "新增一天";
    document.getElementById("dayEditId").value = "";
    const posGroup = document.getElementById("dayPositionGroup");
    const posSelect = document.getElementById("dayPositionSelect");
    posGroup.hidden = false;
    const active = getActiveDay();
    posSelect.innerHTML = `
      <option value="end">加在最後（成為 Day ${state.days.length + 1}）</option>
      <option value="start">加在最前面（成為 Day 1）</option>
      ${active ? `<option value="after">加在 Day ${active.id} 之後</option>` : ""}
      ${active ? `<option value="before">加在 Day ${active.id} 之前</option>` : ""}
    `;
    posSelect.value = defaultPos;
    const dateInput = document.getElementById("dayDateInput");
    dateInput.value = suggestDateForPosition(defaultPos);
    dateInput.dataset.origIso = "";
    document.getElementById("dayShiftDatesWrap").hidden = true;
    document.getElementById("dayShiftDates").checked = false;
    document.getElementById("dayTitleInput").value = "";
    document.getElementById("dayShortTitleInput").value = "";
    document.getElementById("dayAreaInput").value = "";
    document.getElementById("dayTipPhoto").value = "";
    document.getElementById("dayTipShop").value = "";
    document.getElementById("dayTipNote").value = "";
    document.getElementById("dayModalMore").open = false;
    document.getElementById("dayManageRow").hidden = true;
    document.getElementById("dayDeleteBtn").hidden = true;
    document.getElementById("daySubmitBtn").textContent = "新增";
    openModal("dayModal");
  }

  function openEditDayModal(dayId) {
    const idx = state.days.findIndex((d) => d.id === dayId);
    if (idx < 0) return;
    const day = state.days[idx];
    const iso = dayIsoDate(day);
    document.getElementById("dayModalTitle").textContent = `編輯 Day ${day.id}`;
    document.getElementById("dayEditId").value = String(day.id);
    document.getElementById("dayPositionGroup").hidden = true;
    const dateInput = document.getElementById("dayDateInput");
    dateInput.value = iso;
    dateInput.dataset.origIso = iso;
    const hasLaterDays = idx < state.days.length - 1;
    document.getElementById("dayShiftDatesWrap").hidden = !hasLaterDays;
    document.getElementById("dayShiftDates").checked = false;
    document.getElementById("dayTitleInput").value = day.title || "";
    document.getElementById("dayShortTitleInput").value = day.shortTitle || "";
    document.getElementById("dayAreaInput").value = day.area || "";
    const hl = day.highlights || {};
    document.getElementById("dayTipPhoto").value = hl.photo || "";
    document.getElementById("dayTipShop").value = hl.shop || "";
    document.getElementById("dayTipNote").value = hl.tip || "";
    document.getElementById("dayModalMore").open = false;
    const manageRow = document.getElementById("dayManageRow");
    manageRow.hidden = false;
    const swapLabel = (other) => (other ? `和 ${monthDay(other.date) || `Day ${other.id}`} 對調` : "");
    const prevBtn = document.getElementById("dayMovePrevBtn");
    const nextBtn = document.getElementById("dayMoveNextBtn");
    prevBtn.hidden = idx <= 0;
    nextBtn.hidden = idx >= state.days.length - 1;
    prevBtn.textContent = `← ${swapLabel(state.days[idx - 1])}`;
    nextBtn.textContent = `${swapLabel(state.days[idx + 1])} →`;
    document.getElementById("dayClearStopsBtn").hidden = !day.stops.length;
    document.getElementById("dayDeleteBtn").hidden = state.days.length <= 1;
    document.getElementById("daySubmitBtn").textContent = "儲存";
    openModal("dayModal");
  }

  let draftBlankCityId = "tokyo";

  function renderBlankCityGrid() {
    const grid = document.getElementById("blankTripCityGrid");
    if (!grid) return;
    const visuals = window.TRIP_VISUALS;
    const cities = visuals && Array.isArray(visuals.CITIES) ? visuals.CITIES : [];
    const cityCards = cities
      .map((city) => {
        const lm = visuals ? visuals.getLandmark(city.defaultLandmark) : null;
        const isActive = draftBlankCityId === city.id;
        return `
          <button type="button" class="blank-city-option${isActive ? " is-active" : ""}" role="radio" aria-checked="${isActive ? "true" : "false"}" data-blank-city="${escapeHtml(city.id)}">
            <span class="blank-city-thumb">
              ${lm ? `<svg class="landmark-svg blank-city-svg" viewBox="0 0 140 172" aria-hidden="true">${lm.svg}</svg>` : ""}
            </span>
            <span class="blank-city-name">${escapeHtml(city.shortName)}</span>
          </button>`;
      })
      .join("");
    const isCustom = draftBlankCityId === "custom";
    const customCard = `
      <button type="button" class="blank-city-option is-custom${isCustom ? " is-active" : ""}" role="radio" aria-checked="${isCustom ? "true" : "false"}" data-blank-city="custom">
        <span class="blank-city-thumb">
          <svg class="blank-city-svg is-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polygon points="15.5 8.5 13.6 13.6 8.5 15.5 10.4 10.4 15.5 8.5"/></svg>
        </span>
        <span class="blank-city-name">其他</span>
      </button>`;
    grid.innerHTML = cityCards + customCard;
  }

  function syncBlankTitlePlaceholder() {
    const titleInput = document.getElementById("blankTripTitle");
    if (!titleInput) return;
    if (draftBlankCityId === "custom") {
      titleInput.placeholder = "例如：日本自駕五日行。";
      return;
    }
    const visuals = window.TRIP_VISUALS;
    const city = visuals ? visuals.getCity(draftBlankCityId) : null;
    titleInput.placeholder = city ? `例如：${city.shortName}五日行。` : "例如：日本五日行。";
  }

  // Naming the trip 「大阪五日」 picks 大阪, until a city is tapped by hand
  let blankCityPicked = false;

  function setBlankCity(id) {
    draftBlankCityId = id;
    document.querySelectorAll("#blankTripCityGrid [data-blank-city]").forEach((el) => {
      const active = el.dataset.blankCity === id;
      el.classList.toggle("is-active", active);
      el.setAttribute("aria-checked", active ? "true" : "false");
    });
    syncBlankTitlePlaceholder();
  }

  function openBlankTripModal() {
    const activeCity = getActiveCityInfo();
    draftBlankCityId = activeCity.id || "tokyo";
    blankCityPicked = false;
    renderBlankCityGrid();
    const titleInput = document.getElementById("blankTripTitle");
    if (titleInput) {
      titleInput.value = "";
      syncBlankTitlePlaceholder();
    }
    const firstIso = state.days[0] ? dayIsoDate(state.days[0]) : "";
    document.getElementById("blankTripStart").value = firstIso || todayIso();
    document.getElementById("blankTripDays").value = "5";
    document.getElementById("blankTripLead").hidden = isPlaceholder();
    openModal("blankTripModal");
  }

  function hotelFieldHtml(h, i) {
    const startIso = hotelStartIso(h);
    return `
      <fieldset class="meta-hotel" data-hotel-id="${escapeHtml(h.id || `h-${Date.now()}-${i}`)}" data-start-was="${startIso}|${escapeHtml(String(h.nights ?? ""))}">
        <div class="meta-hotel-head">
          <legend class="form-label">住宿 ${i + 1}</legend>
          <button type="button" class="btn btn-ghost btn-sm meta-hotel-remove" data-action="remove-hotel">移除</button>
        </div>
        <div class="form-group">
          <label class="form-label" for="metaHotelName${i}">名稱</label>
          <input id="metaHotelName${i}" class="input-field" type="text" data-hotel-field="name" value="${escapeHtml(h.name || "")}" placeholder="飯店名稱" />
        </div>
        <div class="form-row is-pair">
          <div class="form-group">
            <label class="form-label" for="metaHotelStart${i}">入住日期</label>
            <input id="metaHotelStart${i}" class="input-field tabular" type="date" data-hotel-field="start" value="${startIso}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="metaHotelNights${i}">晚數</label>
            <input id="metaHotelNights${i}" class="input-field" type="number" min="0" max="30" inputmode="numeric" data-hotel-field="nights" value="${escapeHtml(String(h.nights ?? ""))}" />
          </div>
        </div>
        <div class="form-row is-pair">
          <div class="form-group">
            <label class="form-label" for="metaHotelIn${i}">幾點可入住</label>
            <input id="metaHotelIn${i}" class="input-field tabular" type="time" data-hotel-field="checkIn" value="${escapeHtml(h.checkIn || "")}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="metaHotelOut${i}">幾點前退房</label>
            <input id="metaHotelOut${i}" class="input-field tabular" type="time" data-hotel-field="checkOut" value="${escapeHtml(h.checkOut || "")}" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label" for="metaHotelAddress${i}">地址</label>
          <input id="metaHotelAddress${i}" class="input-field" type="text" data-hotel-field="address" value="${escapeHtml(h.address || "")}" placeholder="選填" />
        </div>
        <div class="form-group">
          <label class="form-label" for="metaHotelNote${i}">備註</label>
          <input id="metaHotelNote${i}" class="input-field" type="text" data-hotel-field="note" value="${escapeHtml(h.note || "")}" placeholder="選填" />
        </div>
        <div class="form-group">
          <label class="form-label" for="metaHotelPhone${i}">電話</label>
          <input id="metaHotelPhone${i}" class="input-field" type="tel" inputmode="tel" data-hotel-field="phone" value="${escapeHtml(h.phone || "")}" placeholder="選填，例如 03-1234-5678" />
        </div>
      </fieldset>`;
  }

  function renumberHotelFieldsets() {
    document.querySelectorAll("#metaHotelFields .meta-hotel legend").forEach((el, idx) => {
      el.textContent = `住宿 ${idx + 1}`;
    });
  }

  let logisticsEditMode = "all";

  function openLogisticsModal(focusSection) {
    const { meta } = state;
    logisticsEditMode = focusSection === "flight" || focusSection === "hotels" ? focusSection : "all";
    const showTrip = logisticsEditMode === "all";
    const showFlight = logisticsEditMode === "all" || logisticsEditMode === "flight";
    const showHotels = logisticsEditMode === "all" || logisticsEditMode === "hotels";

    const titleMap = {
      flight: "編輯航班資訊",
      hotels: "編輯住宿資訊",
      all: "編輯旅程與航班飯店"
    };
    const modalTitle = document.getElementById("logisticsModalTitle");
    if (modalTitle) modalTitle.textContent = titleMap[logisticsEditMode];

    const tripFields = document.getElementById("logisticsTripFields");
    const flightFields = document.getElementById("logisticsFlightFields");
    const hotelFields = document.getElementById("logisticsHotelFields");
    if (tripFields) tripFields.hidden = !showTrip;
    if (flightFields) flightFields.hidden = !showFlight;
    if (hotelFields) hotelFields.hidden = !showHotels;

    const tripTitleInput = document.getElementById("metaTripTitle");
    if (tripTitleInput) tripTitleInput.required = showTrip;

    if (showTrip) {
      tripTitleInput.value = meta.title || "";
      document.getElementById("metaDateRange").value = meta.dateRange || "";
      document.getElementById("metaTravelers").value = meta.travelers || "";
    }
    if (showFlight) {
      document.getElementById("metaFlightNote").value = (meta.flight && meta.flight.note) || "";
      [["Out", "outbound"], ["In", "inbound"]].forEach(([p, key]) => {
        const line = String((meta.flight && meta.flight[key]) || "").trim();
        const fields = flightFieldsFromLine(line);
        FLIGHT_FIELD_KEYS.forEach((k) => {
          document.getElementById(`meta${p}${k}`).value = fields[k];
        });
        // Remember what the fields started as: an untouched leg keeps its original line exactly
        const fs = document.querySelector(`.flight-leg[data-leg-prefix="${p}"]`);
        fs.dataset.originalLine = line;
        fs.dataset.startFields = JSON.stringify(fields);
        const ex = flightLegExtras(key);
        document.getElementById(`meta${p}Airline`).value = AIRLINES[ex.airline] ? ex.airline : "auto";
        document.getElementById(`meta${p}Zone`).value = ex.zone || "";
        document.getElementById(`meta${p}Seat`).value = ex.seat || "";
      });
    }
    if (showHotels) {
      document.getElementById("metaHotelFields").innerHTML = (meta.hotels || [])
        .map((h, i) => hotelFieldHtml(h, i))
        .join("");
    }
    openModal("logisticsModal");
  }

  // ---------- Event Binding ----------

  function bindEvents() {
    // Independent View Switching (Desktop Navbar, Mobile Tab Bar & Quick Shortcuts)
    document.querySelectorAll(".nav-link[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo(btn.dataset.view));
    });

    const mobileTabbar = document.getElementById("mobileTabbar");
    if (mobileTabbar) {
      mobileTabbar.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-tab]");
        if (!btn) return;
        navigateTo(btn.dataset.tab);
      });
    }

    document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo(btn.dataset.jumpTab, { force: true }));
    });

    // The page may have been open for hours: look up from the time it is now
    document.addEventListener("click", (e) => {
      const link = e.target.closest("a[data-timetable]");
      const found = link && findStopAndDayById(link.dataset.timetable);
      if (found) link.href = timetableUrl(found.stop, found.day) || link.href;
    });

    const overviewDaysList = document.getElementById("overviewDaysList");
    if (overviewDaysList) {
      const LONG_PRESS_MS = 450;
      const MOVE_TOLERANCE = 10;
      let pressTimer = null;
      let pressNode = null;
      let pressStart = null;
      let suppressNextClick = false;

      const cancelPress = () => {
        clearTimeout(pressTimer);
        pressTimer = null;
        if (pressNode) pressNode.classList.remove("is-pressing");
        pressNode = null;
      };

      overviewDaysList.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        const btn = e.target.closest("[data-jump-day]");
        if (!btn) return;
        cancelPress();
        suppressNextClick = false;
        pressNode = btn;
        pressStart = { x: e.clientX, y: e.clientY };
        btn.classList.add("is-pressing");
        pressTimer = setTimeout(() => {
          const dayId = Number(btn.dataset.jumpDay);
          cancelPress();
          suppressNextClick = true;
          if (navigator.vibrate) navigator.vibrate(10);
          openDayPreview(dayId);
        }, LONG_PRESS_MS);
      });

      overviewDaysList.addEventListener("pointermove", (e) => {
        if (!pressTimer || !pressStart) return;
        if (Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > MOVE_TOLERANCE) {
          cancelPress();
        }
      });
      ["pointerup", "pointercancel", "pointerleave"].forEach((type) =>
        overviewDaysList.addEventListener(type, cancelPress)
      );
      // Stop the OS long-press menu (iOS callout / Android context menu)
      overviewDaysList.addEventListener("contextmenu", (e) => {
        if (e.target.closest("[data-jump-day]")) e.preventDefault();
      });

      overviewDaysList.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-jump-day]");
        if (!btn) return;
        if (suppressNextClick) {
          suppressNextClick = false;
          e.preventDefault();
          return;
        }
        goToDay(Number(btn.dataset.jumpDay));
      });

      // Keyboard: Shift+Enter / Shift+Space previews the focused day
      overviewDaysList.addEventListener("keydown", (e) => {
        const btn = e.target.closest("[data-jump-day]");
        if (!btn || !e.shiftKey || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        openDayPreview(Number(btn.dataset.jumpDay));
      });
    }

    document.getElementById("dayPreviewGoBtn").addEventListener("click", (e) => {
      closeModal("dayPreviewModal");
      goToDay(Number(e.currentTarget.dataset.dayId));
    });

    const brandLink = document.querySelector(".brand");
    if (brandLink) {
      brandLink.addEventListener("click", (e) => {
        e.preventDefault();
        // With a page title showing instead of the trip's name, it goes back to the top
        if (showsPageTitle()) window.scrollTo({ top: 0, behavior: "smooth" });
        else navigateTo("overview");
      });
    }

    // Settings page: appearance, calendar file
    document.getElementById("themeChoice").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-theme-choice]");
      if (!btn) return;
      localStorage.setItem(THEME_KEY, btn.dataset.themeChoice);
      initTheme();
    });
    systemDark.addEventListener("change", initTheme);
    document.getElementById("exportIcsBtn").addEventListener("click", exportTripIcs);

    // Day Strip Selection
    const dayStripEl = document.getElementById("dayStrip");
    dayStripEl.addEventListener("click", (e) => {
      if (e.target.closest('[data-action="add-day"]')) {
        if (!shareView.active) openAddDayModal("end");
        return;
      }
      const pill = e.target.closest(".day-pill[data-day-id]");
      if (!pill) return;
      const dayId = Number(pill.dataset.dayId);
      const from = state.days.findIndex((d) => d.id === activeDayId);
      const to = state.days.findIndex((d) => d.id === dayId);
      setActiveDay(dayId, { direction: Math.sign(to - from) });
    });

    // 實用資訊 category filter (all cards open & scannable)
    // 實用資訊: category tabs, long-press any card (or a line inside it) to edit
    const essGrid = document.getElementById("essentialsGrid");
    document.getElementById("essIndex").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ess-filter]");
      if (!btn) return;
      const next = btn.dataset.essFilter;
      essFilter = next !== "all" && next === essFilter ? "all" : next;
      renderEssentials();
      renderPhrases();
    });
    bindLongPress(
      essGrid,
      ".phrase-btn, .ess-kv, .ess-dial-chip, .ess-card-head, .essential-card",
      (node) => {
        const card = node.closest(".essential-card");
        if (!card) return;
        const part = node.classList.contains("phrase-btn") ? "phrases" : node.dataset.essPart;
        const idx = node.classList.contains("phrase-btn") ? Number(node.dataset.phraseIndex) : Number(node.dataset.essIdx);
        // Lines that fill themselves are edited where they come from
        if (part === "stays") openLogisticsModal("hotels");
        else if (part === "moves") openEditStopModal(node.dataset.stopId);
        else openEssEditor(card.dataset.essId, part ? { part, idx } : null);
      }
    );
    essGrid.addEventListener("click", (e) => {
      if (e.target.closest('[data-action="ess-add-card"]') && !shareView.active) openNewEssCard();
    });

    const essForm = document.getElementById("essEditForm");
    const syncEssField = (el) => {
      if (!essDraft || !el.dataset.list) return;
      const item = essDraft[el.dataset.list][Number(el.dataset.idx)];
      if (!item) return;
      item[el.dataset.field] = el.type === "checkbox" ? el.checked : el.value;
    };
    essForm.addEventListener("input", (e) => syncEssField(e.target));
    essForm.addEventListener("change", (e) => syncEssField(e.target));
    essForm.addEventListener("click", (e) => {
      if (!essDraft) return;
      const add = e.target.closest("[data-ess-add]");
      if (add) {
        const list = add.dataset.essAdd;
        const blank = list === "dials" ? { label: "", number: "", urgent: false } : list === "rows" ? { k: "", v: "" } : { jp: "", romaji: "", zh: "" };
        essDraft[list].push(blank);
        renderEssEditorLists();
        const fresh = essForm.querySelector(`[data-item="${list}-${essDraft[list].length - 1}"] .input-field`);
        if (fresh) fresh.focus();
        return;
      }
      const move = e.target.closest("[data-ess-move]");
      if (move) {
        const list = essDraft[move.dataset.list];
        const i = Number(move.dataset.idx);
        const j = i + Number(move.dataset.essMove);
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        renderEssEditorLists();
        return;
      }
      const del = e.target.closest("[data-ess-del]");
      if (del) {
        essDraft[del.dataset.list].splice(Number(del.dataset.idx), 1);
        renderEssEditorLists();
      }
    });
    essForm.addEventListener("submit", (e) => {
      e.preventDefault();
      saveEssEditor();
    });
    document.getElementById("essEditDelete").addEventListener("click", async () => {
      if (!essDraft) return;
      const card = state.essentials.find((c) => c.id === essDraft.id);
      if (!card || !(await askConfirm(`刪除「${card.title}」這個區塊？`, { ok: "刪除", danger: true }))) return;
      state.essentials = state.essentials.filter((c) => c.id !== card.id);
      saveState();
      closeModal("essEditModal");
      essDraft = null;
      renderEssentials();
      showToast("已刪除區塊");
    });
    document.getElementById("essEditRestore").addEventListener("click", () => {
      if (!essDraft) return;
      const def = starter("essentials").find((c) => c.id === essDraft.id);
      if (!def) return;
      const draft = essDraftFrom({ dials: [], rows: [], ...def });
      if (draft.kind === "phrases") draft.phrases = starter("phrases");
      essDraft = draft;
      fillEssEditor();
      showToast("已帶入預設內容，按「儲存」套用");
    });

    // Arrow keys move between days inside the tab strip
    dayStripEl.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      if (stepActiveDay(e.key === "ArrowRight" ? 1 : -1)) {
        const pill = dayStripEl.querySelector(".day-pill.is-active");
        if (pill) pill.focus({ preventScroll: true });
      }
    });

    // Previous / next day buttons under the list
    document.getElementById("dayPager").addEventListener("click", (e) => {
      const btn = e.target.closest(".day-hop[data-day-id]");
      if (!btn || btn.classList.contains("is-launching")) return;
      const go = () => setActiveDay(Number(btn.dataset.dayId), { direction: btn.dataset.dir === "next" ? 1 : -1 });
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        go();
        return;
      }
      // Let the icon slide off in the direction of travel, then switch days
      btn.classList.add("is-launching");
      setTimeout(go, 220);
    });

    // Banner tools: search & filter panel, and the map on phones
    document.getElementById("dayBanner").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === "edit-day") {
        if (!shareView.active) openEditDayModal(getActiveDay().id);
        return;
      }
      if (action === "toggle-day-tools") {
        // Animate in place instead of re-rendering the banner
        itinToolsOpen = !itinToolsOpen;
        const tools = btn.closest(".day-tools");
        const tray = document.getElementById("dayToolsTray");
        tools.classList.toggle("is-open", itinToolsOpen);
        tray.inert = !itinToolsOpen;
        btn.setAttribute("aria-expanded", String(itinToolsOpen));
        btn.setAttribute("aria-label", itinToolsOpen ? "收起工具" : "展開工具：照片、搜尋、地圖");
        btn.title = itinToolsOpen ? "收起" : "更多工具";
        btn.classList.toggle("has-dot", !itinToolsOpen && !!tray.querySelector(".has-dot"));
        return;
      }
      if (action === "toggle-filters") setItinFiltersOpen(!itinFiltersOpen);
      if (action === "toggle-map") setItinMapOpen(!itinMapOpen);
      if (action === "jump-next") scrollToStop(btn.dataset.stopId);
      if (action === "pick-photo" && !shareView.active) {
        const input = document.getElementById("dayPhotoInput");
        input.dataset.dayId = String(activeDayId);
        input.value = "";
        input.click();
      }
      if (action === "remove-photo" && !shareView.active) removeDayPhoto(activeDayId);
      if (action === "toggle-banner-more") {
        itinBannerExpanded = !itinBannerExpanded;
        const more = document.getElementById("dayMore");
        if (more) more.classList.toggle("is-expanded", itinBannerExpanded);
        btn.setAttribute("aria-expanded", String(itinBannerExpanded));
      }
    });

    document.getElementById("dayPhotoInput").addEventListener("change", (e) => {
      const input = e.target;
      const file = input.files && input.files[0];
      const dayId = Number(input.dataset.dayId) || activeDayId;
      input.value = "";
      if (file) setDayPhotoFromFile(dayId, file);
    });

    // Keep "下一站" current while the itinerary is open, and when the app comes back to the front
    setInterval(() => {
      if (activeView === "itinerary" && !document.hidden) updateNextStopUi();
      if (activeView === "overview" && !document.hidden) {
        renderNowCard();
        syncWeather();
      }
    }, 30000);
    window.addEventListener("online", () => {
      refreshRate();
      refreshWeather();
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshRate();
      if (!document.hidden && activeView === "itinerary") updateNextStopUi();
      if (!document.hidden && activeView === "overview") {
        renderNowCard();
        syncWeather();
      }
    });

    document.getElementById("heroWeather").addEventListener("click", () => {
      const body = document.getElementById("weatherForecast");
      body.innerHTML = ""; // every day closed again
      delete body.dataset.shown;
      renderWeatherSheet();
      openModal("weatherModal");
      body.scrollTop = 0;
    });
    // "toggle" does not bubble
    document.getElementById("weatherForecast").addEventListener("toggle", (e) => {
      if (fillWeatherDay(e.target)) e.target.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, true);

    // The now / next card: open that day on the stop.
    document.getElementById("nowCard")?.addEventListener("click", (e) => {
      const log = e.target.closest("[data-now-log]");
      if (log) {
        openLedgerForStop(log.dataset.nowLog);
        return;
      }
      const btn = e.target.closest("[data-now-day]");
      if (!btn) return;
      const dayId = Number(btn.dataset.nowDay);
      const stopId = btn.dataset.nowStop;
      setActiveDay(dayId, { scroll: false });
      navigateTo("itinerary", { force: true });
      if (stopId) requestAnimationFrame(() => scrollToStop(stopId, "auto"));
    });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (activeView !== "itinerary") return;
        syncItinOffsets();
        // The schematic route diagram is drawn to the box's shape, so redraw it
        if (mapMode !== "real" || typeof window.L === "undefined") renderDayMap(getFilteredStops());
      }, 150);
    });

    // Swipe left / right on the day's content to change day (touch screens)
    const itinDayEl = document.getElementById("itinDay");
    let swipe = null;
    itinDayEl.addEventListener(
      "touchstart",
      (e) => {
        swipe = null;
        if (e.touches.length !== 1) return;
        if (e.target.closest(".day-map-card, .itin-toolbar, input, textarea, select")) return;
        const t = e.touches[0];
        // Leave the screen edges to the system back / forward gestures
        if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
        swipe = { x: t.clientX, y: t.clientY, time: Date.now() };
      },
      { passive: true }
    );
    itinDayEl.addEventListener(
      "touchend",
      (e) => {
        if (!swipe) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - swipe.x;
        const dy = t.clientY - swipe.y;
        const elapsed = Date.now() - swipe.time;
        swipe = null;
        if (elapsed > 700 || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
        stepActiveDay(dx < 0 ? 1 : -1);
      },
      { passive: true }
    );
    itinDayEl.addEventListener("touchcancel", () => {
      swipe = null;
    });

    // Category Filter
    document.getElementById("categoryFilter").addEventListener("click", (e) => {
      const btn = e.target.closest(".filter-pill");
      if (!btn) return;
      activeCategory = btn.dataset.filter;
      document.querySelectorAll("#categoryFilter .filter-pill").forEach((el) => {
        el.classList.toggle("is-active", el === btn);
      });
      renderTimeline();
      renderDayBanner();
    });

    // Search Stops
    const stopSearchInput = document.getElementById("stopSearchInput");
    stopSearchInput.addEventListener("input", (e) => {
      const wasFiltered = isItinFiltered();
      searchQuery = e.target.value;
      renderTimeline();
      if (wasFiltered !== isItinFiltered()) renderDayBanner();
    });
    stopSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") setItinFiltersOpen(false);
    });

    // Timeline Actions (Toggle, Edit, Delete, and Select on Map)
    document.getElementById("timelineList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (btn) {
        const action = btn.dataset.action;
        const stopId = btn.dataset.stopId;
        const day = getActiveDay();

        if (action === "toggle-stop") {
          if (shareView.active && !isFollowing()) {
            showToast("唯讀分享模式無法修改，可先「另存成我的行程」");
            return;
          }
          const stop = day.stops.find((s) => s.id === stopId);
          if (stop) {
            stop.done = !stop.done;
            expandedDoneStops.delete(stop.id); // freshly ticked stops fold away
            saveState();
            renderOverview();
            renderDayStrip();
            renderDayBanner();
            renderTimeline();
          }
        } else if (action === "add-stop") {
          openAddStopModal();
        } else if (action === "clear-filters") {
          setItinFiltersOpen(false);
        } else if (action === "log-stop") {
          openLedgerForStop(stopId);
        } else if (action === "toggle-notes") {
          const item = btn.closest(".timeline-item");
          setNotesOpen(item, stopId, !expandedNoteStops.has(stopId));
        } else if (action === "play-transit") {
          playLane(btn.parentElement.querySelector(".transit-lane"));
        } else if (action === "edit-stop-cost") {
          if (shareView.active) return;
          openEditStopModal(stopId);
          const costInput = document.getElementById("stopCostInput");
          costInput.focus({ preventScroll: true });
          costInput.select();
        }
        return;
      }

      if (e.target.closest("a, button, input")) return;
      const item = e.target.closest(".timeline-item[data-stop-id]");
      if (item) {
        const stopId = item.dataset.stopId;
        // A finished stop opens back up (or folds again) when tapped
        if (item.classList.contains("is-done")) {
          if (expandedDoneStops.has(stopId)) expandedDoneStops.delete(stopId);
          else expandedDoneStops.add(stopId);
          const open = expandedDoneStops.has(stopId);
          item.classList.toggle("is-collapsed", !open);
          item.setAttribute("aria-expanded", String(open));
        } else if (item.querySelector(".stop-notes") && !window.getSelection().toString()) {
          setNotesOpen(item, stopId, !expandedNoteStops.has(stopId));
        }
        selectStop(stopId, { panMap: true, scrollToTimeline: false });
      }
    });

    // Press and hold a stop to edit or delete it, like everything else in the app
    bindLongPress(
      document.getElementById("timelineList"),
      ".timeline-item[data-stop-id]",
      (item) => openEditStopModal(item.dataset.stopId),
      { ignore: "a, .check-circle, .stop-log-btn" }
    );

    // 匯率 / 預算 cards fold like the 實用資訊 cards and remember their state
    const FOLD_CARDS_KEY = "trip2japan_fold_cards_v1";
    let foldCardsOpen = {};
    try {
      foldCardsOpen = JSON.parse(localStorage.getItem(FOLD_CARDS_KEY)) || {};
    } catch {
      foldCardsOpen = {};
    }
    // Native <details>: the browser opens / closes them even before this script
    // runs; here we only restore and remember which ones are open.
    document.querySelectorAll("details[data-fold-card]").forEach((card) => {
      card.open = Boolean(foldCardsOpen[card.dataset.foldCard]);
      card.addEventListener("toggle", () => {
        foldCardsOpen[card.dataset.foldCard] = card.open;
        try {
          localStorage.setItem(FOLD_CARDS_KEY, JSON.stringify(foldCardsOpen));
        } catch {
          /* private mode: state just resets next visit */
        }
      });
    });

    // Point-to-point directions
    const routePlannerEl = document.getElementById("routePlanner");
    if (routePlannerEl) {
      routePlannerEl.addEventListener("toggle", () => syncItinOffsets());
    }
    document.getElementById("routeFrom").addEventListener("change", (e) => {
      routeFrom = e.target.value;
      updateRouteLink();
    });
    document.getElementById("routeTo").addEventListener("change", (e) => {
      routeTo = e.target.value;
      updateRouteLink();
    });
    document.getElementById("routeMode").addEventListener("change", (e) => {
      routeMode = e.target.value;
      updateRouteLink();
    });
    document.getElementById("routeGoBtn").addEventListener("click", (e) => {
      if (e.currentTarget.classList.contains("is-disabled")) {
        e.preventDefault();
        showToast("請選擇不同的起點和終點");
      }
    });

    // Keyboard: Enter / Space on a transit line replays its animation
    document.getElementById("timelineList").addEventListener("keydown", (e) => {
      const line = e.target.closest('[data-action="play-transit"]');
      if (!line || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      playLane(line.parentElement.querySelector(".transit-lane"));
    });

    // Tapping the track itself replays too
    document.getElementById("timelineList").addEventListener("click", (e) => {
      const lane = e.target.closest(".transit-lane");
      if (lane) playLane(lane);
    });

    // Map Mode Toggle (Real Leaflet Map vs Virtual Schematic Route Map)
    const mapPanel = document.getElementById("dayMapPanel");
    if (mapPanel) {
      mapPanel.addEventListener("click", (e) => {
        const modeBtn = e.target.closest(".map-mode-btn[data-map-mode]");
        if (modeBtn) {
          const nextMode = modeBtn.dataset.mapMode;
          if (nextMode === "real" && typeof window.L === "undefined") {
            if (mapLibsState === "failed") {
              showToast("地圖暫時連不上，先用路線圖；有網路時再試一次");
              mapLibsPromise = null;
              mapLibsState = "idle";
            } else {
              showToast("地圖載入中…");
            }
            mapMode = "real";
            loadMapLibs();
            return;
          }
          mapMode = nextMode;
          renderDayMap(getFilteredStops(), { refit: true });
          if (mapMode === "real" && leafletMap) {
            requestAnimationFrame(() => {
              leafletMap.invalidateSize();
              renderDayMap(getFilteredStops(), { refit: true });
            });
          }
          return;
        }

        const vNode = e.target.closest(".vmap-node[data-stop-id]");
        if (vNode) {
          selectStop(vNode.dataset.stopId, { scrollToTimeline: true, panMap: false });
        }
      });
    }

    // Open Add Stop Modals
    document.getElementById("navAddBtn").addEventListener("click", () => {
      if (activeView === "checklist") openCheckModal();
      else openAddStopModal();
    });

    // Delete lives in the edit sheet (with a confirm) instead of on every card
    document.getElementById("stopDeleteBtn").addEventListener("click", () => {
      const editId = document.getElementById("stopEditId").value;
      if (!editId) return;
      const owner = state.days.find((d) => d.stops.some((s) => s.id === editId));
      if (!owner) return;
      const index = owner.stops.findIndex((s) => s.id === editId);
      const stop = owner.stops[index];
      const dayId = owner.id;
      owner.stops = owner.stops.filter((s) => s.id !== editId);
      // Its hotel stays in the lodging list, but no longer has a stop
      const hotel = (state.meta.hotels || []).find((h) => h.stopId === editId);
      if (hotel) hotel.stopId = "";
      saveState();
      closeModal("stopModal");
      renderOverview();
      renderDayStrip();
      renderDayBanner();
      renderTimeline();
      renderBudget();
      showUndoToast(`已刪除「${stop.title}」`, () => {
        const day = state.days.find((d) => d.id === dayId);
        if (!day) {
          showToast("那一天已經不在了，無法復原");
          return false;
        }
        putBack(day.stops, stop, index);
        const linked = hotel && (state.meta.hotels || []).find((h) => h.id === hotel.id);
        if (linked) linked.stopId = stop.id;
        selectedStopId = stop.id;
        return true;
      });
    });

    // Adding to another day: the title and the suggested time follow
    document.getElementById("stopDaySelect").addEventListener("change", (e) => {
      if (document.getElementById("stopEditId").value) return;
      const day = state.days.find((d) => d.id === Number(e.target.value));
      const timeInput = document.getElementById("stopTimeInput");
      if (!day) return;
      document.getElementById("stopModalTitle").textContent = `新增到 Day ${day.id}${day.date ? ` · ${day.date}` : ""}`;
      if (timeInput.value !== timeInput.dataset.suggested) return;
      timeInput.value = suggestStopTime(day);
      timeInput.dataset.suggested = timeInput.value;
    });

    document.getElementById("stopCostInput").addEventListener("input", updateStopCostHint);
    document.getElementById("stopLocationInput").addEventListener("input", () => {
      const editId = document.getElementById("stopEditId").value;
      const live = editId ? findStopAndDayById(editId) : null;
      updateStopLocationHint(live ? live.stop : null);
    });

    const dayMapFocusEl = document.getElementById("dayMapFocus");
    if (dayMapFocusEl) {
      dayMapFocusEl.addEventListener("click", (e) => {
        const btn = e.target.closest('[data-action="locate-stop"]');
        if (!btn || shareView.active) return;
        openEditStopModal(btn.dataset.stopId);
        const locInput = document.getElementById("stopLocationInput");
        if (locInput) {
          locInput.focus({ preventScroll: true });
          locInput.select();
        }
      });
    }

    // Save Stop Form
    document.getElementById("stopForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const editId = document.getElementById("stopEditId").value;
      const targetDayId = Number(document.getElementById("stopDaySelect").value);
      const typedTitle = document.getElementById("stopTitleInput").value.trim();
      // A new stop filed under 住宿 is where you check in: 「入住」 is what 今晚住 and the lodging list look for
      const isNewStay =
        !editId &&
        document.getElementById("stopCategorySelect").value === "stay" &&
        !/入住|退房|出發|行李|回|寄/.test(typedTitle);
      const title = typedTitle && isNewStay ? `入住 ${typedTitle}` : typedTitle;
      const rawLocation = document.getElementById("stopLocationInput").value.trim();
      const note = document.getElementById("stopNoteInput").value.trim();
      if (!title) return;

      const autoDefaultQuery = buildDefaultPlaceQuery(isNewStay ? typedTitle : title);
      const stopData = {
        id: editId || makeId("stop"),
        time: document.getElementById("stopTimeInput").value || "10:00",
        title,
        category: document.getElementById("stopCategorySelect").value,
        cost: Math.max(0, Number(document.getElementById("stopCostInput").value) || 0),
        transit: document.getElementById("stopTransitInput").value.trim(),
        note,
        mapQuery: autoDefaultQuery,
        done: false
      };

      let existingStop = null;
      if (editId) {
        state.days.forEach((d) => {
          const existing = d.stops.find((s) => s.id === editId);
          if (existing) {
            existingStop = existing;
            stopData.done = existing.done;
            d.stops = d.stops.filter((s) => s.id !== editId);
          }
        });
      }

      const parsedCoords = parseCoordsFromInput(rawLocation) || parseCoordsFromInput(note);
      if (rawLocation) {
        const urlPlace = extractPlaceFromGmapsUrl(rawLocation);
        if (parsedCoords) {
          stopData.lat = parsedCoords.lat;
          stopData.lng = parsedCoords.lng;
          stopData.mapQuery = urlPlace || (parseCoordsFromInput(rawLocation) ? autoDefaultQuery : rawLocation);
        } else {
          stopData.mapQuery = urlPlace || rawLocation;
          // Reuse existing coordinates only if the location query hasn't changed
          if (
            existingStop &&
            existingStop.mapQuery === stopData.mapQuery &&
            typeof existingStop.lat === "number" &&
            typeof existingStop.lng === "number"
          ) {
            stopData.lat = existingStop.lat;
            stopData.lng = existingStop.lng;
          }
        }
      } else if (parsedCoords) {
        stopData.lat = parsedCoords.lat;
        stopData.lng = parsedCoords.lng;
      } else if (existingStop && existingStop.title === stopData.title) {
        const hadCustomQuery = Boolean(existingStop.mapQuery && !isAutoDefaultPlaceQuery(existingStop.mapQuery, existingStop.title));
        if (!hadCustomQuery) {
          if (existingStop.mapQuery) stopData.mapQuery = existingStop.mapQuery;
          if (typeof existingStop.lat === "number" && typeof existingStop.lng === "number") {
            stopData.lat = existingStop.lat;
            stopData.lng = existingStop.lng;
          }
        }
      }

      const targetDay = state.days.find((d) => d.id === targetDayId) || state.days[0];
      targetDay.stops.push(stopData);
      const hotelChanged = syncHotelFromStop(stopData, existingStop, targetDay);
      activeDayId = targetDay.id;
      selectedStopId = stopData.id;

      const needsGeocode = typeof stopData.lat !== "number" || typeof stopData.lng !== "number";
      if (needsGeocode) {
        queueStopGeocode(stopData, { force: true, notify: true });
      }

      saveState();
      closeModal("stopModal");
      renderAll();
      if (activeView === "itinerary") {
        scrollActiveDayPill();
      } else {
        switchView("itinerary");
      }
      const done = editId ? "已更新行程" : `已新增至 Day ${targetDay.id}`;
      showToast(hotelChanged ? `${done}，住宿也一起更新了` : done);
    });

    // Long-press a title to edit it: the trip title in the hero, and the day title in
    // the itinerary banner. Delegated, because the banner is re-rendered.
    function bindLongPress(container, selector, onLongPress, { ignore } = {}) {
      if (!container) return;
      const LONG_PRESS_MS = 450;
      const MOVE_TOLERANCE = 10;
      let pressTimer = null;
      let pressStart = null;
      let pressNode = null;
      let suppressClick = false;

      const cancelPress = () => {
        clearTimeout(pressTimer);
        pressTimer = null;
        if (pressNode) pressNode.classList.remove("is-pressing");
        pressNode = null;
      };

      container.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (shareView.active) return; // a shared trip's titles belong to its owner
        if (ignore && e.target.closest(ignore)) return;
        const node = e.target.closest(selector);
        if (!node || !container.contains(node)) return;
        cancelPress();
        suppressClick = false;
        pressNode = node;
        pressStart = { x: e.clientX, y: e.clientY };
        node.classList.add("is-pressing");
        pressTimer = setTimeout(() => {
          cancelPress();
          suppressClick = true;
          if (navigator.vibrate) navigator.vibrate(10);
          onLongPress(node);
        }, LONG_PRESS_MS);
      });
      // A long press on a link (the brand) must not also follow it on release
      container.addEventListener(
        "click",
        (e) => {
          if (!suppressClick) return;
          suppressClick = false;
          e.preventDefault();
          e.stopImmediatePropagation();
        },
        true
      );
      container.addEventListener("pointermove", (e) => {
        if (!pressTimer || !pressStart) return;
        if (Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > MOVE_TOLERANCE) {
          cancelPress();
        }
      });
      ["pointerup", "pointercancel", "pointerleave"].forEach((type) =>
        container.addEventListener(type, cancelPress)
      );
      // The click that follows releasing a long press is swallowed above; if the
      // release produced no click (common on touch), forget it so the next real
      // tap still works.
      ["pointerup", "pointercancel"].forEach((type) =>
        container.addEventListener(type, () => {
          if (suppressClick) setTimeout(() => (suppressClick = false), 60);
        })
      );
      // Stop the OS long-press menu (iOS callout / Android context menu)
      container.addEventListener("contextmenu", (e) => {
        if (ignore && e.target.closest(ignore)) return;
        if (e.target.closest(selector)) e.preventDefault();
      });
    }

    const heroTitle = document.getElementById("heroTitle");
    const heroHeader = document.querySelector(".hero-header");
    bindLongPress(heroTitle && heroTitle.parentElement, "#heroTitle", () => {
      if (!shareView.active) openTitleModal({ kind: "trip" });
    });
    bindLongPress(heroHeader, ".hero-eyebrow", () => {
      if (!shareView.active) openTitleModal({ kind: "trip", focus: "date" });
    });
    bindLongPress(heroTitle && heroTitle.parentElement, "#heroCountdown", () => {
      if (!shareView.active) openCountdownModal();
    });
    bindLongPress(heroTitle && heroTitle.parentElement, "#heroLandmark", () => {
      if (!shareView.active) openLandmarkModal();
    });
    bindLongPress(heroHeader, "#metricDaysItem", () => {
      if (!shareView.active) openTitleModal({ kind: "travelers" });
    });
    bindLongPress(document.getElementById("dayBanner"), ".day-banner-title", () => {
      if (!shareView.active) openEditDayModal(getActiveDay().id);
    });
    bindLongPress(document.getElementById("dayBanner"), ".day-stay", () => {
      if (!shareView.active) openStayActionModal(getActiveDay().id);
    });
    document.getElementById("stayShowBtn").addEventListener("click", () => {
      const targetId = stayActionDayId || activeDayId;
      closeModal("stayActionModal");
      if (shareView.active) return;
      const day = state.days.find((d) => d.id === targetId);
      if (day) {
        day.hideStay = false;
        saveState();
        renderDayBanner();
        showToast("已顯示今晚住宿");
      }
    });
    document.getElementById("stayHideBtn").addEventListener("click", () => {
      const targetId = stayActionDayId || activeDayId;
      closeModal("stayActionModal");
      if (shareView.active) return;
      const day = state.days.find((d) => d.id === targetId);
      if (day) {
        day.hideStay = true;
        saveState();
        renderDayBanner();
        showToast("已隱藏今晚住宿（長按房子圖示可恢復顯示）");
      }
    });
    bindLongPress(document.getElementById("dayBanner"), ".day-banner-photo", () => {
      if (!shareView.active) openPhotoActionModal(getActiveDay().id);
    });
    document.getElementById("photoReplaceBtn").addEventListener("click", () => {
      const targetId = photoActionDayId || activeDayId;
      closeModal("photoActionModal");
      if (shareView.active) return;
      const input = document.getElementById("dayPhotoInput");
      input.dataset.dayId = String(targetId);
      input.value = "";
      input.click();
    });
    document.getElementById("photoDeleteBtn").addEventListener("click", () => {
      const targetId = photoActionDayId || activeDayId;
      closeModal("photoActionModal");
      if (shareView.active) return;
      removeDayPhoto(targetId);
    });

    // Overview cover photo: hold it to change or remove it, or tap the bar to add one
    const heroMediaEl = document.getElementById("heroMedia");
    if (heroMediaEl && heroMediaEl.parentElement) {
      bindLongPress(heroMediaEl.parentElement, "#heroMedia", () => {
        if (!shareView.active) openHeroPhotoModal();
      });
    }
    const heroMediaAddBtn = document.getElementById("heroMediaAddBtn");
    if (heroMediaAddBtn) {
      heroMediaAddBtn.addEventListener("click", () => {
        if (!shareView.active) openHeroPhotoModal();
      });
    }
    const heroPhotoUploadBtn = document.getElementById("heroPhotoUploadBtn");
    const heroPhotoFileInput = document.getElementById("heroPhotoFileInput");
    if (heroPhotoUploadBtn && heroPhotoFileInput) {
      heroPhotoUploadBtn.addEventListener("click", () => {
        if (shareView.active) return;
        heroPhotoFileInput.value = "";
        heroPhotoFileInput.click();
      });
      heroPhotoFileInput.addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        if (file.type && !file.type.startsWith("image/")) {
          showToast("請選擇圖片檔");
          return;
        }
        showToast("照片處理中…");
        try {
          draftHeroPhotoDataUrl = await compressPhoto(file);
          updateHeroPhotoModalPreview();
          showToast("已載入預覽，按「儲存」套用");
        } catch (err) {
          console.warn("Hero photo compress failed:", err);
          showToast("無法讀取這張照片，請換一張（建議 JPG／PNG）");
        }
      });
    }
    const heroPhotoRemoveBtn = document.getElementById("heroPhotoRemoveBtn");
    if (heroPhotoRemoveBtn) {
      heroPhotoRemoveBtn.addEventListener("click", async () => {
        if (shareView.active) return;
        const hasCustom = Boolean(customPhotos[photoStorageKey(HERO_PHOTO_KEY)]);
        if (hasCustom) {
          await storeCustomPhoto(HERO_PHOTO_KEY, null);
          if (window.TripCloud && typeof window.TripCloud.pushPhoto === "function") {
            window.TripCloud.pushPhoto(HERO_PHOTO_KEY, null, activeTripId);
          }
        }
        state.meta.hideHeroPhoto = true;
        state.meta.heroPhoto = "";
        state.meta.heroCaption = "";
        draftHeroPhotoDataUrl = undefined;
        saveState();
        renderHeroMedia();
        closeModal("heroPhotoModal");
        showToast("已移除封面照片");
      });
    }
    const heroPhotoForm = document.getElementById("heroPhotoForm");
    if (heroPhotoForm) {
      heroPhotoForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (shareView.active) return;
        const caption = (document.getElementById("heroPhotoCaptionInput")?.value || "").trim();
        if (typeof draftHeroPhotoDataUrl === "string" && draftHeroPhotoDataUrl) {
          await storeCustomPhoto(HERO_PHOTO_KEY, draftHeroPhotoDataUrl);
          if (window.TripCloud && typeof window.TripCloud.pushPhoto === "function") {
            window.TripCloud.pushPhoto(HERO_PHOTO_KEY, draftHeroPhotoDataUrl, activeTripId);
          }
          state.meta.hideHeroPhoto = false;
          state.meta.heroPhoto = "";
        }
        state.meta.heroCaption = caption;
        draftHeroPhotoDataUrl = undefined;
        saveState();
        renderHeroMedia();
        closeModal("heroPhotoModal");
        showToast("已更新封面照片");
      });
    }

    bindLongPress(document.querySelector(".brand"), ".brand", () => {
      if (shareView.active) return;
      if (!showsPageTitle()) openTitleModal({ kind: "brand" });
      else if (activeView === "checklist") openTitleModal({ kind: "checklistDesc" });
    });
    bindLongPress(
      document.getElementById("flightCard"),
      "#flightCard",
      () => {
        if (!shareView.active) openLogisticsModal("flight");
      },
      { ignore: "a, .bp-edit, .bp-dot" }
    );
    bindLongPress(
      document.getElementById("hotelsCard"),
      "#hotelsCard",
      () => {
        if (!shareView.active) openLogisticsModal("hotels");
      },
      { ignore: "a" }
    );

    const metaHideDateRangeCheck = document.getElementById("metaHideDateRange");
    if (metaHideDateRangeCheck) {
      metaHideDateRangeCheck.addEventListener("change", () => {
        const dateInput = document.getElementById("metaTitleDateRange");
        if (dateInput) dateInput.disabled = metaHideDateRangeCheck.checked;
      });
    }

    const metaTitleInput = document.getElementById("metaTitle");
    if (metaTitleInput) {
      metaTitleInput.addEventListener("input", () => {
        if (titleEditTarget && titleEditTarget.kind === "brand") updateBrandPreview();
      });
    }

    const brandIconGrid = document.getElementById("brandIconGrid");
    if (brandIconGrid) {
      brandIconGrid.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-brand-icon]");
        if (!btn) return;
        draftBrandIcon = btn.dataset.brandIcon;
        brandIconGrid.querySelectorAll("[data-brand-icon]").forEach((node) => {
          const on = node.dataset.brandIcon === draftBrandIcon;
          node.classList.toggle("is-active", on);
          node.setAttribute("aria-checked", String(on));
        });
        updateBrandPreview();
      });
    }

    const brandHankoAutoCheck = document.getElementById("brandHankoAutoCheck");
    if (brandHankoAutoCheck) {
      brandHankoAutoCheck.addEventListener("change", () => {
        draftBrandHankoAuto = brandHankoAutoCheck.checked;
        updateBrandPreview();
      });
    }

    const titleOpenLandmarkBtn = document.getElementById("titleOpenLandmarkBtn");
    if (titleOpenLandmarkBtn) {
      titleOpenLandmarkBtn.addEventListener("click", () => {
        closeModal("titleModal");
        if (!shareView.active) openLandmarkModal();
      });
    }

    document.getElementById("titleForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const title = document.getElementById("metaTitle").value.trim();
      const target = titleEditTarget;
      if (target.kind === "travelers") {
        state.meta.travelers = title;
        saveState();
        closeModal("titleModal");
        renderOverview();
        showToast(title ? "已更新小字說明" : "已隱藏小字說明");
        return;
      }
      if (target.kind === "checklistDesc") {
        state.meta.checklistDesc = title;
        saveState();
        closeModal("titleModal");
        renderChecklist();
        showToast(title ? "已更新清單說明小字" : "已隱藏清單說明（長按標題可恢復）");
        return;
      }
      if (!title) return;
      if (target.kind === "day") {
        const day = state.days.find((d) => d.id === target.dayId);
        const shortTitle = document.getElementById("metaShortTitle").value.trim();
        if (!day || !shortTitle) return;
        day.title = title;
        day.shortTitle = shortTitle;
        saveState();
        closeModal("titleModal");
        renderAll();
        showToast(`已更新 Day ${day.id} 標題`);
        return;
      }
      if (target.kind === "brand") {
        state.meta.brand = title;
        state.meta.brandIcon = draftBrandIcon || "dot";
        state.meta.brandHankoAuto = Boolean(draftBrandHankoAuto);
      } else {
        state.meta.title = title;
        const dateInput = document.getElementById("metaTitleDateRange");
        const hideDateCheck = document.getElementById("metaHideDateRange");
        if (dateInput) state.meta.dateRange = dateInput.value.trim();
        if (hideDateCheck) state.meta.hideDateRange = hideDateCheck.checked;
      }
      saveState();
      closeModal("titleModal");
      renderOverview();
      showToast(target.kind === "brand" ? "已更新 Logo" : "已更新主題");
    });

    // Countdown Date Modal
    const countdownDateInput = document.getElementById("countdownDateInput");
    const countdownHideCheck = document.getElementById("countdownHideCheck");
    if (countdownDateInput) {
      countdownDateInput.addEventListener("input", updateCountdownPreview);
      countdownDateInput.addEventListener("change", updateCountdownPreview);
    }
    if (countdownHideCheck) {
      countdownHideCheck.addEventListener("change", updateCountdownPreview);
    }
    const countdownAutoBtn = document.getElementById("countdownAutoBtn");
    if (countdownAutoBtn) {
      countdownAutoBtn.addEventListener("click", () => {
        if (shareView.active) return;
        state.meta.countdownDate = "";
        state.meta.hideCountdown = false;
        saveState();
        closeModal("countdownModal");
        renderOverview();
        renderDayStrip();
        renderDayBanner();
        showToast("倒數已改回跟隨行程首日");
      });
    }
    const countdownOpenLandmarkBtn = document.getElementById("countdownOpenLandmarkBtn");
    if (countdownOpenLandmarkBtn) {
      countdownOpenLandmarkBtn.addEventListener("click", () => {
        closeModal("countdownModal");
        if (!shareView.active) openLandmarkModal();
      });
    }
    const countdownForm = document.getElementById("countdownForm");
    if (countdownForm) {
      countdownForm.addEventListener("submit", (e) => {
        e.preventDefault();
        if (shareView.active) return;
        const hide = Boolean(countdownHideCheck && countdownHideCheck.checked);
        const picked = countdownDateInput ? countdownDateInput.value.trim() : "";
        state.meta.hideCountdown = hide;
        if (!hide) {
          state.meta.countdownDate = picked;
        }
        saveState();
        closeModal("countdownModal");
        renderOverview();
        renderDayStrip();
        renderDayBanner();
        showToast(hide ? "已隱藏倒數（長按右側圖標可重新開啟）" : "已更新倒數日期");
      });
    }

    // Landmark Picker Modal
    const landmarkFilterPills = document.getElementById("landmarkFilterPills");
    if (landmarkFilterPills) {
      landmarkFilterPills.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-lm-filter]");
        if (!btn) return;
        draftLandmarkFilter = btn.dataset.lmFilter;
        renderLandmarkGrid();
      });
    }
    const landmarkGridWrap = document.getElementById("landmarkGridWrap");
    if (landmarkGridWrap) {
      landmarkGridWrap.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-landmark-id]");
        if (!btn) return;
        draftLandmarkId = btn.dataset.landmarkId;
        landmarkGridWrap.querySelectorAll("[data-landmark-id]").forEach((node) => {
          const on = node.dataset.landmarkId === draftLandmarkId;
          node.classList.toggle("is-active", on);
          node.setAttribute("aria-checked", String(on));
        });
        updateLandmarkPreview();
      });
    }
    const landmarkHideCheck = document.getElementById("landmarkHideCheck");
    if (landmarkHideCheck) {
      landmarkHideCheck.addEventListener("change", updateLandmarkPreview);
    }
    const landmarkOpenCountdownBtn = document.getElementById("landmarkOpenCountdownBtn");
    if (landmarkOpenCountdownBtn) {
      landmarkOpenCountdownBtn.addEventListener("click", () => {
        closeModal("landmarkModal");
        if (!shareView.active) openCountdownModal();
      });
    }
    const landmarkForm = document.getElementById("landmarkForm");
    if (landmarkForm) {
      landmarkForm.addEventListener("submit", (e) => {
        e.preventDefault();
        if (shareView.active) return;
        const hide = Boolean(landmarkHideCheck && landmarkHideCheck.checked);
        const visuals = window.TRIP_VISUALS;
        const lm = visuals ? visuals.getLandmark(draftLandmarkId) : null;
        state.meta.hideLandmark = hide;
        if (!hide && lm) {
          state.meta.landmark = lm.id;
          if (lm.cityId) state.meta.city = lm.cityId;
        }
        saveState();
        closeModal("landmarkModal");
        renderOverview();
        renderTimeline();
        showToast(hide ? "已隱藏城市圖標（長按主標題可重新開啟）" : `已更換為「${lm ? lm.name : "城市圖標"}」`);
      });
    }

    // Day Modal (Add / Edit / Reorder / Clear / Delete Day)
    document.getElementById("dayPositionSelect").addEventListener("change", (e) => {
      const dateInput = document.getElementById("dayDateInput");
      dateInput.value = suggestDateForPosition(e.target.value);
    });

    document.getElementById("dayForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const editId = document.getElementById("dayEditId").value;
      const dateInput = document.getElementById("dayDateInput");
      const iso = dateInput.value;
      const title = document.getElementById("dayTitleInput").value.trim();
      if (!title) return;
      const shortTitle = document.getElementById("dayShortTitleInput").value.trim() || title.slice(0, 12);
      const area = document.getElementById("dayAreaInput").value.trim();
      const photoTip = document.getElementById("dayTipPhoto").value.trim();
      const shopTip = document.getElementById("dayTipShop").value.trim();
      const noteTip = document.getElementById("dayTipNote").value.trim();
      const highlights = {};
      if (photoTip) highlights.photo = photoTip;
      if (shopTip) highlights.shop = shopTip;
      if (noteTip) highlights.tip = noteTip;
      const pickedYear = iso ? Number(iso.slice(0, 4)) : undefined;

      if (!editId) {
        const pos = document.getElementById("dayPositionSelect").value;
        const newDay = {
          id: 0,
          date: iso ? formatIsoToDayLabel(iso) : "",
          shortTitle,
          title,
          area,
          summary: "",
          highlights,
          photo: "",
          stops: []
        };
        const activeIdx = state.days.findIndex((d) => d.id === activeDayId);
        if (pos === "start") {
          state.days.unshift(newDay);
        } else if (pos === "before" && activeIdx >= 0) {
          state.days.splice(activeIdx, 0, newDay);
        } else if (pos === "after" && activeIdx >= 0) {
          state.days.splice(activeIdx + 1, 0, newDay);
        } else {
          state.days.push(newDay);
        }
        renumberDaysAndPhotos();
        activeDayId = newDay.id;
        syncDateRangeFromDays(pickedYear);
        saveState();
        closeModal("dayModal");
        renderAll();
        scrollActiveDayPill("smooth");
        showToast(`已新增 Day ${newDay.id}`);
        return;
      }

      const idx = state.days.findIndex((d) => d.id === Number(editId));
      if (idx < 0) return;
      const day = state.days[idx];
      const origIso = dateInput.dataset.origIso || "";
      const shiftLater = document.getElementById("dayShiftDates").checked;

      // Capture existing ISO dates for later days before changing dateRange/dates
      const laterIsos = shiftLater && iso
        ? state.days.slice(idx + 1).map((d) => dayIsoDate(d))
        : [];

      day.title = title;
      day.shortTitle = shortTitle;
      day.area = area;
      day.highlights = highlights;
      day.date = iso ? formatIsoToDayLabel(iso) : "";

      if (shiftLater && iso) {
        const delta = origIso ? diffIsoDays(origIso, iso) : null;
        laterIsos.forEach((laterIso, offset) => {
          const targetDay = state.days[idx + 1 + offset];
          if (!targetDay) return;
          const nextIso = delta !== null && laterIso
            ? shiftIsoDate(laterIso, delta)
            : shiftIsoDate(iso, offset + 1);
          if (nextIso) targetDay.date = formatIsoToDayLabel(nextIso);
        });
      }

      syncDateRangeFromDays(pickedYear);
      saveState();
      closeModal("dayModal");
      renderAll();
      showToast(shiftLater && iso ? `已更新 Day ${day.id} 並順延後續日期` : `已更新 Day ${day.id}`);
    });

    // Trades places with the day before / after. The dates stay in order: only what
    // happens on them (stops, title, photo, notes) changes sides.
    function moveEditingDay(delta) {
      const editId = Number(document.getElementById("dayEditId").value);
      const idx = state.days.findIndex((d) => d.id === editId);
      const other = idx + delta;
      if (idx < 0 || other < 0 || other >= state.days.length) return;
      const day = state.days[idx];
      const neighbour = state.days[other];
      const labels = [monthDay(day.date), monthDay(neighbour.date)];
      [day.date, neighbour.date] = [neighbour.date, day.date];
      state.days[idx] = neighbour;
      state.days[other] = day;
      renumberDaysAndPhotos();
      activeDayId = day.id;
      syncDateRangeFromDays();
      saveState();
      renderAll();
      scrollActiveDayPill("smooth");
      openEditDayModal(day.id);
      // Dates written out in the text can't follow by themselves
      const named = (d, label) =>
        label ? d.stops.filter((s) => new RegExp(`(^|[^\\d/])${label}(?![\\d/])`).test(`${s.title} ${s.note} ${s.transit}`)).length : 0;
      const stale = named(day, labels[0]) + named(neighbour, labels[1]);
      const done = labels[0] && labels[1] ? `已把 ${labels[0]} 和 ${labels[1]} 對調` : `已移至 Day ${day.id}`;
      showToast(stale ? `${done}。有 ${stale} 站的文字寫著原本的日期，記得改` : done, stale ? 5000 : 2200);
    }

    document.getElementById("dayMovePrevBtn").addEventListener("click", () => moveEditingDay(-1));
    document.getElementById("dayMoveNextBtn").addEventListener("click", () => moveEditingDay(1));

    document.getElementById("dayClearStopsBtn").addEventListener("click", async () => {
      const editId = Number(document.getElementById("dayEditId").value);
      const day = state.days.find((d) => d.id === editId);
      if (!day || !day.stops.length) return;
      if (!(await askConfirm(`清空 Day ${day.id} 的景點？`, { text: `共 ${day.stops.length} 個景點會刪除。`, ok: "清空", danger: true }))) return;
      day.stops = [];
      saveState();
      renderAll();
      document.getElementById("dayClearStopsBtn").hidden = true;
      showToast(`已清空 Day ${day.id} 景點`);
    });

    document.getElementById("dayDeleteBtn").addEventListener("click", async () => {
      if (state.days.length <= 1) return;
      const editId = Number(document.getElementById("dayEditId").value);
      const idx = state.days.findIndex((d) => d.id === editId);
      if (idx < 0) return;
      const day = state.days[idx];
      const stopNote = day.stops.length ? `裡面的 ${day.stops.length} 個景點也會刪除，` : "";
      const text = `${stopNote}後面的天數會自動往前遞補。`;
      if (!(await askConfirm(`刪除 Day ${day.id}「${day.shortTitle || day.title}」？`, { text, ok: "刪除", danger: true }))) return;
      state.days.splice(idx, 1);
      renumberDaysAndPhotos();
      activeDayId = state.days[Math.min(idx, state.days.length - 1)].id;
      syncDateRangeFromDays();
      saveState();
      closeModal("dayModal");
      renderAll();
      scrollActiveDayPill("smooth");
      showToast("已刪除該天行程");
    });

    // Foldable flight / hotel notes (long-press card opens Logistics Modal)
    const toggleFlightNotes = () => {
      const wrap = document.getElementById("flightNoteWrap");
      const btn = document.getElementById("flightNoteToggle");
      if (!wrap || wrap.hidden || (btn && btn.hidden)) return;
      flightNoteOpen = !flightNoteOpen;
      wrap.classList.toggle("is-open", flightNoteOpen);
      if (btn) {
        btn.setAttribute("aria-expanded", String(flightNoteOpen));
        btn.setAttribute("aria-label", flightNoteOpen ? "收起航班備註" : "展開航班備註");
      }
    };
    const flightCardEl = document.getElementById("flightCard");
    if (flightCardEl) {
      flightCardEl.addEventListener(
        "scroll",
        (e) => {
          const track = e.target;
          if (!track.classList || !track.classList.contains("bp-track")) return;
          const i = Math.round(track.scrollLeft / passStep(track));
          const wrap = document.getElementById("flightPasses");
          if (wrap) wrap.dataset.index = String(i);
          flightCardEl.querySelectorAll(".bp-dot").forEach((d, j) => {
            d.classList.toggle("is-active", j === i);
            d.setAttribute("aria-selected", String(j === i));
          });
        },
        true
      );
      flightCardEl.addEventListener("click", async (e) => {
        if (e.target.closest("a")) return;
        if (e.target.closest("#flightNoteToggle")) {
          toggleFlightNotes();
          return;
        }
        const dot = e.target.closest("[data-pass-index]");
        if (dot) {
          const track = flightCardEl.querySelector(".bp-track");
          if (track) track.scrollTo({ left: Number(dot.dataset.passIndex) * passStep(track), behavior: "smooth" });
          return;
        }
        const edit = e.target.closest('[data-action="edit-pass"]');
        if (edit && !shareView.active) {
          const { leg, field } = edit.dataset;
          const current = flightLegExtras(leg)[field] || "";
          const seat = field === "seat";
          const next = await askText(seat ? "座位" : "登機區（Zone）", { value: current, placeholder: seat ? "例如 43H" : "例如 4" });
          if (next === null) return;
          if (!state.meta.flight) state.meta.flight = {};
          if (!state.meta.flight.legs) state.meta.flight.legs = {};
          state.meta.flight.legs[leg] = { ...flightLegExtras(leg), [field]: next.trim().toUpperCase().slice(0, 8) };
          saveState();
          renderFlightPasses();
        }
      });
    }

    const hotelListEl = document.getElementById("hotelList");
    if (hotelListEl) {
      hotelListEl.addEventListener("click", (e) => {
        if (e.target.closest("a")) return;
        const toggleBtn = e.target.closest('[data-action="toggle-hotel-notes"]');
        const row = toggleBtn
          ? toggleBtn.closest(".hotel-row[data-hotel-idx]")
          : !window.getSelection().toString()
            ? e.target.closest(".hotel-row.has-notes[data-hotel-idx]")
            : null;
        if (!row) return;
        const idx = Number(row.dataset.hotelIdx);
        const wrap = row.querySelector(".logistics-notes");
        const btn = row.querySelector('[data-action="toggle-hotel-notes"]');
        if (!wrap || !btn) return;
        const open = !expandedHotels.has(idx);
        if (open) expandedHotels.add(idx);
        else expandedHotels.delete(idx);
        wrap.classList.toggle("is-open", open);
        btn.setAttribute("aria-expanded", String(open));
        btn.setAttribute("aria-label", open ? "收起住宿詳情" : "展開住宿詳情");
      });
    }
    document.getElementById("addHotelBtn").addEventListener("click", () => {
      const container = document.getElementById("metaHotelFields");
      const count = container.querySelectorAll(".meta-hotel").length;
      // Starts where the previous hotel ends
      const lastStart = container.querySelector('.meta-hotel:last-child [data-hotel-field="start"]')?.value;
      const lastNights = Number(container.querySelector('.meta-hotel:last-child [data-hotel-field="nights"]')?.value) || 0;
      const start = lastStart ? shiftIsoDate(lastStart, lastNights || 1) : state.days[0] ? dayIsoDate(state.days[0]) : "";
      container.insertAdjacentHTML("beforeend", hotelFieldHtml({ when: hotelWhenText(start, 0), nights: 1 }, count));
      const added = container.lastElementChild;
      const nameInput = added && added.querySelector('[data-hotel-field="name"]');
      if (nameInput) nameInput.focus();
    });
    document.getElementById("metaHotelFields").addEventListener("click", (e) => {
      const btn = e.target.closest('[data-action="remove-hotel"]');
      if (!btn) return;
      const fs = btn.closest(".meta-hotel");
      if (fs) fs.remove();
      renumberHotelFieldsets();
    });
    document.getElementById("logisticsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const saveTrip = logisticsEditMode === "all";
      const saveFlight = logisticsEditMode === "all" || logisticsEditMode === "flight";
      const saveHotels = logisticsEditMode === "all" || logisticsEditMode === "hotels";

      if (saveTrip) {
        const nextTitle = document.getElementById("metaTripTitle").value.trim();
        if (nextTitle) state.meta.title = nextTitle;
        state.meta.dateRange = document.getElementById("metaDateRange").value.trim();
        state.meta.travelers = document.getElementById("metaTravelers").value.trim();
      }

      if (saveFlight) {
        if (!state.meta.flight) state.meta.flight = {};
        [["Out", "outbound"], ["In", "inbound"]].forEach(([p, key]) => {
          const fs = document.querySelector(`.flight-leg[data-leg-prefix="${p}"]`);
          const fields = readFlightFields(p);
          const untouched = fs && fs.dataset.startFields === JSON.stringify(fields);
          state.meta.flight[key] = untouched ? fs.dataset.originalLine || "" : flightLineFromFields(fields);
        });
        state.meta.flight.note = document.getElementById("metaFlightNote").value.trim();
        state.meta.flight.legs = {};
        [["Out", "outbound"], ["In", "inbound"]].forEach(([p, key]) => {
          state.meta.flight.legs[key] = {
            airline: document.getElementById(`meta${p}Airline`).value,
            zone: document.getElementById(`meta${p}Zone`).value.trim().toUpperCase().slice(0, 8),
            seat: document.getElementById(`meta${p}Seat`).value.trim().toUpperCase().slice(0, 8)
          };
        });
      }

      if (saveHotels) {
        const existingById = new Map((state.meta.hotels || []).map((h) => [String(h.id), h]));
        const nextHotels = [];
        document.querySelectorAll("#metaHotelFields .meta-hotel").forEach((fs, idx) => {
          const read = (key) => fs.querySelector(`[data-hotel-field="${key}"]`).value.trim();
          const id = fs.dataset.hotelId || `h-${Date.now()}-${idx}`;
          const prev = existingById.get(String(id));
          const start = read("start");
          const nights = Number(read("nights")) || 0;
          const name = read("name");
          const address = read("address");
          const note = read("note");
          const phone = read("phone");
          // Dates left alone keep their text exactly (it may be something like 「1 月中」)
          const sameDates = prev && fs.dataset.startWas === `${start}|${read("nights")}`;
          const when = sameDates ? prev.when || "" : hotelWhenText(start, nights);
          // A row added but never filled in only has the suggested dates
          if (!name && !address && !note && !phone && !(prev && when)) return;
          const mapQuery =
            prev && prev.name === name && prev.address === address && prev.mapQuery
              ? prev.mapQuery
              : [name, address].filter(Boolean).join(" ");
          nextHotels.push({
            id,
            when,
            nights,
            name,
            address,
            note,
            phone,
            mapQuery,
            ...(prev && typeof prev.stopId === "string" ? { stopId: prev.stopId } : {}),
            checkIn: read("checkIn"),
            checkOut: read("checkOut")
          });
        });
        const prevHotels = state.meta.hotels || [];
        state.meta.hotels = nextHotels;
        syncStopsFromHotels(prevHotels, nextHotels);
      }

      saveState();
      closeModal("logisticsModal");
      renderAll();
      const toastMap = {
        flight: "已更新航班資訊",
        hotels: "已更新住宿，行程與資訊頁也一起更新了",
        all: "已更新旅程資訊"
      };
      showToast(toastMap[logisticsEditMode] || "已更新旅程資訊");
    });

    // Close Modal Buttons & Backdrop Click & Escape
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });
    bindSheetDrag();

    // The converter is ready to type in as soon as the drawer opens
    document.getElementById("budgetToolsBtn")?.addEventListener("click", () => {
      openModal("budgetToolsModal");
      refreshRate();
      const jpyInput = document.getElementById("jpyInput");
      jpyInput.focus({ preventScroll: true });
      jpyInput.select();
    });
    ["jpyInput", "twdInput"].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener("focus", () => el.select());
    });

    document.getElementById("askForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const field = document.getElementById("askInput");
      if (settleAsk) settleAsk(field.hidden ? true : field.value);
    });
    document.getElementById("askCancelBtn").addEventListener("click", () => closeModal("askModal"));

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const openModals = [...document.querySelectorAll(".modal-backdrop.is-open")];
        if (openModals.length) closeModal(openModals[openModals.length - 1].id);
      }
    });

    // Converter Events
    document.getElementById("jpyInput").addEventListener("input", syncConverterFromJpy);
    document.getElementById("twdInput").addEventListener("input", syncConverterFromTwd);
    document.getElementById("taxFreeToggle").addEventListener("change", syncConverterFromJpy);

    document.getElementById("quickChips").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-jpy]");
      if (!chip) return;
      document.getElementById("jpyInput").value = chip.dataset.jpy;
      syncConverterFromJpy();
    });

    // Typing a rate locks it; the switch goes back to the daily one
    document.getElementById("exchangeRateInput").addEventListener("change", (e) => {
      const val = Math.round(parseFloat(e.target.value) * 10000) / 10000;
      if (shareView.active || !(val > 0)) {
        e.target.value = getRate();
        return;
      }
      if (val === getRate()) return;
      state.meta.exchangeRate = val;
      state.meta.rateLocked = true;
      saveState();
      renderRateDependents();
      showToast(`匯率鎖定為 ${val}，之前的帳不會變`);
    });

    document.getElementById("rateAutoToggle").addEventListener("change", (e) => {
      if (shareView.active) {
        renderRateStatus();
        return;
      }
      if (e.target.checked) {
        delete state.meta.rateLocked;
      } else {
        state.meta.exchangeRate = getRate();
        state.meta.rateLocked = true;
      }
      saveState();
      renderRateDependents();
      refreshRate();
      showToast(e.target.checked ? "匯率每天自動更新" : `匯率鎖定為 ${state.meta.exchangeRate}`);
    });

    // Budget Events
    document.getElementById("editBudgetCapBtn").addEventListener("click", openBudgetCapModal);
    document.getElementById("addExpenseBtn").addEventListener("click", () => openExpenseModal(null));

    document.getElementById("budgetCapForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const { currency, amount } = readAmount(e.currentTarget);
      if (!(amount > 0)) return;
      state.meta.budgetCapJpy = currency === "TWD" ? Math.round(amount / getRate()) : amount;
      saveState();
      closeModal("budgetCapModal");
      renderBudget();
      renderSpendMetric();
      showToast(`預算上限改為 ${formatJpy(state.meta.budgetCapJpy)}`);
    });

    document.getElementById("expenseList").addEventListener("click", (e) => {
      if (e.target.closest('[data-action="go-itinerary"]')) {
        switchView("itinerary");
        return;
      }
      const edit = e.target.closest('[data-action="edit-expense"]');
      if (edit) openExpenseModal(edit.dataset.expenseId);
    });

    // Checklist Events
    const checklistHeader = document.querySelector("#checklist .section-header");
    bindLongPress(checklistHeader, "#checklistDesc, .section-title", () => {
      if (!shareView.active) openTitleModal({ kind: "checklistDesc" });
    });

    const CHECKLIST_TAG_MODE_KEY = "tokyo8-checklist-tag-mode";
    const checklistTabsEl = document.getElementById("checklistTabs");
    const checklistTagModeBtn = document.getElementById("checklistTagModeBtn");
    const applyChecklistTagMode = (mode) => {
      const isIcon = mode !== "text";
      if (checklistTabsEl) checklistTabsEl.classList.toggle("is-icon-mode", isIcon);
      if (checklistTagModeBtn) {
        checklistTagModeBtn.classList.toggle("is-text-mode", !isIcon);
        checklistTagModeBtn.setAttribute("aria-label", isIcon ? "切換為純字標籤" : "切換為圖標標籤");
        checklistTagModeBtn.setAttribute("aria-pressed", String(!isIcon));
        const label = checklistTagModeBtn.querySelector(".chk-tag-mode-text");
        if (label) label.textContent = isIcon ? "字" : "圖";
      }
    };
    let checklistTagMode = "icon";
    try {
      checklistTagMode = localStorage.getItem(CHECKLIST_TAG_MODE_KEY) === "text" ? "text" : "icon";
    } catch {
      checklistTagMode = "icon";
    }
    applyChecklistTagMode(checklistTagMode);
    if (checklistTagModeBtn) {
      checklistTagModeBtn.addEventListener("click", () => {
        checklistTagMode = checklistTagMode === "icon" ? "text" : "icon";
        try {
          localStorage.setItem(CHECKLIST_TAG_MODE_KEY, checklistTagMode);
        } catch {
          /* ignore */
        }
        applyChecklistTagMode(checklistTagMode);
      });
    }

    checklistTabsEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".segmented-btn");
      if (!btn) return;
      activeChecklistTab = btn.dataset.cat;
      document.querySelectorAll("#checklistTabs .segmented-btn").forEach((el) => {
        el.classList.toggle("is-active", el === btn);
      });
      renderChecklist();
    });

    document.getElementById("checklistGrid").addEventListener("click", (e) => {
      const target = e.target.closest("[data-action]");
      if (!target) return;
      const action = target.dataset.action;
      const id = target.dataset.checkId;
      if (action === "toggle-done") {
        checklistDoneOpen = !checklistDoneOpen;
        renderChecklist();
        return;
      }
      // On a followed trip the viewer may tick items (saved as their own); nothing else changes.
      if (shareView.active && !(isFollowing() && action === "toggle-check")) {
        showToast("唯讀分享模式無法修改，可先「另存成我的行程」");
        return;
      }

      if (action === "toggle-check") {
        const item = toggleCheck(id);
        const row = target.closest(".check-row");
        if (item && item.done && row && !prefersReducedMotion()) {
          // Show the tick for a moment before the item moves into 「已完成」
          row.classList.add("is-checked");
          row.querySelector(".check-circle").classList.add("is-checked");
          clearTimeout(checklistRenderTimer);
          checklistRenderTimer = setTimeout(renderChecklist, 450);
        } else {
          renderChecklist();
        }
      }
    });

    bindLongPress(document.getElementById("checklistGrid"), ".check-row", (row) => openCheckModal(row.dataset.checkId));

    document.getElementById("checkForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("checkTextInput");
      const text = input.value.trim();
      const editing = checkEditingId ? state.checklist.find((c) => c.id === checkEditingId) : null;
      if (checkEditingId && !editing) closeModal("checkModal");
      if (!text || (checkEditingId && !editing)) return;
      const item = editing || { id: makeId("chk"), done: false };
      item.text = text;
      item.category = document.getElementById("checkCategoryInput").value;
      setCheckDue(item, document.getElementById("checkDueInput").value, document.getElementById("checkDueTimeInput").value);
      if (!editing) state.checklist.push(item);
      saveState();
      renderOverview();
      renderChecklist();
      if (editing) {
        closeModal("checkModal");
        showToast("已更新");
        return;
      }
      // Packing lists come in runs: stay open for the next one
      ["checkTextInput", "checkDueInput", "checkDueTimeInput"].forEach((id) => (document.getElementById(id).value = ""));
      document.getElementById("checkCancelBtn").textContent = "完成";
      input.focus({ preventScroll: true });
      showToast("已新增，可以接著加下一項");
    });

    // Enter saves; an item is one line (Shift+Enter still breaks it)
    document.getElementById("checkTextInput").addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      document.getElementById("checkForm").requestSubmit();
    });

    document.getElementById("checkDeleteBtn").addEventListener("click", () => {
      const index = state.checklist.findIndex((c) => c.id === checkEditingId);
      closeModal("checkModal");
      if (index < 0) return;
      const [item] = state.checklist.splice(index, 1);
      saveState();
      renderOverview();
      renderChecklist();
      showUndoToast("已刪除清單項目", () => putBack(state.checklist, item, index));
    });

    // Phrase Show-to-Staff Modal & Copy
    // Delegated: the phrase list is re-rendered with the 實用資訊 cards
    document.getElementById("essentialsGrid").addEventListener("click", (e) => {
      const btn = e.target.closest("#phraseList [data-phrase-index]");
      if (!btn) return;
      openPhraseModal(Number(btn.dataset.phraseIndex));
    });

    const copyModalBtn = document.getElementById("phraseCopyModalBtn");
    if (copyModalBtn) {
      copyModalBtn.addEventListener("click", async () => {
        if (!activePhraseJp) return;
        try {
          await navigator.clipboard.writeText(activePhraseJp);
          showToast(`已複製：${activePhraseJp}`);
        } catch {
          showToast(activePhraseJp);
        }
      });
    }

    // Collapsible bar lists remember their state
    document.addEventListener(
      "toggle",
      (e) => {
        const fold = e.target;
        if (!(fold instanceof HTMLDetailsElement) || !fold.dataset.fold) return;
        if (fold.open) foldOpen[fold.dataset.fold] = true;
        else delete foldOpen[fold.dataset.fold];
        saveFoldState();
      },
      true
    );

    // Travel Ledger Events: the entry sheet (記一筆)
    const ledgerForm = document.getElementById("ledgerForm");

    ledgerForm.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-split-member]");
      if (chip) {
        const selection = getSplitSelection(ledgerForm);
        const id = chip.dataset.splitMember;
        if (selection.has(id)) {
          if (selection.size === 1) {
            showToast("至少要有一位分攤成員");
            return;
          }
          selection.delete(id);
        } else {
          selection.add(id);
        }
        ledgerSplit.ledgerForm = selection;
        renderSplitChips(ledgerForm);
        return;
      }
      const preset = e.target.closest("[data-split-preset]");
      if (preset) {
        ledgerSplit.ledgerForm =
          preset.dataset.splitPreset === "payer" ? new Set([ledgerForm.elements.paidBy.value]) : null;
        renderSplitChips(ledgerForm);
        return;
      }
      const key = e.target.closest("[data-key]");
      if (key) {
        pressKey(key.dataset.key);
        return;
      }
      const cat = e.target.closest("[data-cat]");
      if (cat) {
        ledgerForm.elements.category.value = cat.dataset.cat;
        renderSheetCats();
        if (cat.dataset.cat === "交通") playLane(ledgerForm.querySelector(".lt-cat-lane"));
        return;
      }
      const kind = e.target.closest("[data-kind]");
      if (kind) {
        if (kind.dataset.kind === "settle" && getLedgerMembers().length < 2) {
          showToast("至少要有兩位成員才能記錄還款");
          return;
        }
        setSheetKind(kind.dataset.kind);
        if (sheetKind === "settle") {
          const members = getLedgerMembers();
          const from = ledgerForm.querySelector("[data-settle-from]");
          if (from.value === ledgerForm.elements.to.value) ledgerForm.elements.to.value = (members.find((m) => m.id !== from.value) || members[0]).id;
        }
        return;
      }
      const step = e.target.closest("[data-date-step]");
      if (step) {
        ledgerForm.elements.date.value = shiftIsoDate(ledgerForm.elements.date.value || todayIso(), Number(step.dataset.dateStep));
        renderSheetDate();
        return;
      }
      if (e.target.closest("[data-currency-toggle]")) {
        ledgerForm.elements.currency.value = ledgerForm.elements.currency.value === "TWD" ? "JPY" : "TWD";
        renderSheetAmount();
        return;
      }
      const quick = e.target.closest("[data-chip-title]");
      if (quick) {
        ledgerForm.elements.title.value = quick.dataset.chipTitle;
        if (LEDGER_CATEGORIES.includes(quick.dataset.chipCat)) ledgerForm.elements.category.value = quick.dataset.chipCat;
        renderSheetCats();
        return;
      }
      if (e.target.closest("[data-open-details]")) {
        showSheetPanel("details");
        return;
      }
      if (e.target.closest("[data-panel-done]")) showSheetPanel();
    });

    bindReceiptScan();

    document.getElementById("ledgerSheetMore").addEventListener("click", () => {
      const open = !document.querySelector('#ledgerForm [data-entry-panel="details"]').hidden;
      showSheetPanel(open ? null : "details");
    });

    ledgerForm.elements.date.addEventListener("click", () => {
      if (typeof ledgerForm.elements.date.showPicker === "function") {
        try {
          ledgerForm.elements.date.showPicker();
        } catch {
          /* native picker already handled by browser */
        }
      }
    });
    ledgerForm.elements.date.addEventListener("change", renderSheetDate);

    // Physical keyboard on a computer: digits and + − × ÷ go to the keypad.
    document.addEventListener("keydown", (e) => {
      if (!document.getElementById("ledgerSheet").classList.contains("is-open")) return;
      if (e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
      const map = { Backspace: "back", Delete: "AC", x: "*", X: "*", "×": "*", "÷": "/" };
      const key = map[e.key] || e.key;
      if (/^[0-9.+\-*/]$/.test(key) || key === "back" || key === "AC") {
        e.preventDefault();
        pressKey(key);
      } else if (e.key === "Enter") {
        e.preventDefault();
        saveLedgerSheet();
      }
    });

    // Enter in the title box saves, like OK
    ledgerForm.elements.title.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        saveLedgerSheet();
      }
    });

    // "只有付款人" follows the payer when the payer changes
    let lastPaidBy = ledgerForm.elements.paidBy.value;
    ledgerForm.elements.paidBy.addEventListener("focus", () => {
      lastPaidBy = ledgerForm.elements.paidBy.value;
    });
    ledgerForm.elements.paidBy.addEventListener("change", () => {
      const selection = getSplitSelection(ledgerForm);
      if (selection.size === 1 && selection.has(lastPaidBy)) {
        ledgerSplit.ledgerForm = new Set([ledgerForm.elements.paidBy.value]);
        renderSplitChips(ledgerForm);
      }
      lastPaidBy = ledgerForm.elements.paidBy.value;
      updateDetailsSummary();
    });

    [
      document.getElementById("expenseEditForm"),
      document.getElementById("budgetCapForm"),
      document.getElementById("ledgerBudgetForm")
    ].forEach((form) => {
      const refresh = () => {
        updateAmountHint(form);
        updateSplitHint(form);
      };
      form.elements.amount.addEventListener("input", refresh);
      form.elements.currency.addEventListener("change", refresh);
    });

    ledgerForm.addEventListener("submit", (e) => {
      e.preventDefault();
      saveLedgerSheet();
    });

    document.getElementById("ledgerEntryDuplicateBtn").addEventListener("click", () => {
      const fields = readEntryForm(ledgerForm);
      if (!fields) return;
      const copy = { id: makeId("led"), createdAt: Date.now(), ...fields };
      state.ledger.entries.push(copy);
      saveState();
      renderLedger();
      ledgerEditingId = copy.id;
      renderEntryStamp(copy);
      showToast("已複製成新的一筆，原本那筆不變");
    });

    document.getElementById("ledgerSheetDelete").addEventListener("click", () => {
      const entry = findLedgerEntry(ledgerEditingId);
      if (!entry) {
        closeModal("ledgerSheet");
        return;
      }
      const index = state.ledger.entries.indexOf(entry);
      state.ledger.entries = state.ledger.entries.filter((x) => x.id !== entry.id);
      saveState();
      closeModal("ledgerSheet");
      renderLedger();
      const label = isSettle(entry) ? "還款紀錄" : `「${entry.title}」`;
      showUndoToast(`已刪除${label} ${formatEntryAmount(entry).main}`, () => putBack(state.ledger.entries, entry, index));
    });

    document.getElementById("ledgerFab").addEventListener("click", () => openLedgerSheet());

    // Carousel dots (當天預算 / 整趟旅程)
    const carousel = document.getElementById("ledgerCarousel");
    const syncDots = () => {
      const idx = Math.round(carousel.scrollLeft / Math.max(1, carousel.clientWidth));
      document.querySelectorAll("#ledgerCarouselDots .lt-dot").forEach((dot, i) => dot.classList.toggle("is-on", i === idx));
      document.querySelectorAll("#ledgerSlideDetails .lt-detail").forEach((detail, i) => detail.classList.toggle("is-on", i === idx));
    };
    ledgerPhoneLayout.addEventListener("change", () => {
      renderLedgerDayBudget();
      renderLedgerTripRing();
    });
    carousel.addEventListener("scroll", () => requestAnimationFrame(syncDots), { passive: true });
    document.getElementById("ledgerCarouselDots").addEventListener("click", (e) => {
      const dot = e.target.closest("[data-slide]");
      if (dot) carousel.scrollTo({ left: Number(dot.dataset.slide) * carousel.clientWidth, behavior: "smooth" });
    });

    document.getElementById("ledgerSettlement").addEventListener("click", (e) => {
      const btn = e.target.closest('[data-action="settle-transfer"]');
      if (!btn) return;
      openLedgerSheet({ kind: "settle", from: btn.dataset.from, to: btn.dataset.to, jpy: Number(btn.dataset.jpy) });
    });

    const dayBudgetEl = document.getElementById("ledgerDayBudget");
    dayBudgetEl.addEventListener("click", (e) => {
      const nav = e.target.closest("[data-budget-nav]");
      if (nav) {
        const step = nav.dataset.budgetNav;
        ledgerBudgetDate = step === "today" ? null : shiftIsoDate(ledgerBudgetDate || todayIso(), Number(step));
        if (ledgerBudgetDate === todayIso()) ledgerBudgetDate = null;
        renderLedgerDayBudget();
        return;
      }
      const dateInput = e.target.closest(".day-budget-date-picker")?.querySelector("[data-budget-date-input]");
      if (dateInput && typeof dateInput.showPicker === "function") {
        try {
          dateInput.showPicker();
        } catch {
          /* Safari/mobile opens the native picker directly from the overlaid input */
        }
        return;
      }
      if (e.target.closest('[data-action="edit-day-budget"]')) openLedgerBudgetModal();
    });

    dayBudgetEl.addEventListener("change", (e) => {
      const input = e.target.closest("[data-budget-date-input]");
      if (!input || !input.value) return;
      ledgerBudgetDate = input.value === todayIso() ? null : input.value;
      renderLedgerDayBudget();
    });

    document.getElementById("ledgerBudgetForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const date = ledgerBudgetDate || todayIso();
      const { currency, amount } = readAmount(form);
      const dayBudget = amount > 0 ? (currency === "TWD" ? Math.round(amount / getRate()) : amount) : 0;
      const prev = getLedgerBudget();
      const days = { ...prev.days };
      const dayCats = { ...prev.dayCats };
      const dayRates = { ...prev.dayRates };
      const categories = {};
      form.querySelectorAll('input[name="cat"]').forEach((input) => {
        const v = Math.round(Number(input.value)) || 0;
        if (v > 0) categories[input.dataset.cat] = v;
      });
      if (dayBudget > 0) {
        days[date] = dayBudget;
        dayCats[date] = categories;
        dayRates[date] = getRate();
      } else {
        delete days[date];
        delete dayCats[date];
        delete dayRates[date];
      }
      state.ledger.budget = {
        daily: dayBudget > 0 ? dayBudget : prev.daily, // remembered only to offer 帶入上次
        basis: form.elements.basis.value === "mine" ? "mine" : "all",
        categories: dayBudget > 0 ? categories : prev.categories,
        days,
        dayCats,
        dayRates
      };
      saveState();
      closeModal("ledgerBudgetModal");
      renderLedgerDayBudget();
      showToast(dayBudget > 0 ? "已設定這天的預算" : "已清除這天的預算");
    });

    // When a day header in the list is tapped, show that day's budget
    document.getElementById("ledgerEntries").addEventListener("click", (e) => {
      const head = e.target.closest("[data-budget-date]");
      if (!head) return;
      ledgerBudgetDate = head.dataset.budgetDate === todayIso() ? null : head.dataset.budgetDate;
      renderLedgerDayBudget();
      document.getElementById("ledgerDayBudget").scrollIntoView({ behavior: "smooth", block: "center" });
    });

    document.getElementById("ledgerAddSettleBtn").addEventListener("click", () => {
      if (getLedgerMembers().length < 2) {
        showToast("至少要有兩位成員才能記錄還款");
        return;
      }
      openLedgerSheet({ kind: "settle" });
    });

    document.getElementById("ledgerEntries").addEventListener("click", (e) => {
      const row = e.target.closest(".ledger-row[data-ledger-id]");
      if (row) openLedgerSheet({ entry: findLedgerEntry(row.dataset.ledgerId) });
    });

    // Ledger list filters
    document.getElementById("ledgerSearchInput").addEventListener("input", (e) => {
      ledgerFilter.query = e.target.value;
      renderLedgerEntries();
    });

    document.getElementById("ledgerMemberFilter").addEventListener("change", (e) => {
      ledgerFilter.member = e.target.value;
      renderLedgerEntries();
    });

    document.getElementById("ledgerCategoryFilter").addEventListener("click", (e) => {
      const pill = e.target.closest("[data-ledger-cat]");
      if (!pill) return;
      ledgerFilter.category = pill.dataset.ledgerCat;
      renderLedgerEntries();
    });

    document.getElementById("ledgerDateFilterBtn").addEventListener("click", () => {
      renderLedgerDateFilterModal();
      openModal("ledgerDateFilterModal");
    });

    document.getElementById("ledgerDateFilterList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-filter-date]");
      if (!btn) return;
      ledgerFilter.date = btn.dataset.filterDate || "all";
      closeModal("ledgerDateFilterModal");
      renderLedgerEntries();
    });

    document.getElementById("ledgerDatePickerInput")?.addEventListener("change", (e) => {
      ledgerFilter.date = e.target.value || "all";
      closeModal("ledgerDateFilterModal");
      renderLedgerEntries();
    });

    document.getElementById("ledgerTagFilter").addEventListener("click", (e) => {
      const pill = e.target.closest("[data-ledger-tag]");
      if (!pill) return;
      ledgerFilter.tag = ledgerFilter.tag === pill.dataset.ledgerTag ? "all" : pill.dataset.ledgerTag;
      renderLedgerEntries();
    });

    document.getElementById("ledgerFilterSummary").addEventListener("click", (e) => {
      if (!e.target.closest('[data-action="clear-ledger-filter"]')) return;
      ledgerFilter = { ...EMPTY_LEDGER_FILTER };
      document.getElementById("ledgerSearchInput").value = "";
      renderLedgerEntries();
    });

    document.getElementById("ledgerExportXlsxBtn")?.addEventListener("click", exportLedgerXlsx);
    document.getElementById("ledgerExportCsvBtn")?.addEventListener("click", exportLedgerCsv);

    document.getElementById("ledgerMembers").addEventListener("click", async (e) => {
      if (shareView.active) return;
      const rename = e.target.closest('[data-action="rename-member"]');
      if (rename) {
        const member = getLedgerMembers().find((m) => m.id === rename.dataset.memberId);
        if (!member) return;
        const next = await askText("成員名稱", { value: member.name });
        if (next === null) return;
        const name = next.trim().slice(0, 12);
        if (!name) return;
        member.name = name;
        saveState();
        renderLedger();
        return;
      }
      const remove = e.target.closest('[data-action="remove-member"]');
      if (remove) {
        const id = remove.dataset.memberId;
        const used = state.ledger.entries.some((x) => x.paidBy === id || (x.split || []).includes(id));
        if (used) {
          showToast("這位成員已有記帳紀錄，無法移除（可改名）");
          return;
        }
        state.ledger.members = getLedgerMembers().filter((m) => m.id !== id);
        saveState();
        renderLedger();
      }
    });

    document.getElementById("ledgerMemberForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (shareView.active) return;
      const input = document.getElementById("ledgerMemberInput");
      const name = input.value.trim().slice(0, 12);
      if (!name) return;
      if (getLedgerMembers().length >= 10) {
        showToast("最多 10 位成員");
        return;
      }
      const id = makeId("m");
      state.ledger.members.push({ id, name });
      if (ledgerSplit.ledgerForm) ledgerSplit.ledgerForm.add(id);
      input.value = "";
      saveState();
      renderLedger();
    });

    // Fixed budget expenses (預算總覽): add / edit sheet
    const expenseForm = document.getElementById("expenseEditForm");
    expenseForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = expenseForm.elements.title.value.trim();
      const { currency, amount } = readAmount(expenseForm);
      if (!name) {
        expenseForm.elements.title.focus();
        return;
      }
      if (!(amount > 0)) {
        expenseForm.elements.amount.focus();
        return;
      }
      const tags = readFormTags(expenseForm);
      const fields = {
        name,
        category: expenseForm.elements.category.value,
        jpy: currency === "TWD" ? Math.round(amount / formRate(expenseForm)) : amount,
        ...(currency === "TWD" ? { currency: "TWD", twd: amount } : {}),
        rate: formRate(expenseForm),
        ...(tags.length ? { tags } : {})
      };
      const idx = expenseEditingId ? state.expenses.findIndex((x) => x.id === expenseEditingId) : -1;
      if (expenseEditingId && idx < 0) {
        closeModal("expenseModal");
        showToast("這個項目已不存在（可能已在其他裝置刪除）");
        return;
      }
      if (idx >= 0) state.expenses[idx] = { id: state.expenses[idx].id, ...fields };
      else state.expenses.push({ id: makeId("exp"), ...fields });
      saveState();
      closeModal("expenseModal");
      renderOverview();
      renderBudget();
      renderLedger(); // tag suggestions are shared
      showToast(idx >= 0 ? "已更新支出項目" : "已新增固定支出");
    });

    document.getElementById("expenseDeleteBtn").addEventListener("click", () => {
      const exp = state.expenses.find((x) => x.id === expenseEditingId);
      if (!exp) {
        closeModal("expenseModal");
        return;
      }
      const index = state.expenses.indexOf(exp);
      state.expenses = state.expenses.filter((x) => x.id !== exp.id);
      saveState();
      closeModal("expenseModal");
      renderOverview();
      renderBudget();
      renderLedger(); // tag suggestions are shared
      showUndoToast(`已刪除「${exp.name}」`, () => putBack(state.expenses, exp, index));
    });

    [ledgerForm, expenseForm].forEach(bindTagField);

    // Share Trip (Read-Only Link)
    // 分享行程 sits on the settings page: close it first, then open sharing
    document.getElementById("shareBtn").addEventListener("click", () => {
      closeModal("cloudModal");
      openShareModal();
    });
    document.getElementById("sharePublishBtn").addEventListener("click", publishShareLink);
    document.getElementById("shareRevokeBtn").addEventListener("click", revokeShareLink);
    document.getElementById("shareCopyBtn").addEventListener("click", () => {
      const url = document.getElementById("shareUrlInput").value;
      copyShareText(url, "已複製分享連結");
    });
    document.getElementById("shareNativeBtn").addEventListener("click", () => {
      const url = document.getElementById("shareUrlInput").value;
      if (!url || typeof navigator.share !== "function") return;
      navigator
        .share({
          title: state.meta.title || "旅程指南",
          text: `分享我的 ${state.days.length} 日自由行行程給你（免登入即可瀏覽）`,
          url
        })
        .catch(() => {});
    });
    document.getElementById("saveSharedTripBtn").addEventListener("click", saveSharedCopyToLocal);
    document.getElementById("exitSharedTripBtn").addEventListener("click", exitShareView);
    document.getElementById("followSignInBtn")?.addEventListener("click", () => {
      if (window.TripCloud && typeof window.TripCloud.signIn === "function") window.TripCloud.signIn();
    });

    // Cloud Sync (Firebase) — the actual work lives in cloud.js
    document.getElementById("cloudBtn").addEventListener("click", () => {
      renderCloudStatus();
      // Always from the top, where 登入 / 登出 are
      document.querySelector("#cloudModal .modal-body").scrollTop = 0;
      openModal("cloudModal");
    });

    document.getElementById("cloudSignInBtn").addEventListener("click", () => {
      if (window.TripCloud && typeof window.TripCloud.signIn === "function") {
        window.TripCloud.signIn();
      } else {
        showToast("雲端模組尚未就緒");
      }
    });

    document.getElementById("cloudReconnectBtn").addEventListener("click", () => {
      if (window.TripCloud && typeof window.TripCloud.reconnect === "function") {
        window.TripCloud.reconnect();
      }
    });

    document.getElementById("cloudSignOutBtn").addEventListener("click", async () => {
      if (!(await askConfirm("登出？", { text: "資料會留在這台裝置，但不再和雲端同步。", ok: "登出" }))) return;
      if (window.TripCloud && typeof window.TripCloud.signOut === "function") {
        window.TripCloud.signOut();
      }
    });

    const tripLibrary = document.getElementById("tripLibrary");
    if (tripLibrary) {
      tripLibrary.addEventListener("click", (e) => {
        if (shareView.active) return;
        const newBtn = e.target.closest("#cloudNewTripBtn");
        if (newBtn) {
          closeModal("cloudModal");
          openBlankTripModal();
          return;
        }
        const dupBtn = e.target.closest("[data-trip-duplicate]");
        if (dupBtn) {
          e.stopPropagation();
          duplicateTrip(dupBtn.dataset.tripDuplicate);
          return;
        }
        const delBtn = e.target.closest("[data-trip-delete]");
        if (delBtn) {
          e.stopPropagation();
          deleteTrip(delBtn.dataset.tripDelete);
          return;
        }
        const switchBtn = e.target.closest("[data-trip-switch]");
        if (switchBtn) {
          switchToTrip(switchBtn.dataset.tripSwitch);
        }
      });
    }

    // Export / Import / Reset
    document.getElementById("exportJsonBtn").addEventListener("click", () => {
      // Day photos live outside the state; carry them in the backup file too.
      const photos = getCustomPhotosForTrip(activeTripId);
      const backup = Object.keys(photos).length ? { ...state, customPhotos: photos } : state;
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${tripFileName()}-backup.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("已匯出旅程備份檔");
    });

    document.getElementById("welcomeNewBtn").addEventListener("click", openBlankTripModal);
    document.getElementById("welcomeSignInBtn").addEventListener("click", () => document.getElementById("cloudSignInBtn").click());
    document.getElementById("welcomeAiBtn").addEventListener("click", () => openAiImport());

    // Import with the user's own AI
    document.getElementById("aiImportBtn").addEventListener("click", () => openAiImport());
    document.getElementById("aiPromptCopyBtn").addEventListener("click", async () => {
      const field = document.getElementById("aiPromptText");
      try {
        await navigator.clipboard.writeText(field.value);
      } catch {
        // No clipboard access: show the text, selected, and try the old way
        document.getElementById("aiPromptMore").open = true;
        field.focus();
        field.select();
        if (!document.execCommand("copy")) {
          showToast("請長按選取的文字複製");
          return;
        }
      }
      showToast("已複製，貼到你的 AI 就可以了");
    });
    document.getElementById("aiFileBtn").addEventListener("click", () => document.getElementById("aiFileInput").click());
    document.getElementById("aiFileInput").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const text = await file.text();
      e.target.value = "";
      document.getElementById("aiJsonInput").value = text;
      readAiAnswer();
      document.getElementById("aiImportResult").scrollIntoView({ block: "nearest" });
    });
    document.getElementById("aiJsonInput").addEventListener("input", readAiAnswer);
    document.getElementById("aiStartInput").addEventListener("input", syncAiSubmit);
    document.getElementById("aiImportForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const start = aiPlan && (aiPlan.start || document.getElementById("aiStartInput").value);
      if (start && !shareView.active) createTripFromAi(aiPlan, start);
    });

    document.getElementById("welcomeImportBtn").addEventListener("click", () => document.getElementById("importFileInput").click());

    document.getElementById("welcomeRestoreBtn").addEventListener("click", () => document.getElementById("restoreBackupBtn").click());

    document.getElementById("importJsonBtn").addEventListener("click", () => {
      if (shareView.active) return;
      document.getElementById("importFileInput").click();
    });

    document.getElementById("importFileInput").addEventListener("change", (e) => {
      if (shareView.active) return;
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const raw = JSON.parse(String(reader.result));
          const photos = raw && typeof raw === "object" ? raw.customPhotos : undefined;
          if (raw && typeof raw === "object") delete raw.customPhotos;
          const parsed = normalizeState(raw);
          if (parsed) {
            writeLocalBackup("before-import");
            state = parsed;
            const photoCount = restoreBackupPhotos(photos);
            activeDayId = state.days[0]?.id || 1;
            closeStaleLedgerSheets();
            saveState();
            renderAll();
            closeModal("cloudModal");
            showToast(photoCount ? `已成功匯入旅程備份（含 ${photoCount} 張照片）` : "已成功匯入旅程備份");
          } else if (raw && Array.isArray(raw.days)) {
            // Not a backup but an AI's trip.json: it belongs in its own sheet
            closeModal("cloudModal");
            openAiImport(String(reader.result));
          } else {
            showToast("備份檔案格式不正確");
          }
        } catch {
          showToast("無法解析該 JSON 檔案");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    // Restore the copy kept on this device before data was replaced
    // (cloud conflict, shared copy, blank trip, or 重設為預設行程).
    const BACKUP_REASONS = {
      "replaced-by-cloud": "載入雲端資料前",
      "cloud-overwritten": "雲端被這台裝置覆蓋前的雲端資料",
      "replaced-by-shared-copy": "另存分享行程前",
      "before-blank": "建立空白行程前",
      "before-delete-trip": "刪除行程前",
      "before-reset": "重設為預設行程前",
      "before-import": "匯入備份前",
      "before-restore": "上次還原備份前",
      unreadable: "打不開的行程（原始資料）"
    };

    function writeLocalBackup(reason) {
      if (isPlaceholder()) return;
      pushBackup(JSON.stringify(state), reason);
    }

    function refreshRestoreBtn() {
      document.getElementById("restoreBackupBtn").hidden = shareView.active || !readBackups().length;
    }
    refreshRestoreBtn();
    window.addEventListener("trip-backup-saved", refreshRestoreBtn);

    document.getElementById("ledgerCurrencyBtn").addEventListener("click", () => {
      primaryCurrency = primaryCurrency === "TWD" ? "JPY" : "TWD";
      try {
        localStorage.setItem(PRIMARY_CURRENCY_KEY, primaryCurrency);
      } catch {
        /* ignore */
      }
      renderLedger();
    });

    function renderBackupList() {
      const list = readBackups();
      document.getElementById("backupList").innerHTML = list.length
        ? list
            .map((backup, i) => {
              const parsed = parseTrip(backup.stateJson);
              const when = new Date(backup.savedAt || 0).toLocaleString("zh-TW", { hour12: false });
              const why = BACKUP_REASONS[backup.reason] || backup.reason || "備份";
              const detail = parsed
                ? `記帳 ${(parsed.ledger.entries || []).length} 筆 · 行程 ${parsed.days.reduce((n, d) => n + d.stops.length, 0)} 個景點<br>成員：${escapeHtml((parsed.ledger.members || []).map((m) => m.name).join("、") || "—")}`
                : "這個版本打不開，內容有保留，更新 App 後再試";
              return `
                <div class="backup-item">
                  <div class="backup-info">
                    <span class="backup-when tabular">${escapeHtml(when)}</span>
                    <span class="backup-why">${escapeHtml(why)}</span>
                    <span class="backup-detail">${detail}</span>
                  </div>
                  ${parsed ? `<button type="button" class="btn btn-secondary backup-restore-btn" data-backup-index="${i}">還原</button>` : ""}
                </div>`;
            })
            .join("")
        : `<p class="ledger-muted">這台裝置沒有備份</p>`;
    }

    document.getElementById("restoreBackupBtn").addEventListener("click", () => {
      if (shareView.active) return;
      closeModal("cloudModal");
      renderBackupList();
      openModal("backupModal");
    });

    document.getElementById("backupList").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-backup-index]");
      if (!btn) return;
      const backup = readBackups()[Number(btn.dataset.backupIndex)];
      const parsed = backup && parseTrip(backup.stateJson);
      if (!parsed) {
        showToast("備份內容無法讀取");
        renderBackupList();
        return;
      }
      if (!(await askConfirm("還原這份備份？", { text: "會取代目前的資料；目前的資料會先另存一份，可以再還原回來。", ok: "還原" }))) return;
      writeLocalBackup("before-restore");
      state = parsed;
      activeDayId = state.days[0]?.id || 1;
      ledgerSplit.ledgerForm = null;
      closeStaleLedgerSheets();
      saveState();
      renderAll();
      refreshRestoreBtn();
      closeModal("backupModal");
      showToast("已還原備份");
    });

    const blankCityGrid = document.getElementById("blankTripCityGrid");
    if (blankCityGrid) {
      blankCityGrid.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-blank-city]");
        if (!btn) return;
        blankCityPicked = true;
        setBlankCity(btn.dataset.blankCity || "tokyo");
      });
      document.getElementById("blankTripTitle").addEventListener("input", (e) => {
        if (blankCityPicked) return;
        const cities = (window.TRIP_VISUALS && window.TRIP_VISUALS.CITIES) || [];
        const named = cities.find((c) => e.target.value.includes(c.shortName));
        if (named && named.id !== draftBlankCityId) setBlankCity(named.id);
      });
    }

    document.getElementById("blankTripForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const title = document.getElementById("blankTripTitle").value.trim();
      const startIso = document.getElementById("blankTripStart").value;
      const count = Math.min(30, Math.max(1, Number(document.getElementById("blankTripDays").value) || 1));
      if (!title || !startIso) return;

      const isCustom = draftBlankCityId === "custom";
      const visuals = window.TRIP_VISUALS;
      const cityInfo = !isCustom && visuals ? visuals.getCity(draftBlankCityId) : null;
      createNewTrip({
        title,
        startIso,
        count,
        cityId: cityInfo ? cityInfo.id : "",
        landmarkId: cityInfo ? cityInfo.defaultLandmark : "tokyo-tower",
        hideLandmark: isCustom
      });
    });

  }

  // ---------- Offline PWA Registration ----------

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !location.protocol.startsWith("http")) return;
    const sw = navigator.serviceWorker;
    let updateReady = false;
    let checkedAt = Date.now();

    // An open app never reloads by itself, so look for a new version when it comes back.
    // The offline cache is named after the version it holds; the old one may still be
    // around for a moment, and this page may already be running the new one.
    const versionOf = (name) => Number((/v(\d+)$/.exec(name) || [])[1]) || 0;
    sw.addEventListener("controllerchange", async () => {
      const newest = Math.max(0, ...(await caches.keys()).map(versionOf));
      if (newest <= versionOf(APP_VERSION)) return;
      updateReady = true;
      showActionToast("有新版本", "更新", () => location.reload(), 8000);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        rememberPlace();
        return;
      }
      // Nothing half-typed on screen: just open the new version, at the same spot
      if (updateReady && !document.querySelector(".modal-backdrop.is-open")) {
        location.reload();
        return;
      }
      if (Date.now() - checkedAt < 10 * 60 * 1000) return;
      checkedAt = Date.now();
      sw.getRegistration().then((reg) => reg && reg.update()).catch(() => {});
    });
    window.addEventListener("pagehide", rememberPlace);
    sw.register("./sw.js").catch(() => {});
  }

  // ---------- Bridge for the optional Firebase layer (cloud.js) ----------

  window.TripApp = {
    getState() {
      return state;
    },
    getActiveTripId() {
      return activeTripId;
    },
    getTripSummary(id = activeTripId) {
      const targetState = id === activeTripId ? state : readTripState(id) || state;
      return makeTripSummary(id, targetState);
    },
    getLocalTripsForUpload() {
      return tripLibraryIndex
        .filter((item) => item && item.id)
        .map((item) => {
          const tripState = item.id === activeTripId ? state : readTripState(item.id);
          if (!tripState) return null;
          return {
            id: item.id,
            stateJson: JSON.stringify(tripState),
            summary: makeTripSummary(item.id, tripState, { updatedAt: item.updatedAt })
          };
        })
        .filter(Boolean);
    },
    // Nothing of the user's own on this device yet
    isPlaceholder,
    applyRemoteTripList(entries) {
      mergeRemoteTripList(entries);
      // A new device: open the latest trip of this account (the first trip opens by itself)
      if (!isPlaceholder() || shareView.active || !entries.length || entries.some((x) => x.id === activeTripId)) return;
      const latest = [...entries].sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0))[0];
      switchToTrip(latest.id, { force: true, skipSaveCurrent: true });
    },
    getCustomPhotos(tripId = activeTripId) {
      return getCustomPhotosForTrip(tripId);
    },
    // A day or hero cover photo added, changed or removed on another device.
    applyRemotePhoto(dayId, dataUrl, tripId = DEFAULT_TRIP_ID) {
      const key = photoStorageKey(dayId, tripId);
      if ((customPhotos[key] || null) === (dataUrl || null)) return;
      storeCustomPhoto(dayId, dataUrl || null, tripId);
      if (tripId === activeTripId) {
        if (String(dayId) === HERO_PHOTO_KEY) renderHeroMedia();
        else if (String(activeDayId) === String(dayId)) renderDayBanner();
      }
    },
    isShareView() {
      return shareView.active;
    },
    // Follow mode: which share the viewer follows (cloud.js syncs their ticks under it).
    getFollowShareId() {
      return isFollowing() ? shareView.shareId : "";
    },
    // The viewer signed in or out while following a share.
    onFollowAuth(user) {
      followUser = user || null;
      if (!followUser) followCloudMerged = false;
      renderShareBanner();
    },
    // Their ticks for the followed share, from their account (null: nothing saved yet).
    applyFollowProgress(remote) {
      applyFollowCloudProgress(remote);
    },
    onCloudReady() {
      if (shareView.active && shareView.source === "cloud" && shareView.shareId) {
        loadCloudShareIntoView(shareView.shareId);
        renderShareBanner(); // the sign-in button needs cloud.js
      }
    },
    // Replace the whole state with one that came from the cloud.
    getScanSettings,
    applyRemoteScanSettings(settings) {
      setScanSettings(settings, { fromCloud: true });
    },
    saveBackup(stateJson, reason) {
      pushBackup(stateJson, reason);
    },
    // false: this version cannot open it, and nothing was changed.
    applyRemoteState(json) {
      if (shareView.active) return false;
      const normalized = parseTrip(json);
      if (!normalized) return false;
      state = normalized;
      if (!state.days.some((d) => d.id === activeDayId)) {
        activeDayId = state.days[0]?.id || 1;
      }
      if (closeStaleLedgerSheets()) showToast("正在編輯的項目已在其他裝置刪除");
      saveState({ skipCloud: true });
      renderAll();
      return true;
    },
    setCloudStatus(info) {
      cloudInfo = { ...info };
      renderCloudStatus();
      if (document.getElementById("shareModal")?.classList.contains("is-open")) {
        renderShareModal();
      }
    },
    toast: showToast
  };

  // ---------- Init ----------
  // The app places the scroll itself (each tab remembers its spot; trip days open at 下一站).
  // The browser's own restore-on-reload fires when loading finishes — often after web fonts
  // arrive — and would yank the page back to an old position, so it is turned off.
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";

  // During the trip, open the itinerary on today's day
  const todayTripDayId = getTodayTripDayId();
  if (todayTripDayId) activeDayId = todayTripDayId;
  initIncomingShare();
  const lastPlace = shareView.active ? null : takeRememberedPlace();
  if (lastPlace) {
    activeView = lastPlace.view;
    if (state.days.some((d) => d.id === lastPlace.day)) activeDayId = lastPlace.day;
    scrollMemory[activeView] = { y: lastPlace.y, t: Date.now() };
  }
  initTheme();
  initLedgerSelects();
  renderAll();
  loadCustomPhotos();
  setSheetKind("expense");
  switchView(activeView);
  bindEvents();
  registerServiceWorker();
  tellUnreadable();
  // The navbar's hairline and denser glass appear only once the page scrolls under it
  if (window.CSS && CSS.supports && CSS.supports("view-transition-name", "none") && document.startViewTransition) {
    document.documentElement.classList.add("has-vt");
  }
  const navbarEl = document.querySelector(".navbar");
  let navTicking = false;
  const syncNavbar = () => {
    navTicking = false;
    const y = window.scrollY;
    if (navbarEl) navbarEl.classList.toggle("is-scrolled", y > 4);
  };
  window.addEventListener(
    "scroll",
    () => {
      if (!navTicking) {
        navTicking = true;
        requestAnimationFrame(syncNavbar);
      }
    },
    { passive: true }
  );
  syncNavbar();

  // Fetch the map files in the background once the first screen is drawn
  const whenIdle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1200));
  whenIdle(() => loadMapLibs(), { timeout: 3000 });
  whenIdle(() => refreshRate(), { timeout: 3000 });
})();
