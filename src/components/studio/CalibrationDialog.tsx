import { useCallback, useEffect, useRef, useState } from "react";
import { Laptop, Radio, Sun, Usb } from "lucide-react";
import { LoqColorWheel } from "@/components/LoqColorWheel";
import { RangeControl } from "@/components/studio/controls";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getExternalCalibration,
  getLoqCalibration,
  setExternalCalibration,
  setLoqCalibration,
  type CalibrationTarget,
  type LoqCalibration,
} from "@/lib/hardwareBridge";
import type { KeyboardController } from "./KeyboardPreview";

const DEFAULT_LOQ_CAL: LoqCalibration = {
  rGain: 0.92,
  gGain: 0.88,
  bGain: 1.0,
  gamma: 1.65,
  saturation: 1.18,
};

const DEFAULT_EXT_CAL: LoqCalibration = {
  rGain: 1.0,
  gGain: 1.0,
  bGain: 1.0,
  gamma: 1.75,
  saturation: 1.45,
};

const LOQ_PRESET_LABELS = [
  { key: "balanced", label: "Balanced White" },
  { key: "cool", label: "Cool White" },
  { key: "deep_purple_blue", label: "Deep Purple & Blue" },
  { key: "warm", label: "Warm White" },
  { key: "vivid", label: "Vivid Pop" },
  { key: "raw", label: "Raw Uncalibrated" },
];

const EXT_PRESET_LABELS = [
  { key: "vivid", label: "Vivid Mode" },
  { key: "deep_purple_blue", label: "Deep Purple & Blue" },
  { key: "ultra_neon", label: "Ultra Neon" },
  { key: "warm_balanced", label: "Warm Balanced" },
  { key: "raw", label: "Raw" },
];

const CALIBRATION_TEST_SWATCHES = [
  { label: "White", hex: "#FFFFFF" },
  { label: "Purple", hex: "#8B00FF" },
  { label: "Violet", hex: "#B040FF" },
  { label: "Blue", hex: "#0044FF" },
  { label: "Sky", hex: "#0099FF" },
  { label: "Cyan", hex: "#00E5FF" },
  { label: "Green", hex: "#00FF44" },
  { label: "Yellow", hex: "#FFD000" },
  { label: "Orange", hex: "#FF5500" },
  { label: "Red", hex: "#FF0000" },
  { label: "Magenta", hex: "#FF0099" },
] as const;

