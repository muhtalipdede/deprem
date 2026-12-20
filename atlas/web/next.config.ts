import type { NextConfig } from "next";

// STATIC_EXPORT=1 produces a fully static site (data from /public/data, no API).
const config = {
  output: process.env.STATIC_EXPORT === "1" ? "export" : undefined,
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
  reactStrictMode: true,
  images: { unoptimized: true },
  // keep `next dev` from writing agent instruction files into the repository
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [{ source: "/data/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }] }];
  },
};

export default config as NextConfig;
