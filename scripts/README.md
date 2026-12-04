# scripts/

Build tooling for the Android side of Bina Net. Nothing here is shipped to the
phone or to Cloud Run; these are developer commands.

Full Android documentation — prerequisites, APK output path, the offline Urdu
voice-pack setup, troubleshooting — is in [`../ANDROID.md`](../ANDROID.md).

## `build-android.mjs`

Turns the Next.js app into the web payload that goes inside the APK.

```bash
npm run android:build        # = node scripts/build-android.mjs
```

Three steps, with a clear message naming the likely cause if any of them
fails:

1. **Static export** — runs `next build` with `BUILD_TARGET=android`, which
   makes `next.config.ts` switch from `output: "standalone"` to
   `output: "export"`. Result: `out/`. A stale `out/` is deleted first, so a
   failed build can never be mistaken for a good one.

   While that runs, **`app/api` is moved aside** to
   `node_modules/.cache/binanet-android-build/api` and moved straight back.
   `output: "export"` cannot emit Route Handlers and offers no per-route
   opt-out, so with them present the build dies on
   `Failed to collect configuration for /api/...`. The restore is registered
   as a process-exit handler, so it runs on success, on failure and on
   Ctrl-C, and a stash left behind by a hard kill is recovered at the start of
   the next run. `npm run build` (Cloud Run) does not go through this script
   and keeps every route.

   **This means no app code may import from `app/api/*`.** Share code through
   `lib/`.
2. **Copy** — `out/` into `android/app/src/main/assets/public`. `cap sync`
   does this too; doing it explicitly means a stale `public/` cannot survive
   a failed sync.
3. **Sync** — `npx cap sync android`, which regenerates the native plugin
   wiring and `capacitor.config.json` for the two voice plugins.

It deliberately **does not** compile an APK. That is gradle's job:

```bash
cd android && ./gradlew assembleDebug
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

### Environment

| Variable | Set by | Effect |
|---|---|---|
| `BUILD_TARGET=android` | the script | selects `output: "export"` in `next.config.ts` |
| `NEXT_PUBLIC_SYNC_BASE_URL` | **you** | the deployed Cloud Run URL the APK syncs to. Baked into the bundle at build time, not read at runtime. |

The Android build has no API routes of its own — a static export cannot carry
them — so without `NEXT_PUBLIC_SYNC_BASE_URL` the APK has nowhere to sync.
Offline capture still works and still queues; it just never uploads. The
script prints a warning and the exact command to set it.

```powershell
$env:NEXT_PUBLIC_SYNC_BASE_URL="https://binanet-xxxx.run.app"; npm run android:build
```

```bash
NEXT_PUBLIC_SYNC_BASE_URL="https://binanet-xxxx.run.app" npm run android:build
```

## npm scripts

| Script | Does |
|---|---|
| `npm run android:build` | this script: export, copy, sync |
| `npm run android:open` | opens `android/` in Android Studio |
| `npm run android:run` | this script, then `cap run android` — installs and launches on a USB-connected phone |

`npm run build` and `npm run dev` are untouched and still produce the
server/web build with live API routes.
