import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolveLightingTarget,
  sendCustomKeysToBridge,
  sendModeToBridge,
  type DevicePreference,
} from "../lib/hardwareBridge";

const baseUrl = "http://127.0.0.1:8765";
const request = (deviceModel: DevicePreference = "external") =>
  sendModeToBridge(baseUrl, {
    mode: "keybloom",
    params: { lightingPreset: "raindrops" },
    brightness: 100,
    paused: false,
    deviceModel,
  });

const response = (fields: object) => new Response(JSON.stringify(fields));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("KeyBloom device routing", () => {
  it("migrates the old model and layout choices to the three hardware targets", () => {
    expect(
      ["all", "lenovo_loq", "trimode_75", "evision_98", "generic_65", "auto"].map(
        resolveLightingTarget,
      ),
    ).toEqual(["all", "lenovo_loq", "external", "external", "external", "external"]);
  });

  it("refuses to send preset commands to a stale screen-only bridge", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL) =>
      response({ connected: true, hardwareConfirmed: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await request();
    expect(result).toMatchObject({
      ok: false,
      hardwareConfirmed: false,
      error: expect.stringContaining("Restart"),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(baseUrl + "/api/status?target=external");
  });

  it("waits for the requested revision to be applied to the detected external keyboard", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => response({ connected: true, keybloomProtocol: 1 }))
      .mockImplementationOnce(async () =>
        response({
          connected: true,
          keybloomPreset: "raindrops",
          keybloomRevision: 7,
          requestedKeybloomRevision: 7,
          keybloomAppliedRevision: 6,
          deviceModel: "lenovo_loq",
          hardwareConfirmed: true,
        }),
      )
      .mockImplementationOnce(async () =>
        response({
          connected: true,
          keybloomProtocol: 1,
          keybloomPreset: "raindrops",
          keybloomRevision: 7,
          keybloomAppliedRevision: 7,
          externalDeviceModel: "trimode_75",
          deviceModel: "trimode_75",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    expect(await request()).toEqual({ ok: true, hardwareConfirmed: true });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).deviceModel).toBe("external");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("drops an old target request when the user switches during bridge preflight", async () => {
    let current = true;
    let finishStatus!: (result: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finishStatus = resolve;
    });
    const fetchMock = vi.fn(async (_url: RequestInfo | URL) => pending);
    vi.stubGlobal("fetch", fetchMock);
    const result = sendModeToBridge(
      baseUrl,
      {
        mode: "keybloom",
        params: { lightingPreset: "raindrops" },
        paused: false,
        brightness: 100,
        deviceModel: "lenovo_loq",
      },
      () => current,
    );
    current = false;
    finishStatus(response({ connected: true, keybloomProtocol: 1 }));
    expect(await result).toMatchObject({ ok: false, hardwareConfirmed: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(baseUrl + "/api/status?target=lenovo_loq");
  });

  it("never reports an internal write as an applied external effect", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
      response({
        connected: true,
        keybloomProtocol: 1,
        keybloomPreset: "raindrops",
        keybloomRevision: 7,
        keybloomAppliedRevision: 7,
        deviceModel: "lenovo_loq",
        ...(init?.method === "POST" ? { requestedKeybloomRevision: 7 } : {}),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = request();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toMatchObject({ ok: true, hardwareConfirmed: false });
  });

  it("accepts Bluetooth preset and custom lighting only from a bridge with Bluetooth support", async () => {
    const bluetooth = {
      connected: true,
      keybloomProtocol: 1,
      keybloomPreset: "raindrops",
      keybloomRevision: 9,
      keybloomAppliedRevision: 9,
      requestedKeybloomRevision: 9,
      externalDeviceModel: "trimode_75",
      deviceModel: "trimode_75",
      transport: "bluetooth",
      hardwareConfirmed: true,
    };
    vi.stubGlobal("fetch", vi.fn(async () => response(bluetooth)));
    const expected = {
      ok: false,
      hardwareConfirmed: false,
      error: expect.stringContaining("Update and restart the Windows bridge"),
    };
    expect(await request()).toMatchObject(expected);
    expect(await sendCustomKeysToBridge(baseUrl, { 0: "#FF0000" }, 100, "external")).toMatchObject(expected);

    vi.stubGlobal("fetch", vi.fn(async () => response({ ...bluetooth, swarmBluetoothLighting: true })));
    const confirmed = { ok: true, hardwareConfirmed: true };
    expect(await request()).toMatchObject(confirmed);
    expect(await request("all")).toMatchObject(confirmed);
    expect(await sendCustomKeysToBridge(baseUrl, { 0: "#FF0000" }, 100, "external")).toMatchObject(confirmed);
  });

  it("reports laptop-only success when Sync all can only see the Kreo over Bluetooth", async () => {
    const status = {
      connected: true,
      deviceModel: "lenovo_loq",
      transport: "internal",
      externalDeviceModel: "trimode_75",
      deviceTransports: { trimode_75: "bluetooth", lenovo_loq: "internal" },
      keybloomProtocol: 1,
      keybloomPreset: "raindrops",
      keybloomRevision: 11,
      keybloomAppliedRevision: 11,
      requestedKeybloomRevision: 11,
      hardwareConfirmed: true,
    };
    vi.stubGlobal("fetch", vi.fn(async () => response(status)));
    const partial = { ok: true, hardwareConfirmed: true, notice: expect.stringContaining("Laptop synced.") };
    expect(await request("all")).toMatchObject(partial);
    expect(await sendModeToBridge(baseUrl, { mode: "ambilight", params: {}, brightness: 100, paused: false, deviceModel: "all" }))
      .toMatchObject(partial);
    expect(await sendCustomKeysToBridge(baseUrl, { 0: "#FF0000" }, 100, "all")).toMatchObject(partial);
    expect(await request("external")).toMatchObject({ ok: false, hardwareConfirmed: false });
  });

  it("does not confirm external Ambilight or custom writes using a laptop acknowledgement", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ connected: true, deviceModel: "lenovo_loq", hardwareConfirmed: true })));
    expect(await sendModeToBridge(baseUrl, { mode: "ambilight", params: {}, brightness: 100, paused: false, deviceModel: "external" }))
      .toMatchObject({ ok: true, hardwareConfirmed: false });
    expect(await sendCustomKeysToBridge(baseUrl, { 0: "#FF0000" }, 100, "external"))
      .toMatchObject({ ok: true, hardwareConfirmed: false });
  });

  it("distinguishes a frame sent to a receiver from keyboard confirmation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({
      connected: true,
      keybloomProtocol: 1,
      keybloomPreset: "raindrops",
      keybloomRevision: 10,
      requestedKeybloomRevision: 10,
      keybloomAppliedRevision: 10,
      deviceModel: "trimode_75",
      transport: "2.4g",
      hardwareConfirmed: false,
    })));
    expect(await request()).toEqual({ ok: true, hardwareConfirmed: false, sentOverReceiver: true });
  });

  it("asks for a bridge restart before sending a new effect to an older bridge", async () => {
    const fetchMock = vi.fn(async () => response({ connected: true, keybloomProtocol: 1 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendModeToBridge(baseUrl, {
      mode: "keybloom",
      params: { lightingPreset: "color-sparks" },
      brightness: 100,
      paused: false,
    });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("Restart") });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
