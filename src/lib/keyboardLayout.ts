export type MappingStatus =
  | "verified"
  | "mapped"
  | "unverified"
  | "missing"
  | "duplicate"
  | "unsupported";

export type FormFactor =
  | "60%"
  | "65%"
  | "75%"
  | "80%"
  | "96%"
  | "98%"
  | "100%"
  | "split"
  | "laptop-4zone"
  | "custom";

export type KeyboardModel =
  | "evision_98"
  | "trimode_75"
  | "lenovo_loq"
  | "generic_60"
  | "generic_65"
  | "generic_tkl"
  | "generic_96"
  | "generic_100"
  | "split_ergo"
  | "custom";

export interface KeyDef {
  /** Unique physical / channel ID inside the layout (0..TOTAL_CHANNELS-1). */
  id: number;
  label: string;
  /** Logical matrix row (0..5) */
  row: number;
  /** Logical matrix column (0..21) */
  col: number;
  /** Exact physical X coordinate in 1u keycap units */
  x: number;
  /** Exact physical Y coordinate in 1u keycap units */
  y: number;
  /** Width in 1u keycap units */
  width: number;
  /** Height in 1u keycap units (e.g. 2 for tall numpad + / Enter) */
  height?: number | undefined;
  /** Optional Hardware RGB LED buffer index (distinct from visual/physical key ID!) */
  ledIndex?: number | null | undefined;
  /** Standard USB HID Keyboard Usage ID (Usage Page 0x07), e.g. 0x29 = Esc */
  hidUsage?: number | null | undefined;
  /** Hardware key matrix row/col if different or verified */
  matrixRow?: number | null | undefined;
  matrixCol?: number | null | undefined;
  /** Verification state of this key's LED/matrix mapping */
  mappingStatus?: MappingStatus | undefined;
  /** Optional 4-zone group index for zoned laptops (0..3) */
  zoneIndex?: number | undefined;
  /** Optional legacy gap field */
  spacerBefore?: number | undefined;
  tall?: boolean | undefined;
}

export interface KeyboardProfile {
  id: KeyboardModel;
  name: string;
  formFactor: FormFactor;
  description: string;
  expectedKeyCount: number;
  hasRotaryKnob?: boolean;
  isZonedRgb?: boolean;
  zoneCount?: number;
  maxCols: number;
  keys: KeyDef[];
  supportedBridges: ("native-bridge" | "webhid" | "simulation")[];
}

export interface LayoutValidationReport {
  valid: boolean;
  totalKeys: number;
  expectedKeys: number;
  missingIds: number[];
  duplicatePhysicalIds: number[];
  duplicateLedIndices: number[];
  duplicateMatrixCoords: string[];
  invalidHidUsages: number[];
  unverifiedIds: number[];
  unsupportedLedIds: number[];
  keyStatuses: Record<number, MappingStatus>;
  summary: string;
}

export const TOTAL_CHANNELS = 106;

const USAGES_ROW0 = [
  0x29, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x4c, 0x49, 0x4b,
  0x4e,
];

function computeLedForHive98(id: number, r: number, c: number): number {
  // Matches verified EVision 98 USB HID 128-LED controller mapping (col*8+row for cols 0..15,
  // verified bottom-row/arrow cluster overrides, and col 16..20 right-side nav/numpad free slots)
  const bottomOverrides: Record<number, number> = {
    97: 9 * 8 + 5,  // RAlt = 77
    98: 10 * 8 + 5, // Fn = 85
    99: 11 * 8 + 5, // RCtrl = 93
    100: 12 * 8 + 5, // Left = 101
    101: 13 * 8 + 5, // Down = 109
    102: 14 * 8 + 5, // Right = 117
    88: 13 * 8 + 4, // Up = 108
  };
  if (id in bottomOverrides) return bottomOverrides[id]!;
  if (c < 16 && id !== 15 && id !== 32) {
    return c * 8 + r;
  }
  const rightSideMap: Record<number, number> = {
    15: 54,
    32: 55,
    33: 62,
    34: 63,
    35: 70,
    36: 71,
    54: 78,
    55: 79,
    56: 86,
    57: 87,
    72: 94,
    73: 95,
    74: 102,
    89: 103,
    90: 110,
    91: 111,
    92: 118,
    104: 119,
    105: 126,
  };
  return rightSideMap[id] ?? c * 6 + r;
}

/**
 * Exact 98-key EVision 98 physical layout (17 + 18 + 18 + 16 + 17 + 12 = 98 keys).
 * Fixes right-side alignment, tall 2u '+' (id 57) & 'Num Enter' (id 92), 2u 'Num 0' (id 104),
 * and eliminates the PgUp/PgDn col=16 coordinate collision so all right-side keys render cleanly.
 */
