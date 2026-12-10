import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getExternalCalibration,
  getLoqCalibration,
  isValidLocalBridgeUrl,
  sendModeToBridge,
  setExternalCalibration,
  setLoqCalibration,
} from "../lib/hardwareBridge";

describe("Security controls in hardwareBridge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("permits only valid loopback HTTP URLs with unprivileged ports", () => {
    expect(isValidLocalBridgeUrl("http://127.0.0.1:8765")).toBe(true);
    expect(isValidLocalBridgeUrl("http://localhost:8765")).toBe(true);

    // SSRF / protocol / external host rejections
    expect(isValidLocalBridgeUrl("http://evil.com:8765")).toBe(false);
    expect(isValidLocalBridgeUrl("http://169.254.169.254:8765")).toBe(false);
    expect(isValidLocalBridgeUrl("https://127.0.0.1:8765")).toBe(false);
    expect(isValidLocalBridgeUrl("javascript:alert(1)")).toBe(false);
    expect(isValidLocalBridgeUrl("http://127.0.0.1:80")).toBe(false);
    expect(isValidLocalBridgeUrl("http://user:pass@127.0.0.1:8765")).toBe(false);
  });

  it("blocks sendModeToBridge to non-local URLs without making network calls", async () => {
    const res = await sendModeToBridge("http://169.254.169.254:8080", {
      mode: "keybloom",
      params: {},
      brightness: 100,
      paused: false,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("127.0.0.1");
  });

  it("routes External Keyboard and Lenovo LOQ calibration endpoints strictly to their own devices", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({
          ok: true,
          calibration: { rGain: 1, gGain: 1, bGain: 1, gamma: 1.75, saturation: 1.45 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await getExternalCalibration("http://127.0.0.1:8765");
    await setExternalCalibration("http://127.0.0.1:8765", { preset: "vivid" });
    await getLoqCalibration("http://127.0.0.1:8765");
    await setLoqCalibration("http://127.0.0.1:8765", { preset: "balanced" });

    expect(calls).toEqual([
      "http://127.0.0.1:8765/api/external-calibration",
      "http://127.0.0.1:8765/api/external-calibration",
      "http://127.0.0.1:8765/api/loq-calibration",
      "http://127.0.0.1:8765/api/loq-calibration",
    ]);
  });
});
