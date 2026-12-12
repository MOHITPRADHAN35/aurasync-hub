import catalog from "../../bridge/keybloom_presets.json";
import { getKeyZoneIndex, type KeyDef } from "./keyboardLayout";

export const KEYBLOOM_PRESETS = catalog;
export type LightingOutput = "per-key" | "zones" | "white";
export type LightingPulse = { x: number; y: number; age: number };
export type KeyBloomLighting = {
  preset: string;
  speed: number;
  color1: string;
  color2: string;
};

export const DEFAULT_KEYBLOOM_LIGHTING: KeyBloomLighting = {
  preset: "screen-sync",
  speed: 1,
  color1: "#28D6C5",
  color2: "#AE52FF",
};

const presetsById = new Map(catalog.map((preset) => [preset.id, preset]));
const BLACK = "#000000";
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const fract = (n: number) => n - Math.floor(n);
const wave = (n: number) => (1 + Math.sin(n * Math.PI * 2)) / 2;
const noise = (x: number, y: number, salt: number) =>
  fract(Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453);

export function readKeyBloomLighting(value: unknown): KeyBloomLighting {
  if (!value || typeof value !== "object") return DEFAULT_KEYBLOOM_LIGHTING;
  const { preset, speed, color1, color2 } = value as Partial<KeyBloomLighting>;
  const color = (hex: unknown, fallback: string) =>
    typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback;
  return {
    preset: typeof preset === "string" && presetsById.has(preset) ? preset : "screen-sync",
    speed:
      typeof speed === "number" && Number.isFinite(speed) ? Math.max(0.25, Math.min(3, speed)) : 1,
    color1: color(color1, DEFAULT_KEYBLOOM_LIGHTING.color1),
    color2: color(color2, DEFAULT_KEYBLOOM_LIGHTING.color2),
  };
}

export function keyBloomOutputPreset(preset: string, output: LightingOutput) {
  const effect = presetsById.get(preset);
  if (!effect) return;
  return presetsById.get(
    output === "per-key" ? effect.id : effect[output === "zones" ? "zone" : "white"],
  );
}

export function isReactiveKeyBloom(preset: string) {
  return presetsById.get(preset)?.pattern === "reaction";
}

// Coordinates and phases match the native bridge renderer.
function sample(
  pattern: string,
  args: readonly number[],
  t: number,
  x: number,
  y: number,
  pulses: readonly LightingPulse[],
  output: LightingOutput,
): [tone: number, level: number] {
  const [a = 0, b = 0, c = 0, d = 0] = args;
  const dx = x - 0.5;
  const dy = y - 0.5;
  switch (pattern) {
    case "off":
      return [0, 0];
    case "solid":
      return [0, 1];
    case "breath":
      return [0, 0.04 + 0.96 * wave(t * a) ** b];
    case "heartbeat": {
      const p = fract(t * a);
      return [
        0,
        0.03 + 0.97 * Math.max(0, 1 - Math.abs(p - 0.19) * 11, 0.62 - Math.abs(p - 0.4) * 7),
      ];
    }
    case "flow":
      return [x * a + y * b + t * c, 1];
    case "wheel":
      return [Math.atan2(dy, dx) / (Math.PI * 2) + t * a, 1];
    case "aurora":
      return [
        0.49 + 0.26 * wave(x * 0.9 + t * a) + 0.15 * wave(y - x - t * a * 0.7),
        0.55 + 0.45 * wave(x - y + t * 0.3),
      ];
    case "beam": {
      const p = fract(a * x + b * y + c * t);
      return [p + y * 0.25, 0.06 + 0.94 * clamp(1 - p / d) ** 1.65];
    }
    case "scan":
      return [x, 0.05 + 0.95 * clamp(1 - Math.abs(x - wave(t * a)) * b) ** 2];
    case "rings": {
      const dist = Math.hypot(dx, dy * c);
      const f = dist * a + t * b;
      return [f + y * 0.2, 0.08 + 0.92 * wave(f) ** 3];
    }
    case "shadow":
      return [x + y * 0.35, 1 - 0.95 * wave(x * 1.2 + y * 0.2 - t * a) ** 5];
    case "rain": {
      const column = Math.floor(x * c);
      const f = fract(t * (a + noise(column, 1, d) * 0.25) + noise(column, 0, d) - y * 0.72);
      const drop = clamp(1 - f / b) ** 2;
      return [drop * 0.25, 0.04 + 0.96 * drop];
    }
    case "spark": {
      const offset = noise(Math.floor(x * 24), Math.floor(y * 8), c);
      const sparkle = wave(offset + t * (a + offset * 0.25)) ** b;
      return [0.15 + sparkle * 0.17, 0.045 + 0.955 * sparkle];
    }
    case "snake": {
      const row = Math.min(5, Math.floor(y * 6));
      const position = (row + (row % 2 ? 1 - x : x)) / 6;
      const trail = clamp(1 - fract(t * a - position) * 7);
      return [trail * 0.27, 0.025 + trail * 0.975];
    }
    case "checker":
      return [
        fract((Math.floor(x * 12) + Math.floor(y * 7)) / 2) + wave(t * a) * 0.12,
        0.35 + 0.65 * wave(t * a + (Math.floor(x * 12) + Math.floor(y * 7)) * 0.5),
      ];
    case "terrain": {
      const f =
        wave(x * 1.9 + b * y * 0.7 + t * a) * 0.55 + wave(x * 7.1 + y * 2.2 - t * a * 0.7) * 0.45;
      return [f * 0.5, 0.11 + 0.89 * f];
    }
    case "reaction": {
      let level = 0.04;
      for (const pulse of pulses) {
        const age = pulse.age;
        if (age < 0 || age >= 1) continue;
        const distance = Math.hypot(x - pulse.x, (y - pulse.y) * 0.55);
        const spread =
          output === "white"
            ? 1
            : output === "zones"
              ? clamp(1 - Math.abs(x - pulse.x) * 3)
              : a
                ? clamp(1 - Math.abs(distance - age * 0.95) * 15)
                : clamp(1 - distance * 24);
        level = Math.max(level, spread * (1 - age) ** 1.3);
      }
      return [0, level];
    }
    default:
      return [0, 0];
  }
}