export const EVISION_98_KEYS: KeyDef[] = (() => {
  const NUM_X = 16.35; // Clear indicator LED gutter between main 15u block and 4u numpad
  const list: KeyDef[] = [
    // Row 0 (y = 0, 17 keys): Esc, F1..F12, Del, Ins, PgUp, PgDn (+ Top-Right Knob)
    { id: 0, label: "Esc", row: 0, col: 0, x: 0, y: 0, width: 1, hidUsage: 0x29 },
    { id: 1, label: "F1", row: 0, col: 1, x: 1.5, y: 0, width: 1, hidUsage: 0x3a },
    { id: 2, label: "F2", row: 0, col: 2, x: 2.5, y: 0, width: 1, hidUsage: 0x3b },
    { id: 3, label: "F3", row: 0, col: 3, x: 3.5, y: 0, width: 1, hidUsage: 0x3c },
    { id: 4, label: "F4", row: 0, col: 4, x: 4.5, y: 0, width: 1, hidUsage: 0x3d },
    { id: 5, label: "F5", row: 0, col: 5, x: 5.8, y: 0, width: 1, hidUsage: 0x3e },
    { id: 6, label: "F6", row: 0, col: 6, x: 6.8, y: 0, width: 1, hidUsage: 0x3f },
    { id: 7, label: "F7", row: 0, col: 7, x: 7.8, y: 0, width: 1, hidUsage: 0x40 },
    { id: 8, label: "F8", row: 0, col: 8, x: 8.8, y: 0, width: 1, hidUsage: 0x41 },
    { id: 9, label: "F9", row: 0, col: 9, x: 10.1, y: 0, width: 1, hidUsage: 0x42 },
    { id: 10, label: "F10", row: 0, col: 10, x: 11.1, y: 0, width: 1, hidUsage: 0x43 },
    { id: 11, label: "F11", row: 0, col: 11, x: 12.1, y: 0, width: 1, hidUsage: 0x44 },
    { id: 12, label: "F12", row: 0, col: 12, x: 13.1, y: 0, width: 1, hidUsage: 0x45 },
    { id: 13, label: "Del", row: 0, col: 14, x: 14.35, y: 0, width: 1, hidUsage: 0x4c },
    { id: 14, label: "Ins", row: 0, col: 15, x: NUM_X, y: 0, width: 1, hidUsage: 0x49 },
    { id: 15, label: "PgUp", row: 0, col: 16, x: NUM_X + 1, y: 0, width: 1, hidUsage: 0x4b },
    { id: 32, label: "PgDn", row: 0, col: 17, x: NUM_X + 2, y: 0, width: 1, hidUsage: 0x4e },

    // Row 1 (y = 1.15, 18 keys): ~, 1..0, -, =, Back(2u), Num, /, *, -
    { id: 16, label: "~", row: 1, col: 0, x: 0, y: 1.15, width: 1, hidUsage: 0x35 },
    { id: 17, label: "1", row: 1, col: 1, x: 1, y: 1.15, width: 1, hidUsage: 0x1e },
    { id: 18, label: "2", row: 1, col: 2, x: 2, y: 1.15, width: 1, hidUsage: 0x1f },
    { id: 19, label: "3", row: 1, col: 3, x: 3, y: 1.15, width: 1, hidUsage: 0x20 },
    { id: 20, label: "4", row: 1, col: 4, x: 4, y: 1.15, width: 1, hidUsage: 0x21 },
    { id: 21, label: "5", row: 1, col: 5, x: 5, y: 1.15, width: 1, hidUsage: 0x22 },
    { id: 22, label: "6", row: 1, col: 6, x: 6, y: 1.15, width: 1, hidUsage: 0x23 },
    { id: 23, label: "7", row: 1, col: 7, x: 7, y: 1.15, width: 1, hidUsage: 0x24 },
    { id: 24, label: "8", row: 1, col: 8, x: 8, y: 1.15, width: 1, hidUsage: 0x25 },
    { id: 25, label: "9", row: 1, col: 9, x: 9, y: 1.15, width: 1, hidUsage: 0x26 },
    { id: 26, label: "0", row: 1, col: 10, x: 10, y: 1.15, width: 1, hidUsage: 0x27 },
    { id: 27, label: "-", row: 1, col: 11, x: 11, y: 1.15, width: 1, hidUsage: 0x2d },
    { id: 28, label: "=", row: 1, col: 12, x: 12, y: 1.15, width: 1, hidUsage: 0x2e },
    { id: 29, label: "Back", row: 1, col: 13, x: 13, y: 1.15, width: 2, hidUsage: 0x2a },
    { id: 33, label: "Num", row: 1, col: 17, x: NUM_X, y: 1.15, width: 1, hidUsage: 0x53 },
    { id: 34, label: "/", row: 1, col: 18, x: NUM_X + 1, y: 1.15, width: 1, hidUsage: 0x54 },
    { id: 35, label: "*", row: 1, col: 19, x: NUM_X + 2, y: 1.15, width: 1, hidUsage: 0x55 },
    { id: 36, label: "-", row: 1, col: 20, x: NUM_X + 3, y: 1.15, width: 1, hidUsage: 0x56 },

    // Row 2 (y = 2.15, 18 keys): Tab(1.5), Q..P, [, ], \, Num7..9, Tall Num+(1x2u)
    { id: 37, label: "Tab", row: 2, col: 0, x: 0, y: 2.15, width: 1.5, hidUsage: 0x2b },
    { id: 38, label: "Q", row: 2, col: 1, x: 1.5, y: 2.15, width: 1, hidUsage: 0x14 },
    { id: 39, label: "W", row: 2, col: 2, x: 2.5, y: 2.15, width: 1, hidUsage: 0x1a },
    { id: 40, label: "E", row: 2, col: 3, x: 3.5, y: 2.15, width: 1, hidUsage: 0x08 },
    { id: 41, label: "R", row: 2, col: 4, x: 4.5, y: 2.15, width: 1, hidUsage: 0x15 },
    { id: 42, label: "T", row: 2, col: 5, x: 5.5, y: 2.15, width: 1, hidUsage: 0x17 },
    { id: 43, label: "Y", row: 2, col: 6, x: 6.5, y: 2.15, width: 1, hidUsage: 0x1c },
    { id: 44, label: "U", row: 2, col: 7, x: 7.5, y: 2.15, width: 1, hidUsage: 0x18 },
    { id: 45, label: "I", row: 2, col: 8, x: 8.5, y: 2.15, width: 1, hidUsage: 0x0c },
    { id: 46, label: "O", row: 2, col: 9, x: 9.5, y: 2.15, width: 1, hidUsage: 0x12 },
    { id: 47, label: "P", row: 2, col: 10, x: 10.5, y: 2.15, width: 1, hidUsage: 0x13 },
    { id: 48, label: "[", row: 2, col: 11, x: 11.5, y: 2.15, width: 1, hidUsage: 0x2f },
    { id: 49, label: "]", row: 2, col: 12, x: 12.5, y: 2.15, width: 1, hidUsage: 0x30 },
    { id: 50, label: "\\", row: 2, col: 13, x: 13.5, y: 2.15, width: 1.5, hidUsage: 0x31 },
    { id: 54, label: "7", row: 2, col: 17, x: NUM_X, y: 2.15, width: 1, hidUsage: 0x5f },
    { id: 55, label: "8", row: 2, col: 18, x: NUM_X + 1, y: 2.15, width: 1, hidUsage: 0x60 },
    { id: 56, label: "9", row: 2, col: 19, x: NUM_X + 2, y: 2.15, width: 1, hidUsage: 0x61 },
    { id: 57, label: "+", row: 2, col: 20, x: NUM_X + 3, y: 2.15, width: 1, height: 2, tall: true, hidUsage: 0x57 },

    // Row 3 (y = 3.15, 16 keys): Caps(1.75), A..L, ;, ', Enter(2.25), Num4..6 (+ bottom half of Num+)
    { id: 58, label: "Caps", row: 3, col: 0, x: 0, y: 3.15, width: 1.75, hidUsage: 0x39 },
    { id: 59, label: "A", row: 3, col: 1, x: 1.75, y: 3.15, width: 1, hidUsage: 0x04 },
    { id: 60, label: "S", row: 3, col: 2, x: 2.75, y: 3.15, width: 1, hidUsage: 0x16 },
    { id: 61, label: "D", row: 3, col: 3, x: 3.75, y: 3.15, width: 1, hidUsage: 0x07 },
    { id: 62, label: "F", row: 3, col: 4, x: 4.75, y: 3.15, width: 1, hidUsage: 0x09 },
    { id: 63, label: "G", row: 3, col: 5, x: 5.75, y: 3.15, width: 1, hidUsage: 0x0a },
    { id: 64, label: "H", row: 3, col: 6, x: 6.75, y: 3.15, width: 1, hidUsage: 0x0b },
    { id: 65, label: "J", row: 3, col: 7, x: 7.75, y: 3.15, width: 1, hidUsage: 0x0d },
    { id: 66, label: "K", row: 3, col: 8, x: 8.75, y: 3.15, width: 1, hidUsage: 0x0e },
    { id: 67, label: "L", row: 3, col: 9, x: 9.75, y: 3.15, width: 1, hidUsage: 0x0f },
    { id: 68, label: ";", row: 3, col: 10, x: 10.75, y: 3.15, width: 1, hidUsage: 0x33 },
    { id: 69, label: "'", row: 3, col: 11, x: 11.75, y: 3.15, width: 1, hidUsage: 0x34 },
    { id: 71, label: "Enter", row: 3, col: 13, x: 12.75, y: 3.15, width: 2.25, hidUsage: 0x28 },
    { id: 72, label: "4", row: 3, col: 17, x: NUM_X, y: 3.15, width: 1, hidUsage: 0x5c },
    { id: 73, label: "5", row: 3, col: 18, x: NUM_X + 1, y: 3.15, width: 1, hidUsage: 0x5d },
    { id: 74, label: "6", row: 3, col: 19, x: NUM_X + 2, y: 3.15, width: 1, hidUsage: 0x5e },

    // Row 4 (y = 4.15, 17 keys): LShift(2.25), Z..M, ,, ., /, RShift(1.75), Up(nested 14.15), Num1..3, Tall NumEnt(1x2u)
    { id: 75, label: "Shift", row: 4, col: 0, x: 0, y: 4.15, width: 2.25, hidUsage: 0xe1 },
    { id: 76, label: "Z", row: 4, col: 1, x: 2.25, y: 4.15, width: 1, hidUsage: 0x1d },
    { id: 77, label: "X", row: 4, col: 2, x: 3.25, y: 4.15, width: 1, hidUsage: 0x1b },
    { id: 78, label: "C", row: 4, col: 3, x: 4.25, y: 4.15, width: 1, hidUsage: 0x06 },
    { id: 79, label: "V", row: 4, col: 4, x: 5.25, y: 4.15, width: 1, hidUsage: 0x19 },
    { id: 80, label: "B", row: 4, col: 5, x: 6.25, y: 4.15, width: 1, hidUsage: 0x05 },
    { id: 81, label: "N", row: 4, col: 6, x: 7.25, y: 4.15, width: 1, hidUsage: 0x11 },
    { id: 82, label: "M", row: 4, col: 7, x: 8.25, y: 4.15, width: 1, hidUsage: 0x10 },
    { id: 83, label: ",", row: 4, col: 8, x: 9.25, y: 4.15, width: 1, hidUsage: 0x36 },
    { id: 84, label: ".", row: 4, col: 9, x: 10.25, y: 4.15, width: 1, hidUsage: 0x37 },
    { id: 85, label: "/", row: 4, col: 10, x: 11.25, y: 4.15, width: 1, hidUsage: 0x38 },
    { id: 86, label: "Shift", row: 4, col: 11, x: 12.25, y: 4.15, width: 1.75, hidUsage: 0xe5 },
    { id: 88, label: "↑", row: 4, col: 15, x: 14.15, y: 4.28, width: 1, hidUsage: 0x52 },
    { id: 89, label: "1", row: 4, col: 17, x: NUM_X, y: 4.15, width: 1, hidUsage: 0x59 },
    { id: 90, label: "2", row: 4, col: 18, x: NUM_X + 1, y: 4.15, width: 1, hidUsage: 0x5a },
    { id: 91, label: "3", row: 4, col: 19, x: NUM_X + 2, y: 4.15, width: 1, hidUsage: 0x5b },
    { id: 92, label: "Ent", row: 4, col: 20, x: NUM_X + 3, y: 4.15, width: 1, height: 2, tall: true, hidUsage: 0x58 },

    // Row 5 (y = 5.15, 12 keys): Ctrl..Alt, Space(6.25), Alt, Fn, Ctrl, Left, Down, Right, Num0(2u), Num.(1u)
    { id: 93, label: "Ctrl", row: 5, col: 0, x: 0, y: 5.15, width: 1.25, hidUsage: 0xe0 },
    { id: 94, label: "Win", row: 5, col: 1, x: 1.25, y: 5.15, width: 1.25, hidUsage: 0xe3 },
    { id: 95, label: "Alt", row: 5, col: 2, x: 2.5, y: 5.15, width: 1.25, hidUsage: 0xe2 },
    { id: 96, label: "Space", row: 5, col: 6, x: 3.75, y: 5.15, width: 6.25, hidUsage: 0x2c },
    { id: 97, label: "Alt", row: 5, col: 10, x: 10.0, y: 5.15, width: 1, hidUsage: 0xe6 },
    { id: 98, label: "Fn", row: 5, col: 11, x: 11.0, y: 5.15, width: 1, hidUsage: null },
    { id: 99, label: "Ctrl", row: 5, col: 12, x: 12.0, y: 5.15, width: 1, hidUsage: 0xe4 },
    { id: 100, label: "←", row: 5, col: 13, x: 13.15, y: 5.28, width: 1, hidUsage: 0x50 },
    { id: 101, label: "↓", row: 5, col: 14, x: 14.15, y: 5.28, width: 1, hidUsage: 0x51 },
    { id: 102, label: "→", row: 5, col: 15, x: 15.15, y: 5.28, width: 1, hidUsage: 0x4f },
    { id: 104, label: "0", row: 5, col: 18, x: NUM_X, y: 5.15, width: 2, hidUsage: 0x62 },
    { id: 105, label: ".", row: 5, col: 19, x: NUM_X + 2, y: 5.15, width: 1, hidUsage: 0x63 },
  ];

  return list.map((k) => {
    const ledIndex = computeLedForHive98(k.id, k.row, k.col);
    // Nav/Numpad right-side keys (col >= 16 or id in [15,32]) use free-slot fallback on Hive 98 unless hardware verified
    const isFallbackRight = k.id === 15 || k.id === 32 || k.col >= 17;
    return {
      ...k,
      height: k.height ?? 1,
      ledIndex,
      matrixRow: k.row,
      matrixCol: k.col,
      mappingStatus: isFallbackRight ? "mapped" : "verified",
    };
  });
})();

