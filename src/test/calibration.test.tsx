import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { CalibrationDialog } from "../components/studio/CalibrationDialog";
import type { KeyboardController } from "../components/studio/KeyboardPreview";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const base = { rGain: 0.92, gGain: 0.88, bGain: 1, gamma: 1.4, saturation: 1.2 };
const reply = (body = base) => new Response(JSON.stringify({ ok: true, calibration: body }));
const make = (overrides: Partial<KeyboardController> = {}) =>
  ({
    keyboardModel: "lenovo_loq",
    selectedDevice: "lenovo_loq",
    bridgeStatus: { reachable: true, availableDevices: ["lenovo_loq", "trimode_75"] },
    bridgeUrl: "http://127.0.0.1:8765",
    setSelectedDevice: vi.fn(),
    brightness: 100,
    ...overrides,
  }) as unknown as KeyboardController;

let root: Root | undefined;
let host: HTMLDivElement | undefined;
async function display(c: KeyboardController) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(<CalibrationDialog controller={c} open onOpenChange={() => {}} />),
  );
}
async function click(name: string) {
  const button = [...document.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === name,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  vi.unstubAllGlobals();
});

it("shows a calibration failure when the bridge rejects a swatch", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/api/calibration-test")) {
        return new Response(JSON.stringify({ error: "Device unavailable" }), { status: 503 });
      }
      return reply();
    }),
  );
  await display(make());
  await click("White");
  expect(document.body.textContent).toContain("Test failed: Device unavailable");
  expect(document.body.textContent).not.toMatch(/Sent White/);
});

it("keeps external and Lenovo saves independent while a Lenovo preset is in flight", async () => {
  const sent: Array<{ target: string; body: unknown }> = [];
  let release: (value: Response) => void;
  const gate = new Promise<Response>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return reply();
      const target = url.includes("external-calibration") ? "external" : "loq";
      sent.push({ target, body: JSON.parse(String(init.body)) });
      return sent.length === 1 ? gate : reply();
    }),
  );
  await display(make());
  await click("Balanced White");
  expect(sent).toHaveLength(1);
  await click("Cool White");
  await click("External Keyboard (USB / 2.4G / BT)");
  await click("Ultra Neon");
  await act(async () => release!(reply()));
  expect(sent).toEqual([
    { target: "loq", body: { preset: "balanced" } },
    { target: "external", body: { preset: "ultra_neon" } },
    { target: "loq", body: { preset: "cool" } },
  ]);
});
