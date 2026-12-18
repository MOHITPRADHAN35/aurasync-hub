import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  generateAmbilightFrame,
  generateBannerFrame,
  generateKeyBloomFrame,
  generateRgbEffectFrame,
  generateVisualizerFrame,
  lerpHex,
  scaleHexBrightness,
  type AmbilightParams,
  type BannerParams,
  type KeyBloomParams,
  type ReactivePulse,
  type RgbEffectsParams,
  type VisualizerParams,
} from "../lib/effectsEngine";
import {
  isWebHidAvailable,
  listAuthorizedWebHidDevices,
  listAuthorizedWebUsbDevices,
  matchKnownDevice,
  requestWebHidKeyboard,
  sendLedFrameOverWebHid,
  type AdapterKind,
  type DetectedHardwareDevice,
  type HidDeviceLike,
} from "../lib/hardwareAdapters";
import {
  createDefaultChannelMap,
  getKeysForModel,
  getKeyZoneIndex,
  KEYBOARD_PROFILES,
  EVISION_98_KEYS,
  reconcileBridgeLayout,
  repairKeyboardLayout,
  TOTAL_CHANNELS,
  validateKeyboardLayout,
  type KeyDef,
  type KeyboardModel,
} from "../lib/keyboardLayout";
import {
  resolveLightingTarget,
  getBridgeLayout,
  getBridgePreview,
  getBridgeStatus,
  isValidLocalBridgeUrl,
  requestLocalBridgeStart,
  resetKeyboardBridge,
  sendCustomKeysToBridge,
  sendKeyBloomPulse,
  sendModeToBridge,
  setLaptopCapabilityOverride,
  type BridgeLayoutDescriptor,
  type BridgeMapping,
  type BridgeStatus,
  type DevicePreference,
  type LightingTarget,
  type LaptopCapability,
  type LaptopCapabilityOverride,
  type StudioMode,
} from "../lib/hardwareBridge";
import { createFrameStore } from "../lib/frameStore";
import {
  DEFAULT_KEYBLOOM_LIGHTING,
  generateKeyBloomLightingFrame,
  isReactiveKeyBloom,
  keyBloomKeyForCode,
  keyBloomKeyPoint,
  KEYBLOOM_STROKE_COLORS,
  readKeyBloomLighting,
  queueKeyBloomPulse,
  type KeyBloomLighting,
  type LightingOutput,
} from "../lib/keyBloomLighting";
import {
  bannerText,
  scaleColor,
  toWhiteLuminanceHex,
  type Mode as AuraMode,
  type Parameters as AuraParameters,
} from "../lib/effects";
import { templateMap, type KeyDefinition } from "../lib/keyboard";

export type ProfileName = string;

export interface ProfileState {
  mode: StudioMode;
  brightness: number;
  saturation: number;
  layoutModel?: KeyboardModel;
  keyBloomLighting?: KeyBloomLighting;
  customMap: Record<number, string>;
}

export interface StudioSettings {
  reducedMotion: boolean;
  statusPollMs: number;
  batchDebounceMs: number;
  diagnosticOverlay: boolean;
  preferredAdapter: "native-bridge" | "webhid";
}

export interface DiagnosticLogEntry {
  id: string;
  time: string;
  level: "info" | "ack" | "warn" | "error";
  source: string;
  message: string;
}

const PROFILES_STORAGE_KEY = "aurasync_profiles_v1";
const CUSTOM_LAYOUT_STORAGE_KEY = "aurasync_custom_layout_v1";
const SETTINGS_STORAGE_KEY = "aurasync_settings_v1";
const ACTIVE_PROFILE_STORAGE_KEY = "aurasync_active_profile";
const BRIDGE_URL_STORAGE_KEY = "aurasync_bridge_url";
const KEYBLOOM_LIGHTING_STORAGE_KEY = "aurasync_keybloom_lighting";

const DEFAULT_SETTINGS: StudioSettings = {
  reducedMotion: false,
  statusPollMs: 10000,
  batchDebounceMs: 140,
  diagnosticOverlay: false,
  preferredAdapter: "native-bridge",
};

const DEFAULT_KEYBLOOM: KeyBloomParams = {
  brightnessSync: true,
  brightnessIntensity: 75,
  zoneMode: "21_columns",
  brightnessFactor: 5.0,
  saturationFactor: 6.5,
  colorChangeThreshold: 0.04,
  debounceDurationMs: 250,
  speedPreset: "smooth",
};

const DEFAULT_AMBILIGHT: AmbilightParams = {
  subMode: "gamer-music",
  vibrance: 3.0,
  gamma: 0.65,
  minBright: 80,
  smoothFactor: 0.7,
  fps: 28,
  audioPump: true,
};

const DEFAULT_VISUALIZER: VisualizerParams = {
  effect: "beat-bars",
  theme: "dj",
  customColor1: "#FF0080",
  customColor2: "#00E5FF",
  sensitivity: 1.4,
  decay: 0.85,
  peakCaps: true,
};

const DEFAULT_BANNER: BannerParams = {
  text: "AURASYNC",
  style: "scroll",
  colorMode: "rainbow",
  color1: "#FF0080",
  color2: "#00E5FF",
  speed: 10,
  spacing: 1,
};

const DEFAULT_EFFECTS: RgbEffectsParams = {
  preset: "aurora",
  color1: "#00E5FF",
  color2: "#FF007F",
  speed: 1.2,
  saturation: 1.1,
};

function makeDefaultProfiles(): Record<string, ProfileState> {
  return {
    "Profile 1": { mode: "keybloom", brightness: 100, saturation: 1.0, customMap: createDefaultChannelMap("#0F172A") },
    Gaming: { mode: "ambilight", brightness: 100, saturation: 1.15, customMap: createDefaultChannelMap("#EF4444") },
    "Movie Night": { mode: "keybloom", brightness: 85, saturation: 1.05, customMap: createDefaultChannelMap("#3B82F6") },
    Music: { mode: "visualizer", brightness: 100, saturation: 1.1, customMap: createDefaultChannelMap("#A855F7") },
  };
}

