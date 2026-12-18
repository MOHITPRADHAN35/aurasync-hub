import { useEffect, useRef, useState } from "react";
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
  testCalibrationOnBridge,
  type CalibrationPatch,
  type CalibrationTarget,
  type LoqCalibration,
} from "@/lib/hardwareBridge";
import type { KeyboardController } from "./KeyboardPreview";

const DEFAULT_LOQ_CAL: LoqCalibration = {
  rGain: 0.92,
  gGain: 0.88,
  bGain: 1.0,
  gamma: 1.4,
  saturation: 1.2,
};

const DEFAULT_EXT_CAL: LoqCalibration = {
  rGain: 1.0,
  gGain: 0.96,
  bGain: 1.0,
  gamma: 1.35,
  saturation: 1.35,
};

const defaultCalibration = { loq: DEFAULT_LOQ_CAL, external: DEFAULT_EXT_CAL };
const readCalibration = { loq: getLoqCalibration, external: getExternalCalibration };
const writeCalibration = { loq: setLoqCalibration, external: setExternalCalibration };
const defaultStatus = { loq: "", external: "" };

function calibrationQueue(saved: LoqCalibration) {
  return {
    saved,
    pending: null as CalibrationPatch | null,
    running: null as Promise<void> | null,
    revision: 0,
  };
}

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
    c.keyboardModel === "lenovo_loq" ? "loq" : "external",
  );
  const [profiles, setProfiles] = useState(defaultCalibration);
  const [status, setStatus] = useState(defaultStatus);
  const [testing, setTesting] = useState(false);
  const wasOpenRef = useRef(false);
  const queues = useRef({
    loq: calibrationQueue(DEFAULT_LOQ_CAL),
    external: calibrationQueue(DEFAULT_EXT_CAL),
  });

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setTarget(c.keyboardModel === "lenovo_loq" ? "loq" : "external");
      setStatus(defaultStatus);
    }
    wasOpenRef.current = open;
  }, [open, c.keyboardModel]);

  useEffect(() => {
    if (!open || !c.bridgeStatus.reachable) return;
    let cancelled = false;
    for (const key of ["loq", "external"] as const) {
      const queue = queues.current[key];
      const revision = queue.revision;
      if (queue.running) continue;
      void readCalibration[key](c.bridgeUrl).then((result) => {
        if (cancelled || revision !== queue.revision || !result.calibration) return;
        const calibration = result.calibration;
        queue.saved = calibration;
        setProfiles((previous) => ({ ...previous, [key]: calibration }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [open, c.bridgeStatus.reachable, c.bridgeUrl]);

  const activeCal = profiles[target];
  const whiteOnly = target === "loq" && c.isLaptopWhiteBacklit;
  const presets = target === "loq" ? LOQ_PRESET_LABELS : EXT_PRESET_LABELS;

  async function saveQueuedEdits(key: CalibrationTarget) {
    const queue = queues.current[key];
    while (queue.pending) {
      const patch = queue.pending;
      queue.pending = null;
      const result = await writeCalibration[key](c.bridgeUrl, patch);
      if (result.calibration) queue.saved = result.calibration;
      if (!queue.pending) {
        setProfiles((previous) => ({ ...previous, [key]: queue.saved }));
        setStatus((previous) => ({
          ...previous,
          [key]: result.ok
            ? "Calibration saved."
            : (result.error ?? "Calibration could not be saved."),
        }));
      }
    }
  }

  function applyPatch(patch: CalibrationPatch) {
    const queue = queues.current[target];
    queue.revision += 1;
    queue.pending = patch.preset ? patch : { ...queue.pending, ...patch };
    if (!patch.preset) {
      setProfiles((previous) => ({
        ...previous,
        [target]: { ...previous[target], ...patch },
      }));
    }
    if (!queue.running) {
      queue.running = saveQueuedEdits(target).finally(() => {
        queue.running = null;
      });
    }
  }

  async function testColor(color: string, label = color) {
    const targetLabel = target === "loq" ? "Lenovo LOQ" : "external keyboard";
    const deviceModel =
      target === "loq"
        ? "lenovo_loq"
        : c.detectedExternal ?? "auto";
    setTesting(true);
    try {
      await queues.current[target].running;
      const result = await testCalibrationOnBridge(c.bridgeUrl, {
        target,
        deviceModel,
        color,
        brightness: c.brightness,
      });
      setStatus((previous) => ({
        ...previous,
        [target]: result.ok
          ? "Sent " + label + " test to " + targetLabel + "."
          : "Test failed: " + (result.error ?? "Bridge offline"),
      }));
    } finally {
      setTesting(false);
    }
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
              onClick={() => setTarget("loq")}
            >
              <Laptop className="size-3.5" />
              Lenovo LOQ (Laptop)
            </Button>
            <Button
              type="button"
              variant={target === "external" ? "default" : "outline"}
              size="sm"
              className="gap-1.5 text-xs"
              onClick={() => setTarget("external")}
            >
              <Usb className="size-3.5" />
              External Keyboard (USB / 2.4G / BT)
            </Button>
          </div>
          {!whiteOnly && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-[11px]"
              disabled={testing}
              onClick={() => void testColor("#FFFFFF", "White")}
            >
              <Radio className="size-3.5 text-primary" />
              Preview white for 8 seconds
            </Button>
          )}
        </div>

        {whiteOnly && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
            <Sun className="size-4 shrink-0 text-primary" />
            <span>
              Laptop is currently in <strong className="text-foreground">White Backlit</strong>{" "}
              mode. Screen Sync adjusts brightness using the available backlight levels.
            </span>
          </div>
        )}

        {!whiteOnly && (
          <div className="space-y-4">
            {target === "loq" && (
              <p className="text-xs text-muted-foreground">
                If white looks yellow, start the white test and lower red and green together.
                Leave blue at 1.00. Adjustments save automatically for this laptop.
              </p>
            )}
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
              onTestWhite={() => {
                if (!testing) void testColor("#FFFFFF", "White");
              }}
            />

            <div className="space-y-2 rounded-xl border border-border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-foreground">
                  Test colors for 8 seconds
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-[11px]"
                  disabled={testing}
                  onClick={() => void testColor("spectrum", "spectrum")}
                >
                  All Colors Spectrum
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CALIBRATION_TEST_SWATCHES.map((sw) => (
                  <button
                    key={sw.hex}
                    type="button"
                    disabled={testing}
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
                max={2.8}
                step={0.05}
                digits={2}
                onChange={(gamma) => applyPatch({ gamma })}
              />
              <RangeControl
                label="Chroma / Vividness"
                value={activeCal.saturation}
                min={0.5}
                max={2.0}
                step={0.05}
                digits={2}
                unit="×"
                onChange={(saturation) => applyPatch({ saturation })}
              />
            </div>

            {status[target] && (
              <p className="font-mono text-[11px] text-primary" role="status">
                {status[target]}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
