import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  resolveLightingTarget,
  type LightingTarget,
  type SwarmTransport,
} from "@/lib/hardwareBridge";
import { KEYBOARD_PROFILES } from "@/lib/keyboardLayout";
import type { KeyboardController } from "./KeyboardPreview";

export const TARGET_LABELS: Record<LightingTarget, string> = {
  all: "Sync all",
  lenovo_loq: "Laptop only",
  external: "External only",
};

const transportNames: Record<SwarmTransport, string> = {
  wired: "USB",
  "2.4g": "2.4 GHz",
  bluetooth: "Bluetooth",
  internal: "Internal",
  "internal-white": "White backlight",
};
const laptopModes = { "per-key": "Per-key RGB", zones: "4-zone RGB", white: "White only" };

export function TargetKeyboardSelect({
  controller: c,
  className,
}: {
  controller: KeyboardController;
  className?: string;
}) {
  const external = c.detectedExternal;
  const transport = external ? c.bridgeStatus.deviceTransports?.[external] : null;
  const profile = external ? KEYBOARD_PROFILES[external] : null;
  const bluetoothOnly = external === "trimode_75" && transport === "bluetooth";
  const fallback = c.bridgeStatus.reachable ? "not detected" : "bridge offline";

  return (
    <div className="space-y-1.5">
      <Select
        value={c.selectedDevice}
        onValueChange={(value) => c.setSelectedDevice(resolveLightingTarget(value))}
      >
        <SelectTrigger aria-label="Target keyboard" className={className}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.entries(TARGET_LABELS) as [LightingTarget, string][]).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="space-y-0.5 text-[11px] text-muted-foreground" aria-live="polite">
        {c.selectedDevice !== "lenovo_loq" && (
          <p>
            {profile ? (
              <>
                {external === "trimode_75" ? "Kreo Swarm" : "EVision"}
                {" · "}
                {profile.formFactor}
                {!bluetoothOnly && (profile.isZonedRgb ? ` · ${profile.zoneCount ?? 4}-zone RGB` : " · Per-key RGB")}
                {transport ? " · " + transportNames[transport] : ""}
              </>
            ) : (
              "External keyboard · " + fallback
            )}
          </p>
        )}
        {c.selectedDevice !== "lenovo_loq" && bluetoothOnly && (
          <p>Set the Kreo’s mode switch to USB and connect a data cable, or use its 2.4 GHz receiver.</p>
        )}
        {c.selectedDevice !== "external" && (
          <p>Laptop · {c.laptopLighting ? laptopModes[c.laptopLighting] : fallback}</p>
        )}
      </div>
    </div>
  );
}
