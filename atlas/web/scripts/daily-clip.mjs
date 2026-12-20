#!/usr/bin/env node
// Films the /clip page (last 24 hours of earthquakes) into a 10-second MP4 and, with --post,
// publishes it to X with a short Turkish summary.
//
//   node scripts/daily-clip.mjs [--url https://…] [--serve out] [--out clips] [--end ISO] [--post] [--dry-run]
//
// --url    site that serves /clip (default $CLIP_URL or https://deprem-atlas.muhtalip.workers.dev)
// --serve  serve this static export folder locally instead (e.g. `out` after STATIC_EXPORT=1 next build)
// --post   upload to X; needs X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET (OAuth 1.0a user context)
// Needs ffmpeg on PATH and Playwright's Chromium (`npx playwright install chromium`), or CHROME_PATH.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const flag = (name) => args.includes(`--${name}`);

const OUT = path.resolve(opt("out", "clips"));
const END = opt("end", null);
const POST = flag("post") && !flag("dry-run");
const STILLS = opt("stills", null)?.split(",").map(Number) ?? null; // check a few frames without encoding
const SITE_TEXT = opt("site", process.env.CLIP_SITE ?? "deprem-atlas.muhtalip.workers.dev");
const W = 1280, H = 720, SCALE = 1.5; // 1920×1080 output

function log(...a) { console.log(new Date().toISOString(), ...a); }

// ---------- static server for --serve ----------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".bin": "application/octet-stream", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain" };
function serve(dir) {
  const root = path.resolve(dir);
  const srv = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/\/$/, "") || "/";
    let f = path.join(root, p);
    if (!f.startsWith(root)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(f + ".html")) f += ".html";
    else if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    if (!fs.existsSync(f)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] ?? "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok({ srv, url: `http://127.0.0.1:${srv.address().port}` })));
}

// ---------- recording ----------
async function record(base, file) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ["--enable-webgl", "--ignore-gpu-blocklist", "--use-angle=default"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
    page.on("pageerror", (e) => log("page error:", e.message));
    const q = new URLSearchParams({ render: "1", site: SITE_TEXT, ...(END ? { end: END } : {}) });
    await page.goto(`${base.replace(/\/$/, "")}/clip?${q}`, { waitUntil: "networkidle", timeout: 120e3 });
    await page.waitForFunction(() => window.__clip?.ready && window.__clip.status !== "loading", null, { timeout: 120e3 });
    const status = await page.evaluate(() => window.__clip.status);
    if (status !== "ok") throw new Error("clip page could not load the earthquake feeds");
    // let terrain and fonts settle
    await page.evaluate(() => window.__clip.frame(0));
    await page.waitForTimeout(1500);
    const summary = await page.evaluate(() => window.__clip.summary);
    const { duration, fps } = await page.evaluate(() => ({ duration: window.__clip.duration, fps: window.__clip.fps }));
    if (STILLS) {
      for (const t of STILLS) {
        await page.evaluate((t) => new Promise((ok) => { window.__clip.frame(t); requestAnimationFrame(() => requestAnimationFrame(ok)); }), t);
        await page.screenshot({ path: file.replace(/\.mp4$/, `-t${t}.jpg`), type: "jpeg", quality: 90 });
      }
      return summary;
    }
    const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", `${fps}`, "-c:v", "mjpeg", "-i", "-",
      "-c:v", "libx264", "-preset", "slow", "-crf", "19", "-pix_fmt", "yuv420p", "-r", `${fps}`, "-movflags", "+faststart", file],
      { stdio: ["pipe", "inherit", "inherit"] });
    const done = new Promise((ok, bad) => ff.on("close", (c) => (c === 0 ? ok() : bad(new Error(`ffmpeg exited ${c}`)))));
    const n = Math.round(duration * fps);
    for (let i = 0; i < n; i++) {
      await page.evaluate((t) => new Promise((ok) => { window.__clip.frame(t); requestAnimationFrame(() => requestAnimationFrame(ok)); }), i / fps);
      const jpg = await page.screenshot({ type: "jpeg", quality: 92 });
      if (!ff.stdin.write(jpg)) await new Promise((ok) => ff.stdin.once("drain", ok));
      if (i % 60 === 0) log(`frame ${i}/${n}`);
    }
    ff.stdin.end();
    await done;
    return summary;
  } finally {
    await browser.close();
  }
}

// ---------- post text ----------
const TZ = "Europe/Istanbul";
const fmt = (iso, o) => new Intl.DateTimeFormat("tr-TR", { timeZone: TZ, ...o }).format(new Date(iso));
const mag = (m) => m.toFixed(1).replace(".", ",");

