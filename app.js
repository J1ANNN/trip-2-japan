/* ==========================================================================
   Tokyo 8 Days — Interactive Application Logic
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEY = "trip2japan_state_v6";
  const THEME_KEY = "trip2japan_theme_v1";

  const CATEGORY_LABELS = {
    sight: "景點",
    food: "餐飲",
    shop: "購物",
    transit: "交通",
    stay: "住宿"
  };

  let state = loadState();
  let activeView = "overview";
  let activeDayId = 1;
  let activeCategory = "all";
  let searchQuery = "";
  let activeChecklistTab = "全部";
  let toastTimer = null;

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

  function cloneDefault() {
    return JSON.parse(JSON.stringify(window.DEFAULT_TRIP_DATA));
  }

  function hydrateCoordinates(parsed) {
    const defaultCoords = new Map();
    (window.DEFAULT_TRIP_DATA.days || []).forEach((d) => {
      (d.stops || []).forEach((s) => {
        if (typeof s.lat === "number" && typeof s.lng === "number") {
          defaultCoords.set(s.id, { lat: s.lat, lng: s.lng });
        }
      });
    });
    (parsed.days || []).forEach((d) => {
      (d.stops || []).forEach((s) => {
        if ((typeof s.lat !== "number" || typeof s.lng !== "number") && defaultCoords.has(s.id)) {
          const c = defaultCoords.get(s.id);
          s.lat = c.lat;
          s.lng = c.lng;
        }
      });
    });
    return parsed;
  }

  // Mi-HOTEL ASAKUSA address confirmed (台東区千束 1-15-5, same building as
  // LA・PACE ASAKUSA). Saved trips keep the old placeholder text and pin, so
  // copy the new defaults over — but only for fields the user hasn't edited.
  function migrateAsakusaHotel(parsed) {
    const defaults = window.DEFAULT_TRIP_DATA;
    const OLD_PIN = { lat: 35.7148, lng: 139.7932 };
    const replaceIfUnchanged = (target, source, key, oldValue) => {
      if (target && source && target[key] === oldValue) target[key] = source[key];
    };

    replaceIfUnchanged(
      parsed.meta.hotel,
      defaults.meta.hotel,
      "checkIn",
      "1/9–13 Mi-HOTEL ASAKUSA 浅草（已確認 4 晚 NT$9,735，取代 LA・PACE）· 地址待查證"
    );
    replaceIfUnchanged(parsed.meta.hotel, defaults.meta.hotel, "mapQuery", "Mi-HOTEL ASAKUSA Tokyo");

    const findStop = (data, id) => {
      for (const day of data.days || []) {
        const stop = (day.stops || []).find((s) => s.id === id);
        if (stop) return stop;
      }
      return null;
    };
    const oldStopValues = {
      "d4-6": {
        note: "1/9–1/13 連住 4 晚（已確認 NT$9,735，取代 LA・PACE）；與朋友會合改 2 人行\n待查證：確切地址、入住時間與最近車站",
        transit: "淺草站周邊",
        mapQuery: "Mi-HOTEL ASAKUSA Tokyo"
      },
      "d8-1": { mapQuery: "Asakusa Station Toei Asakusa Line" }
    };
    Object.entries(oldStopValues).forEach(([id, fields]) => {
      const stop = findStop(parsed, id);
      const fresh = findStop(defaults, id);
      if (!stop || !fresh) return;
      Object.entries(fields).forEach(([key, oldValue]) => replaceIfUnchanged(stop, fresh, key, oldValue));
      if (stop.lat === OLD_PIN.lat && stop.lng === OLD_PIN.lng) {
        stop.lat = fresh.lat;
        stop.lng = fresh.lng;
      }
    });

    const item = (parsed.checklist || []).find((c) => c.id === "c3");
    const freshItem = (defaults.checklist || []).find((c) => c.id === "c3");
    replaceIfUnchanged(item, freshItem, "text", "查證 Mi-HOTEL ASAKUSA 確切地址、入住時間與最近車站");
  }

  function loadState() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.meta && Array.isArray(parsed.days)) {
          if (parsed.meta.title === "東京八日。") {
            parsed.meta.title = "東京、八日間。";
          }
          migrateAsakusaHotel(parsed);
          return hydrateCoordinates(parsed);
        }
      }
    } catch (err) {
      console.warn("Unable to read saved trip state:", err);
    }
    return cloneDefault();
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn("Unable to persist trip state:", err);
    }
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

  function formatTwd(jpyAmount) {
    const rate = Number(state.meta.exchangeRate) || 0.215;
    const twd = Math.round((Number(jpyAmount) || 0) * rate);
    return `NT$${twd.toLocaleString("en-US")}`;
  }

  function showToast(message) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 2200);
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

  function getFixedExpensesJpy() {
    return state.expenses.reduce((sum, item) => sum + (Number(item.jpy) || 0), 0);
  }

  // ---------- Theme ----------

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    syncLeafletBasemap();
    const metaTheme = document.getElementById("themeColorMeta");
    if (metaTheme) {
      metaTheme.setAttribute("content", theme === "dark" ? "#12110f" : "#f7f4ee");
    }
    const icon = document.getElementById("themeIcon");
    if (!icon) return;
    if (theme === "dark") {
      icon.innerHTML =
        '<circle cx="12" cy="12" r="4"></circle>' +
        '<line x1="12" y1="2" x2="12" y2="4"></line>' +
        '<line x1="12" y1="20" x2="12" y2="22"></line>' +
        '<line x1="4.93" y1="4.93" x2="6.34" y2="6.34"></line>' +
        '<line x1="17.66" y1="17.66" x2="19.07" y2="19.07"></line>' +
        '<line x1="2" y1="12" x2="4" y2="12"></line>' +
        '<line x1="20" y1="12" x2="22" y2="12"></line>' +
        '<line x1="4.93" y1="19.07" x2="6.34" y2="17.66"></line>' +
        '<line x1="17.66" y1="6.34" x2="19.07" y2="4.93"></line>';
    } else {
      icon.innerHTML =
        '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") {
      applyTheme(saved);
    } else {
      applyTheme("light");
    }
  }

  // ---------- Rendering: Overview ----------

  function renderOverview() {
    const { meta } = state;
    document.getElementById("heroDateRange").textContent = meta.dateRange;
    document.getElementById("heroTitle").textContent = meta.title;
    document.getElementById("heroSubtitle").textContent = meta.subtitle;
    document.getElementById("heroTravelers").textContent = meta.travelers;

    document.getElementById("flightOutbound").textContent = meta.flight.outbound;
    document.getElementById("flightInbound").textContent = meta.flight.inbound;
    document.getElementById("flightNote").textContent = meta.flight.note;

    document.getElementById("hotelName").textContent = meta.hotel.name;
    document.getElementById("hotelAddress").textContent = meta.hotel.address;
    document.getElementById("hotelCheckIn").textContent = meta.hotel.checkIn;
    document.getElementById("hotelMapLink").href =
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        meta.hotel.mapQuery || `${meta.hotel.name} ${meta.hotel.address}`
      )}`;

    const allStops = state.days.flatMap((d) => d.stops);
    const doneStops = allStops.filter((s) => s.done).length;
    document.getElementById("metricProgress").textContent = `${doneStops} / ${allStops.length}`;

    const totalJpy = getFixedExpensesJpy() + getItineraryTotalJpy();
    document.getElementById("metricTotalSpend").innerHTML =
      `${formatJpy(totalJpy)}<span class="metric-sub">${formatTwd(totalJpy)}</span>`;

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

  function renderDayStrip() {
    const strip = document.getElementById("dayStrip");
    strip.innerHTML = state.days
      .map((day) => {
        const activeClass = day.id === activeDayId ? " is-active" : "";
        const dayLabel = day.date ? `DAY ${day.id} · ${escapeHtml(day.date)}` : `DAY ${day.id}`;
        return `
          <button
            class="day-pill${activeClass}"
            type="button"
            role="tab"
            aria-selected="${day.id === activeDayId}"
            data-day-id="${day.id}"
          >
            <span class="day-pill-num tabular">${dayLabel}</span>
            <span class="day-pill-title">${escapeHtml(day.shortTitle)}</span>
          </button>
        `;
      })
      .join("");
  }

  function renderDayBanner() {
    const day = getActiveDay();
    const banner = document.getElementById("dayBanner");
    const dayCost = day.stops.reduce((sum, s) => sum + (Number(s.cost) || 0), 0);
    const doneCount = day.stops.filter((s) => s.done).length;
    const hasPhoto = Boolean(day.photo);
    const dayLabel = day.date ? `DAY ${day.id} · ${escapeHtml(day.date)}` : `DAY ${day.id}`;
    const hl = day.highlights || {};
    const chips = [
      hl.photo ? `<span class="highlight-chip"><strong>拍照</strong> ${escapeHtml(hl.photo)}</span>` : "",
      hl.shop ? `<span class="highlight-chip"><strong>購物</strong> ${escapeHtml(hl.shop)}</span>` : "",
      hl.tip ? `<span class="highlight-chip"><strong>提醒</strong> ${escapeHtml(hl.tip)}</span>` : ""
    ].filter(Boolean);

    banner.innerHTML = `
      <div class="day-banner-inner${hasPhoto ? " has-photo" : ""}">
        <div class="day-banner-copy">
          <div>
            <div class="day-banner-meta">
              <span class="tabular">${dayLabel}</span>
              <span>·</span>
              <span>${escapeHtml(day.area)}</span>
            </div>
            <h3 class="day-banner-title">${escapeHtml(day.title)}</h3>
            <p class="day-banner-summary">${escapeHtml(day.summary)}</p>
            ${chips.length ? `<div class="day-highlights">${chips.join("")}</div>` : ""}
          </div>
          <div class="day-banner-footer">
            <div class="day-stats tabular">
              <span>已完成 <strong>${doneCount}/${day.stops.length}</strong> 個點</span>
              <span>當日預估 <strong>${formatJpy(dayCost)}</strong>（${formatTwd(dayCost)}）</span>
            </div>
          </div>
        </div>
        ${
          hasPhoto
            ? `<div class="day-banner-photo"><img src="${escapeHtml(day.photo)}" alt="${escapeHtml(day.title)}" loading="eager" />${
                day.photoCaption
                  ? `<span class="day-banner-photo-caption">${escapeHtml(day.photoCaption)}</span>`
                  : ""
              }</div>`
            : ""
        }
      </div>
    `;
  }

  function renderStopNotesHtml(note) {
    if (!note) return "";
    const lines = String(note)
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!lines.length) return "";
    return `<ul class="stop-bullets">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`;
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

  function renderTimeline() {
    const list = document.getElementById("timelineList");
    const filtered = getFilteredStops();

    if (!filtered.length) {
      list.innerHTML = `<div class="empty-state">找不到符合條件的行程，你可以切換分類或新增景點。</div>`;
      renderDayMap([]);
      return;
    }

    if (!filtered.some((s) => s.id === selectedStopId)) {
      const firstPlotted = filtered.find((s) => typeof s.lat === "number" && typeof s.lng === "number");
      selectedStopId = (firstPlotted || filtered[0]).id;
    }

    list.innerHTML = filtered
      .map((stop, idx) => {
        const catLabel = CATEGORY_LABELS[stop.category] || "景點";
        const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          stop.mapQuery || stop.title + " Tokyo"
        )}`;
        const costText =
          Number(stop.cost) > 0
            ? `<span class="tabular">預估 ${formatJpy(stop.cost)} · ${formatTwd(stop.cost)}</span>`
            : "";
        const isSelected = stop.id === selectedStopId;

        return `
          <article class="timeline-item${stop.done ? " is-done" : ""}${isSelected ? " is-selected" : ""}" data-stop-id="${escapeHtml(stop.id)}">
            <button
              class="check-circle${stop.done ? " is-checked" : ""}"
              type="button"
              data-action="toggle-stop"
              data-stop-id="${escapeHtml(stop.id)}"
              aria-label="${stop.done ? "取消完成" : "標記完成"} ${escapeHtml(stop.title)}"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            </button>

            <time class="stop-time tabular">${escapeHtml(stop.time)}</time>

            <div class="stop-body">
              <div class="stop-head">
                <span class="stop-pin-badge" title="地圖編號 ${idx + 1}">${idx + 1}</span>
                <h4 class="stop-title">${escapeHtml(stop.title)}</h4>
                <span class="tag" data-cat="${escapeHtml(stop.category)}">${catLabel}</span>
              </div>
              ${renderStopNotesHtml(stop.note)}
              <div class="stop-meta">
                ${stop.transit ? `<span>${escapeHtml(stop.transit)}</span>` : ""}
                ${costText}
                <a class="stop-map-link" href="${mapUrl}" target="_blank" rel="noopener noreferrer">
                  Google Maps ↗
                </a>
              </div>
            </div>

            <div class="stop-actions">
              <button
                class="icon-btn"
                type="button"
                data-action="edit-stop"
                data-stop-id="${escapeHtml(stop.id)}"
                aria-label="編輯行程"
                title="編輯"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 20h9"></path>
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                </svg>
              </button>
              <button
                class="icon-btn"
                type="button"
                data-action="delete-stop"
                data-stop-id="${escapeHtml(stop.id)}"
                aria-label="刪除行程"
                title="刪除"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                  <path d="M10 11v6"></path>
                  <path d="M14 11v6"></path>
                </svg>
              </button>
            </div>
          </article>
        `;
      })
      .join("");

    renderDayMap(filtered);
  }

  // ---------- Rendering: Daily Interactive Map & Virtual Route Map ----------

  function buildDayRouteUrl(plottedStops) {
    const distinct = [];
    plottedStops.forEach((item) => {
      const key = `${item.stop.lat.toFixed(4)},${item.stop.lng.toFixed(4)}`;
      if (!distinct.length || distinct[distinct.length - 1].key !== key) {
        distinct.push({ key, lat: item.stop.lat, lng: item.stop.lng });
      }
    });
    if (!distinct.length) {
      return "https://www.google.com/maps/search/?api=1&query=Tokyo+Japan";
    }
    if (distinct.length === 1) {
      return `https://www.google.com/maps/search/?api=1&query=${distinct[0].lat},${distinct[0].lng}`;
    }
    const origin = `${distinct[0].lat},${distinct[0].lng}`;
    const destination = `${distinct[distinct.length - 1].lat},${distinct[distinct.length - 1].lng}`;
    const waypoints = distinct
      .slice(1, -1)
      .map((p) => `${p.lat},${p.lng}`)
      .join("|");
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}${waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : ""}&travelmode=transit`;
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
    const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      stop.mapQuery || stop.title + " Tokyo"
    )}`;
    focusEl.innerHTML = `
      <div class="day-map-focus-info">
        <div class="day-map-focus-title">#${num} ${escapeHtml(stop.time)} · ${escapeHtml(stop.title)}</div>
        <div class="day-map-focus-sub">${escapeHtml(stop.transit || "點擊地圖標記或左側行程可切換焦點")}</div>
      </div>
      <a class="day-map-focus-link" href="${mapUrl}" target="_blank" rel="noopener noreferrer">導航 ↗</a>
    `;
  }

  function renderVirtualMap(plottedStops) {
    const container = document.getElementById("dayVirtualMap");
    if (!container) return;

    if (!plottedStops.length) {
      container.innerHTML = `<div class="vmap-empty">此篩選條件下無座標點可顯示</div>`;
      return;
    }

    const W = 380;
    const H = 300;
    const padX = 54;
    const padY = 48;

    const lats = plottedStops.map((p) => p.stop.lat);
    const lngs = plottedStops.map((p) => p.stop.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const spanLat = Math.max(maxLat - minLat, 0.006);
    const spanLng = Math.max(maxLng - minLng, 0.006);

    const points = plottedStops.map((item, i) => {
      let x =
        plottedStops.length === 1
          ? W / 2
          : padX + ((item.stop.lng - minLng) / spanLng) * (W - padX * 2);
      let y =
        plottedStops.length === 1
          ? H / 2
          : H - padY - ((item.stop.lat - minLat) / spanLat) * (H - padY * 2);

      // Gentle radial spread if two stops sit very close together on the schematic
      for (let j = 0; j < i; j++) {
        const dx = x - plottedStops[j]._vx;
        const dy = y - plottedStops[j]._vy;
        if (Math.hypot(dx, dy) < 28) {
          const angle = ((i % 6) * Math.PI) / 3 + 0.4;
          x = Math.min(W - 34, Math.max(34, x + Math.cos(angle) * 28));
          y = Math.min(H - 30, Math.max(30, y + Math.sin(angle) * 24));
        }
      }
      item._vx = x;
      item._vy = y;
      return { ...item, x, y };
    });

    const pathD = points
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");

    const gridLines = [60, 120, 180, 240]
      .map((y) => `<line x1="16" y1="${y}" x2="${W - 16}" y2="${y}" stroke="currentColor" stroke-opacity="0.06" stroke-width="1" />`)
      .join("") +
      [76, 152, 228, 304]
        .map((x) => `<line x1="${x}" y1="16" x2="${x}" y2="${H - 16}" stroke="currentColor" stroke-opacity="0.06" stroke-width="1" />`)
        .join("");

    const nodesHtml = points
      .map((p) => {
        const isSel = p.stop.id === selectedStopId;
        const label = p.stop.title.length > 9 ? p.stop.title.slice(0, 9) + "…" : p.stop.title;
        const labelY = p.y < 52 ? p.y + 24 : p.y - 18;
        const anchor = p.x < 80 ? "start" : p.x > W - 80 ? "end" : "middle";
        const labelX = anchor === "start" ? p.x - 6 : anchor === "end" ? p.x + 6 : p.x;
        return `
          <g class="vmap-node" data-stop-id="${escapeHtml(p.stop.id)}" role="button" tabindex="0" aria-label="${escapeHtml(p.stop.title)}">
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
            <text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${anchor}" class="vmap-label">${escapeHtml(label)}</text>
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

    const dayKey = `${activeDayId}|${activeCategory}|${searchQuery}|${plottedStops.length}`;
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
    const day = getActiveDay();
    const titleEl = document.getElementById("dayMapTitle");
    const routeBtn = document.getElementById("dayRouteGmapsBtn");
    const leafletEl = document.getElementById("dayLeafletMap");
    const virtualEl = document.getElementById("dayVirtualMap");
    if (!leafletEl || !virtualEl) return;

    const plottedStops = [];
    filteredStops.forEach((stop, idx) => {
      if (typeof stop.lat === "number" && typeof stop.lng === "number") {
        plottedStops.push({ stop, num: idx + 1 });
      }
    });

    if (titleEl) {
      titleEl.textContent = `Day ${day.id} · ${day.shortTitle}（${plottedStops.length} 處）`;
    }
    if (routeBtn) {
      routeBtn.href = buildDayRouteUrl(plottedStops);
    }

    renderDayMapFocus(filteredStops);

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

    document.querySelectorAll("#timelineList .timeline-item").forEach((el) => {
      el.classList.toggle("is-selected", el.dataset.stopId === stopId);
    });

    renderDayMap(filtered, { refit: false });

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

  function syncConverterFromJpy() {
    const jpyInput = document.getElementById("jpyInput");
    const twdInput = document.getElementById("twdInput");
    const taxFree = document.getElementById("taxFreeToggle").checked;
    const rate = Number(state.meta.exchangeRate) || 0.215;

    const rawJpy = Number(jpyInput.value) || 0;
    const effectiveJpy = taxFree ? rawJpy / 1.1 : rawJpy;
    const twd = Math.round(effectiveJpy * rate);

    twdInput.value = twd;
    document.getElementById("taxStatusLabel").textContent = taxFree ? "含稅輸入（已扣 10% 稅）" : "含稅原價";
    document.getElementById("effectiveJpyHint").textContent = taxFree
      ? `退稅後約 ${formatJpy(effectiveJpy)}`
      : "";
  }

  function syncConverterFromTwd() {
    const jpyInput = document.getElementById("jpyInput");
    const twdInput = document.getElementById("twdInput");
    const taxFree = document.getElementById("taxFreeToggle").checked;
    const rate = Number(state.meta.exchangeRate) || 0.215;

    const twd = Number(twdInput.value) || 0;
    const baseJpy = rate > 0 ? twd / rate : 0;
    const displayJpy = Math.round(taxFree ? baseJpy * 1.1 : baseJpy);

    jpyInput.value = displayJpy;
    document.getElementById("effectiveJpyHint").textContent = taxFree
      ? `退稅後約 ${formatJpy(baseJpy)}`
      : "";
  }

  function renderBudget() {
    const itineraryJpy = getItineraryTotalJpy();
    const fixedJpy = getFixedExpensesJpy();
    const grandTotalJpy = fixedJpy + itineraryJpy;
    const cap = Number(state.meta.budgetCapJpy) || 230000;
    const ratio = Math.min(100, Math.round((grandTotalJpy / cap) * 100));

    document.getElementById("exchangeRateInput").value = state.meta.exchangeRate;
    document.getElementById("budgetTotalJpy").textContent = formatJpy(grandTotalJpy);
    document.getElementById("budgetCapText").textContent = `上限 ${formatJpy(cap)}`;
    document.getElementById("budgetTotalTwd").textContent = `約 ${formatTwd(grandTotalJpy)}（固定支出 ${formatJpy(fixedJpy)} ＋ 行程預估 ${formatJpy(itineraryJpy)}）`;

    const bar = document.getElementById("budgetProgressBar");
    bar.style.width = `${ratio}%`;
    bar.classList.toggle("is-over", grandTotalJpy > cap);

    const list = document.getElementById("expenseList");
    const itineraryRow = `
      <div class="expense-row">
        <div class="expense-info">
          <span class="expense-name">8 日行程景點與餐飲預估</span>
          <span class="expense-cat">自動加總每日時間軸</span>
        </div>
        <div class="expense-right">
          <div class="expense-amount tabular">
            <span class="expense-jpy">${formatJpy(itineraryJpy)}</span>
            <span class="expense-twd">${formatTwd(itineraryJpy)}</span>
          </div>
        </div>
      </div>
    `;

    const customRows = state.expenses
      .map(
        (exp) => `
        <div class="expense-row">
          <div class="expense-info">
            <span class="expense-name">${escapeHtml(exp.name)}</span>
            <span class="expense-cat">${escapeHtml(exp.category)}</span>
          </div>
          <div class="expense-right">
            <div class="expense-amount tabular">
              <span class="expense-jpy">${formatJpy(exp.jpy)}</span>
              <span class="expense-twd">${formatTwd(exp.jpy)}</span>
            </div>
            <button
              class="icon-btn"
              type="button"
              data-action="delete-expense"
              data-expense-id="${escapeHtml(exp.id)}"
              aria-label="刪除支出"
              title="刪除"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
        </div>
      `
      )
      .join("");

    list.innerHTML = itineraryRow + customRows;
  }

  // ---------- Rendering: Checklist ----------

  function renderChecklist() {
    const grid = document.getElementById("checklistGrid");
    const items =
      activeChecklistTab === "全部"
        ? state.checklist
        : state.checklist.filter((c) => c.category === activeChecklistTab);

    const totalDone = state.checklist.filter((c) => c.done).length;
    document.getElementById("checklistProgressText").textContent =
      `已完成 ${totalDone} / ${state.checklist.length} 項`;

    if (!items.length) {
      grid.innerHTML = `<p style="color: var(--text-secondary); font-size: 14px; padding: 12px 0;">此分類尚無項目。</p>`;
      return;
    }

    grid.innerHTML = items
      .map(
        (item) => `
        <div class="check-row${item.done ? " is-checked" : ""}">
          <div class="check-row-left" data-action="toggle-check" data-check-id="${escapeHtml(item.id)}">
            <button
              class="check-circle${item.done ? " is-checked" : ""}"
              type="button"
              aria-label="切換 ${escapeHtml(item.text)}"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            </button>
            <span class="check-row-text">${escapeHtml(item.text)}</span>
          </div>
          <button
            class="icon-btn"
            type="button"
            data-action="delete-check"
            data-check-id="${escapeHtml(item.id)}"
            aria-label="刪除清單項目"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      `
      )
      .join("");
  }

  // ---------- Rendering: Phrases ----------

  function renderPhrases() {
    const container = document.getElementById("phraseList");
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

  function switchView(viewId) {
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
    window.scrollTo({ top: 0, behavior: "instant" });
    if (viewId === "itinerary") {
      requestAnimationFrame(() => {
        if (leafletMap && mapMode === "real") {
          leafletMap.invalidateSize();
          renderDayMap(getFilteredStops(), { refit: true });
        } else {
          renderDayMap(getFilteredStops(), { refit: true });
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

  function renderAll() {
    renderOverview();
    renderDayStrip();
    renderDayBanner();
    renderTimeline();
    renderBudget();
    syncConverterFromJpy();
    renderChecklist();
    renderPhrases();
  }

  // ---------- Modals ----------

  function openModal(id) {
    document.getElementById(id).classList.add("is-open");
    document.body.style.overflow = "hidden";
  }

  function closeModal(id) {
    document.getElementById(id).classList.remove("is-open");
    document.body.style.overflow = "";
  }

  function goToDay(dayId) {
    activeDayId = dayId;
    renderDayStrip();
    renderDayBanner();
    renderTimeline();
    switchView("itinerary");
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

    document.getElementById("dayPreviewGoBtn").dataset.dayId = String(day.id);
    openModal("dayPreviewModal");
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

  function openAddStopModal() {
    document.getElementById("stopModalTitle").textContent = "新增行程景點";
    document.getElementById("stopEditId").value = "";
    populateDaySelect(activeDayId);
    document.getElementById("stopTimeInput").value = "10:00";
    document.getElementById("stopTitleInput").value = "";
    document.getElementById("stopCategorySelect").value = "sight";
    document.getElementById("stopCostInput").value = "0";
    document.getElementById("stopTransitInput").value = "";
    document.getElementById("stopNoteInput").value = "";
    openModal("stopModal");
  }

  function openEditStopModal(stopId) {
    const day = getActiveDay();
    const stop = day.stops.find((s) => s.id === stopId);
    if (!stop) return;
    document.getElementById("stopModalTitle").textContent = "編輯行程景點";
    document.getElementById("stopEditId").value = stop.id;
    populateDaySelect(day.id);
    document.getElementById("stopTimeInput").value = stop.time || "10:00";
    document.getElementById("stopTitleInput").value = stop.title || "";
    document.getElementById("stopCategorySelect").value = stop.category || "sight";
    document.getElementById("stopCostInput").value = stop.cost || 0;
    document.getElementById("stopTransitInput").value = stop.transit || "";
    document.getElementById("stopNoteInput").value = stop.note || "";
    openModal("stopModal");
  }

  function openLogisticsModal() {
    const { meta } = state;
    document.getElementById("metaDateRange").value = meta.dateRange;
    document.getElementById("metaTravelers").value = meta.travelers;
    document.getElementById("metaFlightOutbound").value = meta.flight.outbound;
    document.getElementById("metaFlightInbound").value = meta.flight.inbound;
    document.getElementById("metaFlightNote").value = meta.flight.note;
    document.getElementById("metaHotelName").value = meta.hotel.name;
    document.getElementById("metaHotelAddress").value = meta.hotel.address;
    document.getElementById("metaHotelCheckIn").value = meta.hotel.checkIn;
    openModal("logisticsModal");
  }

  // ---------- Event Binding ----------

  function bindEvents() {
    // Independent View Switching (Desktop Navbar, Mobile Tab Bar & Quick Shortcuts)
    document.querySelectorAll(".nav-link[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    const mobileTabbar = document.getElementById("mobileTabbar");
    if (mobileTabbar) {
      mobileTabbar.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-tab]");
        if (!btn) return;
        switchView(btn.dataset.tab);
      });
    }

    document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.jumpTab));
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
        switchView("overview");
      });
    }

    // Theme Toggle
    document.getElementById("themeToggleBtn").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
      const next = current === "dark" ? "light" : "dark";
      localStorage.setItem(THEME_KEY, next);
      applyTheme(next);
      showToast(next === "dark" ? "已切換為深色外觀" : "已切換為淺色外觀");
    });

    // Day Strip Selection
    document.getElementById("dayStrip").addEventListener("click", (e) => {
      const pill = e.target.closest(".day-pill");
      if (!pill) return;
      activeDayId = Number(pill.dataset.dayId);
      renderDayStrip();
      renderDayBanner();
      renderTimeline();
      const activeEl = document.querySelector(`#dayStrip .day-pill[data-day-id="${activeDayId}"]`);
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      }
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
    });

    // Search Stops
    document.getElementById("stopSearchInput").addEventListener("input", (e) => {
      searchQuery = e.target.value;
      renderTimeline();
    });

    // Timeline Actions (Toggle, Edit, Delete, and Select on Map)
    document.getElementById("timelineList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (btn) {
        const action = btn.dataset.action;
        const stopId = btn.dataset.stopId;
        const day = getActiveDay();

        if (action === "toggle-stop") {
          const stop = day.stops.find((s) => s.id === stopId);
          if (stop) {
            stop.done = !stop.done;
            saveState();
            renderOverview();
            renderDayBanner();
            renderTimeline();
          }
        } else if (action === "edit-stop") {
          openEditStopModal(stopId);
        } else if (action === "delete-stop") {
          day.stops = day.stops.filter((s) => s.id !== stopId);
          saveState();
          renderOverview();
          renderDayBanner();
          renderTimeline();
          renderBudget();
          showToast("已移除該行程");
        }
        return;
      }

      if (e.target.closest("a, button, input")) return;
      const item = e.target.closest(".timeline-item[data-stop-id]");
      if (item) {
        selectStop(item.dataset.stopId, { panMap: true, scrollToTimeline: false });
      }
    });

    // Map Mode Toggle (Real Leaflet Map vs Virtual Schematic Route Map)
    const mapPanel = document.getElementById("dayMapPanel");
    if (mapPanel) {
      mapPanel.addEventListener("click", (e) => {
        const modeBtn = e.target.closest(".map-mode-btn[data-map-mode]");
        if (modeBtn) {
          const nextMode = modeBtn.dataset.mapMode;
          if (nextMode === "real" && typeof window.L === "undefined") {
            showToast("離線模式或地圖元件尚未載入，已維持虛擬路線圖");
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
    document.getElementById("openAddStopNavBtn").addEventListener("click", openAddStopModal);
    document.getElementById("addStopSectionBtn").addEventListener("click", openAddStopModal);

    // Save Stop Form
    document.getElementById("stopForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const editId = document.getElementById("stopEditId").value;
      const targetDayId = Number(document.getElementById("stopDaySelect").value);
      const stopData = {
        id: editId || makeId("stop"),
        time: document.getElementById("stopTimeInput").value || "10:00",
        title: document.getElementById("stopTitleInput").value.trim(),
        category: document.getElementById("stopCategorySelect").value,
        cost: Math.max(0, Number(document.getElementById("stopCostInput").value) || 0),
        transit: document.getElementById("stopTransitInput").value.trim(),
        note: document.getElementById("stopNoteInput").value.trim(),
        mapQuery: `${document.getElementById("stopTitleInput").value.trim()} Tokyo`,
        done: false
      };

      if (!stopData.title) return;

      if (editId) {
        let wasDone = false;
        state.days.forEach((d) => {
          const existing = d.stops.find((s) => s.id === editId);
          if (existing) {
            wasDone = existing.done;
            d.stops = d.stops.filter((s) => s.id !== editId);
          }
        });
        stopData.done = wasDone;
      }

      const targetDay = state.days.find((d) => d.id === targetDayId) || state.days[0];
      targetDay.stops.push(stopData);
      activeDayId = targetDay.id;

      saveState();
      closeModal("stopModal");
      renderAll();
      switchView("itinerary");
      showToast(editId ? "已更新行程" : `已新增至 Day ${targetDay.id}`);
    });

    // Logistics Modal
    document.getElementById("editLogisticsBtn").addEventListener("click", openLogisticsModal);
    document.getElementById("logisticsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      state.meta.dateRange = document.getElementById("metaDateRange").value.trim();
      state.meta.travelers = document.getElementById("metaTravelers").value.trim();
      state.meta.flight.outbound = document.getElementById("metaFlightOutbound").value.trim();
      state.meta.flight.inbound = document.getElementById("metaFlightInbound").value.trim();
      state.meta.flight.note = document.getElementById("metaFlightNote").value.trim();
      state.meta.hotel.name = document.getElementById("metaHotelName").value.trim();
      state.meta.hotel.address = document.getElementById("metaHotelAddress").value.trim();
      state.meta.hotel.checkIn = document.getElementById("metaHotelCheckIn").value.trim();

      saveState();
      closeModal("logisticsModal");
      renderOverview();
      showToast("已更新旅程資訊");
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
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.querySelectorAll(".modal-backdrop.is-open").forEach((m) => closeModal(m.id));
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

    document.getElementById("exchangeRateInput").addEventListener("change", (e) => {
      const val = parseFloat(e.target.value);
      if (val > 0) {
        state.meta.exchangeRate = val;
        saveState();
        syncConverterFromJpy();
        renderOverview();
        renderDayBanner();
        renderTimeline();
        renderBudget();
        showToast(`匯率已更新為 ${val}`);
      }
    });

    // Budget Events
    document.getElementById("editBudgetCapBtn").addEventListener("click", () => {
      const next = prompt("請輸入新的總預算上限（日圓 ¥）：", String(state.meta.budgetCapJpy));
      if (next === null) return;
      const num = parseInt(next, 10);
      if (!Number.isNaN(num) && num > 0) {
        state.meta.budgetCapJpy = num;
        saveState();
        renderBudget();
        showToast("已更新預算上限");
      }
    });

    document.getElementById("addExpenseForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const nameEl = document.getElementById("expenseNameInput");
      const catEl = document.getElementById("expenseCategoryInput");
      const jpyEl = document.getElementById("expenseJpyInput");
      const name = nameEl.value.trim();
      const jpy = Number(jpyEl.value);
      if (!name || !(jpy > 0)) return;

      state.expenses.push({
        id: makeId("exp"),
        name,
        category: catEl.value,
        jpy: Math.round(jpy)
      });
      nameEl.value = "";
      jpyEl.value = "";
      saveState();
      renderOverview();
      renderBudget();
      showToast("已加入支出項目");
    });

    document.getElementById("expenseList").addEventListener("click", (e) => {
      const btn = e.target.closest('[data-action="delete-expense"]');
      if (!btn) return;
      const id = btn.dataset.expenseId;
      state.expenses = state.expenses.filter((item) => item.id !== id);
      saveState();
      renderOverview();
      renderBudget();
      showToast("已刪除支出項目");
    });

    // Checklist Events
    document.getElementById("checklistTabs").addEventListener("click", (e) => {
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

      if (action === "toggle-check") {
        const item = state.checklist.find((c) => c.id === id);
        if (item) {
          item.done = !item.done;
          saveState();
          renderOverview();
          renderChecklist();
        }
      } else if (action === "delete-check") {
        state.checklist = state.checklist.filter((c) => c.id !== id);
        saveState();
        renderOverview();
        renderChecklist();
        showToast("已移除清單項目");
      }
    });

    document.getElementById("addChecklistForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("checklistTextInput");
      const cat = document.getElementById("checklistCategoryInput").value;
      const text = input.value.trim();
      if (!text) return;

      state.checklist.push({
        id: makeId("chk"),
        category: cat,
        text,
        done: false
      });
      input.value = "";
      saveState();
      renderOverview();
      renderChecklist();
      showToast("已新增至清單");
    });

    // Phrase Show-to-Staff Modal & Copy
    document.getElementById("phraseList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-phrase-index]");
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

    // Export / Import / Reset
    document.getElementById("exportJsonBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "tokyo-8-days-backup.json";
      a.click();
      URL.revokeObjectURL(url);
      showToast("已匯出旅程備份檔");
    });

    document.getElementById("importJsonBtn").addEventListener("click", () => {
      document.getElementById("importFileInput").click();
    });

    document.getElementById("importFileInput").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (parsed && parsed.meta && Array.isArray(parsed.days)) {
            state = parsed;
            activeDayId = state.days[0]?.id || 1;
            saveState();
            renderAll();
            showToast("已成功匯入旅程備份");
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

    document.getElementById("resetDataBtn").addEventListener("click", () => {
      if (!confirm("確定要重設為預設的東京 8 日行程嗎？這會覆蓋目前的自訂修改。")) {
        return;
      }
      state = cloneDefault();
      activeDayId = 1;
      saveState();
      renderAll();
      showToast("已重設為預設行程");
    });

  }

  // ---------- Offline PWA Registration ----------

  function registerServiceWorker() {
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  // ---------- Init ----------
  initTheme();
  renderAll();
  switchView(activeView);
  bindEvents();
  registerServiceWorker();
})();
