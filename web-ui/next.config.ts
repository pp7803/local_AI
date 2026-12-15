import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.TESTAI_LAN_ORIGIN ? ".next-lan" : ".next",
  cacheComponents: true,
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
