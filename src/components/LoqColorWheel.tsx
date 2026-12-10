import { useRef } from "react";
import type { LoqCalibration } from "../lib/hardwareBridge";

const MIN_GAIN = 0.25;
const MAX_SAT = 1 - MIN_GAIN; // 0.75 so minimum gain stays >= 0.25

/**
 * Convert polar wheel coordinates (hueDeg in [0, 360), radius in [0, 1])
 * to white-balance RGB gains in [0.25, 1.00].
 */
export function wheelToRgbGains(
  hueDeg: number,
  radius: number
): Pick<LoqCalibration, "rGain" | "gGain" | "bGain"> {
  const r = Math.max(0, Math.min(1, radius));
  const sat = r * MAX_SAT;
  const h = ((hueDeg % 360) + 360) % 360;
  const sector = h / 60;
  const x = sat * (1 - Math.abs((sector % 2) - 1));
  const m = 1 - sat;

  let rr = 0;
  let gg = 0;
  let bb = 0;
  if (sector < 1) {
    rr = sat;
    gg = x;
  } else if (sector < 2) {
    rr = x;
    gg = sat;
  } else if (sector < 3) {
    gg = sat;
    bb = x;
  } else if (sector < 4) {
    gg = x;
    bb = sat;
  } else if (sector < 5) {
    rr = x;
    bb = sat;
  } else {
    rr = sat;
    bb = x;
  }

  const round2 = (v: number) => Math.round(Math.max(MIN_GAIN, Math.min(1, v)) * 100) / 100;
  return {
    rGain: round2(rr + m),
    gGain: round2(gg + m),
    bGain: round2(bb + m),
  };
}

/**
 * Convert white-balance RGB gains back into normalized wheel offsets (dx, dy) in [-1, 1].
 */
export function rgbGainsToWheel(
  cal: Pick<LoqCalibration, "rGain" | "gGain" | "bGain">
): { x: number; y: number; hueDeg: number; radius: number } {
  const r = Math.max(MIN_GAIN, Math.min(1, cal.rGain));
  const g = Math.max(MIN_GAIN, Math.min(1, cal.gGain));
  const b = Math.max(MIN_GAIN, Math.min(1, cal.bGain));
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const delta = maxC - minC;

  if (delta < 1e-4 || maxC <= 0) {
    return { x: 0, y: 0, hueDeg: 0, radius: 0 };
  }

  let hue = 0;
  if (maxC === r) {
    hue = 60 * (((g - b) / delta) % 6);
  } else if (maxC === g) {
    hue = 60 * ((b - r) / delta + 2);
  } else {
    hue = 60 * ((r - g) / delta + 4);
  }
  const hueDeg = (hue + 360) % 360;
  const sat = delta / maxC;
  const radius = Math.max(0, Math.min(1, sat / MAX_SAT));
  const rad = (hueDeg * Math.PI) / 180;
  return {
    x: Math.cos(rad) * radius,
    y: Math.sin(rad) * radius,
    hueDeg,
    radius,
  };
}

interface LoqColorWheelProps {
  calibration: LoqCalibration;
  onChangeGains: (gains: Pick<LoqCalibration, "rGain" | "gGain" | "bGain">) => void;
  onTestWhite: () => void;
}