export const VISIBLE_KEY_IDS = new Set(EVISION_98_KEYS.map((k) => k.id));

/**
 * Exact 80-key 75% tri-mode physical layout aligned with trimode_matrix.py KEY_ID_TO_SWARM_MATRIX.
 */
const SWARM_MATRIX_MAP: Record<number, number> = {
  0: 0, 1: 12, 2: 18, 3: 24, 4: 30, 5: 36, 6: 42, 7: 48, 8: 54, 9: 60, 10: 66, 11: 72, 12: 78,
  16: 1, 17: 7, 18: 13, 19: 19, 20: 25, 21: 31, 22: 37, 23: 43, 24: 49, 25: 55, 26: 61, 27: 67, 28: 73, 29: 79, 13: 91,
  37: 2, 38: 8, 39: 14, 40: 20, 41: 26, 42: 32, 43: 38, 44: 44, 45: 50, 46: 56, 47: 62, 48: 68, 49: 74, 50: 80, 15: 92,
  58: 3, 59: 9, 60: 15, 61: 21, 62: 27, 63: 33, 64: 39, 65: 45, 66: 51, 67: 57, 68: 63, 69: 69, 71: 81, 32: 93,
  75: 4, 76: 10, 77: 16, 78: 22, 79: 28, 80: 34, 81: 40, 82: 46, 83: 52, 84: 58, 85: 64, 86: 82, 88: 88, 87: 94,
  93: 5, 94: 11, 95: 17, 96: 35, 97: 53, 98: 59, 100: 83, 101: 89, 102: 95,
};

