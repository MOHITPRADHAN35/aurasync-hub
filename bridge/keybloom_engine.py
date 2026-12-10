#!/usr/bin/env python3
"""
=============================================================================
 KeyBloom for 98% EVision RGB
 Ported from alexbayerl/KeyBloom (Rust + OpenRGB) -> Direct 98% EVision USB HID
=============================================================================
Features exact KeyBloom algorithms:
 - Screen capture divided into customizable vertical segments
 - HSV shortest-path hue interpolation (no muddy gray transitions!)
 - Configurable brightness and saturation boost factors
 - Color change thresholding and debounce filtering
 - Multi-zone modes: 21-Column (Full Matrix), 5-Zone (G213 Classic), 7-Zone, 2D Grid
 - Live ANSI TrueColor terminal preview & non-blocking hotkey tuning
"""

import sys
import os
import time
import math
import colorsys
import json
import ctypes
from ctypes import wintypes
import threading

try:
    import msvcrt
    WINDOWS_KEYBOARD = True
except ImportError:
    WINDOWS_KEYBOARD = False

import hid

# Ensure UTF-8 output on Windows terminal
if sys.platform == "win32":
    try:
        os.system("")  # Enables ANSI escape sequences in Windows conhost/wt
    except Exception:
        pass

# =============================================================================
# 98% EVISION HARDWARE PROTOCOL & MAPPING
# =============================================================================
EVISION_VID = 0x320F
EVISION_98_PID = 0x5055
EVISION_USAGE_PAGE = 0xFF1C

CMD_READ_CAPABILITIES = 0x03
CMD_SEND_DYNAMIC_COLORS = 0x12
CMD_END_DYNAMIC_COLORS = 0x13
CMD_END_CONFIGURE = 0x02

NA = 0xFFFFFFFF
EVISION_V2_MATRIX = [
    # Row 0: ESC, F1-F12, PrtSc, Pause
    [  0,  NA,   1,   2,   3,   4,   5,   6,   7,   8,   9,  10,  11,  12,  13,  14,  15,  NA,  NA,  NA,  NA ],
    # Row 1: `~, 1..0, -, =, Backspace, Ins, Home, PgUp, NumLock, /, *, -
    [ 16,  17,  18,  19,  20,  21,  22,  23,  24,  25,  26,  27,  28,  29,  30,  31,  32,  33,  34,  35,  36 ],
    # Row 2: Tab, Q..P, [, ], \, Del, End, PgDn, Num7, Num8, Num9, +
    [ 37,  38,  39,  40,  41,  42,  43,  44,  45,  46,  47,  48,  49,  50,  51,  52,  53,  54,  55,  56,  57 ],
    # Row 3: CapsLock, A..L, ;, ', Enter, Num4, Num5, Num6
    [ 58,  59,  60,  61,  62,  63,  64,  65,  66,  67,  68,  69,  70,  71,  NA,  NA,  NA,  72,  73,  74,  NA ],
    # Row 4: LShift, Z..M, ,, ., /, RShift, Up, Num1, Num2, Num3, NumEnter
    [ 75,  76,  77,  78,  79,  80,  81,  82,  83,  84,  85,  86,  NA,  87,  NA,  88,  NA,  89,  90,  91,  92 ],
    # Row 5: LCtrl, Win, LAlt, Space, RAlt, Fn, Menu, RCtrl, Left, Down, Right, Num0, Num.
    [ 93,  94,  95,  NA,  NA,  NA,  96,  NA,  NA,  NA,  97,  98,  99, 100, 101, 102, 103,  NA, 104, 105,  NA ]
]

EVISION_MAP = [
    0, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72, 78, 84, 90, 96,
    1, 7, 13, 19, 25, 31, 37, 43, 49, 55, 61, 67, 73, 79, 85, 91, 97, 103, 109, 115, 121,
    2, 8, 14, 20, 26, 32, 38, 44, 50, 56, 62, 68, 74, 80, 86, 92, 98, 104, 110, 116, 122,
    3, 9, 15, 21, 27, 33, 39, 45, 51, 57, 63, 69, 75, 81, 105, 111, 117,
    4, 10, 16, 22, 28, 34, 40, 46, 52, 58, 64, 70, 82, 94, 106, 112, 118, 124,
    5, 11, 17, 41, 65, 71, 77, 83, 89, 95, 101, 113, 119
]


