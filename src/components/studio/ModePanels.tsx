import { useMemo, useRef } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  AudioLines,
  Brush,
  CheckSquare,
  ClipboardCopy,
  ClipboardPaste,
  Columns3,
  Eraser,
  Grid2X2,
  Grid3X3,
  Layers3,
  Maximize2,
  PaintBucket,
  Pipette,
  Rows3,
  Save,
  ScanLine,
  Sparkles,
  Square,
  Sun,
  Type,
  Waves,
  XSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { LIMITS } from "@/lib/effects";
import { KEYBLOOM_PRESETS, isReactiveKeyBloom, keyBloomOutputPreset } from "@/lib/keyBloomLighting";
import { exportKeymap, parseKeymap, toKeyDefinitions } from "@/lib/keyboard";
import { TOTAL_CHANNELS } from "@/lib/keyboardLayout";
import type { KeyboardController } from "./KeyboardPreview";
import { ColorPicker } from "./ColorPicker";
import { OptionTiles, RangeControl, Segments, ToggleControl } from "./controls";
import { SignalPreview } from "./KeyboardPreview";

export function ModePanel({ controller: c }: { controller: KeyboardController }) {
  const mode = c.auraMode;
  return (
    <section aria-label="Mode controls">
      <div className="control-heading">
        <h2>
          <ScanLine className="size-4 text-muted-foreground" />
          {mode === "custom"
            ? "Key painter"
            : mode === "text"
              ? "Marquee settings"
              : mode === "audio"
                ? "Visualizer settings"
                : "Sync settings"}
        </h2>
        <span>
          {mode === "custom"
            ? `${
                c.selectedKeyIds.size > 1
                  ? `${c.selectedKeyIds.size} KEYS SELECTED`
                  : c.selected === null
                    ? "NO KEY SELECTED"
                    : `KEY ${c.selected} SELECTED`
              }`
            : c.keyboardModel === "lenovo_loq" && c.isLaptopWhiteBacklit
              ? "WHITE BACKLIT MONOCHROME"
              : "REAL-TIME PREVIEW"}
        </span>
      </div>

      {c.keyboardModel === "lenovo_loq" && c.isLaptopWhiteBacklit && (
        <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
          <Sun className="size-4 shrink-0 text-primary" />
          <span>
            <strong className="text-foreground">Laptop White Backlit Mode:</strong> this laptop keyboard exposes{" "}
            {c.whiteBacklightLevels > 0 ? `${c.whiteBacklightLevels}-level ` : ""}monochrome white intensity rather than per-zone RGB. Color output automatically adapts to white luminance.
          </span>
        </div>
      )}

      <div className="controls-layout">
        <div>
          {mode === "keybloom" ? (
            <KeyBloom c={c} />
          ) : mode === "ambilight" ? (
            <Ambilight c={c} />
          ) : mode === "audio" ? (
            <Audio c={c} />
          ) : mode === "text" ? (
            <TextBanner c={c} />
          ) : (
            <Painter c={c} />
          )}
        </div>
        {mode === "custom" ? <PainterTemplates c={c} /> : <SignalPreview controller={c} />}
      </div>
    </section>
  );
}

const keyBloomGroups = new Map<string, typeof KEYBLOOM_PRESETS>();
for (const preset of KEYBLOOM_PRESETS) {
  const group = keyBloomGroups.get(preset.group) ?? [];
  group.push(preset);
  keyBloomGroups.set(preset.group, group);
}
const outputNames = { "per-key": "Per-key RGB", zones: "4-zone RGB", white: "White backlight" };

