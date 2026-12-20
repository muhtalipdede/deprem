import { expect, test, type Page } from "@playwright/test";

const state = (page: Page, expr: string) => page.evaluate(`(() => { const s = window.__atlas.getState(); return ${expr}; })()`);

async function ready(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByTestId("mode-tabs")).toBeVisible();
  await page.waitForFunction(() => (window as any).__atlas?.getState().recon?.structures?.length > 0, null, { timeout: 120_000 });
  await page.waitForFunction(() => (window as any).__atlas?.getState().points?.n > 100_000, null, { timeout: 120_000 });
  return errors;
}

test("loads real catalog and the default national reconstruction (Turkish UI)", async ({ page }) => {
  const errors = await ready(page);
  await expect(page.getByTestId("app-title")).toHaveText("Türkiye 3B Sismik Atlas");
  expect(await state(page, "s.recon.origin")).toBe("precomputed");
  expect(await state(page, "s.layers.volumes && !s.layers.points")).toBe(true); // volumes by default, points off
  expect(await state(page, "s.exaggeration")).toBe(5);
  await expect(page.getByTestId("disclaimer")).toContainText("deprem tahmini yapmaz");
  await expect(page.locator("canvas").first()).toBeVisible();
  // the WebGL canvas must contain rendered pixels (not just the clear colour)
  const lit = await page.evaluate(() => {
    const c = document.querySelector("canvas") as HTMLCanvasElement;
    const g = document.createElement("canvas"); g.width = 64; g.height = 64;
    const ctx = g.getContext("2d")!; ctx.drawImage(c, 0, 0, 64, 64);
    const d = ctx.getImageData(0, 0, 64, 64).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 90) n++;
    return n;
  });
  expect(lit).toBeGreaterThan(50);
  expect(errors).toEqual([]);
});

test("language toggle switches to English", async ({ page, isMobile }) => {
  await ready(page);
  await page.getByTestId("lang-en").click();
  await expect(page.getByTestId("app-title")).toHaveText("Türkiye 3D Seismic Atlas");
  await expect(page.getByTestId("disclaimer")).toContainText("does not predict earthquakes");
  if (!isMobile) await expect(page.getByTestId("control-panel")).toContainText("Vertical exaggeration");
});

test("region preset loads a higher-resolution regional reconstruction", async ({ page, isMobile }) => {
  await ready(page);
  if (isMobile) await page.getByTestId("menu-toggle").click();
  await page.getByTestId("region-kahramanmaras").click();
  await page.waitForFunction(() => (window as any).__atlas.getState().recon?.label === "kahramanmaras");
  const res = await state(page, "s.recon.meta.grid.dx");
  expect(res).toBeLessThan(2);
  expect(await state(page, "s.recon.structures.length")).toBeGreaterThan(0);
});

test("threshold change re-extracts isosurfaces in the worker", async ({ page, isMobile }) => {
  await ready(page);
  const before = await state(page, "s.recon.meta.isosurface.tau_per_km3");
  await page.evaluate(() => { const s = (window as any).__atlas.getState(); s.setParams({ threshold: 0.3 }); });
  await page.evaluate(() => (window as any).__atlas.getState().set({ reconStatus: { state: "idle", progress: 0 } }));
  // drive through the UI: committing the slider triggers re-thresholding
  const slider = page.getByTestId("threshold");
  if (isMobile) await page.getByTestId("menu-toggle").click();
  await page.getByTestId("section-recon").click(); // advanced section is collapsed by default
  await slider.focus(); await page.keyboard.press("ArrowRight"); await page.keyboard.up("ArrowRight");
  await page.waitForFunction((b) => (window as any).__atlas.getState().recon?.meta?.isosurface?.tau_per_km3 !== b, before, { timeout: 90_000 });
  expect(await state(page, "s.recon.origin")).toBe("preview");
  expect(await state(page, "s.recon.structures.length")).toBeGreaterThan(0);
});

test("vertical exaggeration and layer toggles", async ({ page, isMobile }) => {
  await ready(page);
  if (isMobile) await page.getByTestId("menu-toggle").click();
  await page.getByTestId("section-display").click(); // "Görünüm" is collapsed by default
  await page.getByTestId("exaggeration").getByText("10×").click();
  expect(await state(page, "s.exaggeration")).toBe(10);
  await expect(page.getByTestId("scale-hud")).toContainText("×10");
  await page.getByTestId("layer-points").check();
  expect(await state(page, "s.layers.points")).toBe(true);
});

