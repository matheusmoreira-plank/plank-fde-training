import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The customer a build serves (src/lib/config.ts), inlined into the
  // server's and the browser's code alike, so a tenant is a build.
  env: { CUSTOMER: process.env.CUSTOMER || "fieldstone-supply" },
  // An image's build (Dockerfile) asks for the standalone server, with only
  // the files its routes import, traced from the monorepo's root.
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? {
        output: "standalone" as const,
        outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
      }
    : {}),
  cacheComponents: true,
  partialPrefetching: true,
  // A recording reaches attachRecording through a Server Action, whose body
  // is 1 MB by default. src/proxy.ts runs before every page, so Next.js also
  // buffers the body for it, up to 10 MB by default, which would cut a larger
  // recording short; both get room for 50 MB and the form's own bytes.
  experimental: {
    serverActions: { bodySizeLimit: "55mb" },
    proxyClientMaxBodySize: "55mb",
  },
  // ffmpeg-static finds its binary beside its own file, so it runs from
  // node_modules rather than a bundle. The binary isn't imported, so it's
  // traced into the request page's function by hand, for its recordings.
  // DuckDB loads a native binding of its own, and ExcelJS and unpdf run as
  // published, so the three stay outside the bundle too.
  serverExternalPackages: [
    "ffmpeg-static",
    "@duckdb/node-api",
    "@duckdb/node-bindings",
    "exceljs",
  ],
  outputFileTracingIncludes: {
    "/requests/\\[id\\]": [
      "./node_modules/ffmpeg-static/ffmpeg",
      "../../node_modules/.pnpm/ffmpeg-static@*/node_modules/ffmpeg-static/ffmpeg",
    ],
  },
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
