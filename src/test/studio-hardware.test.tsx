import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useKeyboardController } from "../hooks/useKeyboardController";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import {
  matchKnownDevice,
  sendLedFrameOverWebHid,
  type HidDeviceLike,
} from "../lib/hardwareAdapters";
import { EVISION_98_KEYS, TRIMODE_75_KEYS } from "../lib/keyboardLayout";
import { KEYBLOOM_PRESETS } from "../lib/keyBloomLighting";
import { KeyboardPreview } from "../components/studio/KeyboardPreview";
import { ModePanel } from "../components/studio/ModePanels";
import { ColorPicker } from "../components/studio/ColorPicker";
import { CalibrationDialog } from "../components/studio/CalibrationDialog";
import { WebControllerDrawer } from "../components/studio/WebControllerDrawer";
import { StartupSplash } from "../components/studio/StartupSplash";
import { sendCustomKeysToBridge, sendModeToBridge, setLaptopCapabilityOverride } from "../lib/hardwareBridge";

function mountControllerHook(autoApplyStartup = false, showModePanel = false) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let latest!: ReturnType<typeof useKeyboardController>;

  function Harness() {
    latest = useKeyboardController({ autoApplyStartup });
    return showModePanel ? <ModePanel controller={latest} /> : null;
  }

  act(() => {
    root.render(<Harness />);
  });

  return {
    get current() {
      return latest;
    },
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("Hardware Adapter, Disconnection, Reconnection, Sync & Profile Persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps Heart Ripple selected when H is pressed on the closed effect dropdown", async () => {
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const ctrl = mountControllerHook(false, true);
    try {
      await act(async () => ctrl.current.setKeyBloomLighting({
        ...ctrl.current.keyBloomLighting,
        preset: "spectrum-heart-ripple",
      }));
      const trigger = document.getElementById("keybloom-effect")!;
      trigger.focus();
      const key = new KeyboardEvent("keydown", { key: "h", code: "KeyH", bubbles: true, cancelable: true });
      act(() => { trigger.dispatchEvent(key); });
      expect(key.defaultPrevented).toBe(true);
      expect(trigger.textContent).toContain("Heart Ripple");
      expect(ctrl.current.keyBloomLighting.preset).toBe("spectrum-heart-ripple");
    } finally {
      ctrl.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("publishes animated preview frames without re-rendering the studio controller", async () => {
    let tick: FrameRequestCallback = () => {};
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      tick = callback;
      return 1;
    });
    const ctrl = mountControllerHook();
    try {
      await act(async () => ctrl.current.setMode("effects"));
      expect(raf).toHaveBeenCalled();
      const controller = ctrl.current;
      const onFrame = vi.fn();
      const unsubscribe = controller.frames.subscribe(onFrame);
      act(() => {
        tick(100);
        tick(160);
      });
      expect(onFrame).toHaveBeenCalledTimes(2);
      expect(ctrl.current).toBe(controller);
      expect(ctrl.current.previewFrame).toBe(controller.frames.get());
      unsubscribe();
    } finally {
      ctrl.unmount();
    }
  });

  it("identifies 98% EVision, 75% Tri-Mode, and Lenovo LOQ hardware and fails gracefully on unsupported WebHID keyboards", async () => {
    expect(matchKnownDevice(0x320f, 0x5055)?.model).toBe("evision_98");
    expect(matchKnownDevice(0x258a, 0x010c)?.model).toBe("trimode_75");
    expect(matchKnownDevice(0x048d, 0xc993)?.model).toBe("lenovo_loq");

    const genericHid: HidDeviceLike = {
      opened: true,
      vendorId: 0x046d,
      productId: 0xc31c,
      productName: "Standard USB Keyboard",
      collections: [{ usagePage: 0x01, usage: 0x06 }],
      open: async () => {},
      close: async () => {},
      sendReport: async () => {},
      sendFeatureReport: async () => {},
    };
    const res = await sendLedFrameOverWebHid(genericHid, EVISION_98_KEYS, { 0: "#FF0000" }, 100);
    expect(res.ok).toBe(false);
    expect(res.confirmed).toBe(false);
    expect(res.error).toContain("no vendor RGB");
  });

  it("sends Hive 98 per-key LED frame via WebHID using physical key.ledIndex (distinct from visual ID)", async () => {
    const reports: Array<{ id: number; bytes: number }> = [];
    const hiveHid: HidDeviceLike = {
      opened: true,
      vendorId: 0x320f,
      productId: 0x5055,
      productName: "98% EVision RGB",
      collections: [{ usagePage: 0xff1c, usage: 0x92, outputReports: [{}] }],
      open: async () => {},
      close: async () => {},
      sendReport: async (reportId, data) => {
        reports.push({ id: reportId, bytes: (data as Uint8Array).byteLength });
      },
      sendFeatureReport: async () => {},
    };

    const res = await sendLedFrameOverWebHid(hiveHid, EVISION_98_KEYS, { 0: "#FF0000", 105: "#00FF00" }, 100);
    expect(res.ok).toBe(true);
    expect(res.confirmed).toBe(true);
    expect(res.bytesWritten).toBe(384);
    expect(reports.length).toBe(7);
  });

  it("sends 2.4 GHz frames with a valid checksum and routes Bluetooth RGB through the Windows bridge", async () => {
    const packets: Array<{ id: number; payload: number[] }> = [];
    const receiver: HidDeviceLike = {
      opened: true,
      vendorId: 0x3554,
      productId: 0xfa09,
      productName: "75% Tri-Mode 2.4 GHz",
      collections: [{ usagePage: 0xff02, usage: 0x02, outputReports: [{}] }],
      open: async () => {},
      close: async () => {},
      sendReport: async (reportId, data) => {
        packets.push({ id: reportId, payload: Array.from(data as Uint8Array) });
      },
      sendFeatureReport: async () => {},
    };

    const res = await sendLedFrameOverWebHid(
      receiver,
      TRIMODE_75_KEYS,
      { 0: "#8B00FF", 16: "#0044FF" },
      100
    );
    expect(res.ok).toBe(true);
    expect(res.confirmed).toBe(false);
    expect(packets.length).toBeGreaterThanOrEqual(1);
    for (const pkt of packets) {
      expect(pkt.id).toBe(0x13);
      expect(pkt.payload.length).toBe(19);
      expect(pkt.payload[0]).toBe(0x88);
      const sum = (0x13 + pkt.payload.slice(0, 18).reduce((a, b) => a + b, 0)) & 0xff;
      expect(pkt.payload[18]).toBe(sum);
    }

    packets.length = 0;
    const bluetooth = { ...receiver, productId: 0xfa07 };
    const bluetoothResult = await sendLedFrameOverWebHid(bluetooth, TRIMODE_75_KEYS, { 0: "#8B00FF" }, 100);
    expect(bluetoothResult).toMatchObject({ ok: false, confirmed: false, error: expect.stringContaining("Use the Windows bridge") });
    expect(packets).toEqual([]);
  });

  it("never reports RGB sync confirmed if bridge reports connected=false or hardware ACK missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ ok: true, connected: false, hardwareConfirmed: false, lastError: "USB disconnected" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    const modeRes = await sendModeToBridge("http://127.0.0.1:8765", {
      mode: "ambilight",
      params: {},
      brightness: 100,
      paused: false,
    });
    expect(modeRes.ok).toBe(false);
    expect(modeRes.hardwareConfirmed).toBe(false);

    const customRes = await sendCustomKeysToBridge("http://127.0.0.1:8765", { 0: "#00E5FF" }, 100);
    expect(customRes.ok).toBe(false);
    expect(customRes.hardwareConfirmed).toBe(false);
  });

  it("handles disconnect/reconnect state transitions and persists saved profiles cleanly", async () => {
    let connected = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/status")) {
          return new Response(
            JSON.stringify({
              connected,
              deviceModel: connected ? "lenovo_loq" : null,
              transport: connected ? "internal" : null,
              availableDevices: connected ? ["lenovo_loq"] : [],
              preferredDevice: "auto",
              activeMode: connected ? "custom" : "off",
              hardwareConfirmed: connected,
              workerAlive: connected,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            connected,
            hardwareConfirmed: connected,
            deviceModel: "lenovo_loq",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      })
    );

    const first = mountControllerHook();

    await act(async () => {
      await first.current.refreshBridgeStatus();
    });
    expect(first.current.bridgeStatus.connected).toBe(false);

    connected = true;
    await act(async () => {
      await first.current.refreshBridgeStatus();
      first.current.paintKey(0, "#123456");
      first.current.setBrightness(70);
    });
    act(() => {
      first.current.saveCurrentProfile("LAN Night");
    });

    expect(first.current.bridgeStatus.connected).toBe(true);
    expect(first.current.bridgeStatus.deviceModel).toBe("lenovo_loq");
    expect(first.current.profiles["LAN Night"]?.brightness).toBe(70);
    first.unmount();

    const second = mountControllerHook();
    expect(second.current.profiles["LAN Night"]?.brightness).toBe(70);
    act(() => {
      second.current.switchProfile("LAN Night");
    });
    expect(second.current.brightness).toBe(70);
    second.unmount();
  });

  it("detects and adapts cleanly to Laptop White Backlit capability & manual overrides", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/laptop-capability")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as { override?: string };
          return new Response(
            JSON.stringify({
              ok: true,
              connected: true,
              deviceModel: "lenovo_loq",
              transport: "internal-white",
              availableDevices: ["lenovo_loq"],
              laptopCapability: body.override === "rgb" ? "rgb" : "white-backlit",
              autoLaptopCapability: "white-backlit",
              laptopCapabilityOverride: body.override ?? "auto",
              whiteBacklightLevels: 2,
              hardwareConfirmed: true,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            connected: true,
            deviceModel: "lenovo_loq",
            transport: "internal-white",
            availableDevices: ["lenovo_loq"],
            laptopCapability: "white-backlit",
            autoLaptopCapability: "white-backlit",
            laptopCapabilityOverride: "auto",
            whiteBacklightLevels: 2,
            activeMode: "custom",
            hardwareConfirmed: true,
            workerAlive: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      })
    );

    const ovRes = await setLaptopCapabilityOverride("http://127.0.0.1:8765", "white-backlit");
    expect(ovRes.ok).toBe(true);
    expect(ovRes.status?.laptopCapability).toBe("white-backlit");

    const ctrl = mountControllerHook();
    await act(async () => {
      await ctrl.current.refreshBridgeStatus();
      ctrl.current.setAuraMode("custom");
      ctrl.current.paintKey(0, "#FF0000");
    });

    expect(ctrl.current.isLaptopWhiteBacklit).toBe(true);
    expect(ctrl.current.whiteBacklightLevels).toBe(2);
    const key0Hex = ctrl.current.previewFrame[0] ?? "#000000";
    // White backlit projects colored key RGB into equal R=G=B monochrome luminance
    expect(key0Hex.slice(1, 3)).toBe(key0Hex.slice(3, 5));
    expect(key0Hex.slice(3, 5)).toBe(key0Hex.slice(5, 7));
    ctrl.unmount();
  });

  it("keeps Apply to Hardware clickable and sends immediate command without sticking in sending state", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    const modePosts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/mode") && init?.method === "POST") {
          modePosts.push(String(init.body ?? ""));
        }
        return new Response(
          JSON.stringify({
            ok: true,
            connected: true,
            deviceModel: "trimode_75",
            transport: "wired",
            availableDevices: ["trimode_75"],
            activeMode: "keybloom",
            hardwareConfirmed: true,
            workerAlive: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      })
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let latest!: ReturnType<typeof useKeyboardController>;
    function Harness() {
      latest = useKeyboardController();
      return <KeyboardPreview controller={latest} />;
    }

    act(() => {
      root.render(<Harness />);
    });

    const applyBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Apply to Hardware")
    ) as HTMLButtonElement | undefined;

    expect(applyBtn).toBeDefined();
    expect(applyBtn?.disabled).toBe(false);

    await act(async () => {
      applyBtn?.click();
      await Promise.resolve();
    });

    expect(modePosts.length).toBeGreaterThanOrEqual(1);
    expect(latest.sending).toBe(false);
    expect(applyBtn?.disabled).toBe(false);

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("resumes output when Apply follows a paused laptop-to-external switch", async () => {
    const modes: Array<{ deviceModel?: string; paused?: boolean }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/api/mode") && init?.method === "POST") {
        modes.push(JSON.parse(String(init.body)));
      }
      return new Response(JSON.stringify({
        ok: true, connected: true, hardwareConfirmed: true, workerAlive: true,
        activeMode: "keybloom", availableDevices: ["trimode_75", "lenovo_loq"],
        externalDeviceModel: "trimode_75", deviceModel: "trimode_75",
      }));
    }));

    const ctrl = mountControllerHook();
    try {
      await act(async () => ctrl.current.setSelectedDevice("lenovo_loq"));
      await act(async () => ctrl.current.pushToHardware(true));
      await act(async () => ctrl.current.setPaused(true));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 180)); });
      expect(modes.at(-1)).toMatchObject({ deviceModel: "lenovo_loq", paused: true });
      await act(async () => ctrl.current.setSelectedDevice("external"));
      await act(async () => ctrl.current.pushToHardware(true));

      expect(modes.at(-1)).toMatchObject({ deviceModel: "external", paused: false });
      expect(ctrl.current.paused).toBe(false);
    } finally {
      ctrl.unmount();
    }
  });

  it("starts Rainbow on the saved target without clicking Apply", async () => {
    const rainbow = KEYBLOOM_PRESETS.find((preset) => preset.label === "Rainbow")?.id;
    expect(rainbow).toBeTruthy();
    window.localStorage.setItem("aurasync_device", "external");
    window.localStorage.setItem("aurasync_keybloom_lighting", JSON.stringify({ preset: "retro-snake" }));
    const requests: object[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/api/mode") && init?.method === "POST") {
        requests.push(JSON.parse(String(init.body)));
      }
      return new Response(JSON.stringify({
        ok: true, connected: true, workerAlive: true, activeMode: "keybloom",
        deviceModel: "trimode_75", externalDeviceModel: "trimode_75", transport: "2.4g",
        keybloomProtocol: 1, keybloomPreset: rainbow, keybloomRevision: 1,
        requestedKeybloomRevision: 1, keybloomAppliedRevision: 1,
      }));
    }));
    const ctrl = mountControllerHook(true);
    try {
      await act(async () => {});
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 180)); });
      expect(requests).toEqual([
        expect.objectContaining({ mode: "keybloom", deviceModel: "external", paused: false,
          params: expect.objectContaining({ lightingPreset: rainbow }) }),
      ]);
    } finally {
      ctrl.unmount();
    }
  });

  it("keeps a slower laptop command from overtaking an external Apply", async () => {
    const targets: string[] = [];
    const status = { ok: true, connected: true, hardwareConfirmed: true, workerAlive: true,
      activeMode: "keybloom", availableDevices: ["trimode_75", "lenovo_loq"] };
    let finishLaptop!: () => void;
    const waitForLaptop = new Promise<void>((resolve) => { finishLaptop = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/api/mode") && init?.method === "POST") {
        const { deviceModel } = JSON.parse(String(init.body));
        targets.push(deviceModel);
        if (deviceModel === "lenovo_loq") await waitForLaptop;
      }
      return new Response(JSON.stringify(status));
    }));

    const ctrl = mountControllerHook();
    let first: Promise<void> | undefined;
    let second: Promise<void> | undefined;
    try {
      await act(async () => ctrl.current.setSelectedDevice("lenovo_loq"));
      await act(async () => { first = ctrl.current.pushToHardware(true); });
      expect(targets).toEqual(["lenovo_loq"]);
      await act(async () => ctrl.current.setSelectedDevice("external"));
      await act(async () => { second = ctrl.current.pushToHardware(true); });
      expect(targets).toEqual(["lenovo_loq"]);
      await act(async () => {
        finishLaptop();
        await Promise.all([first, second]);
      });
      expect(targets).toEqual(["lenovo_loq", "external"]);
    } finally {
      await act(async () => {
        finishLaptop();
        await Promise.allSettled([first, second]);
      });
      ctrl.unmount();
    }
  });

  it("stops bridge when live sync turns off and pushes cleanly when turned back on", async () => {
    const modeBodies: Array<{ mode?: string; deviceModel?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/mode") && init?.method === "POST") {
          modeBodies.push(JSON.parse(String(init.body ?? "{}")) as { mode?: string; deviceModel?: string });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            connected: true,
            deviceModel: "lenovo_loq",
            transport: "hid",
            availableDevices: ["lenovo_loq", "trimode_75"],
            activeMode: modeBodies[modeBodies.length - 1]?.mode ?? "keybloom",
            preferredDevice: "all",
            hardwareConfirmed: true,
            workerAlive: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      })
    );

    const ctrl = mountControllerHook();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      ctrl.current.setLive(false);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ctrl.current.live).toBe(false);
    expect(modeBodies.some((b) => b.mode === "off")).toBe(true);

    const countBeforeOn = modeBodies.length;
    act(() => {
      ctrl.current.setLive(true);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ctrl.current.live).toBe(true);
    expect(modeBodies.length).toBeGreaterThan(countBeforeOn);
    expect(modeBodies[modeBodies.length - 1]?.mode).not.toBe("off");
    ctrl.unmount();
  });

  it("restores the saved bridge URL and active profile on remount", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    const first = mountControllerHook();
    act(() => {
      first.current.switchProfile("Gaming");
      first.current.setBridgeUrl("http://127.0.0.1:8778");
    });
    first.unmount();

    const second = mountControllerHook();
    await act(async () => {});
    expect(second.current.activeProfile).toBe("Gaming");
    expect(second.current.bridgeUrl).toBe("http://127.0.0.1:8778");
    second.unmount();
  });

  it("shows the calibrated bridge output for the live Lenovo painter", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = new URL(url).pathname === "/api/preview"
        ? { ok: true, mode: "custom", keys: { 0: "#EBE0FF" } }
        : {
            ok: true,
            connected: true,
            hardwareConfirmed: true,
            deviceModel: "lenovo_loq",
            availableDevices: ["lenovo_loq"],
            activeMode: "custom",
            workerAlive: true,
          };
      return new Response(JSON.stringify(data));
    }));

    const ctrl = mountControllerHook();
    await act(async () => {
      ctrl.current.setMode("custom");
      ctrl.current.setSelectedDevice("lenovo_loq");
    });
    await act(async () => ctrl.current.pushToHardware(true));
    expect(ctrl.current.previewFrame[0]).toBe("#EBE0FF");
    ctrl.unmount();
  });

  it("ColorPicker recovers value=100 on wheel pointerDown after selecting #000000 swatch", () => {
    const mockCtx = {
      clearRect: vi.fn(),
      createImageData: vi.fn((w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      })),
      putImageData: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      beginPath: vi.fn(),
      arc: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
    };
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => mockCtx
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const emitted: string[] = [];

    function Harness({ color }: { color: string }) {
      return <ColorPicker color={color} onChange={(next) => { emitted.push(next); }} recent={[]} />;
    }

    try {
      act(() => {
        root.render(<Harness color="#FF0000" />);
      });

      const blackSwatch = container.querySelector('button[title="#000000"]') as HTMLButtonElement | null;
      expect(blackSwatch).not.toBeNull();
      act(() => {
        blackSwatch?.click();
      });
      expect(emitted[emitted.length - 1]).toBe("#000000");

      act(() => {
        root.render(<Harness color="#000000" />);
      });

      const canvas = container.querySelector("canvas") as HTMLCanvasElement | null;
      expect(canvas).not.toBeNull();
      if (canvas) {
        canvas.getBoundingClientRect = () =>
          ({
            left: 0,
            top: 0,
            width: 140,
            height: 140,
            right: 140,
            bottom: 140,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect;
        canvas.setPointerCapture = vi.fn();
      }

      act(() => {
        canvas?.dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, clientX: 115, clientY: 70, buttons: 1 })
        );
      });

      const latestColor = emitted[emitted.length - 1];
      expect(latestColor).toBeDefined();
      expect(latestColor).toMatch(/^#[0-9A-F]{6}$/i);
      expect(latestColor?.toUpperCase()).not.toBe("#000000");
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("CalibrationDialog targets lenovo_loq, sends valid preset keys, tests Purple/Blue/Spectrum, and preserves existing sliders on wheel changes", async () => {
    const loqPosts: Array<Record<string, unknown>> = [];
    const testPosts: Array<{ target: string; deviceModel: string; color: string }> = [];
    const customPosts: unknown[] = [];
    let serverCal = { rGain: 0.92, gGain: 0.88, bGain: 1.0, gamma: 2.05, saturation: 1.4 };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/custom-keys") && init?.method === "POST") {
          customPosts.push(init.body);
        }
        if (url.endsWith("/api/calibration-test") && init?.method === "POST") {
          testPosts.push(JSON.parse(String(init.body)));
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (url.endsWith("/api/loq-calibration") && init?.method === "POST") {
          const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
          loqPosts.push(body);
          serverCal = {
            rGain: typeof body["rGain"] === "number" ? body["rGain"] : serverCal.rGain,
            gGain: typeof body["gGain"] === "number" ? body["gGain"] : serverCal.gGain,
            bGain: typeof body["bGain"] === "number" ? body["bGain"] : serverCal.bGain,
            gamma: typeof body["gamma"] === "number" ? body["gamma"] : serverCal.gamma,
            saturation: typeof body["saturation"] === "number" ? body["saturation"] : serverCal.saturation,
          };
          return new Response(JSON.stringify({ ok: true, calibration: serverCal }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/loq-calibration")) {
          return new Response(JSON.stringify({ ok: true, calibration: serverCal }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/external-calibration")) {
          return new Response(
            JSON.stringify({ ok: true, calibration: { rGain: 1, gGain: 1, bGain: 1, gamma: 1.75, saturation: 1.45 } }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            connected: true,
            deviceModel: "trimode_75",
            availableDevices: ["trimode_75", "lenovo_loq"],
            activeMode: "keybloom",
            preferredDevice: "auto",
            laptopCapability: "rgb",
            hardwareConfirmed: true,
            workerAlive: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      })
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let latest!: ReturnType<typeof useKeyboardController>;
    function Harness() {
      latest = useKeyboardController();
      return <CalibrationDialog controller={latest} open={true} onOpenChange={() => {}} />;
    }

    act(() => {
      root.render(<Harness />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const loqTab = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Lenovo LOQ (Laptop)")
    ) as HTMLButtonElement | undefined;
    expect(loqTab).toBeDefined();

    await act(async () => {
      loqTab?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(latest.selectedDevice).toBe("all");

    const wheel = document.body.querySelector('[aria-label="Keyboard RGB White Balance Color Wheel"]') as HTMLElement | null;
    expect(wheel).not.toBeNull();
    if (wheel) {
      wheel.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: 160, height: 160, right: 160, bottom: 160, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    }

    await act(async () => {
      wheel?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 80, buttons: 1 }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(loqPosts.length).toBeGreaterThanOrEqual(1);
    expect(loqPosts.at(-1)).toEqual(expect.objectContaining({ rGain: expect.any(Number) }));
    expect(loqPosts.at(-1)).not.toHaveProperty("gamma");
    expect(loqPosts.at(-1)).not.toHaveProperty("saturation");
    expect(serverCal).toMatchObject({ gamma: 2.05, saturation: 1.4 });

    const coolBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Cool White")
    ) as HTMLButtonElement | undefined;
    expect(coolBtn).toBeDefined();

    await act(async () => {
      coolBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(loqPosts[loqPosts.length - 1]).toEqual({ preset: "cool" });

    const deepBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Deep Purple & Blue")
    ) as HTMLButtonElement | undefined;
    expect(deepBtn).toBeDefined();
    await act(async () => {
      deepBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(loqPosts[loqPosts.length - 1]).toEqual({ preset: "deep_purple_blue" });

    const purpleBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Purple"
    ) as HTMLButtonElement | undefined;
    expect(purpleBtn).toBeDefined();
    await act(async () => {
      purpleBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(testPosts.at(-1)).toMatchObject({ target: "loq", deviceModel: "lenovo_loq", color: "#8B00FF" });

    const spectrumBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("All Colors Spectrum")
    ) as HTMLButtonElement | undefined;
    expect(spectrumBtn).toBeDefined();
    await act(async () => {
      spectrumBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(testPosts.at(-1)).toMatchObject({ target: "loq", deviceModel: "lenovo_loq", color: "spectrum" });
    expect(customPosts).toEqual([]);
    expect(latest.mode).toBe("keybloom");
    expect(latest.live).toBe(false);
    expect(latest.selectedDevice).toBe("all");

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("WebControllerDrawer monitors bridge telemetry, starts bridge silently when offline, and triggers Pause/Apply/Reset", async () => {
    let bridgeUp = false;
    let resetCalls = 0;
    let startCalls = 0;
    const modePosts: Array<{ paused?: boolean; mode?: string }> = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/__aurasync/start-bridge") && init?.method === "POST") {
          startCalls += 1;
          bridgeUp = true;
          return new Response(JSON.stringify({ ok: true, started: true, hidden: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/reset") && init?.method === "POST") {
          resetCalls += 1;
          return new Response(JSON.stringify({ ok: true, connected: true, activeMode: "off" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/mode") && init?.method === "POST") {
          const parsed = JSON.parse(String(init.body ?? "{}")) as { paused?: boolean; mode?: string };
          modePosts.push(parsed);
        }
        if (!bridgeUp) {
          throw new Error("Connection refused");
        }
        return new Response(
          JSON.stringify({
            ok: true,
            connected: true,
            deviceModel: "trimode_75",
            transport: "wired",
            availableDevices: ["trimode_75", "lenovo_loq"],
            activeMode: "keybloom",
            preferredDevice: "all",
            hardwareConfirmed: true,
            workerAlive: true,
            writeSuccessCount: 42,
            writeErrorCount: 1,
            lastError: "Transient test notice",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      })
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let latest!: ReturnType<typeof useKeyboardController>;
    function Harness() {
      latest = useKeyboardController();
      return <WebControllerDrawer controller={latest} open={true} onOpenChange={() => {}} />;
    }

    act(() => {
      root.render(<Harness />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.body.textContent).toContain("OFFLINE");

    const startBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Start / Reconnect Bridge")
    ) as HTMLButtonElement | undefined;
    expect(startBtn).toBeDefined();

    await act(async () => {
      startBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(startCalls).toBe(1);
    expect(document.body.textContent).toContain("ONLINE");
    expect(document.body.textContent).toContain("42");
    expect(document.body.textContent).toContain("Transient test notice");

    const applyBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Apply to Hardware")
    ) as HTMLButtonElement | undefined;
    await act(async () => {
      applyBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(modePosts.length).toBeGreaterThanOrEqual(1);

    const pauseBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Pause Sync")
    ) as HTMLButtonElement | undefined;
    act(() => {
      pauseBtn?.click();
    });
    expect(latest.paused).toBe(true);

    const resetBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Reset Hardware")
    ) as HTMLButtonElement | undefined;
    await act(async () => {
      resetBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(resetCalls).toBe(1);
    expect(latest.live).toBe(false);
    const modeCountAfterReset = modePosts.length;
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 200));
    });
    expect(modePosts).toHaveLength(modeCountAfterReset);

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("StartupSplash loads startup animation video & poster on app open and unmounts cleanly on ended/skip", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let doneCount = 0;

    act(() => {
      root.render(
        <StartupSplash
          onDone={() => {
            doneCount += 1;
          }}
        />
      );
    });

    const splash = container.querySelector('[data-testid="startup-splash"]');
    const video = container.querySelector("video");
    expect(splash).not.toBeNull();
    expect(video?.getAttribute("src")).toBe("/aurasync-startup-animation.mp4");
    expect(video?.getAttribute("poster")).toBe("/aurasync-startup-final-frame.png");

    act(() => {
      video?.dispatchEvent(new Event("ended"));
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 480));
    });

    expect(doneCount).toBe(1);
    expect(container.querySelector('[data-testid="startup-splash"]')).toBeNull();

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
