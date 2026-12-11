import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AudioLines,
  Brush,
  ChevronRight,
  CircleHelp,
  Cpu,
  Keyboard,
  Monitor,
  Moon,
  Palette,
  Radio,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  Usb,
  X,
} from "lucide-react";
import { BridgeSettings, ResetDialog } from "@/components/studio/BridgeSettings";
import { CalibrationDialog } from "@/components/studio/CalibrationDialog";
import { KeyboardPreview } from "@/components/studio/KeyboardPreview";
import { ModePanel } from "@/components/studio/ModePanels";
import { StartupSplash } from "@/components/studio/StartupSplash";
import { WebControllerDrawer } from "@/components/studio/WebControllerDrawer";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useKeyboardController } from "@/hooks/useKeyboardController";
import { useScrollChoreography } from "@/hooks/useScrollChoreography";
import { useTheme } from "@/hooks/useTheme";
import type { Mode } from "@/lib/effects";
import { KEYBOARD_PROFILES, TOTAL_CHANNELS } from "@/lib/keyboardLayout";
import type { DevicePreference } from "@/lib/hardwareBridge";
import { modeForView, parseView, viewForMode, type ViewName } from "@/lib/views";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { view?: ViewName } => {
    const view = parseView(search["view"]);
    return view ? { view } : {};
  },
  component: Index,
  head: () => ({
    meta: [
      { title: "AuraSync Hub — Universal RGB Keyboard Studio" },
      {
        name: "description",
        content:
          "AuraSync Hub controls multi-keyboard per-key RGB and laptop backlighting with KeyBloom, screen ambilight, audio effects, LED text, and per-key painter.",
      },
      { property: "og:title", content: "AuraSync Hub — Universal RGB Keyboard Studio" },
      {
        property: "og:description",
        content:
          "A day-and-night keyboard studio for screen-sync, music-reactive lighting, dual keyboard sync, and custom per-key RGB.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
});

const MODES = [
  {
    id: "keybloom" as Mode,
    name: "KeyBloom Sync",
    subtitle: "HSV screen ambilight",
    icon: Sparkles,
  },
  {
    id: "ambilight" as Mode,
    name: "Screen Ambilight",
    subtitle: "Spatial + beat sync",
    icon: Monitor,
  },
  { id: "audio" as Mode, name: "Audio Visualizer", subtitle: "Music reactive", icon: AudioLines },
  { id: "text" as Mode, name: "Text Banner", subtitle: "LED marquee", icon: Type },
  { id: "custom" as Mode, name: "Custom Per-Key", subtitle: "Key painter", icon: Brush },
];

function Index() {
  const c = useKeyboardController();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [controllerOpen, setControllerOpen] = useState(false);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const active = MODES.find((m) => m.id === c.auraMode) ?? MODES[0];
  const shell = useRef<HTMLDivElement>(null);
  const { theme, toggle: toggleTheme } = useTheme();
  useScrollChoreography(shell, c.auraMode);

  const { view } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { auraMode, setAuraMode } = c;
  const lastView = useRef<ViewName | null | undefined>(null);
  const lastMode = useRef(auraMode);

  useEffect(() => {
    const viewChanged = lastView.current !== view;
    const modeChanged = lastMode.current !== auraMode;
    lastView.current = view;
    lastMode.current = auraMode;
    if (viewChanged) {
      if (view && modeForView(view) !== auraMode) setAuraMode(modeForView(view));
    } else if (modeChanged && view !== viewForMode(auraMode)) {
      void navigate({ to: ".", search: { view: viewForMode(auraMode) }, replace: true });
    }
  }, [view, auraMode, setAuraMode, navigate]);

  const activeProfileMeta = KEYBOARD_PROFILES[c.keyboardModel];
  const headerDeviceName =
    c.selectedDevice === "all"
      ? "Dual Sync (All)"
      : activeProfileMeta?.name ?? "External Keyboard";
  const usbBadge =
    c.bridgeStatus.vid && c.bridgeStatus.pid
      ? `USB HID ${c.bridgeStatus.vid}:${c.bridgeStatus.pid}`
      : "USB HID 0x320F:0x5055";
  const laptopTag =
    c.laptopCapability === "white-backlit"
      ? "White Backlit"
      : c.laptopCapability === "rgb"
        ? "Laptop 4-Zone RGB"
        : null;

  return (
    <TooltipProvider delayDuration={200}>
      <StartupSplash />
      <div className="studio-shell" ref={shell}>
        <header className="studio-header">
          <div className="brand">
            <span className="brand-badge" aria-hidden="true">
              <img src="/aurasync-mark.png" alt="" />
            </span>
            <div className="wordmark" aria-label="AuraSync Hub">
              Aura<span>Sync Hub</span>
            </div>
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                className="connection h-auto"
                onClick={() => setSettingsOpen(true)}
                aria-label="Connection settings"
              >
                <span className={`status-dot ${c.status === "connected" ? "connected" : ""}`} />
                <span className="device">{headerDeviceName}</span>
                <span className="usb-id">• {usbBadge}</span>
                <span className="state">
                  {c.status === "connected"
                    ? c.bridgeStatus.hardwareConfirmed
                      ? "Hardware synced"
                      : "Bridge connected"
                    : c.status === "connecting"
                      ? "Connecting"
                      : "Simulation"}
                </span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Bridge, hardware & laptop capability settings</TooltipContent>
          </Tooltip>

          <div className="header-actions">
            <div className="header-profile">
              <LayersIcon />
              <Select value={c.profile} onValueChange={c.switchProfile}>
                <SelectTrigger aria-label="Active profile" className="text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {c.profileNames.map((profile) => (
                    <SelectItem key={profile} value={profile}>
                      {profile}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  className="h-9 gap-2 px-3 text-[10px]"
                  aria-label="Web Controller"
                  onClick={() => setControllerOpen(true)}
                >
                  <Activity className="size-3.5" />
                  <span className="bridge-label">Controller</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Start, monitor, pause/resume &amp; reset local HID bridge</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  className="h-9 gap-2 px-3 text-[10px]"
                  aria-label="Color Calibration"
                  onClick={() => setCalibrationOpen(true)}
                >
                  <Palette className="size-3.5" />
                  <span className="bridge-label">Calibrate</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>White-balance wheel & vivid color calibration</TooltipContent>
            </Tooltip>

            <Button
              variant="outline"
              className="h-9 border-warning/30 text-[10px] text-warning hover:bg-warning/10 hover:text-warning"
              aria-label="Reset Keyboard"
              onClick={() => setResetOpen(true)}
            >
              <RotateCcw className="size-3.5" />
              <span className="reset-label">Reset Keyboard</span>
            </Button>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  className="h-9 gap-2 px-3 text-[10px]"
                  aria-label="Settings / Bridge URL"
                  onClick={() => setSettingsOpen(true)}
                >
                  <Settings2 className="size-3.5" />
                  <span className="bridge-label">Bridge</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Settings / Bridge URL & Devices</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-9"
                  role="switch"
                  aria-checked={theme === "day"}
                  aria-label="Day theme"
                  onClick={toggleTheme}
                >
                  {theme === "day" ? <Sun className="size-4" /> : <Moon className="size-4" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {theme === "day" ? "Switch to Night theme" : "Switch to Day theme"}
              </TooltipContent>
            </Tooltip>
          </div>
        </header>

        <div className="studio-body">
          <aside className="mode-sidebar">
            <div className="section-label sidebar-label">LIGHTING MODES</div>
            <nav className="mode-nav" aria-label="Lighting modes">
              {MODES.map((m) => (
                <Tooltip key={m.id}>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      className={`mode-nav-item ${auraMode === m.id ? "active" : ""}`}
                      aria-label={m.name}
                      aria-current={auraMode === m.id ? "page" : undefined}
                      asChild
                    >
                      <Link to="/" search={{ view: viewForMode(m.id) }}>
                        <m.icon className="nav-icon" />
                        <span className="nav-copy">
                          <span className="nav-title">{m.name}</span>
                          <span className="nav-subtitle">{m.subtitle}</span>
                        </span>
                        {auraMode === m.id && (
                          <ChevronRight className="ml-auto hidden size-3 min-[901px]:block" />
                        )}
                      </Link>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right">{m.name}</TooltipContent>
                </Tooltip>
              ))}
            </nav>

            <div className="sidebar-device">
              <div className="device-mini">
                <Keyboard className="size-6 text-muted-foreground" />
                <div>
                  <p>{activeProfileMeta?.name ?? "98% EVision RGB"}</p>
                  <small>
                    {c.activeKeys.length} keys · {c.bridgeStatus.transport ?? "USB"}
                    {c.bridgeStatus.battery !== null && c.bridgeStatus.battery !== undefined
                      ? ` · ${c.bridgeStatus.battery}%`
                      : ""}
                  </small>
                </div>
              </div>

              <div className="mt-3">
                <Select
                  value={c.selectedDevice}
                  onValueChange={(v) => c.setSelectedDevice(v as DevicePreference)}
                >
                  <SelectTrigger aria-label="Target keyboard" className="h-7 text-[10px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Auto Priority</SelectItem>
                    <SelectItem value="all">Sync All Keyboards</SelectItem>
                    <SelectItem value="evision_98">98% EVision RGB</SelectItem>
                    <SelectItem value="trimode_75">75% Tri-Mode RGB</SelectItem>
                    <SelectItem value="lenovo_loq">Lenovo LOQ (Laptop)</SelectItem>
                    <SelectItem value="generic_60">Compact 60% ANSI</SelectItem>
                    <SelectItem value="generic_65">Compact 65% ANSI</SelectItem>
                    <SelectItem value="generic_tkl">TKL 80%</SelectItem>
                    <SelectItem value="generic_96">Compact 96%</SelectItem>
                    <SelectItem value="generic_100">Full-Size 100%</SelectItem>
                    <SelectItem value="split_ergo">Split Ergonomic</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="mt-3 flex items-center gap-2 font-mono text-[9px] text-muted-foreground">
                <Cpu className="size-3 shrink-0" />
                {laptopTag ? laptopTag.toUpperCase() : c.mapping ? "BRIDGE MAPPED" : "BRIDGE READY"}
              </div>
            </div>
          </aside>

          <main className="workspace">
            <div className="workspace-heading">
              <div>
                <h1>{active?.name}</h1>
                <p>
                  {active?.subtitle}
                  {auraMode === "keybloom" ? " · Screen-to-keyboard color engine" : ""}
                </p>
              </div>
              <div className="preview-state">
                {c.paused ? <span className="status-dot" /> : <Radio className="size-3" />}
                {c.paused ? "PREVIEW PAUSED" : "PREVIEW ACTIVE"}
              </div>
            </div>

            <KeyboardPreview controller={c} />
            <ModePanel controller={c} />

            {c.message && (
              <div className="notice" role="status">
                <CircleHelp className="size-4 shrink-0 text-primary" />
                <p>{c.message}</p>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 shrink-0"
                  aria-label="Dismiss notification"
                  onClick={() => c.setMessage("")}
                >
                  <X className="size-3" />
                </Button>
              </div>
            )}

            <footer className="studio-footer">
              <span className="footer-status">
                <span className={`status-dot ${c.status === "connected" ? "connected" : ""}`} />
                {c.status === "connected" ? "BRIDGE CONNECTED" : "SIMULATION MODE"}
                <span className="mx-1 text-border">/</span>{" "}
                {c.paused ? "SYNC PAUSED" : "ENGINE READY"}
              </span>
              <span className="flex items-center gap-2">
                <Usb className="size-3" />
                {(activeProfileMeta?.name ?? "98% EVISION RGB").toUpperCase()}{" "}
                <span className="text-border">•</span> {c.bridgeLayout?.ledCount ?? TOTAL_CHANNELS}{" "}
                CHANNELS <span className="text-border">•</span> AURASYNC HUB
              </span>
            </footer>
          </main>
        </div>

        <BridgeSettings
          controller={c}
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          onOpenCalibration={() => {
            setSettingsOpen(false);
            setCalibrationOpen(true);
          }}
        />
        <CalibrationDialog
          key={c.bridgeUrl}
          controller={c}
          open={calibrationOpen}
          onOpenChange={setCalibrationOpen}
        />
        <WebControllerDrawer
          controller={c}
          open={controllerOpen}
          onOpenChange={setControllerOpen}
        />
        <ResetDialog controller={c} open={resetOpen} onOpenChange={setResetOpen} />
      </div>
    </TooltipProvider>
  );
}

function LayersIcon() {
  return <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" />;
}
