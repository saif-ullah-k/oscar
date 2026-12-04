import type { NextConfig } from "next";

/**
 * Bina Net builds TWO ways from one codebase.
 *
 *   BUILD_TARGET unset  -> server build for Cloud Run.
 *                          API routes under app/api/* are live.
 *                          output: "standalone" keeps the container small.
 *
 *   BUILD_TARGET=android -> static export into out/, which Capacitor wraps
 *                          into the APK. Static export CANNOT carry API
 *                          routes, so the Android build talks to the
 *                          deployed Cloud Run URL instead, via
 *                          NEXT_PUBLIC_SYNC_BASE_URL.
 *
 * The health worker's phone is the real target. The web build exists so
 * judges can open a URL without installing anything.
 */

const isAndroid = process.env.BUILD_TARGET === "android";

const nextConfig: NextConfig = {
  // Tailwind v4 is processed ONLY through this rule — there is no
  // postcss.config in this project. Without it, `@import "tailwindcss"`
  // and the `@theme` block in app/globals.css are left unprocessed and
  // the entire app renders unstyled. Do not remove.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },

  // Static export for the APK, standalone server bundle for Cloud Run.
  output: isAndroid ? "export" : "standalone",

  // Capacitor serves files from the filesystem, so every asset reference
  // has to be relative rather than rooted at /.
  ...(isAndroid ? { trailingSlash: true } : {}),

  // Unoptimized on BOTH targets, deliberately. Static export requires it,
  // and on the server target `next/image` would otherwise need `sharp` at
  // runtime and 500 without it. This app's images are a handful of flat
  // icons, so there is nothing to gain from the optimizer and a live
  // 500 in front of judges to lose.
  images: { unoptimized: true },

  // On Android the app has no API routes of its own; sync posts to the
  // deployed backend. Empty string means "same origin", which is correct
  // for the web build.
  env: {
    NEXT_PUBLIC_SYNC_BASE_URL: isAndroid
      ? process.env.NEXT_PUBLIC_SYNC_BASE_URL ?? ""
      : "",
    NEXT_PUBLIC_BUILD_TARGET: isAndroid ? "android" : "web",
  },

  // Types are checked separately with `npx tsc --noEmit`.
  // (This Next version does not run ESLint during `next build`, so there is
  // no lint gate to disable here.)
};

export default nextConfig;
