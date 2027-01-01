import { useCallback, useEffect, useState } from "react";

export type ThemePref = "system" | "light" | "dark";
const KEY = "localdub.theme";

function stored(): ThemePref {
  try {
    const v = window.localStorage.getItem(KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
    /* storage can be blocked */
  }
  return "system";
}

const query = () => (typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null);

/** Light / dark / follow Windows. Sets `data-theme` on <html>; the stylesheet does the rest. */
export function useTheme() {
  const [pref, setPrefState] = useState<ThemePref>(stored);
  const [systemDark, setSystemDark] = useState(() => query()?.matches ?? false);
  const dark = pref === "dark" || (pref === "system" && systemDark);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const follow = () => setSystemDark(mq.matches);
    mq.addEventListener("change", follow);
    return () => mq.removeEventListener("change", follow);
  }, []);
  const setPref = useCallback((p: ThemePref) => {
    setPrefState(p);
    try {
      if (p === "system") window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, p);
    } catch {
      /* ignore */
    }
  }, []);
  return { pref, setPref, dark };
}