test("cross-section tool produces a 2D section chart", async ({ page, isMobile }) => {
  test.skip(isMobile, "pointer drawing is exercised on desktop");
  await ready(page);
  await page.getByTestId("view-top").click();
  await page.waitForTimeout(2500);
  await page.getByText(/^Kesit$/).first().click();
  await page.getByTestId("draw-section").click();
  const box = (await page.locator("canvas").first().boundingBox())!;
  const cx = box.x + box.width * 0.62, cy = box.y + box.height * 0.55;
  await page.mouse.click(cx - 160, cy + 20);
  await page.mouse.click(cx + 160, cy - 20);
  await expect(page.getByTestId("section-chart")).toBeVisible();
  await expect(page.getByTestId("section-chart")).toContainText(/olay|events/);
});

test("timeline playback advances time", async ({ page }) => {
  await ready(page);
  await page.getByTestId("timeline-toggle").click();
  await expect(page.getByTestId("timeline")).toBeVisible();
  await page.evaluate(() => { const s = (window as any).__atlas.getState(); s.setTimeline({ t: 17000, step: "year" }); });
  await page.getByTestId("timeline-play").click();
  await page.waitForFunction(() => (window as any).__atlas.getState().timeline.t > 17300, null, { timeout: 30_000 });
  await expect(page.getByTestId("timeline")).toContainText(/tahmin|prediction/);
});

test("mobile layout: panel is a drawer", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile only");
  await ready(page);
  const panel = page.getByTestId("control-panel");
  await page.getByTestId("menu-toggle").click();
  await expect(panel).toBeInViewport();
  await page.screenshot({ path: "test-results/mobile.png" });
});

test("earthquake story replays a real sequence with mainshock wave fronts", async ({ page }) => {
  const errors = await ready(page);
  await page.getByTestId("stories-open").click();
  await expect(page.getByTestId("story-gallery")).toBeVisible();
  await page.getByTestId("story-kahramanmaras-2023").click();
  await expect(page.getByTestId("story-bar")).toBeVisible();
  await page.waitForFunction(() => (window as any).__story.getState().data?.n > 10_000, null, { timeout: 60_000 });
  // intro: tectonic setting with plate motion computed at the epicentre
  await expect(page.getByTestId("story-intro")).toContainText(/Doğu Anadolu Fayı/);
  await expect(page.getByTestId("story-intro")).toContainText("mm/yıl");
  await page.getByTestId("story-start").click();
  await expect(page.getByTestId("story-intro")).toHaveCount(0);
  expect(await state(page, "s.exaggeration")).toBe(2); // story mode avoids stretching deep events
  const meta = await page.evaluate(() => (window as any).__story.getState().active.mainshock);
  expect(meta.magnitude).toBeGreaterThanOrEqual(7.5); // the largest catalogued event, not a typed-in value
  await page.evaluate(() => (window as any).__story.getState().set({ playing: false, u: 0.1 }));
  await expect(page.getByTestId("story-clock")).toContainText(/sn|s/);
  await expect(page.getByTestId("story-bar")).toContainText("P");
  // Coulomb stress model: loaded map + validation shown after the mainshock (desktop side panel)
  await page.waitForFunction(() => !!(window as any).__story.getState().stress?.map?.values?.length, null, { timeout: 30_000 });
  if (!(page.viewportSize()!.width < 768)) await expect(page.getByTestId("stress-info")).toContainText("Coulomb");
  // replay advances when playing
  await page.evaluate(() => (window as any).__story.getState().set({ u: 2, playing: true }));
  await page.waitForFunction(() => (window as any).__story.getState().u > 2.2, null, { timeout: 30_000 });
  await page.getByTestId("story-close").click();
  await expect(page.getByTestId("story-bar")).toHaveCount(0);
  expect(await state(page, "s.exaggeration")).toBe(5);
  expect(errors).toEqual([]);
});

