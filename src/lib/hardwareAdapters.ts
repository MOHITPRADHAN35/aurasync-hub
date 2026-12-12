import type { KeyDef, KeyboardModel } from "./keyboardLayout";
import { SWARM_BLUETOOTH_LIGHTING_LIMIT } from "./hardwareBridge";

export type AdapterKind = "native-bridge" | "webhid" | "webusb";

export interface DetectedHardwareDevice {
  id: string;
  adapter: AdapterKind;
  vendorId: number;
  productId: number;
  productName: string;
  manufacturerName: string;
  matchedModel: KeyboardModel | null;
  rgbSupported: boolean;
  unsupportedReason?: string | undefined;
  connected: boolean;
  collectionsSummary: string;
  usagePages: number[];
}

export interface HardwareWriteResult {
  ok: boolean;
  confirmed: boolean;
  adapter: AdapterKind;
  bytesWritten?: number;
  error?: string;
}

export interface KnownDeviceMatch {
  model: KeyboardModel;
  name: string;
  protocol: string;
  rgbSupportedOverWebHid: boolean;
  notes: string;
}

export function matchKnownDevice(
  vendorId: number,
  productId: number,
  productName = ""
): KnownDeviceMatch | null {
  if (vendorId === 0x320f && productId === 0x5055) {
    return {
      model: "evision_98",
      name: "98% EVision V2 RGB",
      protocol: "EVision V2 64B Report ID 4 (CMD 0x12)",
      rgbSupportedOverWebHid: true,
      notes: "128-LED controller (Usage Page 0xFF1C). Prefer Native Bridge on Windows for zero-drop gaming sync.",
    };
  }
  if (vendorId === 0x258a && productId === 0x010c) {
    return {
      model: "trimode_75",
      name: "75% Tri-Mode RGB (Wired USB-C)",
      protocol: "520B Feature Report 0x06 (CMD 0x08)",
      rgbSupportedOverWebHid: true,
      notes: "Usage Page 0xFF00 wired per-key streaming.",
    };
  }
  if (vendorId === 0x3554 && productId === 0xfa07) {
    return {
      model: "trimode_75",
      name: "Kreo Swarm 75% (Bluetooth)",
      protocol: "Bluetooth HID",
      rgbSupportedOverWebHid: false,
      notes: SWARM_BLUETOOTH_LIGHTING_LIMIT,
    };
  }
  if (vendorId === 0x3554 && productId === 0xfa09) {
    return {
      model: "trimode_75",
      name: "75% Tri-Mode RGB (2.4 GHz Dongle)",
      protocol: "20B Wireless Packet Report 0x13 (CMD 0x88)",
      rgbSupportedOverWebHid: true,
      notes: "Usage Page 0xFF02 spatial-grouped RF packets.",
    };
  }
  if (vendorId === 0x048d && (productId & 0xff00) === 0xc900) {
    return {
      model: "lenovo_loq",
      name: "Lenovo LOQ / Legion 4-Zone (ITE 8295)",
      protocol: "33B Feature Report 0xCC (CMD 0x16)",
      rgbSupportedOverWebHid: false,
      notes: "Internal ITE 8295 laptop controller requires Native USB HID Bridge (Feature Report 0xCC).",
    };
  }
  const lower = productName.toLowerCase();
  if (lower.includes("swarm") || lower.includes("75%")) {
    return {
      model: "trimode_75",
      name: productName || "75% Tri-Mode RGB",
      protocol: "Matched by product descriptor",
      rgbSupportedOverWebHid: false,
      notes: "Matched layout heuristically; verify VID/PID before hardware writes.",
    };
  }
  if (lower.includes("hive") && lower.includes("98")) {
    return {
      model: "evision_98",
      name: productName || "98% EVision RGB",
      protocol: "Matched by product descriptor",
      rgbSupportedOverWebHid: false,
      notes: "Matched layout heuristically; verify VID/PID before hardware writes.",
    };
  }
  if (lower.includes("tkl") || lower.includes("80%")) {
    return {
      model: "generic_tkl",
      name: productName || "Generic 80% TKL",
      protocol: "Standard HID Boot/NKRO (Unverified vendor RGB)",
      rgbSupportedOverWebHid: false,
      notes: "No verified vendor per-key RGB descriptor.",
    };
  }
  return null;
}

export function isWebHidAvailable(): boolean {
  return typeof navigator !== "undefined" && "hid" in navigator;
}

export function isWebUsbAvailable(): boolean {
  return typeof navigator !== "undefined" && "usb" in navigator;
}