export function useKeyboardController({ autoApplyStartup = false } = {}) {
  const [mode, setMode] = useState<StudioMode>("keybloom");
  const [brightness, setBrightness] = useState(100);
  const [saturation, setSaturation] = useState(1.0);
  const [paused, setPaused] = useState(false);
  const [activeProfile, setActiveProfile] = useState<ProfileName>("Profile 1");

  const [keybloom, setKeybloom] = useState<KeyBloomParams>(DEFAULT_KEYBLOOM);
  const [keyBloomLighting, setKeyBloomLighting] = useState(() =>
    autoApplyStartup ? { ...DEFAULT_KEYBLOOM_LIGHTING, preset: "rainbow-wave" } : DEFAULT_KEYBLOOM_LIGHTING,
  );
  const [ambilight, setAmbilight] = useState<AmbilightParams>(DEFAULT_AMBILIGHT);
  const [visualizer, setVisualizer] = useState<VisualizerParams>(DEFAULT_VISUALIZER);
  const [banner, setBanner] = useState<BannerParams>(DEFAULT_BANNER);
  const [rgbEffect, setRgbEffect] = useState<RgbEffectsParams>(DEFAULT_EFFECTS);

  const [customMap, setCustomMap] = useState<Record<number, string>>(() =>
    createDefaultChannelMap("#0F172A")
  );
  const [profiles, setProfiles] = useState<Record<string, ProfileState>>(() => {
    if (typeof window === "undefined") return makeDefaultProfiles();
    try {
      const raw = window.localStorage.getItem(PROFILES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, ProfileState>;
        if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore corrupted storage
    }
    return makeDefaultProfiles();
  });

  const [settings, setSettings] = useState<StudioSettings>(() => {
    if (typeof window === "undefined") return DEFAULT_SETTINGS;
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      // ignore
    }
    return DEFAULT_SETTINGS;
  });

  const [customLayoutKeys, setCustomLayoutKeys] = useState<KeyDef[]>(() => {
    if (typeof window === "undefined") return EVISION_98_KEYS;
    try {
      const raw = window.localStorage.getItem(CUSTOM_LAYOUT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as KeyDef[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return EVISION_98_KEYS;
  });

  const [frames] = useState(() => createFrameStore(createDefaultChannelMap("#0F172A")));
  const zoneStrip = useRef<string[]>(Array(21).fill("#00E5FF"));

  // AuraSync painter & bridge state helpers
  const [brushColor, setBrushColor] = useState("#6EE7CF");
  const [tool, setTool] = useState("brush");
  const [recent, setRecent] = useState<string[]>(["#6EE7CF", "#38BDF8", "#A78BFA"]);
  const [selected, setSelected] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [startingBridge, setStartingBridge] = useState(false);
  const [mapping, setMapping] = useState<BridgeMapping | null>(null);

  // Per-key selection & clipboard
  const [selectedKeyIds, setSelectedKeyIds] = useState<Set<number>>(() => new Set());
  const [copiedColors, setCopiedColors] = useState<Record<number, string> | null>(null);
  const pulsesRef = useRef<ReactivePulse[]>([]);
  const lightingPulses = useRef<Array<{ x: number; y: number; when: number; stroke: number }>>([]);
  const nextLightingStroke = useRef(0);

  // Local Bridge & Hardware Adapter state
  const [bridgeUrl, setBridgeUrl] = useState("http://127.0.0.1:8765");
  const [liveSync, setLiveSync] = useState(autoApplyStartup);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>({
    connected: false,
    reachable: false,
    hardwareConfirmed: false,
  });
  const [bridgeLayout, setBridgeLayout] = useState<BridgeLayoutDescriptor | null>(null);
  const [detectedDevices, setDetectedDevices] = useState<DetectedHardwareDevice[]>([]);
  const webHidRef = useRef<HidDeviceLike | null>(null);
  const [logs, setLogs] = useState<DiagnosticLogEntry[]>([]);

  const pushLog = useCallback(
    (level: DiagnosticLogEntry["level"], source: string, message: string) => {
      const time = new Date().toTimeString().slice(0, 8);
      setLogs((prev) => [
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, time, level, source, message },
        ...prev.slice(0, 119),
      ]);
    },
    []
  );

  const [selectedDevice, setLightingTarget] = useState<LightingTarget>("all");
  const [customPreview, setCustomPreview] = useState(false);
  const lastPushedSignatureRef = useRef<string>("");
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editor = useMemo(
    () => ({ mode, brightness, saturation, paused, keybloom, keyBloomLighting, ambilight, visualizer, banner, rgbEffect, customMap }),
    [mode, brightness, saturation, paused, keybloom, keyBloomLighting, ambilight, visualizer, banner, rgbEffect, customMap],
  );
  const targetEditors = useRef<Partial<Record<LightingTarget, typeof editor>>>({});
  const viewedEditor = useRef<typeof editor | null>(null);
  const setSelectedDevice = useCallback((device: DevicePreference) => {
    if (device === "custom") {
      setCustomPreview(true);
      return;
    }
    const next = resolveLightingTarget(device);
    if (next === selectedDevice) return;
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    targetEditors.current[selectedDevice] = editor;
    const saved = targetEditors.current[next];
    viewedEditor.current = saved ?? editor;
    lastPushedSignatureRef.current = "";
    setLightingTarget(next);
    if (!saved) return;
    setMode(saved.mode);
    setBrightness(saved.brightness);
    setSaturation(saved.saturation);
    setPaused(saved.paused);
    setKeybloom(saved.keybloom);
    setKeyBloomLighting(saved.keyBloomLighting);
    setAmbilight(saved.ambilight);
    setVisualizer(saved.visualizer);
    setBanner(saved.banner);
    setRgbEffect(saved.rgbEffect);
    setCustomMap(saved.customMap);
  }, [editor, selectedDevice]);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);

  useEffect(() => {
    if (preferencesLoaded) return;
    try {
      const storage = window.localStorage;
      const device = storage.getItem("aurasync_device");
      if (device && (device === "all" || device === "external" || device === "auto" || device in KEYBOARD_PROFILES)) {
        setLightingTarget(resolveLightingTarget(device));
      }
      setCustomPreview(device === "custom" || storage.getItem("aurasync_custom_preview") === "true");
      const savedUrl = storage.getItem(BRIDGE_URL_STORAGE_KEY);
      if (savedUrl && isValidLocalBridgeUrl(savedUrl)) setBridgeUrl(savedUrl);
      const savedLighting = autoApplyStartup ? null : storage.getItem(KEYBLOOM_LIGHTING_STORAGE_KEY);
      if (savedLighting) setKeyBloomLighting(readKeyBloomLighting(JSON.parse(savedLighting)));
      const name = storage.getItem(ACTIVE_PROFILE_STORAGE_KEY);
      if (name && Object.hasOwn(profiles, name)) {
        const profile = profiles[name];
        if (profile) {
          setActiveProfile(name);
          if (!autoApplyStartup && !new URLSearchParams(window.location.search).has("view")) setMode(profile.mode);
          setBrightness(profile.brightness);
          if (typeof profile.saturation === "number") setSaturation(profile.saturation);
          setCustomMap({ ...profile.customMap });
          if (!autoApplyStartup && !savedLighting && profile.keyBloomLighting) {
            setKeyBloomLighting(readKeyBloomLighting(profile.keyBloomLighting));
          }
        }
      }
    } catch {
      // The studio can still run when browser storage is unavailable.
    }
    setPreferencesLoaded(true);
  }, [autoApplyStartup, preferencesLoaded, profiles]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    try {
      const storage = window.localStorage;
      storage.setItem("aurasync_device", selectedDevice);
      storage.setItem("aurasync_custom_preview", String(customPreview));
      storage.setItem(ACTIVE_PROFILE_STORAGE_KEY, activeProfile);
      storage.setItem(KEYBLOOM_LIGHTING_STORAGE_KEY, JSON.stringify(keyBloomLighting));
      if (isValidLocalBridgeUrl(bridgeUrl)) storage.setItem(BRIDGE_URL_STORAGE_KEY, bridgeUrl);
    } catch {
      // Settings remain usable for the current session.
    }
  }, [activeProfile, bridgeUrl, customPreview, keyBloomLighting, preferencesLoaded, selectedDevice]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
      } catch {
        // storage quota ignore
      }
    }
  }, [profiles]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    }
  }, [settings]);

  const saveCustomLayout = useCallback(
    (nextKeys: KeyDef[]) => {
      setCustomLayoutKeys(nextKeys);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(CUSTOM_LAYOUT_STORAGE_KEY, JSON.stringify(nextKeys));
      }
      pushLog("info", "Layout", `Saved custom layout (${nextKeys.length} keys)`);
    },
    [pushLog]
  );

  const [syncMessage, setSyncMessage] = useState<string>("Ready (Click Apply to Hardware)");

  const bridgeTarget = selectedDevice;
  const browserModel = detectedDevices.find((device) =>
    device.adapter === "webhid" && device.connected && device.rgbSupported &&
    (device.matchedModel === "trimode_75" || device.matchedModel === "evision_98")
  )?.matchedModel;
  const browserExternal = browserModel === "trimode_75" || browserModel === "evision_98" ? browserModel : null;
  const detectedExternal = bridgeStatus.externalDeviceModel ??
    bridgeStatus.availableDevices?.find((model) => model === "trimode_75" || model === "evision_98") ??
    browserExternal ?? null;
  const externalTransport = selectedDevice !== "lenovo_loq" && detectedExternal
    ? bridgeStatus.deviceTransports?.[detectedExternal]
    : undefined;
  const preferredDetectedModel = selectedDevice === "external"
    ? detectedExternal
    : bridgeStatus.autoDeviceModel ?? bridgeStatus.deviceModel ?? detectedExternal;
  const keyboardModel: KeyboardModel = mode === "custom" && customPreview
    ? "custom"
    : selectedDevice === "lenovo_loq" ? "lenovo_loq" : preferredDetectedModel ?? "evision_98";

  const activeKeys = useMemo(() => {
    const base = getKeysForModel(keyboardModel, customLayoutKeys);
    if (
      bridgeStatus.connected &&
      bridgeLayout?.ok &&
      bridgeLayout.keyIdToLed &&
      (!bridgeLayout.deviceModel || bridgeLayout.deviceModel === keyboardModel)
    ) {
      return reconcileBridgeLayout(base, bridgeLayout.keyIdToLed);
    }
    return base;
  }, [keyboardModel, customLayoutKeys, bridgeStatus.connected, bridgeLayout]);

  const repairLayout = useCallback(() => {
    const repaired = repairKeyboardLayout(activeKeys, keyboardModel === "lenovo_loq");
    saveCustomLayout(repaired);
    setSelectedDevice("custom");
    pushLog("ack", "Layout", `Repaired LED & matrix mappings for ${repaired.length} keys`);
    return repaired;
  }, [activeKeys, keyboardModel, saveCustomLayout, setSelectedDevice, pushLog]);

  const validationReport = useMemo(() => {
    const profile = KEYBOARD_PROFILES[keyboardModel];
    return validateKeyboardLayout(activeKeys, {
      expectedCount: keyboardModel === "custom" ? activeKeys.length : profile?.expectedKeyCount,
      allowSharedZones: keyboardModel === "lenovo_loq",
    });
  }, [activeKeys, keyboardModel]);

  const validKeyIds = useMemo(() => new Set(activeKeys.map((k) => k.id)), [activeKeys]);
  const allValidKeyIdsRef = useRef<Set<number>>(new Set(activeKeys.map((k) => k.id)));
  useEffect(() => {
    const merged = new Set<number>(activeKeys.map((k) => k.id));
    for (let i = 0; i < TOTAL_CHANNELS; i++) merged.add(i);
    allValidKeyIdsRef.current = merged;
  }, [activeKeys]);

  const pendingWrites = useRef(new Set<Promise<void>>());
  const resetting = useRef(false);
  const skipNextAutoSyncRef = useRef(false);
  const startupBridgeRequested = useRef(false);
  const lastPushRequest = useRef(0);
  const modeRef = useRef<StudioMode>(mode);
  modeRef.current = mode;

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, []);

  const refreshBridgeStatus = useCallback(async () => {
    const [status, hidDevs, usbDevs] = await Promise.all([
      getBridgeStatus(bridgeUrl, bridgeTarget),
      listAuthorizedWebHidDevices(),
      listAuthorizedWebUsbDevices(),
    ]);
    setBridgeStatus(status);
    setDetectedDevices([...hidDevs, ...usbDevs]);
    if (status.reachable && status.connected) {
      const desc = await getBridgeLayout(bridgeUrl, bridgeTarget);
      if (desc.ok) setBridgeLayout(desc);
    }
    return status;
  }, [bridgeUrl, bridgeTarget]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    let active = true;
    void refreshBridgeStatus().then(async (status) => {
      if (!active || !autoApplyStartup || !liveSync || status.reachable || startupBridgeRequested.current ||
        !/^http:\/\/(127\.0\.0\.1|localhost):8765\/?$/.test(bridgeUrl)) return;
      startupBridgeRequested.current = true;
      const result = await requestLocalBridgeStart(bridgeUrl);
      if (active && result.ok) await refreshBridgeStatus();
    });
    const id = setInterval(() => void refreshBridgeStatus(), Math.max(3000, settings.statusPollMs));
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [autoApplyStartup, bridgeUrl, liveSync, preferencesLoaded, refreshBridgeStatus, settings.statusPollMs]);

  // WebHID hotplug disconnect/connect listener with clean cleanup
  useEffect(() => {
    if (!isWebHidAvailable()) return;
    const hidApi = (
      navigator as unknown as {
        hid: {
          addEventListener(type: string, cb: (e: { device: HidDeviceLike }) => void): void;
          removeEventListener(type: string, cb: (e: { device: HidDeviceLike }) => void): void;
        };
      }
    ).hid;
    const onDisconnect = (e: { device: HidDeviceLike }) => {
      if (webHidRef.current === e.device) {
        webHidRef.current = null;
      }
      pushLog("warn", "WebHID", `Disconnected ${e.device.productName ?? "HID device"}`);
      void refreshBridgeStatus();
    };
    const onConnect = (e: { device: HidDeviceLike }) => {
      pushLog("info", "WebHID", `Attached ${e.device.productName ?? "HID device"}`);
      void refreshBridgeStatus();
    };
    hidApi.addEventListener("disconnect", onDisconnect);
    hidApi.addEventListener("connect", onConnect);
    return () => {
      hidApi.removeEventListener("disconnect", onDisconnect);
      hidApi.removeEventListener("connect", onConnect);
    };
  }, [pushLog, refreshBridgeStatus]);

  const connectWebHid = useCallback(async () => {
    const res = await requestWebHidKeyboard();
    if (!res.ok || !res.device || !res.rawDevice) {
      pushLog("error", "WebHID", res.error ?? "Failed to open WebHID device");
      setSyncMessage(res.error ?? "WebHID unavailable");
      return res;
    }
    webHidRef.current = res.rawDevice;
    pushLog(
      res.device.rgbSupported ? "ack" : "warn",
      "WebHID",
      res.device.rgbSupported
        ? `Authorized ${res.device.productName} (${res.device.collectionsSummary})`
        : `${res.device.productName}: ${res.device.unsupportedReason}`
    );
    if (res.device.matchedModel) {
      setSelectedDevice(res.device.matchedModel);
    }
    await refreshBridgeStatus();
    return res;
  }, [pushLog, refreshBridgeStatus, setSelectedDevice]);

  const laptopLighting =
    bridgeStatus.laptopLighting ?? (bridgeStatus.laptopCapability === "white-backlit" ? "white" :
      bridgeStatus.laptopCapability === "rgb" ? "zones" : null);
  const lightingOutput: LightingOutput = keyboardModel === "lenovo_loq" ? laptopLighting ?? "zones" : "per-key";
  const useKeyBloomPreset = mode === "keybloom" && keyBloomLighting.preset !== "screen-sync";
  const paired = webHidRef.current;
  const pairedMatch = paired && matchKnownDevice(paired.vendorId, paired.productId, paired.productName);
  const useDirectHardware = settings.preferredAdapter === "webhid" &&
    !(mode === "keybloom" && !useKeyBloomPreset && bridgeStatus.reachable) &&
    bridgeTarget !== "all" && Boolean(pairedMatch?.rgbSupportedOverWebHid) &&
    !(bridgeStatus.reachable && paired?.vendorId === 0x3554 && paired?.productId === 0xfa09) &&
    (bridgeTarget === "external"
      ? pairedMatch?.model !== "lenovo_loq" && (!detectedExternal || pairedMatch?.model === detectedExternal)
      : pairedMatch?.model === "lenovo_loq");
  const directKeyBloom = useKeyBloomPreset && useDirectHardware;
  // Direct USB must use the paired device, even if a separate receiver is present.
  const wiredKeyBloom = directKeyBloom
    ? (paired?.vendorId === 0x258a && paired.productId === 0x010c) ||
      (paired?.vendorId === 0x320f && paired.productId === 0x5055)
    : (keyboardModel === "trimode_75" || keyboardModel === "evision_98") &&
      (bridgeStatus.deviceTransports?.[keyboardModel] ??
        (bridgeStatus.deviceModel === keyboardModel ? bridgeStatus.transport : undefined)) === "wired";
  const reactiveKeyBloom = useKeyBloomPreset && isReactiveKeyBloom(keyBloomLighting.preset);

  useEffect(() => {
    lightingPulses.current = [];
    nextLightingStroke.current = 0;
  }, [keyBloomLighting.preset]);

  const backgroundKeyBloom = liveSync && bridgeStatus.reachable && bridgeStatus.keybloomBackgroundInput && !directKeyBloom;
  const triggerKeyPulse = useCallback((key: KeyDef, color = "#00E5FF", source: "keyboard" | "preview" = "preview") => {
    if (paused) return;
    const now = performance.now() / 1000;
    if (reactiveKeyBloom) {
      if (source === "keyboard" && backgroundKeyBloom) return;
      const pulse = { ...keyBloomKeyPoint(key, activeKeys), stroke: nextLightingStroke.current };
      nextLightingStroke.current = (pulse.stroke + 1) % KEYBLOOM_STROKE_COLORS;
      lightingPulses.current = queueKeyBloomPulse(
        keyBloomLighting.preset, lightingPulses.current, pulse, now, wiredKeyBloom, keyBloomLighting.speed,
      );
      if (liveSync && bridgeStatus.reachable && !directKeyBloom) {
        void sendKeyBloomPulse(bridgeUrl, backgroundKeyBloom
          ? { x: pulse.x, y: pulse.y, source, deviceModel: bridgeTarget }
          : { ...pulse, source, deviceModel: bridgeTarget });
      }
    } else if (mode === "effects") {
      pulsesRef.current = [
        ...pulsesRef.current.slice(-6),
        { x: key.x + key.width / 2, y: key.y + (key.height ?? 1) / 2, timeSec: now, color },
      ];
    }
  }, [activeKeys, backgroundKeyBloom, bridgeStatus.reachable, bridgeTarget, bridgeUrl, directKeyBloom, keyBloomLighting.preset, keyBloomLighting.speed, liveSync, mode, paused, reactiveKeyBloom, wiredKeyBloom]);

  useEffect(() => {
    if (!reactiveKeyBloom || paused) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.closest("input, textarea, select, [role=dialog]"))) return;
      const key = keyBloomKeyForCode(event.code, activeKeys);
      if (key) triggerKeyPulse(key, undefined, "keyboard");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeKeys, paused, reactiveKeyBloom, triggerKeyPulse]);

  // Live preview loop (either mirrors Bridge frames or runs procedural/custom renderer)
  useEffect(() => {
    if (paused) return;

    const previewLoqOutput =
      liveSync && mode === "custom" && keyboardModel === "lenovo_loq" &&
      bridgeStatus.reachable && bridgeStatus.connected && bridgeStatus.deviceModel === "lenovo_loq" &&
      (settings.preferredAdapter !== "webhid" || !webHidRef.current);

    if (mode === "custom" && !previewLoqOutput) {
      const scaled: Record<number, string> = {};
      const isWhiteOnly =
        keyboardModel === "lenovo_loq" && bridgeStatus.laptopCapability === "white-backlit";
      for (const k of activeKeys) {
        const c = scaleHexBrightness(customMap[k.id] ?? "#0F172A", brightness, saturation);
        scaled[k.id] = isWhiteOnly ? toWhiteLuminanceHex(c) : c;
      }
      frames.set(scaled);
      return;
    }

    if (liveSync && !useDirectHardware && mode !== "effects" && bridgeStatus.reachable &&
        bridgeStatus.connected && (!useKeyBloomPreset || bridgeStatus.keybloomProtocol === 1)) {
      let active = true;
      const profile = KEYBOARD_PROFILES[keyboardModel];
      const numCols = profile?.maxCols ?? 21;
      const isWhiteOnly =
        keyboardModel === "lenovo_loq" && bridgeStatus.laptopCapability === "white-backlit";
      const previewInterval = settings.reducedMotion ? 160 : 75;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const poll = async () => {
        if (!active) return;
        const started = performance.now();
        const res = await getBridgePreview(bridgeUrl, bridgeTarget);
        const correctTarget = !res.deviceModel || res.deviceModel === keyboardModel;
        const correctPreset = !useKeyBloomPreset || (
          res.keybloomConfirmed && res.keybloomPreset === keyBloomLighting.preset
        );
        if (active && res.ok && correctTarget && correctPreset && res.mode === modeRef.current &&
            res.keys && Object.keys(res.keys).length > 0) {
          const out = isWhiteOnly
            ? Object.fromEntries(
                Object.entries(res.keys).map(([id, hex]) => [id, toWhiteLuminanceHex(hex)])
              )
            : res.keys;
          frames.set(out);
          if (res.mode === "keybloom") {
            const strip: string[] = Array(numCols).fill("#0F172A");
            for (const k of activeKeys) {
              const kv = out[k.id];
              if (kv && k.col < numCols) strip[k.col] = kv;
            }
            zoneStrip.current = strip;
          }
        }
        if (active) {
          timer = setTimeout(() => void poll(), Math.max(0, previewInterval - (performance.now() - started)));
        }
      };
      void poll();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }

    let rafId = 0;
    const start = performance.now();
    let lastTick = 0;
    let lastHardwareTick = 0;
    const minFrameMs = settings.reducedMotion ? 120 : 32;

    const tick = (now: number) => {
      if (now - lastTick < minFrameMs) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      lastTick = now;
      const t = (now - start) / 1000;
      const absSec = now / 1000;
      let nextFrame: Record<number, string> = {};
      if (useKeyBloomPreset) {
        nextFrame = generateKeyBloomLightingFrame(
          keyBloomLighting, lightingOutput, t, brightness, activeKeys,
          lightingPulses.current.map(({ when, ...pulse }) => ({ ...pulse, age: absSec - when })),
          wiredKeyBloom,
        );
        const device = directKeyBloom && liveSync ? webHidRef.current : null;
        const writes = pendingWrites.current;
        if (device && !resetting.current && writes.size === 0 && now - lastHardwareTick >= 125) {
          lastHardwareTick = now;
          const write = sendLedFrameOverWebHid(device, activeKeys, nextFrame, 100).then((result) => {
            if (!result.ok) setSyncMessage("WebHID Unconfirmed (" + (result.error ?? "write failed") + ")");
          });
          writes.add(write);
          void write.finally(() => writes.delete(write));
        }
      } else if (mode === "keybloom") {
        const res = generateKeyBloomFrame(t, keybloom, brightness, activeKeys);
        nextFrame = res.keyColors;
        zoneStrip.current = res.zoneStrip;
      } else if (mode === "ambilight") {
        nextFrame = generateAmbilightFrame(t, ambilight, brightness, activeKeys);
      } else if (mode === "visualizer") {
        nextFrame = generateVisualizerFrame(t, visualizer, brightness, activeKeys);
      } else if (mode === "banner") {
        nextFrame = generateBannerFrame(t, banner, brightness, activeKeys);
      } else if (mode === "effects") {
        nextFrame = generateRgbEffectFrame(absSec, rgbEffect, brightness, activeKeys, pulsesRef.current);
      }

      if (keyboardModel === "lenovo_loq" && !useKeyBloomPreset && lightingOutput !== "per-key") {
        if (bridgeStatus.laptopCapability === "white-backlit") {
          const mono: Record<number, string> = {};
          for (const k of activeKeys) {
            mono[k.id] = toWhiteLuminanceHex(nextFrame[k.id] ?? "#0F172A");
          }
          nextFrame = mono;
        } else {
          const zoneSum = [
            [0, 0, 0, 0],
            [0, 0, 0, 0],
            [0, 0, 0, 0],
            [0, 0, 0, 0],
          ];
          for (const k of activeKeys) {
            const hex = (nextFrame[k.id] ?? "#0F172A").replace("#", "");
            if (hex.length === 6) {
              const zi = getKeyZoneIndex(k);
              const bucket = zoneSum[zi];
              if (bucket) {
                bucket[0] = (bucket[0] ?? 0) + (parseInt(hex.slice(0, 2), 16) || 0);
                bucket[1] = (bucket[1] ?? 0) + (parseInt(hex.slice(2, 4), 16) || 0);
                bucket[2] = (bucket[2] ?? 0) + (parseInt(hex.slice(4, 6), 16) || 0);
                bucket[3] = (bucket[3] ?? 0) + 1;
              }
            }
          }
          const zoneHex = zoneSum.map((s) => {
            const cnt = s[3] ?? 0;
            if (!cnt) return "#0F172A";
            const cols = [s[0] ?? 0, s[1] ?? 0, s[2] ?? 0];
            return `#${cols.map((v) => Math.round(v / cnt).toString(16).padStart(2, "0")).join("")}`;
          });
          const zoned: Record<number, string> = {};
          for (const k of activeKeys) zoned[k.id] = zoneHex[getKeyZoneIndex(k)] ?? "#0F172A";
          nextFrame = zoned;
        }
      }

      frames.set(nextFrame);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    frames,
    mode,
    brightness,
    saturation,
    paused,
    keybloom,
    keyBloomLighting,
    lightingOutput,
    useKeyBloomPreset,
    directKeyBloom,
    wiredKeyBloom,
    useDirectHardware,
    bridgeStatus.keybloomProtocol,
    ambilight,
    visualizer,
    banner,
    rgbEffect,
    customMap,
    liveSync,
    bridgeStatus.reachable,
    bridgeStatus.connected,
    bridgeStatus.laptopCapability,
    bridgeStatus.deviceModel,
    bridgeTarget,
    settings.preferredAdapter,
    bridgeUrl,
    keyboardModel,
    activeKeys,
    settings.reducedMotion,
  ]);

  // Coalesced hardware bridge / WebHID push (strictly never reports success without confirmation!)
  const pushToHardware = useCallback(
    async (immediate = false) => {
      if (resetting.current) return;
      if (!liveSync && !immediate) {
        setSyncMessage("Simulation mode (Click Apply to Hardware)");
        return;
      }
      if (!immediate && viewedEditor.current &&
          JSON.stringify(viewedEditor.current) === JSON.stringify(editor)) return;
      viewedEditor.current = null;
      const outputPaused = !immediate && paused;
      if (immediate && (!liveSync || paused)) {
        skipNextAutoSyncRef.current = true;
        setPaused(false);
        setLiveSync(true);
      }

      const runPush = async () => {
        let request = 0;
        try {
          const laptopOnly = selectedDevice === "lenovo_loq";
          const modelLabel =
            laptopOnly ? "Laptop" : selectedDevice === "all" ? "Sync all" :
                detectedExternal === "trimode_75" ? "Kreo Swarm 75%" :
                  detectedExternal ? KEYBOARD_PROFILES[detectedExternal]?.name : "External keyboard";

        // Apply saturation adjustment to the custom map.
        const customPayload: Record<number, string> = {};
        for (const k of activeKeys) {
          customPayload[k.id] = scaleHexBrightness(customMap[k.id] ?? "#0F172A", 100, saturation);
        }

        const sig = JSON.stringify({
          mode,
          brightness,
          paused: outputPaused,
          bridgeTarget,
          externalTransport,
          adapter: settings.preferredAdapter,
          payload:
            mode === "custom"
              ? customPayload
              : mode === "effects"
                ? frames.get()
                : mode === "keybloom"
                  ? [keybloom, keyBloomLighting]
                  : mode === "ambilight"
                    ? ambilight
                    : mode === "visualizer"
                      ? visualizer
                      : banner,
        });
        if (!immediate && sig === lastPushedSignatureRef.current) {
          return;
        }
        lastPushedSignatureRef.current = sig;
        request = ++lastPushRequest.current;
        const isCurrent = () => request === lastPushRequest.current && !resetting.current;
        setSending(true);
        await Promise.allSettled([...pendingWrites.current]);
        if (!isCurrent()) return;

        if (useDirectHardware && webHidRef.current) {
          if (outputPaused) {
            setSyncMessage(`Sync paused (${modelLabel})`);
            return;
          }
          const frame = useKeyBloomPreset
            ? generateKeyBloomLightingFrame(keyBloomLighting, lightingOutput, 0, 100, activeKeys)
            : mode === "custom" ? customPayload : frames.get();
          const wRes = await sendLedFrameOverWebHid(webHidRef.current, activeKeys, frame, brightness);
          if (!isCurrent()) return;
          if (wRes.ok && wRes.confirmed) {
            setSyncMessage(`WebHID Confirmed (${wRes.bytesWritten ?? 0}B)`);
            pushLog("ack", "WebHID", `Confirmed write (${wRes.bytesWritten}B) to ${modelLabel}`);
          } else {
            setSyncMessage(`WebHID Unconfirmed: ${wRes.error ?? "Write rejected"}`);
            pushLog("error", "WebHID", wRes.error ?? "Write failed");
          }
          return;
        }

        setSyncMessage(`Sending to ${modelLabel}...`);
        if (immediate && !bridgeStatus.reachable && /^(http:\/\/)(127\.0\.0\.1|localhost):8765\/?$/.test(bridgeUrl)) {
          await requestLocalBridgeStart(bridgeUrl);
          if (!isCurrent()) return;
        }
        if (!outputPaused && (mode === "custom" || mode === "effects")) {
          const keysOut = mode === "custom" ? customPayload : frames.get();
          const res = await sendCustomKeysToBridge(bridgeUrl, keysOut, brightness, bridgeTarget);
          if (!isCurrent()) return;
          if (res.ok && res.hardwareConfirmed) {
            setSyncMessage(res.notice ?? `Hardware Confirmed (${modelLabel})`);
            pushLog("ack", "Bridge", res.notice ?? `Confirmed ${Object.keys(keysOut).length} keys on ${modelLabel}`);
          } else if (res.ok) {
            setSyncMessage(`Bridge Accepted (Pending HID ACK: ${res.error ?? "check hardware"})`);
            pushLog("warn", "Bridge", `Accepted without HID ACK: ${res.error ?? "no hardware handle"}`);
          } else {
            setSyncMessage(`Unconfirmed / Offline (${res.error})`);
            pushLog("error", "Bridge", res.error ?? "Custom write failed");
          }
        } else {
          const params =
            mode === "custom" || mode === "effects" ? {} :
            mode === "keybloom"
              ? {
                  ...keybloom,
                  lightingPreset: keyBloomLighting.preset,
                  lightingSpeed: keyBloomLighting.speed,
                  lightingColor1: keyBloomLighting.color1,
                  lightingColor2: keyBloomLighting.color2,
                  transitionSteps:
                    keybloom.speedPreset === "instant"
                      ? 1
                      : keybloom.speedPreset === "fast"
                        ? 5
                        : keybloom.speedPreset === "cinematic"
                          ? 16
                          : 8,
                  transitionDelayMs:
                    keybloom.speedPreset === "instant"
                      ? 0
                      : keybloom.speedPreset === "fast"
                        ? 8
                        : keybloom.speedPreset === "cinematic"
                          ? 20
                          : 12,
                }
              : mode === "ambilight"
                ? ambilight
                : mode === "visualizer"
                  ? visualizer
                  : banner;
          const res = await sendModeToBridge(bridgeUrl, {
            mode,
            params: params as Record<string, unknown>,
            brightness,
            paused: outputPaused,
            deviceModel: bridgeTarget,
          }, isCurrent);
          if (!isCurrent()) return;
          if (res.ok && outputPaused) {
            setSyncMessage(`Sync paused (${modelLabel})`);
          } else if (res.ok && res.sentOverReceiver) {
            setSyncMessage(`Lighting sent over 2.4 GHz (${modelLabel})`);
            pushLog("info", "Bridge", `Sent mode=${mode} via the 2.4 GHz receiver`);
          } else if (res.ok && res.hardwareConfirmed) {
            setSyncMessage(res.notice ?? `Hardware Confirmed (${modelLabel})`);
            pushLog("ack", "Bridge", res.notice ?? `Confirmed mode=${mode} on ${modelLabel}`);
          } else if (res.ok) {
            setSyncMessage(`Bridge Accepted (Unconfirmed HID: ${res.error ?? "waiting ACK"})`);
            pushLog("warn", "Bridge", `Mode ${mode} queued without ACK: ${res.error ?? "pending"}`);
          } else {
            setSyncMessage(`Simulation Only (${res.error})`);
            pushLog("error", "Bridge", res.error ?? "Bridge offline");
          }
        }
        if (isCurrent() && bridgeTarget === "all") {
          const shared = { ...editor, paused: outputPaused };
          targetEditors.current.external = shared;
          targetEditors.current.lenovo_loq = shared;
        }
        void refreshBridgeStatus();
        } finally {
          if (request && request === lastPushRequest.current) setSending(false);
        }
      };

      const send = async () => {
        if (resetting.current) return;
        const writes = pendingWrites.current;
        const write = runPush();
        writes.add(write);
        try {
          await write;
        } finally {
          writes.delete(write);
        }
      };
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      if (immediate) {
        await send();
      } else {
        syncTimerRef.current = setTimeout(() => void send(), settings.batchDebounceMs);
      }
    },
    [
      liveSync,
      mode,
      editor,
      frames,
      bridgeUrl,
      customMap,
      brightness,
      saturation,
      keybloom,
      keyBloomLighting,
      lightingOutput,
      useKeyBloomPreset,
      useDirectHardware,
      bridgeStatus.reachable,
      bridgeTarget,
      ambilight,
      visualizer,
      banner,
      paused,
      selectedDevice,
      detectedExternal,
      externalTransport,
      activeKeys,
      settings.preferredAdapter,
      settings.batchDebounceMs,
      refreshBridgeStatus,
      pushLog,
    ]
  );

  // Auto-sync when mode/settings/device change and liveSync is on
  useEffect(() => {
    if (skipNextAutoSyncRef.current) {
      skipNextAutoSyncRef.current = false;
      return;
    }
    if (!preferencesLoaded || !liveSync || (!bridgeStatus.reachable && !webHidRef.current)) return;
    void pushToHardware(false);
  }, [
    mode,
    brightness,
    saturation,
    paused,
    keybloom,
    ambilight,
    visualizer,
    banner,
    customMap,
    selectedDevice,
    liveSync,
    preferencesLoaded,
    bridgeStatus.reachable,
    pushToHardware,
  ]);

  // Resume after the bridge stops. A different target can belong to another open tab.
  useEffect(() => {
    if (!liveSync || paused || useDirectHardware || !bridgeStatus.reachable || pendingWrites.current.size) return;
    if (
      bridgeStatus.activeMode === "off" || bridgeStatus.workerAlive === false
    ) {
      lastPushedSignatureRef.current = "";
      void pushToHardware(false);
    }
  }, [
    liveSync,
    paused,
    bridgeStatus.reachable,
    bridgeStatus.activeMode,
    bridgeStatus.workerAlive,
    useDirectHardware,
    pushToHardware,
  ]);

  const toggleLiveSync = useCallback(
    (next: boolean) => {
      if (resetting.current) return;
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      lastPushedSignatureRef.current = "";
      if (!next) {
        const request = ++lastPushRequest.current;
        const isCurrent = () => request === lastPushRequest.current && !resetting.current;
        setLiveSync(false);
        setSending(false);
        setSyncMessage("Simulation mode (Click Apply to Hardware)");
        if (bridgeStatus.reachable) {
          const writes = pendingWrites.current;
          const stop = (async () => {
            await Promise.allSettled([...writes]);
            if (!isCurrent()) return;
            await sendModeToBridge(bridgeUrl, {
              mode: "off", params: {}, brightness, paused: false, deviceModel: "all",
            }, isCurrent);
            if (isCurrent()) void refreshBridgeStatus();
          })();
          writes.add(stop);
          void stop.finally(() => writes.delete(stop));
        }
        return;
      }
      setLiveSync(true);
    },
    [bridgeStatus.reachable, bridgeUrl, brightness, refreshBridgeStatus]
  );

  const selectZoneKeys = useCallback(
    (zoneIndex: number) => {
      setSelectedKeyIds(new Set(activeKeys.filter((k) => getKeyZoneIndex(k) === zoneIndex).map((k) => k.id)));
    },
    [activeKeys]
  );

  const paintKey = useCallback(
    (keyId: number, hex: string) => {
      if (!allValidKeyIdsRef.current.has(keyId)) return;
      if (keyboardModel === "lenovo_loq") {
        const target = activeKeys.find((k) => k.id === keyId);
        if (target) {
          const zi = getKeyZoneIndex(target);
          setCustomMap((prev) => {
            const next = { ...prev };
            for (const k of activeKeys) {
              if (getKeyZoneIndex(k) === zi) next[k.id] = hex;
            }
            return next;
          });
          return;
        }
      }
      setCustomMap((prev) => ({ ...prev, [keyId]: hex }));
    },
    [keyboardModel, activeKeys]
  );

  const toggleSelectKey = useCallback((keyId: number, multi: boolean) => {
    setSelectedKeyIds((prev) => {
      const next = new Set(multi ? prev : []);
      if (next.has(keyId) && multi) next.delete(keyId);
      else next.add(keyId);
      return next;
    });
  }, []);

  const selectAllKeys = useCallback(() => {
    setSelectedKeyIds(new Set(activeKeys.map((k) => k.id)));
  }, [activeKeys]);

  const clearSelection = useCallback(() => {
    setSelectedKeyIds(new Set());
  }, []);

  const paintSelectedKeys = useCallback(
    (hex: string) => {
      if (selectedKeyIds.size === 0) return;
      setCustomMap((prev) => {
        const next = { ...prev };
        for (const kid of selectedKeyIds) {
          if (validKeyIds.has(kid)) next[kid] = hex;
        }
        return next;
      });
    },
    [selectedKeyIds, validKeyIds]
  );

  const applyGradientSelected = useCallback(
    (hexStart: string, hexEnd: string) => {
      const targets =
        selectedKeyIds.size > 1
          ? activeKeys.filter((k) => selectedKeyIds.has(k.id))
          : activeKeys;
      if (targets.length === 0) return;
      const minX = Math.min(...targets.map((k) => k.x));
      const maxX = Math.max(minX + 1, ...targets.map((k) => k.x + k.width));
      const updates: Record<number, string> = {};
      for (const k of targets) {
        updates[k.id] = lerpHex(hexStart, hexEnd, (k.x - minX) / (maxX - minX));
      }
      setCustomMap((prev) => ({ ...prev, ...updates }));
    },
    [selectedKeyIds, activeKeys]
  );

  const copySelectedColors = useCallback(() => {
    const ids = selectedKeyIds.size > 0 ? Array.from(selectedKeyIds) : activeKeys.map((k) => k.id);
    const snap: Record<number, string> = {};
    for (const id of ids) snap[id] = customMap[id] ?? "#0F172A";
    setCopiedColors(snap);
    pushLog("info", "Painter", `Copied colors for ${ids.length} key(s)`);
  }, [selectedKeyIds, activeKeys, customMap, pushLog]);

  const pasteCopiedColors = useCallback(() => {
    if (!copiedColors) return;
    const entries = Object.values(copiedColors);
    if (entries.length === 0) return;
    setCustomMap((prev) => {
      const next = { ...prev };
      if (selectedKeyIds.size > 0) {
        const targetIds = Array.from(selectedKeyIds);
        targetIds.forEach((tid, idx) => {
          next[tid] = copiedColors[tid] ?? entries[idx % entries.length] ?? "#0F172A";
        });
      } else {
        for (const [k, v] of Object.entries(copiedColors)) {
          const kid = Number(k);
          if (validKeyIds.has(kid)) next[kid] = v;
        }
      }
      return next;
    });
    pushLog("info", "Painter", "Pasted key colors");
  }, [copiedColors, selectedKeyIds, validKeyIds, pushLog]);

  const paintAllVisible = useCallback(
    (hex: string) => {
      setCustomMap((prev) => {
        const next = { ...prev };
        for (const k of activeKeys) next[k.id] = hex;
        return next;
      });
    },
    [activeKeys]
  );

  const applyCustomBatch = useCallback((updates: Record<number, string>) => {
    setCustomMap((prev) => {
      const next = { ...prev };
      for (const [k, v] of Object.entries(updates)) {
        const kid = Number(k);
        if (allValidKeyIdsRef.current.has(kid)) next[kid] = v;
      }
      return next;
    });
  }, []);

  const paintRow = useCallback(
    (row: number, hex: string) => {
      setCustomMap((prev) => {
        const next = { ...prev };
        for (const k of activeKeys) {
          if (k.row === row) next[k.id] = hex;
        }
        return next;
      });
    },
    [activeKeys]
  );

  const paintCol = useCallback(
    (col: number, hex: string) => {
      setCustomMap((prev) => {
        const next = { ...prev };
        for (const k of activeKeys) {
          if (k.col === col) next[k.id] = hex;
        }
        return next;
      });
    },
    [activeKeys]
  );

  const switchProfile = useCallback(
    (name: ProfileName) => {
      setActiveProfile(name);
      const p = profiles[name];
      if (p) {
        setMode(p.mode);
        setBrightness(p.brightness);
        if (typeof p.saturation === "number") setSaturation(p.saturation);
        setCustomMap({ ...p.customMap });
        if (p.keyBloomLighting) setKeyBloomLighting(readKeyBloomLighting(p.keyBloomLighting));
        pushLog("info", "Profiles", `Loaded profile "${name}"`);
      }
    },
    [profiles, pushLog]
  );

  const saveCurrentProfile = useCallback(
    (targetName?: string) => {
      const name = (targetName ?? activeProfile).trim() || activeProfile;
      setActiveProfile(name);
      setProfiles((prev) => ({
        ...prev,
        [name]: {
          mode,
          brightness,
          saturation,
          layoutModel: keyboardModel,
          keyBloomLighting,
          customMap: { ...customMap },
        },
      }));
      setSyncMessage(`Saved to ${name}`);
      pushLog("info", "Profiles", `Saved snapshot to "${name}"`);
    },
    [activeProfile, mode, brightness, saturation, keyboardModel, customMap, keyBloomLighting, pushLog]
  );

  const deleteProfile = useCallback(
    (name: string) => {
      setProfiles((prev) => {
        if (Object.keys(prev).length <= 1) return prev;
        const next = { ...prev };
        delete next[name];
        const remaining = Object.keys(next);
        if (activeProfile === name && remaining.length > 0 && remaining[0]) {
          setActiveProfile(remaining[0]);
        }
        return next;
      });
    },
    [activeProfile]
  );

  const resetHardware = useCallback(async () => {
    if (resetting.current) return;
    resetting.current = true;
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    lastPushedSignatureRef.current = "";
    setLiveSync(false);
    setPaused(false);
    setCustomMap(createDefaultChannelMap("#0F172A"));
    try {
      await Promise.allSettled(pendingWrites.current);
      if (bridgeStatus.reachable) {
        const result = await resetKeyboardBridge(bridgeUrl);
        setSyncMessage(result.ok ? "Keyboard Reset to Hardware Default" : "Reset failed: " + result.error);
        pushLog(result.ok ? "ack" : "error", "Bridge",
          result.ok ? "Reset hardware completed" : "Reset error: " + result.error);
        await refreshBridgeStatus();
      } else {
        setSyncMessage("Local state reset");
      }
    } finally {
      resetting.current = false;
    }
  }, [bridgeStatus.reachable, bridgeUrl, pushLog, refreshBridgeStatus]);

  const startOrReconnectBridge = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    setStartingBridge(true);
    pushLog("info", "Controller", `Checking bridge at ${bridgeUrl}...`);
    try {
      const firstCheck = await refreshBridgeStatus();
      if (firstCheck.reachable) {
        const msg = firstCheck.connected
          ? `Connected to ${firstCheck.deviceModel ?? "keyboard"} (${firstCheck.transport ?? "HID"})`
          : "Bridge online; waiting for keyboard detection";
        setSyncMessage(msg);
        pushLog("ack", "Controller", msg);
        return { ok: true, message: msg };
      }

      const launched = await requestLocalBridgeStart(bridgeUrl);
      if (launched.ok) {
        const nextCheck = await refreshBridgeStatus();
        if (nextCheck.reachable) {
          const msg = "Background bridge started silently and connected";
          setSyncMessage(msg);
          pushLog("ack", "Controller", msg);
          return { ok: true, message: msg };
        }
        const pendingMsg =
          "Bridge launched silently in background; click Refresh Status in a moment";
        setSyncMessage(pendingMsg);
        pushLog("info", "Controller", pendingMsg);
        return { ok: true, message: pendingMsg };
      }

      const failMsg =
        launched.error ??
        "Bridge offline — run Start_AuraSync_Bridge_Silent.vbs to start cleanly without a CMD window";
      setSyncMessage(failMsg);
      pushLog("warn", "Controller", failMsg);
      return { ok: false, message: failMsg };
    } finally {
      setStartingBridge(false);
    }
  }, [bridgeUrl, pushLog, refreshBridgeStatus]);

  const importCustomJson = useCallback(
    (rawText: string): { ok: boolean; error?: string } => {
      if (rawText.length > 65536) {
        return { ok: false, error: "JSON exceeds 64 KB limit" };
      }
      try {
        const parsed = JSON.parse(rawText) as Record<string, unknown>;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { ok: false, error: "JSON must be an object mapping keyId -> #RRGGBB" };
        }
        const hexRegex = /^#[0-9a-fA-F]{6}$/;
        const updates: Record<number, string> = {};
        for (const key of Object.keys(parsed)) {
          if (key === "__proto__" || key === "constructor" || key === "prototype") {
            return { ok: false, error: `Forbidden key name: ${key}` };
          }
          const v = parsed[key];
          const kid = Number(key);
          if (!Number.isInteger(kid) || kid < 0 || kid >= TOTAL_CHANNELS) {
            return { ok: false, error: `Invalid key ID: ${key}` };
          }
          if (!validKeyIds.has(kid)) {
            continue;
          }
          if (typeof v !== "string" || !hexRegex.test(v)) {
            return { ok: false, error: `Invalid hex color for key ${key}: ${String(v)}` };
          }
          updates[kid] = v.toUpperCase();
        }
        setCustomMap((prev) => ({ ...prev, ...updates }));
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : "Invalid JSON" };
      }
    },
    [validKeyIds]
  );

  const selectColor = useCallback((value: string) => {
    const clean = value.toUpperCase();
    setBrushColor(clean);
    setRecent((r) => [clean, ...r.filter((c) => c !== clean)].slice(0, 8));
  }, []);

  const paintKeyOrDef = useCallback(
    (key: KeyDefinition) => {
      if (mode !== "custom") return;
      setSelected(key.id);
      if (tool === "eyedropper") {
        selectColor(customMap[key.id] ?? "#000000");
        return;
      }
      if (tool === "fill") {
        paintAllVisible(brushColor);
        return;
      }
      if (tool === "row") {
        paintRow(key.row, brushColor);
        return;
      }
      if (tool === "column") {
        const targetCol = Math.floor(key.x);
        const batch: Record<number, string> = {};
        for (const k of activeKeys) {
          if (Math.floor(k.x) === targetCol) batch[k.id] = brushColor;
        }
        applyCustomBatch(batch);
        return;
      }
      const nextColor = tool === "eraser" ? "#000000" : brushColor;
      paintKey(key.id, nextColor);
    },
    [mode, tool, customMap, brushColor, selectColor, paintAllVisible, paintRow, activeKeys, applyCustomBatch, paintKey]
  );

  const applyTemplate = useCallback(
    (name: string) => {
      const mapped = templateMap(
        name,
        brushColor,
        activeKeys.map((k) => ({
          id: k.id,
          label: k.label,
          x: k.x,
          row: k.row,
          width: k.width,
          height: k.height ?? 1,
          zoneIndex: k.zoneIndex,
        }))
      );
      applyCustomBatch(mapped);
      setSyncMessage(`${name} applied.`);
    },
    [brushColor, activeKeys, applyCustomBatch]
  );

  const auraMode: AuraMode =
    mode === "visualizer"
      ? "audio"
      : mode === "banner"
        ? "text"
        : mode === "effects"
          ? "custom"
          : mode === "audio" || mode === "text" || mode === "keybloom" || mode === "ambilight"
            ? mode
            : "custom";

  const setAuraMode = useCallback((next: AuraMode | StudioMode) => {
    if (next === "audio") setMode("visualizer");
    else if (next === "text") setMode("banner");
    else setMode(next);
  }, []);

  const auraParameters: AuraParameters = useMemo(
    () => ({
      zone:
        keybloom.zoneMode === "5_zones"
          ? "5"
          : keybloom.zoneMode === "7_zones"
            ? "7"
            : keybloom.zoneMode === "2d_grid"
              ? "grid"
              : "21",
      brightnessFactor: keybloom.brightnessFactor,
      saturation: keybloom.saturationFactor,
      threshold: keybloom.colorChangeThreshold,
      debounce: keybloom.debounceDurationMs,
      transition:
        keybloom.speedPreset === "instant"
          ? "Instant"
          : keybloom.speedPreset === "fast"
            ? "Fast"
            : keybloom.speedPreset === "cinematic"
              ? "Cinematic"
              : "Smooth",
      subMode: ambilight.subMode === "ambient" ? "ambient" : "gamer",
      vibrance: ambilight.vibrance,
      gamma: ambilight.gamma,
      floor: ambilight.minBright,
      smoothness: ambilight.smoothFactor,
      fps: ambilight.fps,
      beat: ambilight.audioPump,
      effect:
        visualizer.effect === "v-beat"
          ? "wave"
          : visualizer.effect === "pulse-all"
            ? "pulse"
            : "bars",
      theme:
        visualizer.theme === "neon"
          ? "Neon Cyber"
          : visualizer.theme === "fire"
            ? "Fire / Lava"
            : visualizer.theme === "ice"
              ? "Ice Blue"
              : visualizer.theme === "custom"
                ? "Custom Gradient"
                : "DJ Spectrum",
      bass: visualizer.sensitivity,
      decay: visualizer.decay,
      peaks: visualizer.peakCaps,
      text: banner.text,
      textStyle: banner.style,
      colorMode:
        banner.colorMode === "solid"
          ? "Solid Color"
          : banner.colorMode === "gradient"
            ? "Dual Gradient"
            : "Rainbow Wave",
      colorA: auraMode === "text" ? banner.color1 : visualizer.customColor1,
      colorB: auraMode === "text" ? banner.color2 : visualizer.customColor2,
      speed: banner.speed,
      spacing: banner.spacing,
    }),
    [keybloom, ambilight, visualizer, banner, auraMode]
  );

  const updateAuraParam = useCallback(
    <K extends keyof AuraParameters>(key: K, rawVal: AuraParameters[K]) => {
      if (key === "zone") {
        const v = String(rawVal);
        setKeybloom((p) => ({
          ...p,
          zoneMode: v === "5" ? "5_zones" : v === "7" ? "7_zones" : v === "grid" ? "2d_grid" : "21_columns",
        }));
      } else if (key === "brightnessFactor") {
        setKeybloom((p) => ({ ...p, brightnessFactor: Number(rawVal) }));
      } else if (key === "saturation") {
        setKeybloom((p) => ({ ...p, saturationFactor: Number(rawVal) }));
      } else if (key === "threshold") {
        setKeybloom((p) => ({ ...p, colorChangeThreshold: Number(rawVal) }));
      } else if (key === "debounce") {
        setKeybloom((p) => ({ ...p, debounceDurationMs: Number(rawVal) }));
      } else if (key === "transition") {
        const low = String(rawVal).toLowerCase();
        const preset =
          low === "instant" || low === "fast" || low === "cinematic" ? low : "smooth";
        setKeybloom((p) => ({ ...p, speedPreset: preset }));
      } else if (key === "subMode") {
        setAmbilight((p) => ({
          ...p,
          subMode: String(rawVal) === "ambient" ? "ambient" : "gamer-music",
        }));
      } else if (key === "vibrance") {
        setAmbilight((p) => ({ ...p, vibrance: Number(rawVal) }));
      } else if (key === "gamma") {
        setAmbilight((p) => ({ ...p, gamma: Number(rawVal) }));
      } else if (key === "floor") {
        setAmbilight((p) => ({ ...p, minBright: Number(rawVal) }));
      } else if (key === "smoothness") {
        setAmbilight((p) => ({ ...p, smoothFactor: Number(rawVal) }));
      } else if (key === "fps") {
        setAmbilight((p) => ({ ...p, fps: Number(rawVal) }));
      } else if (key === "beat") {
        setAmbilight((p) => ({ ...p, audioPump: Boolean(rawVal) }));
      } else if (key === "effect") {
        const e = String(rawVal);
        setVisualizer((p) => ({
          ...p,
          effect: e === "wave" ? "v-beat" : e === "pulse" ? "pulse-all" : "beat-bars",
        }));
      } else if (key === "theme") {
        const t = String(rawVal);
        const mapped =
          t === "Neon Cyber"
            ? "neon"
            : t === "Fire / Lava"
              ? "fire"
              : t === "Ice Blue"
                ? "ice"
                : t === "Custom Gradient"
                  ? "custom"
                  : "dj";
        setVisualizer((p) => ({ ...p, theme: mapped }));
      } else if (key === "bass") {
        setVisualizer((p) => ({ ...p, sensitivity: Number(rawVal) }));
      } else if (key === "decay") {
        setVisualizer((p) => ({ ...p, decay: Number(rawVal) }));
      } else if (key === "peaks") {
        setVisualizer((p) => ({ ...p, peakCaps: Boolean(rawVal) }));
      } else if (key === "text") {
        setBanner((p) => ({ ...p, text: bannerText(String(rawVal)) }));
      } else if (key === "textStyle") {
        setBanner((p) => ({ ...p, style: String(rawVal) === "giant" ? "giant" : "scroll" }));
      } else if (key === "colorMode") {
        const cm = String(rawVal);
        setBanner((p) => ({
          ...p,
          colorMode: cm === "Solid Color" ? "solid" : cm === "Dual Gradient" ? "gradient" : "rainbow",
        }));
      } else if (key === "colorA") {
        const hex = String(rawVal);
        setVisualizer((p) => ({ ...p, customColor1: hex }));
        setBanner((p) => ({ ...p, color1: hex }));
      } else if (key === "colorB") {
        const hex = String(rawVal);
        setVisualizer((p) => ({ ...p, customColor2: hex }));
        setBanner((p) => ({ ...p, color2: hex }));
      } else if (key === "speed") {
        setBanner((p) => ({ ...p, speed: Number(rawVal) }));
      } else if (key === "spacing") {
        setBanner((p) => ({ ...p, spacing: Number(rawVal) }));
      }
    },
    []
  );

  const setLaptopCapability = useCallback(
    async (override: LaptopCapabilityOverride) => {
      const res = await setLaptopCapabilityOverride(bridgeUrl, override);
      if (res.ok && res.status) {
        setBridgeStatus((prev) => ({ ...prev, ...res.status }));
        pushLog(
          "ack",
          "Laptop",
          `Backlight capability override set to ${override} (effective=${res.status.laptopCapability ?? "unknown"})`
        );
      } else {
        pushLog("error", "Laptop", res.error ?? "Failed to update backlight capability");
      }
      return res;
    },
    [bridgeUrl, pushLog]
  );

  return {
    mode,
    setMode,
    auraMode,
    setAuraMode,
    parameters: auraParameters,
    update: updateAuraParam,
    frames,
    brightness,
    setBrightness,
    saturation,
    setSaturation,
    paused,
    setPaused,
    activeProfile,
    profile: activeProfile,
    profiles,
    profileNames: Object.keys(profiles),
    switchProfile,
    saveCurrentProfile,
    save: () => saveCurrentProfile(),
    deleteProfile,
    keybloom,
    setKeybloom,
    keyBloomLighting,
    setKeyBloomLighting,
    laptopLighting,
    lightingOutput,
    ambilight,
    setAmbilight,
    visualizer,
    setVisualizer,
    banner,
    setBanner,
    rgbEffect,
    setRgbEffect,
    customMap,
    colors: customMap,
    setColors: setCustomMap,
    paint: paintKeyOrDef,
    paintKey,
    paintAllVisible,
    applyCustomBatch,
    paintRow,
    paintCol,
    importCustomJson,
    applyTemplate,
    brushColor,
    selectColor,
    tool,
    setTool,
    recent,
    selected,
    selectedKeyIds,
    toggleSelectKey,
    selectAllKeys,
    selectZoneKeys,
    clearSelection,
    paintSelectedKeys,
    applyGradientSelected,
    copiedColors,
    copySelectedColors,
    pasteCopiedColors,
    triggerKeyPulse,
    get previewFrame() { return frames.get(); },
    get zoneStrip() { return zoneStrip.current; },
    bridgeUrl,
    setBridgeUrl,
    liveSync,
    live: liveSync,
    setLiveSync: toggleLiveSync,
    setLive: toggleLiveSync,
    bridgeStatus,
    status: (bridgeStatus.reachable
      ? "connected"
      : liveSync
        ? "connecting"
        : "simulation") as "simulation" | "connecting" | "connected",
    sending,
    startingBridge,
    bridgeLayout,
    detectedDevices,
    connectWebHid,
    keyboardModel,
    detectedExternal,
    activeKeys,
    validationReport,
    customLayoutKeys,
    saveCustomLayout,
    repairLayout,
    selectedDevice,
    setSelectedDevice,
    settings,
    setSettings,
    logs,
    pushLog,
    syncMessage,
    message: syncMessage,
    setMessage: setSyncMessage,
    mapping,
    setMapping,
    pushToHardware,
    apply: () => pushToHardware(true),
    resetHardware,
    reset: resetHardware,
    startOrReconnectBridge,
    refreshBridgeStatus,
    laptopCapability: (bridgeStatus.laptopCapability ?? "unknown") as LaptopCapability,
    autoLaptopCapability: (bridgeStatus.autoLaptopCapability ?? "unknown") as LaptopCapability,
    laptopCapabilityOverride: (bridgeStatus.laptopCapabilityOverride ?? "auto") as LaptopCapabilityOverride,
    whiteBacklightLevels: bridgeStatus.whiteBacklightLevels ?? 0,
    laptopBacklightReason: bridgeStatus.laptopBacklightReason,
    isLaptopWhiteBacklit: bridgeStatus.laptopCapability === "white-backlit",
    setLaptopCapability,
    scaleColor,
    adapterKind: settings.preferredAdapter as AdapterKind,
  };
}
