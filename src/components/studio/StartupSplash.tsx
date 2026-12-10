import { useCallback, useEffect, useRef, useState } from "react";

const FADE_MS = 420;
const FALLBACK_MAX_MS = 8500;

export function StartupSplash({ onDone }: { onDone?: () => void }) {
  const [phase, setPhase] = useState<"playing" | "fading" | "done">("playing");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const completedRef = useRef(false);
  const fadeTimerRef = useRef<number | null>(null);

  const finish = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    setPhase("fading");
    fadeTimerRef.current = window.setTimeout(() => {
      setPhase("done");
      onDone?.();
    }, FADE_MS);
  }, [onDone]);

  useEffect(() => {
    const el = videoRef.current;
    let autoplayTimer: number | null = null;
    if (el && typeof el.play === "function") {
      try {
        const playPromise = el.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => {
            autoplayTimer = window.setTimeout(finish, 900);
          });
        }
      } catch {
        autoplayTimer = window.setTimeout(finish, 900);
      }
    }

    const safety = window.setTimeout(finish, FALLBACK_MAX_MS);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(safety);
      if (autoplayTimer !== null) window.clearTimeout(autoplayTimer);
      if (fadeTimerRef.current !== null) window.clearTimeout(fadeTimerRef.current);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [finish]);

  if (phase === "done") return null;

  return (
    <div
      role="dialog"
      aria-label="AuraSync startup animation"
      data-testid="startup-splash"
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center p-6 transition-opacity duration-[420ms] ${
        phase === "fading" ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
      style={{ backgroundColor: "#F4F2EE" }}
    >
      <div className="pointer-events-none w-full max-w-[380px] sm:max-w-[440px]">
        <video
          ref={videoRef}
          src="/aurasync-startup-animation.mp4"
          poster="/aurasync-startup-final-frame.png"
          autoPlay
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          controlsList="nodownload noplaybackrate noremoteplayback"
          onEnded={finish}
          onError={finish}
          className="pointer-events-none aspect-video w-full object-contain select-none"
        />
      </div>
      <button
        type="button"
        onClick={finish}
        aria-label="Skip intro"
        className="absolute right-5 bottom-5 rounded-full border border-[#1F1954]/20 bg-white/80 px-3.5 py-1.5 font-mono text-[11px] font-medium text-[#1F1954] shadow-sm backdrop-blur-sm transition hover:bg-white"
      >
        Skip
      </button>
    </div>
  );
}
