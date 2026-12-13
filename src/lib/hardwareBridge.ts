import {
  EVISION_98_KEYS,
  type KeyDef,
  type KeyboardModel,
} from "./keyboardLayout";
import { keyBloomOutputPreset, type LightingOutput } from "./keyBloomLighting";

export type StudioMode =
  | "keybloom"
  | "ambilight"
  | "visualizer"
  | "audio"
  | "banner"
  | "text"
  | "effects"
  | "custom";
export type LightingTarget = "all" | "lenovo_loq" | "external";
export type DevicePreference = "auto" | KeyboardModel | LightingTarget;
export const PHYSICAL_KEYBOARDS = ["trimode_75", "evision_98", "lenovo_loq"] as const;
export type PhysicalKeyboard = (typeof PHYSICAL_KEYBOARDS)[number];

export function resolveLightingTarget(preference: string): LightingTarget {
  if (preference === "all" || preference === "lenovo_loq") return preference;
  return "external";
}
export type SwarmTransport = "wired" | "2.4g" | "bluetooth" | "internal" | "internal-white";
export type LaptopCapability = "rgb" | "white-backlit" | "none" | "unknown";
export type LaptopCapabilityOverride = "auto" | "rgb" | "white-backlit";

export const DEFAULT_BRIDGE_URL = "http://127.0.0.1:8765";
export const SWARM_BLUETOOTH_LIGHTING_LIMIT =
  "Update and restart the Windows bridge for Kreo Bluetooth lighting. You can also switch to USB or 2.4 GHz.";
export type BridgeMapping = Record<number, number>;

export interface BridgeStatus {
  connected: boolean;
  vid?: string | undefined;
  pid?: string | undefined;
  deviceModel?: KeyboardModel | null | undefined;
  transport?: SwarmTransport | null | undefined;
  battery?: number | null | undefined;
  availableDevices?: KeyboardModel[] | undefined;
  autoDeviceModel?: PhysicalKeyboard | null | undefined;
  externalDeviceModel?: Exclude<PhysicalKeyboard, "lenovo_loq"> | null | undefined;
  deviceTransports?: Partial<Record<PhysicalKeyboard, SwarmTransport>> | undefined;
  preferredDevice?: DevicePreference | undefined;
  activeMode?: string | undefined;
  paused?: boolean | undefined;
  workerAlive?: boolean | undefined;
  lastError?: string | null | undefined;
  hardwareConfirmed?: boolean | undefined;
  lastWriteTime?: number | null | undefined;
  writeSuccessCount?: number | undefined;
  writeErrorCount?: number | undefined;
  brightness?: number | undefined;
  customKeysCount?: number | undefined;
  conflict?: string | null | undefined;
  laptopCapability?: LaptopCapability | undefined;
  laptopLighting?: LightingOutput | null | undefined;
  keybloomPreset?: string | null | undefined;
  keybloomProtocol?: number | undefined;
  swarmBluetoothLighting?: boolean | undefined;
  keybloomPresets?: string[] | undefined;
  keybloomBackgroundInput?: boolean | undefined;
  keybloomRevision?: number | undefined;
  keybloomAppliedRevision?: number | null | undefined;
  autoLaptopCapability?: LaptopCapability | undefined;
  laptopCapabilityOverride?: LaptopCapabilityOverride | undefined;
  whiteBacklightLevels?: number | undefined;
  laptopBacklightReason?: string | undefined;
  reachable: boolean;
  error?: string | undefined;
}

function getTargetLightingLimit(status: Partial<BridgeStatus>, target?: DevicePreference) {
  if (
    target !== "trimode_75" &&
    (target !== "external" ||
      (status.externalDeviceModel && status.externalDeviceModel !== "trimode_75"))
  ) return undefined;
  const transport = status.deviceTransports?.trimode_75 ??
    (status.deviceModel === "trimode_75" ? status.transport : undefined);
  return transport === "bluetooth" && !status.swarmBluetoothLighting ? SWARM_BLUETOOTH_LIGHTING_LIMIT : undefined;
}

