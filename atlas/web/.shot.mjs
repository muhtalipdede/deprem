import { chromium } from "@playwright/test";
const [,, url, out, w, h, wait, steps] = process.argv;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
const logs = [];
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
page.on("response", (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForTimeout(+wait);
for (const s of JSON.parse(steps || "[]")) {
  if (s.click) await page.click(s.click);
  if (s.eval) await page.evaluate(s.eval);
  if (s.mouse) await page.mouse.click(s.mouse[0], s.mouse[1]);
  if (s.wait) await page.waitForTimeout(s.wait);
  if (s.shot) await page.screenshot({ path: s.shot });
}
await page.screenshot({ path: out });
console.log([...new Set(logs)].slice(0, 25).join("\n"));
await browser.close();
