import { describe, expect, it } from "vitest";
import { modeForView, parseView, viewForMode } from "@/lib/views";

describe("view links", () => {
  it("opens each studio mode from its link name", () => {
    expect(modeForView(parseView("keybloom")!)).toBe("keybloom");
    expect(modeForView(parseView("ambilight")!)).toBe("ambilight");
    expect(modeForView(parseView("visualizer")!)).toBe("audio");
    expect(modeForView(parseView("banner")!)).toBe("text");
    expect(modeForView(parseView("custom")!)).toBe("custom");
  });

  it("ignores unknown sections cleanly", () => {
    for (const name of ["effects", "dashboard", "devices", "scanner", "settings", "", 3, null]) {
      expect(parseView(name)).toBeUndefined();
    }
  });

  it("writes the link name for the active mode", () => {
    expect(viewForMode("audio")).toBe("visualizer");
    expect(viewForMode("text")).toBe("banner");
  });
});