function confirmedLighting(status: Partial<BridgeStatus>, target?: DevicePreference) {
  if (target === "all" && status.deviceModel === "lenovo_loq" && getTargetLightingLimit(status, "external")) {
    return { ok: true, hardwareConfirmed: true, notice: `Laptop synced. ${SWARM_BLUETOOTH_LIGHTING_LIMIT}` };
  }
  return { ok: true, hardwareConfirmed: true };
}

export interface BridgeLayoutDescriptor {
  ok: boolean;
  deviceModel?: string | null;
  ledCount?: number;
  keyIdToLed?: Record<number, number>;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 2000;

export function isValidLocalBridgeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:") return false;
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") return false;
    const port = parsed.port ? Number(parsed.port) : 80;
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return false;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    return parsed.pathname === "/" || parsed.pathname === "";
  } catch {
    return false;
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getBridgeStatus(baseUrl: string, target?: DevicePreference): Promise<BridgeStatus> {
  if (!isValidLocalBridgeUrl(baseUrl)) {
    return { connected: false, reachable: false, hardwareConfirmed: false, error: "Invalid local bridge URL" };
  }
  try {
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/+$/, "")}/api/status${target ? `?target=${encodeURIComponent(target)}` : ""}`);
    if (!res.ok) {
      return { connected: false, reachable: false, hardwareConfirmed: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const connected = Boolean(data.connected);
    const workerAlive = data.workerAlive === undefined ? true : Boolean(data.workerAlive);
    const lastError = data.lastError ?? null;
    const hardwareConfirmed =
      typeof data.hardwareConfirmed === "boolean"
        ? data.hardwareConfirmed
        : connected && workerAlive && !lastError && Boolean(data.activeMode && data.activeMode !== "off");

    return {
      connected,
      vid: data.vid ?? "0x320F",
      pid: data.pid ?? "0x5055",
      deviceModel: data.deviceModel ?? null,
      transport: data.transport ?? null,
      battery: typeof data.battery === "number" ? data.battery : null,
      availableDevices: Array.isArray(data.availableDevices) ? data.availableDevices : [],
      autoDeviceModel: data.autoDeviceModel,
      externalDeviceModel: data.externalDeviceModel,
      deviceTransports: data.deviceTransports,
      preferredDevice: data.preferredDevice ?? "auto",
      activeMode: data.activeMode,
      paused: Boolean(data.paused),
      workerAlive,
      lastError,
      hardwareConfirmed,
      lastWriteTime: typeof data.lastWriteTime === "number" ? data.lastWriteTime : null,
      writeSuccessCount: typeof data.writeSuccessCount === "number" ? data.writeSuccessCount : undefined,
      writeErrorCount: typeof data.writeErrorCount === "number" ? data.writeErrorCount : undefined,
      brightness: data.brightness,
      customKeysCount: data.customKeysCount,
      conflict: data.conflict ?? null,
      laptopCapability: data.laptopCapability ?? "unknown",
      laptopLighting: data.laptopLighting ?? null,
      keybloomPreset: data.keybloomPreset,
      keybloomProtocol: data.keybloomProtocol,
      swarmBluetoothLighting: data.swarmBluetoothLighting === true,
      keybloomPresets: Array.isArray(data.keybloomPresets) ? data.keybloomPresets : undefined,
      keybloomBackgroundInput: data.keybloomBackgroundInput === true,
      keybloomRevision: data.keybloomRevision,
      keybloomAppliedRevision: data.keybloomAppliedRevision,
      autoLaptopCapability: data.autoLaptopCapability ?? "unknown",
      laptopCapabilityOverride: data.laptopCapabilityOverride ?? "auto",
      whiteBacklightLevels: typeof data.whiteBacklightLevels === "number" ? data.whiteBacklightLevels : 0,
      laptopBacklightReason: typeof data.laptopBacklightReason === "string" ? data.laptopBacklightReason : undefined,
      reachable: true,
    };
  } catch (err) {
    return {
      connected: false,
      reachable: false,
      hardwareConfirmed: false,
      error: err instanceof Error ? err.message : "Bridge unreachable",
    };
  }
}

export async function getBridgeLayout(baseUrl: string, target?: DevicePreference): Promise<BridgeLayoutDescriptor> {
  if (!isValidLocalBridgeUrl(baseUrl)) {
    return { ok: false, error: "Invalid local bridge URL" };
  }
  try {
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/+$/, "")}/api/layout${target ? `?target=${encodeURIComponent(target)}` : ""}`);
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    if (!data?.ok) return { ok: false, error: "Bridge returned invalid layout payload" };
    return {
      ok: true,
      deviceModel: data.deviceModel ?? null,
      ledCount: typeof data.ledCount === "number" ? data.ledCount : undefined,
      keyIdToLed: data.keyIdToLed && typeof data.keyIdToLed === "object" ? data.keyIdToLed : undefined,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Layout inspection unavailable" };
  }
}

