# Bina Net on Android

**بينا نيٽ** is a real, installable Android app, not a web page in a wrapper.
The users are Lady Health Workers in rural Sindh on cheap handsets with no
signal, so the app has to live on the phone and the voice layer has to run on
the phone's own offline speech engine.

The same codebase deploys two ways:

| Target | Command | `output` | API routes | Sync goes to |
|---|---|---|---|---|
| Web / Cloud Run (for judges) | `npm run build` | `standalone` | **live** | same origin, `/api/*` |
| Android APK (for the LHW) | `npm run android:build` | `export` | **absent** | `NEXT_PUBLIC_SYNC_BASE_URL` |

The switch is the `BUILD_TARGET=android` env var, read by `next.config.ts`.
This is **already implemented** — there is nothing to merge. `npm run
android:build` sets the variable for you.

> **Why two builds at all?** Capacitor serves the app from files inside the
> APK. There is no Node process on the phone, so `app/api/*` cannot exist in
> the Android build — Next.js `output: "export"` refuses to emit route
> handlers. The Android build therefore talks to the deployed backend over
> HTTPS when a signal happens to appear, and queues everything in IndexedDB
> when it does not.

### How `app/api` is kept out of the export

`output: "export"` has **no per-route opt-out**. With Route Handlers present
it fails the whole build with `Failed to collect configuration for /api/...`.
So `scripts/build-android.mjs` **moves `app/api` aside** (to
`node_modules/.cache/binanet-android-build/api`) for the duration of
`next build` and moves it straight back. The restore runs from a process-exit
handler, so it happens on success, on failure and on Ctrl-C; a stash left by a
hard kill is recovered on the next run.

This is correct by definition for the Android target — the APK has no server
and calls `NEXT_PUBLIC_SYNC_BASE_URL` instead. `npm run build` (the Cloud Run
build) never goes through this script and keeps every route.

Consequence for app code: **nothing in `app/`, `lib/` or `components/` may
import from `app/api/*`**, or the Android build will fail to resolve it. Share
code through `lib/` instead.

If you would rather make this declarative later, the Next.js-supported
alternative is `pageExtensions` in `next.config.ts`: rename the handlers to
`route.server.ts` and include `"server.ts"` in `pageExtensions` only when
`BUILD_TARGET` is not `android`. Then the stash logic in the build script can
be deleted.

---

## TL;DR — get an APK you can sideload

```bash
npm install

# Point the APK at the deployed backend (skip for a pure-offline demo):
#   PowerShell: $env:NEXT_PUBLIC_SYNC_BASE_URL="https://binanet-xxxx.run.app"
#   bash:       export NEXT_PUBLIC_SYNC_BASE_URL="https://binanet-xxxx.run.app"

npm run android:build          # static export -> copy -> cap sync
cd android
./gradlew assembleDebug        # Windows cmd/PowerShell: .\gradlew.bat assembleDebug
```

**The APK lands here:**

```
android/app/build/outputs/apk/debug/app-debug.apk
```

That file is about 4.5 MB, signed with the local debug key, and installs on
any Android 7.0+ phone with "install from unknown sources" enabled. Copy it
over USB, WhatsApp or a memory card and tap it.

The gradle half of this has been run end to end on this repo — the APK builds.

---

## Prerequisites (Windows)