export const TRIMODE_75_KEYS: KeyDef[] = ([
  // Row 0 (13 keys + Knob)
  { id: 0, label: "Esc", row: 0, col: 0, x: 0, y: 0, width: 1, hidUsage: 0x29 },
  { id: 1, label: "F1", row: 0, col: 2, x: 1.5, y: 0, width: 1, hidUsage: 0x3a },
  { id: 2, label: "F2", row: 0, col: 3, x: 2.5, y: 0, width: 1, hidUsage: 0x3b },
  { id: 3, label: "F3", row: 0, col: 4, x: 3.5, y: 0, width: 1, hidUsage: 0x3c },
  { id: 4, label: "F4", row: 0, col: 5, x: 4.5, y: 0, width: 1, hidUsage: 0x3d },
  { id: 5, label: "F5", row: 0, col: 6, x: 5.85, y: 0, width: 1, hidUsage: 0x3e },
  { id: 6, label: "F6", row: 0, col: 7, x: 6.85, y: 0, width: 1, hidUsage: 0x3f },
  { id: 7, label: "F7", row: 0, col: 8, x: 7.85, y: 0, width: 1, hidUsage: 0x40 },
  { id: 8, label: "F8", row: 0, col: 9, x: 8.85, y: 0, width: 1, hidUsage: 0x41 },
  { id: 9, label: "F9", row: 0, col: 10, x: 10.2, y: 0, width: 1, hidUsage: 0x42 },
  { id: 10, label: "F10", row: 0, col: 11, x: 11.2, y: 0, width: 1, hidUsage: 0x43 },
  { id: 11, label: "F11", row: 0, col: 12, x: 12.2, y: 0, width: 1, hidUsage: 0x44 },
  { id: 12, label: "F12", row: 0, col: 13, x: 13.2, y: 0, width: 1, hidUsage: 0x45 },

  // Row 1 (15 keys)
  { id: 16, label: "~", row: 1, col: 0, x: 0, y: 1.15, width: 1, hidUsage: 0x35 },
  { id: 17, label: "1", row: 1, col: 1, x: 1, y: 1.15, width: 1, hidUsage: 0x1e },
  { id: 18, label: "2", row: 1, col: 2, x: 2, y: 1.15, width: 1, hidUsage: 0x1f },
  { id: 19, label: "3", row: 1, col: 3, x: 3, y: 1.15, width: 1, hidUsage: 0x20 },
  { id: 20, label: "4", row: 1, col: 4, x: 4, y: 1.15, width: 1, hidUsage: 0x21 },
  { id: 21, label: "5", row: 1, col: 5, x: 5, y: 1.15, width: 1, hidUsage: 0x22 },
  { id: 22, label: "6", row: 1, col: 6, x: 6, y: 1.15, width: 1, hidUsage: 0x23 },
  { id: 23, label: "7", row: 1, col: 7, x: 7, y: 1.15, width: 1, hidUsage: 0x24 },
  { id: 24, label: "8", row: 1, col: 8, x: 8, y: 1.15, width: 1, hidUsage: 0x25 },
  { id: 25, label: "9", row: 1, col: 9, x: 9, y: 1.15, width: 1, hidUsage: 0x26 },
  { id: 26, label: "0", row: 1, col: 10, x: 10, y: 1.15, width: 1, hidUsage: 0x27 },
  { id: 27, label: "-", row: 1, col: 11, x: 11, y: 1.15, width: 1, hidUsage: 0x2d },
  { id: 28, label: "=", row: 1, col: 12, x: 12, y: 1.15, width: 1, hidUsage: 0x2e },
  { id: 29, label: "Back", row: 1, col: 13, x: 13, y: 1.15, width: 2, hidUsage: 0x2a },
  { id: 13, label: "Del", row: 1, col: 15, x: 15.25, y: 1.15, width: 1, hidUsage: 0x4c },

  // Row 2 (15 keys)
  { id: 37, label: "Tab", row: 2, col: 0, x: 0, y: 2.15, width: 1.5, hidUsage: 0x2b },
  { id: 38, label: "Q", row: 2, col: 1, x: 1.5, y: 2.15, width: 1, hidUsage: 0x14 },
  { id: 39, label: "W", row: 2, col: 2, x: 2.5, y: 2.15, width: 1, hidUsage: 0x1a },
  { id: 40, label: "E", row: 2, col: 3, x: 3.5, y: 2.15, width: 1, hidUsage: 0x08 },
  { id: 41, label: "R", row: 2, col: 4, x: 4.5, y: 2.15, width: 1, hidUsage: 0x15 },
  { id: 42, label: "T", row: 2, col: 5, x: 5.5, y: 2.15, width: 1, hidUsage: 0x17 },
  { id: 43, label: "Y", row: 2, col: 6, x: 6.5, y: 2.15, width: 1, hidUsage: 0x1c },
  { id: 44, label: "U", row: 2, col: 7, x: 7.5, y: 2.15, width: 1, hidUsage: 0x18 },
  { id: 45, label: "I", row: 2, col: 8, x: 8.5, y: 2.15, width: 1, hidUsage: 0x0c },
  { id: 46, label: "O", row: 2, col: 9, x: 9.5, y: 2.15, width: 1, hidUsage: 0x12 },
  { id: 47, label: "P", row: 2, col: 10, x: 10.5, y: 2.15, width: 1, hidUsage: 0x13 },
  { id: 48, label: "[", row: 2, col: 11, x: 11.5, y: 2.15, width: 1, hidUsage: 0x2f },
  { id: 49, label: "]", row: 2, col: 12, x: 12.5, y: 2.15, width: 1, hidUsage: 0x30 },
  { id: 50, label: "\\", row: 2, col: 14, x: 13.5, y: 2.15, width: 1.5, hidUsage: 0x31 },
  { id: 15, label: "PgUp", row: 2, col: 15, x: 15.25, y: 2.15, width: 1, hidUsage: 0x4b },

  // Row 3 (14 keys)
  { id: 58, label: "Caps", row: 3, col: 0, x: 0, y: 3.15, width: 1.75, hidUsage: 0x39 },
  { id: 59, label: "A", row: 3, col: 1, x: 1.75, y: 3.15, width: 1, hidUsage: 0x04 },
  { id: 60, label: "S", row: 3, col: 2, x: 2.75, y: 3.15, width: 1, hidUsage: 0x16 },
  { id: 61, label: "D", row: 3, col: 3, x: 3.75, y: 3.15, width: 1, hidUsage: 0x07 },
  { id: 62, label: "F", row: 3, col: 4, x: 4.75, y: 3.15, width: 1, hidUsage: 0x09 },
  { id: 63, label: "G", row: 3, col: 5, x: 5.75, y: 3.15, width: 1, hidUsage: 0x0a },
  { id: 64, label: "H", row: 3, col: 6, x: 6.75, y: 3.15, width: 1, hidUsage: 0x0b },
  { id: 65, label: "J", row: 3, col: 7, x: 7.75, y: 3.15, width: 1, hidUsage: 0x0d },
  { id: 66, label: "K", row: 3, col: 8, x: 8.75, y: 3.15, width: 1, hidUsage: 0x0e },
  { id: 67, label: "L", row: 3, col: 9, x: 9.75, y: 3.15, width: 1, hidUsage: 0x0f },
  { id: 68, label: ";", row: 3, col: 10, x: 10.75, y: 3.15, width: 1, hidUsage: 0x33 },
  { id: 69, label: "'", row: 3, col: 11, x: 11.75, y: 3.15, width: 1, hidUsage: 0x34 },
  { id: 71, label: "Enter", row: 3, col: 13, x: 12.75, y: 3.15, width: 2.25, hidUsage: 0x28 },
  { id: 32, label: "PgDn", row: 3, col: 15, x: 15.25, y: 3.15, width: 1, hidUsage: 0x4e },

  // Row 4 (14 keys)
  { id: 75, label: "Shift", row: 4, col: 0, x: 0, y: 4.15, width: 2.25, hidUsage: 0xe1 },
  { id: 76, label: "Z", row: 4, col: 1, x: 2.25, y: 4.15, width: 1, hidUsage: 0x1d },
  { id: 77, label: "X", row: 4, col: 2, x: 3.25, y: 4.15, width: 1, hidUsage: 0x1b },
  { id: 78, label: "C", row: 4, col: 3, x: 4.25, y: 4.15, width: 1, hidUsage: 0x06 },
  { id: 79, label: "V", row: 4, col: 4, x: 5.25, y: 4.15, width: 1, hidUsage: 0x19 },
  { id: 80, label: "B", row: 4, col: 5, x: 6.25, y: 4.15, width: 1, hidUsage: 0x05 },
  { id: 81, label: "N", row: 4, col: 6, x: 7.25, y: 4.15, width: 1, hidUsage: 0x11 },
  { id: 82, label: "M", row: 4, col: 7, x: 8.25, y: 4.15, width: 1, hidUsage: 0x10 },
  { id: 83, label: ",", row: 4, col: 8, x: 9.25, y: 4.15, width: 1, hidUsage: 0x36 },
  { id: 84, label: ".", row: 4, col: 9, x: 10.25, y: 4.15, width: 1, hidUsage: 0x37 },
  { id: 85, label: "/", row: 4, col: 10, x: 11.25, y: 4.15, width: 1, hidUsage: 0x38 },
  { id: 86, label: "Shift", row: 4, col: 11, x: 12.25, y: 4.15, width: 1.75, hidUsage: 0xe5 },
  { id: 88, label: "↑", row: 4, col: 14, x: 14.1, y: 4.25, width: 1, hidUsage: 0x52 },
  { id: 87, label: "End", row: 4, col: 15, x: 15.25, y: 4.15, width: 1, hidUsage: 0x4d },

  // Row 5 (9 keys)
  { id: 93, label: "Ctrl", row: 5, col: 0, x: 0, y: 5.15, width: 1.25, hidUsage: 0xe0 },
  { id: 94, label: "Win", row: 5, col: 1, x: 1.25, y: 5.15, width: 1.25, hidUsage: 0xe3 },
  { id: 95, label: "Alt", row: 5, col: 2, x: 2.5, y: 5.15, width: 1.25, hidUsage: 0xe2 },
  { id: 96, label: "Space", row: 5, col: 6, x: 3.75, y: 5.15, width: 6.25, hidUsage: 0x2c },
  { id: 97, label: "Alt", row: 5, col: 9, x: 10.0, y: 5.15, width: 1, hidUsage: 0xe6 },
  { id: 98, label: "Fn", row: 5, col: 10, x: 11.0, y: 5.15, width: 1, hidUsage: null },
  { id: 100, label: "←", row: 5, col: 13, x: 13.1, y: 5.25, width: 1, hidUsage: 0x50 },
  { id: 101, label: "↓", row: 5, col: 14, x: 14.1, y: 5.25, width: 1, hidUsage: 0x51 },
  { id: 102, label: "→", row: 5, col: 15, x: 15.25, y: 5.25, width: 1, hidUsage: 0x4f },
] as Omit<KeyDef, "height">[]).map((k) => ({
  ...k,
  height: 1,
  ledIndex: SWARM_MATRIX_MAP[k.id] ?? null,
  matrixRow: k.row,
  matrixCol: k.col,
  mappingStatus: "verified" as const,
  zoneIndex: getKeyZoneIndex(k as KeyDef),
}));

