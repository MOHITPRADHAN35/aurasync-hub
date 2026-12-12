import { describe, expect, it } from "vitest";
import {
  createKeyBloomSampler,
  DEFAULT_KEYBLOOM_LIGHTING,
  generateKeyBloomLightingFrame,
  keyBloomKeyForCode,
  keyBloomOutputPreset,
  KEYBLOOM_PRESETS,
  readKeyBloomLighting,
} from "../lib/keyBloomLighting";
import { getKeyZoneIndex, LENOVO_LOQ_KEYS, TRIMODE_75_KEYS } from "../lib/keyboardLayout";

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
});
