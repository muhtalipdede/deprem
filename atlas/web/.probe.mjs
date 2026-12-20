import { chromium } from "@playwright/test";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-angle=swiftshader","--enable-unsafe-swiftshader"] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on("console", m => { if (m.type()==="error"||m.type()==="warning") console.log(m.type(), m.text().slice(0,600)); });
await p.goto("http://localhost:3100/");
await p.waitForTimeout(12000);
await p.click("[data-testid=stories-open]"); await p.waitForTimeout(800);
await p.click("[data-testid=story-kahramanmaras-2023]"); await p.waitForTimeout(5000);
await p.evaluate(() => window.__story.getState().set({ playing: false, u: 3.3 }));
await p.waitForTimeout(1000);
console.log(await p.evaluate(() => {
  const sc = window.__atlasGL.scene; const o = sc.getObjectByName("story-events");
  if (!o) return "no object";
  const g = o.geometry; return JSON.stringify({ visible: o.visible, n: g.getAttribute("position").count, drawRange: g.drawRange, bs: g.boundingSphere,
    p0: Array.from(g.getAttribute("position").array.slice(0, 6)), u: Array.from(g.getAttribute("aU").array.slice(-3)), mat: o.material.type, uni: o.material.uniforms.uNow.value, sc: o.material.uniforms.uScale.value,
    parentScale: o.parent?.scale, progs: window.__atlasGL.gl.info.programs?.length });
}));
await b.close();