export const SWARM_VISIBLE_KEY_IDS = new Set(TRIMODE_75_KEYS.map((k) => k.id));

// Standard 61-key 60% ANSI layout (exact 15u width per row, compact LED 0..60)
export const KEYS_60: KeyDef[] = (() => {
  const rows: Omit<KeyDef, "height" | "ledIndex" | "matrixRow" | "matrixCol" | "mappingStatus">[] = [
    // Row 0 (14 keys)
    { id: 0, label: "Esc", row: 0, col: 0, x: 0, y: 0, width: 1, hidUsage: 0x29 },
    ...EVISION_98_KEYS.filter((k) => k.row === 1 && k.col >= 1 && k.col <= 13).map((k) => ({
      ...k,
      row: 0,
      y: 0,
    })),
    // Row 1 (14 keys)
    ...EVISION_98_KEYS.filter((k) => k.row === 2 && k.col <= 13).map((k) => ({
      ...k,
      row: 1,
      y: 1,
    })),
    // Row 2 (13 keys)
    ...EVISION_98_KEYS.filter((k) => k.row === 3 && k.col <= 13).map((k) => ({
      ...k,
      row: 2,
      y: 2,
    })),
    // Row 3 (12 keys with standard 2.75u RShift ending at x=15)
    ...EVISION_98_KEYS.filter((k) => k.row === 4 && k.col <= 11).map((k) => ({
      ...k,
      row: 3,
      y: 3,
      width: k.id === 86 ? 2.75 : k.width,
    })),
    // Row 4 (8 bottom keys: 1.25u x 7 + 6.25u Space = 15.0u)
    { id: 93, label: "Ctrl", row: 4, col: 0, x: 0, y: 4, width: 1.25, hidUsage: 0xe0 },
    { id: 94, label: "Win", row: 4, col: 1, x: 1.25, y: 4, width: 1.25, hidUsage: 0xe3 },
    { id: 95, label: "Alt", row: 4, col: 2, x: 2.5, y: 4, width: 1.25, hidUsage: 0xe2 },
    { id: 96, label: "Space", row: 4, col: 6, x: 3.75, y: 4, width: 6.25, hidUsage: 0x2c },
    { id: 97, label: "Alt", row: 4, col: 10, x: 10.0, y: 4, width: 1.25, hidUsage: 0xe6 },
    { id: 98, label: "Fn", row: 4, col: 11, x: 11.25, y: 4, width: 1.25, hidUsage: null },
    { id: 103, label: "Menu", row: 4, col: 12, x: 12.5, y: 4, width: 1.25, hidUsage: 0x65 },
    { id: 99, label: "Ctrl", row: 4, col: 13, x: 13.75, y: 4, width: 1.25, hidUsage: 0xe4 },
  ];
  return rows.map((k, idx) => ({
    ...k,
    height: 1,
    ledIndex: idx,
    matrixRow: k.row,
    matrixCol: k.col,
    mappingStatus: "mapped" as const,
  }));
})();