export function postText(s, site) {
  const day = fmt(s.end, { day: "numeric", month: "long" });
  const lines = [];
  if (!s.count) lines.push(`Son 24 saatte Türkiye ve çevresinde M2,5 ve üzeri deprem kaydedilmedi (${day}).`);
  else {
    lines.push(`Son 24 saatte Türkiye ve çevresinde M2,5 ve üzeri ${s.count} deprem (${day}).`);
    const parts = [`M3+: ${s.m3}`];
    if (s.m4) parts.push(`M4+: ${s.m4}`);
    lines.push(parts.join(" · "));
    if (s.largest) lines.push(`En büyüğü: M${mag(s.largest.mag)} ${s.largest.place}, ${fmt(s.largest.time, { hour: "2-digit", minute: "2-digit", hour12: false })} TSİ, ${Math.round(s.largest.depth)} km derinlik.`);
  }
  lines.push("", "Veri: USGS, EMSC (otomatik ön çözümler).", `Atlas: https://${site}`, "#deprem");
  return lines.join("\n");
}

// ---------- X API (OAuth 1.0a user context) ----------
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function oauthHeader(method, url, query = {}) {
  const k = { key: process.env.X_API_KEY, secret: process.env.X_API_SECRET, token: process.env.X_ACCESS_TOKEN, tsecret: process.env.X_ACCESS_SECRET };
  if (!k.key || !k.secret || !k.token || !k.tsecret) throw new Error("X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN and X_ACCESS_SECRET must be set");
  const o = { oauth_consumer_key: k.key, oauth_nonce: crypto.randomBytes(16).toString("hex"), oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: `${Math.floor(Date.now() / 1000)}`, oauth_token: k.token, oauth_version: "1.0" };
  // JSON and multipart bodies are not part of the signature; only oauth and query parameters are
  const all = { ...o, ...query };
  const norm = Object.keys(all).sort().map((x) => `${enc(x)}=${enc(all[x])}`).join("&");
  const baseStr = [method.toUpperCase(), enc(url), enc(norm)].join("&");
  o.oauth_signature = crypto.createHmac("sha1", `${enc(k.secret)}&${enc(k.tsecret)}`).update(baseStr).digest("base64");
  return "OAuth " + Object.keys(o).sort().map((x) => `${enc(x)}="${enc(o[x])}"`).join(", ");
}

async function xfetch(method, url, { query, json, form } = {}) {
  const full = query ? `${url}?${new URLSearchParams(query)}` : url;
  const headers = { Authorization: oauthHeader(method, url, query) };
  let body;
  if (json) { headers["Content-Type"] = "application/json"; body = JSON.stringify(json); }
  if (form) body = form;
  const r = await fetch(full, { method, headers, body });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}

async function uploadVideo(file) {
  const buf = fs.readFileSync(file);
  const init = await xfetch("POST", "https://api.x.com/2/media/upload/initialize",
    { json: { media_type: "video/mp4", total_bytes: buf.length, media_category: "tweet_video" } });
  const id = init.data.id;
  const CH = 4 * 1024 * 1024;
  for (let i = 0, seg = 0; i < buf.length; i += CH, seg++) {
    const form = new FormData();
    form.append("segment_index", `${seg}`);
    form.append("media", new Blob([buf.subarray(i, i + CH)], { type: "application/octet-stream" }), "chunk");
    await xfetch("POST", `https://api.x.com/2/media/upload/${id}/append`, { form });
  }
  let fin = await xfetch("POST", `https://api.x.com/2/media/upload/${id}/finalize`);
  let info = fin.data?.processing_info;
  while (info && (info.state === "pending" || info.state === "in_progress")) {
    await new Promise((ok) => setTimeout(ok, (info.check_after_secs ?? 3) * 1000));
    const st = await xfetch("GET", "https://api.x.com/2/media/upload", { query: { command: "STATUS", media_id: id } });
    info = st.data?.processing_info;
  }
  if (info?.state === "failed") throw new Error(`X video processing failed: ${JSON.stringify(info)}`);
  return id;
}

async function post(text, mediaId) {
  const r = await xfetch("POST", "https://api.x.com/2/tweets", { json: { text, media: { media_ids: [mediaId] } } });
  return r.data;
}

// ---------- main ----------
async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  let base = opt("url", process.env.CLIP_URL ?? "https://deprem-atlas.muhtalip.workers.dev");
  let srv = null;
  if (opt("serve", null)) { const s = await serve(opt("serve")); srv = s.srv; base = s.url; }
  const stamp = (END ? new Date(END) : new Date()).toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const file = path.join(OUT, `deprem-24s-${stamp}.mp4`);
  try {
    log("recording", base);
    const summary = await record(base, file);
    const text = postText(summary, SITE_TEXT);
    fs.writeFileSync(file.replace(/\.mp4$/, ".json"), JSON.stringify({ summary, text }, null, 2));
    if (STILLS) { log("stills written next to", file); return; }
    log("video:", file, `${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
    log("text:\n" + text);
    if (POST) {
      const mediaId = await uploadVideo(file);
      const tw = await post(text, mediaId);
      log("posted:", `https://x.com/i/status/${tw.id}`);
      fs.appendFileSync(path.join(OUT, "posted.log"), `${new Date().toISOString()} ${tw.id} ${path.basename(file)}\n`);
    }
  } finally {
    srv?.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
