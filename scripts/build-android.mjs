#!/usr/bin/env node
/**
 * Bina Net — one command to turn the Next.js app into the Android WebView
 * payload.
 *
 *     node scripts/build-android.mjs        (or: npm run android:build)
 *
 * What it does, in order:
 *   1. static export  : BUILD_TARGET=android next build  ->  out/
 *                       (app/api is moved aside and put straight back — a
 *                        static export cannot emit Route Handlers)
 *   2. copy           : out/  ->  android/app/src/main/assets/public
 *   3. sync           : npx cap sync android  (plugins + native config)
 *
 * It does NOT compile an APK. That is gradle's job and is one command away:
 *     cd android && ./gradlew assembleDebug
 * See ANDROID.md.
 *
 * Why the static export: Capacitor serves files from the APK, so there is no
 * Node server inside the phone and app/api/* cannot exist in this build.
 * next.config.ts already switches on BUILD_TARGET=android to
 * output: "export". The Android build therefore posts its sync to the
 * DEPLOYED Cloud Run URL, passed in as NEXT_PUBLIC_SYNC_BASE_URL.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  rmSync,
  mkdirSync,
  cpSync,
  readdirSync,
  renameSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB_DIR = path.join(ROOT, "out");
const NATIVE_ASSETS = path.join(
  ROOT,
  "android",
  "app",
  "src",
  "main",
  "assets",
  "public",
);

/**
 * app/api/* has to be out of the way while the static export runs.
 *
 * Next.js `output: "export"` cannot emit Route Handlers at all — it fails the
 * whole build with "Failed to collect configuration for /api/...". There is
 * no per-route opt-out, so the only way to export an app that also has API
 * routes is for those routes not to be in app/ at that moment.
 *
 * So the directory is MOVED ASIDE for the duration of `next build` and moved
 * straight back. This is correct for the Android target by definition: the
 * APK has no server, and the app calls NEXT_PUBLIC_SYNC_BASE_URL (the
 * deployed Cloud Run URL) instead of its own /api/*. The web/Cloud Run build
 * (`npm run build`) never goes through this script and keeps every route.
 *
 * The move is a rename inside the repo, it is restored by a process-exit
 * handler on every exit path (success, failure, Ctrl-C, crash), and a
 * leftover stash from a hard kill is recovered on the next run.
 */
const API_DIR = path.join(ROOT, "app", "api");
const API_STASH = path.join(
  ROOT,
  "node_modules",
  ".cache",
  "binanet-android-build",
  "api",
);

/* ---------------------------------------------------------------- output */

let step = 0;
const info = (m) => console.log(`\n[${++step}] ${m}`);
const ok = (m) => console.log(`    ok   ${m}`);
const note = (m) => console.log(`    note ${m}`);

function die(title, lines) {
  console.error(`\n  BUILD FAILED: ${title}\n`);
  for (const l of lines) console.error(`  ${l}`);
  console.error("");
  process.exit(1);
}

/** Run a command, inheriting stdio, and return its exit code. */
function run(cmd, args, env = {}) {
  // Windows needs a shell because next/cap are .cmd shims, not real
  // executables. Passing one joined string rather than (cmd, args) avoids
  // Node's DEP0190 warning; every argument here is a literal from this file,
  // so there is nothing to escape.
  const win = process.platform === "win32";
  const res = win
    ? spawnSync([cmd, ...args].join(" "), {
        cwd: ROOT,
        stdio: "inherit",
        env: { ...process.env, ...env },
        shell: true,
      })
    : spawnSync(cmd, args, {
        cwd: ROOT,
        stdio: "inherit",
        env: { ...process.env, ...env },
      });
  if (res.error) die(`could not start "${cmd}"`, [String(res.error.message)]);
  return res.status ?? 1;
}

/* ------------------------------------------------- app/api stash + restore */

let apiStashed = false;

function restoreApiRoutes() {
  if (!existsSync(API_STASH)) return;
  if (existsSync(API_DIR)) {
    // Something re-created app/api while it was stashed. Refuse to clobber.
    console.error(
      `\n  WARNING: app/api exists but a stashed copy is also at\n` +
        `  ${API_STASH}\n` +
        `  Nothing was overwritten. Inspect both and delete the stash by hand.\n`,
    );
    return;
  }
  renameSync(API_STASH, API_DIR);
  if (apiStashed) ok("app/api restored");
  apiStashed = false;
}

// Restore on EVERY exit path, including die()'s process.exit and Ctrl-C.
process.on("exit", restoreApiRoutes);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    restoreApiRoutes();
    process.exit(130);
  });
}

function stashApiRoutes() {
  if (!existsSync(API_DIR)) return; // no API routes in this checkout
  mkdirSync(path.dirname(API_STASH), { recursive: true });
  renameSync(API_DIR, API_STASH);
  apiStashed = true;
  note("app/api moved aside for the export (restored automatically)");
}

/* ------------------------------------------------------------ preflight */

console.log("\n  Bina Net — Android build\n  " + "-".repeat(26));

if (!existsSync(path.join(ROOT, "node_modules"))) {
  die("dependencies are not installed", [
    "Run:  npm install",
    "Then re-run:  npm run android:build",
  ]);
}