class Evision98Keyboard:
    def __init__(self, vid=EVISION_VID, pid=EVISION_98_PID):
        self.vid = vid
        self.pid = pid
        self.dev = None
        self.map_size = 128

    def connect(self):
        target_path = None
        for d in hid.enumerate(self.vid, self.pid):
            if d['usage_page'] == EVISION_USAGE_PAGE:
                target_path = d['path']
                break

        if not target_path:
            raise RuntimeError(f"EVision 98 keyboard with usage page {hex(EVISION_USAGE_PAGE)} not found.")

        self.dev = hid.device()
        self.dev.open_path(target_path)

        caps = self.query(CMD_READ_CAPABILITIES, 0, size=7)
        if caps and len(caps) >= 7 and caps[0] == 0xAA and caps[1] == 0x55:
            self.map_size = caps[5]

    def query(self, cmd, offset, idata=None, size=None):
        if not self.dev:
            return None
        if size is None:
            size = len(idata) if idata else 0

        pkt = bytearray(64)
        pkt[0] = 4
        pkt[3] = cmd
        pkt[4] = size
        pkt[5] = offset & 0xFF
        pkt[6] = (offset >> 8) & 0xFF

        if idata:
            pkt[8:8 + len(idata)] = idata

        chksum = sum(pkt[3:]) & 0xFFFF
        pkt[1] = chksum & 0xFF
        pkt[2] = (chksum >> 8) & 0xFF

        self.dev.write(pkt)
        resp = self.dev.read(64, timeout_ms=40)
        if not resp or len(resp) < 8 or resp[7] != 0:
            return None

        out_size = resp[4]
        return bytes(resp[8:8 + out_size])

    def write_chunked(self, cmd, offset, data):
        data_bytes = bytes(data)
        idx = 0
        total = len(data_bytes)
        while idx < total:
            chunk = data_bytes[idx:idx + 56]
            self.query(cmd, offset + idx, chunk)
            idx += len(chunk)
            time.sleep(0.001)

    def send_direct_buffer(self, rgb_buf):
        self.write_chunked(CMD_SEND_DYNAMIC_COLORS, 0, rgb_buf)

    def end_direct(self):
        try:
            self.query(CMD_END_DYNAMIC_COLORS, 0)
            self.query(CMD_END_CONFIGURE, 0)
        except Exception:
            pass

    def close(self):
        if self.dev:
            try:
                self.end_direct()
                self.dev.close()
            except Exception:
                pass
            self.dev = None