// Compact 67-key 65% ANSI layout (Esc + Del/PgUp/PgDn/End nav column + arrows, compact LED 0..66)
export const KEYS_65: KeyDef[] = TRIMODE_75_KEYS.filter((k) => k.row >= 1).map((k, idx) => ({
  ...k,
  label: k.id === 16 ? "Esc" : k.label,
  hidUsage: k.id === 16 ? 0x29 : k.hidUsage,
  row: k.row - 1,
  y: Math.round((k.y - 1.15) * 100) / 100,
  height: k.height ?? 1,
  ledIndex: idx,
  matrixRow: k.row - 1,
  matrixCol: k.col,
  mappingStatus: "mapped" as const,
  zoneIndex: getKeyZoneIndex(k),
}));

// Standard 87-key 80% / TKL layout (exact ANSI main + full 3x2 nav/arrows with unique LEDs 0..86)
export const KEYS_TKL: KeyDef[] = (() => {
  const row0Main = EVISION_98_KEYS.filter((k) => k.row === 0 && k.col <= 12);
  const block60 = KEYS_60.map((k) => ({
    ...k,
    id: k.id === 0 ? 16 : k.id,
    label: k.id === 0 ? "~" : k.label,
    hidUsage: k.id === 0 ? 0x35 : k.hidUsage,
    row: k.row + 1,
    y: k.y + 1.15,
  }));
  const tklNav: Omit<KeyDef, "ledIndex" | "matrixRow" | "matrixCol" | "mappingStatus">[] = [
    { id: 31, label: "PrtSc", row: 0, col: 14, x: 15.35, y: 0, width: 1, height: 1, hidUsage: 0x46 },
    { id: 53, label: "ScrLk", row: 0, col: 15, x: 16.35, y: 0, width: 1, height: 1, hidUsage: 0x47 },
    { id: 70, label: "Pause", row: 0, col: 16, x: 17.35, y: 0, width: 1, height: 1, hidUsage: 0x48 },
    { id: 14, label: "Ins", row: 1, col: 14, x: 15.35, y: 1.15, width: 1, height: 1, hidUsage: 0x49 },
    { id: 30, label: "Home", row: 1, col: 15, x: 16.35, y: 1.15, width: 1, height: 1, hidUsage: 0x4a },
    { id: 15, label: "PgUp", row: 1, col: 16, x: 17.35, y: 1.15, width: 1, height: 1, hidUsage: 0x4b },
    { id: 51, label: "Del", row: 2, col: 14, x: 15.35, y: 2.15, width: 1, height: 1, hidUsage: 0x4c },
    { id: 52, label: "End", row: 2, col: 15, x: 16.35, y: 2.15, width: 1, height: 1, hidUsage: 0x4d },
    { id: 32, label: "PgDn", row: 2, col: 16, x: 17.35, y: 2.15, width: 1, height: 1, hidUsage: 0x4e },
    { id: 88, label: "↑", row: 4, col: 15, x: 16.35, y: 4.15, width: 1, height: 1, hidUsage: 0x52 },
    { id: 100, label: "←", row: 5, col: 14, x: 15.35, y: 5.15, width: 1, height: 1, hidUsage: 0x50 },
    { id: 101, label: "↓", row: 5, col: 15, x: 16.35, y: 5.15, width: 1, height: 1, hidUsage: 0x51 },
    { id: 102, label: "→", row: 5, col: 16, x: 17.35, y: 5.15, width: 1, height: 1, hidUsage: 0x4f },
  ];
  return [...row0Main, ...block60, ...tklNav].map((k, idx) => ({
    ...k,
    height: k.height ?? 1,
    ledIndex: idx,
    matrixRow: k.row,
    matrixCol: k.col,
    mappingStatus: "mapped" as const,
  }));
})();

// Compact 96% layout (tightened gutter with zero arrow/numpad collision)
export const KEYS_96: KeyDef[] = EVISION_98_KEYS.map((k) => ({
  ...k,
  x: k.x >= 16.35 ? Math.round((k.x - 0.15) * 100) / 100 : k.x,
  mappingStatus: "mapped" as const,
}));

// Standard 104-key 100% Full-Size layout (TKL + 4-col numpad, zero overlaps, LEDs 0..103)
export const KEYS_100: KeyDef[] = (() => {
  const NX = 18.75;
  const numpad = EVISION_98_KEYS.filter((k) => k.row >= 1 && k.col >= 17).map((k) => {
    const colOffset = k.id === 104 ? 0 : k.col - 17;
    const matCol = k.id === 104 ? 17 : k.col;
    return {
      ...k,
      col: matCol,
      x: NX + colOffset,
    };
  });
  return [...KEYS_TKL, ...numpad].map((k, idx) => ({
    ...k,
    height: k.height ?? 1,
    ledIndex: idx,
    matrixRow: k.row,
    matrixCol: k.col,
    mappingStatus: "mapped" as const,
  }));
})();