export async function sendModeToBridge(
  baseUrl: string,
  payload: {
    mode: StudioMode | "off";
    params: Record<string, unknown>;
    brightness: number;
    paused: boolean;
    deviceModel?: DevicePreference;
  },
  isCurrent: () => boolean = () => true,
): Promise<{ ok: boolean; hardwareConfirmed?: boolean; sentOverReceiver?: boolean; notice?: string; error?: string }> {
  if (!isValidLocalBridgeUrl(baseUrl)) {
    return { ok: false, hardwareConfirmed: false, error: "Only 127.0.0.1 / localhost bridge URLs allowed" };
  }
  const superseded = { ok: false, hardwareConfirmed: false, error: "Another effect replaced this request." };
  if (!isCurrent()) return superseded;
  try {
    const bridgeMode =
      payload.mode === "effects"
        ? "custom"
        : payload.mode === "audio"
          ? "visualizer"
          : payload.mode === "text"
            ? "banner"
            : payload.mode;
    const preset = bridgeMode === "keybloom" ? payload.params["lightingPreset"] : undefined;
    const requiresPreset = typeof preset === "string" && preset !== "screen-sync" && !payload.paused;
    const outdated = "Restart the AuraSync bridge to use this KeyBloom effect.";
    if (requiresPreset) {
      const status = await getBridgeStatus(baseUrl, payload.deviceModel);
      if (!status.reachable) {
        return { ok: false, hardwareConfirmed: false, error: status.error ?? "Bridge offline" };
      }
      if (status.keybloomProtocol !== 1 || (
        status.keybloomPresets
          ? !status.keybloomPresets.includes(preset)
          : keyBloomOutputPreset(preset, "per-key")?.requiresPresetSupport
      )) {
        return { ok: false, hardwareConfirmed: false, error: outdated };
      }
    }
    if (!isCurrent()) return superseded;
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/+$/, "")}/api/mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, mode: bridgeMode }),
    });
    if (!res.ok) {
      return { ok: false, hardwareConfirmed: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    const lightingLimit = getTargetLightingLimit(data, payload.deviceModel);
    if (lightingLimit && bridgeMode !== "off" && !payload.paused) {
      return { ok: false, hardwareConfirmed: false, error: lightingLimit };
    }
    if (requiresPreset) {
      if (data.keybloomPreset !== preset || typeof data.requestedKeybloomRevision !== "number") {
        return { ok: false, hardwareConfirmed: false, error: outdated };
      }
      const revision = data.requestedKeybloomRevision;
      const deadline = Date.now() + 1800;
      let status: BridgeStatus = data;
      while (true) {
        if (!isCurrent() || status.keybloomRevision !== revision || status.keybloomPreset !== preset) {
          return superseded;
        }
        const limit = getTargetLightingLimit(status, payload.deviceModel);
        if (limit) return { ok: false, hardwareConfirmed: false, error: limit };
        const expected = payload.deviceModel;
        const targetMatches = expected === "external"
          ? Boolean(status.deviceModel && status.deviceModel !== "lenovo_loq" &&
            (!status.externalDeviceModel || status.deviceModel === status.externalDeviceModel))
          : !expected || expected === "auto" || expected === "all" || status.deviceModel === expected;
        if (targetMatches && status.keybloomAppliedRevision === revision) {
          if (status.transport === "2.4g") {
            return { ok: true, hardwareConfirmed: false, sentOverReceiver: true };
          }
          return confirmedLighting(status, payload.deviceModel);
        }
        if (!status.connected && status.lastError) {
          return { ok: false, hardwareConfirmed: false, error: status.lastError };
        }
        if (Date.now() >= deadline) {
          return { ok: true, hardwareConfirmed: false, error: status.lastError ?? "Waiting for a write to the selected keyboard" };
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (!isCurrent()) return superseded;
        status = await getBridgeStatus(baseUrl, payload.deviceModel);
        if (!status.reachable) {
          return { ok: false, hardwareConfirmed: false, error: status.error ?? "Bridge offline" };
        }
      }
    }
    const confirmed =
      typeof data.hardwareConfirmed === "boolean"
        ? data.hardwareConfirmed
        : Boolean(data.connected && !data.lastError && data.workerAlive !== false);
    if (!data.connected && bridgeMode !== "off" && !payload.paused) {
      return { ok: false, hardwareConfirmed: false, error: data.lastError || "No physical keyboard connected to bridge" };
    }
    if (payload.deviceModel === "external" && data.deviceModel === "lenovo_loq" &&
        bridgeMode !== "off" && !payload.paused) {
      return { ok: true, hardwareConfirmed: false, error: "Waiting for a write to the external keyboard" };
    }
    if (confirmed && bridgeMode !== "off" && !payload.paused) return { ...confirmedLighting(data, payload.deviceModel), error: data.lastError || undefined };
    return { ok: true, hardwareConfirmed: confirmed, error: data.lastError || undefined };
  } catch (err) {
    return { ok: false, hardwareConfirmed: false, error: err instanceof Error ? err.message : "Bridge offline" };
  }
}

export async function sendCustomKeysToBridge(
  baseUrl: string,
  keys: Record<number, string>,
  brightness: number,
  deviceModel?: DevicePreference
): Promise<{ ok: boolean; hardwareConfirmed?: boolean; notice?: string; error?: string }> {
  if (!isValidLocalBridgeUrl(baseUrl)) {
    return { ok: false, hardwareConfirmed: false, error: "Only 127.0.0.1 / localhost bridge URLs allowed" };
  }
  try {
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/+$/, "")}/api/custom-keys`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(deviceModel ? { keys, brightness, deviceModel } : { keys, brightness }),
    });
    if (!res.ok) {
      return { ok: false, hardwareConfirmed: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    const lightingLimit = getTargetLightingLimit(data, deviceModel);
    if (lightingLimit) return { ok: false, hardwareConfirmed: false, error: lightingLimit };
    const confirmed =
      typeof data.hardwareConfirmed === "boolean"
        ? data.hardwareConfirmed
        : Boolean(data.connected && !data.lastError);
    if (!data.connected) {
      return { ok: false, hardwareConfirmed: false, error: "Bridge connected=false (no hardware handle)" };
    }
    if (deviceModel === "external" && data.deviceModel === "lenovo_loq") {
      return { ok: true, hardwareConfirmed: false, error: "Waiting for a write to the external keyboard" };
    }
    if (confirmed) return { ...confirmedLighting(data, deviceModel), error: data.lastError || undefined };
    return { ok: true, hardwareConfirmed: confirmed, error: data.lastError || undefined };
  } catch (err) {
    return { ok: false, hardwareConfirmed: false, error: err instanceof Error ? err.message : "Bridge offline" };
  }
}

export async function sendKeyBloomPulse(
  baseUrl: string,
  point: { x: number; y: number; stroke?: number; source?: "keyboard" | "preview"; deviceModel?: LightingTarget },
) {
  if (!isValidLocalBridgeUrl(baseUrl)) return;
  try {
    await fetchWithTimeout(baseUrl.replace(/\/+$/, "") + "/api/keybloom-pulse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(point),
    });
  } catch {
    // Pulses are transient. A disconnected bridge cannot replay them later.
  }
}

export async function resetKeyboardBridge(baseUrl: string): Promise<{ ok: boolean; error?: string }> {
  if (!isValidLocalBridgeUrl(baseUrl)) {
    return { ok: false, error: "Only 127.0.0.1 / localhost bridge URLs allowed" };
  }
  try {
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/+$/, "")}/api/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Bridge offline" };
  }
}

export async function getBridgePreview(baseUrl: string, target?: DevicePreference): Promise<{
  ok: boolean;
  mode?: string;
  keys?: Record<number, string>;
  deviceModel?: KeyboardModel | null;
  keybloomPreset?: string;
  keybloomConfirmed?: boolean;
}> {
  if (!isValidLocalBridgeUrl(baseUrl)) return { ok: false };
  try {
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/+$/, "")}/api/preview${target ? `?target=${encodeURIComponent(target)}` : ""}`);
    if (!res.ok) return { ok: false };
    const data = await res.json();
    if (!data?.ok || !data?.keys) return { ok: false };
    const mapped: Record<number, string> = {};
    for (const [k, v] of Object.entries(data.keys)) {
      mapped[Number(k)] = String(v);
    }
    return {
      ok: true,
      mode: data.mode,
      keys: mapped,
      deviceModel: data.deviceModel,
      keybloomPreset: data.keybloomPreset,
      keybloomConfirmed: data.keybloomConfirmed,
    };
  } catch {
    return { ok: false };
  }
}

