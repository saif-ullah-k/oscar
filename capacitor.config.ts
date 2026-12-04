import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Bina Net — Capacitor shell configuration.
 *
 * This file is the bridge between the Next.js web app and the real Android
 * app that a Lady Health Worker installs on a cheap phone.
 *
 * IMPORTANT — webDir points at `out`, the Next.js STATIC EXPORT directory.
 * The Android build is produced with `BUILD_TARGET=android`, which switches
 * next.config to `output: "export"`. The Cloud Run / web build keeps
 * `output: "standalone"` and keeps its API routes. See ANDROID.md.
 *
 * Every user-facing string here is Sindhi (primary) — Urdu is secondary and
 * lives in android/app/src/main/res/values-ur/strings.xml. No English UI.
 */
const config: CapacitorConfig = {
  appId: "pk.binanet.lhw",

  /**
   * "Bina Net" in Sindhi — the launcher label the LHW reads on her home
   * screen. Sindhi is the primary language; the Urdu label is a localised
   * resource (res/values-ur/strings.xml), not a change here.
   *
   * NOTE: Capacitor only writes this into res/values/strings.xml on
   * `cap add android`. `cap sync` does NOT overwrite it, so editing this
   * value alone will not change an already-generated project — edit
   * strings.xml too.
   */
  appName: "بينا نيٽ",

  /**
   * Static export output of `next build` with BUILD_TARGET=android.
   * `npx cap sync android` copies this into
   * android/app/src/main/assets/public.
   */
  webDir: "out",

  /**
   * Native console.log() is forwarded to logcat on debug builds, so
   * `adb logcat | findstr Capacitor` shows web errors from a real phone in
   * the field. Set to "none" if you ever ship to a store.
   */
  loggingBehavior: "debug",

  server: {
    /**
     * CRITICAL for offline data.
     *
     * The WebView origin becomes `https://localhost`. A secure origin is
     * required for:
     *   - localStorage / IndexedDB that SURVIVES app restarts (an `http://`
     *     origin is treated as insecure and storage can be evicted, which
     *     would silently destroy unsynced visits),
     *   - getUserMedia (camera, for MUAC tape and EPI card OCR),
     *   - service-worker / crypto APIs used by the offline store.
     *
     * Do NOT change this after shipping a build: changing the scheme or
     * hostname changes the origin, and every LHW's local IndexedDB
     * (unsynced visits) becomes unreachable.
     */
    androidScheme: "https",
    hostname: "localhost",

    /**
     * Leave `cleartext` OFF. The Android build talks to the DEPLOYED
     * Cloud Run URL over https, so plaintext is never needed in production.
     * Only uncomment for live-reload against a local `next dev` server, and
     * see ANDROID.md ("Live reload") — it also needs
     * android:usesCleartextTraffic="true" in AndroidManifest.xml.
     */
    // cleartext: true,
    // url: "http://192.168.1.50:3000",
  },

  android: {
    /**
     * Keep the WebView strict: no http sub-resources inside the https
     * origin. Protects visit data in transit on village networks.
     */
    allowMixedContent: false,

    /**
     * false = the WebView gets raw key events. Needed so the Urdu RTL
     * numeric/text inputs behave predictably on cheap OEM keyboards.
     */
    captureInput: false,

    /**
     * chrome://inspect works on debug builds only. Release builds are not
     * debuggable, which is what we want for field devices.
     */
    webContentsDebuggingEnabled: true,

    /**
     * Colour behind the WebView before the first paint. White, so a slow
     * cheap phone shows a blank white card rather than a black screen that
     * looks like a crash.
     */
    backgroundColor: "#ffffff",
  },

  /**
   * Plugin configuration.
   *
   * NOTE for the voice agent: neither @capacitor-community/speech-recognition
   * nor @capacitor-community/text-to-speech reads any `capacitor.config`
   * plugin block — both are configured entirely at call time
   * (`SpeechRecognition.start({ language: "ur-PK", ... })`,
   * `TextToSpeech.speak({ lang: "ur-PK", ... })`). What they DO require is
   * native-side setup, which is why it lives in AndroidManifest.xml:
   *   - RECORD_AUDIO permission
   *   - <queries> for android.speech.RecognitionService
   *   - <queries> for android.intent.action.TTS_SERVICE
   * Without those <queries> entries both plugins report "no engine
   * available" on Android 11+ and the whole voice layer looks broken.
   *
   * The block is therefore intentionally EMPTY — there is nothing valid to
   * put in it for these two plugins. Add an entry here only if a plugin that
   * genuinely reads config is installed later.
   */
  plugins: {},

  /**
   * Cordova compatibility layer is unused — nothing here is a Cordova plugin.
   */
  cordova: {},
};

export default config;