export function LoqColorWheel({
  calibration,
  onChangeGains,
  onTestWhite,
}: LoqColorWheelProps) {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const { x, y, radius } = rgbGainsToWheel(calibration);

  const previewRgb = [
    Math.round(calibration.rGain * 255),
    Math.round(calibration.gGain * 255),
    Math.round(calibration.bGain * 255),
  ];
  const previewHex = `#${previewRgb.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width / 2;
    const dx = (clientX - cx) / maxR;
    const dy = (clientY - cy) / maxR;
    const dist = Math.min(1, Math.hypot(dx, dy));
    const hueDeg = dist < 0.03 ? 0 : ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const effectiveR = dist < 0.03 ? 0 : dist;
    onChangeGains(wheelToRgbGains(hueDeg, effectiveR));
  };

  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-card p-3.5 sm:flex-row sm:items-center">
      <div className="flex flex-col items-center gap-2">
        <div
          ref={wheelRef}
          role="slider"
          aria-label="Keyboard RGB White Balance Color Wheel"
          aria-valuetext={`R ${calibration.rGain.toFixed(2)}, G ${calibration.gGain.toFixed(2)}, B ${calibration.bGain.toFixed(2)}`}
          tabIndex={0}
          onKeyDown={(e) => {
            const step = 0.08;
            let nx = x;
            let ny = y;
            if (e.key === "ArrowRight") nx += step;
            else if (e.key === "ArrowLeft") nx -= step;
            else if (e.key === "ArrowUp") ny -= step;
            else if (e.key === "ArrowDown") ny += step;
            else return;
            e.preventDefault();
            const dist = Math.min(1, Math.hypot(nx, ny));
            const hueDeg = dist < 0.03 ? 0 : ((Math.atan2(ny, nx) * 180) / Math.PI + 360) % 360;
            onChangeGains(wheelToRgbGains(hueDeg, dist < 0.03 ? 0 : dist));
          }}
          onPointerDown={(e) => {
            draggingRef.current = true;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore unsupported synthetic pointerId
            }
            updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (
              draggingRef.current &&
              (e.buttons === 1 || e.pointerType !== "mouse" || e.currentTarget.hasPointerCapture?.(e.pointerId))
            ) {
              updateFromPointer(e.clientX, e.clientY);
            }
          }}
          onPointerUp={(e) => {
            draggingRef.current = false;
            if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
          }}
          className="relative h-40 w-40 shrink-0 cursor-crosshair touch-none rounded-full border border-[#2A3147] shadow-inner select-none"
          style={{
            background:
              "radial-gradient(circle at center, rgba(255,255,255,1) 0%, rgba(255,255,255,0.68) 28%, rgba(255,255,255,0) 72%), conic-gradient(from 90deg, #ff0000 0deg, #ffff00 60deg, #00ff00 120deg, #00ffff 180deg, #0000ff 240deg, #ff00ff 300deg, #ff0000 360deg)",
          }}
        >
          {/* Center Neutral Crosshair */}
          <div className="pointer-events-none absolute top-1/2 left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-slate-900/50 bg-white/80" />

          {/* Active Tint Puck */}
          <div
            className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(15,23,42,0.9)]"
            style={{
              left: `${50 + x * 46}%`,
              top: `${50 + y * 46}%`,
              backgroundColor: previewHex,
            }}
          />
        </div>
        <span className="text-[10px] text-muted-foreground">
          Drag toward Blue/Cyan to remove yellow tint
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2.5 text-xs">
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
          <div>
            <div className="text-[11px] font-medium text-foreground">White Output Tint</div>
            <div className="font-mono text-[11px] text-primary">
              {previewHex} ({Math.round(radius * 100)}% shift)
            </div>
          </div>
          <div
            className="h-7 w-7 rounded-lg border border-border shadow"
            style={{ backgroundColor: previewHex }}
          />
        </div>

        <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
          <label className="flex flex-col gap-1 rounded-md border border-border bg-background px-2 py-1.5 text-rose-400">
            <span className="flex justify-between">
              <span>Red</span>
              <span>{calibration.rGain.toFixed(2)}</span>
            </span>
            <input
              type="range"
              aria-label="Red channel gain"
              min={0.25}
              max={1.0}
              step={0.01}
              value={calibration.rGain}
              onChange={(e) =>
                onChangeGains({
                  rGain: Number(e.target.value),
                  gGain: calibration.gGain,
                  bGain: calibration.bGain,
                })
              }
              className="h-1.5 w-full cursor-pointer accent-rose-400"
            />
          </label>
          <label className="flex flex-col gap-1 rounded-md border border-border bg-background px-2 py-1.5 text-emerald-400">
            <span className="flex justify-between">
              <span>Green</span>
              <span>{calibration.gGain.toFixed(2)}</span>
            </span>
            <input
              type="range"
              aria-label="Green channel gain"
              min={0.25}
              max={1.0}
              step={0.01}
              value={calibration.gGain}
              onChange={(e) =>
                onChangeGains({
                  rGain: calibration.rGain,
                  gGain: Number(e.target.value),
                  bGain: calibration.bGain,
                })
              }
              className="h-1.5 w-full cursor-pointer accent-emerald-400"
            />
          </label>
          <label className="flex flex-col gap-1 rounded-md border border-border bg-background px-2 py-1.5 text-sky-400">
            <span className="flex justify-between">
              <span>Blue</span>
              <span>{calibration.bGain.toFixed(2)}</span>
            </span>
            <input
              type="range"
              aria-label="Blue channel gain"
              min={0.25}
              max={1.0}
              step={0.01}
              value={calibration.bGain}
              onChange={(e) =>
                onChangeGains({
                  rGain: calibration.rGain,
                  gGain: calibration.gGain,
                  bGain: Number(e.target.value),
                })
              }
              className="h-1.5 w-full cursor-pointer accent-sky-400"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onTestWhite}
            className="flex-1 rounded-lg border border-primary/50 bg-primary/15 px-2.5 py-1.5 text-[11px] font-medium text-foreground hover:bg-primary/25"
          >
            Test Pure White
          </button>
          <button
            type="button"
            onClick={() => onChangeGains({ rGain: 1.0, gGain: 1.0, bGain: 1.0 })}
            className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            Center (1:1)
          </button>
        </div>
      </div>
    </div>
  );
}
