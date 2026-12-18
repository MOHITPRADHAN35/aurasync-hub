import { EVISION_98_KEYS, type KeyDef } from "./keyboardLayout";

export interface KeyBloomParams {
  brightnessSync?: boolean;
  brightnessIntensity?: number;
  zoneMode: "21_columns" | "5_zones" | "7_zones" | "2d_grid";
  brightnessFactor: number;
  saturationFactor: number;
  colorChangeThreshold: number;
  debounceDurationMs: number;
  speedPreset: "smooth" | "fast" | "instant" | "cinematic";
}

export interface AmbilightParams {
  subMode: "gamer-music" | "ambient";
  vibrance: number;
  gamma: number;
  minBright: number;
  smoothFactor: number;
  fps: number;
  audioPump: boolean;
}

export interface VisualizerParams {
  effect: "beat-bars" | "v-beat" | "pulse-all";
  theme: "dj" | "neon" | "fire" | "ice" | "custom";
  customColor1: string;
  customColor2: string;
  sensitivity: number;
  decay: number;
  peakCaps: boolean;
}

export interface BannerParams {
  text: string;
  style: "scroll" | "giant";
  colorMode: "rainbow" | "solid" | "gradient";
  color1: string;
  color2: string;
  speed: number;
  spacing: number;
}

export interface RgbEffectsParams {
  preset: "aurora" | "gradient-wave" | "breathing" | "starlight" | "matrix-rain" | "reactive-ripple";
  color1: string;
  color2: string;
  speed: number;
  saturation: number;
}

export interface ReactivePulse {
  x: number;
  y: number;
  timeSec: number;
  color: string;
}