type HidCollectionLike = {
  usagePage?: number;
  usage?: number;
  outputReports?: unknown[];
  featureReports?: unknown[];
};

export interface HidDeviceLike {
  opened: boolean;
  vendorId: number;
  productId: number;
  productName?: string;
  collections?: HidCollectionLike[];
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: BufferSource): Promise<void>;
  sendFeatureReport(reportId: number, data: BufferSource): Promise<void>;
}

function summarizeHidDevice(dev: HidDeviceLike): DetectedHardwareDevice {
  const cols = dev.collections ?? [];
  const usagePages = Array.from(
    new Set(cols.map((c) => Number(c.usagePage ?? 0)).filter((u) => u > 0))
  );
  const hasVendorRgbReport = cols.some(
    (c) =>
      Number(c.usagePage ?? 0) >= 0xff00 &&
      ((c.outputReports?.length ?? 0) > 0 || (c.featureReports?.length ?? 0) > 0)
  );
  const known = matchKnownDevice(dev.vendorId, dev.productId, dev.productName);
  const vidHex = `0x${dev.vendorId.toString(16).padStart(4, "0")}`;
  const pidHex = `0x${dev.productId.toString(16).padStart(4, "0")}`;

  let rgbSupported = false;
  let unsupportedReason: string | undefined;

  if (known && !known.rgbSupportedOverWebHid) {
    unsupportedReason = known.notes;
  } else if (known && known.rgbSupportedOverWebHid && hasVendorRgbReport) {
    rgbSupported = true;
  } else if (!hasVendorRgbReport) {
    unsupportedReason = `HID interface (${vidHex}:${pidHex}) exposes no vendor RGB output/feature report (>= 0xFF00).`;
  } else {
    unsupportedReason = `Unknown vendor RGB protocol for ${vidHex}:${pidHex}. Use Simulation or map custom protocol via Native Bridge.`;
  }

  return {
    id: `webhid:${vidHex}:${pidHex}`,
    adapter: "webhid",
    vendorId: dev.vendorId,
    productId: dev.productId,
    productName: dev.productName || known?.name || `HID Keyboard ${vidHex}:${pidHex}`,
    manufacturerName: known ? "Matched Hardware Profile" : "Browser WebHID",
    matchedModel: known?.model ?? null,
    rgbSupported,
    unsupportedReason,
    connected: Boolean(dev.opened),
    collectionsSummary: usagePages.map((u) => `0x${u.toString(16).toUpperCase()}`).join(", ") || "None",
    usagePages,
  };
}

export async function listAuthorizedWebHidDevices(): Promise<DetectedHardwareDevice[]> {
  if (!isWebHidAvailable()) return [];
  try {
    const hidApi = (navigator as unknown as { hid: { getDevices(): Promise<HidDeviceLike[]> } }).hid;
    const devs = await hidApi.getDevices();
    return devs.map(summarizeHidDevice);
  } catch {
    return [];
  }
}

export async function requestWebHidKeyboard(): Promise<{
  ok: boolean;
  device?: DetectedHardwareDevice | undefined;
  rawDevice?: HidDeviceLike | undefined;
  error?: string | undefined;
}> {
  if (!isWebHidAvailable()) {
    return { ok: false, error: "WebHID API is unavailable in this browser/context (use Chrome/Edge or Native Bridge)." };
  }
  try {
    const hidApi = (navigator as unknown as {
      hid: { requestDevice(opts: { filters: Array<Record<string, number>> }): Promise<HidDeviceLike[]> };
    }).hid;
    const picked = await hidApi.requestDevice({
      filters: [
        { vendorId: 0x320f, productId: 0x5055 }, // 98% EVision V2 RGB
        { vendorId: 0x258a, productId: 0x010c }, // 75% Tri-Mode Wired
        { vendorId: 0x3554, productId: 0xfa09 }, // 75% Tri-Mode 2.4G
        { vendorId: 0x3554, productId: 0xfa07 }, // 75% Tri-Mode BT
        { usagePage: 0xff1c },
        { usagePage: 0xff00 },
        { usagePage: 0xff02 },
      ],
    });
    if (!picked || picked.length === 0) {
      return { ok: false, error: "Device picker cancelled." };
    }
    const raw = picked[0];
    if (!raw) {
      return { ok: false, error: "Device picker cancelled." };
    }
    if (!raw.opened) {
      await raw.open();
    }
    return { ok: true, device: summarizeHidDevice(raw), rawDevice: raw };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "WebHID permission/open failed." };
  }
}