if (!existsSync(path.join(ROOT, "android"))) {
  die("the native Android project is missing", [
    "android/ is not in this checkout. Generate it with:",
    "",
    "    npx cap add android",
    "",
    "NOTE: a freshly generated project does NOT have this app's manifest",
    "edits (RECORD_AUDIO / CAMERA permissions, the <queries> entries that",
    "the speech plugins need on Android 11+, portrait lock, the Sindhi app",
    "label, minSdk 24). If you regenerate it, re-apply those — see",
    "ANDROID.md.",
  ]);
}

// Recover from a previous run that was killed hard (-9 / power loss) before
// its exit handler could put app/api back.
if (existsSync(API_STASH) && !existsSync(API_DIR)) {
  note("recovering app/api left behind by an interrupted earlier build");
  restoreApiRoutes();
}

const syncBase = process.env.NEXT_PUBLIC_SYNC_BASE_URL ?? "";
if (syncBase) {
  note(`sync target: ${syncBase}`);
} else {
  note(
    "NEXT_PUBLIC_SYNC_BASE_URL is not set — the APK will have no backend to",
  );
  note(
    "sync to. Offline visits still work and still queue. To point the app at",
  );
  note("the deployed backend:");
  note("");
  note("  Windows PowerShell:");
  note('    $env:NEXT_PUBLIC_SYNC_BASE_URL="https://<your-run-url>"');
  note("  bash:");
  note('    export NEXT_PUBLIC_SYNC_BASE_URL="https://<your-run-url>"');
}

/* --------------------------------------------------- 1. static export */

info("Static export  (BUILD_TARGET=android next build)");

// Remove a stale export so a failed build cannot be mistaken for a good one.
rmSync(WEB_DIR, { recursive: true, force: true });

// `output: "export"` cannot emit Route Handlers — see API_STASH above.
stashApiRoutes();

const buildCode = run("npx", ["--no-install", "next", "build"], {
  BUILD_TARGET: "android",
  NEXT_PUBLIC_SYNC_BASE_URL: syncBase,
});

restoreApiRoutes();

if (buildCode !== 0) {
  die("the Next.js static export did not complete", [
    "Common causes, in order of likelihood:",
    "",
    "1. A DYNAMIC ROUTE has no generateStaticParams().",
    "   app/visit/[kind] must export one, listing all five case kinds:",
    "     malnutrition, pneumonia, pregnancy, newborn, immunisation",
    "   Static export cannot guess the parameter values.",
    "",
    "2. A page uses a server feature that `output: \"export\"` forbids",
    "   (cookies(), headers(), dynamic = \"force-dynamic\", route handlers",
    "   reached at build time, next/image without unoptimized).",
    "",
    "3. An app/api/* route is being imported from client code. app/api is",
    "   moved aside during this build (a static export cannot emit Route",
    "   Handlers), so anything importing from it fails to resolve. The app",
    "   must call NEXT_PUBLIC_SYNC_BASE_URL, never its own /api/*.",
    "",
    "4. A TYPE ERROR — look for `error TS....` above. `next build` type-checks",
    "   the whole project, so a half-finished module anywhere (an import of",
    "   a file a teammate has not landed yet) fails the APK build even",
    "   though it has nothing to do with Android. This is NOT a Capacitor",
    "   problem; fix or stub the module.",
    "",
    "The real error is in the `next build` output above this message.",
  ]);
}

if (!existsSync(WEB_DIR)) {
  die("`next build` reported success but out/ was not produced", [
    "next.config.ts must set output: \"export\" when BUILD_TARGET=android.",
    "Check that the BUILD_TARGET branch is still present.",
  ]);
}

if (!existsSync(path.join(WEB_DIR, "index.html"))) {
  die("out/ has no index.html", [
    "Capacitor loads out/index.html as the app's entry point.",
    `out/ currently contains: ${readdirSync(WEB_DIR).join(", ") || "(nothing)"}`,
  ]);
}

ok(`exported ${readdirSync(WEB_DIR).length} top-level entries to out/`);

/* ------------------------------------------------------------- 2. copy */

info("Copy web assets into the native project");

// cap sync does this too, but doing it explicitly means a stale public/
// directory can never survive a failed sync.
rmSync(NATIVE_ASSETS, { recursive: true, force: true });
mkdirSync(NATIVE_ASSETS, { recursive: true });
cpSync(WEB_DIR, NATIVE_ASSETS, { recursive: true });
ok("android/app/src/main/assets/public");

/* ------------------------------------------------------------- 3. sync */

info("Sync native project  (npx cap sync android)");

const syncCode = run("npx", ["--no-install", "cap", "sync", "android"]);

if (syncCode !== 0) {
  die("`npx cap sync android` failed", [
    "Things to check:",
    "",
    "- capacitor.config.ts must have webDir: \"out\".",
    "- The Capacitor CLI must be installed:  npm install",
    "- If it complains about a plugin, delete android/ and run",
    "  `npx cap add android`, then RE-APPLY the manifest edits listed in",
    "  ANDROID.md (the <queries> entries especially).",
  ]);
}

/* ------------------------------------------------------------ finished */

console.log(`
  Done. The native project now contains the current web build.

  Next:

    Debug APK you can sideload today
      cd android
      ./gradlew assembleDebug          (Windows: .\\gradlew.bat assembleDebug)
      -> android/app/build/outputs/apk/debug/app-debug.apk

    Run straight onto a phone plugged in over USB
      npm run android:run

    Open in Android Studio
      npm run android:open

  Voice will only work on the phone if the offline Urdu speech pack and TTS
  voice data are installed on that phone. ANDROID.md has the exact taps.
`);
