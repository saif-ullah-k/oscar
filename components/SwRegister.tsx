"use client";

/**
 * Registers the app-shell service worker.
 *
 * Renders nothing. It exists because the root layout is a server component
 * and lib/store/sw-register touches `navigator`.
 *
 * There is no "update available" toast: a worker in a village with no signal
 * must never be interrupted by app housekeeping. The new build is picked up
 * the next time she opens the app.
 */

import { useEffect } from "react";
import { registerServiceWorker } from "@/lib/store/sw-register";

export function SwRegister() {
  useEffect(() => {
    let disposed = false;
    let dispose: (() => void) | null = null;

    void (async () => {
      try {
        const handle = await registerServiceWorker();
        if (disposed) {
          handle.dispose();
          return;
        }
        dispose = () => handle.dispose();
      } catch {
        // Offline caching is a convenience. A browser that refuses to
        // register a worker (locked-down WebView, blocked storage) must
        // still get a working app, so this failure is swallowed entirely.
      }
    })();

    return () => {
      disposed = true;
      dispose?.();
    };
  }, []);

  return null;
}
