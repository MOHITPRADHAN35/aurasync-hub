import { describe, expect, it } from "vitest";
import {
  createKeyBloomSampler,
  DEFAULT_KEYBLOOM_LIGHTING,
  generateKeyBloomLightingFrame,
  isReactiveKeyBloom,
  keyBloomKeyForCode,
  keyBloomOutputPreset,
  KEYBLOOM_PRESETS,
  readKeyBloomLighting,
} from "../lib/keyBloomLighting";
import { EVISION_98_KEYS, getKeyZoneIndex, LENOVO_LOQ_KEYS, TRIMODE_75_KEYS } from "../lib/keyboardLayout";
import bridgeKeyCenters from "../../bridge/keybloom_key_centers.json";

describe("KeyBloom lighting", () => {
  it("has at least 20 renderable presets with RGB and white fallbacks", () => {
    const effects = KEYBLOOM_PRESETS.filter(({ id }) => id !== "screen-sync" && id !== "off");
    expect(effects.length).toBeGreaterThanOrEqual(20);
    expect(new Set(KEYBLOOM_PRESETS.map((item) => item.id)).size).toBe(KEYBLOOM_PRESETS.length);
    for (const effect of effects) {
      for (const output of ["per-key", "zones", "white"] as const) {
        const lighting = { ...DEFAULT_KEYBLOOM_LIGHTING, preset: effect.id };
        expect(keyBloomOutputPreset(effect.id, output)).toBeDefined();
        const render = createKeyBloomSampler(lighting, output, 1.75, 80);
        expect(render(0.15, 0.4)).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it("keeps spatial patterns per-key and renders coherent zone and white versions", () => {
    const lighting = { ...DEFAULT_KEYBLOOM_LIGHTING, preset: "raindrops" };
    const full = generateKeyBloomLightingFrame(lighting, "per-key", 0.7, 100, TRIMODE_75_KEYS);
    expect(new Set(Object.values(full)).size).toBeGreaterThan(10);

    const zones = generateKeyBloomLightingFrame(lighting, "zones", 0.7, 100, LENOVO_LOQ_KEYS);
    expect(new Set(Object.values(zones)).size).toBe(4);
    for (let zone = 0; zone < 4; zone++) {
      const inZone = LENOVO_LOQ_KEYS.filter((key) => getKeyZoneIndex(key) === zone);
      expect(new Set(inZone.map(({ id }) => zones[id])).size).toBe(1);
    }

    const white = generateKeyBloomLightingFrame(lighting, "white", 0.7, 100, LENOVO_LOQ_KEYS);
    const values = new Set(Object.values(white));
    expect(values.size).toBe(1);
    expect([...values][0]).toMatch(/^#([0-9a-f]{2})\1\1$/);
    const dark = generateKeyBloomLightingFrame(lighting, "per-key", 0.7, 0, TRIMODE_75_KEYS);
    expect(new Set(Object.values(dark))).toEqual(new Set(["#000000"]));
  });

  it("reacts to physical key codes and falls back safely for invalid stored preferences", () => {
    expect(keyBloomKeyForCode("KeyA", TRIMODE_75_KEYS)?.label).toBe("A");
    expect(keyBloomKeyForCode("Digit0", TRIMODE_75_KEYS)?.label).toBe("0");
    expect(keyBloomKeyForCode("Numpad0", TRIMODE_75_KEYS)).toBeUndefined();
    const lighting = { ...DEFAULT_KEYBLOOM_LIGHTING, preset: "reaction" };
    const full = createKeyBloomSampler(lighting, "per-key", 0, 100, [{ x: 0.2, y: 0.3, age: 0 }]);
    const idle = createKeyBloomSampler(lighting, "per-key", 0, 100);
    expect(full(0.2, 0.3)).toBe(lighting.color1.toLowerCase());
    expect(full(0.8, 0.7)).toBe(idle(0.8, 0.7));
    expect(readKeyBloomLighting({ preset: "removed", speed: Infinity })).toEqual(
      DEFAULT_KEYBLOOM_LIGHTING,
    );
  });

  it("animates the new effects and migrates saved Pastel Heart selections", () => {
    expect(KEYBLOOM_PRESETS.some(({ id }) => id === "heart-ripple")).toBe(false);
    expect(readKeyBloomLighting({ preset: "heart-ripple" }).preset).toBe("color-sparks");
    for (const preset of ["plasma-blades", "solar-orbit", "meteor-shower"]) {
      const lighting = { ...DEFAULT_KEYBLOOM_LIGHTING, preset };
      const frame = (time: number) => generateKeyBloomLightingFrame(lighting, "per-key", time, 100, TRIMODE_75_KEYS);
      expect(new Set(Object.values(frame(0))).size).toBeGreaterThan(3);
      expect(frame(0.57)).not.toEqual(frame(0));
    }

    const lighting = { ...DEFAULT_KEYBLOOM_LIGHTING, preset: "solar-orbit" };
    const fromRight = createKeyBloomSampler(lighting, "per-key", 0, 100);
    const fromLeft = createKeyBloomSampler(lighting, "per-key", 0.5 / 0.31, 100);
    expect(fromRight(0.84, 0.5)).toBe(fromLeft(0.16, 0.5));
    expect(fromRight(0.16, 0.5)).toBe(fromLeft(0.84, 0.5));
    expect(fromRight(0.84, 0.5)).not.toBe(fromRight(0.16, 0.5));
  });

  it("migrates saved Double Plasma Blades selections to Plasma Blades", () => {
    expect(KEYBLOOM_PRESETS.some(({ id }) => id === "double-plasma-blades")).toBe(false);
    expect(readKeyBloomLighting({
      preset: "double-plasma-blades", color1: "#00FFFF", color2: "#FF9900",
    })).toEqual({ preset: "plasma-blades", speed: 1, color1: "#211EFF", color2: "#FF19B8" });
  });

  it("scans crossed blue and amber beams and updates the old scan defaults", () => {
    const lighting = readKeyBloomLighting({ preset: "plasma-x-scan" });
    expect(readKeyBloomLighting({ preset: "plasma-scan", color1: "#22e7ff", color2: "#F519BA" })).toEqual(lighting);
    expect(readKeyBloomLighting({ preset: "plasma-scan", color1: "#FCFCFC" }).color1).toBe("#FCFCFC");

    const sample = (phase: number, output: "per-key" | "zones" = "per-key") =>
      createKeyBloomSampler(lighting, output, phase / 0.48, 100);
    const blue = "#2878ff";
    const amber = "#ffaf28";
    const center = sample(0.25);

    expect(center(0.29, 0)).toBe(blue);
    expect(center(0.71, 0)).toBe(amber);
    expect(center(0.29, 1)).toBe(amber);
    expect(center(0.71, 1)).toBe(blue);
    expect(center(0.5, 0.5)).toBe("#949494");
    expect(sample(0)(0, 0)).toBe(blue);
    expect(sample(0.5)(1, 1)).toBe(blue);
    expect(sample(1)(0, 0)).toBe(blue);

    const zones = sample(0.25, "zones");
    const colorBias = (hex: string) => parseInt(hex.slice(1, 3), 16) - parseInt(hex.slice(5, 7), 16);
    expect(colorBias(zones(0.375, 0.5))).toBeGreaterThan(30);
    expect(colorBias(zones(0.625, 0.5))).toBeLessThan(-30);
  });

  it("expands a round boundary before opening into a proportionate hollow heart", () => {
    const lighting = readKeyBloomLighting({ preset: "spectrum-heart-ripple" });
    const grid = { maxCol: 20, maxRow: 12 };
    const render = (age: number, stroke = 0, x = 0.5, y = 0.5) =>
      createKeyBloomSampler(lighting, "per-key", 0, 100, [{ x, y, age: age * 1.55, stroke }], grid);
    const strength = (hex: string) => Math.max(
      parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
    );
    const level = (age: number, dx: number, dy: number) =>
      strength(render(age)(0.5 + dx / grid.maxCol, 0.5 + dy / grid.maxRow));

    expect(isReactiveKeyBloom(lighting.preset)).toBe(true);
    expect(level(0, 0, 0)).toBe(255);
    expect(level(0.1, 1, 0)).toBeGreaterThan(100);
    expect(level(0.1, 1, 0)).toBe(level(0.1, 0, -1));
    expect(level(0.1, 2, 0)).toBe(0);
    expect(level(0.23, 2, 0)).toBeGreaterThan(level(0.23, 1, 0));
    expect(level(0.23, 2, 0)).toBe(level(0.23, 0, 2));

    expect(level(0.42, 2, -2)).toBeGreaterThan(150);
    expect(level(0.42, -2, -2)).toBe(level(0.42, 2, -2));
    expect(level(0.42, 0, -2)).toBeLessThan(40);
    expect(level(0.42, 0, 2)).toBeGreaterThan(100);
    expect(level(0.72, 0, 0)).toBe(0);
    expect(level(0.72, 3, -4)).toBeGreaterThan(100);
    expect(level(0.72, -3, -4)).toBe(level(0.72, 3, -4));
    expect(level(0.72, 0, -4)).toBe(0);
    expect(level(0.72, 0, -2)).toBeGreaterThan(100);
    expect(level(0.72, 0, 4)).toBeGreaterThan(100);
    expect(level(0.72, 0, 4)).toBeGreaterThan(2 * level(0.72, 1, 4));
    expect(level(0.72, 5, -1)).toBeGreaterThan(100);
    expect(level(1, 0, 4)).toBe(0);
    expect(render(0.72, 0)(0.5, 0.5 + 4 / 12)).not.toBe(render(0.72, 1)(0.5, 0.5 + 4 / 12));

    const edge = render(0.72, 0, 0);
    expect(strength(edge(5 / 20, 0.5 - 1 / 12))).toBe(level(0.72, 5, -1));
    expect(edge(0, 0.5)).toBe("#000000");

    const zones = createKeyBloomSampler(lighting, "zones", 0, 100, [{ x: 0.4, y: 0.6, age: 0 }]);
    expect(zones(0.375, 0.5)).not.toBe("#000000");
    expect(zones(0.125, 0.5)).toBe("#000000");
    const white = createKeyBloomSampler(lighting, "white", 0, 100, [{ x: 0.4, y: 0.6, age: 0 }]);
    expect(white(0.5, 0.5)).toBe("#ffffff");
  });

  it("uses the compact, speed-scaled heart only on wired per-key output", () => {
    const lighting = readKeyBloomLighting({ preset: "spectrum-heart-ripple" });
    const keys = TRIMODE_75_KEYS;
    const frame = (age: number, speed = 1, wired = true, strokes = [0]) =>
      generateKeyBloomLightingFrame({ ...lighting, speed }, "per-key", 0, 100, keys,
        strokes.map(stroke => ({ x: 0.4, y: 0.6, age, stroke })), wired);
    const level = (usage: number, colors: Record<number, string>) => {
      const key = keys.find(k => k.hidUsage === usage)!;
      const rgb = parseInt(colors[key.id]!.slice(1), 16);
      return Math.max(rgb >> 16, (rgb >> 8) & 255, rgb & 255);
    };
    const hold = frame(0.39);
    expect(level(25, hold)).toBeGreaterThan(210); // V
    expect(level(16, hold)).toBeGreaterThan(210); // M
    expect(level(44, hold)).toBeGreaterThan(100); // Lower tip at Space
    expect(level(44, frame(0.39, 1, false))).toBeGreaterThan(50);
    expect(frame(1.56, 0.25)).toEqual(hold);
    expect(frame(0.13, 3)).toEqual(hold);
    expect(frame(0.39, 1, true, [0, 1])).toEqual(frame(0.39, 1, true, [1, 0]));
    expect(Object.values(frame(0.845)).every(color => color === "#000000")).toBe(true);
  });

  it("keeps the heart upright over staggered physical key centers", () => {
    const lighting = readKeyBloomLighting({ preset: "spectrum-heart-ripple" });
    const keyCenterX = (key: (typeof TRIMODE_75_KEYS)[number]) => key.x + key.width / 2;
    for (const [model, keys] of [["trimode_75", TRIMODE_75_KEYS], ["evision_98", EVISION_98_KEYS]] as const) {
      const centers: readonly Record<string, readonly (number | null)[]>[] = bridgeKeyCenters[model];
      for (const key of keys) {
        const position = centers[key.row]?.[key.col];
        expect(position?.[0]).toBeCloseTo(keyCenterX(key), 4);
        expect(position?.[1]).toBeCloseTo(key.y + (key.height ?? 1) / 2, 4);
        expect(position?.[2]).toBe(key.hidUsage ?? null);
      }
    }

    const frame = generateKeyBloomLightingFrame(lighting, "per-key", 0, 100, TRIMODE_75_KEYS, [
      { x: 5 / 15, y: 2 / 5, age: 0.42 * 1.55, stroke: 0 },
    ]);
    const centerX = 6;
    for (const row of [0, 1, 2, 3, 4]) {
      const weights = TRIMODE_75_KEYS.filter((key) => key.row === row).map((key) => ({
        x: keyCenterX(key), power: parseInt(frame[key.id]?.slice(5, 7) ?? "00", 16),
      }));
      const total = weights.reduce((sum, key) => sum + key.power, 0);
      const centroid = weights.reduce((sum, key) => sum + key.x * key.power, 0) / total;
      expect(Math.abs(centroid - centerX)).toBeLessThan(0.2);
    }
    expect(frame[42]).toBe("#000000");
  });

  it("sends a new color on each Color Sparks press and keeps the sparks near the key", () => {
    const lighting = { ...DEFAULT_KEYBLOOM_LIGHTING, preset: "color-sparks" };
    const pulse = (age: number, stroke = 0) => ({ x: 0.4, y: 0.6, age, stroke });
    const render = (age: number, stroke = 0) => createKeyBloomSampler(lighting, "per-key", 0, 100, [pulse(age, stroke)]);

    expect(isReactiveKeyBloom(lighting.preset)).toBe(true);
    expect(new Set(Array.from({ length: 12 }, (_, stroke) => render(0, stroke)(0.4, 0.6))).size).toBe(12);
    expect(render(0)(0.4, 0.6)).not.toBe("#000000");
    expect(render(0)(0.4, 0.4)).toBe("#000000");
    expect(render(0.2)(0.4, 0.4)).not.toBe("#000000");
    expect(render(0.2)(0.8, 0.4)).toBe("#000000");
    expect(render(1)(0.4, 0.6)).toBe("#000000");

    const zones = createKeyBloomSampler(lighting, "zones", 0, 100, [pulse(0, 6)]);
    expect(zones(0.375, 0.5)).toBe(render(0, 6)(0.4, 0.6));
    expect(zones(0.125, 0.5)).toBe("#000000");
    const white = createKeyBloomSampler(lighting, "white", 0, 100, [pulse(0)]);
    expect(white(0.5, 0.5)).toBe("#ffffff");
  });
});
