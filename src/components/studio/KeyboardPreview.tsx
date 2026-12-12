import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { Keyboard, LoaderCircle, Pause, Play, Radio, Send, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { LIMITS } from "@/lib/effects";
import { keyKind, type KeyColorMap, type KeyDefinition } from "@/lib/keyboard";
import {
  KEYBOARD_PROFILES,
  EVISION_98_KEYS,
  TOTAL_CHANNELS,
  type KeyDef,
  type MappingStatus,
} from "@/lib/keyboardLayout";
import type { useKeyboardController } from "@/hooks/useKeyboardController";

export type KeyboardController = ReturnType<typeof useKeyboardController>;

export interface KeyboardPreviewProps {
  controller?: KeyboardController;
  keys?: KeyDef[];
  previewFrame?: Record<number, string>;
  selectedKeyIds?: Set<number>;
  diagnosticStatuses?: Record<number, MappingStatus>;
  diagnosticMode?: boolean;
  hasRotaryKnob?: boolean;
  isLaptop4Zone?: boolean;
  isLaptopWhiteBacklit?: boolean;
  onSelectKey?: (key: KeyDef, multi: boolean) => void;
  onKeyHoverPaint?: (key: KeyDef) => void;
}

/** Brightest channel of a #RRGGBB colour (0–1), so unlit keys cast no glow in either theme. */
function glow(color: string | undefined) {
  if (!color || color.length < 7) return 0;
  const value = parseInt(color.slice(1, 7), 16);
  if (Number.isNaN(value)) return 0;
  return Math.pow(Math.max(value >> 16, (value >> 8) & 255, value & 255) / 255, 0.55);
}

const SCENE_ZONES = [0, 10, 20, 3] as const;

const Keycap = memo(function Keycap({
  keyDef,
  color,
  paintable,
  selected,
  diagStatus,
  zoneTag,
  onPress,
  onKeyboardPaint,
}: {
  keyDef: KeyDef;
  color: string;
  paintable: boolean;
  selected: boolean;
  diagStatus?: MappingStatus | undefined;
  zoneTag?: string | undefined;
  onPress: (key: KeyDef, event: PointerEvent<HTMLButtonElement>) => void;
  onKeyboardPaint: (key: KeyDef) => void;
}) {
  const height = keyDef.height ?? 1;
  const kindDef: KeyDefinition = {
    id: keyDef.id,
    label: keyDef.label,
    x: keyDef.x,
    row: keyDef.row,
    width: keyDef.width,
    height,
  };
  return (
    <Button
      variant="ghost"
      className="keycap"
      data-key-id={keyDef.id}
      data-key-label={keyDef.label}
      data-kind={keyKind(kindDef)}
      data-selected={selected}
      data-paintable={paintable}
      data-diag={diagStatus}
      aria-label={`Key ${keyDef.label}, ${keyDef.id}`}
      title={`${keyDef.label} · key ${keyDef.id}${
        keyDef.ledIndex !== undefined && keyDef.ledIndex !== null ? ` · LED ${keyDef.ledIndex}` : ""
      }${zoneTag ? ` · ${zoneTag}` : ""}`}
      style={
        {
          "--key-x": keyDef.x,
          "--key-y": keyDef.y,
          "--key-w": keyDef.width,
          "--key-h": height,
          "--led": color,
          "--glow": glow(color),
        } as CSSProperties
      }
      onPointerDown={(event) => onPress(keyDef, event)}
      onClick={(event) => {
        if (event.detail === 0) onKeyboardPaint(keyDef);
      }}
    >
      <span className="key-legend">
        {keyDef.label === "Space" ? null : keyDef.label === "Win" ? (
          <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
            <path d="M0 1.5 5.3.7v5H0zm6-.9L12 0v5.7H6zM0 6.5h5.3v5L0 10.7zm6 0h6V12l-6-.6z" />
          </svg>
        ) : (
          keyDef.label
        )}
      </span>
    </Button>
  );
});

export function KeyboardPreview({
  controller: c,
  keys: propKeys,
  previewFrame: propPreviewFrame,
  selectedKeyIds: propSelectedKeyIds,
  diagnosticStatuses: propDiagStatuses,
  diagnosticMode: propDiagnosticMode,
  hasRotaryKnob: propHasRotaryKnob,
  isLaptop4Zone: propIsLaptop4Zone,
  isLaptopWhiteBacklit: propIsWhiteBacklit,
  onSelectKey,
  onKeyHoverPaint,
}: KeyboardPreviewProps) {
  const dragging = useRef(false);
  const lastKey = useRef<number | null>(null);

  const keys = propKeys ?? c?.activeKeys ?? EVISION_98_KEYS;
  const profile = c ? KEYBOARD_PROFILES[c.keyboardModel] : undefined;
  const showKnob = propHasRotaryKnob ?? profile?.hasRotaryKnob ?? true;
  const isLaptop = propIsLaptop4Zone ?? (c?.keyboardModel === "lenovo_loq" && c.laptopLighting !== "per-key");
  const isWhiteBacklit = propIsWhiteBacklit ?? Boolean(isLaptop && c?.isLaptopWhiteBacklit);
  const diagnosticMode = propDiagnosticMode ?? c?.settings.diagnosticOverlay ?? false;
  const diagnosticStatuses = propDiagStatuses ?? c?.validationReport.keyStatuses;
  const selectedKeyIds = propSelectedKeyIds ?? c?.selectedKeyIds;
  const isPaintable = (c?.auraMode ?? "custom") === "custom" || Boolean(onSelectKey || onKeyHoverPaint);

  const bounds = useMemo(() => {
    const maxX = Math.max(15, ...keys.map((k) => k.x + k.width));
    const maxY = Math.max(6.1, ...keys.map((k) => k.y + (k.height ?? 1)));
    const knobNeighbour = keys.filter((k) => k.row === 1).at(-1);
    return { maxX, maxY, knobNeighbour };
  }, [keys]);

  const latest = useRef({ c, onSelectKey, onKeyHoverPaint, keys });
  useLayoutEffect(() => {
    latest.current = { c, onSelectKey, onKeyHoverPaint, keys };
  });

  const press = useCallback((key: KeyDef, event: PointerEvent<HTMLButtonElement>) => {
    const { c: ctrl, onSelectKey: selectCb } = latest.current;
    event.preventDefault();
    dragging.current = true;
    lastKey.current = key.id;
    if (selectCb) {
      selectCb(key, event.shiftKey || event.ctrlKey || event.metaKey);
      return;
    }
    if (!ctrl) return;
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      ctrl.toggleSelectKey(key.id, true);
      return;
    }
    if (ctrl.auraMode === "custom") {
      ctrl.paint({
        id: key.id,
        label: key.label,
        x: key.x,
        row: key.row,
        width: key.width,
        height: key.height ?? 1,
        zoneIndex: key.zoneIndex,
      });
    } else {
      ctrl.triggerKeyPulse(key, ctrl.brushColor);
    }
  }, []);

  const keyboardPaint = useCallback((key: KeyDef) => {
    const { c: ctrl, onSelectKey: selectCb } = latest.current;
    if (selectCb) {
      selectCb(key, false);
      return;
    }
    if (ctrl && ctrl.auraMode === "custom") {
      ctrl.paint({
        id: key.id,
        label: key.label,
        x: key.x,
        row: key.row,
        width: key.width,
        height: key.height ?? 1,
        zoneIndex: key.zoneIndex,
      });
    }
  }, []);

  const grid = useRef<HTMLDivElement>(null);
  const frame: KeyColorMap = propPreviewFrame ?? c?.frames.get() ?? c?.previewFrame ?? {};

  useEffect(() => {
    if (!c?.frames || propPreviewFrame) return;
    const root = grid.current;
    if (!root) return;
    const keyEls = new Map<number, HTMLElement>();
    for (const el of root.querySelectorAll<HTMLElement>("[data-key-id]")) {
      keyEls.set(Number(el.dataset["keyId"]), el);
    }
    const knob = root.querySelector<HTMLElement>(".keyboard-knob");
    const painted = new Map<HTMLElement, string>();
    const set = (el: HTMLElement, color: string | undefined) => {
      const next = color ?? "#000000";
      if (painted.get(el) === next) return;
      painted.set(el, next);
      el.style.setProperty("--led", next);
      el.style.setProperty("--glow", String(glow(next)));
    };
    const paint = (next: KeyColorMap) => {
      for (const [id, el] of keyEls) set(el, next[id]);
      if (knob && bounds.knobNeighbour) set(knob, next[bounds.knobNeighbour.id]);
    };
    paint(c.frames.get());
    return c.frames.subscribe(paint);
  }, [c?.frames, propPreviewFrame, bounds.knobNeighbour, keys]);

  useEffect(() => {
    const stop = () => {
      dragging.current = false;
      lastKey.current = null;
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  const metaTitle =
    c?.selectedDevice === "all"
      ? "DUAL SYNC (EXTERNAL + LAPTOP)"
      : (profile?.name ?? "HIVE 98").toUpperCase();

  const metaSub = isWhiteBacklit
    ? "WHITE BACKLIT ONLY"
    : isLaptop
      ? "4-ZONE RGB"
      : (profile?.formFactor ?? "98%").toUpperCase();

  const maxCols = profile?.maxCols ?? Math.ceil(bounds.maxX);
  const maxRows = Math.max(5, Math.max(...keys.map((k) => k.row)) + 1);
  const statusCounts = useMemo(() => {
    const counts = { verified: 0, mapped: 0, unverified: 0, issue: 0, unsupported: 0 };
    if (!diagnosticStatuses) return counts;
    for (const k of keys) {
      const st = diagnosticStatuses[k.id];
      if (st === "verified") counts.verified++;
      else if (st === "mapped") counts.mapped++;
      else if (st === "unverified") counts.unverified++;
      else if (st === "unsupported") counts.unsupported++;
      else if (st === "missing" || st === "duplicate") counts.issue++;
    }
    return counts;
  }, [keys, diagnosticStatuses]);

  return (
    <section className="keyboard-stage" aria-label="Keyboard preview">
      <div className="keyboard-meta">
        <span className="flex items-center gap-2">
          <Keyboard className="size-3.5" />
          <span className="device-name">{metaTitle}</span>
          <span> / {metaSub}</span>
        </span>
        <span>
          {keys.length} KEYS <span className="mx-2 text-border">/</span> {maxRows} × {maxCols} MATRIX
        </span>
      </div>

      {diagnosticMode && diagnosticStatuses && (
        <div className="mb-2 flex flex-wrap items-center gap-2" aria-label="Diagnostic legend">
          <span className="diag-chip">
            <span className="diag-dot bg-emerald-400" /> Verified ({statusCounts.verified})
          </span>
          <span className="diag-chip">
            <span className="diag-dot bg-sky-400" /> Mapped ({statusCounts.mapped})
          </span>
          <span className="diag-chip">
            <span className="diag-dot bg-amber-400" /> Unverified ({statusCounts.unverified})
          </span>
          <span className="diag-chip">
            <span className="diag-dot bg-rose-500" /> Missing / Dup ({statusCounts.issue})
          </span>
          {statusCounts.unsupported > 0 && (
            <span className="diag-chip">
              <span className="diag-dot bg-slate-400" /> Unsupported ({statusCounts.unsupported})
            </span>
          )}
        </div>
      )}

      <div className="keyboard-scroll">
        <div className="keyboard-case">
          <div className="keyboard-plate">
            <div
              className="keyboard-grid"
              ref={grid}
              style={
                {
                  "--kb-cols": bounds.maxX,
                  "--kb-rows": bounds.maxY,
                } as CSSProperties
              }
              onPointerMove={(event) => {
                if (!dragging.current) return;
                const element = document
                  .elementFromPoint(event.clientX, event.clientY)
                  ?.closest("[data-key-id]");
                const id = Number(element?.getAttribute("data-key-id") ?? -1);
                const key = keys.find((k) => k.id === id);
                if (!key || lastKey.current === id) return;
                lastKey.current = id;
                if (onKeyHoverPaint) {
                  onKeyHoverPaint(key);
                } else if (c && c.auraMode === "custom") {
                  c.paint({
                    id: key.id,
                    label: key.label,
                    x: key.x,
                    row: key.row,
                    width: key.width,
                    height: key.height ?? 1,
                    zoneIndex: key.zoneIndex,
                  });
                }
              }}
            >
              {keys.map((key) => {
                const isSel =
                  (selectedKeyIds?.has(key.id) ?? false) ||
                  (c?.selected === key.id && c?.auraMode === "custom");
                return (
                  <Keycap
                    key={key.id}
                    keyDef={key}
                    color={frame[key.id] ?? "#000000"}
                    paintable={isPaintable}
                    selected={isSel}
                    diagStatus={diagnosticMode ? diagnosticStatuses?.[key.id] : undefined}
                    zoneTag={
                      isWhiteBacklit
                        ? "White Backlit"
                        : isLaptop && key.zoneIndex !== undefined
                          ? `Zone ${key.zoneIndex + 1}`
                          : undefined
                    }
                    onPress={press}
                    onKeyboardPaint={keyboardPaint}
                  />
                );
              })}

              {showKnob && bounds.maxX >= 20 && (
                <div className="kb-status-strip" role="img" aria-label="Status indicator strip">
                  <span data-on="true" title="Power" />
                  <span data-on={!(c?.paused ?? false)} title="Sync running" />
                  <span data-on={c?.status === "connected"} title="Bridge connected" />
                </div>
              )}

              {showKnob && (
                <div
                  className="keyboard-knob"
                  role="img"
                  aria-label="Volume knob"
                  style={
                    {
                      "--led":
                        (bounds.knobNeighbour ? frame[bounds.knobNeighbour.id] : undefined) ??
                        "#000000",
                      "--glow": glow(
                        bounds.knobNeighbour ? frame[bounds.knobNeighbour.id] : undefined
                      ),
                    } as CSSProperties
                  }
                >
                  <div className="knob-center">SYNC</div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {c && (
        <div className="quick-actions">
          <div className="brightness-group">
            <Sun className="size-4 shrink-0 text-muted-foreground" />
            <label htmlFor="master-brightness">Master brightness</label>
            <Slider
              id="master-brightness"
              aria-label="Master brightness"
              min={LIMITS.brightness[0]}
              max={LIMITS.brightness[1]}
              value={[c.brightness]}
              onValueChange={(values) => {
                const v = values[0];
                if (v !== undefined) c.setBrightness(v);
              }}
            />
            <output htmlFor="master-brightness">{c.brightness}%</output>
          </div>
          <div className="action-buttons">
            <Button
              type="button"
              variant="outline"
              className="h-9 gap-2 text-[10px]"
              onClick={() => c.setPaused(!c.paused)}
            >
              {c.paused ? <Play /> : <Pause />}
              {c.paused ? "Resume Sync" : "Pause Sync"}
            </Button>
            <Button
              type="button"
              className="h-9 gap-2 text-[10px]"
              aria-busy={c.sending}
              onClick={() => void c.apply()}
            >
              {c.sending ? <LoaderCircle className="animate-spin" /> : <Send />}
              Apply to Hardware
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

export function SignalPreview({ controller: c }: { controller: KeyboardController }) {
  const panel = useRef<HTMLElement>(null);
  const frame = c.frames.get();

  const zoneKeyIds = useMemo(() => {
    const maxCol = Math.max(12, Math.ceil(Math.max(...c.activeKeys.map((k) => k.x + k.width))));
    return Array.from({ length: maxCol }, (_, column) => {
      const key =
        c.activeKeys.find((k) => k.row === 1 && Math.floor(k.x) === column) ??
        c.activeKeys.find((k) => Math.floor(k.x) === column);
      return key?.id;
    });
  }, [c.activeKeys]);

  const zoneColor = useCallback(
    (f: KeyColorMap, zone: number) => {
      const idx = Math.min(zoneKeyIds.length - 1, Math.max(0, zone));
      const id = zoneKeyIds[idx];
      return (id === undefined ? undefined : f[id]) ?? "#000000";
    },
    [zoneKeyIds]
  );

  const sceneVars = Object.fromEntries(
    SCENE_ZONES.map((zone) => [
      `--zone-${zone}`,
      zoneColor(frame, Math.min(zone, zoneKeyIds.length - 1)),
    ])
  ) as CSSProperties;

  useEffect(() => {
    const root = panel.current;
    if (!root) return;
    const scene = root.querySelector<SVGElement>(".source-scene svg");
    const zones = Array.from(root.querySelectorAll<HTMLElement>(".zone-segment"));
    const painted: string[] = [];
    const paint = (next: KeyColorMap) => {
      zones.forEach((el, zone) => {
        const color = zoneColor(next, zone);
        if (painted[zone] === color) return;
        painted[zone] = color;
        el.style.setProperty("--led", color);
      });
      if (scene) {
        for (const sz of SCENE_ZONES) {
          const zIdx = Math.min(zoneKeyIds.length - 1, sz);
          scene.style.setProperty(`--zone-${sz}`, zoneColor(next, zIdx));
        }
      }
    };
    paint(c.frames.get());
    return c.frames.subscribe(paint);
  }, [c.frames, zoneColor, zoneKeyIds.length]);

  const sourceLabel = c.paused
    ? "PAUSED"
    : c.bridgeStatus.hardwareConfirmed
      ? "HARDWARE CONFIRMED"
      : c.live
        ? "LIVE STREAM"
        : "SIMULATED";

  const usesPreset = c.auraMode === "keybloom" && c.keyBloomLighting.preset !== "screen-sync";
  const colorSpace = c.isLaptopWhiteBacklit && c.keyboardModel === "lenovo_loq"
    ? "Luminance → White LED"
    : usesPreset ? "RGB effect" : "HSV → RGB";

  return (
    <aside className="signal-panel" ref={panel}>
      <div className="signal-title">
        <h3>Signal preview</h3>
        <span className="flex items-center gap-1">
          <Radio className="size-3" />
          {sourceLabel}
        </span>
      </div>
      <div className="source-scene">
        <svg
          viewBox="0 0 400 180"
          preserveAspectRatio="xMidYMid slice"
          role="img"
          aria-label="Simulated mountain landscape color source"
          style={sceneVars}
        >
          <defs>
            <linearGradient id="scene-sky" x2="1" y2="1">
              <stop
                style={{
                  stopColor:
                    "color-mix(in srgb, var(--zone-0) var(--scene-led-mix), var(--scene-sky))",
                }}
              />
              <stop
                offset=".55"
                style={{
                  stopColor:
                    "color-mix(in srgb, var(--zone-10) var(--scene-led-mix), var(--scene-sky))",
                }}
              />
              <stop
                offset="1"
                style={{
                  stopColor:
                    "color-mix(in srgb, var(--zone-20) var(--scene-led-mix), var(--scene-sky))",
                }}
              />
            </linearGradient>
            <linearGradient id="scene-water" x2="0" y2="1">
              <stop stopColor="var(--stage)" />
              <stop
                offset="1"
                style={{
                  stopColor:
                    "color-mix(in srgb, var(--zone-3) var(--scene-led-mix), var(--scene-sky))",
                }}
              />
            </linearGradient>
          </defs>
          <path fill="url(#scene-sky)" d="M0 0h400v180H0z" />
          <circle cx="286" cy="53" r="19" fill="var(--scene-sun)" opacity=".5" />
          <path
            d="M0 98 48 44 93 92 137 26 206 109 266 64 327 100 373 43 400 90v90H0z"
            fill="var(--scene-ridge)"
            opacity=".65"
          />
          <path d="M0 137 80 86 132 117 205 71 279 128 344 79 400 125v55H0z" fill="var(--stage)" />
          <path d="M0 145h400v35H0z" fill="url(#scene-water)" />
          <path d="m137 26 24 34-24-7-16 10z" fill="var(--foreground)" opacity=".7" />
          <path d="M0 158h130m45 7h145m-40 10h95" stroke="var(--foreground)" opacity=".16" />
        </svg>
        <span className="scene-label">
          {usesPreset ? "KEYBLOOM EFFECT" : (
            <>
              {c.live && c.bridgeStatus.connected ? "LIVE CAPTURE" : "DEMO SOURCE"} /{" "}
              {c.auraMode === "audio" ? "AUDIO" : c.auraMode === "text" ? "MARQUEE" : "SCREEN"}
            </>
          )}
        </span>
      </div>
      <div className="zone-strip" aria-label="Zone color preview">
        {zoneKeyIds.map((_, zone) => (
          <span
            key={zone}
            className="zone-segment"
            style={{ "--led": zoneColor(frame, zone) } as CSSProperties}
          />
        ))}
      </div>
      <div className="zone-endpoints">
        <span>LEFT EDGE</span>
        <span>
          {c.keyboardModel === "lenovo_loq"
            ? c.isLaptopWhiteBacklit
              ? "WHITE BACKLIT"
              : c.laptopLighting === "per-key" ? "PER-KEY RGB" : "4 ZONES"
            : `${zoneKeyIds.length} ZONES`}
        </span>
        <span>RIGHT EDGE</span>
      </div>
      <div className="signal-stats">
        <Stat
          label="Preview target"
          value={`${c.auraMode === "ambilight" ? c.parameters.fps : 30} FPS`}
        />
        <Stat label="Color space" value={colorSpace} />
        <Stat label="Output brightness" value={`${c.brightness}%`} />
        <Stat
          label="Hardware channels"
          value={`${c.bridgeLayout?.ledCount ?? TOTAL_CHANNELS} mapped`}
        />
        <Stat
          label="Input source"
          value={c.bridgeStatus.connected ? `USB Bridge (${c.keyboardModel})` : "Browser simulation"}
        />
      </div>
    </aside>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat-row">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