const FONT_6X5: Record<string, string[]> = {
  A: ["01110", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10011", "10001", "10001", "01111"],
  H: ["10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "11111"],
  J: ["00111", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "11100", "10010", "10001", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "11011", "10001"],
  X: ["10001", "01010", "00100", "00100", "01010", "10001"],
  Y: ["10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00010", "00100", "01000", "11111"],
  "3": ["11110", "00001", "01110", "00001", "00001", "11110"],
  "4": ["10010", "10010", "11111", "00010", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "11110"],
  "6": ["01110", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000"],
  "8": ["01110", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "01111", "00001", "00001", "01110"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000"],
  "!": ["00100", "00100", "00100", "00100", "00000", "00100"],
  "-": ["00000", "00000", "11111", "00000", "00000", "00000"],
};

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lit = Math.max(0, Math.min(100, l)) / 100;
  const k = (n: number) => (n + hue / 30) % 12;
  const a = sat * Math.min(lit, 1 - lit);
  const f = (n: number) =>
    Math.round(255 * (lit - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return `#${[f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function scaleHexBrightness(hex: string, brightnessPct: number, saturationMul = 1): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#000000";
  const factor = Math.max(0, Math.min(1, brightnessPct / 100));
  let r = (parseInt(clean.slice(0, 2), 16) || 0) / 255;
  let g = (parseInt(clean.slice(2, 4), 16) || 0) / 255;
  let b = (parseInt(clean.slice(4, 6), 16) || 0) / 255;
  if (Math.abs(saturationMul - 1) > 0.01) {
    const lum = (r + g + b) / 3;
    r = Math.max(0, Math.min(1, lum + (r - lum) * saturationMul));
    g = Math.max(0, Math.min(1, lum + (g - lum) * saturationMul));
    b = Math.max(0, Math.min(1, lum + (b - lum) * saturationMul));
  }
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255 * factor)));
  return `#${[toByte(r), toByte(g), toByte(b)].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function lerpHex(hex1: string, hex2: string, t: number): string {
  const clampT = Math.max(0, Math.min(1, t));
  const c1 = hex1.replace("#", "");
  const c2 = hex2.replace("#", "");
  const r1 = parseInt(c1.slice(0, 2), 16) || 0;
  const g1 = parseInt(c1.slice(2, 4), 16) || 0;
  const b1 = parseInt(c1.slice(4, 6), 16) || 0;
  const r2 = parseInt(c2.slice(0, 2), 16) || 0;
  const g2 = parseInt(c2.slice(2, 4), 16) || 0;
  const b2 = parseInt(c2.slice(4, 6), 16) || 0;
  const r = Math.round(r1 + (r2 - r1) * clampT);
  const g = Math.round(g1 + (g2 - g1) * clampT);
  const b = Math.round(b1 + (b2 - b1) * clampT);
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function generateKeyBloomFrame(
  timeSec: number,
  params: KeyBloomParams,
  brightnessPct: number,
  keys: KeyDef[] = EVISION_98_KEYS
): { keyColors: Record<number, string>; zoneStrip: string[] } {
  const maxCol = Math.max(13, ...keys.map((k) => k.col));
  const numCols = maxCol + 1;
  const sat = Math.min(100, 45 + params.saturationFactor * 7);
  const lit = Math.min(60, 25 + params.brightnessFactor * 3.5);
  const speedMul =
    params.speedPreset === "instant"
      ? 2.2
      : params.speedPreset === "fast"
        ? 1.5
        : params.speedPreset === "cinematic"
          ? 0.45
          : 0.9;

  const zoneStrip: string[] = [];
  for (let c = 0; c < numCols; c++) {
    let bucket = c;
    if (params.zoneMode === "5_zones") bucket = Math.floor((c * 5) / numCols) * (numCols / 5);
    else if (params.zoneMode === "7_zones") bucket = Math.floor((c * 7) / numCols) * (numCols / 7);
    const hue = (bucket * (294 / numCols) + timeSec * 42 * speedMul) % 360;
    zoneStrip.push(scaleHexBrightness(hslToHex(hue, sat, lit), brightnessPct));
  }

  const keyColors: Record<number, string> = {};
  for (const k of keys) {
    if (params.zoneMode === "2d_grid") {
      const hue = (k.col * (294 / numCols) + k.row * 22 + timeSec * 45 * speedMul) % 360;
      keyColors[k.id] = scaleHexBrightness(hslToHex(hue, sat, lit), brightnessPct);
    } else {
      keyColors[k.id] = zoneStrip[Math.min(numCols - 1, Math.max(0, k.col))] ?? "#00E5FF";
    }
  }
  return { keyColors, zoneStrip };
}

export function generateAmbilightFrame(
  timeSec: number,
  params: AmbilightParams,
  brightnessPct: number,
  keys: KeyDef[] = EVISION_98_KEYS
): Record<number, string> {
  const keyColors: Record<number, string> = {};
  const beat = params.audioPump ? 0.8 + 0.2 * Math.pow(Math.sin(timeSec * 4.5) * 0.5 + 0.5, 2) : 1;
  const effBright = brightnessPct * beat;

  if (params.subMode === "ambient") {
    const hue = (timeSec * 25) % 360;
    const col = scaleHexBrightness(hslToHex(hue, Math.min(100, 55 + params.vibrance * 12), 52), effBright);
    for (const k of keys) keyColors[k.id] = col;
    return keyColors;
  }

  const maxX = Math.max(12, ...keys.map((k) => k.x + k.width));
  for (const k of keys) {
    const hue = (((k.x / maxX) * 320 - k.y * 18 + timeSec * 36) % 360 + 360) % 360;
    const sat = Math.min(100, 50 + params.vibrance * 14);
    keyColors[k.id] = scaleHexBrightness(hslToHex(hue, sat, 52), effBright);
  }
  return keyColors;
}

export function generateVisualizerFrame(
  timeSec: number,
  params: VisualizerParams,
  brightnessPct: number,
  keys: KeyDef[] = EVISION_98_KEYS
): Record<number, string> {
  const keyColors: Record<number, string> = {};
  const maxCol = Math.max(13, ...keys.map((k) => k.col));
  const maxRow = Math.max(4, ...keys.map((k) => k.row));
  const beat = Math.pow(Math.sin(timeSec * 5.2) * 0.5 + 0.5, 1.5);

  const pickThemeColor = (col: number, rowRatio: number) => {
    if (params.theme === "neon") return lerpHex("#FF00A8", "#00F0FF", col / maxCol);
    if (params.theme === "fire") return lerpHex("#FF1E00", "#FFD000", rowRatio);
    if (params.theme === "ice") return lerpHex("#0044FF", "#A5F3FC", rowRatio);
    if (params.theme === "custom") return lerpHex(params.customColor1, params.customColor2, col / maxCol);
    return hslToHex((col / (maxCol + 1)) * 260, 95, 52);
  };

  if (params.effect === "pulse-all") {
    const pulsePct = brightnessPct * (0.2 + 0.8 * beat);
    const col = scaleHexBrightness(pickThemeColor(maxCol / 2, beat), pulsePct);
    for (const k of keys) keyColors[k.id] = col;
    return keyColors;
  }

  const center = maxCol / 2;
  const heightScale = (maxRow + 1) / 6;
  for (const k of keys) {
    let colHeight = 0;
    if (params.effect === "v-beat") {
      const dist = Math.abs(k.col - center) / center;
      colHeight = Math.max(0.5, beat * 6 * heightScale * (1 - dist * 0.55) * params.sensitivity);
    } else {
      const wave = Math.sin(k.col * 0.6 + timeSec * 7.5) * 0.5 + 0.5;
      colHeight = Math.min(maxRow + 1, (wave * 4.5 + beat * 2.5) * heightScale * params.sensitivity * 0.75);
    }
    const rowFromBottom = maxRow - k.row;
    if (rowFromBottom <= colHeight) {
      keyColors[k.id] = scaleHexBrightness(pickThemeColor(k.col, rowFromBottom / Math.max(1, maxRow)), brightnessPct);
    } else if (params.peakCaps && Math.abs(rowFromBottom - Math.ceil(colHeight)) < 0.6) {
      keyColors[k.id] = scaleHexBrightness("#FFFFFF", brightnessPct * 0.75);
    } else {
      keyColors[k.id] = "#0F131D";
    }
  }
  return keyColors;
}

export function generateBannerFrame(
  timeSec: number,
  params: BannerParams,
  brightnessPct: number,
  keys: KeyDef[] = EVISION_98_KEYS
): Record<number, string> {
  const keyColors: Record<number, string> = {};
  const maxCol = Math.max(13, ...keys.map((k) => k.col));
  const text = (params.text || "AURASYNC").toUpperCase().slice(0, 32);
  const cols: number[][] = [];
  const padded = ` ${text}  `;

  if (params.style === "giant") {
    const idx = Math.floor(timeSec / Math.max(0.3, 2.5 - params.speed * 0.08)) % Math.max(1, text.length);
    const ch = text[idx] || "M";
    const bmp = FONT_6X5[ch] ?? FONT_6X5[" "]!;
    const giantStart = maxCol <= 15 ? 1 : 3;
    const giantEnd = maxCol <= 15 ? 15 : 17;
    for (const k of keys) {
      const lit = k.col >= giantStart && k.col <= giantEnd && bmp[k.row]?.[Math.floor((k.col - giantStart) / 3)] === "1";
      if (lit) {
        const base =
          params.colorMode === "solid"
            ? params.color1
            : params.colorMode === "gradient"
              ? lerpHex(params.color1, params.color2, k.col / maxCol)
              : hslToHex(((k.col / maxCol) * 320 + timeSec * 90) % 360, 95, 55);
        keyColors[k.id] = scaleHexBrightness(base, brightnessPct);
      } else {
        keyColors[k.id] = "#0B0E16";
      }
    }
    return keyColors;
  }

  for (const ch of padded) {
    const bmp = FONT_6X5[ch] ?? FONT_6X5[" "]!;
    for (let c = 0; c < 5; c++) {
      cols.push(bmp.map((row) => (row[c] === "1" ? 1 : 0)));
    }
    for (let s = 0; s < params.spacing; s++) {
      cols.push([0, 0, 0, 0, 0, 0]);
    }
  }

  const totalW = Math.max(1, cols.length);
  const offset = Math.floor(timeSec * params.speed) % totalW;

  for (const k of keys) {
    const active = cols[(offset + k.col) % totalW]?.[k.row] === 1;
    if (active) {
      const base =
        params.colorMode === "solid"
          ? params.color1
          : params.colorMode === "gradient"
            ? lerpHex(params.color1, params.color2, k.col / maxCol)
            : hslToHex(((k.col / maxCol) * 320 + timeSec * 110) % 360, 95, 55);
      keyColors[k.id] = scaleHexBrightness(base, brightnessPct);
    } else {
      keyColors[k.id] = "#0D1018";
    }
  }
  return keyColors;
}

export function generateRgbEffectFrame(
  timeSec: number,
  params: RgbEffectsParams,
  brightnessPct: number,
  keys: KeyDef[],
  pulses: ReactivePulse[] = []
): Record<number, string> {
  const keyColors: Record<number, string> = {};
  const maxX = Math.max(12, ...keys.map((k) => k.x + k.width));
  const spd = params.speed;

  for (const k of keys) {
    const nx = k.x / maxX;
    const ny = k.y / 6;
    let hex = "#0F172A";

    if (params.preset === "gradient-wave") {
      const phase = (Math.sin((nx * 2 + timeSec * spd * 0.6) * Math.PI) + 1) / 2;
      hex = lerpHex(params.color1, params.color2, phase);
    } else if (params.preset === "aurora") {
      const h = (140 + Math.sin(nx * 4 + timeSec * spd) * 70 + Math.cos(ny * 3 - timeSec * 0.7) * 55 + 360) % 360;
      hex = hslToHex(h, 90, 50);
    } else if (params.preset === "breathing") {
      const wave = (Math.sin(timeSec * spd * 1.4) + 1) / 2;
      hex = lerpHex("#090D16", lerpHex(params.color1, params.color2, nx), wave);
    } else if (params.preset === "starlight") {
      const spark = Math.pow(Math.max(0, Math.sin(k.id * 12.9898 + timeSec * spd * 2.1)), 12);
      hex = spark > 0.25 ? lerpHex(params.color1, "#FFFFFF", spark) : "#0D1220";
    } else if (params.preset === "matrix-rain") {
      const colDrop = ((timeSec * spd * 2.2 + (k.col * 0.73) % 5) % 7) - k.row;
      hex = colDrop >= 0 && colDrop < 2.2 ? lerpHex("#00FF88", "#064E3B", colDrop / 2.2) : "#060B10";
    } else {
      // reactive-ripple
      let hitColor = "#0D1320";
      for (const p of pulses) {
        const age = timeSec - p.timeSec;
        if (age >= 0 && age < 1.5) {
          const ringR = age * (6.5 * spd);
          const dist = Math.hypot(k.x - p.x, k.y - p.y);
          if (Math.abs(dist - ringR) < 1.45) {
            hitColor = lerpHex(p.color, "#0D1320", age / 1.5);
          }
        }
      }
      hex = hitColor;
    }

    keyColors[k.id] = scaleHexBrightness(hex, brightnessPct, params.saturation);
  }
  return keyColors;
}