type Rgb = readonly [number, number, number];

function toRgb(hex: string): Rgb {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function hueRgb(tone: number): Rgb {
  const hue = fract(tone) * 6;
  const h = (n: number) => {
    const k = (n + hue) % 6;
    return 255 * (1 - Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return [h(5), h(3), h(1)];
}

export function createKeyBloomSampler(
  lighting: KeyBloomLighting,
  output: LightingOutput,
  elapsed: number,
  brightness: number,
  pulses: readonly LightingPulse[] = [],
) {
  const preset = keyBloomOutputPreset(lighting.preset, output);
  if (!preset || preset.pattern === "screen") return () => BLACK;
  const primary = toRgb(lighting.color1);
  const secondary = toRgb(lighting.color2);
  const toHex = (value: number) => Math.round(value).toString(16).padStart(2, "0");
  const scale = clamp(brightness / 100);
  const t = elapsed * lighting.speed;
  return (x: number, y: number) => {
    const [tone, level] = sample(preset.pattern, preset.motion ?? [], t, x, y, pulses, output);
    const strength = level * scale;
    if (output === "white") return "#" + toHex(255 * strength).repeat(3);
    const blend = wave(tone - 0.25);
    const rgb =
      preset.palette === "rainbow"
        ? hueRgb(tone)
        : preset.palette === "blend"
          ? primary.map((channel, i) => channel + ((secondary[i] ?? 0) - channel) * blend)
          : primary;
    return "#" + rgb.map((c) => toHex(c * strength)).join("");
  };
}

const specialKeyUsages: Record<string, number> = {
  Escape: 0x29,
  Enter: 0x28,
  Tab: 0x2b,
  Space: 0x2c,
  Backspace: 0x2a,
  CapsLock: 0x39,
  ArrowRight: 0x4f,
  ArrowLeft: 0x50,
  ArrowDown: 0x51,
  ArrowUp: 0x52,
  Insert: 0x49,
  Home: 0x4a,
  PageUp: 0x4b,
  Delete: 0x4c,
  End: 0x4d,
  PageDown: 0x4e,
  Minus: 0x2d,
  Equal: 0x2e,
  BracketLeft: 0x2f,
  BracketRight: 0x30,
  Backslash: 0x31,
  Semicolon: 0x33,
  Quote: 0x34,
  Backquote: 0x35,
  Comma: 0x36,
  Period: 0x37,
  Slash: 0x38,
  NumpadEnter: 0x58,
  NumpadAdd: 0x57,
  NumpadSubtract: 0x56,
  NumpadDecimal: 0x63,
};

export function keyBloomKeyForCode(code: string, keys: readonly KeyDef[]) {
  let usage = specialKeyUsages[code];
  if (/^Key[A-Z]$/.test(code)) usage = code.charCodeAt(3) - 65 + 4;
  if (/^Digit[0-9]$/.test(code)) usage = ((Number(code.slice(5)) + 9) % 10) + 0x1e;
  if (/^F([1-9]|1[0-2])$/.test(code)) usage = Number(code.slice(1)) + 0x39;
  if (/^Numpad[0-9]$/.test(code)) usage = ((Number(code.slice(6)) + 9) % 10) + 0x59;
  return usage === undefined ? undefined : keys.find((key) => key.hidUsage === usage);
}

export function keyBloomKeyPoint(key: KeyDef, keys: readonly KeyDef[]) {
  return {
    x: key.col / Math.max(1, ...keys.map((item) => item.col)),
    y: key.row / Math.max(1, ...keys.map((item) => item.row)),
  };
}

export function generateKeyBloomLightingFrame(
  lighting: KeyBloomLighting,
  output: LightingOutput,
  elapsed: number,
  brightness: number,
  keys: readonly KeyDef[],
  pulses: readonly LightingPulse[] = [],
) {
  const render = createKeyBloomSampler(lighting, output, elapsed, brightness, pulses);
  if (output === "white") {
    const color = render(0.5, 0.5);
    return Object.fromEntries(keys.map((key) => [key.id, color]));
  }
  if (output === "zones") {
    const colors = Array.from({ length: 4 }, (_, zone) => render((zone + 0.5) / 4, 0.5));
    return Object.fromEntries(keys.map((key) => [key.id, colors[getKeyZoneIndex(key)] ?? BLACK]));
  }
  const maxCol = Math.max(1, ...keys.map((key) => key.col));
  const maxRow = Math.max(1, ...keys.map((key) => key.row));
  return Object.fromEntries(
    keys.map((key) => [key.id, render(key.col / maxCol, key.row / maxRow)]),
  );
}