export type LoqCalibration = {
  rGain: number;
  gGain: number;
  bGain: number;
  gamma: number;
  saturation: number;
};

export type CalibrationTarget = "loq" | "external";
export type CalibrationPatch = Partial<LoqCalibration> & { preset?: string };

async function postCalibration<T>(baseUrl: string, endpoint: string, payload: unknown): Promise<T> {
  if (!isValidLocalBridgeUrl(baseUrl)) {
    throw new Error("Only 127.0.0.1 / localhost bridge URLs allowed");
  }
  const response = await fetchWithTimeout(baseUrl.replace(/\/+$/, "") + endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.ok !== true) {
    throw new Error(typeof body?.error === "string" ? body.error : "Bridge response " + response.status);
  }
  return body as T;
}

export async function testCalibrationOnBridge(
  baseUrl: string,
  payload: { target: CalibrationTarget; deviceModel: DevicePreference; color: string; brightness: number },
): Promise<{ ok: boolean; error?: string }> {
  try {
    await postCalibration(baseUrl, "/api/calibration-test", payload);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Bridge offline" };
  }
}

async function getCalibrationEndpoint(
  baseUrl: string,
  target: CalibrationTarget
): Promise<{ ok: boolean; calibration?: LoqCalibration; presets?: Record<string, LoqCalibration> }> {
  if (!isValidLocalBridgeUrl(baseUrl)) return { ok: false };
  const ep = target === "external" ? "/api/external-calibration" : "/api/loq-calibration";
  try {
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/+$/, "")}${ep}`);
    if (!res.ok) return { ok: false };
    const data = await res.json();
    if (!data?.ok || !data?.calibration) return { ok: false };
    return { ok: true, calibration: data.calibration, presets: data.presets };
  } catch {
    return { ok: false };
  }
}

async function setCalibrationEndpoint(
  baseUrl: string,
  target: CalibrationTarget,
  payload: CalibrationPatch,
): Promise<{ ok: boolean; calibration?: LoqCalibration; error?: string }> {
  try {
    const endpoint = target === "external" ? "/api/external-calibration" : "/api/loq-calibration";
    const data = await postCalibration<{ calibration?: LoqCalibration }>(baseUrl, endpoint, payload);
    if (!data.calibration) throw new Error("Bridge did not return the saved calibration");
    return { ok: true, calibration: data.calibration };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Bridge offline" };
  }
}

export const getLoqCalibration = (baseUrl: string) => getCalibrationEndpoint(baseUrl, "loq");
export const setLoqCalibration = (baseUrl: string, payload: CalibrationPatch) =>
  setCalibrationEndpoint(baseUrl, "loq", payload);

export const getExternalCalibration = (baseUrl: string) => getCalibrationEndpoint(baseUrl, "external");
export const setExternalCalibration = (baseUrl: string, payload: CalibrationPatch) =>
  setCalibrationEndpoint(baseUrl, "external", payload);

export async function setLaptopCapabilityOverride(
  baseUrl: string,
  override: LaptopCapabilityOverride
): Promise<{
  ok: boolean;
  status?: BridgeStatus;
  error?: string;
}> {
  if (!isValidLocalBridgeUrl(baseUrl)) {
    return { ok: false, error: "Only 127.0.0.1 / localhost bridge URLs allowed" };
  }
  try {
    const res = await fetchWithTimeout(`${baseUrl.replace(/\/+$/, "")}/api/laptop-capability`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ override }),
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return { ok: true, status: { ...data, reachable: true } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Bridge offline" };
  }
}

export function validateMapping(
  value: unknown,
  keys: KeyDef[] = EVISION_98_KEYS,
  maxChannels = 128
): BridgeMapping {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Mapping must be a JSON object.");
  }
  const mapping: BridgeMapping = {};
  const used = new Set<number>();
  for (const key of keys) {
    const channel = (value as Record<string, unknown>)[String(key.id)];
    if (
      typeof channel !== "number" ||
      !Number.isInteger(channel) ||
      channel < 0 ||
      channel >= maxChannels ||
      used.has(channel)
    ) {
      throw new Error(`Provide ${keys.length} unique channel IDs in the range 0–${maxChannels - 1}.`);
    }
    mapping[key.id] = channel;
    used.add(channel);
  }
  return mapping;
}

export function hardwareColors(
  colors: Record<number, string>,
  mapping: BridgeMapping | null,
  keys: KeyDef[] = EVISION_98_KEYS
): Record<number, string> {
  if (!mapping) {
    throw new Error("A verified key-to-channel mapping is required for per-key hardware sync.");
  }
  const verified = validateMapping(mapping, keys, 128);
  const result: Record<number, string> = {};
  for (const key of keys) {
    const channel = verified[key.id];
    if (channel !== undefined) {
      result[channel] = colors[key.id] ?? "#000000";
    }
  }
  return result;
}

export async function bridgeRequest(
  base: string,
  endpoint: "mode" | "custom-keys" | "reset" | "laptop-capability",
  payload: unknown,
  timeout = 3000
): Promise<void> {
  if (!isValidLocalBridgeUrl(base)) {
    throw new Error("Only 127.0.0.1 / localhost bridge URLs without credentials are allowed.");
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);
  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/api/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: abort.signal,
    });
    if (!response.ok) {
      throw new Error(`Bridge rejected the command (${response.status}).`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function requestLocalBridgeStart(
  baseUrl: string
): Promise<{ ok: boolean; started?: boolean; alreadyRunning?: boolean; error?: string }> {
  if (!isValidLocalBridgeUrl(baseUrl)) {
    return { ok: false, error: "Only 127.0.0.1 / localhost bridge URLs allowed" };
  }
  try {
    const res = await fetchWithTimeout(
      "/__aurasync/start-bridge",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      },
      4500
    );
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      return {
        ok: false,
        error:
          (data && typeof data.error === "string" ? data.error : null) ??
          `Local launcher returned HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { ok?: boolean; started?: boolean; alreadyRunning?: boolean; error?: string };
    const out: { ok: boolean; started?: boolean; alreadyRunning?: boolean; error?: string } = {
      ok: Boolean(data.ok),
    };
    if (data.started !== undefined) out.started = data.started;
    if (data.alreadyRunning !== undefined) out.alreadyRunning = data.alreadyRunning;
    if (data.error !== undefined) out.error = data.error;
    return out;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Local controller launcher unavailable",
    };
  }
}