export async function sendLedFrameOverWebHid(
  rawDevice: HidDeviceLike | null,
  keys: KeyDef[],
  colorMap: Record<number, string>,
  brightnessPct: number
): Promise<HardwareWriteResult> {
  if (!rawDevice || !rawDevice.opened) {
    return {
      ok: false,
      confirmed: false,
      adapter: "webhid",
      error: "WebHID device is not connected/opened.",
    };
  }
  const summary = summarizeHidDevice(rawDevice);
  if (!summary.rgbSupported) {
    return {
      ok: false,
      confirmed: false,
      adapter: "webhid",
      error: summary.unsupportedReason ?? "Unsupported WebHID RGB protocol.",
    };
  }

  const scale = Math.max(0, Math.min(1, brightnessPct / 100));
  const hexToRgb = (hex: string): [number, number, number] => {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return [0, 0, 0];
    return [
      Math.round((parseInt(clean.slice(0, 2), 16) || 0) * scale),
      Math.round((parseInt(clean.slice(2, 4), 16) || 0) * scale),
      Math.round((parseInt(clean.slice(4, 6), 16) || 0) * scale),
    ];
  };

  try {
    // 75% Tri-Mode Wired (Feature Report 0x06, 520B)
    if (rawDevice.vendorId === 0x258a && rawDevice.productId === 0x010c) {
      const report = new Uint8Array(519); // sendFeatureReport takes payload excluding Report ID
      report.set([0x08, 0x00, 0x00, 0x01, 0x00, 0x7a, 0x01], 0);
      for (const k of keys) {
        if (typeof k.ledIndex === "number" && k.ledIndex >= 0 && k.ledIndex < 122) {
          const [r, g, b] = hexToRgb(colorMap[k.id] ?? "#000000");
          const off = 7 + k.ledIndex * 3;
          report[off] = r;
          report[off + 1] = g;
          report[off + 2] = b;
        }
      }
      await rawDevice.sendFeatureReport(0x06, report);
      return { ok: true, confirmed: true, adapter: "webhid", bytesWritten: 520 };
    }

    // 98% EVision V2 (Report ID 4, strict 128-LED / 384-byte payload)
    if (rawDevice.vendorId === 0x320f && rawDevice.productId === 0x5055) {
      const rgbBuf = new Uint8Array(128 * 3);
      for (const k of keys) {
        if (typeof k.ledIndex === "number" && k.ledIndex >= 0 && k.ledIndex < 128) {
          const [r, g, b] = hexToRgb(colorMap[k.id] ?? "#000000");
          const off = k.ledIndex * 3;
          rgbBuf[off] = r;
          rgbBuf[off + 1] = g;
          rgbBuf[off + 2] = b;
        }
      }
      for (let off = 0; off < rgbBuf.length; off += 56) {
        const chunk = rgbBuf.slice(off, off + 56);
        const pkt = new Uint8Array(63); // excluding Report ID 4
        pkt[2] = 0x12; // CMD_SEND_DYNAMIC_COLORS
        pkt[3] = chunk.length;
        pkt[4] = off & 0xff;
        pkt[5] = (off >> 8) & 0xff;
        pkt.set(chunk, 7);
        let sum = 0;
        for (let i = 2; i < pkt.length; i++) sum = (sum + (pkt[i] ?? 0)) & 0xffff;
        pkt[0] = sum & 0xff;
        pkt[1] = (sum >> 8) & 0xff;
        await rawDevice.sendReport(4, pkt);
      }
      return { ok: true, confirmed: true, adapter: "webhid", bytesWritten: 384 };
    }

    // 75% Tri-Mode 2.4 GHz receiver (Report ID 0x13)
    if (rawDevice.vendorId === 0x3554 && rawDevice.productId === 0xfa09) {
      const lit: Array<{ idx: number; r: number; g: number; b: number; x: number }> = [];
      const maxX = Math.max(1, ...keys.map((k) => k.x + k.width));
      for (const k of keys) {
        if (typeof k.ledIndex === "number" && k.ledIndex >= 0 && k.ledIndex < 122) {
          const [r, g, b] = hexToRgb(colorMap[k.id] ?? "#000000");
          if (r || g || b) {
            lit.push({ idx: k.ledIndex, r, g, b, x: k.x / maxX });
          }
        }
      }

      const groups = new Map<string, { r: number; g: number; b: number; ids: number[] }>();
      for (const item of lit) {
        const key = `${item.r},${item.g},${item.b}`;
        const existing = groups.get(key);
        if (existing) existing.ids.push(item.idx);
        else groups.set(key, { r: item.r, g: item.g, b: item.b, ids: [item.idx] });
      }

      let groupList = Array.from(groups.values());
      const budget = 108;
      const maxGroups = Math.max(1, Math.floor((budget - lit.length) / 4));
      if (groupList.length > maxGroups) {
        // Reduce cleanly to horizontal spatial bands so payload stays inside wireless budget
        const bands = Math.max(1, Math.min(maxGroups, 4));
        const bucketed = Array.from({ length: bands }, () => ({
          r: 0,
          g: 0,
          b: 0,
          ids: [] as number[],
        }));
        for (const item of lit) {
          const bi = Math.min(bands - 1, Math.max(0, Math.floor(item.x * bands)));
          const slot = bucketed[bi];
          if (slot) {
            slot.r += item.r;
            slot.g += item.g;
            slot.b += item.b;
            slot.ids.push(item.idx);
          }
        }
        groupList = bucketed
          .filter((slot) => slot.ids.length > 0)
          .map((slot) => ({
            r: Math.round(slot.r / slot.ids.length),
            g: Math.round(slot.g / slot.ids.length),
            b: Math.round(slot.b / slot.ids.length),
            ids: slot.ids,
          }));
      }

      const payloadBytes: number[] = [];
      for (const grp of groupList) {
        if (grp.ids.length > 0 && (grp.r || grp.g || grp.b)) {
          grp.ids.sort((a, b) => a - b);
          payloadBytes.push(grp.r & 0xff, grp.g & 0xff, grp.b & 0xff, grp.ids.length & 0xff, ...grp.ids);
        }
      }
      if (payloadBytes.length === 0) {
        payloadBytes.push(0, 0, 0, 1, 0);
      }

      const trimmed = payloadBytes.slice(0, 200);
      const totalPkts = Math.max(1, Math.ceil(trimmed.length / 14));
      let bytesWritten = 0;
      const gapMs = 10;
      for (let i = 0; i < totalPkts; i++) {
        const chunk = trimmed.slice(i * 14, i * 14 + 14);
        const pkt = new Uint8Array(19); // excluding Report ID 0x13
        pkt[0] = 0x88; // CMD_LIVE
        pkt[1] = totalPkts & 0xff;
        pkt[2] = i & 0xff;
        pkt[3] = ((1 << 4) | chunk.length) & 0xff;
        pkt.set(chunk, 4);
        let csum = 0x13;
        for (let j = 0; j < 18; j++) {
          csum = (csum + (pkt[j] ?? 0)) & 0xff;
        }
        pkt[18] = csum;
        await rawDevice.sendReport(0x13, pkt);
        bytesWritten += 20;
        if (i + 1 < totalPkts) {
          await new Promise((r) => setTimeout(r, gapMs));
        }
      }
      return {
        ok: true,
        confirmed: false,
        adapter: "webhid",
        bytesWritten,
        error: "Use the AuraSync bridge to verify the 2.4 GHz receiver link.",
      };
    }

    return {
      ok: false,
      confirmed: false,
      adapter: "webhid",
      error: "No verified WebHID packet encoder for this device. Use Native USB HID Bridge.",
    };
  } catch (err) {
    return {
      ok: false,
      confirmed: false,
      adapter: "webhid",
      error: err instanceof Error ? err.message : "WebHID write rejected by OS/device.",
    };
  }
}

