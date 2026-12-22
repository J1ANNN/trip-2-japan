// Opens the app in a phone-sized browser, served from this folder, with no real network:
// the exchange rate is answered here and everything else outside (fonts, maps, Firebase)
// is refused, the same as being offline.
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, devices } = require("playwright");

const ROOT = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg" };
const BEFORE_TRIP = "2026-12-20T10:00:00+08:00";

let server;
let browser;
let baseUrl;

async function start() {
  server = http.createServer(async (req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = path.join(ROOT, name === "/" ? "index.html" : name);
    try {
      if (!file.startsWith(ROOT + path.sep)) throw new Error("outside");
      const body = await fs.readFile(file);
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
async function openApp(t, { now = BEFORE_TRIP, hash = "", saved = null, rate = 0.2049, colorScheme = "light" } = {}) {
  const context = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block", timezoneId: "Asia/Taipei", locale: "zh-TW", colorScheme });
  t.after(() => context.close());
  const problems = [];
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("dialog", (d) => {
    problems.push(`跳出詢問：${d.message()}`);
    d.accept();
  });
  await page.clock.setFixedTime(new Date(now));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    if (rate && route.request().url().includes("currency-api")) {
      return route.fulfill({ json: { date: now.slice(0, 10), jpy: { twd: rate } }, headers: { "access-control-allow-origin": "*" } });
    }
    return route.abort();
  });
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
      await target.scrollIntoViewIfNeeded();
      await target.hover();
      await page.mouse.down();
      await page.waitForTimeout(750);
      await page.mouse.up();
    }
  });
}

module.exports = { start, stop, openApp };
