const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { start, stop, openApp, deploy } = require("./helpers");
const sampleTrip = require("./sample-trip");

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

    check("清單：購物清單分類可以新增，分類鈕排在同一行", async (open) => {
      const page = await open();
      await page.tab("checklist");
      await page.click('#checklistTabs [data-cat="購物清單"]');
      assert.match(await page.innerText("#checklistGrid"), /此分類尚無項目/);
      await page.click("#navAddBtn");
      assert.equal(await page.inputValue("#checkCategoryInput"), "購物清單");
      await page.fill("#checkTextInput", "合利他命");
      await page.click("#checkSubmitBtn");
      await page.click("#checkCancelBtn");
      assert.equal((await page.state()).checklist.at(-1).category, "購物清單");
      assert.match(await page.innerText("#checklistGrid"), /合利他命/);
      const tops = await page.locator(".checklist-tabs-row button").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top + el.offsetHeight / 2)));
      assert.ok(Math.max(...tops) - Math.min(...tops) <= 2, tops.join());
      await page.setViewportSize({ width: 360, height: 700 });
      const hidden = await page.locator("#checklistTabs").evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(hidden <= 0, `窄手機上分類鈕被切掉 ${hidden}px`);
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
      assert.equal(await page.innerText("#dayMoveNextBtn"), "和 5/18 對調 →");
      await page.click("#dayMoveNextBtn");
      const { days, meta } = await page.state();
      assert.deepEqual(days.map((d) => d.date), before.map((d) => d.date));
      assert.deepEqual(days.map((d) => d.id), before.map((d) => d.id));
      assert.equal(days[5].title, before[6].title);
      assert.deepEqual(days[6].stops, before[5].stops);
      assert.match(await page.toast(), /已把 5\/17 和 5\/18 對調/);

      // 再對調一次就回到原樣
      await page.click("#dayMovePrevBtn");
      assert.deepEqual((await page.state()).days, before);

      // 住宿日期跟著「入住」那一站：5/14 和 5/15 互換
      await page.click('[data-close-modal="dayModal"] >> visible=true');
      await page.locator("#dayStrip .day-pill").nth(2).click();
      await page.longPress("#dayBanner .day-banner-title");
      await page.click("#dayMoveNextBtn");
      const hotels = (await page.state()).meta.hotels;
      assert.match(hotels.find((h) => h.id === "h2").when, /^5\/15/);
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
      assert.deepEqual(await query("s3-1"), ["バスタ新宿", "河口湖", "2027-05-14", "08:00", "1"]);
      await page.locator("#dayStrip .day-pill").nth(3).click();
      assert.deepEqual(await query("s4-3"), ["秋葉原", "浅草(つくばエクスプレス)", "2027-05-15", "17:00", "1"]);
      assert.equal(await page.locator('.stop-timetable[data-timetable="s4-1"]').count(), 0, "步行的站沒有班次可查");
      // 展開備註看得到官方時刻表連結
      await page.click('.timeline-item[data-stop-id="s4-2"] .stop-notes-toggle');
      assert.match(await page.locator('.timeline-item[data-stop-id="s4-2"] .stop-bullets a').innerText(), /bus\.example\.com/);

      // 寫成「A → B」就有，寫別的就沒有
      await page.longPress('.timeline-item[data-stop-id="s4-2"] .stop-title');
      const save = async (text) => {
        await page.fill("#stopTransitInput", text);
        await page.click('#stopModal button[type="submit"]');
        const link = page.locator('.stop-timetable[data-timetable="s4-2"]');
        const found = (await link.count()) ? (await query("s4-2")).slice(0, 2).join(">") : "";
        await page.longPress('.timeline-item[data-stop-id="s4-2"] .stop-title');
        return found;
      };
      assert.equal(await save("半藏門線澀谷→清澄白河"), "渋谷>清澄白河");
      assert.equal(await save("JR 嵯峨野線 京都車站 → 嵯峨嵐山（15 分）"), "京都>嵯峨嵐山");
      assert.equal(await save("惠比壽 → 新宿 → 御茶之水"), "恵比寿>御茶ノ水");
      assert.equal(await save("N'EX 成田特快 → 新宿"), "");
      assert.equal(await save("淺草寺 → 雷門 步行 3 分"), "");
      assert.equal(await save("從飯店搭計程車"), "");
    }),

    check("v139 以前的手機：App 原本代為顯示的文字，寫進行程裡", async (open) => {
      const old = JSON.parse(JSON.stringify(sampleTrip));
      ["hideHeroPhoto", "checklistDesc", "transitLinesAdded"].forEach((key) => delete old.meta[key]);
      old.days[0].stops[0].id = "d1-1"; // 只有當時內建的那趟行程有這種編號
      const page = await open({ saved: { "trip2japan_trip_v1:tokyo-2027": JSON.stringify(old) } });
      const { meta, days } = await page.state();
      assert.ok(meta.heroPhoto && meta.heroCaption && meta.checklistDesc);
      assert.deepEqual(days, old.days);
      assert.equal(await page.isVisible("#heroMedia"), true);
      // 別的行程不會多出這些文字
      const other = await open();
      assert.equal((await other.state()).meta.heroCaption, undefined);
    }),

    check("第一次打開：歡迎頁，建立第一趟行程", async (open) => {
      const page = await open({ trip: null });
      assert.equal(await page.isVisible("#welcome"), true);
      const stored = () => page.evaluate(() => Object.keys(localStorage).filter((key) => /state_v6|trip_v1:|trips_index/.test(key)));
      assert.deepEqual(await stored(), [], "還沒有行程就不存任何東西");
      assert.deepEqual(await page.evaluate(() => Object.keys(window.STARTER_DATA)), ["essentials", "phrases"], "App 不內建行程");
      await page.click("#welcomeNewBtn");
      await page.fill("#blankTripTitle", "京都三日");
      await page.fill("#blankTripStart", "2027-06-01");
      await page.fill("#blankTripDays", "3");
      await page.click('#blankTripForm button[type="submit"]');
      await page.locator("#welcome").waitFor({ state: "hidden" });
      const { meta, days } = await page.state();
      assert.deepEqual([meta.title, meta.city, days.length, meta.placeholder], ["京都三日", "kyoto", 3, undefined]);
      await page.reload();
      await page.waitForFunction(() => window.TripApp);
      assert.equal(await page.isVisible("#welcome"), false);
      assert.equal((await page.state()).meta.title, "京都三日");
    }),

    check("新手機登入：帶回帳號裡的行程，不會把空白的傳上去", async (open) => {
      const account = { uid: "u1", displayName: "旅人", email: "traveler@example.com", photoURL: "" };
      const doc = (trip, updatedAt) => ({ stateJson: JSON.stringify(trip), title: trip.meta.title, updatedAt });
      const synced = (page) => page.waitForFunction(() => document.getElementById("cloudBtn").dataset.status === "synced");
      const cloud = (page) => page.evaluate(() => ({ docs: window.fakeCloud.docs, writes: window.fakeCloud.writes }));

      // 第一趟行程（固定編號）
      let page = await open({ trip: null, cloud: { account, docs: { "users/u1/trips/tokyo-2027": doc(sampleTrip, 1) } } });
      await page.click("#welcomeSignInBtn");
      await page.locator("#welcome").waitFor({ state: "hidden" });
      await synced(page);
      assert.equal((await page.state()).meta.title, "東京八日。");
      assert.equal(JSON.parse((await cloud(page)).docs["users/u1/trips/tokyo-2027"].stateJson).days.length, 8);

      // 帳號裡只有別的行程：打開最近的一趟
      const trip = (title) => ({ ...sampleTrip, meta: { ...sampleTrip.meta, title } });
      const docs = { "users/u1/trips/osaka-1": doc(trip("大阪"), 5), "users/u1/trips/kyoto-2": doc(trip("京都"), 9) };
      page = await open({ trip: null, cloud: { account, user: account, docs } });
      await page.locator("#welcome").waitFor({ state: "hidden" });
      assert.equal((await page.state()).meta.title, "京都");
      assert.equal("users/u1/trips/tokyo-2027" in (await cloud(page)).docs, false);

      // 全新的帳號：什麼都不傳，建立之後才上傳
      page = await open({ trip: null, cloud: { account, user: account } });
      await synced(page);
      assert.match(await page.innerText("#welcomeStatus"), /還沒有行程/);
      assert.deepEqual((await cloud(page)).writes, []);
      await page.click("#welcomeNewBtn");
      await page.fill("#blankTripTitle", "福岡");
      await page.fill("#blankTripStart", "2027-06-01");
      await page.click('#blankTripForm button[type="submit"]');
      await page.waitForFunction(() => window.fakeCloud.writes.length > 0);
      const after = await cloud(page);
      assert.deepEqual(Object.values(after.docs).map((d) => d.title), ["福岡"]);
    }),

    check("原本的手機更新後：自己的行程照樣同步到帳號", async (open) => {
      const account = { uid: "u1", displayName: "旅人", email: "traveler@example.com", photoURL: "" };
      const path = "users/u1/trips/tokyo-2027";
      const older = { ...sampleTrip, days: sampleTrip.days.slice(0, 2) };
      const page = await open({
        saved: { trip2japan_state_v6: JSON.stringify(sampleTrip), trip2japan_local_edited_at_v1: String(Date.parse("2027-04-25T09:00:00+08:00")) },
        cloud: { account, user: account, docs: { [path]: { stateJson: JSON.stringify(older), title: "舊的", updatedAt: Date.parse("2027-04-20T09:00:00+08:00") } } }
      });
      await page.waitForFunction((p) => JSON.parse(window.fakeCloud.docs[p].stateJson).days.length === 8, path);
      assert.equal((await page.state()).days.length, 8);
    }),

    check("存檔打不開：原始資料留在備份，不會被空白行程蓋掉或傳上雲端", async (open) => {
      const account = { uid: "u1", displayName: "旅人", email: "traveler@example.com", photoURL: "" };
      const library = "trip2japan_trip_v1:tokyo-2027";
      const good = JSON.stringify(sampleTrip);
      const broken = {
        "升級時出錯": JSON.stringify({ ...sampleTrip, days: [...sampleTrip.days, null] }),
        "內容不完整": good.slice(0, -40)
      };
      const stored = (page) =>
        page.evaluate((key) => {
          const item = (k) => localStorage.getItem(k);
          return { v6: item("trip2japan_state_v6"), library: item(key), backups: JSON.parse(item("trip2japan_state_backups_v2") || "[]") };
        }, library);
      const reload = async (page) => {
        await page.reload();
        await page.waitForFunction(() => window.TripApp);
      };

      for (const [why, raw] of Object.entries(broken)) {
        const page = await open({ saved: { trip2japan_state_v6: raw, [library]: raw }, cloud: { account, user: account } });
        await page.waitForFunction(() => document.getElementById("cloudBtn").dataset.status === "synced");
        const now = await stored(page);
        assert.deepEqual([now.v6, now.library], [raw, raw], `${why}：原本的存檔不能動`);
        assert.deepEqual(now.backups.map((b) => [b.reason, b.stateJson]), [["unreadable", raw]], why);
        assert.deepEqual(await page.evaluate(() => window.fakeCloud.writes), [], `${why}：不能上傳`);
        assert.match(await page.innerText("#askModal"), /打不開[\s\S]*還原備份/);
        await page.click("#askOkBtn");
        assert.match(await page.innerText("#backupList"), /打不開的行程（原始資料）[\s\S]*內容有保留/);

        // 只說一次，也不會每次打開都多一份；歡迎頁上找得到備份
        await reload(page);
        assert.equal(await page.locator("#askModal.is-open").count(), 0);
        assert.equal((await stored(page)).backups.length, 1);
        await page.click("#welcomeRestoreBtn");
        await page.locator("#backupModal.is-open").waitFor();
        await page.click('[data-close-modal="backupModal"]');

        // 建立新行程之後還是找得回來
        await page.click("#welcomeNewBtn");
        await page.fill("#blankTripTitle", "福岡");
        await page.fill("#blankTripStart", "2027-06-01");
        await page.click('#blankTripForm button[type="submit"]');
        await page.locator("#welcome").waitFor({ state: "hidden" });
        const later = await stored(page);
        assert.notEqual(later.v6, raw);
        assert.deepEqual([later.library, later.backups[0].stateJson], [raw, raw]);
      }

      // 兩份存檔只壞了一份：用好的那份，壞的先備份才蓋掉
      const raw = broken["升級時出錯"];
      let page = await open({ saved: { trip2japan_state_v6: good, [library]: raw } });
      assert.deepEqual((await page.state()).days, sampleTrip.days);
      assert.equal((await stored(page)).backups[0].stateJson, raw);

      // 雲端有同一趟：帶回雲端的，這台打不開的那份留在備份
      const path = "users/u1/trips/tokyo-2027";
      page = await open({
        saved: { trip2japan_state_v6: raw },
        cloud: { account, user: account, docs: { [path]: { stateJson: good, title: "東京", updatedAt: 1 } } }
      });
      await page.locator("#welcome").waitFor({ state: "hidden" });
      assert.deepEqual((await page.state()).days, sampleTrip.days);
      assert.equal((await stored(page)).backups[0].stateJson, raw);

      // 打得開的備份可以直接還原
      await page.evaluate((json) => window.TripApp.saveBackup(json, "unreadable"), JSON.stringify({ ...sampleTrip, days: sampleTrip.days.slice(0, 3) }));
      await page.click("#askOkBtn");
      await page.locator("#backupList [data-backup-index]").first().click();
      await page.click("#askOkBtn");
      await page.waitForFunction(() => window.TripApp.getState().days.length === 3);
    }),

    check("行程清單和雲端裡打不開的那一份，也不會被蓋掉", async (open) => {
      const account = { uid: "u1", displayName: "旅人", email: "traveler@example.com", photoURL: "" };
      const raw = JSON.stringify({ ...sampleTrip, days: [null] });
      const doc = (stateJson, updatedAt) => ({ stateJson, title: "東京", updatedAt });
      const status = (page, name) => page.waitForFunction((s) => document.getElementById("cloudBtn").dataset.status === s, name);
      const backups = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("trip2japan_state_backups_v2") || "[]").map((b) => b.stateJson));

      // 切換到打不開的行程：離線就留在原地；雲端有的話換成雲端那份，打不開的先備份
      const osaka = { ...sampleTrip, meta: { ...sampleTrip.meta, title: "大阪" } };
      const saved = {
        trip2japan_state_v6: JSON.stringify(sampleTrip),
        "trip2japan_trip_v1:osaka-1": raw,
        trip2japan_trips_index_v1: JSON.stringify([{ id: "osaka-1", title: "大阪", updatedAt: 1 }])
      };
      const switchToOsaka = async (page) => {
        await page.click("#cloudBtn");
        await page.click('[data-trip-switch="osaka-1"]');
      };
      let page = await open({ saved });
      await switchToOsaka(page);
      await page.waitForFunction(() => document.getElementById("toast").innerText.includes("打不開"));
      assert.equal((await page.state()).meta.title, sampleTrip.meta.title);
      assert.equal(await page.evaluate(() => localStorage.getItem("trip2japan_trip_v1:osaka-1")), raw);

      page = await open({ saved, cloud: { account, user: account, docs: { "users/u1/trips/osaka-1": doc(JSON.stringify(osaka), 1) } } });
      await status(page, "synced");
      await switchToOsaka(page);
      await page.waitForFunction(() => window.TripApp.getState().meta.title === "大阪");
      assert.ok((await backups(page)).includes(raw));
      await page.locator("#askModal.is-open").waitFor();

      // 雲端那份打不開：這台的行程照用，修改先不傳上去
      const path = "users/u1/trips/tokyo-2027";
      const stored = JSON.stringify(sampleTrip);
      page = await open({ saved: { trip2japan_state_v6: stored }, cloud: { account, user: account, docs: { [path]: doc(raw, Date.now()) } } });
      await status(page, "error");
      assert.match(await page.locator("#accountSyncText").textContent(), /打不開[\s\S]*暫停同步/);
      const cloudCopy = () => page.evaluate((p) => window.fakeCloud.docs[p].stateJson, path);
      const addItem = async (text) => {
        await page.tab("checklist");
        await page.click("#navAddBtn");
        await page.fill("#checkTextInput", text);
        await page.press("#checkTextInput", "Enter");
        await page.click("#checkCancelBtn");
        await page.waitForTimeout(1000); // 上傳會等 0.7 秒
      };
      await addItem("買網卡");
      assert.equal((await page.state()).checklist.length, sampleTrip.checklist.length + 1);
      assert.equal(await cloudCopy(), raw);

      // 同步到一半，別的裝置傳來打不開的內容：一樣先停住
      page = await open({ saved: { trip2japan_state_v6: stored }, cloud: { account, user: account } });
      await status(page, "synced");
      await page.evaluate(async ([p, json]) => {
        const { setDoc } = await import("https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js");
        await setDoc({ path: p }, { stateJson: json, title: "東京", updatedAt: Date.now() });
      }, [path, raw]);
      await status(page, "error");
      await addItem("買網卡");
      assert.equal(await cloudCopy(), raw);
    }),

    check("旅途中：首頁顯示下一站，直接記帳會先填好", async (open) => {
      const page = await open({ now: "2027-05-14T09:00:00+08:00" });
      assert.match(await page.innerText("#nowCard"), /下一站/);
      await page.click("[data-now-log]");
      const form = page.locator("#ledgerForm");
      assert.notEqual(await form.locator('[name="title"]').inputValue(), "");
      assert.equal(await form.locator('[name="date"]').inputValue(), "2027-05-14");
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
      assert.match(await page.innerText("#checklistGrid"), /搶美術館的票[\s\S]*5\/2 \(日\) 23:00 · 7 天後/);
      const total = (await page.state()).checklist.length;
      await page.click("#navAddBtn");
      await page.fill("#checkTextInput", "買轉接頭");
      await page.fill("#checkDueInput", "2027-04-27");
      await page.press("#checkTextInput", "Enter");
      // 視窗留著，可以接著加；按「完成」離開
      assert.equal(await page.inputValue("#checkTextInput"), "");
      assert.equal(await page.innerText("#checkCancelBtn"), "完成");
      await page.click("#checkCancelBtn");
      assert.equal((await page.state()).checklist.length, total + 1);
      const first = page.locator("#checklistGrid .check-row").first();
      assert.match(await first.innerText(), /買轉接頭[\s\S]*4\/27 \(二\) · 2 天後/);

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
      await page.fill("#metaHotelName0", "車站前旅館");
      await page.click('#logisticsForm button[type="submit"]');
      assert.match(await page.innerText('[data-ess-id="ess-stay"]'), /車站前旅館/);
      assert.match(await page.locator("#hotelsCard").textContent(), /車站前旅館/);
      const { days, meta } = await page.state();
      const titles = days.flatMap((d) => d.stops.map((s) => s.title));
      assert.ok(titles.includes("入住 車站前旅館"));
      assert.ok(titles.includes("從車站前旅館出發"));

      // 反過來，從行程改也會回到住宿清單
      await page.tab("itinerary");
      await page.longPress(`.timeline-item[data-stop-id="${meta.hotels[0].stopId}"] .stop-title`);
      await page.fill("#stopTitleInput", "入住 公園旁旅館");
      await page.click('#stopModal button[type="submit"]');
      assert.equal((await page.state()).meta.hotels[0].name, "公園旁旅館");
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
      assert.doesNotMatch(JSON.stringify(fresh), /東京|新宿|淺草|河口湖|Tokyo|範例/);
      await page.tab("essentials");
      assert.doesNotMatch(await page.innerText("#essentials"), /東京|新宿|淺草|河口湖/);

      await page.click("#cloudBtn");
      await page.locator("[data-trip-switch]").filter({ hasText: "東京八日" }).click();
      await page.waitForFunction((title) => window.TripApp.getState().meta.title === title, original.meta.title);
      const back = await page.state();
      assert.deepEqual(back.days, original.days);
      assert.deepEqual(back.checklist, original.checklist);
    }),

    check("匯率：每天更新，舊帳金額不變，也能鎖定", async (open) => {
      const first = await open({ rate: 0.22 });
      const saved = await first.state();
      saved.ledger.entries = [
        { id: "e1", date: "2027-04-25", title: "日圓帳", jpy: 1000, category: "餐飲", paidBy: "m1", method: "現金", split: ["m1"], rate: 0.22 },
        { id: "e2", date: "2027-04-25", title: "台幣帳", jpy: 4545, currency: "TWD", twd: 1000, category: "其他", paidBy: "m1", method: "信用卡", split: ["m1"], rate: 0.22 }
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

    check("天氣：顯示行程城市現在的天氣圖與氣溫，換行程跟著換", async (open) => {
      const asked = [];
      const weather = (q) => {
        asked.push(`${q.get("latitude")},${q.get("longitude")}`);
        return q.get("latitude").startsWith("35.68")
          ? { temperature_2m: 18.4, weather_code: 0, is_day: 1 }
          : { temperature_2m: -0.4, weather_code: 73, is_day: 0 };
      };
      const page = await open({ weather });
      const box = page.locator("#heroWeather");
      await box.getByText("18°C").waitFor();
      assert.match(await box.innerText(), /東京\s+晴/);
      assert.equal(await box.locator("svg").getAttribute("data-weather"), "clear");
      assert.equal(asked.length, 1, "15 分鐘內不重複抓");
      const { y } = await box.boundingBox();
      assert.ok(y < (await page.locator("#heroTitle").boundingBox()).y, "在標題上方");
      assert.doesNotMatch(JSON.stringify(await page.state()), /weather/, "天氣不寫進行程");

      const create = async (title, city) => {
        await page.click("#cloudBtn");
        await page.locator("#cloudModal").getByText("建立新行程").click();
        await page.fill("#blankTripTitle", title);
        await page.click(`[data-blank-city="${city}"]`);
        await page.fill("#blankTripStart", "2027-10-02");
        await page.click('#blankTripForm button[type="submit"]');
      };
      await create("札幌五日", "sapporo");
      await box.getByText("0°C").waitFor();
      assert.match(await box.innerText(), /札幌\s+下雪/);
      assert.equal(await box.locator("svg").getAttribute("data-weather"), "snow-night");

      // 清單上沒有的城市：不能標成東京
      await create("廣島三日", "custom");
      assert.equal((await page.state()).meta.city, "");
      assert.equal(await box.isVisible(), false);
      assert.equal(asked.length, 2);
    }),

    check("天氣：點一下看 24 小時、未來 7 天與沒涵蓋到的旅遊日期，點某天展開", async (open) => {
      // 台灣 21:30 = 日本 22:30；資料從日本當天 00:00 開始，共 16 天
      const at = (i) => new Date(Date.parse("2027-04-30T00:00:00Z") + i * 3600000);
      const hourly = { time: [], temperature_2m: [], weather_code: [], precipitation_probability: [], is_day: [] };
      for (let i = 0; i < 16 * 24; i += 1) {
        const hour = at(i).getUTCHours();
        hourly.time.push(at(i).toISOString().slice(0, 16));
        hourly.temperature_2m.push(i === 24 ? 11 : hour);
        hourly.weather_code.push(i === 24 ? 63 : 0);
        hourly.precipitation_probability.push(i === 24 ? 80 : 5);
        hourly.is_day.push(hour >= 6 && hour < 18 ? 1 : 0);
      }
      const all = (fn) => Array.from({ length: 16 }, (_, i) => fn(i));
      const daily = {
        time: all((i) => at(i * 24).toISOString().slice(0, 10)),
        weather_code: all((i) => (i === 1 ? 63 : 1)),
        temperature_2m_max: all((i) => 20 + i),
        temperature_2m_min: all((i) => -0.4 + i),
        precipitation_probability_max: all((i) => (i === 15 ? null : i * 5)) // 最後一天可能還沒有
      };
      const asked = [];
      const page = await open({
        now: "2027-04-30T21:30:00+08:00",
        weather: (q) => {
          asked.push(q.get("forecast_days"));
          return { temperature_2m: 10, weather_code: 0, is_day: 0, hourly, daily };
        },
        // v150 存下來的天氣沒有每天的資料：更新後要馬上重抓
        saved: {
          trip2japan_state_v6: JSON.stringify(sampleTrip),
          trip2japan_weather_v1: JSON.stringify({ place: "35.68,139.77", temp: 3, code: 0, isDay: false, at: Date.parse("2027-04-30T21:29:00+08:00"), hours: [] })
        }
      });
      await page.locator("#heroWeather").getByText("10°C").click();
      assert.deepEqual(asked, ["16"]);
      const sheet = page.locator("#weatherModal.is-open");
      await sheet.waitFor();
      const texts = async (locator) => (await locator.allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
      assert.match(await sheet.innerText(), /日本時間\s+東京天氣/);
      const hours = await texts(sheet.locator("section").first().locator(".weather-hour"));
      assert.equal(hours.length, 24);
      assert.deepEqual([hours[0], hours[1], hours.at(-1)], ["23:00 23° 5%", "明天 11° 80%", "22:00 22° 5%"]);
      assert.equal(await sheet.locator(".weather-hour svg.weather-art").nth(1).getAttribute("aria-label"), "下雨");

      const days = sheet.locator(".weather-day");
      const rows = await texts(days);
      const dates = ["4/30", "5/1", "5/2", "5/3", "5/4", "5/5", "5/6", "5/12", "5/13", "5/14", "5/15", "5/16", "5/17", "5/18", "5/19"];
      assert.deepEqual(rows.map((r) => r.split(" ")[0]), dates, "7 天，再接 8 個旅遊日");
      assert.deepEqual(await texts(sheet.locator(".weather-heading")), ["接下來 24 小時", "未來 7 天", "旅遊日期"]);
      assert.deepEqual([rows[0], rows[1], rows[7], rows[10]], ["4/30 (五) 今天 晴時多雲 0% 0° 20°", "5/1 (六) 下雨 5% 1° 21°", "5/12 (三) DAY 1 晴時多雲 60% 12° 32°", "5/15 (六) DAY 4 晴時多雲 15° 35°"]);
      assert.deepEqual([rows[11], rows[14]], ["5/16 (日) DAY 5 還沒有預報 5/1 (六) 起會有", "5/19 (三) DAY 8 還沒有預報 5/4 (二) 起會有"]);

      // 展開某一天：那天的 24 小時；今天只剩還沒到的
      const unfold = async (i) => {
        await days.nth(i).locator("summary").click();
        await days.nth(i).locator(".weather-hour").first().waitFor();
      };
      await unfold(7);
      assert.equal(await days.nth(7).locator(".weather-hour").count(), 24);
      // 靠近畫面下緣的那天，展開後要看得到內容
      await unfold(10);
      await page.waitForFunction(() => {
        const [strip, body] = ['.weather-day[data-date="2027-05-15"] .weather-strip', "#weatherForecast"].map((x) => document.querySelector(x).getBoundingClientRect());
        return strip.bottom <= body.bottom + 1;
      });
      await unfold(0);
      assert.deepEqual(await texts(days.nth(0).locator(".weather-hour-time")), ["23:00"]);

      await sheet.locator("[data-close-modal]").click();
      await page.click("#heroWeather");
      assert.equal(await page.locator(".weather-day[open]").count(), 0, "重新打開時都收起來");

      // 旅途中：7 天已經涵蓋的旅遊日不重複列
      const during = await open({ now: "2027-05-14T09:00:00+08:00", weather: () => ({ temperature_2m: 10, weather_code: 0, is_day: 1, hourly: { ...hourly, time: hourly.time.map((x) => new Date(Date.parse(`${x}:00Z`) + 14 * 86400000).toISOString().slice(0, 16)) } }) });
      await during.locator("#heroWeather").getByText("10°C").click();
      assert.deepEqual(await texts(during.locator(".weather-heading")), ["接下來 24 小時", "未來 7 天"]);
      assert.deepEqual((await texts(during.locator(".weather-date"))).map((x) => x.replace(/ \(.\)/, "")), ["5/14 今天 · DAY 3", "5/15 DAY 4", "5/16 DAY 5", "5/17 DAY 6", "5/18 DAY 7", "5/19 DAY 8", "5/20"]);
    }),

    check("天氣：其他城市看景點位置；離線標出時間，太舊就不顯示", async (open) => {
      const asked = [];
      const weather = (q) => {
        asked.push(q.get("latitude"));
        return { temperature_2m: 21, weather_code: 61, is_day: 1 };
      };
      const trip = structuredClone(sampleTrip);
      trip.meta.city = "";
      trip.meta.hideLandmark = true;
      trip.days.forEach((d) => d.stops.forEach((s) => Object.assign(s, { lat: 34.39, lng: 132.45 })));
      Object.assign(trip.days[0].stops[0], { lat: 25.08, lng: 121.23 }); // 出發的機場不算
      const away = await open({ trip, weather });
      await away.locator("#heroWeather").getByText("21°C").waitFor();
      assert.match(await away.innerText("#heroWeather"), /行程所在地\s+小雨/);
      assert.deepEqual(asked, ["34.39"]);

      const saved = (minutesAgo) => ({
        trip2japan_state_v6: JSON.stringify(sampleTrip),
        trip2japan_weather_v1: JSON.stringify({ place: "35.68,139.77", temp: 18, code: 3, isDay: true, at: Date.parse("2027-04-25T10:00:00+08:00") - minutesAgo * 60000 })
      });
      assert.match(await (await open({ saved: saved(90) })).innerText("#heroWeather"), /18°C\s+東京\s+陰・8:30 的天氣/);
      const old = await open({ saved: saved(200) });
      await old.locator("#heroWeather").getByText("暫時沒有天氣資料").waitFor();
      assert.doesNotMatch(await old.innerText("#heroWeather"), /18/);
    }),

    check("預算總覽：手機上看得到，摘要用台幣", async (open) => {
      const page = await open();
      await page.tab("budget");
      await page.click("#budgetToolsBtn");
      assert.ok((await page.locator("#budgetCard").boundingBox()).height > 60, "預算總覽被壓扁了");
      const peek = (await page.innerText("#budgetPeek")).trim();
      assert.match(peek, /^NT\$[\d,]+ \/ 上限 NT\$[\d,]+ · /);
      await page.click("#budgetCard summary");
      const total = /^NT\$[\d,]+/;
      assert.equal(total.exec(await page.innerText("#budgetTotalTwd"))[0], total.exec(peek)[0]);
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
      // 去程 5/12 08:50 台灣時間；搶票 5/2 23:00 台灣時間
      assert.match(text, /DTSTART:20270512T005000Z[\s\S]*?SUMMARY:BR198/);
      assert.match(text, /DTSTART:20270502T150000Z[\s\S]*?搶美術館的票[\s\S]*?TRIGGER:-PT30M/);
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
      await page.locator("#exportJsonBtn").scrollIntoViewIfNeeded();
      await page.click('[data-close-modal="cloudModal"]');
      await page.click("#cloudBtn");
      await page.waitForTimeout(350);
      assert.equal(await inView("#cloudSignInBtn"), true);
      assert.equal(await page.isVisible("#cloudSignOutBtn"), false);
      await page.click("#cloudSignInBtn");

      const user = { uid: "u1", displayName: "旅人", email: "traveler@example.com", photoURL: "" };
      const set = (status, more = {}) => page.evaluate((info) => window.TripApp.setCloudStatus(info), { status, user, ...more });
      await set("synced", { lastSyncedAt: Date.parse("2027-04-25T09:58:00+08:00") });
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
      assert.match(await page.innerText("#dayStrip .day-pill.is-active"), /5\/16/);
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

    check("分享連結：帶著整趟行程；舊格式會請對方重新分享", async (open) => {
      const page = await open();
      await page.click("#cloudBtn");
      await page.locator("#cloudModal").getByText("分享行程").click();
      await page.click("#sharePublishBtn");
      await page.waitForFunction(() => document.getElementById("shareUrlInput").value.includes("#share="));
      const hash = new URL(await page.inputValue("#shareUrlInput")).hash;
      const friend = await open({ trip: null, hash });
      await friend.locator("body.is-share-view").waitFor();
      await friend.waitForFunction(() => window.TripApp.getState().days.length === 8);
      assert.equal(await friend.isVisible("#welcome"), false);
      const shared = await friend.state();
      assert.deepEqual(shared.days, (await page.state()).days);
      assert.deepEqual(shared.expenses, [], "預設不含記帳");

      const v1 = Buffer.from(JSON.stringify({ v: 1, d: {} })).toString("base64url");
      const late = await open({ trip: null, hash: `#share=j.${v1}` });
      await late.locator("#shareBanner").getByText("舊格式").waitFor();
    }),

    check("用 AI 匯入：提示詞、貼上回覆、建立成新行程", async (open) => {
      const page = await open();
      const original = await page.state();
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.tab("essentials");
      await page.click("#aiImportBtn");
      await page.click("#aiPromptCopyBtn");
      await page.waitForFunction(() => document.getElementById("toast").innerText.includes("已複製"));
      const prompt = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(prompt, /trip\.json[\s\S]*osaka（大阪）/);
      // 提示詞裡的範例本身就要能匯入
      const example = await page.evaluate((text) => window.TRIP_IMPORT.parse(text.slice(text.indexOf("【JSON 格式】"), text.indexOf("【欄位說明】"))), prompt);
      assert.deepEqual([example.title, example.days.length, example.hotels.length], ["東京五日", 1, 1]);

      // 看不懂的內容要說清楚原因，不能建立
      const submit = page.locator("#aiImportSubmit");
      const backup = JSON.stringify(original);
      const bad = [["好的，我幫你整理！", /找不到 JSON/], ['{"days":[{"date":"2027-10-02","stops":[{"ti', /不完整/], [backup, /備份檔/], ['{"title":"x"}', /沒有每天的行程/]];
      for (const [text, reason] of bad) {
        await page.fill("#aiJsonInput", text);
        assert.match(await page.innerText("#aiImportResult"), reason);
        assert.equal(await submit.isDisabled(), true);
      }

      const answer = {
        title: "大阪三日",
        city: "osaka",
        startDate: "2027-10-02",
        travelers: "2 人",
        flights: { outbound: { date: "2027-10-02", flightNo: "XX123", from: "TPE", fromTerminal: "1", departTime: "09:00", to: "KIX", toTerminal: "1", arriveTime: "12:40" } },
        hotels: [{ name: "範例飯店", address: "範例市 1-2", checkInDate: "2027-10-02", nights: 2, checkInTime: "15:00", checkOutTime: "10:00" }],
        days: [
          { date: "2027-10-02", title: "抵達大阪", stops: [{ time: "14:30", title: "<b>午餐</b>", category: "餐飲", cost: "¥1,200" }, { title: "散步", category: "sight" }] },
          { date: "2027-10-04", title: "回家", stops: [{ time: "9:00", title: "搭電車", category: "transit", transit: "南海電鐵 難波 → 關西機場" }] }
        ],
        checklist: [{ text: "買網卡", category: "行前待辦", due: "2027-09-20" }],
        expenses: [{ name: "機票", category: "機票住宿", amount: 2049, currency: "TWD" }]
      };
      await page.fill("#aiJsonInput", `整理好了：\n\`\`\`json\n${JSON.stringify(answer, null, 2).replace(/\n}$/, ",\n}")}\n\`\`\`\n還需要什麼嗎？`);
      assert.match(await page.innerText("#aiImportResult"), /大阪三日[\s\S]*10\/2 \(六\) — 10\/4 \(一\)[\s\S]*3 天 · 3 個景點 · 1 間住宿/);
      await submit.click();

      const { meta, days, checklist, expenses } = await page.state();
      assert.deepEqual([meta.title, meta.city, meta.travelers], ["大阪三日", "osaka", "2 人"]);
      assert.equal(meta.flight.outbound, "10/2 XX123 · TPE T1 09:00 → KIX T1 12:40");
      assert.deepEqual(days.map((d) => [d.date, d.title]), [["10/2 (六)", "抵達大阪"], ["10/3 (日)", "第 2 天"], ["10/4 (一)", "回家"]]);
      assert.deepEqual(days[0].stops.map((s) => [s.time, s.title, s.category, s.cost]), [
        ["14:30", "<b>午餐</b>", "food", 1200],
        ["14:30", "散步", "sight", 0],
        ["15:00", "入住 範例飯店", "stay", 0]
      ]);
      assert.equal(meta.hotels[0].stopId, days[0].stops[2].id);
      assert.equal(meta.hotels[0].when, "10/2–10/4");
      assert.deepEqual([checklist[0].text, checklist[0].due], ["買網卡", "2027-09-20"]);
      assert.deepEqual([expenses[0].twd, expenses[0].jpy], [2049, 10000]);
      assert.equal(await page.locator("#aiImportModal.is-open").count(), 0);

      // 原本的行程原封不動
      await page.click("#cloudBtn");
      await page.locator("[data-trip-switch]").filter({ hasText: "八日" }).click();
      await page.waitForFunction((title) => window.TripApp.getState().meta.title === title, original.meta.title);
      assert.deepEqual((await page.state()).days, original.days);
    }),

    check("用 AI 匯入：新使用者選檔案，沒有日期就先問", async (open) => {
      const page = await open({ trip: null });
      await page.click("#welcomeAiBtn");
      const json = JSON.stringify({ title: "京都散步", city: "kyoto", days: [{ stops: [{ title: "清水寺", time: "10:00" }] }, { stops: [] }] });
      await page.setInputFiles("#aiFileInput", { name: "trip.json", mimeType: "application/json", buffer: Buffer.from(json) });
      await page.locator("#aiStartField").waitFor();
      assert.equal(await page.locator("#aiImportSubmit").isDisabled(), true);
      await page.fill("#aiStartInput", "2027-04-01");
      await page.click("#aiImportSubmit");
      await page.locator("#welcome").waitFor({ state: "hidden" });
      const { meta, days } = await page.state();
      assert.deepEqual([meta.title, meta.city, days.map((d) => d.date)], ["京都散步", "kyoto", ["4/1 (四)", "4/2 (五)"]]);
    }),

    check("行程：步行沒有動畫，搭車才有", async (open) => {
      const page = await open();
      await page.tab("itinerary");
      const lane = (stopId) => page.locator(`.timeline-item[data-stop-id="${stopId}"] .transit-lane`).count();
      await page.click('#dayStrip [data-day-id="2"]');
      await page.locator('.timeline-item[data-stop-id="s2-1"]').waitFor();
      assert.deepEqual([await lane("s2-1"), await lane("s2-2")], [0, 1]);
    }),

    check("前一天／下一天的圖示：依關鍵字自動挑選", async (open) => {
      // [圖示, 標題, 當天景點]
      const cases = [
        ["plane", "抵達大阪"],
        ["castle", "大阪城・梅田"],
        ["park", "環球影城"],
        ["aquarium", "天保山海遊館"],
        ["food", "大阪", ["黑門市場", "通天閣", "木津市場"]],
        ["temple", "京都"],
        ["onsen", "有馬溫泉"],
        ["wave", "神戶港"],
        ["city", "北海道・札幌"],
        ["city", "香港"],
        ["pin", "Day 11"],
        ["shop", "Day 12", ["臨空城 Outlet"]],
        ["plane", "Day 13"]
      ];
      const days = cases.map(([, title, stops = []], i) => ({
        id: i + 1, date: "", shortTitle: title, title, area: "", summary: "", highlights: {}, photo: "",
        stops: stops.map((name, n) => ({ ...sampleTrip.days[4].stops[0], id: `k${i}-${n}`, title: name }))
      }));
      const page = await open({ trip: { ...sampleTrip, meta: { ...sampleTrip.meta, city: "osaka", hotels: [] }, days } });
      await page.tab("itinerary");
      const icons = [];
      for (let id = 1; id <= days.length; id += 1) {
        // Each day's button is on the page of the day next to it
        await page.click(`#dayStrip [data-day-id="${id === 1 ? 2 : id - 1}"]`);
        icons.push(await page.locator(`#dayPager [data-day-id="${id}"] svg`).getAttribute("data-icon"));
      }
      assert.deepEqual(icons, cases.map(([icon]) => icon));
    }),

    check("發票辨識：Gemini 與 OpenAI 的 key 都能用", async (open) => {
      const account = { uid: "u1", email: "me@example.com", displayName: "Me" };
      const settings = "users/u1/private/settings";
      const gemini = `AIza${"g".repeat(30)}`;
      const openai = `sk-proj-${"o".repeat(30)}`;
      const receipt = JSON.stringify({ title: "ローソン", title_zh: "羅森", total: 540, currency: "JPY", date: "2027-05-12", category: "餐飲", items: [] });
      const page = await open({ cloud: { account, user: account, docs: { [settings]: { geminiKey: gemini, updatedAt: 1 } } } });
      const stored = () => page.evaluate((p) => window.fakeCloud.docs[p], settings);
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      const calls = [];
      let answer = null; // OpenAI's next answers; a normal one when empty
      await page.route(/generativelanguage\.googleapis\.com|api\.openai\.com/, (route) => {
        const req = route.request();
        if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        const headers = req.headers();
        const isOpenAi = req.url().includes("api.openai.com");
        calls.push({ to: isOpenAi ? "openai" : "gemini", key: isOpenAi ? headers.authorization : headers["x-goog-api-key"], body: req.postDataJSON() });
        const special = isOpenAi && answer && answer.shift();
        if (special && special.hidden) return route.abort(); // what the browser makes of an answer without CORS headers
        if (special) return route.fulfill({ status: special.status, json: { error: special.error }, headers: cors });
        return route.fulfill({
          headers: cors,
          json: isOpenAi
            ? { choices: [{ finish_reason: "stop", message: { content: receipt } }] }
            : { candidates: [{ content: { parts: [{ text: receipt }] } }] }
        });
      });
      const scan = () => page.setInputFiles("#ledgerScanInput", path.join(__dirname, "../assets/icon-180.png"));
      const imported = async () => {
        await page.click("#receiptReviewModal.is-open [data-rr-import]");
        assert.match(await page.innerText("#ledgerForm [data-entry-amount]"), /540/);
      };
      const row = (name) => page.locator(`[data-scan-provider="${name}"]`);
      const status = page.locator("[data-scan-key-status]");
      const saveKey = async (name, key) => {
        await row(name).locator("[data-scan-key-edit]").evaluate((el) => el.click());
        await page.fill("#askInput", key);
        await page.click("#askOkBtn");
      };

      // 原本就有 Gemini key 的人：照舊
      await page.tab("budget");
      await page.click("#ledgerFab");
      await page.waitForFunction(() => /Gemini・已同步/.test(document.querySelector("[data-scan-key-status]").textContent));
      await scan();
      await imported();
      assert.deepEqual(calls.map((c) => [c.to, c.key]), [["gemini", gemini]]);

      // 加入 OpenAI key：改用 OpenAI，Gemini 的 key 還在
      await saveKey("openai", "AIzaNotAnOpenAiKey0000000000");
      assert.match(await page.toast(), /sk- 開頭/);
      await saveKey("openai", openai);
      assert.match(await status.textContent(), /使用 OpenAI/);
      const { geminiKey, openaiKey, scanProvider } = await stored();
      assert.deepEqual({ geminiKey, openaiKey, scanProvider }, { geminiKey: gemini, openaiKey: openai, scanProvider: "openai" });
      calls.length = 0;
      await scan();
      await imported();
      assert.deepEqual(calls.map((c) => [c.to, c.key]), [["openai", `Bearer ${openai}`]]);
      assert.match(calls[0].body.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);

      // 不收這個設定 → 換簡單的問法；沒有這個模型 → 換下一個
      calls.length = 0;
      answer = [{ status: 400, error: { message: "Unsupported parameter" } }, { status: 404, error: { code: "model_not_found" } }];
      await scan();
      await imported();
      assert.equal(calls.length, 3);
      assert.equal(calls[1].body.model, calls[0].body.model);
      assert.equal(calls[1].body.reasoning_effort, undefined);
      assert.notEqual(calls[2].body.model, calls[0].body.model);

      // 沒有儲值：說清楚，不再試其他模型
      calls.length = 0;
      answer = [{ status: 429, error: { code: "insufficient_quota", message: "You exceeded your current quota" } }];
      await scan();
      await page.locator("[data-scan-overlay].is-error").getByText("請到 OpenAI 儲值").waitFor();
      assert.equal(calls.length, 1);
      await page.click("[data-scan-cancel]");

      // key 無效時 OpenAI 的回答被瀏覽器擋住：不能只說網路有問題
      answer = [{ hidden: true }, { hidden: true }, { hidden: true }];
      await scan();
      await page.locator("[data-scan-overlay].is-error").getByText("API key 可能無效").waitFor();
      assert.equal(await page.isVisible("[data-scan-rekey]"), true);
      await page.click("[data-scan-cancel]");

      // 切回 Gemini，再移除 Gemini → 自動用剩下的 OpenAI
      await row("gemini").locator("[data-scan-key-use]").evaluate((el) => el.click());
      assert.match(await status.textContent(), /使用 Gemini/);
      await row("gemini").locator("[data-scan-key-remove]").evaluate((el) => el.click());
      await page.click("#askOkBtn");
      await page.waitForFunction(() => /使用 OpenAI/.test(document.querySelector("[data-scan-key-status]").textContent));
      assert.equal((await stored()).geminiKey, "");
      assert.equal(JSON.stringify(await page.state()).includes(openai), false, "key 不進行程資料");
    }),

    check("分享給別人看：不能修改", async (open) => {
      const payload = Buffer.from(JSON.stringify({ v: 2, o: "", b: 1, at: Date.now(), s: sampleTrip })).toString("base64url");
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
      await page.tab("essentials");
      assert.equal(await page.isVisible("#aiImportBtn"), false);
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
