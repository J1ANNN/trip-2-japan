/* ==========================================================================
   Bring a trip in with the user's own AI: the prompt they hand to it, and the
   reader for the JSON it answers with. The format is kept simpler than the
   app's own data; app.js turns what parse() returns into a new trip.
   ========================================================================== */

window.TRIP_IMPORT = (() => {
  const MAX_SPAN_DAYS = 60;
  const STOP_CATEGORIES = { 景點: "sight", 餐飲: "food", 美食: "food", 購物: "shop", 交通: "transit", 住宿: "stay" };
  const CHECK_CATEGORIES = ["行前待辦", "證件與票券", "攝影與 3C", "衣物與日常", "購物清單"];
  const EXPENSE_CATEGORIES = ["機票住宿", "交通", "餐飲", "購物", "門票體驗", "其他"];

  const cities = () => (window.TRIP_VISUALS && window.TRIP_VISUALS.CITIES) || [];

  function buildPrompt() {
    const cityList = cities().map((c) => `${c.id}（${c.shortName}）`).join("、");
    return `請把我提供的日本旅行行程（文字、截圖、PDF 或表格都可能）整理成一個 JSON 檔，我要匯入旅行 App。

【規則】
1. 只整理我給的內容，不要自己加景點、店家、訂位或金額。沒寫的欄位填空字串 ""，金額填 0。
2. 看不出出發日期（年月日）時，先問我，不要用猜的。
3. 用繁體中文（台灣用語）；店名、站名可保留日文原文。
4. 每天的 stops 依時間排序。沒寫時間就依前後順序估一個，並在 note 寫「時間為估計」。
5. 完成後請輸出成可下載的檔案 trip.json。做不到的話，就只回覆一個 JSON 程式碼區塊，不要其他說明，也不要省略任何一天。

【JSON 格式】
{
  "title": "東京五日",
  "city": "tokyo",
  "startDate": "2027-05-12",
  "travelers": "2 人",
  "flights": {
    "outbound": { "date": "2027-05-12", "flightNo": "XX123", "from": "TPE", "fromTerminal": "1", "departTime": "09:00", "to": "NRT", "toTerminal": "2", "arriveTime": "13:15" },
    "inbound": { "date": "2027-05-16", "flightNo": "XX124", "from": "NRT", "fromTerminal": "2", "departTime": "14:15", "to": "TPE", "toTerminal": "1", "arriveTime": "16:55" }
  },
  "hotels": [
    { "name": "飯店名稱", "address": "", "phone": "", "checkInDate": "2027-05-12", "nights": 4, "checkInTime": "15:00", "checkOutTime": "10:00", "note": "" }
  ],
  "days": [
    {
      "date": "2027-05-12",
      "title": "抵達新宿",
      "area": "成田 · 新宿",
      "summary": "這天的一句話摘要",
      "stops": [
        { "time": "16:00", "title": "入住 飯店名稱", "category": "stay", "transit": "N'EX 成田機場 → 新宿", "note": "", "cost": 3250, "mapQuery": "飯店日文名 新宿" }
      ]
    }
  ],
  "checklist": [
    { "text": "買網卡", "category": "行前待辦", "due": "2027-05-01" }
  ],
  "expenses": [
    { "name": "來回機票", "category": "機票住宿", "amount": 12000, "currency": "TWD" }
  ]
}

【欄位說明】
- title：20 個字以內。
- city：主要城市，從這些代號選一個：${cityList}。都不是就填 ""。
- 日期一律 YYYY-MM-DD，時間一律 24 小時制 HH:MM。機場用三碼代號（TPE、NRT、HND、KIX…）。
- 航班只寫在 flights；days 從抵達日本後開始排，每一天都要有，沒安排的那天 stops 給 []。
- category（景點）：sight 景點、food 餐飲、shop 購物、transit 交通、stay 住宿。
- 入住那一站的 title 寫「入住 飯店名稱」，名稱和 hotels 裡的一樣。
- transit：怎麼到這一站，例如「JR 山手線 新宿 → 原宿」「步行 5 分」。
- note：地址、營業時間、訂位資訊、提醒，用 \\n 換行。
- cost：這一站每人大約花多少日圓，只填數字。
- mapQuery：在 Google Maps 找得到的名稱，用日文或英文正式名稱加上地區。
- checklist 的 category：${CHECK_CATEGORIES.join("、")}。due 沒有就填 ""。
- expenses：已經付清或已知總價的大項（機票、住宿、票券）。category：${EXPENSE_CATEGORIES.join("、")}。currency：JPY 或 TWD。

【我的行程】
`;
  }

  // ---------- Reading the answer ----------

  const text = (v, max = 200) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
  const money = (v) => {
    const n = Number(String(v ?? "").replace(/[^\d.-]/g, ""));
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  const pad = (n) => String(n).padStart(2, "0");

  function isoDate(v) {
    const m = /^\s*(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/.exec(String(v ?? ""));
    if (!m) return "";
    const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return at.getMonth() === Number(m[2]) - 1 && at.getDate() === Number(m[3]) ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` : "";
  }

  function clock(v) {
    const m = /(\d{1,2})\s*[:：]\s*(\d{2})/.exec(String(v ?? ""));
    if (!m || Number(m[2]) > 59) return "";
    return Number(m[1]) > 23 ? "23:59" : `${pad(m[1])}:${m[2]}`; // 25:30 is still that evening
  }

  const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

  // The JSON may sit in a code block, between sentences, or have small slips an AI makes
  function readJson(source) {
    const raw = String(source || "").replace(/^\uFEFF/, "");
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
    const body = fenced && fenced[1].includes("{") ? fenced[1] : raw;
    const from = body.search(/[{[]/);
    if (from < 0 || !body.includes("{")) throw new Error("這裡面找不到 JSON。請把 AI 給的整段內容貼上，或選它給的 .json 檔。");
    const cut = body.slice(from, Math.max(body.lastIndexOf("}"), body.lastIndexOf("]")) + 1);
    const start = body.indexOf("{");
    const tries = [cut, body.slice(start, body.lastIndexOf("}") + 1)];
    for (const one of tries) {
      for (const fix of [(s) => s, (s) => s.replace(/,(\s*[}\]])/g, "$1"), (s) => s.replace(/[“”]/g, '"').replace(/,(\s*[}\]])/g, "$1")]) {
        try {
          return JSON.parse(fix(one));
        } catch {
          /* try the next reading */
        }
      }
    }
    throw new Error("JSON 不完整，可能是 AI 的回覆被截斷了。請它重新輸出完整的 trip.json，再試一次。");
  }

  function readStop(s) {
    const title = text(s.title || s.name, 80);
    if (!title) return null;
    const rawCategory = text(s.category, 20);
    const category = Object.values(STOP_CATEGORIES).includes(rawCategory) ? rawCategory : STOP_CATEGORIES[rawCategory] || "sight";
    // 「入住」 is what 今晚住 and the lodging list look for
    const isCheckIn = category === "stay" && !/入住|退房|出發|行李|回|寄/.test(title);
    return {
      time: clock(s.time),
      title: isCheckIn ? `入住 ${title}` : title,
      category,
      transit: text(s.transit, 200),
      note: text(s.note, 2000),
      cost: money(s.cost),
      mapQuery: text(s.mapQuery, 200)
    };
  }

  function readDays(rawDays, startDate) {
    const dated = rawDays.map((d) => isoDate(d.date)).filter(Boolean).sort();
    const start = dated[0] || startDate;
    const days = [];
    let at = -1;
    rawDays.forEach((d) => {
      const iso = isoDate(d.date);
      at = iso ? daysBetween(start, iso) : at + 1;
      if (at >= MAX_SPAN_DAYS) throw new Error(`行程的日期從 ${start} 到 ${iso || "太後面"}，超過 ${MAX_SPAN_DAYS} 天。請 AI 檢查年份再試一次。`);
      const stops = list(d.stops).map(readStop).filter(Boolean);
      // A stop without a time stays right after the one before it
      let last = (stops.find((s) => s.time) || { time: "09:00" }).time;
      stops.forEach((s) => {
        s.time = s.time || last;
        last = s.time;
      });
      const same = days[at];
      if (same) same.stops.push(...stops);
      else days[at] = { title: text(d.title, 40), area: text(d.area, 60), summary: text(d.summary, 300), stops };
    });
    // Days the answer skipped are there, empty
    return { start, days: Array.from(days, (d) => d || { title: "", area: "", summary: "", stops: [] }) };
  }

  function readHotel(h) {
    const name = text(h.name, 60);
    if (!name) return null;
    const date = isoDate(h.checkInDate);
    const out = isoDate(h.checkOutDate);
    const nights = Math.min(MAX_SPAN_DAYS, Math.floor(Number(h.nights)) || (date && out ? daysBetween(date, out) : 0));
    return {
      name,
      address: text(h.address, 200),
      phone: text(h.phone, 30),
      note: text(h.note, 500),
      date,
      nights: Math.max(1, nights),
      checkIn: clock(h.checkInTime),
      checkOut: clock(h.checkOutTime),
      mapQuery: text(h.mapQuery, 200)
    };
  }

  function readFlight(f) {
    if (!f || typeof f !== "object") return null;
    return {
      Date: isoDate(f.date),
      FlightNo: text(f.flightNo, 8),
      FromCode: text(f.from, 3),
      FromTerm: text(f.fromTerminal, 4),
      FromTime: clock(f.departTime),
      ToCode: text(f.to, 3),
      ToTerm: text(f.toTerminal, 4),
      ToTime: clock(f.arriveTime)
    };
  }

  function findCity(raw, title) {
    const id = text(raw, 40).toLowerCase();
    return cities().find((c) => c.id === id || c.enName.toLowerCase() === id || id.includes(c.shortName)) || cities().find((c) => title.includes(c.shortName)) || null;
  }

  // → what the new trip holds. start is "" when the answer has no date at all.
  // Throws an Error whose message can be shown as it is.
  function parse(source) {
    let raw = readJson(source);
    if (Array.isArray(raw)) raw = { days: raw };
    if (raw && !raw.days && raw.trip && typeof raw.trip === "object") raw = raw.trip;
    if (raw && raw.meta && Array.isArray(raw.days)) {
      throw new Error("這是 App 匯出的備份檔。請到右上角雲朵的「備份與還原」匯入。");
    }
    const rawDays = list(raw && raw.days);
    if (!rawDays.length) throw new Error("這份 JSON 裡沒有每天的行程（days）。請確認 AI 有照提示詞的格式輸出。");

    const { start, days } = readDays(rawDays, isoDate(raw.startDate));
    const givenTitle = text(raw.title, 20);
    const flights = raw.flights && typeof raw.flights === "object" ? raw.flights : {};
    const city = findCity(raw.city, givenTitle);
    return {
      title: givenTitle || `${city ? city.shortName : "日本"} ${days.length} 日`,
      city,
      start: start || "",
      travelers: text(raw.travelers, 40),
      outbound: readFlight(flights.outbound),
      inbound: readFlight(flights.inbound),
      hotels: list(raw.hotels).map(readHotel).filter(Boolean),
      days,
      checklist: list(raw.checklist)
        .map((c) => ({
          text: text(c.text, 200),
          category: CHECK_CATEGORIES.includes(c.category) ? c.category : CHECK_CATEGORIES[0],
          due: isoDate(c.due)
        }))
        .filter((c) => c.text),
      expenses: list(raw.expenses)
        .map((x) => ({
          name: text(x.name, 60),
          category: EXPENSE_CATEGORIES.includes(x.category) ? x.category : "其他",
          amount: money(x.amount),
          currency: x.currency === "TWD" ? "TWD" : "JPY"
        }))
        .filter((x) => x.name && x.amount)
    };
  }

  return { buildPrompt, parse };
})();