# =============================================================================
# HIGH-SPEED GDI SCREEN SAMPLER (DPI-Aware, Low CPU)
# =============================================================================
class GDIFastSampler:
    def __init__(self, cols=21, rows=6):
        self.cols = cols
        self.rows = rows
        self.user32 = ctypes.windll.user32
        self.gdi32 = ctypes.windll.gdi32

        # Attach to interactive desktop session
        hwinsta = self.user32.OpenWindowStationW('WinSta0', False, 0x37F)
        if hwinsta:
            self.user32.SetProcessWindowStation(hwinsta)
        hdesk = self.user32.OpenDesktopW('default', 0, False, 0x1FF)
        if hdesk:
            self.user32.SetThreadDesktop(hdesk)

        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            pass

        self.sw = self.user32.GetSystemMetrics(0)
        self.sh = self.user32.GetSystemMetrics(1)

        self.hdc_screen = self.user32.GetDC(0)
        self.hdc_mem = self.gdi32.CreateCompatibleDC(self.hdc_screen)

        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [
                ('biSize', wintypes.DWORD),
                ('biWidth', wintypes.LONG),
                ('biHeight', wintypes.LONG),
                ('biPlanes', wintypes.WORD),
                ('biBitCount', wintypes.WORD),
                ('biCompression', wintypes.DWORD),
                ('biSizeImage', wintypes.DWORD),
                ('biXPelsPerMeter', wintypes.LONG),
                ('biYPelsPerMeter', wintypes.LONG),
                ('biClrUsed', wintypes.DWORD),
                ('biClrImportant', wintypes.DWORD)
            ]

        class BITMAPINFO(ctypes.Structure):
            _fields_ = [
                ('bmiHeader', BITMAPINFOHEADER),
                ('bmiColors', wintypes.DWORD * 3)
            ]

        bmi = BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = cols
        bmi.bmiHeader.biHeight = -rows  # Top-down DIB
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 24
        bmi.bmiHeader.biCompression = 0

        self.p_bits = ctypes.c_void_p()
        self.hbm = self.gdi32.CreateDIBSection(self.hdc_screen, ctypes.byref(bmi), 0, ctypes.byref(self.p_bits), 0, 0)
        self.old_bm = self.gdi32.SelectObject(self.hdc_mem, self.hbm)

        self.gdi32.SetStretchBltMode(self.hdc_mem, 3)  # COLORONCOLOR point-sample (avoids HALFTONE GPU stall)

        self.row_stride = ((cols * 3 + 3) & ~3)
        self.total_bytes = self.row_stride * rows

    def capture_grid(self):
        self.gdi32.StretchBlt(
            self.hdc_mem, 0, 0, self.cols, self.rows,
            self.hdc_screen, 0, 0, self.sw, self.sh,
            0x00CC0020  # SRCCOPY
        )
        raw = ctypes.string_at(self.p_bits.value, self.total_bytes)

        grid = []
        for r in range(self.rows):
            base = r * self.row_stride
            grid.append([
                (raw[base + c * 3 + 2], raw[base + c * 3 + 1], raw[base + c * 3])
                for c in range(self.cols)
            ])
        return grid

    def close(self):
        try:
            self.gdi32.SelectObject(self.hdc_mem, self.old_bm)
            self.gdi32.DeleteObject(self.hbm)
            self.gdi32.DeleteDC(self.hdc_mem)
            self.user32.ReleaseDC(0, self.hdc_screen)
        except Exception:
            pass


# =============================================================================
# KEYBLOOM COLOR UTILS (Faithful port of KeyBloom color_utils.rs)
# =============================================================================
def rgb_to_hsv(r_u8, g_u8, b_u8):
    rf = r_u8 / 255.0
    gf = g_u8 / 255.0
    bf = b_u8 / 255.0
    return colorsys.rgb_to_hsv(rf, gf, bf)  # Returns (h in 0..1, s in 0..1, v in 0..1)

def hsv_to_rgb(h, s, v):
    rf, gf, bf = colorsys.hsv_to_rgb(h % 1.0, max(0.0, min(1.0, s)), max(0.0, min(1.0, v)))
    return int(round(rf * 255.0)), int(round(gf * 255.0)), int(round(bf * 255.0))

def increase_brightness(r, g, b, factor):
    """Port of KeyBloom's increase_brightness: scales HSV Value by factor, clamped to 1.0"""
    h, s, v = rgb_to_hsv(r, g, b)
    new_v = min(1.0, v * factor)
    return hsv_to_rgb(h, s, new_v)

def adjust_saturation(r, g, b, factor):
    """
    Enhanced vibrance & saturation expansion:
    Expands low and medium saturation aggressively using a power curve (s^0.50 * factor),
    making subtle screen tints burst into full, rich, vibrant LED colors!
    """
    h, s, v = rgb_to_hsv(r, g, b)
    if s > 0.01:
        # Non-linear boost: low saturation gets lifted dramatically
        boosted_s = math.pow(s, 0.50) * (factor / 2.5)
        new_s = max(0.0, min(1.0, boosted_s))
    else:
        new_s = s
    return hsv_to_rgb(h, new_s, v)

