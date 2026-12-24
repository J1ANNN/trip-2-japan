// A made-up trip for the checks: nobody's real plans, hotels or flights.
const stop = (id, time, category, title, { transit = "", note = "", cost = 0, mapQuery = title, lat = 35.68, lng = 139.76 } = {}) => ({
  id, time, title, category, note, transit, cost, mapQuery, lat, lng, done: false
});
const day = (id, date, shortTitle, stops) => ({ id, date, shortTitle, title: shortTitle, area: "", summary: "", highlights: {}, photo: "", stops });
const hotel = (id, when, nights, name, stopId) => ({
  id, when, nights, name, stopId, address: "", note: "", phone: "", mapQuery: `${name} Japan`, checkIn: "15:00", checkOut: "10:00"
});
const [SHINJUKU, LAKE, ASAKUSA] = ["新宿範例旅館", "湖畔範例民宿", "淺草範例飯店"];
const at = (name) => ({ mapQuery: `${name} Japan` });

module.exports = {
  meta: {
    title: "東京八日。",
    city: "tokyo",
    landmark: "tokyo-tower",
    subtitle: "",
    dateRange: "2027 / 05 / 12 (三) — 05 / 19 (三)",
    travelers: "兩人行",
    exchangeRate: 0.209,
    budgetCapJpy: 200000,
    hideHeroPhoto: true,
    checklistDesc: "範例清單",
    transitLinesAdded: true,
    flight: { outbound: "5/12 BR198 · TPE T2 08:50 → NRT T1 13:15", inbound: "5/19 BR197 · NRT T1 14:15 → TPE T2 16:55", note: "" },
    hotels: [
      hotel("h1", "5/12–5/14", 2, SHINJUKU, "s1-2"),
      hotel("h2", "5/14–5/15", 1, LAKE, "s3-3"),
      hotel("h3", "5/15–5/19", 4, ASAKUSA, "s4-4")
    ]
  },
  days: [
    day(1, "5/12 (三)", "抵達", [
      stop("s1-1", "13:15", "transit", "抵達成田機場", { transit: "N'EX 成田機場 T1 → 新宿", cost: 3250 }),
      stop("s1-2", "16:00", "stay", `入住 ${SHINJUKU}`, { ...at(SHINJUKU), note: "櫃台在二樓" }),
      stop("s1-3", "19:00", "food", "晚餐", { transit: "步行 5 分", cost: 2000 })
    ]),
    day(2, "5/13 (四)", "市區", [
      stop("s2-1", "09:00", "stay", `從${SHINJUKU}出發`, { ...at(SHINJUKU), transit: "步行至新宿站" }),
      stop("s2-2", "10:00", "sight", "公園散步", { transit: "JR 山手線 新宿 → 原宿", cost: 500 })
    ]),
    day(3, "5/14 (五)", "湖邊", [
      stop("s3-1", "08:00", "transit", "搭高速巴士", { transit: "高速巴士 Busta 新宿 → 河口湖站", cost: 2200 }),
      stop("s3-2", "10:30", "sight", "湖邊散步", { transit: "步行 10 分", cost: 1000 }),
      stop("s3-3", "17:00", "stay", `入住 ${LAKE}`, at(LAKE))
    ]),
    day(4, "5/15 (六)", "回市區", [
      stop("s4-1", "09:00", "stay", `從${LAKE}出發`, { ...at(LAKE), transit: "步行至車站約 15 分" }),
      stop("s4-2", "14:30", "transit", "直達巴士回市區", {
        transit: "直達巴士 河口湖站 → 秋葉原", cost: 2200, note: "帶車票\n時刻表：https://bus.example.com/timetable"
      }),
      stop("s4-3", "17:00", "transit", "轉地鐵", { transit: "TX 筑波快線 秋葉原 → 淺草", cost: 210 }),
      stop("s4-4", "18:00", "stay", `入住 ${ASAKUSA}`, at(ASAKUSA))
    ]),
    day(5, "5/16 (日)", "淺草", [stop("s5-1", "10:00", "sight", "老街", { cost: 1000 })]),
    day(6, "5/17 (一)", "美術館", [
      stop("s6-1", "10:00", "sight", "美術館", { note: "5/17 的預約票", cost: 1800 }),
      stop("s6-2", "15:00", "shop", "書店")
    ]),
    day(7, "5/18 (二)", "海邊", [stop("s7-1", "11:00", "sight", "海邊散步", { cost: 500 })]),
    day(8, "5/19 (三)", "回程", [stop("s8-1", "10:30", "transit", "往機場", { transit: "都營淺草線直達 淺草 → 成田機場 T1", cost: 1380 })])
  ],
  expenses: [{ id: "x1", name: "機票", category: "機票住宿", jpy: 50000, rate: 0.209 }],
  checklist: [
    { id: "c1", category: "行前待辦", text: "搶美術館的票", due: "2027-05-02", dueTime: "23:00", done: false },
    { id: "c2", category: "行前待辦", text: "換日幣", done: false },
    { id: "c3", category: "證件與票券", text: "護照", done: true },
    { id: "c4", category: "冬日衣物與日常", text: "雨具", done: false }
  ],
  ledger: { members: [{ id: "m1", name: "我" }, { id: "m2", name: "旅伴 A" }], entries: [] }
};
