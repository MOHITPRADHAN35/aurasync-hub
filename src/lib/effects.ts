import {
  blankMap,
  KEYBOARD,
  OFF,
  type KeyColorMap,
  type KeyDefinition,
} from "./keyboard";
import { lerpHex, scaleHexBrightness } from "./effectsEngine";

export type Mode = "keybloom" | "ambilight" | "audio" | "text" | "custom";

export type Parameters = {
  zone: string;
  brightnessFactor: number;
  saturation: number;
  threshold: number;
  debounce: number;
  transition: string;
  subMode: string;
  vibrance: number;
  gamma: number;
  floor: number;
  smoothness: number;
  fps: number;
  beat: boolean;
  effect: string;
  theme: string;
  bass: number;
  decay: number;
  peaks: boolean;
  text: string;
  textStyle: string;
  colorMode: string;
  colorA: string;
  colorB: string;
  speed: number;
  spacing: number;
};

export const DEFAULT_PARAMETERS: Parameters = {
  zone: "21",
  brightnessFactor: 5,
  saturation: 6.5,
  threshold: 0.05,
  debounce: 50,
  transition: "Smooth",
  subMode: "gamer",
  vibrance: 2,
  gamma: 0.8,
  floor: 20,
  smoothness: 0.65,
  fps: 30,
  beat: true,
  effect: "bars",
  theme: "DJ Spectrum",
  bass: 1.5,
  decay: 0.65,
  peaks: true,
  text: "AURASYNC",
  textStyle: "scroll",
  colorMode: "Rainbow Wave",
  colorA: "#6EE7CF",
  colorB: "#E480DB",
  speed: 5,
  spacing: 1,
};

export const LIMITS = {
  brightness: [0, 100],
  brightnessFactor: [1, 10],
  saturation: [1, 8],
  threshold: [0.01, 0.2],
  vibrance: [1, 4],
  gamma: [0.4, 1.2],
  floor: [0, 120],
  fps: [15, 60],
} as const;

export function bannerText(value: string) {
  return value.slice(0, 32);
}

export function hsv(h: number, s = 0.8, v = 1): string {
  const hue = (((h % 360) + 360) % 360) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const m = v - c;
  const values =
    hue < 1
      ? [c, x, 0]
      : hue < 2
        ? [x, c, 0]
        : hue < 3
          ? [0, c, x]
          : hue < 4
            ? [0, x, c]
            : hue < 5
              ? [x, 0, c]
              : [c, 0, x];
  return (
    "#" +
    values
      .map((n) =>
        Math.round(Math.min(1, Math.max(0, n + m)) * 255)
          .toString(16)
          .padStart(2, "0")
      )
      .join("")
  );
}

export function scaleColor(color: string, factor: number): string {
  return scaleHexBrightness(color, Math.max(0, Math.min(1, factor)) * 100);
}

export function blend(a: string, b: string, amount: number): string {
  return lerpHex(a, b, amount);
}

export function toWhiteLuminanceHex(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return OFF;
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  const lum = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
  const h = lum.toString(16).padStart(2, "0").toUpperCase();
  return `#${h}${h}${h}`;
}

export function smoothFrame(
  previous: KeyColorMap,
  target: KeyColorMap,
  smoothness: number
): KeyColorMap {
  const amount = Math.max(0.03, 1 - Math.min(1, Math.max(0, smoothness)));
  return Object.fromEntries(
    Object.entries(target).map(([id, color]) => [
      id,
      blend(previous[Number(id)] ?? OFF, color, amount),
    ])
  );
}

