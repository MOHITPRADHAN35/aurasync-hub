import { useEffect, useState } from "react";

export type Theme = "night" | "day";
export const THEME_STORAGE_KEY = "aurasync-theme";

/** Runs before first paint so a saved Day theme never flashes Night. */
export const THEME_BOOT_SCRIPT = `(function(){try{if(localStorage.getItem("${THEME_STORAGE_KEY}")==="day"){var c=document.documentElement.classList;c.remove("dark");c.add("light")}}catch(e){}})()`;

type DocumentWithViewTransitions = Document & {
  startViewTransition?: (update: () => void) => { finished: Promise<void> };
};

let fallbackTimer: number | undefined;

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("light", theme === "day");
  root.classList.toggle("dark", theme === "night");
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be blocked; the theme still applies for this visit.
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>("night");
  useEffect(() => {
    setTheme(document.documentElement.classList.contains("light") ? "day" : "night");
  }, []);
  const toggle = () => {
    const next: Theme = theme === "night" ? "day" : "night";
    const update = () => {
      applyTheme(next);
      setTheme(next);
    };
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const startViewTransition = (document as DocumentWithViewTransitions).startViewTransition;

    if (!reduceMotion && typeof startViewTransition === "function") {
      startViewTransition.call(document, update);
      return;
    }

    if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
    if (!reduceMotion) document.documentElement.classList.add("theme-transition");
    update();
    if (!reduceMotion) {
      fallbackTimer = window.setTimeout(() => {
        document.documentElement.classList.remove("theme-transition");
        fallbackTimer = undefined;
      }, 480);
    }
  };
  return { theme, toggle };
}