export function CalibrationDialog({
  controller: c,
  open,
  onOpenChange,
}: {
  controller: KeyboardController;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [target, setTarget] = useState<CalibrationTarget>(
    c.keyboardModel === "lenovo_loq" ? "loq" : "external"
  );
  const [loqCal, setLoqCal] = useState<LoqCalibration>(DEFAULT_LOQ_CAL);
  const [extCal, setExtCal] = useState<LoqCalibration>(DEFAULT_EXT_CAL);
  const [status, setStatus] = useState("");
  const wasOpenRef = useRef(false);
  const loqCalRef = useRef<LoqCalibration>(DEFAULT_LOQ_CAL);
  const extCalRef = useRef<LoqCalibration>(DEFAULT_EXT_CAL);
  const patchInFlightRef = useRef(false);
  const queuedPatchRef = useRef<{
    target: CalibrationTarget;
    patch: Partial<LoqCalibration> & { preset?: string };
  } | null>(null);

  loqCalRef.current = loqCal;
  extCalRef.current = extCal;

  const ensureTargetRouting = useCallback(
    (calibTarget: CalibrationTarget) => {
      const avail = c.bridgeStatus.availableDevices ?? [];
      if (calibTarget === "loq") {
        if (!avail.includes("lenovo_loq")) return;
        if (c.selectedDevice !== "lenovo_loq" && c.selectedDevice !== "all") {
          const hasExternal = avail.some((d) => d !== "lenovo_loq");
          c.setSelectedDevice(hasExternal ? "all" : "lenovo_loq");
        }
      } else {
        const hasExternal = avail.some((d) => d !== "lenovo_loq");
        if (hasExternal && c.selectedDevice === "lenovo_loq") {
          c.setSelectedDevice(avail.includes("lenovo_loq") ? "all" : "auto");
        }
      }
    },
    [c]
  );

  useEffect(() => {
    const opening = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) return;
    if (opening) {
      setTarget(c.keyboardModel === "lenovo_loq" ? "loq" : "external");
    }
    if (!c.bridgeStatus.reachable) return;
    void (async () => {
      const [loqRes, extRes] = await Promise.all([
        getLoqCalibration(c.bridgeUrl),
        getExternalCalibration(c.bridgeUrl),
      ]);
      if (loqRes.ok && loqRes.calibration) {
        loqCalRef.current = loqRes.calibration;
        setLoqCal(loqRes.calibration);
      }
      if (extRes.ok && extRes.calibration) {
        extCalRef.current = extRes.calibration;
        setExtCal(extRes.calibration);
      }
    })();
  }, [open, c.bridgeStatus.reachable, c.bridgeUrl, c.keyboardModel]);

  const activeCal = target === "loq" ? loqCal : extCal;
  const presets = target === "loq" ? LOQ_PRESET_LABELS : EXT_PRESET_LABELS;

  const flushPatch = useCallback(
    async (t: CalibrationTarget, patch: Partial<LoqCalibration> & { preset?: string }) => {
      if (patchInFlightRef.current) {
        queuedPatchRef.current = {
          target: t,
          patch:
            queuedPatchRef.current?.target === t && !patch.preset && !queuedPatchRef.current.patch.preset
              ? { ...queuedPatchRef.current.patch, ...patch }
              : patch,
        };
        return;
      }
      patchInFlightRef.current = true;
      try {
        if (t === "loq") {
          const res = await setLoqCalibration(c.bridgeUrl, patch);
          if (res.ok && res.calibration) {
            if (!queuedPatchRef.current) {
              loqCalRef.current = res.calibration;
              setLoqCal(res.calibration);
            }
            setStatus("Lenovo LOQ calibration saved & applied.");
          } else {
            setStatus(res.error ?? "Updated locally (bridge offline).");
          }
        } else {
          const res = await setExternalCalibration(c.bridgeUrl, patch);
          if (res.ok && res.calibration) {
            if (!queuedPatchRef.current) {
              extCalRef.current = res.calibration;
              setExtCal(res.calibration);
            }
            setStatus("External keyboard vivid calibration saved & applied.");
          } else {
            setStatus(res.error ?? "Updated locally (bridge offline).");
          }
        }
      } finally {
        patchInFlightRef.current = false;
        const queued = queuedPatchRef.current;
        queuedPatchRef.current = null;
        if (queued) {
          void flushPatch(queued.target, queued.patch);
        }
      }
    },
    [c.bridgeUrl]
  );

  function applyPatch(patch: Partial<LoqCalibration> & { preset?: string }) {
    let payload: Partial<LoqCalibration> & { preset?: string } = patch;
    ensureTargetRouting(target);
    if (!patch.preset) {
      if (target === "loq") {
        const next = { ...loqCalRef.current, ...patch };
        loqCalRef.current = next;
        setLoqCal(next);
        payload = next;
      } else {
        const next = { ...extCalRef.current, ...patch };
        extCalRef.current = next;
        setExtCal(next);
        payload = next;
      }
    }
    void flushPatch(target, payload);
  }

  function resolveTestDevice() {
    if (target === "loq") {
      return c.selectedDevice === "all" ? "all" : "lenovo_loq";
    }
    return c.selectedDevice === "lenovo_loq" ? "auto" : c.selectedDevice;
  }

  async function testColor(hex: string, label = hex) {
    const devPref = resolveTestDevice();
    await c.testHardwareColor(hex, devPref);
    setStatus(
      `Sent ${label} (${hex}) test frame to ${target === "loq" ? "Lenovo LOQ" : "External Keyboard"}.`
    );
  }

  async function testSpectrum() {
    const devPref = resolveTestDevice();
    await c.testHardwareSpectrum(devPref);
    setStatus(
      `Sent Purple / Blue / Spectrum test pattern to ${target === "loq" ? "Lenovo LOQ" : "External Keyboard"}.`
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-[calc(100vw-32px)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <img
              src="/aurasync-icon.png"
              alt=""
              className="size-6 rounded-md border border-border object-contain"
            />
            Color & White-Balance Calibration
          </DialogTitle>
          <DialogDescription>
            Independent LED calibration stored on your local bridge for Lenovo LOQ laptop backlight
            and external keyboards.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <Button
              type="button"
              variant={target === "loq" ? "default" : "outline"}
              size="sm"
              className="gap-1.5 text-xs"
              onClick={() => {
                setTarget("loq");
                ensureTargetRouting("loq");
              }}
            >
              <Laptop className="size-3.5" />
              Lenovo LOQ (Laptop)
            </Button>
            <Button
              type="button"
              variant={target === "external" ? "default" : "outline"}
              size="sm"
              className="gap-1.5 text-xs"
              onClick={() => {
                setTarget("external");
                ensureTargetRouting("external");
              }}
            >
              <Usb className="size-3.5" />
              External Keyboard (USB / 2.4G / BT)
            </Button>
          </div>
          {!c.live && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-[11px]"
              onClick={() => void testColor("#FFFFFF", "White")}
            >
              <Radio className="size-3.5 text-primary" />
              Start Live White Test
            </Button>
          )}
        </div>

        {target === "loq" && c.isLaptopWhiteBacklit && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
            <Sun className="size-4 shrink-0 text-primary" />
            <span>
              Laptop is currently in <strong className="text-foreground">White Backlit</strong> mode;
              white luminance is driven directly. Switch to Force RGB in Bridge Settings to tune
              4-zone white balance.
            </span>
          </div>
        )}

        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <Button
                key={p.key}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-[11px]"
                onClick={() => applyPatch({ preset: p.key })}
              >
                {p.label}
              </Button>
            ))}
          </div>

          <LoqColorWheel
            calibration={activeCal}
            onChangeGains={(gains) => applyPatch(gains)}
            onTestWhite={() => void testColor("#FFFFFF", "White")}
          />

          <div className="space-y-2 rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-foreground">
                Live Test Color on Keyboard (Purple, Blue &amp; All)
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-[11px]"
                onClick={() => void testSpectrum()}
              >
                All Colors Spectrum
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CALIBRATION_TEST_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  onClick={() => void testColor(sw.hex, sw.label)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground transition-colors hover:border-primary/60"
                >
                  <span
                    className="h-3 w-3 rounded-full border border-white/25"
                    style={{ backgroundColor: sw.hex }}
                  />
                  {sw.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <RangeControl
              label="Contrast Gamma"
              value={activeCal.gamma}
              min={0.6}
              max={2.4}
              step={0.05}
              digits={2}
              onChange={(gamma) => applyPatch({ gamma })}
            />
            <RangeControl
              label="Chroma / Vividness"
              value={activeCal.saturation}
              min={0.6}
              max={2.0}
              step={0.05}
              digits={2}
              unit="×"
              onChange={(saturation) => applyPatch({ saturation })}
            />
          </div>

          {status && (
            <p className="font-mono text-[11px] text-primary" role="status">
              {status}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
