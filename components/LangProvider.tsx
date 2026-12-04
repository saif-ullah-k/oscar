"use client";

/**
 * Language state for the whole app.
 *
 * Sindhi is the primary language and the default. The choice is remembered on
 * the device, because a worker sets it once and never again.
 *
 * Both languages are right-to-left, so `dir` never changes — only the font
 * does: Naskh for Sindhi, Nastaliq for Urdu. The switch happens in CSS off
 * `html[data-lang]`, which this provider owns.
 */

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Lang } from "@/lib/types";
import { DEFAULT_LANG } from "@/lib/i18n";

const STORAGE_KEY = "binanet.lang";

interface LangContextValue {
  lang: Lang;
  setLang(next: Lang): void;
  toggle(): void;
}

const LangContext = createContext<LangContextValue>({
  lang: DEFAULT_LANG,
  setLang: () => {},
  toggle: () => {},
});

function readStored(): Lang | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === "ur" || raw === "sd" ? raw : null;
  } catch {
    // Private mode, blocked storage — the default is fine.
    return null;
  }
}

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(DEFAULT_LANG);

  // Read the remembered choice AFTER hydration, so the server HTML and the
  // first client render both use the Sindhi default and agree. The one
  // synchronous setState here is that correction, and it is deliberate:
  // switching the font of the whole app is not something to defer.
  useEffect(() => {
    const stored = readStored();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored && stored !== DEFAULT_LANG) setLangState(stored);
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute("data-lang", lang);
    el.setAttribute("lang", lang);
    el.setAttribute("dir", "rtl");
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Not remembering is survivable; not switching is not.
    }
  }, []);

  const toggle = useCallback(() => {
    setLang(lang === "sd" ? "ur" : "sd");
  }, [lang, setLang]);

  return (
    <LangContext.Provider value={{ lang, setLang, toggle }}>{children}</LangContext.Provider>
  );
}

export function useLang(): LangContextValue {
  return useContext(LangContext);
}
