import { describe, expect, it } from "vitest";
import { rgbGainsToWheel, wheelToRgbGains } from "../components/LoqColorWheel";
import {
  createDefaultChannelMap,
  getKeyZoneIndex,
  getKeysForModel,
  KEYBOARD_PROFILES,
  EVISION_98_KEYS,
  TRIMODE_75_KEYS,
  reconcileBridgeLayout,
  repairKeyboardLayout,
  SWARM_VISIBLE_KEY_IDS,
  TOTAL_CHANNELS,
  validateKeyboardLayout,
  VISIBLE_KEY_IDS,
  type KeyboardModel,
} from "../lib/keyboardLayout";
import { generateVisualizerFrame } from "../lib/effectsEngine";
import { hardwareColors, validateMapping } from "../lib/hardwareBridge";

describe("Universal 98% EVision & Multi-Layout Keyboard Mapping Validation", () => {
  it("represents every expected 98% EVision physical key exactly once with non-overlapping coordinates", () => {
    expect(EVISION_98_KEYS).toHaveLength(98);
    expect(VISIBLE_KEY_IDS.size).toBe(98);
    expect(TOTAL_CHANNELS).toBe(106);

    const report = validateKeyboardLayout(EVISION_98_KEYS, { expectedCount: 98 });
    expect(report.valid).toBe(true);
    expect(report.missingIds).toEqual([]);
    expect(report.duplicatePhysicalIds).toEqual([]);
    expect(report.duplicateLedIndices).toEqual([]);
    expect(report.duplicateMatrixCoords).toEqual([]);
    expect(report.invalidHidUsages).toEqual([]);

    // Right-side nav + tall + numpad keys must be intact with accurate geometry
    const pgUp = EVISION_98_KEYS.find((k) => k.id === 15);
    const pgDn = EVISION_98_KEYS.find((k) => k.id === 32);
    const numPlus = EVISION_98_KEYS.find((k) => k.id === 57);
    const numEnt = EVISION_98_KEYS.find((k) => k.id === 92);
    const numZero = EVISION_98_KEYS.find((k) => k.id === 104);
    const numDot = EVISION_98_KEYS.find((k) => k.id === 105);

    expect(pgUp?.col).not.toBe(pgDn?.col);
    expect(numPlus?.height).toBe(2);
    expect(numEnt?.height).toBe(2);
    expect(numZero?.width).toBe(2);
    expect(numDot?.width).toBe(1);

    // Physical bounding-box non-overlap check across all 98 keys
    for (let i = 0; i < EVISION_98_KEYS.length; i++) {
      const a = EVISION_98_KEYS[i]!;
      for (let j = i + 1; j < EVISION_98_KEYS.length; j++) {
        const b = EVISION_98_KEYS[j]!;
        const overlapX = a.x < b.x + b.width - 0.01 && a.x + a.width > b.x + 0.01;
        const overlapY = a.y < b.y + (b.height ?? 1) - 0.01 && a.y + (a.height ?? 1) > b.y + 0.01;
        expect(overlapX && overlapY).toBe(false);
      }
    }
  });

  it("detects missing keys, duplicate physical keys, duplicate LEDs, invalid HID, and duplicate matrix coords", () => {
    const broken = EVISION_98_KEYS.slice(0, 94); // Missing 4 right-side keys
    const missingReport = validateKeyboardLayout(broken, {
      expectedCount: 98,
      requiredIds: [92, 104, 105, 32],
    });
    expect(missingReport.valid).toBe(false);
    expect(missingReport.missingIds).toEqual([104, 105]);

    const corrupted = [
      ...EVISION_98_KEYS.slice(0, 2),
      { ...EVISION_98_KEYS[0]!, hidUsage: 999 }, // duplicate key ID + duplicate matrix + duplicate LED + bad HID
    ];
    const dupReport = validateKeyboardLayout(corrupted, { expectedCount: 3 });
    expect(dupReport.valid).toBe(false);
    expect(dupReport.duplicatePhysicalIds).toContain(0);
    expect(dupReport.duplicateLedIndices).toContain(0);
    expect(dupReport.duplicateMatrixCoords).toContain("0:0");
    expect(dupReport.invalidHidUsages).toContain(0);
    expect(dupReport.keyStatuses[0]).toBe("duplicate");
  });

  it("supports dynamic layout switching across 60%, 65%, 75% Swarm, 80% TKL, 96%, 98%, 100%, Split, and Lenovo LOQ", () => {
    const expectedModels: KeyboardModel[] = [
      "evision_98",
      "trimode_75",
      "lenovo_loq",
      "generic_60",
      "generic_65",
      "generic_tkl",
      "generic_96",
      "generic_100",
      "split_ergo",
    ];
    for (const model of expectedModels) {
      const keys = getKeysForModel(model);
      expect(keys.length).toBeGreaterThanOrEqual(60);
      const rep = validateKeyboardLayout(keys, {
        expectedCount: KEYBOARD_PROFILES[model].expectedKeyCount,
        allowSharedZones: model === "lenovo_loq",
      });
      expect(rep.valid).toBe(true);
      expect(rep.missingIds).toEqual([]);
      expect(rep.duplicatePhysicalIds).toEqual([]);
      expect(rep.duplicateLedIndices).toEqual([]);
      expect(rep.duplicateMatrixCoords).toEqual([]);
      expect(rep.unsupportedLedIds).toEqual([]);
      for (const k of keys) {
        expect(k.matrixRow).toBe(k.row);
      }
      for (let i = 0; i < keys.length; i++) {
        const a = keys[i]!;
        for (let j = i + 1; j < keys.length; j++) {
          const b = keys[j]!;
          const overlapX = a.x < b.x + b.width - 0.01 && a.x + a.width > b.x + 0.01;
          const overlapY = a.y < b.y + (b.height ?? 1) - 0.01 && a.y + (a.height ?? 1) > b.y + 0.01;
          expect(overlapX && overlapY).toBe(false);
        }
      }
    }

    expect(TRIMODE_75_KEYS).toHaveLength(80);
    expect(SWARM_VISIBLE_KEY_IDS.size).toBe(80);
    expect(getKeyZoneIndex(TRIMODE_75_KEYS[0]!)).toBe(0);
    expect(getKeyZoneIndex(TRIMODE_75_KEYS[TRIMODE_75_KEYS.length - 1]!)).toBe(3);
  });

  it("maps Del, PgUp, PgDn, and End LEDs accurately across 75%, 65%, TKL, 100%, and repairs unsupported layouts", () => {
    const navLabels = ["Del", "PgUp", "PgDn", "End"] as const;
    for (const model of ["trimode_75", "generic_65", "generic_tkl", "generic_100"] as KeyboardModel[]) {
      const keys = getKeysForModel(model);
      const rep = validateKeyboardLayout(keys, { expectedCount: KEYBOARD_PROFILES[model].expectedKeyCount });
      for (const label of navLabels) {
        const key = keys.find((k) => k.label === label);
        expect(key).toBeDefined();
        expect(typeof key!.ledIndex).toBe("number");
        expect(key!.ledIndex!).toBeGreaterThanOrEqual(0);
        expect(rep.unsupportedLedIds).not.toContain(key!.id);
        expect(rep.keyStatuses[key!.id]).not.toBe("unsupported");
      }
    }

    // 5-row visualizer lights bottom row (row 4) on 60% / 65% instead of shifting off-grid
    const keys60 = getKeysForModel("generic_60");
    const viz60 = generateVisualizerFrame(
      1.0,
      {
        effect: "pulse-all",
        theme: "dj",
        customColor1: "#00E5FF",
        customColor2: "#FF0080",
        sensitivity: 1.5,
        decay: 0.8,
        peakCaps: true,
      },
      100,
      keys60
    );
    expect(viz60[96]).not.toBe("#000000");

    // Reconcile & auto-repair broken LED mapping + verify Swarm End(87) passes hardwareColors
    const broken = keys60.map((k, idx) => (idx === 5 ? { ...k, ledIndex: null } : k));
    expect(validateKeyboardLayout(broken).unsupportedLedIds).toContain(broken[5]!.id);
    const repaired = repairKeyboardLayout(broken);
    expect(validateKeyboardLayout(repaired).valid).toBe(true);

    const swarmMap = Object.fromEntries(TRIMODE_75_KEYS.map((k) => [k.id, k.ledIndex!]));
    const validatedSwarm = validateMapping(swarmMap, TRIMODE_75_KEYS, 128);
    const hwOut = hardwareColors({ 13: "#112233", 15: "#445566", 32: "#778899", 87: "#AABBCC" }, validatedSwarm, TRIMODE_75_KEYS);
    expect(hwOut[91]).toBe("#112233");
    expect(hwOut[92]).toBe("#445566");
    expect(hwOut[93]).toBe("#778899");
    expect(hwOut[94]).toBe("#AABBCC");

    const reconciled = reconcileBridgeLayout(
      getKeysForModel("generic_tkl").filter((k) => k.id === 51),
      { 51: 110 }
    );
    expect(reconciled[0]?.ledIndex).toBe(110);
    expect(reconciled[0]?.mappingStatus).toBe("verified");
  });

  it("initializes all 106 channels in default map", () => {
    const map = createDefaultChannelMap("#112233");
    expect(Object.keys(map)).toHaveLength(106);
    expect(map[0]).toBe("#112233");
    expect(map[105]).toBe("#112233");
  });

  it("converts Lenovo LOQ color wheel coordinates to bounded RGB gains and back", () => {
    expect(wheelToRgbGains(0, 0)).toEqual({ rGain: 1, gGain: 1, bGain: 1 });
    expect(wheelToRgbGains(0, 1)).toEqual({ rGain: 1, gGain: 0.25, bGain: 0.25 });
    expect(wheelToRgbGains(120, 1)).toEqual({ rGain: 0.25, gGain: 1, bGain: 0.25 });
    expect(wheelToRgbGains(240, 1)).toEqual({ rGain: 0.25, gGain: 0.25, bGain: 1 });

    const cool = rgbGainsToWheel({ rGain: 0.86, gGain: 0.86, bGain: 1.0 });
    expect(Math.round(cool.hueDeg)).toBe(240);
    expect(cool.radius).toBeCloseTo(0.14 / 0.75, 2);

    const roundTrip = wheelToRgbGains(cool.hueDeg, cool.radius);
    expect(roundTrip.rGain).toBeCloseTo(0.86, 2);
    expect(roundTrip.gGain).toBeCloseTo(0.86, 2);
    expect(roundTrip.bGain).toBe(1);
  });
});