const FONT: Record<string, string[]> = {
  A: ["01110", "10001", "11111", "10001", "10001"],
  B: ["11110", "10001", "11110", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "11110", "10000", "11111"],
  F: ["11111", "10000", "11110", "10000", "10000"],
  G: ["01111", "10000", "10111", "10001", "01111"],
  H: ["10001", "10001", "11111", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "11111"],
  J: ["00111", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "11100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001"],
  O: ["01110", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "11110", "10000", "10000"],
  Q: ["01110", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "11110", "10010", "10001"],
  S: ["01111", "10000", "01110", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10101", "11011", "10001"],
  X: ["10001", "01010", "00100", "01010", "10001"],
  Y: ["10001", "01010", "00100", "00100", "00100"],
  Z: ["11111", "00010", "00100", "01000", "11111"],
  "0": ["01110", "10011", "10101", "11001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00010", "00100", "11111"],
  "3": ["11110", "00001", "01110", "00001", "11110"],
  "4": ["10010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "11110"],
  "6": ["01110", "10000", "11110", "10001", "01110"],
  "7": ["11111", "00010", "00100", "01000", "01000"],
  "8": ["01110", "10001", "01110", "10001", "01110"],
  "9": ["01110", "10001", "01111", "00001", "01110"],
  " ": ["00000", "00000", "00000", "00000", "00000"],
  "!": ["00100", "00100", "00100", "00000", "00100"],
  "?": ["01110", "00001", "00110", "00000", "00100"],
};

export function makeFrame(
  mode: Mode,
  p: Parameters,
  custom: KeyColorMap,
  time: number,
  brightness: number,
  keys: KeyDefinition[] = KEYBOARD,
  whiteOnly = false
): KeyColorMap {
  const result = blankMap();
  const beat = 0.5 + 0.5 * Math.sin(time * 5);
  const maxCol = Math.max(12, Math.ceil(Math.max(...keys.map((k) => k.x + k.width))));
  const maxRow = Math.max(4, ...keys.map((k) => k.row));

  for (const key of keys) {
    let color = OFF;
    const col = Math.min(maxCol - 1, Math.floor(key.x + key.width / 2));
    const row = key.row;

    if (mode === "custom") color = custom[key.id] ?? OFF;
    if (mode === "keybloom") {
      const groups = p.zone === "5" ? 5 : p.zone === "7" ? 7 : maxCol;
      const zone = Math.floor((col / maxCol) * groups) / groups;
      const speed =
        p.transition === "Instant"
          ? 14
          : p.transition === "Fast"
            ? 8
            : p.transition === "Cinematic"
              ? 1.5
              : 4;
      const debounceTime = p.debounce
        ? (Math.floor((time * 1000) / p.debounce) * p.debounce) / 1000
        : time;
      const change =
        Math.floor((debounceTime * speed) / (p.threshold * 25 + 0.2)) * (p.threshold * 25 + 0.2);
      color = hsv(
        160 + zone * 170 + change + (p.zone === "grid" ? row * 13 : row * 2),
        Math.min(0.94, p.saturation / 8),
        Math.min(1, p.brightnessFactor / 7)
      );
    }
    if (mode === "ambilight") {
      const hue =
        p.subMode === "ambient"
          ? 180 + Math.sin(time * 0.2) * 70
          : 160 + col * 8 + row * 4 + time * 3;
      const value = Math.max(
        p.floor / 255,
        Math.pow(p.beat ? 0.55 + 0.45 * beat : 0.8, p.gamma)
      );
      color = hsv(hue, Math.min(0.95, p.vibrance / 4), value);
    }
    if (mode === "audio") {
      const level = Math.min(
        maxRow + 1,
        (2.2 + 1.8 * Math.sin(time * (1.4 + p.decay) + col * 0.55) + beat * p.bass) *
          ((maxRow + 1) / 6) *
          (p.effect === "wave" ? 1 - Math.abs(col - maxCol / 2) / maxCol : 1)
      );
      const rowFromBottom = maxRow - row;
      const lit = p.effect === "pulse" ? true : rowFromBottom < level;
      const hue =
        p.theme === "Neon Cyber"
          ? 280 + col * 3
          : p.theme === "Fire / Lava"
            ? 4 + row * 7
            : p.theme === "Ice Blue"
              ? 195 + col * 2
              : 150 + col * 11;
      const chosen =
        p.theme === "Custom Gradient" ? blend(p.colorA, p.colorB, col / (maxCol - 1)) : hsv(hue, 0.82, 1);
      color = lit
        ? scaleColor(chosen, p.effect === "pulse" ? Math.min(1, 0.15 + (beat * p.bass) / 2) : 0.85)
        : p.peaks && Math.abs(rowFromBottom - level) < 0.6
          ? chosen
          : OFF;
    }
    if (mode === "text") {
      const text = p.text.toUpperCase() || " ";
      let x: number;
      let character: string;
      let glyphRow: number;
      if (p.textStyle === "giant") {
        character = text[Math.floor((time * p.speed) / 8) % text.length] ?? " ";
        x = Math.min(4, Math.floor((col / maxCol) * 5));
        glyphRow = Math.min(4, Math.floor((row * 5) / 6));
      } else {
        const stride = 5 + p.spacing;
        const total = text.length * stride + maxCol;
        const position = (col + Math.floor(time * p.speed) + total - maxCol) % total;
        character = text[Math.floor(position / stride)] ?? " ";
        x = position % stride;
        glyphRow = row;
      }
      const lit = (FONT[character] ?? FONT["?"])?.[glyphRow]?.[x] === "1";
      const chosen =
        p.colorMode === "Solid Color"
          ? p.colorA
          : p.colorMode === "Dual Gradient"
            ? blend(p.colorA, p.colorB, col / (maxCol - 1))
            : hsv(col * 15 + time * 25, 0.85, 1);
      color = lit ? chosen : OFF;
    }
    const scaled = scaleColor(color, brightness / 100);
    result[key.id] = whiteOnly ? toWhiteLuminanceHex(scaled) : scaled;
  }
  return result;
}
