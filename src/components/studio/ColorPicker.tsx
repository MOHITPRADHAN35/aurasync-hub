import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hsv } from "@/lib/effects";
import { RangeControl } from "./controls";
const SWATCHES = [
  "#6EE7CF",
  "#50B6FF",
  "#8575FF",
  "#C591FF",
  "#F277CE",
  "#FF6B81",
  "#FF754C",
  "#FFBE5C",
  "#F7EC77",
  "#98E977",
  "#FFFFFF",
  "#000000",
];
const WHEEL_SIZE = 180;
let baseWheel: Uint8ClampedArray | null = null;
/** RGBA pixels of the hue/saturation wheel at full value, computed once per page load. */
function fullBrightnessWheel() {
  if (baseWheel) return baseWheel;
  const data = new Uint8ClampedArray(WHEEL_SIZE * WHEEL_SIZE * 4);
  for (let y = 0; y < WHEEL_SIZE; y++)
    for (let x = 0; x < WHEEL_SIZE; x++) {
      const dx = x - 90,
        dy = y - 90,
        r = Math.sqrt(dx * dx + dy * dy) / 89;
      if (r > 1) continue;
      const c = hsv((Math.atan2(dy, dx) * 180) / Math.PI + 180, r, 1),
        i = (y * WHEEL_SIZE + x) * 4;
      data[i] = parseInt(c.slice(1, 3), 16);
      data[i + 1] = parseInt(c.slice(3, 5), 16);
      data[i + 2] = parseInt(c.slice(5, 7), 16);
      data[i + 3] = 255;
    }
  baseWheel = data;
  return data;
}
export function ColorPicker({
  color,
  onChange,
  recent,
}: {
  color: string;
  onChange: (color: string) => void;
  recent: string[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    [hex, setHex] = useState(color),
    [value, setValue] = useState(100),
    [hue, setHue] = useState(160),
    [sat, setSat] = useState(0.5),
    [error, setError] = useState(false);
  useEffect(() => {
    setHex(color);
    const r = parseInt(color.slice(1, 3), 16) / 255;
    const g = parseInt(color.slice(3, 5), 16) / 255;
    const b = parseInt(color.slice(5, 7), 16) / 255;
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    if (delta > 0) {
      const h =
        max === r
          ? 60 * (((g - b) / delta) % 6)
          : max === g
            ? 60 * ((b - r) / delta + 2)
            : 60 * ((r - g) / delta + 4);
      setHue((h + 360) % 360);
    }
    if (max > 0) {
      setSat(delta / max);
    }
    setValue(Math.round(max * 100));
  }, [color]);
  // The wheel only changes with the value slider, so it is kept between draws: dragging the
  // marker redraws a cached image instead of recomputing 32,000 pixels on every pointer move.
  const wheel = useRef<{ value: number; image: ImageData } | null>(null);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    if (wheel.current?.value !== value) {
      const base = fullBrightnessWheel(),
        image = context.createImageData(WHEEL_SIZE, WHEEL_SIZE),
        scale = value / 100;
      for (let i = 0; i < base.length; i += 4) {
        image.data[i] = (base[i] ?? 0) * scale;
        image.data[i + 1] = (base[i + 1] ?? 0) * scale;
        image.data[i + 2] = (base[i + 2] ?? 0) * scale;
        image.data[i + 3] = base[i + 3] ?? 0;
      }
      wheel.current = { value, image };
    }
    context.putImageData(wheel.current.image, 0, 0);
    const a = ((hue - 180) * Math.PI) / 180,
      cx = 90 + Math.cos(a) * sat * 89,
      cy = 90 + Math.sin(a) * sat * 89;
    context.strokeStyle = color;
    context.lineWidth = 5;
    context.beginPath();
    context.arc(cx, cy, 5, 0, Math.PI * 2);
    context.stroke();
    const fg = getComputedStyle(document.documentElement).getPropertyValue("--foreground").trim();
    context.strokeStyle = fg || "#FFFFFF";
    context.lineWidth = 2;
    context.beginPath();
    context.arc(cx, cy, 5, 0, Math.PI * 2);
    context.stroke();
  }, [hue, sat, value, color]);

  function pick(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const dx = ((event.clientX - bounds.left) / bounds.width) * 180 - 90;
    const dy = ((event.clientY - bounds.top) / bounds.height) * 180 - 90;
    // Recover from black (#000000) so clicking the color wheel never stays locked at 0% value
    const nextValue = value <= 0 ? 100 : value;
    if (value <= 0) setValue(100);
    onChange(
      hsv(
        (Math.atan2(dy, dx) * 180) / Math.PI + 180,
        Math.min(1, Math.sqrt(dx * dx + dy * dy) / 89),
        nextValue / 100
      )
    );
  }
  return (
    <div>
      <div className="paint-color-layout">
        <canvas
          ref={canvas}
          width={180}
          height={180}
          className="hsv-wheel"
          role="img"
          aria-label="HSV color wheel"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            pick(e);
          }}
          onPointerMove={(e) => {
            if (
              (e.buttons & 1) === 1 ||
              (e.pointerType !== "mouse" && e.currentTarget.hasPointerCapture(e.pointerId))
            ) {
              pick(e);
            }
          }}
        />
        <div>
          <label className="control-label" htmlFor="brush-hex">
            Brush color
          </label>
          <div className="color-input-row">
            <input
              type="color"
              className="native-color"
              value={color}
              onChange={(e) => onChange(e.target.value.toUpperCase())}
              aria-label="Choose brush color"
            />
            <Input
              id="brush-hex"
              className="h-9 min-w-0 font-mono text-[11px]"
              value={hex}
              aria-invalid={error}
              maxLength={7}
              onChange={(e) => {
                const v = e.target.value;
                setHex(v);
                if (/^#[\da-f]{6}$/i.test(v)) {
                  onChange(v.toUpperCase());
                  setError(false);
                } else setError(true);
              }}
              onBlur={() => {
                if (!/^#[\da-f]{6}$/i.test(hex)) {
                  setHex(color);
                  setError(false);
                }
              }}
            />
          </div>
          <div className="swatch-grid">
            {SWATCHES.map((swatch) => (
              <Button
                key={swatch}
                type="button"
                variant="ghost"
                className={`color-swatch ${color === swatch ? "selected" : ""}`}
                aria-label={`Color ${swatch}`}
                title={swatch}
                onClick={() => onChange(swatch)}
                style={{ "--swatch": swatch } as CSSProperties}
              />
            ))}
          </div>
          <div className="mt-4">
            <span className="control-label mb-2">Recent colors</span>
            <div className="flex gap-1.5">
              {recent.slice(0, 6).map((swatch) => (
                <Button
                  key={swatch}
                  type="button"
                  variant="ghost"
                  className="color-swatch max-w-6"
                  aria-label={`Recent ${swatch}`}
                  onClick={() => onChange(swatch)}
                  style={{ "--swatch": swatch } as CSSProperties}
                />
              ))}
              {recent.length === 0 && <span className="text-[10px] text-muted-foreground">—</span>}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-5">
        <RangeControl
          label="Color value"
          value={value}
          min={0}
          max={100}
          unit="%"
          onChange={(n) => {
            setValue(n);
            onChange(hsv(hue, sat, n / 100));
          }}
        />
      </div>
    </div>
  );
}
