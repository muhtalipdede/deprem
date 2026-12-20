import { defineConfig, devices } from "@playwright/test";

// WebGL runs on SwiftShader in headless CI. Set CHROME_PATH to use a system Chrome instead of the bundled Chromium.
const launchOptions = {
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
};
const port = Number(process.env.PORT || 3100);

export default defineConfig({
  testDir: "./tests",
  timeout: 180_000,
  expect: { timeout: 60_000 },
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${port}`, launchOptions, screenshot: "only-on-failure" },
  webServer: { command: `npx next dev -p ${port}`, port, reuseExistingServer: true, timeout: 180_000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, launchOptions } },
    { name: "mobile", use: { ...devices["Pixel 7"], launchOptions } },
  ],
});
