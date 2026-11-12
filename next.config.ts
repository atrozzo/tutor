import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle (.next/standalone) for the Docker image.
  output: "standalone",
  // Text extraction libraries load PDF.js and its decoders at runtime;
  // let Node load them from node_modules instead of bundling them.
  serverExternalPackages: ["unpdf", "mammoth", "heic-convert"],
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