function KeyBloom({ c }: { c: KeyboardController }) {
  const lighting = c.keyBloomLighting;
  const active = keyBloomOutputPreset(lighting.preset, c.lightingOutput);
  const screen = lighting.preset === "screen-sync";
  const ripple = lighting.preset === "ripples" ||
    KEYBLOOM_PRESETS.some((preset) => preset.id === lighting.preset && preset.pulseSpeed);
  const laptopPreset = c.laptopLighting && keyBloomOutputPreset(lighting.preset, c.laptopLighting);
  const showLaptop = c.selectedDevice === "all" && c.laptopLighting && c.keyboardModel !== "lenovo_loq";

  return (
    <>
      <div className="space-y-2">
        <label id="keybloom-effect-label" htmlFor="keybloom-effect" className="control-label">Lighting effect</label>
        <Select
          value={lighting.preset}
          onValueChange={(value) => {
            const preset = KEYBLOOM_PRESETS.find((item) => item.id === value);
            if (!preset) return;
            c.setKeyBloomLighting({
              ...lighting,
              preset: preset.id,
              color1: preset.colors?.[0] ?? lighting.color1,
              color2: preset.colors?.[1] ?? lighting.color2,
            });
          }}
        >
          <SelectTrigger
            id="keybloom-effect"
            aria-labelledby="keybloom-effect-label"
            className="h-10"
            onKeyDown={(event) => {
              // Radix restores focus here after selection. Closed-menu typeahead
              // must not change the effect when the user starts playing it.
              if (event.key.length === 1 && event.key !== " ") event.preventDefault();
            }}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Array.from(keyBloomGroups, ([label, presets]) => (
              <SelectGroup key={label}>
                <SelectLabel>{label}</SelectLabel>
                {presets.map((preset) => <SelectItem key={preset.id} value={preset.id}>{preset.label}</SelectItem>)}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        {!screen && (
          <p className="text-xs text-muted-foreground">
            {outputNames[c.lightingOutput]}{active ? " · " + active.label : ""}
            {showLaptop && c.laptopLighting && laptopPreset ? (
              <span className="block">Laptop · {outputNames[c.laptopLighting]} · {laptopPreset.label}</span>
            ) : null}
          </p>
        )}
      </div>

      {!screen && c.bridgeStatus.reachable && c.bridgeStatus.keybloomProtocol !== 1 &&
       c.adapterKind === "native-bridge" && (
        <p className="mt-3 text-xs text-muted-foreground">Reopen AuraSync with its launcher to update the background bridge.</p>
      )}
      {screen ? <KeyBloomScreenControls c={c} /> : active?.pattern !== "off" && (
        <div className="parameters-grid mt-5">
          {active?.pattern !== "solid" && (ripple || !isReactiveKeyBloom(lighting.preset)) && (
            <RangeControl
              label={ripple ? "Ripple speed" : "Effect speed"}
              value={lighting.speed}
              min={0.25}
              max={3}
              step={0.05}
              digits={2}
              unit="×"
              onChange={(speed) => c.setKeyBloomLighting({ ...lighting, speed })}
            />
          )}
          {c.lightingOutput !== "white" && active?.palette !== "rainbow" && (
            <div className="flex flex-wrap gap-5">
              {(["color1", "color2"] as const).slice(0, active?.palette === "blend" ? 2 : 1).map((color, index) => (
                <label key={color} className="flex items-center gap-2 text-xs text-foreground">
                  <input
                    type="color"
                    className="size-8 cursor-pointer rounded border border-input bg-background p-0.5"
                    value={lighting[color]}
                    onChange={(event) => c.setKeyBloomLighting({ ...lighting, [color]: event.target.value })}
                  />
                  {index === 0 ? "Primary color" : "Secondary color"}
                </label>
              ))}
            </div>
          )}
          {isReactiveKeyBloom(lighting.preset) && (
            <p className="text-xs text-muted-foreground">
              {c.liveSync && c.adapterKind === "native-bridge" && c.bridgeStatus.keybloomBackgroundInput
                ? "Press a key in any app, or click a key in the preview."
                : "Press a key while AuraSync is focused, or click a key in the preview."}
            </p>
          )}
        </div>
      )}
    </>
  );
}

function KeyBloomScreenControls({ c }: { c: KeyboardController }) {
  const p = c.parameters;
  return (
    <>
      <OptionTiles
        label="Zone layout"
        value={p.zone}
        onChange={(v) => c.update("zone", v)}
        choices={[
          { value: "21", title: "21 Columns", subtitle: "Full matrix", icon: Columns3 },
          { value: "5", title: "5 Zones", subtitle: "Compact zones", icon: Layers3 },
          { value: "7", title: "7 Zones", subtitle: "Gaming", icon: Grid2X2 },
          { value: "grid", title: "2D Grid", subtitle: "6 × 21 matrix", icon: Grid3X3 },
        ]}
      />
      <ToggleControl
        label="Brightness sync"
        value={c.keybloom.brightnessSync ?? true}
        onChange={(brightnessSync) => c.setKeybloom((current) => ({ ...current, brightnessSync }))}
      />
      {(c.keybloom.brightnessSync ?? true) && (
        <RangeControl
          label="Sync intensity"
          value={c.keybloom.brightnessIntensity ?? 75}
          min={0}
          max={100}
          step={1}
          unit="%"
          onChange={(brightnessIntensity) => c.setKeybloom((current) => ({ ...current, brightnessIntensity }))}
        />
      )}
      <div className="parameters-grid">
        <RangeControl
          label="Brightness factor"
          value={p.brightnessFactor}
          min={LIMITS.brightnessFactor[0]}
          max={LIMITS.brightnessFactor[1]}
          step={0.1}
          digits={1}
          unit="×"
          onChange={(n) => c.update("brightnessFactor", n)}
        />
        <RangeControl
          label="Saturation factor"
          value={p.saturation}
          min={LIMITS.saturation[0]}
          max={LIMITS.saturation[1]}
          step={0.1}
          digits={1}
          unit="×"
          onChange={(n) => c.update("saturation", n)}
        />
        <RangeControl
          label="Color change threshold"
          value={p.threshold}
          min={LIMITS.threshold[0]}
          max={LIMITS.threshold[1]}
          step={0.01}
          digits={2}
          onChange={(n) => c.update("threshold", n)}
        />
        <RangeControl
          label="Debounce"
          value={p.debounce}
          min={0}
          max={500}
          step={10}
          unit=" ms"
          onChange={(n) => c.update("debounce", n)}
        />
      </div>
      <Segments
        label="Transition speed"
        options={["Smooth", "Fast", "Instant", "Cinematic"]}
        value={p.transition}
        onChange={(v) => c.update("transition", v)}
      />
    </>
  );
}

function Ambilight({ c }: { c: KeyboardController }) {
  const p = c.parameters;
  return (
    <>
      <OptionTiles
        label="Screen mode"
        value={p.subMode}
        onChange={(v) => c.update("subMode", v)}
        choices={[
          {
            value: "gamer",
            title: "Gamer-Music",
            subtitle: "Spatial + bass beat pump",
            icon: Waves,
          },
          {
            value: "ambient",
            title: "Ambient Full Brightness",
            subtitle: "Dominant screen color",
            icon: Maximize2,
          },
        ]}
      />
      <div className="parameters-grid">
        <RangeControl
          label="Vibrance"
          value={p.vibrance}
          min={LIMITS.vibrance[0]}
          max={LIMITS.vibrance[1]}
          step={0.1}
          digits={1}
          unit="×"
          onChange={(n) => c.update("vibrance", n)}
        />
        <RangeControl
          label="Gamma"
          value={p.gamma}
          min={LIMITS.gamma[0]}
          max={LIMITS.gamma[1]}
          step={0.05}
          digits={2}
          onChange={(n) => c.update("gamma", n)}
        />
        <RangeControl
          label="Minimum dark floor"
          value={p.floor}
          min={LIMITS.floor[0]}
          max={LIMITS.floor[1]}
          onChange={(n) => c.update("floor", n)}
        />
        <RangeControl
          label="Smoothness / Lerp"
          value={p.smoothness}
          min={0}
          max={1}
          step={0.05}
          digits={2}
          onChange={(n) => c.update("smoothness", n)}
        />
        <RangeControl
          label="Target FPS"
          value={p.fps}
          min={LIMITS.fps[0]}
          max={LIMITS.fps[1]}
          unit=" FPS"
          onChange={(n) => c.update("fps", n)}
        />
      </div>
      <ToggleControl
        label="Audio beat brightness pump"
        value={p.beat}
        onChange={(v) => c.update("beat", v)}
      />
    </>
  );
}

function Audio({ c }: { c: KeyboardController }) {
  const p = c.parameters;
  return (
    <>
      <OptionTiles
        label="Audio effect"
        value={p.effect}
        onChange={(v) => c.update("effect", v)}
        choices={[
          {
            value: "bars",
            title: "Beat Bouncing Bars",
            subtitle: "21-band equalizer",
            icon: AudioLines,
          },
          {
            value: "wave",
            title: "Center V-Beat Wave",
            subtitle: "Center-out rhythm",
            icon: Waves,
          },
          {
            value: "pulse",
            title: "Full Keyboard Pulse",
            subtitle: "Bass-reactive glow",
            icon: Square,
          },
        ]}
      />
      <div className="mt-6">
        <span className="control-label">Color theme</span>
        <div className="theme-options">
          {["DJ Spectrum", "Neon Cyber", "Fire / Lava", "Ice Blue", "Custom Gradient"].map(
            (theme) => (
              <Button
                key={theme}
                variant="ghost"
                className={`theme-button ${p.theme === theme ? "selected" : ""}`}
                aria-pressed={p.theme === theme}
                onClick={() => c.update("theme", theme)}
              >
                {theme}
              </Button>
            )
          )}
        </div>
        {p.theme === "Custom Gradient" && <GradientColors c={c} />}
      </div>
      <div className="parameters-grid">
        <RangeControl
          label="Bass sensitivity"
          value={p.bass}
          min={0.1}
          max={4}
          step={0.1}
          digits={1}
          unit="×"
          onChange={(n) => c.update("bass", n)}
        />
        <RangeControl
          label="Peak decay speed"
          value={p.decay}
          min={0.1}
          max={1}
          step={0.05}
          digits={2}
          onChange={(n) => c.update("decay", n)}
        />
      </div>
      <ToggleControl
        label="Floating peak caps"
        value={p.peaks}
        onChange={(v) => c.update("peaks", v)}
      />
    </>
  );
}

function TextBanner({ c }: { c: KeyboardController }) {
  const p = c.parameters;
  return (
    <>
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <label className="control-label" htmlFor="banner-text">
            Banner text
          </label>
          <span className="mb-3 font-mono text-[9px] text-muted-foreground">
            {p.text.length} / 32
          </span>
        </div>
        <Input
          id="banner-text"
          className="text-field"
          maxLength={32}
          value={p.text}
          onChange={(e) => c.update("text", e.target.value)}
        />
      </div>
      <OptionTiles
        label="Banner style"
        value={p.textStyle}
        onChange={(v) => c.update("textStyle", v)}
        choices={[
          { value: "scroll", title: "Horizontal Scroll", subtitle: "LED marquee", icon: ScanLine },
          {
            value: "giant",
            title: "Giant Morphing Letters",
            subtitle: "Full-keyboard glyphs",
            icon: Type,
          },
        ]}
      />
      <Segments
        label="Color mode"
        options={["Rainbow Wave", "Solid Color", "Dual Gradient"]}
        value={p.colorMode}
        onChange={(v) => c.update("colorMode", v)}
      />
      {p.colorMode !== "Rainbow Wave" && (
        <GradientColors c={c} single={p.colorMode === "Solid Color"} />
      )}
      <div className="parameters-grid">
        <RangeControl
          label="Scroll speed"
          value={p.speed}
          min={1}
          max={20}
          unit=" px/s"
          onChange={(n) => c.update("speed", n)}
        />
        <RangeControl
          label="Letter spacing"
          value={p.spacing}
          min={0}
          max={5}
          unit=" px"
          onChange={(n) => c.update("spacing", n)}
        />
      </div>
    </>
  );
}

function GradientColors({ c, single = false }: { c: KeyboardController; single?: boolean }) {
  return (
    <div className="mt-4 flex gap-5">
      <label className="flex items-center gap-2 text-[10px] text-muted-foreground">
        <input
          type="color"
          className="native-color"
          aria-label="Primary effect color"
          value={c.parameters.colorA}
          onChange={(e) => c.update("colorA", e.target.value)}
        />
        Primary
      </label>
      {!single && (
        <label className="flex items-center gap-2 text-[10px] text-muted-foreground">
          <input
            type="color"
            className="native-color"
            aria-label="Secondary effect color"
            value={c.parameters.colorB}
            onChange={(e) => c.update("colorB", e.target.value)}
          />
          Secondary
        </label>
      )}
    </div>
  );
}

function Painter({ c }: { c: KeyboardController }) {
  const file = useRef<HTMLInputElement>(null);
  const activeDefs = useMemo(() => toKeyDefinitions(c.activeKeys), [c.activeKeys]);
  const tools = [
    { id: "brush", label: "Brush", icon: Brush },
    { id: "eraser", label: "Eraser (Off)", icon: Eraser },
    { id: "eyedropper", label: "Eyedropper", icon: Pipette },
    { id: "fill", label: "Fill All", icon: PaintBucket },
    { id: "row", label: "Row Fill", icon: Rows3 },
    { id: "column", label: "Column Fill", icon: Columns3 },
  ];

  function download() {
    const url = URL.createObjectURL(
      new Blob([exportKeymap(c.colors, activeDefs)], { type: "application/json" })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `aurasync-${c.profile.toLowerCase().replaceAll(" ", "-")}-keymap.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    c.setMessage("Keymap exported.");
  }

  return (
    <>
      {c.keyboardModel === "lenovo_loq" && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-[11px] text-muted-foreground">
          <span>
            {c.isLaptopWhiteBacklit
              ? "White Backlit mode: painted lightness adjusts uniform laptop backlight brightness."
              : "Lenovo LOQ 4-Zone mode: pick a zone (Z1–Z4) or click any key, then drag the color wheel."}
          </span>
          {!c.isLaptopWhiteBacklit && (
            <div className="flex gap-1">
              {[0, 1, 2, 3].map((zi) => (
                <Button
                  key={zi}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[10px]"
                  onClick={() => c.selectZoneKeys(zi)}
                >
                  Z{zi + 1}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      <span className="control-label">Paint tools</span>
      <div className="painter-tools">
        {tools.map((tool) => (
          <Button
            key={tool.id}
            variant="ghost"
            className={`tool ${c.tool === tool.id ? "selected" : ""}`}
            title={tool.label}
            aria-label={tool.label}
            aria-pressed={c.tool === tool.id}
            onClick={() => {
              c.setTool(tool.id);
              if (tool.id === "fill") {
                c.paintAllVisible(c.brushColor);
              }
            }}
          >
            <tool.icon />
          </Button>
        ))}
      </div>

      <ColorPicker
        color={c.brushColor}
        onChange={(hex) => {
          c.selectColor(hex);
          if (c.selectedKeyIds.size > 0) {
            c.paintSelectedKeys(hex);
          }
        }}
        recent={c.recent}
      />

      <div className="mt-4 flex flex-wrap gap-1.5">
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 px-2 text-[10px]"
          onClick={c.selectAllKeys}
        >
          <CheckSquare className="size-3" /> Select All
        </Button>
        {c.selectedKeyIds.size > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-[10px]"
            onClick={c.clearSelection}
          >
            <XSquare className="size-3" /> Clear ({c.selectedKeyIds.size})
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 px-2 text-[10px]"
          onClick={() => c.applyGradientSelected(c.parameters.colorA, c.parameters.colorB)}
        >
          <Sparkles className="size-3" /> Gradient
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 px-2 text-[10px]"
          onClick={c.copySelectedColors}
        >
          <ClipboardCopy className="size-3" /> Copy
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 px-2 text-[10px]"
          disabled={!c.copiedColors}
          onClick={c.pasteCopiedColors}
        >
          <ClipboardPaste className="size-3" /> Paste
        </Button>
      </div>

      <div className="keymap-actions">
        <Button variant="outline" className="text-[10px]" onClick={c.save}>
          <Save />
          Save
        </Button>
        <Button variant="outline" className="text-[10px]" onClick={download}>
          <ArrowDownToLine />
          Export JSON
        </Button>
        <Button variant="outline" className="text-[10px]" onClick={() => file.current?.click()}>
          <ArrowUpFromLine />
          Import JSON
        </Button>
      </div>
      <input
        className="hidden"
        ref={file}
        type="file"
        accept=".json,application/json"
        aria-label="Import keymap"
        onChange={async (e) => {
          const imported = e.target.files?.[0];
          if (!imported) return;
          try {
            const rawText = await imported.text();
            const safeRes = c.importCustomJson(rawText);
            if (safeRes.ok) {
              c.setMessage("Keymap imported.");
            } else {
              const parsed = parseKeymap(rawText);
              c.applyCustomBatch(parsed);
              c.setMessage("Keymap imported.");
            }
          } catch (error) {
            c.setMessage(error instanceof Error ? error.message : "Invalid keymap.");
          }
          e.target.value = "";
        }}
      />
    </>
  );
}

function PainterTemplates({ c }: { c: KeyboardController }) {
  const selected = c.activeKeys.find((key) => key.id === c.selected);
  const paintedCount = c.activeKeys.filter(
    (k) => (c.colors[k.id] ?? "#000000").toUpperCase() !== "#000000"
  ).length;
  const reserved = Math.max(0, TOTAL_CHANNELS - c.activeKeys.length);

  return (
    <aside className="signal-panel">
      <div className="signal-title">
        <h3>Quick templates</h3>
        <span>{c.activeKeys.length} KEYS</span>
      </div>
      <div className="template-options">
        {["WASD + Arrows Highlight", "FPS Pro", "MOBA", "Coding", "All White", "Clear All"].map(
          (template) => (
            <Button
              key={template}
              variant="ghost"
              className="template"
              onClick={() => c.applyTemplate(template)}
            >
              {template}
            </Button>
          )
        )}
      </div>
      <div className="signal-stats">
        <div className="stat-row">
          <span>Selected key</span>
          <strong>{selected?.label ?? "—"}</strong>
        </div>
        <div className="stat-row">
          <span>Key / LED ID</span>
          <strong>
            {selected
              ? `${selected.id}${selected.ledIndex !== undefined && selected.ledIndex !== null ? ` → LED ${selected.ledIndex}` : ""}`
              : "—"}
          </strong>
        </div>
        <div className="stat-row">
          <span>Key color</span>
          <strong>{selected ? c.colors[selected.id] ?? "#000000" : "—"}</strong>
        </div>
        <div className="stat-row">
          <span>Painted keys</span>
          <strong>
            {paintedCount} / {c.activeKeys.length}
          </strong>
        </div>
        <div className="stat-row">
          <span>Reserved channels</span>
          <strong>{reserved} / safe</strong>
        </div>
        <div className="stat-row">
          <span>Hardware bridge</span>
          <strong>{c.bridgeStatus.hardwareConfirmed ? "Confirmed ACK" : c.mapping ? "Imported" : "Auto-mapped"}</strong>
        </div>
      </div>
    </aside>
  );
}