// Split Ergonomic 61-key layout (two separated halves around 1.5u center split + dual spacebars)
export const KEYS_SPLIT: KeyDef[] = (() => {
  const base = KEYS_60.filter((k) => k.id !== 103); // Replace Menu with right-half Spacebar so split keeps 61 keys
  const shifted = base.map((k) => {
    if (k.id === 96) {
      return { ...k, width: 3.0 };
    }
    const isRight = k.col >= 6;
    return {
      ...k,
      x: isRight ? k.x + 1.5 : k.x,
    };
  });
  const rightSpace: KeyDef = {
    id: 104,
    label: "Space R",
    row: 4,
    col: 7,
    x: 8.25,
    y: 4,
    width: 3.25,
    height: 1,
    hidUsage: 0x2c,
  };
  return [...shifted, rightSpace].map((k, idx) => ({
    ...k,
    height: k.height ?? 1,
    ledIndex: idx,
    matrixRow: k.row,
    matrixCol: k.col,
    mappingStatus: "mapped" as const,
  }));
})();

// Lenovo LOQ 4-Zone Laptop Keyboard profile (retains 4 hardware lighting zones)
export const LENOVO_LOQ_KEYS: KeyDef[] = TRIMODE_75_KEYS.map((k) => {
  const zi = getKeyZoneIndex(k);
  return {
    ...k,
    ledIndex: zi, // Physical controller exposes 4 hardware zones (0..3)
    mappingStatus: "verified" as const,
    zoneIndex: zi,
  };
});

export const KEYBOARD_PROFILES: Record<KeyboardModel, KeyboardProfile> = {
  evision_98: {
    id: "evision_98",
    name: "98% EVision RGB",
    formFactor: "98%",
    description: "98-key EVision V2 (0x320F:0x5055) + Top-Right Rotary Knob",
    expectedKeyCount: 98,
    hasRotaryKnob: true,
    maxCols: 21,
    keys: EVISION_98_KEYS,
    supportedBridges: ["native-bridge", "webhid", "simulation"],
  },
  trimode_75: {
    id: "trimode_75",
    name: "75% Tri-Mode RGB",
    formFactor: "75%",
    description: "80-key Tri-Mode (Wired / 2.4G / Bluetooth) + Rotary Knob",
    expectedKeyCount: 80,
    hasRotaryKnob: true,
    maxCols: 16,
    keys: TRIMODE_75_KEYS,
    supportedBridges: ["native-bridge", "webhid", "simulation"],
  },
  lenovo_loq: {
    id: "lenovo_loq",
    name: "Lenovo LOQ 4-Zone",
    formFactor: "laptop-4zone",
    description: "Lenovo LOQ / Legion ITE 8295 4-Zone RGB + Color Calibration Wheel",
    expectedKeyCount: 80,
    isZonedRgb: true,
    zoneCount: 4,
    maxCols: 16,
    keys: LENOVO_LOQ_KEYS,
    supportedBridges: ["native-bridge", "simulation"],
  },
  generic_60: {
    id: "generic_60",
    name: "Compact 60% ANSI",
    formFactor: "60%",
    description: "61-key compact 60% standard layout",
    expectedKeyCount: 61,
    maxCols: 14,
    keys: KEYS_60,
    supportedBridges: ["webhid", "simulation"],
  },
  generic_65: {
    id: "generic_65",
    name: "Compact 65% ANSI",
    formFactor: "65%",
    description: "67-key 65% with dedicated nav column & arrows",
    expectedKeyCount: 67,
    maxCols: 16,
    keys: KEYS_65,
    supportedBridges: ["webhid", "simulation"],
  },
  generic_tkl: {
    id: "generic_tkl",
    name: "Tenkeyless 80% (TKL)",
    formFactor: "80%",
    description: "87-key Tenkeyless layout with full nav cluster",
    expectedKeyCount: 87,
    maxCols: 17,
    keys: KEYS_TKL,
    supportedBridges: ["webhid", "simulation"],
  },
  generic_96: {
    id: "generic_96",
    name: "Compact 96% Full-Numpad",
    formFactor: "96%",
    description: "98-key condensed 96% grid without chassis gap",
    expectedKeyCount: 98,
    maxCols: 21,
    keys: KEYS_96,
    supportedBridges: ["webhid", "simulation"],
  },
  generic_100: {
    id: "generic_100",
    name: "Full-Size 100% ANSI (104-Key)",
    formFactor: "100%",
    description: "Full 104-key layout with dedicated TKL cluster and numpad",
    expectedKeyCount: 104,
    maxCols: 23,
    keys: KEYS_100,
    supportedBridges: ["webhid", "simulation"],
  },
  split_ergo: {
    id: "split_ergo",
    name: "Split Ergonomic (61-Key)",
    formFactor: "split",
    description: "Two-half separated ergonomic key matrix",
    expectedKeyCount: 61,
    maxCols: 16,
    keys: KEYS_SPLIT,
    supportedBridges: ["webhid", "simulation"],
  },
  custom: {
    id: "custom",
    name: "Custom User Layout",
    formFactor: "custom",
    description: "User-calibrated custom layout & hardware LED mapping",
    expectedKeyCount: 98,
    maxCols: 21,
    keys: EVISION_98_KEYS,
    supportedBridges: ["native-bridge", "webhid", "simulation"],
  },
};

export function getKeysForModel(model: KeyboardModel, customKeys?: KeyDef[]): KeyDef[] {
  if (model === "custom" && customKeys && customKeys.length > 0) return customKeys;
  return (KEYBOARD_PROFILES[model] ?? KEYBOARD_PROFILES.evision_98).keys;
}

export function getKeyZoneIndex(key: KeyDef): number {
  if (typeof key.zoneIndex === "number") return Math.max(0, Math.min(3, key.zoneIndex));
  return Math.min(3, Math.floor(Math.max(0, key.col) / 4));
}

/**
 * Audit a keyboard layout for missing keys, duplicate physical IDs, duplicate LED indices,
 * overlapping matrix coordinates, invalid HID codes, and unverified/unsupported LED mappings.
 */
