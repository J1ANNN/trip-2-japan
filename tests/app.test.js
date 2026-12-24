const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { start, stop, openApp, deploy } = require("./helpers");

before(start);
after(stop);

const opts = { concurrency: 4 };

test("主要流程", opts, async (group) => {
  const check = (name, run) =>
    group.test(name, async (t) => {
      const opened = [];
      await run(async (o) => {
        const page = await openApp(t, o);
        opened.push(page);
        return page;
      });
      opened.forEach((page) => assert.deepEqual(page.problems, []));
    });

  await Promise.all([
    check("五個分頁都打得開", async (open) => {
      const page = await open();
      for (const name of ["overview", "itinerary", "budget", "checklist", "essentials"]) {
        await page.tab(name);
        await page.locator(`main > section#${name}.is-active-view`).waitFor();
      }
    }),

    check("記帳：新增、修改、刪除後復原", async (open) => {
      const page = await open();
      await page.tab("budget");
      await page.click("#ledgerFab");
      await page.fill('#ledgerForm [name="title"]', "拉麵");
      for (const key of ["1", "2", "00"]) await page.click(`#ledgerSheet [data-key="${key}"]`);
      await page.click("#ledgerSubmitBtn");
      let [entry] = (await page.state()).ledger.entries;
      assert.equal(entry.title, "拉麵");
      assert.equal(entry.jpy, 1200);
      assert.equal(entry.rate, 0.2049);

      await page.locator("#budget").getByText("拉麵").first().click();
      await page.fill('#ledgerForm [name="title"]', "一蘭拉麵");
      await page.click("#ledgerSubmitBtn");
      [entry] = (await page.state()).ledger.entries;
      assert.equal(entry.title, "一蘭拉麵");

      await page.locator("#budget").getByText("一蘭拉麵").first().click();
      await page.click("#ledgerSheetDelete");
      assert.equal((await page.state()).ledger.entries.length, 0);
      await page.click(".toast-action");
      assert.deepEqual((await page.state()).ledger.entries, [entry]);
    }),

    check("景點：填三欄新增、修改、刪除後復原", async (open) => {
      const page = await open();
      await page.tab("itinerary");
      await page.click("#navAddBtn");
      assert.equal(await page.isVisible("#stopNoteInput"), false);
      const last = (await page.state()).days[0].stops.map((s) => s.time).sort().at(-1);
      assert.ok((await page.inputValue("#stopTimeInput")) > last, "時間接在最後一站之後");
      await page.fill("#stopTitleInput", "深夜咖啡");
      await page.click('#stopModal button[type="submit"]');
      let stop = (await page.state()).days[0].stops.at(-1);
      assert.equal(stop.title, "深夜咖啡");

      await page.longPress(`.timeline-item[data-stop-id="${stop.id}"] .stop-title`);
      await page.fill("#stopNoteInput", "只收現金");
      await page.click('#stopModal button[type="submit"]');
      assert.equal((await page.state()).days[0].stops.find((s) => s.id === stop.id).note, "只收現金");

      const order = (await page.state()).days[0].stops.map((s) => s.id);
      await page.longPress(`.timeline-item[data-stop-id="${stop.id}"] .stop-title`);
      await page.click("#stopDeleteBtn");
      assert.equal((await page.state()).days[0].stops.some((s) => s.id === stop.id), false);
      await page.click(".toast-action");
      assert.deepEqual((await page.state()).days[0].stops.map((s) => s.id), order);
    }),

    check("整天對調：內容交換，日期留在原位", async (open) => {
      const page = await open();
      const before = (await page.state()).days;
      await page.tab("itinerary");
      await page.locator("#dayStrip .day-pill").nth(5).click();
      await page.longPress("#dayBanner .day-banner-title");
      assert.equal(await page.innerText("#dayMoveNextBtn"), "和 1/12 對調 →");
      await page.click("#dayMoveNextBtn");
      const { days, meta } = await page.state();
      assert.deepEqual(days.map((d) => d.date), before.map((d) => d.date));
      assert.deepEqual(days.map((d) => d.id), before.map((d) => d.id));
      assert.equal(days[5].title, before[6].title);
      assert.deepEqual(days[6].stops, before[5].stops);
      assert.match(await page.toast(), /已把 1\/11 和 1\/12 對調/);

      // 再對調一次就回到原樣
      await page.click("#dayMovePrevBtn");
      assert.deepEqual((await page.state()).days, before);

      // 住宿日期跟著「入住」那一站：1/8 的河口湖和 1/9 的淺草互換
      await page.click('[data-close-modal="dayModal"] >> visible=true');
      await page.locator("#dayStrip .day-pill").nth(2).click();
      await page.longPress("#dayBanner .day-banner-title");
      await page.click("#dayMoveNextBtn");
      const hotels = (await page.state()).meta.hotels;
      assert.match(hotels.find((h) => h.id === "h2").when, /^1\/9/);
      assert.equal(hotels.find((h) => h.id === "h1").when, meta.hotels[0].when);
    }),

    check("查班次：從那一站的交通方式帶入站名、日期、時間", async (open) => {
      const page = await open();
      const query = async (stopId) => {
        const href = await page.locator(`.stop-timetable[data-timetable="${stopId}"]`).getAttribute("href");
        const q = new URL(href).searchParams;
        return [q.get("from"), q.get("to"), `${q.get("y")}-${q.get("m")}-${q.get("d")}`, `${q.get("hh")}:${q.get("m1")}${q.get("m2")}`, q.get("type")];
      };
      await page.tab("itinerary");
      await page.locator("#dayStrip .day-pill").nth(2).click();
      assert.deepEqual(await query("d3-1"), ["バスタ新宿", "河口湖", "2027-01-08", "08:00", "1"]);
      await page.locator("#dayStrip .day-pill").nth(3).click();
      assert.deepEqual(await query("d4-5"), ["秋葉原", "浅草(つくばエクスプレス)", "2027-01-09", "17:00", "1"]);
      assert.equal(await page.locator('.stop-timetable[data-timetable="d4-0"]').count(), 0, "步行的站沒有班次可查");
      // 展開備註看得到官方時刻表連結
      await page.click('.timeline-item[data-stop-id="d4-4"] .stop-notes-toggle');
      assert.match(await page.locator('.timeline-item[data-stop-id="d4-4"] .stop-bullets a').innerText(), /bus\.fujikyu\.co\.jp/);

      // 寫成「A → B」就有，寫別的就沒有
      await page.longPress('.timeline-item[data-stop-id="d4-4"] .stop-title');
      const save = async (text) => {
        await page.fill("#stopTransitInput", text);
        await page.click('#stopModal button[type="submit"]');
        const link = page.locator('.stop-timetable[data-timetable="d4-4"]');
        const found = (await link.count()) ? (await query("d4-4")).slice(0, 2).join(">") : "";
        await page.longPress('.timeline-item[data-stop-id="d4-4"] .stop-title');
        return found;
      };
      assert.equal(await save("半藏門線澀谷→清澄白河"), "渋谷>清澄白河");
      assert.equal(await save("JR 嵯峨野線 京都車站 → 嵯峨嵐山（15 分）"), "京都>嵯峨嵐山");
      assert.equal(await save("惠比壽 → 新宿 → 御茶之水"), "恵比寿>御茶ノ水");
      assert.equal(await save("N'EX 成田特快 → 新宿"), "");
      assert.equal(await save("淺草寺 → 雷門 步行 3 分"), "");
      assert.equal(await save("從飯店搭計程車"), "");
    }),

    check("舊資料升級：沒改過的交通換新寫法，改過的不動", async (open) => {
      const first = await open();
      const old = await first.state();
      const stop = (id) => old.days.flatMap((d) => d.stops).find((s) => s.id === id);
      delete old.meta.transitLinesAdded;
      const oldBusNote = stop("d4-4").note.split("\n").slice(0, -1).join("\n");
      Object.assign(stop("d4-4"), { transit: "河口湖 → 秋葉原直達巴士", note: oldBusNote });
      Object.assign(stop("d8-2"), { transit: "都營淺草線直達成田 T2", note: "我自己寫的備註" });
      stop("d3-1").transit = "我自己改的 Busta 新宿 → 河口湖";
      Object.assign(old.essentials.find((c) => c.id === "ess-transit"), {
        moves: undefined,
        rows: [
          { k: "1/6 進市區", v: "成田 T2 → N'EX 直達新宿（約 90 分）" },
          { k: "1/8 去河口湖", v: "新宿高速巴士（約 2 小時）" },
          { k: "1/9 回淺草", v: "河口湖直達秋葉原（¥2,200・2h15）→ 轉筑波快線 TX" },
          { k: "1/13 去機場", v: "09:30 淺草搭都營淺草線直達成田 T2（約 60 分）" }
        ]
      });
      const page = await open({ saved: { trip2japan_state_v6: JSON.stringify(old) } });
      const state = await page.state();
      const now = (id) => state.days.flatMap((d) => d.stops).find((s) => s.id === id);
      assert.equal(now("d4-4").transit, "直達巴士 河口湖站 → 秋葉原");
      assert.match(now("d4-4").note, /富士急秋葉原線時刻表：https/);
      assert.equal(now("d8-2").transit, "都營淺草線直達 淺草 → 成田機場 T2");
      assert.equal(now("d8-2").note, "我自己寫的備註");
      assert.equal(now("d3-1").transit, "我自己改的 Busta 新宿 → 河口湖");
      // 實用資訊的交通卡改成自動列出行程裡的班次
      await page.tab("essentials");
      assert.match(await page.innerText('[data-ess-id="ess-transit"]'), /1\/9 14:30[\s\S]*直達巴士 河口湖站 → 秋葉原/);
      await page.longPress('[data-ess-id="ess-transit"] [data-ess-part="moves"]');
      assert.equal(await page.inputValue("#stopTitleInput"), "抵達成田機場 T2（星宇 JX804）");
    }),

    check("旅途中：首頁顯示下一站，直接記帳會先填好", async (open) => {
      const page = await open({ now: "2027-01-08T09:00:00+08:00" });
      assert.match(await page.innerText("#nowCard"), /下一站/);
      await page.click("[data-now-log]");
      const form = page.locator("#ledgerForm");
      assert.notEqual(await form.locator('[name="title"]').inputValue(), "");
      assert.equal(await form.locator('[name="date"]').inputValue(), "2027-01-08");
      // 預估金額：按第一個數字就換掉
      await page.click('#ledgerSheet [data-key="7"]');
      await page.click('#ledgerSheet [data-key="00"]');
      await page.click("#ledgerSubmitBtn");
      const [entry] = (await page.state()).ledger.entries;
      assert.equal(entry.jpy, 700);
      assert.equal(await page.locator("#overview.is-active-view").count(), 1, "存完留在原本的頁面");
    }),

    check("清單：期限、長按修改、完成收合", async (open) => {
      const page = await open();
      assert.equal(await page.isVisible("#nowCard"), false, "出發前首頁不顯示待辦");
      await page.tab("checklist");
      assert.match(await page.innerText("#checklistGrid"), /澀谷 Sky[\s\S]*12\/27 \(日\) 23:00 · 7 天後/);
      const total = (await page.state()).checklist.length;
      await page.click("#navAddBtn");
      await page.fill("#checkTextInput", "買轉接頭");
      await page.fill("#checkDueInput", "2026-12-22");
      await page.press("#checkTextInput", "Enter");
      // 視窗留著，可以接著加；按「完成」離開
      assert.equal(await page.inputValue("#checkTextInput"), "");
      assert.equal(await page.innerText("#checkCancelBtn"), "完成");
      await page.click("#checkCancelBtn");
      assert.equal((await page.state()).checklist.length, total + 1);
      const first = page.locator("#checklistGrid .check-row").first();
      assert.match(await first.innerText(), /買轉接頭[\s\S]*12\/22 \(二\) · 2 天後/);

      await page.longPress("#checklistGrid .check-row");
      await page.fill("#checkTextInput", "買萬用轉接頭");
      await page.click('#checkForm button[type="submit"]');
      assert.match(await first.innerText(), /買萬用轉接頭/);

      await first.locator(".check-circle").click();
      await page.waitForFunction(() => !document.querySelector("#checklistGrid").innerText.includes("買萬用轉接頭"));
      await page.click(".check-done-toggle");
      assert.match(await page.innerText("#checklistGrid"), /買萬用轉接頭/);

      await page.longPress("#checklistGrid .check-row");
      await page.click("#checkDeleteBtn");
      assert.equal((await page.state()).checklist.length, total);
      await page.click(".toast-action");
      assert.equal((await page.state()).checklist.length, total + 1);
    }),

    check("住宿：改一個地方，三處一起更新", async (open) => {
      const page = await open();
      await page.tab("essentials");
      await page.longPress('[data-ess-id="ess-stay"] [data-ess-part="stays"]');
      await page.fill("#metaHotelName0", "新宿格拉斯麗酒店");
      await page.click('#logisticsForm button[type="submit"]');
      assert.match(await page.innerText('[data-ess-id="ess-stay"]'), /新宿格拉斯麗酒店/);
      assert.match(await page.locator("#hotelsCard").textContent(), /新宿格拉斯麗酒店/);
      const { days, meta } = await page.state();
      const titles = days.flatMap((d) => d.stops.map((s) => s.title));
      assert.ok(titles.includes("入住 新宿格拉斯麗酒店"));
      assert.ok(titles.includes("從新宿格拉斯麗酒店出發"));

      // 反過來，從行程改也會回到住宿清單
      await page.tab("itinerary");
      await page.longPress(`.timeline-item[data-stop-id="${meta.hotels[0].stopId}"] .stop-title`);
      await page.fill("#stopTitleInput", "入住 新宿華盛頓酒店");
      await page.click('#stopModal button[type="submit"]');
      assert.equal((await page.state()).meta.hotels[0].name, "新宿華盛頓酒店");
    }),

    check("切換行程：新行程沒有東京的內容，切回來資料都在", async (open) => {
      const page = await open();
      const original = await page.state();
      await page.click("#cloudBtn");
      await page.locator("#cloudModal").getByText("建立新行程").click();
      await page.fill("#blankTripTitle", "大阪五日");
      await page.fill("#blankTripStart", "2027-10-02");
      await page.click('#blankTripForm button[type="submit"]');
      const fresh = await page.state();
      assert.equal(fresh.meta.city, "osaka");
      assert.equal(fresh.checklist.length, 0);
      assert.doesNotMatch(JSON.stringify(fresh), /東京|新宿|淺草|河口湖|Tokyo/);
      await page.tab("essentials");
      assert.doesNotMatch(await page.innerText("#essentials"), /東京|新宿|淺草|河口湖/);

      await page.click("#cloudBtn");
      await page.locator("[data-trip-switch]").filter({ hasText: "八日間" }).click();
      await page.waitForFunction((title) => window.TripApp.getState().meta.title === title, original.meta.title);
      const back = await page.state();
      assert.deepEqual(back.days, original.days);
      assert.deepEqual(back.checklist, original.checklist);
    }),

    check("匯率：每天更新，舊帳金額不變，也能鎖定", async (open) => {
      const first = await open({ rate: 0.22 });
      const saved = await first.state();
      saved.ledger.entries = [
        { id: "e1", date: "2026-12-20", title: "日圓帳", jpy: 1000, category: "餐飲", paidBy: "m1", method: "現金", split: ["m1"], rate: 0.22 },
        { id: "e2", date: "2026-12-20", title: "台幣帳", jpy: 4545, currency: "TWD", twd: 1000, category: "其他", paidBy: "m1", method: "信用卡", split: ["m1"], rate: 0.22 }
      ];
      const page = await open({ rate: 0.2, saved: { trip2japan_state_v6: JSON.stringify(saved) } });
      await page.waitForFunction(() => /0\.2[,}]/.test(localStorage.getItem("trip2japan_auto_rate_v1") || ""));
      await page.tab("budget");
      assert.match(await page.innerText("#budget"), /NT\$1,220/);

      await page.click("#budgetToolsBtn");
      assert.equal(await page.evaluate(() => document.activeElement.id), "jpyInput");
      await page.keyboard.type("5000");
      assert.equal(await page.inputValue("#twdInput"), "1000");
      await page.fill("#exchangeRateInput", "0.25");
      await page.locator("#exchangeRateInput").blur();
      assert.equal(await page.inputValue("#twdInput"), "1250");
      assert.equal((await page.state()).meta.rateLocked, true);
      assert.match(await page.innerText("#budget"), /NT\$1,220/);
    }),

    check("設定：外觀跟隨系統、匯出行事曆", async (open) => {
      const page = await open({ colorScheme: "dark" });
      const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
      assert.equal(await theme(), "light");
      await page.click("#cloudBtn");
      await page.click('[data-theme-choice="auto"]');
      assert.equal(await theme(), "dark");

      const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportIcsBtn")]);
      const ics = await fs.readFile(await download.path(), "utf8");
      assert.ok(ics.split("\r\n").every((line) => Buffer.byteLength(line) <= 75), "每行不超過 75 bytes");
      const text = ics.replace(/\r\n /g, "");
      assert.equal(text.match(/BEGIN:VEVENT/g).length, text.match(/END:VEVENT/g).length);
      assert.equal(new Set(text.match(/^UID:.*$/gm)).size, text.match(/^UID:.*$/gm).length);
      // 去程 1/6 15:00 台灣時間；搶票 12/27 23:00 台灣時間
      assert.match(text, /DTSTART:20270106T070000Z[\s\S]*?SUMMARY:JX804/);
      assert.match(text, /DTSTART:20261227T150000Z[\s\S]*?澀谷 Sky[\s\S]*?TRIGGER:-PT30M/);
    }),

    check("設定：打開就看得到登入與登出", async (open) => {
      const page = await open();
      await page.evaluate(() => {
        window.calls = [];
        window.TripCloud = { signIn: () => window.calls.push("in"), signOut: () => window.calls.push("out"), reconnect: () => window.calls.push("again") };
        window.TripApp.setCloudStatus({ status: "signed-out", user: null });
      });
      const inView = (selector) =>
        page.locator(selector).evaluate((el) => {
          const box = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        });
      // 上次捲到最下面，再打開也要從帳號開始
      await page.click("#cloudBtn");
      await page.click(".setting-more > summary");
      await page.locator("#resetDataBtn").scrollIntoViewIfNeeded();
      await page.click('[data-close-modal="cloudModal"]');
      await page.click("#cloudBtn");
      await page.waitForTimeout(350);
      assert.equal(await inView("#cloudSignInBtn"), true);
      assert.equal(await page.isVisible("#cloudSignOutBtn"), false);
      await page.click("#cloudSignInBtn");

      const user = { uid: "u1", displayName: "旅人", email: "traveler@example.com", photoURL: "" };
      const set = (status, more = {}) => page.evaluate((info) => window.TripApp.setCloudStatus(info), { status, user, ...more });
      await set("synced", { lastSyncedAt: Date.parse("2026-12-20T09:58:00+08:00") });
      assert.match(await page.innerText(".account-card"), /旅人[\s\S]*traveler@example\.com[\s\S]*已同步[\s\S]*今天 09:58/);
      assert.equal(await page.isVisible("#cloudSignInBtn"), false);
      assert.equal(await page.isVisible("#cloudReconnectBtn"), false);
      assert.equal(await inView("#cloudSignOutBtn"), true);
      await page.click("#cloudSignOutBtn");
      await page.click("#askOkBtn");

      await set("stalled", { message: "雲端資料庫一直沒有回應。" });
      assert.match(await page.innerText(".account-card"), /一直沒有回應[\s\S]*不會遺失/);
      await page.click("#cloudReconnectBtn");
      assert.deepEqual(await page.evaluate(() => window.calls), ["in", "out", "again"]);
    }),

    check("手機：標題列就是頁名，切回來停在原本的地方", async (open) => {
      const page = await open();
      const title = () => page.locator(".navbar .brand").innerText();
      assert.match(await title(), /東京/);
      await page.tab("checklist");
      assert.equal((await title()).trim(), "清單");
      assert.equal(await page.isVisible("#checklist .section-title"), false);
      await page.tab("itinerary");
      await page.locator("#dayStrip .day-pill").nth(4).click();
      // 系統在背景關掉 App，再打開
      await page.reload();
      await page.waitForFunction(() => window.TripApp && document.body.dataset.view);
      assert.equal(await page.evaluate(() => document.body.dataset.view), "itinerary");
      assert.match(await page.innerText("#dayStrip .day-pill.is-active"), /1\/10/);
    }),

    check("刪除前用 App 自己的視窗問，可以取消", async (open) => {
      const page = await open();
      await page.tab("itinerary");
      await page.longPress("#dayBanner .day-banner-title");
      await page.click("#dayDeleteBtn");
      assert.match(await page.innerText("#askModal"), /刪除 Day 1/);
      await page.click("#askCancelBtn");
      assert.equal((await page.state()).days.length, 8);
      await page.click("#dayDeleteBtn");
      await page.click("#askOkBtn");
      await page.waitForFunction(() => window.TripApp.getState().days.length === 7);

      await page.tab("budget");
      await page.locator('[data-action="rename-member"]').first().click();
      await page.fill("#askInput", "小明");
      await page.press("#askInput", "Enter");
      await page.waitForFunction(() => window.TripApp.getState().ledger.members[0].name === "小明");
    }),

    check("視窗往下拉就關，拉一點點會彈回去", async (open) => {
      const page = await open();
      await page.tab("checklist");
      const pull = (distance) =>
        page.evaluate(async (dy) => {
          const header = document.querySelector("#checkModal .modal-header");
          const fire = (type, y) => {
            const touch = new Touch({ identifier: 1, target: header, clientX: 100, clientY: y });
            const touches = type === "touchend" ? [] : [touch];
            header.dispatchEvent(new TouchEvent(type, { bubbles: true, touches, changedTouches: [touch] }));
          };
          fire("touchstart", 400);
          for (let i = 1; i <= 5; i += 1) fire("touchmove", 400 + (dy * i) / 5);
          await new Promise((r) => setTimeout(r, 30));
          fire("touchend", 400 + dy);
        }, distance);
      await page.click("#navAddBtn");
      await pull(20);
      assert.equal(await page.locator("#checkModal.is-open").count(), 1);
      await pull(300);
      assert.equal(await page.locator("#checkModal.is-open").count(), 0);
    }),

    check("有新版本：提示更新，已經是新版就不吵", async (open) => {
      const { APP, SW } = {
        APP: /APP_VERSION = "(v\d+)"/.exec(await fs.readFile("app.js", "utf8"))[1],
        SW: /CACHE_NAME = "tokyo-8-days-(v\d+)"/.exec(await fs.readFile("sw.js", "utf8"))[1]
      };
      assert.equal(APP, SW, "app.js 和 sw.js 的版本要一起改");
      const page = await open({ serviceWorkers: "allow" });
      await page.waitForFunction(() => navigator.serviceWorker.controller);
      assert.equal(await page.locator("#toast.has-action").count(), 0, "第一次打開不提示");
      deploy("v9999");
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
      await page.locator("#toast.has-action").waitFor();
      assert.match(await page.toast(), /有新版本[\s\S]*更新/);
      deploy("");
    }),

    check("分享給別人看：不能修改", async (open) => {
      const payload = Buffer.from(JSON.stringify({ v: 1, o: "", b: 1, at: Date.now(), d: {} })).toString("base64url");
      const page = await open({ hash: `#share=j.${payload}`, colorScheme: "dark" });
      await page.locator("body.is-share-view").waitFor();
      const before = JSON.stringify(await page.state());
      assert.equal(await page.isVisible("#cloudBtn"), false);
      assert.equal(await page.isVisible("#nowCard"), false);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
      await page.tab("itinerary");
      assert.equal(await page.locator('[data-action="log-stop"]:visible, .timeline-hint:visible').count(), 0);
      await page.longPress(".timeline-item .stop-title");
      assert.equal(await page.locator("#stopModal.is-open").count(), 0);
      await page.tab("checklist");
      await page.longPress("#checklistGrid .check-row");
      assert.equal(await page.locator("#checkModal.is-open").count(), 0);
      await page.tab("budget");
      await page.click("#budgetToolsBtn");
      await page.fill("#exchangeRateInput", "0.5");
      await page.locator("#exchangeRateInput").blur();
      assert.equal(JSON.stringify(await page.state()), before);
    })
  ]);
});