def interpolate_color_hsv(start_rgb, end_rgb, t):
    """
    Port of KeyBloom's signature interpolate_color_hsv:
    Interpolates in HSV space using the shortest angular path around the color wheel.
    Avoids dull muddy gray/brown transitions during color shifts!
    """
    s_h, s_s, s_v = rgb_to_hsv(*start_rgb)
    e_h, e_s, e_v = rgb_to_hsv(*end_rgb)

    # Hue angles in degrees (0..360)
    sh_deg = s_h * 360.0
    eh_deg = e_h * 360.0
    delta_hue = eh_deg - sh_deg

    # Shortest angular path
    if delta_hue > 180.0:
        delta_hue -= 360.0
    elif delta_hue < -180.0:
        delta_hue += 360.0

    interp_h_deg = (sh_deg + delta_hue * t) % 360.0
    interp_h = interp_h_deg / 360.0
    interp_s = max(0.0, min(1.0, s_s + (e_s - s_s) * t))
    interp_v = max(0.0, min(1.0, s_v + (e_v - s_v) * t))

    return hsv_to_rgb(interp_h, interp_s, interp_v)


# =============================================================================
# KEYBLOOM CONFIGURATION
# =============================================================================
CONFIG_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "keybloom_config.json")

DEFAULT_CONFIG = {
    "zone_mode": "21_columns",      # Options: '21_columns', '5_zones', '7_zones', '2d_grid'
    "brightness_factor": 5.0,        # KeyBloom default: 5.0
    "saturation_factor": 6.5,        # Ultra-vivid saturation boost
    "transition_steps": 8,           # Steps per color transition
    "transition_delay_ms": 12,       # Milliseconds per interpolation step
    "frame_delay_ms": 60,            # Frame capture interval (~16 FPS)
    "color_change_threshold": 0.04,  # Euclidean threshold for significant change
    "debounce_duration_ms": 250,     # Debounce limit between transitions
    "min_brightness_floor": 40       # Minimum ambient brightness so keys don't go dark
}

def load_config():
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r") as f:
                cfg = json.load(f)
                res = DEFAULT_CONFIG.copy()
                res.update(cfg)
                return res
        except Exception:
            pass
    return DEFAULT_CONFIG.copy()

def save_config(cfg):
    try:
        with open(CONFIG_FILE, "w") as f:
            json.dump(cfg, f, indent=4)
    except Exception:
        pass


