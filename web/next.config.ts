import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Builds a small self-contained server for the desktop app.
  output: "standalone",
  // The parent folder has its own package-lock.json; do not treat it as the project root.
  outputFileTracingRoot: __dirname,
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