export function validateKeyboardLayout(
  keys: KeyDef[],
  options: {
    expectedCount?: number;
    allowSharedZones?: boolean;
    requiredIds?: number[];
    maxLedIndex?: number;
  } = {}
): LayoutValidationReport {
  const expectedKeys = options.expectedCount ?? keys.length;
  const maxLedIndex = options.maxLedIndex ?? 127;
  const seenIds = new Map<number, number>();
  const seenLeds = new Map<number, number[]>();
  const seenMatrix = new Map<string, number[]>();

  const duplicatePhysicalIds: number[] = [];
  const invalidHidUsages: number[] = [];
  const unverifiedIds: number[] = [];
  const unsupportedLedIds: number[] = [];
  const keyStatuses: Record<number, MappingStatus> = {};

  for (const k of keys) {
    seenIds.set(k.id, (seenIds.get(k.id) ?? 0) + 1);
    if (seenIds.get(k.id) === 2) duplicatePhysicalIds.push(k.id);

    const mKey = `${k.matrixRow ?? k.row}:${k.matrixCol ?? k.col}`;
    const list = seenMatrix.get(mKey) ?? [];
    list.push(k.id);
    seenMatrix.set(mKey, list);

    if (
      k.ledIndex === null ||
      k.ledIndex === undefined ||
      !Number.isInteger(k.ledIndex) ||
      k.ledIndex < 0 ||
      k.ledIndex > maxLedIndex
    ) {
      unsupportedLedIds.push(k.id);
    } else if (!options.allowSharedZones) {
      const ledOwners = seenLeds.get(k.ledIndex) ?? [];
      ledOwners.push(k.id);
      seenLeds.set(k.ledIndex, ledOwners);
    }

    if (typeof k.hidUsage === "number" && (k.hidUsage < 0 || k.hidUsage > 0xff || !Number.isInteger(k.hidUsage))) {
      invalidHidUsages.push(k.id);
    }

    if (k.mappingStatus === "unverified") {
      unverifiedIds.push(k.id);
    }
  }

  const duplicateLedIndices: number[] = [];
  const dupLedKeySet = new Set<number>();
  for (const [led, owners] of seenLeds.entries()) {
    if (owners.length > 1) {
      duplicateLedIndices.push(led);
      for (const kid of owners) dupLedKeySet.add(kid);
    }
  }

  const duplicateMatrixCoords: string[] = [];
  const dupMatKeySet = new Set<number>();
  for (const [coord, owners] of seenMatrix.entries()) {
    if (owners.length > 1) {
      duplicateMatrixCoords.push(coord);
      for (const kid of owners) dupMatKeySet.add(kid);
    }
  }

  const dupPhysSet = new Set(duplicatePhysicalIds);
  const unsupSet = new Set(unsupportedLedIds);
  for (const k of keys) {
    if (dupPhysSet.has(k.id) || dupLedKeySet.has(k.id) || dupMatKeySet.has(k.id)) {
      keyStatuses[k.id] = "duplicate";
    } else if (unsupSet.has(k.id) || k.mappingStatus === "unsupported") {
      keyStatuses[k.id] = "unsupported";
    } else if (k.mappingStatus === "missing") {
      keyStatuses[k.id] = "missing";
    } else if (k.mappingStatus === "unverified") {
      keyStatuses[k.id] = "unverified";
    } else {
      keyStatuses[k.id] = k.mappingStatus ?? "verified";
    }
  }

  const presentIds = new Set(keys.map((k) => k.id));
  const missingIds = (options.requiredIds ?? []).filter((req) => !presentIds.has(req));
  if (keys.length < expectedKeys && missingIds.length === 0) {
    // Flag deficit synthetically if expected count exceeds provided key count
    for (let idx = 0; idx < expectedKeys - keys.length; idx++) {
      missingIds.push(-(idx + 1));
    }
  }

  const valid =
    keys.length === expectedKeys &&
    missingIds.length === 0 &&
    duplicatePhysicalIds.length === 0 &&
    duplicateLedIndices.length === 0 &&
    duplicateMatrixCoords.length === 0 &&
    unsupportedLedIds.length === 0 &&
    invalidHidUsages.length === 0;

  return {
    valid,
    totalKeys: keys.length,
    expectedKeys,
    missingIds,
    duplicatePhysicalIds,
    duplicateLedIndices,
    duplicateMatrixCoords,
    invalidHidUsages,
    unverifiedIds,
    unsupportedLedIds,
    keyStatuses,
    summary: valid
      ? `Validated ${keys.length}/${expectedKeys} keys (${unverifiedIds.length === 0 ? "all LEDs mapped" : `${unverifiedIds.length} unverified`})`
      : `Issues detected: missing=${missingIds.length}, dupKeys=${duplicatePhysicalIds.length}, dupLEDs=${duplicateLedIndices.length}, dupMatrix=${duplicateMatrixCoords.length}, unsupported=${unsupportedLedIds.length}`,
  };
}

/**
 * Reconcile a layout's LED indices and status against a live hardware bridge keyId->led table.
 */
export function reconcileBridgeLayout(
  keys: KeyDef[],
  keyIdToLed?: Record<number, number>
): KeyDef[] {
  if (!keyIdToLed) return keys;
  return keys.map((k) => {
    const hwLed = keyIdToLed[k.id];
    if (typeof hwLed !== "number" || !Number.isInteger(hwLed) || hwLed < 0) {
      return k;
    }
    return {
      ...k,
      ledIndex: hwLed,
      matrixRow: k.matrixRow ?? k.row,
      matrixCol: k.matrixCol ?? k.col,
      mappingStatus: "verified" as const,
    };
  });
}

/**
 * Automatically repair missing or colliding LED indices and matrix coordinates in a layout.
 */
export function repairKeyboardLayout(keys: KeyDef[], allowSharedZones = false): KeyDef[] {
  const usedLeds = new Set<number>();
  let nextFree = 0;
  const allocLed = () => {
    while (usedLeds.has(nextFree)) nextFree++;
    usedLeds.add(nextFree);
    return nextFree;
  };
  return keys.map((k) => {
    const rawLed = k.ledIndex;
    const isValid =
      typeof rawLed === "number" &&
      Number.isInteger(rawLed) &&
      rawLed >= 0 &&
      rawLed <= 127 &&
      (allowSharedZones || !usedLeds.has(rawLed));
    const led = isValid
      ? rawLed
      : allowSharedZones
        ? getKeyZoneIndex(k)
        : allocLed();
    if (isValid && !allowSharedZones) {
      usedLeds.add(led);
    }
    return {
      ...k,
      ledIndex: led,
      matrixRow: k.row,
      matrixCol: k.col,
      mappingStatus: !isValid ? ("mapped" as const) : k.mappingStatus ?? ("mapped" as const),
    };
  });
}

export function createDefaultChannelMap(fillHex = "#0F172A"): Record<number, string> {
  const map: Record<number, string> = {};
  for (let i = 0; i < TOTAL_CHANNELS; i++) {
    map[i] = fillHex;
  }
  return map;
}

export { USAGES_ROW0 };
