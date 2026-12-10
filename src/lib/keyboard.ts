import { EVISION_98_KEYS, TOTAL_CHANNELS, type KeyDef } from "./keyboardLayout";

export type KeyColorMap = Record<number, string>;
export type KeyDefinition = {
  id: number;
  label: string;
  x: number;
  row: number;
  width: number;
  height: number;
  secondary?: string | undefined;
  zoneIndex?: number | undefined;
};

export const CHANNEL_COUNT = TOTAL_CHANNELS;
export const VISIBLE_KEY_COUNT = EVISION_98_KEYS.length;
export const OFF = "#000000";

export function toKeyDefinitions(keys: KeyDef[]): KeyDefinition[] {
  return keys.map((k) => ({
    id: k.id,
    label: k.label,
    x: k.x,
    row: k.row,
    width: k.width,
    height: k.height ?? 1,
    zoneIndex: k.zoneIndex,
  }));
}

export const KEYBOARD: KeyDefinition[] = toKeyDefinitions(EVISION_98_KEYS);

export type KeyKind = "alpha" | "mod" | "accent";
const NUMPAD_X = 17.4;

/** Keycap colourway group: letters/digits, modifiers and numpad operators, or accent keys. */
export function keyKind(key: KeyDefinition): KeyKind {
  if (key.label === "Esc" || key.label === "Enter") return "accent";
  if (key.label === "Space") return "alpha";
  if (key.label.length > 1 || "↑←↓→".includes(key.label)) return "mod";
  if (key.x >= NUMPAD_X && !/^\d$/.test(key.label)) return "mod";
  return "alpha";
}

export const RESERVED_CHANNELS = Array.from(
  { length: Math.max(0, CHANNEL_COUNT - VISIBLE_KEY_COUNT) },
  (_, i) => VISIBLE_KEY_COUNT + i
);

export function blankMap(): KeyColorMap {
  return Object.fromEntries(Array.from({ length: CHANNEL_COUNT }, (_, i) => [i, OFF]));
}

export function parseKeymap(text: string): KeyColorMap {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Choose a JSON keymap object.");
  }
  const map = blankMap();
  for (const [id, color] of Object.entries(value)) {
    const numeric = Number(id);
    if (!/^\d+$/.test(id) || numeric < 0 || numeric >= CHANNEL_COUNT) {
      throw new Error(`Key ${id} is not a valid channel ID (0–${CHANNEL_COUNT - 1}).`);
    }
    if (typeof color !== "string" || !/^#[\da-f]{6}$/i.test(color)) {
      throw new Error(`Key ${id} needs a #RRGGBB color.`);
    }
    map[numeric] = color.toUpperCase();
  }
  return map;
}

export function exportKeymap(map: KeyColorMap, keys: KeyDefinition[] = KEYBOARD): string {
  return JSON.stringify(
    Object.fromEntries(keys.map((key) => [key.id, map[key.id] ?? OFF])),
    null,
    2
  );
}

export function paintKeys(
  map: KeyColorMap,
  selected: KeyDefinition,
  color: string,
  tool: string,
  keys: KeyDefinition[] = KEYBOARD,
  isLaptop4Zone = false
): KeyColorMap {
  const next = { ...map };
  let targets: KeyDefinition[];

  if (tool === "fill") {
    targets = keys;
  } else if (tool === "row") {
    targets = keys.filter((k) => k.row === selected.row);
  } else if (tool === "column") {
    targets = keys.filter((k) => Math.floor(k.x) === Math.floor(selected.x));
  } else if (isLaptop4Zone && selected.zoneIndex !== undefined) {
    targets = keys.filter((k) => k.zoneIndex === selected.zoneIndex);
  } else {
    targets = [selected];
  }

  for (const key of targets) {
    next[key.id] = tool === "eraser" ? OFF : color;
  }
  return next;
}

export function templateMap(
  name: string,
  color: string,
  keys: KeyDefinition[] = KEYBOARD
): KeyColorMap {
  const map = blankMap();
  for (const key of keys) {
    const gaming = ["W", "A", "S", "D", "↑", "←", "↓", "→"].includes(key.label);
    const fps =
      gaming || ["Shift", "Ctrl", "Space", "R", "E", "Q", "1", "2", "3"].includes(key.label);
    const moba = ["Q", "W", "E", "R", "D", "F", "1", "2", "3", "4"].includes(key.label);
    map[key.id] =
      name === "All White"
        ? "#FFFFFF"
        : name === "Clear All"
          ? OFF
          : name === "Coding"
            ? key.row === 0 ||
              ["Enter", "Tab", "Caps", "Shift", "Ctrl", "Alt", "Fn", "Win"].includes(key.label)
              ? "#C591FF"
              : "#57DDCC"
            : (name === "FPS Pro" ? fps : name === "MOBA" ? moba : gaming)
              ? color
              : OFF;
  }
  return map;
}