# =============================================================================
# KEYBLOOM CORE ENGINE
# =============================================================================
class KeyBloomEngine:
    def __init__(self, config):
        self.config = config
        self.kb = Evision98Keyboard()
        self.sampler = GDIFastSampler(cols=21, rows=6)
        self.running = True
        self.zone_modes = ["21_columns", "5_zones", "7_zones", "2d_grid"]
        self.speed_presets = [
            ("Smooth (KeyBloom Default)", 10, 15),
            ("Fast / Responsive", 5, 8),
            ("Instantaneous", 1, 0),
            ("Cinematic Flow", 16, 20)
        ]
        self.speed_idx = 0

    def print_banner(self):
        os.system("cls" if os.name == "nt" else "clear")
        print("\033[95m" + "╔" + "═" * 68 + "╗")
        print("║       🌺  AURASYNC KEYBLOOM ENGINE (RGB SCREEN SYNC)        ║")
        print("║   Reverse Engineered from alexbayerl/KeyBloom (HSV Bloom)    ║")
        print("╚" + "═" * 68 + "╝" + "\033[0m")
        print(f"  \033[96mZone Layout:\033[0m  {self.config['zone_mode'].upper()} (21-key matrix mapping)")
        print(f"  \033[93mBrightness:\033[0m   {self.config['brightness_factor']:.1f}x  |  \033[92mSaturation:\033[0m {self.config['saturation_factor']:.1f}x")
        print(f"  \033[94mTransition:\033[0m   {self.config['transition_steps']} steps @ {self.config['transition_delay_ms']}ms  |  \033[95mDebounce:\033[0m {self.config['debounce_duration_ms']}ms")
        print("─" * 70)
        print("  \033[97mInteractive Controls:\033[0m")
        print("    [+] / [-]  Adjust Brightness Factor (current: %.1fx)" % self.config['brightness_factor'])
        print("    [[] / []]  Adjust Saturation Factor (current: %.1fx)" % self.config['saturation_factor'])
        print("    [Z]        Cycle Zones (21-Col -> 5-Zone G213 -> 7-Zone -> 2D Grid)")
        print("    [S]        Cycle Speed Preset (%s)" % self.speed_presets[self.speed_idx][0])
        print("    [Q]        Quit & Cleanly Restore Keyboard")
        print("─" * 70)
        print("  \033[90mStreaming HSV KeyBloom Ambilight to USB Interface 1 (0x320F:0x5055)...\033[0m\n")

    def handle_keyboard_input(self):
        if not WINDOWS_KEYBOARD:
            return
        while self.running:
            try:
                if msvcrt.kbhit():
                    ch = msvcrt.getch()
                    # Handle special keys / arrows
                    if ch in (b'\x00', b'\xe0'):
                        msvcrt.getch()
                        continue
                    key = ch.decode('ascii', errors='ignore').lower()

                    if key == 'q' or ch == b'\x1b':  # Q or ESC
                        self.running = False
                        break
                    elif key in ('+', '='):
                        self.config['brightness_factor'] = round(min(10.0, self.config['brightness_factor'] + 0.5), 1)
                        save_config(self.config)
                        self.print_banner()
                    elif key in ('-', '_'):
                        self.config['brightness_factor'] = round(max(1.0, self.config['brightness_factor'] - 0.5), 1)
                        save_config(self.config)
                        self.print_banner()
                    elif key == ']':
                        self.config['saturation_factor'] = round(min(8.0, self.config['saturation_factor'] + 0.5), 1)
                        save_config(self.config)
                        self.print_banner()
                    elif key == '[':
                        self.config['saturation_factor'] = round(max(1.0, self.config['saturation_factor'] - 0.5), 1)
                        save_config(self.config)
                        self.print_banner()
                    elif key == 'z':
                        cur_idx = self.zone_modes.index(self.config['zone_mode']) if self.config['zone_mode'] in self.zone_modes else 0
                        self.config['zone_mode'] = self.zone_modes[(cur_idx + 1) % len(self.zone_modes)]
                        save_config(self.config)
                        self.print_banner()
                    elif key == 's':
                        self.speed_idx = (self.speed_idx + 1) % len(self.speed_presets)
                        name, steps, delay = self.speed_presets[self.speed_idx]
                        self.config['transition_steps'] = steps
                        self.config['transition_delay_ms'] = delay
                        save_config(self.config)
                        self.print_banner()
                time.sleep(0.05)
            except Exception:
                time.sleep(0.05)

    def extract_target_colors(self, grid):
        """
        Processes captured 21x6 screen grid according to selected Zone Mode,
        applying KeyBloom's brightness and saturation boosts.
        """
        mode = self.config['zone_mode']
        bf = self.config['brightness_factor']
        sf = self.config['saturation_factor']
        min_floor = self.config['min_brightness_floor']

        if mode == "21_columns":
            # 21 vertical columns averaged over the 6 vertical rows
            col_colors = []
            for c in range(21):
                tot_r = sum(grid[r][c][0] for r in range(6)) // 6
                tot_g = sum(grid[r][c][1] for r in range(6)) // 6
                tot_b = sum(grid[r][c][2] for r in range(6)) // 6

                # KeyBloom pipeline: brightness -> saturation
                br, bg, bb = increase_brightness(tot_r, tot_g, tot_b, bf)
                sr, sg, sb = adjust_saturation(br, bg, bb, sf)

                # Floor check for dark ambient lighting
                if max(sr, sg, sb) < min_floor:
                    sr = max(sr, min_floor)
                    sg = max(sg, min_floor)
                    sb = max(sb, min_floor)
                col_colors.append((sr, sg, sb))
            return col_colors

        elif mode == "5_zones":
            # Exact 5-zone emulation (like KeyBloom's Logitech G213 preset)
            # 21 columns split into 5 horizontal slices: [4, 4, 4, 4, 5]
            slice_bounds = [0, 4, 8, 12, 16, 21]
            zone_colors = []
            for z in range(5):
                start, end = slice_bounds[z], slice_bounds[z + 1]
                count = (end - start) * 6
                tot_r = sum(grid[r][c][0] for r in range(6) for c in range(start, end)) // count
                tot_g = sum(grid[r][c][1] for r in range(6) for c in range(start, end)) // count
                tot_b = sum(grid[r][c][2] for r in range(6) for c in range(start, end)) // count

                br, bg, bb = increase_brightness(tot_r, tot_g, tot_b, bf)
                sr, sg, sb = adjust_saturation(br, bg, bb, sf)
                if max(sr, sg, sb) < min_floor:
                    sr, sg, sb = max(sr, min_floor), max(sg, min_floor), max(sb, min_floor)
                zone_colors.append((sr, sg, sb))

            # Expand 5 zones back to 21 columns for keyboard mapping
            expanded = []
            for c in range(21):
                z_idx = min(4, int(c * 5 / 21))
                expanded.append(zone_colors[z_idx])
            return expanded

        elif mode == "7_zones":
            # 7 gaming zones (3 columns per zone)
            expanded = []
            for z in range(7):
                start, end = z * 3, (z + 1) * 3
                count = 3 * 6
                tot_r = sum(grid[r][c][0] for r in range(6) for c in range(start, end)) // count
                tot_g = sum(grid[r][c][1] for r in range(6) for c in range(start, end)) // count
                tot_b = sum(grid[r][c][2] for r in range(6) for c in range(start, end)) // count

                br, bg, bb = increase_brightness(tot_r, tot_g, tot_b, bf)
                sr, sg, sb = adjust_saturation(br, bg, bb, sf)
                if max(sr, sg, sb) < min_floor:
                    sr, sg, sb = max(sr, min_floor), max(sg, min_floor), max(sb, min_floor)
                for _ in range(3):
                    expanded.append((sr, sg, sb))
            return expanded

        elif mode == "2d_grid":
            # Per-cell 2D grid (returns a 21-element list of 6-tuples for per-key fidelity)
            grid_colors = []
            for c in range(21):
                col_cells = []
                for r in range(6):
                    pr, pg, pb = grid[r][c]
                    br, bg, bb = increase_brightness(pr, pg, pb, bf)
                    sr, sg, sb = adjust_saturation(br, bg, bb, sf)
                    if max(sr, sg, sb) < min_floor:
                        sr, sg, sb = max(sr, min_floor), max(sg, min_floor), max(sb, min_floor)
                    col_cells.append((sr, sg, sb))
                grid_colors.append(col_cells)
            return grid_colors

        return [(min_floor, min_floor, min_floor)] * 21

    def render_to_keyboard(self, colors):
        """Builds EVision V2 HID buffer and writes directly to 98% EVision keyboard."""
        buf = bytearray(3 * self.kb.map_size)
        mode = self.config['zone_mode']

        if mode == "2d_grid":
            for r in range(6):
                for c in range(21):
                    key_id = EVISION_V2_MATRIX[r][c]
                    if key_id != NA and key_id < len(EVISION_MAP):
                        buf_idx = EVISION_MAP[key_id] * 3
                        if buf_idx + 2 < len(buf):
                            r_c, g_c, b_c = colors[c][r]
                            buf[buf_idx] = r_c
                            buf[buf_idx + 1] = g_c
                            buf[buf_idx + 2] = b_c
        else:
            for r in range(6):
                for c in range(21):
                    key_id = EVISION_V2_MATRIX[r][c]
                    if key_id != NA and key_id < len(EVISION_MAP):
                        buf_idx = EVISION_MAP[key_id] * 3
                        if buf_idx + 2 < len(buf):
                            r_c, g_c, b_c = colors[c]
                            buf[buf_idx] = r_c
                            buf[buf_idx + 1] = g_c
                            buf[buf_idx + 2] = b_c

        self.kb.send_direct_buffer(buf)

    def draw_terminal_preview(self, colors):
        """Draws a live ANSI truecolor preview bar in the console."""
        mode = self.config['zone_mode']
        bar = "  \033[97mScreen Zones:\033[0m "
        if mode == "2d_grid":
            # Show middle row
            for c in range(21):
                r, g, b = colors[c][2]
                bar += f"\033[48;2;{r};{g};{b}m \033[0m"
        else:
            for c in range(21):
                r, g, b = colors[c]
                bar += f"\033[48;2;{r};{g};{b}m \033[0m"
        print(f"\r{bar}  [FPS: ~{int(1000 / max(1, self.config['frame_delay_ms']))}]", end="", flush=True)

    def run(self):
        self.kb.connect()
        self.print_banner()

        # Start background input listener for interactive hotkeys
        input_thread = threading.Thread(target=self.handle_keyboard_input, daemon=True)
        input_thread.start()

        # Current display colors (for HSV interpolation)
        current_colors = None
        last_transition_time = 0
        last_send_time = 0
        last_mode = self.config['zone_mode']
        thresh_sq = (self.config['color_change_threshold'] * 255.0) ** 2

        try:
            while self.running:
                loop_start = time.time()

                grid = self.sampler.capture_grid()
                target_colors = self.extract_target_colors(grid)

                mode = self.config['zone_mode']
                now_ms = int(time.time() * 1000)

                # Reset state cleanly if zone mode changed (prevents 2D/1D shape mismatch)
                if mode != last_mode or current_colors is None:
                    current_colors = target_colors
                    self.render_to_keyboard(current_colors)
                    last_mode = mode
                    last_transition_time = now_ms
                    last_send_time = now_ms
                    self.draw_terminal_preview(current_colors)
                    continue

                # Check if significant color change occurred (KeyBloom threshold check)
                changed = False
                if mode == "2d_grid":
                    changed = True
                else:
                    for i in range(21):
                        dr = target_colors[i][0] - current_colors[i][0]
                        dg = target_colors[i][1] - current_colors[i][1]
                        db = target_colors[i][2] - current_colors[i][2]
                        if (dr * dr + dg * dg + db * db) > thresh_sq:
                            changed = True
                            break

                debounce_passed = (now_ms - last_transition_time) >= self.config['debounce_duration_ms']

                if changed and debounce_passed:
                    steps = max(1, self.config['transition_steps'])
                    delay_s = self.config['transition_delay_ms'] / 1000.0

                    if mode == "2d_grid" or steps == 1:
                        current_colors = target_colors
                        self.render_to_keyboard(current_colors)
                    else:
                        # Perform KeyBloom signature HSV shortest-path interpolation
                        for step in range(1, steps + 1):
                            if not self.running:
                                break
                            t = step / float(steps)
                            step_colors = []
                            for i in range(21):
                                interp = interpolate_color_hsv(current_colors[i], target_colors[i], t)
                                step_colors.append(interp)

                            self.render_to_keyboard(step_colors)
                            if delay_s > 0:
                                time.sleep(delay_s)

                        current_colors = target_colors

                    now_ms = int(time.time() * 1000)
                    last_transition_time = now_ms
                    last_send_time = now_ms
                    self.draw_terminal_preview(current_colors)
                elif (now_ms - last_send_time) >= 200:
                    # Keepalive heartbeat: EVision 98 MCU reverts to default hardware mode
                    # if it does not receive a 0x12 dynamic packet within its watchdog timeout.
                    self.render_to_keyboard(current_colors)
                    last_send_time = now_ms

                elapsed = time.time() - loop_start
                sleep_rem = (self.config['frame_delay_ms'] / 1000.0) - elapsed
                if sleep_rem > 0:
                    time.sleep(sleep_rem)

        except KeyboardInterrupt:
            pass
        finally:
            print("\n\n[+] Shutting down KeyBloom...")
            self.running = False
            self.sampler.close()
            self.kb.end_direct()
            self.kb.close()
            print("[+] Keyboard hardware matrix cleanly restored. Goodbye!\n")


if __name__ == "__main__":
    try:
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        k32.SetPriorityClass.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        k32.SetPriorityClass(k32.GetCurrentProcess(), 0x00004000)
    except Exception:
        pass
    cfg = load_config()
    engine = KeyBloomEngine(cfg)
    engine.run()