test("fault fly-through moves along the North Anatolian Fault; plate legend shown", async ({ page }) => {
  const errors = await ready(page);
  await page.evaluate(() => (window as any).__atlas.getState().setLayer("plates", true)); // plates are off by default
  await expect(page.getByTestId("plates-legend")).toBeAttached();
  await page.getByTestId("fly-select").selectOption("naf");
  await expect(page.getByTestId("fly-bar")).toBeVisible();
  await page.waitForFunction(() => (window as any).__fly?.getState().s > 20, null, { timeout: 30_000 });
  await page.getByTestId("fly-close").click();
  await expect(page.getByTestId("fly-bar")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("seismic-gap layer colours faults by slip deficit with lower-bound caveats", async ({ page }) => {
  const errors = await ready(page);
  await page.waitForFunction(() => (window as any).__atlas.getState().assets.gaps?.faults?.length > 100, null, { timeout: 30_000 });
  await page.evaluate(() => (window as any).__atlas.getState().setLayer("gaps", true));
  await expect(page.getByTestId("gaps-legend")).toBeAttached();
  await expect(page.getByTestId("gaps-legend")).toContainText("1900");
  const g = await page.evaluate(() => {
    const d = (window as any).__atlas.getState().assets.gaps;
    const ev = d.events.find((e: any) => e.year === 1999 && e.mw >= 7.5);
    return { ev: !!ev, method: ev?.rupture_method, fromScene: !!(window as any).__atlasGL.scene.getObjectByName("gaps") };
  });
  expect(g.ev).toBe(true); // 1999 İzmit from USGS, not typed in
  expect(g.method).toMatch(/^story_model/);
  expect(g.fromScene).toBe(true);
  expect(errors).toEqual([]);
});

test("patterns panel shows tested patterns with verdicts and the NAF migration on the map", async ({ page }) => {
  const errors = await ready(page);
  await page.getByTestId("patterns-open").click();
  await expect(page.getByTestId("pattern-foreshocks")).toBeVisible({ timeout: 30_000 });
  // verdicts come from the build, not typed in: Omori holds, quiescence does not
  await expect(page.getByTestId("pattern-omori").locator("[data-verdict]")).toHaveAttribute("data-verdict", "holds");
  await expect(page.getByTestId("pattern-quiescence").locator("[data-verdict]")).toHaveAttribute("data-verdict", "does_not_hold");
  await page.getByTestId("pattern-naf-show").click();
  await expect(page.getByTestId("patterns-panel")).toHaveCount(0);
  await expect(page.getByTestId("naf-chip")).toBeVisible();
  expect(await page.evaluate(() => !!(window as any).__atlasGL.scene.getObjectByName("naf-migration"))).toBe(true);
  await page.getByTestId("naf-chip-close").click();
  await expect(page.getByTestId("naf-chip")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("2027 forecast panel shows tested probabilities and the map layer", async ({ page }) => {
  const errors = await ready(page);
  await page.getByTestId("forecast-open").click();
  await expect(page.getByTestId("forecast-totals")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("forecast-totals")).toContainText("M≥7");
  const d = await page.evaluate(async () => (await fetch("/data/forecast.json")).json());
  expect(d.test.years[0]).toBe(2014);            // pseudo-prospective test is part of the build
  const p6 = d.totals["6.0"].p_region;
  expect(p6).toBeGreaterThan(0.2); expect(p6).toBeLessThan(0.9);
  expect(d.totals["7.0"].p_region).toBeLessThan(p6);
  await page.getByTestId("forecast-show").click();
  await expect(page.getByTestId("forecast-chip")).toBeVisible();
  expect(await page.evaluate(() => !!(window as any).__atlasGL.scene.getObjectByName("forecast"))).toBe(true);
  await page.getByTestId("forecast-toggle").click();
  await page.getByTestId("forecast-chip-close").click();
  await expect(page.getByTestId("forecast-chip")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("live mode merges USGS + EMSC and shows 7-day aftershock probabilities", async ({ page }) => {
  // deterministic feeds: an M6.1 two days ago with aftershocks, reported by both agencies
  const now = Date.now(), H = 3600e3;
  const usgs = { type: "FeatureCollection", features: [
    { id: "us1", properties: { mag: 6.1, time: now - 48 * H, place: "10 km N of Sındırgı, Turkey" }, geometry: { coordinates: [28.18, 39.33, 10] } },
    { id: "us2", properties: { mag: 4.3, time: now - 30 * H, place: "12 km N of Sındırgı, Turkey" }, geometry: { coordinates: [28.2, 39.3, 8] } },
  ] };
  const emsc = { type: "FeatureCollection", features: [
    { id: "e1", properties: { mag: 6.0, time: new Date(now - 48 * H + 5000).toISOString(), lat: 39.32, lon: 28.17, depth: 11, flynn_region: "WESTERN TURKEY" } },
    ...[1, 3, 6, 10, 20].map((h, i) => ({ id: `e${i + 2}`, properties: { mag: 4.0 + i * 0.1, time: new Date(now - 48 * H + h * H).toISOString(), lat: 39.3 + i * 0.01, lon: 28.2, depth: 9, flynn_region: "WESTERN TURKEY" } })),
  ] };
  await page.route("https://earthquake.usgs.gov/**", (r) => r.fulfill({ json: usgs, headers: { "access-control-allow-origin": "*" } }));
  await page.route("https://www.seismicportal.eu/**", (r) => r.fulfill({ json: emsc, headers: { "access-control-allow-origin": "*" } }));
  const errors = await ready(page);
  await page.getByTestId("live-open").click();
  await expect(page.getByTestId("live-panel")).toBeVisible();
  // 2 USGS + 6 EMSC, one duplicate mainshock removed
  await expect(page.getByTestId("live-status")).toContainText("7 olay");
  const seq = page.getByTestId("live-seq").first();
  await expect(seq).toContainText("M6,0");
  await expect(seq).toContainText("M≥5");
  await expect(seq).toContainText(/%\d/);
  await page.getByTestId("live-model").locator("summary").click();
  await expect(page.getByTestId("live-examples")).toContainText("2023");
  await expect(page.getByTestId("live-panel")).toContainText("tahmin değildir");
  expect(errors).toEqual([]);
});
