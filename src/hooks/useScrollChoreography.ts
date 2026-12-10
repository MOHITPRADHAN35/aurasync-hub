import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const REVEAL_TARGETS = [
  ".quick-actions",
  ".control-heading",
  ".option-tile",
  ".parameters-grid > *",
  ".transition-group",
  ".toggle-row",
  ".signal-panel > *",
  ".painter-tools",
  ".paint-color-layout",
  ".keymap-actions",
  ".studio-footer",
].join(",");
const STAGGER_MS = 50;
const TILT_DISTANCE = 420;

/**
 * Scroll-linked presentation only: exposes scroll progress to CSS (header condense,
 * keyboard tilt) and reveals control-deck sections as they enter the viewport.
 * `contentKey` changes whenever the deck's content is swapped (a new lighting mode).
 */
export function useScrollChoreography(shell: RefObject<HTMLElement | null>, contentKey: string) {
  useEffect(() => {
    const element = shell.current;
    if (!element) return;
    // The tilt variable goes on the keyboard itself: on the shell it would restyle the whole page
    // on every scroll frame. Both writes are skipped when nothing changed.
    const tilted = element.querySelector<HTMLElement>(".keyboard-case") ?? element;
    let frame = 0;
    let scrolled = "";
    let progress = "";
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const nextScrolled = String(y > 12);
      if (nextScrolled !== scrolled) {
        scrolled = nextScrolled;
        element.dataset["scrolled"] = scrolled;
      }
      const nextProgress = Math.min(1, Math.max(0, y / TILT_DISTANCE)).toFixed(3);
      if (nextProgress !== progress) {
        progress = nextProgress;
        tilted.style.setProperty("--scroll-p", progress);
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
      tilted.style.removeProperty("--scroll-p");
    };
  }, [shell]);

  const firstRun = useRef(true);
  useLayoutEffect(() => {
    const root = shell.current;
    const initial = firstRun.current;
    firstRun.current = false;
    if (!root || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    // On first load, leave what is already on screen alone so nothing flashes out and back in.
    const targets = Array.from(root.querySelectorAll<HTMLElement>(REVEAL_TARGETS)).filter(
      (el) =>
        !el.hasAttribute("data-reveal") &&
        (!initial || el.getBoundingClientRect().top > window.innerHeight),
    );
    for (const el of targets) el.setAttribute("data-reveal", "pending");
    const timers: number[] = [];
    const observer = new IntersectionObserver(
      (entries) => {
        let order = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          const delay = Math.min(order++, 12) * STAGGER_MS;
          el.style.setProperty("--reveal-delay", `${delay}ms`);
          el.setAttribute("data-reveal", "in");
          observer.unobserve(el);
          timers.push(
            window.setTimeout(() => {
              el.removeAttribute("data-reveal");
              el.style.removeProperty("--reveal-delay");
            }, delay + 650),
          );
        }
      },
      { rootMargin: "0px 0px -5% 0px" },
    );
    for (const el of targets) observer.observe(el);
    return () => {
      observer.disconnect();
      for (const timer of timers) window.clearTimeout(timer);
      for (const el of targets) {
        el.removeAttribute("data-reveal");
        el.style.removeProperty("--reveal-delay");
      }
    };
  }, [shell, contentKey]);
}
