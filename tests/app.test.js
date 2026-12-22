const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { start, stop, openApp } = require("./helpers");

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
      await page.click("#openAddStopNavBtn");
      assert.equal(await page.isVisible("#stopNoteInput"), false);
      const last = (await page.state()).days[0].stops.map((s) => s.time).sort().at(-1);
      assert.ok((await page.inputValue("#stopTimeInput")) > last, "時間接在最後一站之後");
      await page.fill("#stopTitleInput", "深夜咖啡");
      await page.click('#stopModal button[type="submit"]');
      let stop = (await page.state()).days[0].stops.at(-1);
      assert.equal(stop.title, "深夜咖啡");

      await page.click(`[data-action="edit-stop"][data-stop-id="${stop.id}"]`);
      await page.fill("#stopNoteInput", "只收現金");
      await page.click('#stopModal button[type="submit"]');
      assert.equal((await page.state()).days[0].stops.find((s) => s.id === stop.id).note, "只收現金");

      const order = (await page.state()).days[0].stops.map((s) => s.id);
      await page.click(`[data-action="edit-stop"][data-stop-id="${stop.id}"]`);
      await page.click("#stopDeleteBtn");
      assert.equal((await page.state()).days[0].stops.some((s) => s.id === stop.id), false);
      await page.click(".toast-action");
      assert.deepEqual((await page.state()).days[0].stops.map((s) => s.id), order);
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
      await page.fill("#checklistTextInput", "買轉接頭");
      await page.locator("#checklistDueInput").evaluate((el) => {
        el.value = "2026-12-22";
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.click('#addChecklistForm button[type="submit"]');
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
      await page.click(`[data-action="edit-stop"][data-stop-id="${meta.hotels[0].stopId}"]`);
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
        window.confirm = () => true;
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

      await set("stalled", { message: "雲端資料庫一直沒有回應。" });
      assert.match(await page.innerText(".account-card"), /一直沒有回應[\s\S]*不會遺失/);
      await page.click("#cloudReconnectBtn");
      assert.deepEqual(await page.evaluate(() => window.calls), ["in", "out", "again"]);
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
      assert.equal(await page.locator('[data-action="log-stop"]:visible, [data-action="edit-stop"]:visible').count(), 0);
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
