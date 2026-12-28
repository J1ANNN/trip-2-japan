// Opens the app in a phone-sized browser, served from this folder, with no real network:
// the exchange rate is answered here and everything else outside (fonts, maps, Firebase)
// is refused, the same as being offline.
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const sampleTrip = require("./sample-trip");

const ROOT = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg" };
const BEFORE_TRIP = "2027-04-25T10:00:00+08:00";

let server;
let servedVersion = ""; // set to pretend a newer version was deployed
let browser;
let baseUrl;

async function start() {
  server = http.createServer(async (req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = path.join(ROOT, name === "/" ? "index.html" : name);
    try {
      if (!file.startsWith(ROOT + path.sep)) throw new Error("outside");
      let body = await fs.readFile(file);
      if (servedVersion && name === "/sw.js") body = String(body).replace(/-v\d+"/, `-${servedVersion}"`);
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
}

async function stop() {
  await browser?.close();
  server?.close();
}

// Returns a page with a few shortcuts. Any script error or unexpected question fails the test.
// trip: what this phone has stored (null: a new phone). saved: raw localStorage items instead.
// weather: (query) => Open-Meteo's "current" answer, plus "hourly" and "daily" if wanted
// (left out: no answer, like being offline).
// cloud: { account, user, docs } answers in place of Firebase (tests/fake-firebase).
async function openApp(t, options = {}) {
  const { now = BEFORE_TRIP, hash = "", trip = sampleTrip, rate = 0.2049, colorScheme = "light", serviceWorkers = "block", cloud = null, weather = null } = options;
  const saved = options.saved || (trip && { trip2japan_state_v6: JSON.stringify(trip) });
  const context = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers, timezoneId: "Asia/Taipei", locale: "zh-TW", colorScheme });
  t.after(() => context.close());
  const problems = [];
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("dialog", (d) => {
    problems.push(`跳出瀏覽器的對話框：${d.message()}`);
    d.accept();
  });
  await page.clock.setFixedTime(new Date(now));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    if (rate && route.request().url().includes("currency-api")) {
      return route.fulfill({ json: { date: now.slice(0, 10), jpy: { twd: rate } }, headers: { "access-control-allow-origin": "*" } });
    }
    const asked = new URL(route.request().url());
    if (weather && asked.host === "api.open-meteo.com") {
      const { hourly, daily, ...current } = weather(asked.searchParams);
      return route.fulfill({ json: { current, hourly, daily }, headers: { "access-control-allow-origin": "*" } });
    }
    const sdk = cloud && /firebasejs\/.*\/(firebase-\w+\.js)$/.exec(route.request().url());
    if (sdk) {
      return route.fulfill({
        path: path.join(__dirname, "fake-firebase", sdk[1]),
        contentType: "text/javascript",
        headers: { "access-control-allow-origin": "*" }
      });
    }
    return route.abort();
  });
  if (cloud) {
    await page.addInitScript((c) => {
      window.fakeCloud = { user: null, docs: {}, writes: [], ...c };
    }, cloud);
  }
  if (saved) {
    await page.addInitScript((items) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      Object.entries(items).forEach(([key, value]) => localStorage.setItem(key, value));
    }, saved);
  }
  await page.goto(baseUrl + hash);
  await page.waitForFunction(() => window.TripApp && document.querySelector("#dayStrip").children.length > 0);

  return Object.assign(page, {
    problems,
    state: () => page.evaluate(() => JSON.parse(JSON.stringify(window.TripApp.getState()))),
    tab: (name) => page.locator(`#mobileTabbar [data-tab="${name}"]`).click(),
    toast: () => page.locator("#toast").innerText(),
    longPress: async (selector) => {
      const target = page.locator(selector).first();
      // Press only once the page has stopped gliding and nothing (a sticky bar) covers the target
      let box = null;
      for (let last = null, tries = 0; ; tries += 1) {
        assert.ok(tries < 20, `${selector} 一直沒有停下來`);
        box = await target.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          if (el.contains(document.elementFromPoint(x + width / 2, y + height / 2))) return { x, y, width, height };
          el.scrollIntoView({ block: "center", behavior: "instant" });
          return null;
        });
        if (box && JSON.stringify(box) === last) break;
        last = JSON.stringify(box);
        await page.waitForTimeout(250);
      }
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(750);
      await page.mouse.up();
    }
  });
}

function deploy(version) {
  servedVersion = version;
}

module.exports = { start, stop, openApp, deploy };
