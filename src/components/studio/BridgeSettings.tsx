import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  FileUp,
  Laptop,
  Link2,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sliders,
  Usb,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { isWebHidAvailable } from "@/lib/hardwareAdapters";
import { KEYBOARD_PROFILES, type KeyboardModel } from "@/lib/keyboardLayout";
import {
  isValidLocalBridgeUrl,
  validateMapping,
  type DevicePreference,
  type LaptopCapabilityOverride,
} from "@/lib/hardwareBridge";
import type { KeyboardController } from "./KeyboardPreview";

export function BridgeSettings({
  controller: c,
  open,
  onOpenChange,
  onOpenCalibration,
}: {
  controller: KeyboardController;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenCalibration?: () => void;
}) {
  const [url, setUrl] = useState(c.bridgeUrl);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) setUrl(c.bridgeUrl);
  }, [open, c.bridgeUrl]);

  function save() {
    if (!isValidLocalBridgeUrl(url)) {
      setError("Enter a valid local HTTP bridge URL (127.0.0.1 or localhost, port 1024–65535).");
      return;
    }
    c.setBridgeUrl(url.replace(/\/+$/, ""));
    setError("");
    onOpenChange(false);
  }

  const available = new Set(c.bridgeStatus.availableDevices ?? []);
  const capLabel =
    c.laptopCapability === "white-backlit"
      ? `White Backlit Only${c.whiteBacklightLevels > 0 ? ` (${c.whiteBacklightLevels}-level)` : ""}`
      : c.laptopCapability === "rgb"
        ? "Full RGB (4-Zone / Spectrum)"
        : "Not detected";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-[calc(100vw-32px)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <img
              src="/aurasync-icon.png"
              alt=""
              className="size-6 rounded-md border border-border object-contain"
            />
            Bridge, Hardware & Laptop Backlight
          </DialogTitle>
          <DialogDescription>
            Local USB HID bridge ({c.bridgeStatus.vid ?? "0x320F"}:{c.bridgeStatus.pid ?? "0x5055"})
            {" · "}
            {c.bridgeStatus.hardwareConfirmed ? "Hardware ACK confirmed" : c.syncMessage}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div>
            <Label htmlFor="bridge-url">Bridge URL (loopback only)</Label>
            <div className="mt-1.5 flex items-center gap-2">
              <Link2 className="size-4 text-muted-foreground" />
              <Input
                id="bridge-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="font-mono text-xs"
              />
              <Button variant="outline" size="sm" onClick={() => void c.refreshBridgeStatus()}>
                Refresh
              </Button>
            </div>
          </div>

          <div className="toggle-row">
            <Label htmlFor="hardware-sync">Live Hardware Sync</Label>
            <Switch
              id="hardware-sync"
              checked={c.live}
              onCheckedChange={(value) => {
                if (isValidLocalBridgeUrl(url)) c.setBridgeUrl(url.replace(/\/+$/, ""));
                c.setLive(value);
              }}
            />
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <Label>Target Keyboard & Dual Sync</Label>
            <Select
              value={c.selectedDevice}
              onValueChange={(v) => c.setSelectedDevice(v as DevicePreference)}
            >
              <SelectTrigger className="text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">
                  Auto Priority (External → Laptop Backlight)
                </SelectItem>
                <SelectItem value="all">
                  Sync All Connected Keyboards (Dual Sync)
                </SelectItem>
                {(Object.keys(KEYBOARD_PROFILES) as KeyboardModel[]).map((id) => {
                  const prof = KEYBOARD_PROFILES[id];
                  const isAttached = available.has(id);
                  return (
                    <SelectItem key={id} value={id}>
                      {prof.name} ({prof.expectedKeyCount} keys)
                      {isAttached ? " — Attached" : ""}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2 rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Laptop className="size-4 text-primary" />
                <div>
                  <p className="text-xs font-medium">Laptop Backlight Capability</p>
                  <p className="text-[11px] text-muted-foreground">
                    Detected:{" "}
                    <span className="font-medium text-foreground">
                      {c.autoLaptopCapability === "white-backlit"
                        ? "White Backlit"
                        : c.autoLaptopCapability === "rgb"
                          ? "RGB"
                          : "Unknown"}
                    </span>
                    {" · "}Active:{" "}
                    <span className="font-medium text-primary">{capLabel}</span>
                  </p>
                </div>
              </div>
              {onOpenCalibration && (
                <Button variant="outline" size="sm" className="text-[11px]" onClick={onOpenCalibration}>
                  <Sliders className="mr-1.5 size-3.5" />
                  Calibrate Colors
                </Button>
              )}
            </div>
            {c.laptopBacklightReason && (
              <p className="text-[10px] text-muted-foreground">{c.laptopBacklightReason}</p>
            )}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {(
                [
                  { id: "auto", label: "Auto-Detect" },
                  { id: "rgb", label: "Force RGB" },
                  { id: "white-backlit", label: "Force White Backlit" },
                ] as { id: LaptopCapabilityOverride; label: string }[]
              ).map((opt) => (
                <Button
                  key={opt.id}
                  type="button"
                  size="sm"
                  variant={c.laptopCapabilityOverride === opt.id ? "default" : "outline"}
                  className="h-7 px-2.5 text-[10px]"
                  onClick={() => void c.setLaptopCapability(opt.id)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium">WebHID & Layout Diagnostics</p>
                <p className="text-[10px] text-muted-foreground">
                  {c.validationReport.summary}
                </p>
              </div>
              <div className="flex gap-1.5">
                {!c.validationReport.valid && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs"
                    onClick={() => c.repairLayout()}
                  >
                    Auto-Repair Layout
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  disabled={!isWebHidAvailable()}
                  onClick={() => void c.connectWebHid()}
                >
                  <Usb className="mr-1.5 size-3.5" />
                  Pair WebHID
                </Button>
              </div>
            </div>
            <div className="toggle-row">
              <Label htmlFor="diag-overlay">Show Per-Key Diagnostic Ring</Label>
              <Switch
                id="diag-overlay"
                checked={c.settings.diagnosticOverlay}
                onCheckedChange={(v) =>
                  c.setSettings((prev) => ({ ...prev, diagnosticOverlay: v }))
                }
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
            <div>
              <p className="text-xs font-medium">Channel mapping JSON</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {c.mapping ? "Verified channel mapping imported" : "Auto-mapped from profile"}
              </p>
            </div>
            <Button variant="outline" className="text-xs" onClick={() => file.current?.click()}>
              <FileUp />
              Import
            </Button>
          </div>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            className="hidden"
            aria-label="Import channel mapping"
            onChange={async (e) => {
              const selected = e.target.files?.[0];
              if (!selected) return;
              try {
                c.setMapping(validateMapping(JSON.parse(await selected.text())));
                setError("");
              } catch (err) {
                setError(err instanceof Error ? err.message : "Invalid channel mapping.");
              }
              e.target.value = "";
            }}
          />

          <div className="flex items-center justify-between rounded-md border border-border px-3 py-2 font-mono text-[10px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              {c.bridgeStatus.hardwareConfirmed ? (
                <CheckCircle2 className="size-3.5 text-primary" />
              ) : (
                <Cpu className="size-3.5" />
              )}
              OK: {c.bridgeStatus.writeSuccessCount ?? 0} · ERR: {c.bridgeStatus.writeErrorCount ?? 0}
            </span>
            <span>{c.bridgeStatus.transport ?? "offline"}</span>
          </div>

          <div className="flex gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-warning" />
            <span>
              Native screen capture, audio FFT, and Lenovo ITE/EnergyDrv control require the local
              bridge on 127.0.0.1.
            </span>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save}>Save settings</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ResetDialog({
  controller: c,
  open,
  onOpenChange,
}: {
  controller: KeyboardController;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-32px)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reset keyboard?</DialogTitle>
          <DialogDescription>
            Current colors and mode settings will return to their defaults.
            {c.live
              ? " A reset command will also be sent to the local bridge."
              : " No hardware command will be sent in simulation."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              void c.reset();
              onOpenChange(false);
            }}
          >
            <RotateCcw />
            Confirm reset
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