export async function listAuthorizedWebUsbDevices(): Promise<DetectedHardwareDevice[]> {
  if (!isWebUsbAvailable()) return [];
  try {
    const usbApi = (
      navigator as unknown as {
        usb: {
          getDevices(): Promise<
            Array<{ vendorId: number; productId: number; productName?: string; manufacturerName?: string; opened: boolean }>
          >;
        };
      }
    ).usb;
    const devs = await usbApi.getDevices();
    return devs.map((d) => {
      const known = matchKnownDevice(d.vendorId, d.productId, d.productName);
      const vidHex = `0x${d.vendorId.toString(16).padStart(4, "0")}`;
      const pidHex = `0x${d.productId.toString(16).padStart(4, "0")}`;
      return {
        id: `webusb:${vidHex}:${pidHex}`,
        adapter: "webusb" as const,
        vendorId: d.vendorId,
        productId: d.productId,
        productName: d.productName || known?.name || `USB Device ${vidHex}:${pidHex}`,
        manufacturerName: d.manufacturerName || "WebUSB",
        matchedModel: known?.model ?? null,
        rgbSupported: false,
        unsupportedReason: "WebUSB discovered device; use WebHID or Native Bridge for HID class RGB interfaces.",
        connected: Boolean(d.opened),
        collectionsSummary: "USB Interface",
        usagePages: [],
      };
    });
  } catch {
    return [];
  }
}
