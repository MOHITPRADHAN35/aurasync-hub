import catalog from "../../bridge/keybloom_presets.json";
import { getKeyZoneIndex, type KeyDef } from "./keyboardLayout";

export const KEYBLOOM_PRESETS = catalog;
export type LightingOutput = "per-key" | "zones" | "white";
export type LightingPulse = { x: number; y: number; age: number; stroke?: number };
export const KEYBLOOM_STROKE_COLORS = 12;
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
function smoothstep(n: number) {
  const x = clamp(n);
  return x * x * (3 - 2 * x);
}
const fract = (n: number) => n - Math.floor(n);
const wave = (n: number) => (1 + Math.sin(n * Math.PI * 2)) / 2;
const noise = (x: number, y: number, salt: number) =>
  fract(Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453);

export function readKeyBloomLighting(value: unknown): KeyBloomLighting {
  if (!value || typeof value !== "object") return DEFAULT_KEYBLOOM_LIGHTING;
  const { preset, speed, color1, color2 } = value as Partial<KeyBloomLighting>;
  const color = (hex: unknown, fallback: string) =>
    typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback;
  const legacyScan = preset === "plasma-scan";
  const legacyDouble = preset === "double-plasma-blades";
  let nextPreset = preset;
  if (legacyScan) nextPreset = "plasma-x-scan";
  else if (legacyDouble) nextPreset = "plasma-blades";
  else if (preset === "heart-ripple") nextPreset = "color-sparks";
  const defaultColors = typeof nextPreset === "string" && (nextPreset === "plasma-x-scan" || legacyDouble)
    ? presetsById.get(nextPreset)?.colors
    : undefined;
  const primary = legacyDouble || (legacyScan && color(color1, "").toUpperCase() === "#22E7FF") ? undefined : color1;
  const secondary = legacyDouble || (legacyScan && color(color2, "").toUpperCase() === "#F519BA") ? undefined : color2;
  return {
    preset: typeof nextPreset === "string" && presetsById.has(nextPreset) ? nextPreset : "screen-sync",
    speed:
      typeof speed === "number" && Number.isFinite(speed) ? Math.max(0.25, Math.min(3, speed)) : 1,
    color1: color(primary, defaultColors?.[0] ?? DEFAULT_KEYBLOOM_LIGHTING.color1),
    color2: color(secondary, defaultColors?.[1] ?? DEFAULT_KEYBLOOM_LIGHTING.color2),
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
  const pattern = presetsById.get(preset)?.pattern;
  return pattern === "reaction" || pattern === "color-sparks" || pattern === "spectrum-heart-ripple";
}

type LightingGrid = { maxCol: number; maxRow: number };

function createHeartRippleSampler(
  contour: readonly (readonly number[])[],
  duration: number,
  pulses: readonly LightingPulse[],
  { maxCol, maxRow }: LightingGrid,
): (x: number, y: number) => [tone: number, level: number] {
  const ringRadius = contour.at(-1)?.[1] ?? 4.15;
  const extentX = Math.max(ringRadius, ...contour.map(([x = 0]) => x));
  const extentY = Math.max(ringRadius, ...contour.map(([, y = 0]) => Math.abs(y)));

  const hearts = pulses.flatMap(({ x, y, age: seconds, stroke }, index) => {
    if (seconds < 0 || seconds >= duration) return [];
    const age = seconds / duration;
    const opening = smoothstep((age - 0.05) / 0.35);
    const expansion = smoothstep((age - 0.375) / 0.355);
    const scale = 0.23 + 0.32 * opening + 0.45 * expansion;
    const morph = smoothstep((age - 0.24) / 0.18);
    // Interpolate the growing ring into the heart's right half. The pressed key stays at the origin.
    const points = morph > 0 ? contour.map(([x = 0, y = 0], i) => {
      const angle = Math.PI * i / (contour.length - 1);
      return [
        ringRadius * Math.sin(angle) * (1 - morph) + x * morph,
        -ringRadius * Math.cos(angle) * (1 - morph) + y * morph,
      ];
    }) : [];
    const segments = points.slice(0, -1).map(([x = 0, y = 0], i) => {
      const [endX = x, endY = y] = points[i + 1] ?? [];
      const dx = endX - x;
      const dy = endY - y;
      return { x, y, dx, dy, lengthSquared: dx * dx + dy * dy };
    });
    return [{
      x, y, age, variant: (stroke ?? index) % 3, scale, segments,
      radius: ringRadius * scale,
      flash: 1 - smoothstep(seconds / 0.12),
      outline: smoothstep((age - 0.025) / 0.12) * smoothstep((1 - age) / 0.35),
    }];
  });
  if (!hearts.length) return () => [0, 0];

  return (x, y) => {
    let tone = 0;
    let level = 0;
    for (const heart of hearts) {
      const localX = Math.abs(x - heart.x) * maxCol;
      const localY = (y - heart.y) * maxRow;
      if (localX > extentX * heart.scale + 0.98 || Math.abs(localY) > extentY * heart.scale + 0.98) continue;

      const distance = Math.hypot(localX, localY);
      const flash = heart.flash * clamp(1 - distance / 1.35) ** 1.3;
      let outline = 0;
      if (distance >= 0.55 && heart.outline > 0) {
        let edge = Math.abs(distance - heart.radius);
        if (heart.segments.length) {
          const scaledX = localX / heart.scale;
          const scaledY = localY / heart.scale;
          let nearest = Infinity;
          for (const { x: startX, y: startY, dx, dy, lengthSquared } of heart.segments) {
            const x = scaledX - startX;
            const y = scaledY - startY;
            const projection = clamp((x * dx + y * dy) / lengthSquared);
            nearest = Math.min(nearest, (x - projection * dx) ** 2 + (y - projection * dy) ** 2);
          }
          edge = Math.sqrt(nearest) * heart.scale;
        }
        outline = heart.outline * Math.max(smoothstep(1 - edge / 0.68), 0.32 * smoothstep(1 - edge / 0.98));
      }
      const strength = Math.max(flash, outline);
      if (strength > 0 && strength >= level) {
        tone = heart.variant === 0
          ? 0.57 + 0.075 * clamp(distance / 4)
          : 0.37 + 0.45 * wave((heart.age - distance * 0.07) * 1.35 + 0.1 * heart.variant);
        level = strength;
      }
    }
    return [tone, level];
  };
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
  const [a = 0, b = 0, c = 0, d = 0, drift = 0] = args;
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
    case "blades": {
      const tilt = (y - 0.5) * c;
      const left = clamp(1 - Math.abs(x + tilt - wave(t * a)) * b);
      const right = clamp(1 - Math.abs(x - tilt - wave(t * a + 0.5)) * b);
      return [left >= right ? 0 : 0.5, 0.035 + 0.965 * Math.max(left, right) ** 1.6];
    }
    case "plasma-x-scan": {
      const phase = t * a - 0.25;
      const span = output === "zones" ? 0.22 : c;
      const offset = output === "zones" ? span / 2 : (y - 0.5) * span;
      const width = output === "zones" ? 4.6 : b;
      const center = span / 2 + (1 - span) * wave(phase);
      const previous = span / 2 + (1 - span) * wave(phase - 0.065);
      const beam = (position: number) => Math.max(
        clamp(1 - Math.abs(position - center) * width) ** 1.15,
        0.34 * clamp(1 - Math.abs(position - previous) * width * 0.56) ** 2,
      );
      const blue = beam(x - offset);
      const amber = beam(x + offset);
      const mix = amber / (blue + amber || 1) * 0.5;
      return [mix, 0.018 + 0.982 * Math.max(blue, amber)];
    }
    case "orbit": {
      const angle = t * a * Math.PI * 2;
      const head = Math.hypot(dx - 0.34 * Math.cos(angle), (dy - 0.36 * Math.sin(angle)) * 0.58);
      const tailAngle = angle - 0.8;
      const tail = Math.hypot(dx - 0.34 * Math.cos(tailAngle), (dy - 0.36 * Math.sin(tailAngle)) * 0.58);
      const glow = clamp(1 - head * 6) ** 1.6;
      const trail = 0.55 * clamp(1 - tail * 5) ** 2;
      return [glow * 0.5, 0.035 + 0.965 * Math.max(glow, trail)];
    }
    case "rain": {
      const column = Math.floor((x + y * drift) * c);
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
    case "color-sparks": {
      let tone = 0;
      let level = 0;
      for (const [index, { x: px, y: py, age, stroke = index }] of pulses.entries()) {
        if (age < 0 || age >= 1) continue;
        let strength = 0;
        if (output === "white" || (output === "zones" && Math.min(3, Math.floor(x * 4)) === Math.min(3, Math.floor(px * 4)))) {
          strength = clamp(1 - age * 1.9);
        } else if (output === "per-key") {
          const distance = Math.hypot(x - px, (y - py) * 0.38);
          const flash = clamp(1 - distance * 25) * clamp(1 - age * 2.1);
          const nearby = clamp(1 - Math.abs(distance - 0.078) * 29);
          const twinkle = 0.45 + 0.55 * wave(age * 8 + noise(x, y, stroke));
          const scatter = nearby * twinkle * clamp((age - 0.045) * 14) * clamp(1 - age * 1.55);
          strength = Math.max(flash, scatter);
        }
        if (strength >= level) {
          tone = (stroke * 5 + 11) / KEYBLOOM_STROKE_COLORS;
          level = strength;
        }
      }
      return [tone, level];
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
  grid: LightingGrid = { maxCol: 15, maxRow: 5 },
) {
  const preset = keyBloomOutputPreset(lighting.preset, output);
  if (!preset || preset.pattern === "screen") return () => BLACK;
  const primary = toRgb(lighting.color1);
  const secondary = toRgb(lighting.color2);
  const toHex = (value: number) => Math.round(value).toString(16).padStart(2, "0");
  const scale = clamp(brightness / 100);
  const t = elapsed * lighting.speed;
  const pulseSpeed = presetsById.get(lighting.preset)?.pulseSpeed ? lighting.speed : 1;
  const heart = preset.heartOutline && preset.heartDuration
    ? createHeartRippleSampler(preset.heartOutline, preset.heartDuration / pulseSpeed, pulses, grid)
    : undefined;
  const timedPulses = !heart && pulseSpeed !== 1
    ? pulses.map((pulse) => ({ ...pulse, age: pulse.age * pulseSpeed }))
    : pulses;
  return (x: number, y: number) => {
    const [tone, level] = heart
      ? heart(x, y)
      : sample(preset.pattern, preset.motion ?? [], t, x, y, timedPulses, output);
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

export function queueKeyBloomPulse(
  presetId: string,
  queued: Array<Omit<LightingPulse, "age" | "stroke"> & { stroke: number; when: number }>,
  pulse: Omit<LightingPulse, "age" | "stroke"> & { stroke: number },
  now: number,
  wired = false,
  speed = 1,
) {
  const preset = presetsById.get(presetId);
  const interval = preset?.heartRepeatInterval;
  if (!interval) return [...queued.slice(-11), { ...pulse, when: now }];
  const duration = (wired && preset.wiredHeart
    ? preset.wiredHeart.durationSeconds
    : preset.heartDuration ?? 1) / speed;
  const active = queued.filter(({ when }) => now - when < duration);
  let when = now;
  for (const previous of active) {
    if (previous.x === pulse.x && previous.y === pulse.y) {
      when = Math.max(when, previous.when + interval);
    }
  }
  active.push({ ...pulse, when });
  return active;
}

export function keyBloomKeyPoint(key: KeyDef, keys: readonly KeyDef[]) {
  return {
    x: key.col / Math.max(1, ...keys.map((item) => item.col)),
    y: key.row / Math.max(1, ...keys.map((item) => item.row)),
  };
}

type WiredHeart = NonNullable<(typeof catalog)[number]["wiredHeart"]>;

// Match make_wired_heart_sampler in the native bridge. All distances are in key units.
function createWiredHeartSampler(
  config: WiredHeart,
  pulses: readonly LightingPulse[],
  keys: readonly KeyDef[],
  { maxCol, maxRow }: LightingGrid,
  speed: number,
  brightness: number,
) {
  const xs = keys.map(key => key.x + key.width / 2);
  const left = Math.min(...xs) + config.halfWidth;
  const right = Math.max(...xs) - config.halfWidth;
  const scale = clamp(brightness / 100);
  const hearts = pulses.flatMap(({ x, y, age: elapsed, stroke }, index) => {
    const age = elapsed * speed;
    if (age < 0 || age >= config.durationSeconds) return [];
    const px = x * maxCol, py = y * maxRow;
    const opening = smoothstep(age / config.openSeconds);
    const release = smoothstep((age - config.holdUntilSeconds) / (config.durationSeconds - config.holdUntilSeconds));
    const cx = px + (Math.max(left, Math.min(right, px)) - px) * opening;
    const cy = py + (config.centerY - py) * opening;
    const size = 0.12 + 0.88 * opening;
    const sx = size * (1 + 0.43 * release), sy = size * (1 + 0.16 * release);
    const points = config.outline.map(([u = 0, v = 0]) => ({ u: u * sx, v: v * sy }));
    const segments = points.slice(1).map((end, i) => {
      const { u, v } = points[i]!;
      const dx = end.u - u, dy = end.v - v;
      return { u, v, dx, dy, inverse: 1 / (dx * dx + dy * dy) };
    });
    const [base = 0, drift = 0] = config.hueSweeps[(stroke ?? index) % config.hueSweeps.length]!;
    return [{
      px, py, cx, cy, segments, width: config.halfWidth * sx, hue: base + drift * age,
      radius: 0.45 + 1.1 * smoothstep(age / 0.2), flash: 1 - smoothstep((age - 0.058) / 0.21),
      gain: smoothstep(age / 0.16), fade: 1 - release,
    }];
  });

  return (nx: number, ny: number) => {
    const x = nx * maxCol, y = ny * maxRow;
    let total = 0, peak = 0, red = 0, green = 0, blue = 0;
    for (const h of hearts) {
      const localX = Math.abs(x - h.cx), localY = y - h.cy;
      const glow = h.flash
        ? h.flash * Math.exp(-0.5 * ((x - h.px) ** 2 + (y - h.py) ** 2) / h.radius ** 2)
        : 0;
      let edge = 0;
      if (h.gain && localX < h.width + 1.5) {
        let nearest = Infinity;
        for (const { u, v, dx, dy, inverse } of h.segments) {
          const a = localX - u, b = localY - v;
          const t = clamp((a * dx + b * dy) * inverse);
          nearest = Math.min(nearest, (a - t * dx) ** 2 + (b - t * dy) ** 2);
        }
        edge = h.gain * Math.exp(-0.5 * nearest / 0.365 ** 2);
      }
      const strength = Math.max(glow, edge) * h.fade;
      if (strength < 0.5 / 255) continue;
      const weight = strength ** 3;
      const [r, g, b] = hueRgb(h.hue + 0.007 * (x - h.cx));
      red += (0.08 * 255 + 0.92 * r) * weight;
      green += (0.08 * 255 + 0.92 * g) * weight;
      blue += (0.08 * 255 + 0.92 * b) * weight;
      peak = Math.max(peak, strength);
      total += weight;
    }
    if (!total) return BLACK;
    return "#" + [red, green, blue].map(c =>
      Math.round(c * peak * scale / total).toString(16).padStart(2, "0")
    ).join("");
  };
}

export function generateKeyBloomLightingFrame(
  lighting: KeyBloomLighting,
  output: LightingOutput,
  elapsed: number,
  brightness: number,
  keys: readonly KeyDef[],
  pulses: readonly LightingPulse[] = [],
  wired = false,
) {
  const maxCol = Math.max(1, ...keys.map((key) => key.col));
  const maxRow = Math.max(1, ...keys.map((key) => key.row));
  const usePhysicalCenters = output === "per-key" && lighting.preset === "spectrum-heart-ripple";
  const keysByCell = usePhysicalCenters && new Map(keys.map((key) => [key.row * (maxCol + 1) + key.col, key]));
  const alignedPulses = keysByCell ? pulses.map((pulse) => {
    const col = Math.round(pulse.x * maxCol);
    const row = Math.round(pulse.y * maxRow);
    const key = keysByCell.get(row * (maxCol + 1) + col);
    const centerX = key ? key.x + key.width / 2 : col + 0.5;
    const centerY = key ? key.y + (key.height ?? 1) / 2 : row + 0.5;
    return { ...pulse, x: pulse.x + (centerX - col) / maxCol, y: pulse.y + (centerY - row) / maxRow };
  }) : pulses;
  const grid = { maxCol, maxRow };
  const wiredHeart = wired && usePhysicalCenters && presetsById.get(lighting.preset)?.wiredHeart;
  const render = wiredHeart
    ? createWiredHeartSampler(wiredHeart, alignedPulses, keys, grid, lighting.speed, brightness)
    : createKeyBloomSampler(lighting, output, elapsed, brightness, alignedPulses, grid);

  if (output === "white") {
    const color = render(0.5, 0.5);
    return Object.fromEntries(keys.map((key) => [key.id, color]));
  }
  if (output === "zones") {
    const colors = Array.from({ length: 4 }, (_, zone) => render((zone + 0.5) / 4, 0.5));
    return Object.fromEntries(keys.map((key) => [key.id, colors[getKeyZoneIndex(key)] ?? BLACK]));
  }
  return Object.fromEntries(
    keys.map((key) => {
      const x = usePhysicalCenters ? key.x + key.width / 2 : key.col;
      const y = usePhysicalCenters ? key.y + (key.height ?? 1) / 2 : key.row;
      return [key.id, render(x / maxCol, y / maxRow)];
    }),
  );
}