| What | Version | Notes |
|---|---|---|
| **Node.js** | 20+ | you already have it if `npm install` worked |
| **JDK** | **21** | Capacitor 9 compiles with Java 21. JDK 17 will fail. [Temurin 21](https://adoptium.net/temurin/releases/?version=21) is the easy install. |
| **Android SDK** | Platform **37**, build-tools 36+ | easiest via Android Studio |
| **Android Studio** | Narwhal or newer | optional for building, but it is how you install SDK pieces and the easiest way to read device logs |

Gradle itself is **not** a separate install — `android/gradlew` downloads the
right Gradle (9.8.2) on first run.

### Checking your setup

```bash
java -version          # must say 21
echo $JAVA_HOME        # PowerShell: $env:JAVA_HOME
```

### Pointing Gradle at the SDK

Gradle needs to know where the SDK is, by **either**:

- `android/local.properties` containing
  `sdk.dir=C:\\Users\\<you>\\AppData\\Local\\Android\\Sdk`
  (this file is machine-local and git-ignored — one already exists in this
  checkout for the machine it was set up on), **or**
- an `ANDROID_HOME` environment variable pointing at the same path.

### Installing SDK Platform 37

`compileSdkVersion` / `targetSdkVersion` are **37**, and that is not
negotiable: `androidx.core 1.19.1` (pulled in by `capacitor-android`) refuses
to be consumed by a project compiled against anything older. Setting 36 fails
the build with
`Dependency 'androidx.core:core:1.19.1' requires ... version 37 or later`.

In Android Studio: **Settings → Languages & Frameworks → Android SDK → SDK
Platforms →** tick **Android SDK Platform 37** → Apply.

If you build from the command line without Android Studio, the Android Gradle
Plugin tries to download it for you. If that download fails you will see:

```
Failed to find target with hash string 'android-37.0' in: ...\Android\Sdk
```

Install it from Android Studio's SDK Manager and re-run. Note the directory
the toolchain looks for is `platforms/android-37.0`, not `android-37`.

---

## minSdkVersion — the tradeoff, stated plainly

`android/variables.gradle` sets **`minSdkVersion = 24`** (Android 7.0 Nougat),
down from Capacitor 9's default of 26.

- **Why not 26 (Android 8.0):** a meaningful share of the handsets actually in
  LHW hands in Sindh are still on Android 7.x. At minSdk 26 the APK simply
  refuses to install on them. That is the one failure this project cannot
  afford.
- **Why not 23 (Android 6.0):** 23 buys a little more reach and costs real
  capability. On 6.0 devices the Android System WebView is frequently stuck on
  an old Chromium and Play-delivered WebView updates are unreliable. The app
  depends on a modern WebView for `getUserMedia` inside a WebView (camera OCR
  of the MUAC tape and the EPI card) and for IndexedDB that survives app
  restarts. **24 is the floor where "a reasonably current WebView" is a fair
  assumption.** Runtime permissions behave identically on 23 and 24, so
  nothing in the voice or camera code changes.

If you do drop it to 23, re-test camera capture and IndexedDB persistence
across an app restart on a real 6.0 device before trusting it.

---

## Run on a physical phone over USB

1. **On the phone:** Settings → About phone → tap **Build number** seven times
   to unlock Developer options.
2. Settings → System → **Developer options** → enable **USB debugging**.
3. Plug it in. Accept the "Allow USB debugging?" fingerprint prompt on the
   phone. If no prompt appears, change the USB mode from *Charging* to *File
   transfer*.
4. Confirm the laptop can see it:

   ```bash
   adb devices
   # List of devices attached
   # R58M20XXXXX     device        <- "unauthorized" means step 3 was not accepted
   ```

   `adb` lives in `<SDK>/platform-tools`.

5. Build and launch in one go:

   ```bash
   npm run android:run
   ```

   That runs the web build, syncs, then `cap run android`, which prompts you to
   pick the connected device, installs and starts the app.

   Or install an APK you already built:

   ```bash
   adb install -r android/app/build/outputs/apk/debug/app-debug.apk
   ```

6. **Watch what the web layer is doing.** This is how you debug the voice
   layer on a real device:

   ```bash
   adb logcat | findstr /i "Capacitor SpeechRecognition TextToSpeech"
   # bash: adb logcat | grep -iE "Capacitor|Speech|TextToSpeech"
   ```

   Debug builds are also inspectable from the laptop's Chrome at
   `chrome://inspect` — full DevTools against the phone's WebView.

---

## THE OFFLINE VOICE SETUP — do this on every health worker's phone

The whole offline claim rests on this. The app uses the **phone's own**
speech-to-text and text-to-speech engines. Those work without a network only
if the language packs are downloaded first. **A phone straight out of the box
will listen only while it has signal.** Do these taps once, on wifi, before
the phone goes to the village.

Menu names move between Android versions and OEM skins. Search Settings for
the words in **bold** if a path does not match.

### 1. Offline speech recognition (speech to text)

**Settings → Google → All services → Search, Assistant & Voice → Voice →
Offline speech recognition → ALL LANGUAGES**

- Find **اردو / Urdu** and tap **Download** (roughly 30-60 MB, use wifi).
- Then **Settings → Google → ... → Voice → Languages** and confirm Urdu is
  ticked as a recognised language.
- Also check **Settings → System → Languages & input → On-screen keyboard →
  Gboard → Voice typing** is using *Speech Services by Google*.

On some phones the same screen is reached via **Settings → System → Languages
& input → Voice input → gear icon next to Speech Services by Google → Offline
speech recognition**.

### 2. TTS voice data (text to speech)

**Settings → Accessibility → Text-to-speech output**
(or **Settings → System → Languages & input → Text-to-speech output**)

- **Preferred engine:** *Speech Services by Google*.
- Tap the **gear next to the engine → Install voice data → اردو (پاکستان) /
  Urdu (Pakistan)** and download it.
- Go back to **Text-to-speech output** and press **Play** to confirm you
  actually hear a voice.

### 3. Sindhi: expect it to be missing

**Sindhi (`sd-PK`) is usually not available** as either a recognition language
or a TTS voice on Android. Treat Urdu as the voice layer and Sindhi as the
*text* layer:

- **The app speaks with the Urdu voice and keeps the Sindhi text on screen.**
  It never falls silent — that fallback is the voice layer's job, and
  `lib/types.ts` documents it as the contract.
- So **download the Urdu pack even on a Sindhi-first device.** Without it,
  Sindhi users get no audio at all.
- If a future Android build does ship `sd-PK`, nothing in this native shell
  needs to change; the voice layer picks it up from the engine's voice list.

### 4. Field check, 20 seconds

1. Turn on **Airplane mode**.
2. Open **بينا نيٽ**, start a visit, tap the mic.
3. Say something in Urdu. Text should appear, and the app should speak back.

If it works in airplane mode, the packs are installed. If it works only with
signal, step 1 or step 2 did not complete.

### 5. Permissions

On first use Android asks for the **microphone** and, for the camera-read
cases, the **camera**. Both must be allowed. If the worker taps "Don't allow",
the only way back is **Settings → Apps → بينا نيٽ → Permissions**. Walk her
through accepting them the first time.

---

## next.config.ts — already done

`next.config.ts` already implements the dual build. For reference, this is the
behaviour the Android build depends on, and the three things that must not be
removed from it:

```ts
const isAndroid = process.env.BUILD_TARGET === "android";

const nextConfig: NextConfig = {
  // 1. static export for the APK, server bundle for Cloud Run
  output: isAndroid ? "export" : "standalone",

  // 2. Capacitor serves from the filesystem: trailing slashes keep deep
  //    links resolving to <route>/index.html, and the Image Optimizer
  //    cannot exist without a server.
  ...(isAndroid ? { trailingSlash: true, images: { unoptimized: true } } : {}),

  // 3. the Android build has no /api/* of its own
  env: {
    NEXT_PUBLIC_SYNC_BASE_URL: isAndroid
      ? process.env.NEXT_PUBLIC_SYNC_BASE_URL ?? ""
      : "",
    NEXT_PUBLIC_BUILD_TARGET: isAndroid ? "android" : "web",
  },
};
```

### Dynamic routes need `generateStaticParams`

`output: "export"` cannot guess route parameters, so **`app/visit/[kind]`
must export `generateStaticParams`** or the Android build fails with
*"Page is missing generateStaticParams() so it cannot be used with
output: export"*. The five `CaseKind` values from `lib/types.ts`:

```ts
// app/visit/[kind]/page.tsx
export function generateStaticParams() {
  return [
    { kind: "malnutrition" },
    { kind: "pneumonia" },
    { kind: "pregnancy" },
    { kind: "newborn" },
    { kind: "immunisation" },
  ];
}
```

Spelling matters: `immunisation`, British `-s-`, exactly as in `lib/types.ts`.

---

## The native edits that matter

Everything below is already applied in `android/`. It is listed because
**deleting `android/` and re-running `npx cap add android` throws all of it
away**, and the app will then look broken rather than fail loudly.

### `android/app/src/main/AndroidManifest.xml`

- `<queries>` for `android.speech.RecognitionService` and
  `android.intent.action.TTS_SERVICE` — **read the first troubleshooting entry
  below before touching these** — plus
  `android.speech.tts.engine.INSTALL_TTS_DATA`, so the app can send the worker
  to the voice-data screen instead of just failing.
- `RECORD_AUDIO`, `CAMERA`, `INTERNET` and `ACCESS_NETWORK_STATE` permissions.
- `<uses-feature ... required="false" />` for camera, autofocus and
  microphone, so the `CAMERA` permission does not silently turn a camera into
  an install requirement and lock out the cheapest phones.
- `android:screenOrientation="portrait"` on `MainActivity` — one-handed use,
  and no WebView recreation in the middle of a visit.
- `android:supportsRtl="true"` — the UI is entirely right-to-left.
- `android:usesCleartextTraffic="false"` — the app only talks HTTPS. See
  *Live reload* below for the one case where you flip it.
- `android:allowBackup="false"` — a cloud restore could drop a stale IndexedDB
  over a newer one and resurrect already-synced visits.

### `android/variables.gradle`

`minSdkVersion = 24`, `compileSdkVersion = 37`, `targetSdkVersion = 37`, with
the reasoning in comments.

### `android/app/src/main/res/values*/strings.xml`

`res/values/strings.xml` is **Sindhi** (primary, and the fallback for every
locale); `res/values-ur/strings.xml` is **Urdu** (secondary). There is no
English string set, because there is no English UI.

### `capacitor.config.ts`

`server.androidScheme: "https"` with `hostname: "localhost"`. Do **not**
change either after shipping a build: together they define the WebView's
origin, and changing the origin makes every health worker's local IndexedDB —
including her unsynced visits — unreachable.

---

## Release APK (optional, for a real rollout)

A debug APK is fine for sideloading and for judging. For a signed release:

```bash
keytool -genkey -v -keystore binanet-release.keystore \
  -alias binanet -keyalg RSA -keysize 2048 -validity 10000
```

Add to `android/gradle.properties` (**never commit this file with real
passwords**):

```properties
BINANET_STORE_FILE=../binanet-release.keystore
BINANET_STORE_PASSWORD=...
BINANET_KEY_ALIAS=binanet
BINANET_KEY_PASSWORD=...
```

Wire a `signingConfigs.release` block into `android/app/build.gradle`, then:

```bash
cd android && ./gradlew assembleRelease
# -> android/app/build/outputs/apk/release/app-release.apk
```

`minifyEnabled true` is already on for release. If R8 strips something the
WebView bridge needs, add keep rules to `android/app/proguard-rules.pro`, and
test a release build on a real device before distributing it.

---

## Live reload (optional, for UI work)

To develop against a live `next dev` server instead of a baked export:

1. `npm run dev`, and note your laptop's LAN IP (`ipconfig`).
2. In `capacitor.config.ts`, uncomment `server.cleartext` and `server.url`,
   setting the URL to `http://<LAN-IP>:3000`.
3. Set `android:usesCleartextTraffic="true"` in `AndroidManifest.xml`.
4. `npx cap sync android && npm run android:run`.

**Revert all three before building anything you hand to anyone.** A build with
`server.url` set is permanently pointed at your laptop.

---

## Troubleshooting

### "Speech recognition does nothing" / the mic button is dead / the app is mute

**First and most likely cause: the `<queries>` block is missing from
`AndroidManifest.xml`.**

Android 11 (API 30) added package visibility filtering. An app cannot see
another app's services unless it declares the intent it wants to query for.
Without these two blocks:

```xml
<queries>
    <intent><action android:name="android.speech.RecognitionService" /></intent>
    <intent><action android:name="android.intent.action.TTS_SERVICE" /></intent>
</queries>
```

- `SpeechRecognizer.isRecognitionAvailable()` returns **false** even though
  Google's recogniser is installed and the Urdu offline pack is downloaded, so
  `SpeechRecognition.available()` resolves false and the app falls back to the
  web engine, which needs a network it does not have.
- `TextToSpeech.getSupportedVoices()` comes back **empty**, the engine binds
  to nothing, and `speak()` silently does nothing.

Both failures are **silent**: no crash, no permission dialog, no logcat line
that names the cause. The app simply reports "voice not available".

Check the *merged* manifest, not only the source, because the merged one is
what actually runs:

```bash
grep -n "queries" android/app/build/intermediates/merged_manifests/debug/*/AndroidManifest.xml
```

If that comes back empty, the blocks are gone. The most common way to lose
them is deleting `android/` and re-running `npx cap add android`.

Once the `<queries>` are confirmed present, work down this list:

| Symptom | Cause | Fix |
|---|---|---|
| Voice works on wifi, dead in airplane mode | offline language pack not downloaded | the **OFFLINE VOICE SETUP** section above |
| No audio at all, Sindhi selected | no `sd-PK` voice exists on the device | download the **Urdu** TTS voice; the app speaks Urdu over Sindhi text |
| Mic permission dialog never appears | `RECORD_AUDIO` missing, or already permanently denied | check the manifest, then Settings → Apps → بينا نيٽ → Permissions |
| Recognition starts then immediately errors | runtime permission never requested | call `SpeechRecognition.requestPermissions()` before the first `start()` |

### Build failures

| Message | Fix |
|---|---|
| `Failed to find target with hash string 'android-37.0'` | install **SDK Platform 37** (see Prerequisites) |
| `Dependency 'androidx.core:core:1.19.1' requires ... version 37 or later` | `compileSdkVersion` was lowered below 37 in `variables.gradle` — put it back |
| `SDK location not found` | create `android/local.properties` with `sdk.dir=...`, or set `ANDROID_HOME` |
| `Unsupported class file major version` or other Java version errors | wrong JDK. Capacitor 9 needs **JDK 21** |
| `Page is missing generateStaticParams()` | add it to `app/visit/[kind]` — see above |
| `error TS...` during `npm run android:build` | `next build` type-checks the whole project, so an unfinished module anywhere fails the APK build. Not a Capacitor problem — fix or stub the module. |
| `Failed to collect configuration for /api/...` | an API route reached the export. The build script moves `app/api` aside; if you ran `BUILD_TARGET=android next build` by hand, use `npm run android:build` instead. |
| `Cannot find module '@/app/api/...'` during the Android build | app code is importing a Route Handler. Move the shared part into `lib/`. |
| `app/api` is missing after an interrupted build | re-run `npm run android:build` — it recovers the stash on startup. The copy is at `node_modules/.cache/binanet-android-build/api`. |
| `No cached version of com.android.tools.lint:lint-gradle` | you passed `--offline` on a first build; run once with a network |
| `Could not find web assets directory: ./out` | run `npm run android:build`, which produces `out/` before syncing |

### Runtime failures

| Symptom | Cause | Fix |
|---|---|---|
| White screen on launch | `out/` was empty or stale when synced | `npm run android:build`, then rebuild the APK |
| App loads but saved visits vanish on restart | the WebView origin changed | `androidScheme` / `hostname` in `capacitor.config.ts` must stay `https` / `localhost` |
| Camera preview black | camera permission denied, or an old WebView | Settings → Apps → permissions; update **Android System WebView** from Play |
| Sync never succeeds and the offline queue grows | `NEXT_PUBLIC_SYNC_BASE_URL` was unset at build time | rebuild with it set — it is baked into the bundle, not read at runtime |
| `net::ERR_CLEARTEXT_NOT_PERMITTED` in logcat | the backend URL is `http://` | use `https://`; do not weaken `usesCleartextTraffic` for production |

### Starting the native project over

If `android/` is ever beyond repair:

```bash
rm -rf android
npm run android:build        # produces out/ first
npx cap add android
```

Then **re-apply every edit in "The native edits that matter"**, or the voice
layer will be silently dead. Prefer fixing `android/` in place.
