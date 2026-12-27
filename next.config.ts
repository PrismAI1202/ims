import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Lets a phone on the same Wi-Fi load the dev server by its LAN address (dev only; ignored in production builds).
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*"],
  cacheComponents: true,
  // Screens that were merged into others keep working from old bookmarks, notifications and printed links.
  async redirects() {
    return [
      { source: "/process", destination: "/dashboard", permanent: false },
      { source: "/sync", destination: "/account", permanent: false },
      { source: "/users", destination: "/settings?tab=people", permanent: false },
      { source: "/purchase", destination: "/orders?kind=po", permanent: false },
      { source: "/dispatch", destination: "/orders?kind=dispatch", permanent: false },
      { source: "/qc", destination: "/quality?tab=inward", permanent: false },
      { source: "/qc/scrap", destination: "/quality?tab=firstqc", permanent: false },
      { source: "/pdi", destination: "/quality?tab=pdi", permanent: false },
      { source: "/firstoff", destination: "/quality", permanent: false },
      { source: "/rtv", destination: "/quality?tab=inward", permanent: false },
      { source: "/issue", destination: "/issue-desk", permanent: false },
      { source: "/returns", destination: "/issue-desk?tab=returns", permanent: false },
      { source: "/count", destination: "/stock?view=bins", permanent: false },
      { source: "/approvals", destination: "/stock?view=bins", permanent: false },
      { source: "/returnables", destination: "/fg?tab=crates", permanent: false },
      { source: "/equivalents", destination: "/bom/groups", permanent: false },
      { source: "/reports/variance", destination: "/bom", permanent: false },
    ];
  },
  experimental: {
    agentUpgrade: "security",
    // Forms may carry a certificate up to 5 MB (lib/uploads.ts); the default 1 MB stopped bigger ones before our own check could answer.
    serverActions: { bodySizeLimit: "6mb" },
  },
  ...(process.env.VERCEL ? {} : { output: "standalone" as const }), // slim self-contained build for the Docker image; Vercel builds its own output
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
