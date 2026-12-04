/**
 * Bina Net — service worker registration.
 *
 * Registering the worker is what makes the app survive being opened with no
 * signal, so it must never be able to break the app that registers it: every
 * failure path here resolves quietly. A phone without service worker support
 * still works, it just needs the page to be warm.
 */

export const SW_URL = "/sw.js";
export const SW_SCOPE = "/";

export interface RegisterOptions {
  /** Called when a new worker is installed and waiting to take over. */
  onUpdateReady?: (registration: ServiceWorkerRegistration) => void;
  /** Called the first time the app is fully available offline. */
  onOfflineReady?: (registration: ServiceWorkerRegistration) => void;
  /** Re-check for a new build on this interval, ms. 0 disables. Default 1h. */
  updateIntervalMs?: number;
  /** Register during `next dev` too. Off by default — HMR hates it. */
  enableInDevelopment?: boolean;
}

export interface SwHandle {
  registration: ServiceWorkerRegistration | null;
  supported: boolean;
  /** Ask the waiting worker to activate now (then the caller reloads). */
  activateUpdate(): Promise<void>;
  /** Force an update check. */
  checkForUpdate(): Promise<void>;
  /** Stop the periodic check and detach listeners. */
  dispose(): void;
}

function unsupportedHandle(): SwHandle {
  return {
    registration: null,
    supported: false,
    activateUpdate: async () => {},
    checkForUpdate: async () => {},
    dispose: () => {},
  };
}

export function serviceWorkerSupported(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      // A service worker needs a secure context; Capacitor's http(s) shell and
      // localhost both qualify.
      (window.isSecureContext || window.location.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

/**
 * Register the app-shell worker. Returns a handle; never throws.
 *
 * Safe to call more than once — the browser deduplicates by scope, and the
 * handle simply wraps whatever registration came back.
 */
export async function registerServiceWorker(opts: RegisterOptions = {}): Promise<SwHandle> {
  if (!serviceWorkerSupported()) return unsupportedHandle();

  const isDev =
    typeof process !== "undefined" && process.env?.NODE_ENV === "development";
  if (isDev && !opts.enableInDevelopment) return unsupportedHandle();

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(SW_URL, {
      scope: SW_SCOPE,
      updateViaCache: "none",
    });
  } catch (err) {
    if (typeof console !== "undefined") {
      console.warn("[binanet/sw] registration failed", err);
    }
    return unsupportedHandle();
  }

  const notifyUpdate = () => {
    if (registration.waiting && navigator.serviceWorker.controller) {
      opts.onUpdateReady?.(registration);
    }
  };

  const onUpdateFound = () => {
    const installing = registration.installing;
    if (!installing) return;
    installing.addEventListener("statechange", () => {
      if (installing.state !== "installed") return;
      if (navigator.serviceWorker.controller) {
        // An older worker is in charge: this is an update, not a first install.
        opts.onUpdateReady?.(registration);
      } else {
        // First install finished — the app shell is now on the device.
        opts.onOfflineReady?.(registration);
      }
    });
  };

  // A locked-down WebView can resolve register() without handing back a usable
  // registration object. Calling addEventListener on it then throws and takes
  // the whole app down at startup, so this is guarded rather than assumed.
  if (typeof registration?.addEventListener === "function") {
    registration.addEventListener("updatefound", onUpdateFound);
  }
  notifyUpdate();

  // Already controlling and nothing installing: the shell is cached.
  if (navigator.serviceWorker.controller && !registration.installing) {
    opts.onOfflineReady?.(registration);
  }

  const intervalMs = opts.updateIntervalMs ?? 60 * 60_000;
  let timer: ReturnType<typeof setInterval> | null = null;
  const check = async () => {
    try {
      await registration.update();
    } catch {
      // Offline. Expected, and not worth a word to the worker.
    }
  };
  if (intervalMs > 0) timer = setInterval(() => void check(), intervalMs);

  // Check again when the app comes back to the foreground with a connection.
  const onVisible = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      void check();
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisible);
  }

  return {
    registration,
    supported: true,
    async activateUpdate() {
      try {
        const waiting = registration.waiting;
        if (!waiting) return;
        waiting.postMessage({ type: "SKIP_WAITING" });
      } catch {
        // ignore
      }
    },
    checkForUpdate: check,
    dispose() {
      if (timer !== null) clearInterval(timer);
      registration.removeEventListener("updatefound", onUpdateFound);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    },
  };
}

/**
 * Reload once when a new worker takes control, so the worker never ends up
 * running half of an old build against half of a new one.
 */
export function reloadOnControllerChange(): () => void {
  if (!serviceWorkerSupported()) return () => {};
  let reloaded = false;
  const onChange = () => {
    if (reloaded) return;
    reloaded = true;
    try {
      window.location.reload();
    } catch {
      // ignore
    }
  };
  navigator.serviceWorker.addEventListener("controllerchange", onChange);
  return () => navigator.serviceWorker.removeEventListener("controllerchange", onChange);
}

/** Remove our workers and caches. For recovery and for dev. */
export async function unregisterServiceWorker(): Promise<void> {
  if (!serviceWorkerSupported()) return;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  } catch {
    // ignore
  }
  try {
    if (typeof caches !== "undefined") {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith("binanet-")).map((n) => caches.delete(n)),
      );
    }
  } catch {
    // ignore
  }
}
