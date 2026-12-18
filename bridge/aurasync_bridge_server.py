#!/usr/bin/env python3
"""
AuraSync Hub - Local USB HID Bridge Server
Listens on http://127.0.0.1:8765 and connects the AuraSync Hub web UI directly
to attached USB HID keyboards and laptop 4-zone/white backlights.

Endpoints:
  GET  /api/status            -> Hardware connection status, active mode, brightness
  GET  /api/layout            -> Detected device key/LED index layout
  GET  /api/preview           -> Live per-key RGB snapshot matching physical hardware
  POST /api/mode              -> Switch mode & parameters (keybloom, ambilight, visualizer, banner, custom, off)
  POST /api/custom-keys       -> Set per-key custom hex colors { keys: { "0": "#RRGGBB", ... }, brightness: 100 }
  POST /api/keybloom-pulse    -> Trigger a reactive effect at normalized coordinates
  GET/POST /api/loq-calibration
  GET/POST /api/external-calibration
  POST /api/calibration-test   -> Temporarily display one test color or spectrum on one keyboard
  POST /api/laptop-capability -> Override auto-detected RGB vs white-backlit laptop capability
  POST /api/reset             -> Stop streaming & restore hardware default lighting
"""

import atexit
from collections import deque
import ctypes
from ctypes import wintypes
from dataclasses import dataclass, field
import json
import math
import os
import re
import signal
import subprocess
import sys
import threading
import time
from urllib.parse import parse_qs, urlsplit
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import hid

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

# When launched silently via pythonw.exe on Windows, sys.stdout/sys.stderr are None;
# attach a small local log file so print() in any driver module never raises AttributeError.
if sys.stdout is None or sys.stderr is None:
    try:
        _log_path = os.path.join(BASE_DIR, "aurasync_bridge.log")
        _log_fh = open(_log_path, "w", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = _log_fh
        if sys.stderr is None:
            sys.stderr = _log_fh
    except Exception:
        pass

from screen_sync import (
    EVISION_MAP,
    EVISION_USAGE_PAGE,
    EVISION_V2_MATRIX,
    EVISION_VID,
    EVISION_98_PID,
    NA,
    AudioBeatTracker,
    Evision98Keyboard,
    apply_color_modulation,
)
from background_keyboard import BackgroundKeyboardInput
from movie_capture import MOVIE_CAPTURE, SceneBrightness
import numpy as np
from keybloom_lighting import KEY_INPUT_POINTS, PRESETS as KEYBLOOM_PRESETS, STROKE_COLORS
from keybloom_lighting import make_sampler as make_keybloom_sampler
from lenovo_spectrum import LegionSpectrumKeyboard
from keybloom_engine import (
    adjust_saturation,
    increase_brightness,
    interpolate_color_hsv,
)
from audio_visualizer import BeatOnsetTracker, get_beat_bar_color
from text_banner import GIANT_LETTERS
from trimode_matrix import (
    KEY_ID_TO_SWARM_MATRIX,
    TriMode75Keyboard,
    SWARM_KEY_GRID,
    find_swarm_device,
)
from lenovo_loq_rgb import (
    CALIBRATION_PRESETS,
    LenovoLOQKeyboard,
    WhiteBacklitLaptopKeyboard,
    _probe_energy_white_backlight,
    calibrate_zone_rgb,
    detect_laptop_backlight_capability,
    find_legion_spectrum_device,
    find_loq_rgb_device,
    load_calibration,
    load_laptop_capability_override,
    save_calibration,
    save_laptop_capability_override,
)

EXTERNAL_CALIBRATION_PATH = os.path.join(BASE_DIR, "external_calibration.json")
EXTERNAL_CALIBRATION_PRESETS = {
    "vivid":            {"rGain": 1.00, "gGain": 0.96, "bGain": 1.00, "gamma": 1.35, "saturation": 1.35},
    "deep_purple_blue": {"rGain": 1.00, "gGain": 0.84, "bGain": 1.00, "gamma": 1.35, "saturation": 1.42},
    "ultra_neon":       {"rGain": 1.00, "gGain": 0.90, "bGain": 1.00, "gamma": 1.55, "saturation": 1.55},
    "warm_balanced":    {"rGain": 1.00, "gGain": 0.90, "bGain": 0.86, "gamma": 1.35, "saturation": 1.25},
    "raw":              {"rGain": 1.00, "gGain": 1.00, "bGain": 1.00, "gamma": 1.00, "saturation": 1.00},
}
DEFAULT_EXTERNAL_CALIBRATION = dict(EXTERNAL_CALIBRATION_PRESETS["vivid"])

FONT_6X5 = {
    'A': ["01110","10001","11111","10001","10001","10001"],
    'B': ["11110","10001","11110","10001","10001","11110"],
    'C': ["01111","10000","10000","10000","10000","01111"],
    'D': ["11110","10001","10001","10001","10001","11110"],
    'E': ["11111","10000","11110","10000","10000","11111"],
    'F': ["11111","10000","11110","10000","10000","10000"],
    'G': ["01111","10000","10011","10001","10001","01111"],
    'H': ["10001","10001","11111","10001","10001","10001"],
    'I': ["11111","00100","00100","00100","00100","11111"],
    'J': ["00111","00010","00010","00010","10010","01100"],
    'K': ["10001","10010","11100","10010","10001","10001"],
    'L': ["10000","10000","10000","10000","10000","11111"],
    'M': ["10001","11011","10101","10001","10001","10001"],
    'N': ["10001","11001","10101","10011","10001","10001"],
    'O': ["01110","10001","10001","10001","10001","01110"],
    'P': ["11110","10001","11110","10000","10000","10000"],
    'Q': ["01110","10001","10001","10101","10010","01101"],
    'R': ["11110","10001","11110","10100","10010","10001"],
    'S': ["01111","10000","01110","00001","00001","11110"],
    'T': ["11111","00100","00100","00100","00100","00100"],
    'U': ["10001","10001","10001","10001","10001","01110"],
    'V': ["10001","10001","10001","10001","01010","00100"],
    'W': ["10001","10001","10001","10101","11011","10001"],
    'X': ["10001","01010","00100","00100","01010","10001"],
    'Y': ["10001","01010","00100","00100","00100","00100"],
    'Z': ["11111","00010","00100","01000","10000","11111"],
    '0': ["01110","10011","10101","11001","10001","01110"],
    '1': ["00100","01100","00100","00100","00100","01110"],
    '2': ["01110","10001","00010","00100","01000","11111"],
    '3': ["11110","00001","01110","00001","00001","11110"],
    '4': ["10010","10010","11111","00010","00010","00010"],
    '5': ["11111","10000","11110","00001","00001","11110"],
    '6': ["01110","10000","11110","10001","10001","01110"],
    '7': ["11111","00001","00010","00100","01000","01000"],
    '8': ["01110","10001","01110","10001","10001","01110"],
    '9': ["01110","10001","01111","00001","00001","01110"],
    ' ': ["00000","00000","00000","00000","00000","00000"],
    '!': ["00100","00100","00100","00100","00000","00100"],
    '-': ["00000","00000","11111","00000","00000","00000"],
}


def hex_to_rgb(hex_str):
    s = str(hex_str).strip().lstrip("#")
    if len(s) != 6:
        return (0, 0, 0)
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except ValueError:
        return (0, 0, 0)


ALLOWED_MODES = frozenset({"keybloom", "ambilight", "visualizer", "banner", "custom", "off"})
ALLOWED_DEVICE_PREFS = frozenset({"auto", "external", "evision_98", "trimode_75", "lenovo_loq", "all"})
MAX_BODY_BYTES = 65536
DEFAULT_ALLOWED_ORIGINS = frozenset({
    "http://127.0.0.1:5179",
    "http://localhost:5179",
    "http://127.0.0.1:4173",
    "http://localhost:4173",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
})


def _get_allowed_origins():
    extra = os.environ.get("AURASYNC_ALLOWED_ORIGINS", "").strip()
    if not extra:
        return DEFAULT_ALLOWED_ORIGINS
    custom = {o.strip().rstrip("/") for o in extra.split(",") if o.strip()}
    return DEFAULT_ALLOWED_ORIGINS | custom


def _clamp_float(val, lo, hi, default):
    try:
        f = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return max(lo, min(hi, f))


def _clamp_int(val, lo, hi, default):
    try:
        f = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return max(lo, min(hi, int(round(f))))


def _sanitize_params(mode, raw_params):
    if not isinstance(raw_params, dict):
        return {}
    p = {}
    if mode == "keybloom":
        zm = str(raw_params.get("zoneMode", "21_columns"))
        p["zoneMode"] = zm if zm in ("21_columns", "5_zones", "7_zones", "2d_grid") else "21_columns"
        preset = str(raw_params.get("lightingPreset", "screen-sync"))
        legacy_scan = preset == "plasma-scan"
        legacy_double = preset == "double-plasma-blades"
        if legacy_scan:
            preset = "plasma-x-scan"
        elif legacy_double:
            preset = "plasma-blades"
        elif preset == "heart-ripple":
            preset = "color-sparks"
        p["lightingPreset"] = preset if preset in KEYBLOOM_PRESETS else "screen-sync"
        p["lightingSpeed"] = _clamp_float(raw_params.get("lightingSpeed"), 0.25, 3.0, 1.0)
        defaults = (
            KEYBLOOM_PRESETS[preset]["colors"] if preset == "plasma-x-scan" or legacy_double else ("#28D6C5", "#AE52FF")
        )
        for key, default, old_color in zip(("lightingColor1", "lightingColor2"), defaults, ("#22E7FF", "#F519BA")):
            value = raw_params.get(key)
            valid = isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value)
            p[key] = value if valid and not legacy_double and not (legacy_scan and value.upper() == old_color) else default
        p["brightnessSync"] = raw_params.get("brightnessSync") is True
        p["brightnessIntensity"] = _clamp_float(raw_params.get("brightnessIntensity"), 0, 100, 75)
        p["brightnessFactor"] = _clamp_float(raw_params.get("brightnessFactor"), 1.0, 10.0, 5.0)
        p["saturationFactor"] = _clamp_float(raw_params.get("saturationFactor"), 1.0, 8.0, 6.5)
        p["colorChangeThreshold"] = _clamp_float(raw_params.get("colorChangeThreshold"), 0.01, 0.25, 0.04)
        p["debounceDurationMs"] = _clamp_int(raw_params.get("debounceDurationMs"), 20, 2000, 250)
        p["transitionSteps"] = _clamp_int(raw_params.get("transitionSteps"), 1, 30, 8)
        p["transitionDelayMs"] = _clamp_int(raw_params.get("transitionDelayMs"), 0, 100, 12)
    elif mode == "ambilight":
        sm = str(raw_params.get("subMode", "gamer-music"))
        p["subMode"] = sm if sm in ("gamer-music", "ambient") else "gamer-music"
        p["vibrance"] = _clamp_float(raw_params.get("vibrance"), 1.0, 5.0, 3.0)
        p["gamma"] = _clamp_float(raw_params.get("gamma"), 0.3, 1.5, 0.65)
        p["minBright"] = _clamp_int(raw_params.get("minBright"), 0, 150, 80)
        p["smoothFactor"] = _clamp_float(raw_params.get("smoothFactor"), 0.05, 1.0, 0.70)
        p["fps"] = _clamp_int(raw_params.get("fps"), 10, 20, 15)
        p["audioPump"] = bool(raw_params.get("audioPump", True))
    elif mode == "visualizer":
        ef = str(raw_params.get("effect", "beat-bars"))
        th = str(raw_params.get("theme", "dj"))
        p["effect"] = ef if ef in ("beat-bars", "v-beat", "pulse-all") else "beat-bars"
        p["theme"] = th if th in ("dj", "neon", "fire", "ice", "custom") else "dj"
        p["sensitivity"] = _clamp_float(raw_params.get("sensitivity"), 0.2, 5.0, 1.4)
        p["decay"] = _clamp_float(raw_params.get("decay"), 0.3, 0.99, 0.85)
        p["peakCaps"] = bool(raw_params.get("peakCaps", True))
        p["customColor1"] = str(raw_params.get("customColor1", "#FF0080"))[:7]
        p["customColor2"] = str(raw_params.get("customColor2", "#00E5FF"))[:7]
    elif mode == "banner":
        st = str(raw_params.get("style", "scroll"))
        cm = str(raw_params.get("colorMode", "rainbow"))
        p["text"] = str(raw_params.get("text", "AURASYNC")).upper()[:32] or "AURASYNC"
        p["style"] = st if st in ("scroll", "giant") else "scroll"
        p["colorMode"] = cm if cm in ("rainbow", "solid", "gradient") else "rainbow"
        p["color1"] = str(raw_params.get("color1", "#FF0080"))[:7]
        p["color2"] = str(raw_params.get("color2", "#00E5FF"))[:7]
        p["speed"] = _clamp_float(raw_params.get("speed"), 1.0, 30.0, 10.0)
        p["spacing"] = _clamp_int(raw_params.get("spacing"), 1, 5, 1)
    return p


# =============================================================================
# HARDWARE LED MATRIX MAPPING (Strictly 128 LEDs = 384 bytes)
# NEVER write > 384 bytes: offsets >= 384 overflow into MCU key-matrix RAM!
# =============================================================================
EVISION_LED_STRIDE = 8
EVISION_BUF_LEDS = 128

# Map cols 0..15 with col * 8 + row (rows 0..5), aligned to EVision 98 physical keys
KEY_ID_TO_LED = {}
for _r in range(6):
    for _c in range(16):
        _kid = EVISION_V2_MATRIX[_r][_c]
        if _kid != NA and _kid not in (87, 103):
            _led = _c * EVISION_LED_STRIDE + _r
            if _led < EVISION_BUF_LEDS:
                KEY_ID_TO_LED[_kid] = _led

# Verified physical bottom row & arrow cluster overrides:
KEY_ID_TO_LED[97] = 9 * 8 + 5    # RAlt = 77
KEY_ID_TO_LED[98] = 10 * 8 + 5   # Fn   = 85
KEY_ID_TO_LED[99] = 11 * 8 + 5   # RCtrl = 93
KEY_ID_TO_LED[100] = 12 * 8 + 5  # Left = 101
KEY_ID_TO_LED[101] = 13 * 8 + 5  # Down = 109
KEY_ID_TO_LED[102] = 14 * 8 + 5  # Right = 117
KEY_ID_TO_LED[88] = 13 * 8 + 4   # Up = 108 (directly above Down)

# Collect ALL free LED indices inside 0..127 (all 32 row-6/7 slots + unused col 14/15 slots)
_USED_LEDS = set(KEY_ID_TO_LED.values())
_FREE_LEDS = [i for i in range(EVISION_BUF_LEDS) if i not in _USED_LEDS]

# Assign every remaining physical key (PgUp=15, PgDn=32, Numpad 33..36, 54..57, 72..74, 89..92, 104, 105)
_NUMPAD_AND_NAV_IDS = [15, 32, 33, 34, 35, 36, 54, 55, 56, 57, 72, 73, 74, 89, 90, 91, 92, 104, 105]
# Prefer row 6/7 slots starting from col 6..15, then col 0..5, then remaining unused slots
_ORDERED_FREE = (
    [c * 8 + r for c in range(6, 16) for r in (6, 7) if (c * 8 + r) in _FREE_LEDS]
    + [i for i in _FREE_LEDS if (i % 8) < 6 or i // 8 < 6]
)
for _idx, _kid in enumerate(_NUMPAD_AND_NAV_IDS):
    if _kid not in KEY_ID_TO_LED and _idx < len(_ORDERED_FREE):
        KEY_ID_TO_LED[_kid] = _ORDERED_FREE[_idx]

# Precompute reverse lookup for spatial filling of any unused 0..127 slots during full-board modes
LED_TO_COL_ROW = {}
for _r in range(6):
    for _c in range(21):
        _kid = EVISION_V2_MATRIX[_r][_c]
        if _kid in KEY_ID_TO_LED:
            LED_TO_COL_ROW[KEY_ID_TO_LED[_kid]] = (_c, _r)
if 32 in KEY_ID_TO_LED:
    LED_TO_COL_ROW[KEY_ID_TO_LED[32]] = (17, 0)
_UNMAPPED_LEDS = [i for i in range(EVISION_BUF_LEDS) if i not in LED_TO_COL_ROW]
VALID_CUSTOM_KEY_IDS = set(KEY_ID_TO_LED) | set(KEY_ID_TO_SWARM_MATRIX)


class SafeScreenSampler:
    """Thread-safe, UAC/resolution-change resilient GDI screen sampler."""
    def __init__(self, cols=21, rows=6):
        self.cols = cols
        self.rows = rows
        self.user32 = ctypes.windll.user32
        self.gdi32 = ctypes.windll.gdi32
        self.hdesk = None
        self.hdc_screen = 0
        self.hdc_mem = 0
        self.hbm = 0
        self.old_bm = 0
        self.sw = 0
        self.sh = 0
        self.p_bits = ctypes.c_void_p()
        self.capture_width, self.capture_height = 96, 54
        self.total_bytes = self.capture_width * self.capture_height * 3
        self.user32.GetForegroundWindow.restype = wintypes.HWND
        self.user32.GetClientRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
        self.user32.ClientToScreen.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.POINT)]
        self.scene_luma = 0.0
        self._init_gdi()

    def _attach_desktop(self):
        try:
            hd = self.user32.OpenInputDesktop(0, False, 0x0041)
            if not hd:
                hd = self.user32.OpenDesktopW("default", 0, False, 0x0041)
            if hd:
                self.user32.SetThreadDesktop(hd)
                if self.hdesk and self.hdesk != hd:
                    self.user32.CloseDesktop(self.hdesk)
                self.hdesk = hd
        except Exception:
            pass

    def _init_gdi(self):
        self._attach_desktop()
        self.sw = max(1, self.user32.GetSystemMetrics(0))
        self.sh = max(1, self.user32.GetSystemMetrics(1))
        self.hdc_screen = self.user32.GetDC(0)
        self.hdc_mem = self.gdi32.CreateCompatibleDC(self.hdc_screen)

        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [
                ("biSize", wintypes.DWORD),
                ("biWidth", wintypes.LONG),
                ("biHeight", wintypes.LONG),
                ("biPlanes", wintypes.WORD),
                ("biBitCount", wintypes.WORD),
                ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD),
                ("biXPelsPerMeter", wintypes.LONG),
                ("biYPelsPerMeter", wintypes.LONG),
                ("biClrUsed", wintypes.DWORD),
                ("biClrImportant", wintypes.DWORD),
            ]

        class BITMAPINFO(ctypes.Structure):
            _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", wintypes.DWORD * 3)]

        bmi = BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = self.capture_width
        bmi.bmiHeader.biHeight = -self.capture_height
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 24
        bmi.bmiHeader.biCompression = 0

        self.p_bits = ctypes.c_void_p()
        self.hbm = self.gdi32.CreateDIBSection(
            self.hdc_screen, ctypes.byref(bmi), 0, ctypes.byref(self.p_bits), 0, 0
        )
        self.old_bm = self.gdi32.SelectObject(self.hdc_mem, self.hbm)
        self.gdi32.SetStretchBltMode(self.hdc_mem, 3)  # COLORONCOLOR point-sample

    def _reopen_dc(self):
        try:
            if self.hdc_screen:
                self.user32.ReleaseDC(0, self.hdc_screen)
        except Exception:
            pass
        self._attach_desktop()
        self.sw = max(1, self.user32.GetSystemMetrics(0))
        self.sh = max(1, self.user32.GetSystemMetrics(1))
        self.hdc_screen = self.user32.GetDC(0)

    def _capture_pixels(self):
        def copy_screen():
            return self.gdi32.StretchBlt(
                self.hdc_mem, 0, 0, self.capture_width, self.capture_height,
                self.hdc_screen, 0, 0, self.sw, self.sh, 0x00CC0020,
            )

        if not copy_screen():
            self._reopen_dc()
            if not copy_screen():
                raise OSError("Screen capture failed")
        if not self.p_bits.value:
            raise OSError("Screen capture buffer unavailable")
        self.gdi32.GdiFlush()
        raw = ctypes.string_at(self.p_bits.value, self.total_bytes)
        return np.frombuffer(raw, dtype=np.uint8).reshape(self.capture_height, self.capture_width, 3)[:, :, ::-1]

    def capture_grid(self):
        size = (self.user32.GetSystemMetrics(0), self.user32.GetSystemMetrics(1))
        if min(size) > 0 and size != (self.sw, self.sh):
            self._reopen_dc()
        window = self.user32.GetForegroundWindow()
        rect, origin = wintypes.RECT(), wintypes.POINT()
        fullscreen = bool(
            window and self.user32.GetClientRect(window, ctypes.byref(rect))
            and self.user32.ClientToScreen(window, ctypes.byref(origin))
            and abs(origin.x) <= 2 and abs(origin.y) <= 2
            and abs(rect.right - self.sw) <= 2 and abs(rect.bottom - self.sh) <= 2
        )
        context = (self.sw, self.sh, window, fullscreen)
        picture = MOVIE_CAPTURE.sample(context, self._capture_pixels)
        self.scene_luma = picture.luma
        return picture.grid(self.cols, self.rows)

    def close(self):
        try:
            if self.hdc_mem and self.old_bm:
                self.gdi32.SelectObject(self.hdc_mem, self.old_bm)
            if self.hbm:
                self.gdi32.DeleteObject(self.hbm)
            if self.hdc_mem:
                self.gdi32.DeleteDC(self.hdc_mem)
            if self.hdc_screen:
                self.user32.ReleaseDC(0, self.hdc_screen)
            if self.hdesk:
                self.user32.CloseDesktop(self.hdesk)
        except Exception:
            pass


_last_enum_time = 0.0
_last_enum_snapshot = {"hive98": False, "swarm": None, "loq": None, "white_levels": 0}


def detect_attached_devices(force=False, active_receiver_path=None):
    """Rate-limited HID probe for 98% EVision, 75% Tri-Mode, and Laptop RGB / White Backlight."""
    global _last_enum_time, _last_enum_snapshot
    now = time.time()
    if not force and (now - _last_enum_time) < 4.0:
        return _last_enum_snapshot
    _last_enum_time = now
    hive98 = False
    swarm = None
    loq = None
    white_levels = 0
    try:
        for d in hid.enumerate(EVISION_VID, EVISION_98_PID):
            if d.get("usage_page") == EVISION_USAGE_PAGE:
                hive98 = True
                break
    except Exception:
        pass
    try:
        swarm = find_swarm_device(active_receiver_path)
    except Exception:
        pass
    try:
        loq = find_loq_rgb_device() or find_legion_spectrum_device()
    except Exception:
        pass
    if loq is None:
        try:
            white_levels = _probe_energy_white_backlight()
        except Exception:
            white_levels = 0
    _last_enum_snapshot = {"hive98": hive98, "swarm": swarm, "loq": loq, "white_levels": white_levels}
    return _last_enum_snapshot


def _attached_targets(snapshot):
    """Enumerate RGB-capable routes in Auto priority order."""
    targets = []
    swarm = snapshot["swarm"]
    laptop = snapshot["loq"]
    if swarm is not None and swarm[0] == "wired":
        targets.append(("trimode_75", *swarm[:3]))
    if snapshot["hive98"]:
        targets.append(("evision_98", "wired", EVISION_VID, EVISION_98_PID))
    if swarm is not None and swarm[0] in ("2.4g", "bluetooth"):
        targets.append(("trimode_75", *swarm[:3]))
    if laptop is not None:
        targets.append(("lenovo_loq", "internal", laptop[0], laptop[1]))
    elif snapshot.get("white_levels", 0):
        targets.append(("lenovo_loq", "internal-white", 0x17EF, 0x0001))
    return targets


def pick_active_device(preferred="auto", force=False, active_receiver_path=None):
    candidates = _attached_targets(detect_attached_devices(force=force, active_receiver_path=active_receiver_path))
    if preferred in ("auto", "all"):
        return next(iter(candidates), None)
    if preferred == "external":
        return next((item for item in candidates if item[0] != "lenovo_loq"), None)
    return next((item for item in candidates if item[0] == preferred), None)


def check_device_present():
    return pick_active_device("auto") is not None


def is_vendor_rgb_driver_running(device_model=None):
    if device_model in ("trimode_75", "lenovo_loq"):
        return False
    try:
        out = subprocess.check_output(
            ["tasklist", "/FO", "CSV", "/NH"],
            stderr=subprocess.DEVNULL,
            creationflags=0x08000000,
        ).decode("utf-8", errors="ignore")
        return "hive98.exe" in out.lower()
    except Exception:
        return False


@dataclass
class CalibrationTest:
    model: str
    keyboard: LenovoLOQKeyboard | TriMode75Keyboard | Evision98Keyboard
    owns_keyboard: bool
    color: tuple[int, int, int] | None
    brightness: int
    expires: float
    stop: threading.Event = field(default_factory=threading.Event)


class AuraSyncBridgeController:
    def __init__(self):
        self.lock = threading.Lock()
        self.usb_lock = threading.Lock()
        self.mode = "off"
        self.paused = False
        self.brightness = 100
        self.params = {}
        self.custom_keys = {}
        self.keybloom_pulses = deque()
        self.keybloom_input = None
        self.next_keybloom_stroke = 0
        self.keybloom_started = time.monotonic()
        self.keybloom_revision = 0
        self.keybloom_applied_revision = None
        self._last_target_probe = time.monotonic()
        self._target_probe_thread = None
        self._target_probe_result = None
        self._target_probe_misses = 0
        self.last_preview = {}
        self.generation = 0

        self.preferred_device = "auto"
        self.device_model = None
        self.transport = None
        self.battery = None
        self.loq_calibration = load_calibration()
        self.external_calibration = load_calibration(
            EXTERNAL_CALIBRATION_PATH, EXTERNAL_CALIBRATION_PRESETS, DEFAULT_EXTERNAL_CALIBRATION
        )
        self.laptop_cap_override = load_laptop_capability_override()
        self._laptop_cap_cache_time = 0.0
        self._laptop_cap_cache = None

        self.kb = None
        self.loq_kb = None  # Secondary mirror for "all" dual-sync mode
        self.calibration_test: CalibrationTest | None = None
        self.last_error = None
        self.hardware_confirmed = False
        self.last_write_time = None
        self.write_success_count = 0
        self.write_error_count = 0
        self._last_loq_probe = 0.0
        self.last_sent_buf = None
        self.last_sent_time = 0.0
        self.worker_stop = None       # Per-worker threading.Event (never reused!)
        self.custom_wake = threading.Event()
        self.worker_thread = None

    def _is_swarm(self, kb=None):
        target = kb if kb is not None else self.kb
        return isinstance(target, TriMode75Keyboard)

    def _is_loq(self, kb=None):
        target = kb if kb is not None else self.kb
        return isinstance(target, (LenovoLOQKeyboard, WhiteBacklitLaptopKeyboard))

    def _get_laptop_capability(self, force=False):
        now = time.time()
        if not force and self._laptop_cap_cache is not None and (now - self._laptop_cap_cache_time) < 4.0:
            return self._laptop_cap_cache
        info = detect_laptop_backlight_capability(self.laptop_cap_override)
        self._laptop_cap_cache = info
        self._laptop_cap_cache_time = now
        return info

    def _build_loq_kb(self, cap_info):
        want_white = cap_info.get("effectiveCapability") == "white-backlit"
        adapter = LegionSpectrumKeyboard if cap_info.get("hasPerKey") else LenovoLOQKeyboard
        if want_white:
            rgb_inner = adapter(calibration=self.loq_calibration) if cap_info.get("hasRgb") else None
            return WhiteBacklitLaptopKeyboard(
                white_levels=max(1, int(cap_info.get("whiteLevels") or 2)),
                rgb_fallback=rgb_inner,
            )
        return adapter(calibration=self.loq_calibration)

    def _ensure_kb(self):
        with self.usb_lock:
            picked = pick_active_device(self.preferred_device, force=True, active_receiver_path=self._active_receiver_path())
            if picked is None:
                labels = {
                    "external": "External RGB keyboard", "trimode_75": "Kreo Swarm 75%",
                    "evision_98": "98% EVision", "lenovo_loq": "Lenovo laptop",
                }
                target = labels.get(self.preferred_device, "No supported RGB keyboard")
                raise OSError(f"{target} is not connected.")
            model, transport, vid, pid = picked
            if (
                self.calibration_test
                and self.calibration_test.owns_keyboard
                and (self.calibration_test.model == model or self.preferred_device == "all")
            ):
                self._clear_calibration_test_locked()
            cap_info = self._get_laptop_capability(force=True)
            want_white = cap_info.get("effectiveCapability") == "white-backlit"
            has_laptop_hw = bool(cap_info.get("hasRgb") or int(cap_info.get("whiteLevels") or 0) > 0)

            if self.kb is not None:
                same_model = (
                    (model == "trimode_75" and isinstance(self.kb, TriMode75Keyboard) and self.kb.transport == transport)
                    or (model == "evision_98" and isinstance(self.kb, Evision98Keyboard))
                    or (
                        model == "lenovo_loq"
                        and isinstance(self.kb, (LenovoLOQKeyboard, WhiteBacklitLaptopKeyboard))
                        and isinstance(self.kb, WhiteBacklitLaptopKeyboard) == want_white
                    )
                )
                if same_model:
                    if self.loq_kb is not None and isinstance(self.loq_kb, WhiteBacklitLaptopKeyboard) != want_white:
                        if self._is_testing_keyboard(self.loq_kb):
                            self._clear_calibration_test_locked()
                        try:
                            self.loq_kb.end_direct()
                            self.loq_kb.close()
                        except Exception:
                            pass
                        self.loq_kb = None
                    # Handle secondary laptop mirror toggle cleanly in "all" mode
                    if self.preferred_device == "all" and model != "lenovo_loq" and self.loq_kb is None and has_laptop_hw:
                        try:
                            lkb = self._build_loq_kb(cap_info)
                            lkb.connect()
                            self.loq_kb = lkb
                        except Exception:
                            self.loq_kb = None
                    elif (self.preferred_device != "all" or model == "lenovo_loq") and self.loq_kb is not None:
                        if self._is_testing_keyboard(self.loq_kb):
                            self._clear_calibration_test_locked()
                        try:
                            self.loq_kb.end_direct()
                            self.loq_kb.close()
                        except Exception:
                            pass
                        self.loq_kb = None
                    return self.kb
                if self._is_testing_keyboard(self.kb):
                    self._clear_calibration_test_locked()
                try:
                    self.kb.end_direct()
                    self.kb.close()
                except Exception:
                    pass
                self.kb = None

            if model == "lenovo_loq":
                kb = self._build_loq_kb(cap_info)
                kb.connect()
                self.device_model = "lenovo_loq"
                self.transport = "internal-white" if want_white else "internal"
                self.battery = None
            elif model == "trimode_75":
                kb = TriMode75Keyboard()
                kb.connect(detect_attached_devices()["swarm"])
                self.device_model = "trimode_75"
                self.transport = kb.transport
                self.battery = kb.battery
            else:
                if is_vendor_rgb_driver_running("evision_98"):
                    raise RuntimeError("Vendor keyboard utility is running. Close it first to avoid USB HID conflict.")
                kb = Evision98Keyboard()
                kb.connect()
                self.device_model = "evision_98"
                self.transport = "wired"
                self.battery = None

            if self.preferred_device == "all" and model != "lenovo_loq":
                if self.loq_kb is None and has_laptop_hw:
                    try:
                        lkb = self._build_loq_kb(cap_info)
                        lkb.connect()
                        self.loq_kb = lkb
                    except Exception:
                        self.loq_kb = None
            elif self.loq_kb is not None:
                try:
                    self.loq_kb.end_direct()
                    self.loq_kb.close()
                except Exception:
                    pass
                self.loq_kb = None

            self.kb = kb
            self._target_probe_misses = 0
            self.last_preview = {}
            self.keybloom_applied_revision = None
            self.hardware_confirmed = False
            self.last_sent_buf = None
            self.last_sent_time = 0.0
            return self.kb

    def _close_kb(self):
        self.last_sent_buf = None
        self.last_sent_time = 0.0
        with self.usb_lock:
            self._clear_calibration_test_locked()
            if self.kb is not None:
                try:
                    self.kb.end_direct()
                    self.kb.close()
                except Exception:
                    pass
                self.kb = None
            if self.loq_kb is not None:
                try:
                    self.loq_kb.end_direct()
                    self.loq_kb.close()
                except Exception:
                    pass
                self.loq_kb = None
            self.device_model = None
            self.transport = None
            self.battery = None
            self.hardware_confirmed = False
            self.keybloom_applied_revision = None
            self.last_preview = {}

    def _fast_hid_chunk(self, kb, cmd, offset, data_chunk):
        if not kb.dev:
            return False
        pkt = bytearray(64)
        pkt[0] = 4
        pkt[3] = cmd
        pkt[4] = len(data_chunk)
        pkt[5] = offset & 0xFF
        pkt[6] = (offset >> 8) & 0xFF
        pkt[8:8 + len(data_chunk)] = data_chunk
        chksum = sum(pkt[3:]) & 0xFFFF
        pkt[1] = chksum & 0xFF
        pkt[2] = (chksum >> 8) & 0xFF
        kb.dev.write(pkt)
        # Short 40ms read timeout so a missed reply never stalls the thread or locks keys
        resp = kb.dev.read(64, timeout_ms=40)
        return bool(resp and len(resp) >= 8 and resp[7] == 0)

    def _send_scaled(self, kb, buf, brightness_pct, gen, stop_event):
        if stop_event.is_set() or gen != self.generation:
            return

        scale = max(0.0, min(1.0, brightness_pct / 100.0))
        kcal = self.external_calibration
        is_raw = (
            abs(kcal["gamma"] - 1.0) <= 1e-3
            and abs(kcal["saturation"] - 1.0) <= 1e-3
            and abs(kcal["rGain"] - 1.0) <= 1e-3
            and abs(kcal["gGain"] - 1.0) <= 1e-3
            and abs(kcal["bGain"] - 1.0) <= 1e-3
        )
        if is_raw:
            out_buf = bytearray(int(b * scale) for b in buf) if scale < 0.999 else bytearray(buf)
        else:
            out_buf = bytearray(len(buf))
            cal_cache = {}
            for i in range(0, len(buf) - 2, 3):
                rgb = (buf[i], buf[i + 1], buf[i + 2])
                c = cal_cache.get(rgb)
                if c is None:
                    cr, cg, cb = calibrate_zone_rgb(rgb[0], rgb[1], rgb[2], kcal)
                    if scale < 0.999:
                        cr, cg, cb = int(cr * scale), int(cg * scale), int(cb * scale)
                    c = (cr, cg, cb)
                    cal_cache[rgb] = c
                out_buf[i], out_buf[i + 1], out_buf[i + 2] = c

        # Snapshot 106-channel preview for frontend live sync
        preview = {}
        for kid, led_idx in KEY_ID_TO_LED.items():
            idx = led_idx * 3
            if idx + 2 < len(out_buf):
                preview[str(kid)] = f"#{out_buf[idx]:02X}{out_buf[idx+1]:02X}{out_buf[idx+2]:02X}"
        self.last_preview = preview

        # Deduplicate identical frames, but refresh every 220ms so MCU watchdog never blinks back to rainbow!
        now = time.time()
        raw_bytes = bytes(out_buf)
        if raw_bytes == self.last_sent_buf and (now - self.last_sent_time) < 0.22:
            return self.hardware_confirmed

        with self.usb_lock:
            if (
                stop_event.is_set() or gen != self.generation or self.kb is not kb
                or self._is_testing_keyboard(kb)
            ):
                return
            idx = 0
            total = len(raw_bytes)
            ack_ok = True
            while idx < total:
                if stop_event.is_set() or gen != self.generation:
                    return
                chunk = raw_bytes[idx:idx + 56]
                if not self._fast_hid_chunk(kb, 0x12, idx, chunk):
                    ack_ok = False
                idx += len(chunk)
                time.sleep(0.002)

            self.last_sent_buf = raw_bytes
            self.last_sent_time = time.time()
            self.hardware_confirmed = ack_ok
            self.last_write_time = self.last_sent_time
            if ack_ok:
                self.write_success_count += 1
            else:
                self.write_error_count += 1
                self.last_error = "98% EVision HID write ACK missed or timed out"
            return ack_ok

    def _send_swarm_scaled(self, kb, key_colors, brightness_pct, gen, stop_event):
        if stop_event.is_set() or gen != self.generation:
            return
        scale = max(0.0, min(1.0, brightness_pct / 100.0))
        kcal = self.external_calibration
        cal_cache = {}
        preview = {}
        matrix_colors = {}
        for kid, (r, g, b) in key_colors.items():
            rgb = (int(r), int(g), int(b))
            c = cal_cache.get(rgb)
            if c is None:
                cr, cg, cb = calibrate_zone_rgb(rgb[0], rgb[1], rgb[2], kcal)
                sr = int(cr * scale) if scale < 0.999 else cr
                sg = int(cg * scale) if scale < 0.999 else cg
                sb = int(cb * scale) if scale < 0.999 else cb
                c = (max(0, min(255, sr)), max(0, min(255, sg)), max(0, min(255, sb)))
                cal_cache[rgb] = c
            sr, sg, sb = c
            preview[str(kid)] = f"#{sr:02X}{sg:02X}{sb:02X}"
            mat_idx = KEY_ID_TO_SWARM_MATRIX.get(kid)
            if mat_idx is not None:
                matrix_colors[mat_idx] = c
        if 59 in matrix_colors:
            matrix_colors.setdefault(65, matrix_colors[59])
        if 84 in matrix_colors:
            matrix_colors.setdefault(90, matrix_colors[84])
        self.last_preview = preview

        sig = None
        preset = self.params.get("lightingPreset") if self.mode == "keybloom" else None
        if kb.transport == "wired" or preset == "reaction":
            sig = bytes(b for m in sorted(matrix_colors) for b in (m, *matrix_colors[m]))
            if sig == self.last_sent_buf and (time.time() - self.last_sent_time) < 0.75:
                return self.hardware_confirmed

        with self.usb_lock:
            if (
                stop_event.is_set() or gen != self.generation or self.kb is not kb
                or self._is_testing_keyboard(kb)
            ):
                return
            try:
                if kb.transport == "bluetooth" and preset == "spectrum-heart-ripple":
                    kb.send_matrix_rgb(matrix_colors, fast_heart=True)
                elif kb.transport == "bluetooth" and preset == "reaction":
                    kb.send_matrix_rgb(matrix_colors, low_latency=True)
                else:
                    kb.send_matrix_rgb(matrix_colors)
                self.last_sent_buf = sig
                self.last_sent_time = time.time()
                self.hardware_confirmed = True
                self.last_write_time = self.last_sent_time
                self.write_success_count += 1
                return True
            except OSError as e:
                self.hardware_confirmed = False
                self.write_error_count += 1
                # Wireless sleep / cable unplug / transport switch: drop Swarm handle cleanly & keep LOQ running in "all"
                try:
                    kb.close()
                except Exception:
                    pass
                self.kb = None
                if self.loq_kb is None:
                    raise
                self.last_error = str(e)
                # Promote LOQ to primary cleanly so LOQ keeps syncing while Swarm is probed periodically
                self.kb = self.loq_kb
                self.loq_kb = None
                self.device_model = "lenovo_loq"
                self.transport = "internal-white" if isinstance(self.kb, WhiteBacklitLaptopKeyboard) else "internal"
                self.battery = None
                self.last_preview = {}
                self.keybloom_applied_revision = None
                return False

    def _zones_from_spatial(self, color_at_rc, ncols):
        """Chroma-weighted 4-zone reduction so vivid hues aren't washed out by white/grey pixels."""
        zones = []
        for z in range(4):
            c0 = int(round(z * ncols / 4.0))
            c1 = max(c0 + 1, int(round((z + 1) * ncols / 4.0)))
            wr = wg = wb = tw = 0.0
            for c in range(c0, c1):
                for r in range(6):
                    cr, cg, cb = color_at_rc(r, c)
                    cmax = max(cr, cg, cb) / 255.0
                    cmin = min(cr, cg, cb) / 255.0
                    w = ((cmax - cmin) ** 1.4) * (cmax ** 0.4 + 0.1) + 0.02
                    wr += cr * w
                    wg += cg * w
                    wb += cb * w
                    tw += w
            if tw > 0.0:
                zones.append((int(round(wr / tw)), int(round(wg / tw)), int(round(wb / tw))))
            else:
                zones.append((0, 0, 0))
        return zones

    def get_loq_calibration(self):
        with self.lock:
            return {"calibration": dict(self.loq_calibration), "presets": CALIBRATION_PRESETS}

    def set_loq_calibration(self, raw_cfg):
        with self.lock:
            merged = dict(raw_cfg) if isinstance(raw_cfg, dict) else {}
            if isinstance(raw_cfg, dict) and "preset" not in raw_cfg:
                merged = {**self.loq_calibration, **raw_cfg}
            clean = save_calibration(merged)
            self.loq_calibration = clean
            with self.usb_lock:
                test = self.calibration_test
                test_keyboard = test.keyboard if test and test.owns_keyboard else None
                if test and test.model == "lenovo_loq":
                    test.expires = time.monotonic() + 8.0
                for target in (self.kb, self.loq_kb, test_keyboard):
                    if isinstance(target, LenovoLOQKeyboard):
                        target.set_calibration(clean, persist=False)
                    elif isinstance(target, WhiteBacklitLaptopKeyboard) and target.rgb_fallback is not None:
                        target.rgb_fallback.set_calibration(clean, persist=False)
            self.custom_wake.set()
            return {"calibration": dict(self.loq_calibration), "presets": CALIBRATION_PRESETS}

    def set_laptop_capability(self, override):
        clean = save_laptop_capability_override(override)
        with self.lock:
            self.laptop_cap_override = clean
            self._laptop_cap_cache = None
            cap_info = self._get_laptop_capability(force=True)
            if self.mode != "off" and not self.paused and self.worker_thread is not None and self.worker_thread.is_alive():
                self.generation += 1
                self._stop_worker_locked()
                self._close_kb()
                stop_ev = threading.Event()
                self.worker_stop = stop_ev
                self.worker_thread = threading.Thread(
                    target=self._run_loop,
                    args=(self.generation, self.mode, stop_ev),
                    daemon=True,
                )
                self.worker_thread.start()
            return cap_info

    def get_external_calibration(self):
        with self.lock:
            return {"calibration": dict(self.external_calibration), "presets": EXTERNAL_CALIBRATION_PRESETS}

    def set_external_calibration(self, raw_cfg):
        with self.lock:
            merged = dict(raw_cfg) if isinstance(raw_cfg, dict) else {}
            if isinstance(raw_cfg, dict) and "preset" not in raw_cfg:
                merged = {**self.external_calibration, **raw_cfg}
            clean = save_calibration(
                merged, EXTERNAL_CALIBRATION_PATH, EXTERNAL_CALIBRATION_PRESETS, DEFAULT_EXTERNAL_CALIBRATION
            )
            self.external_calibration = clean
            with self.usb_lock:
                self.last_sent_buf = None
                test = self.calibration_test
                if test and test.model != "lenovo_loq":
                    test.expires = time.monotonic() + 8.0
            self.custom_wake.set()
            return {"calibration": dict(self.external_calibration), "presets": EXTERNAL_CALIBRATION_PRESETS}

    def _scale_zones(self, zones_rgb, brightness_pct):
        scale = max(0.0, min(1.0, brightness_pct / 100.0))
        return [
            (
                max(0, min(255, int(r * scale) if scale < 0.999 else int(r))),
                max(0, min(255, int(g * scale) if scale < 0.999 else int(g))),
                max(0, min(255, int(b * scale) if scale < 0.999 else int(b))),
            )
            for r, g, b in zones_rgb
        ]

    def _send_loq_scaled(
        self, kb, zones_rgb, brightness_pct, gen, stop_event, update_preview=True, per_key=None,
    ):
        if stop_event.is_set() or gen != self.generation or kb is None:
            return
        scaled = self._scale_zones(zones_rgb, brightness_pct)
        with self.usb_lock:
            if (
                stop_event.is_set() or gen != self.generation or self._is_testing_keyboard(kb)
                or (kb is not self.kb and kb is not self.loq_kb)
            ):
                return
            try:
                if per_key is None:
                    wrote = kb.send_zones(scaled)
                    if update_preview:
                        zone_hex = [f"#{r:02X}{g:02X}{b:02X}" for r, g, b in kb.output_colors(scaled)]
                        self.last_preview = {
                            str(kid): zone_hex[min(3, c // 4)]
                            for kid, (_, c) in SWARM_KEY_GRID.items()
                        }
                else:
                    level = max(0, min(1, brightness_pct / 100))

                    def color_at(x, y):
                        return tuple(int(channel * level) for channel in per_key(x, y))

                    wrote = kb.send_pattern(color_at)
                    if update_preview:
                        self.last_preview = {
                            str(kid): "#{:02X}{:02X}{:02X}".format(*kb.output_colors([color_at(c / 15, r / 5)])[0])
                            for kid, (r, c) in SWARM_KEY_GRID.items()
                        }
                if wrote:
                    self.write_success_count += 1
                    if kb is self.kb:
                        self.hardware_confirmed = True
                        self.last_write_time = time.time()
                return True
            except OSError as e:
                self.write_error_count += 1
                if kb is not self.loq_kb:
                    self.hardware_confirmed = False
                    raise
                kb.close()
                self.loq_kb = None
                self.last_error = f"LOQ mirror paused: {e}"

    def _is_testing_keyboard(self, keyboard):
        return self.calibration_test is not None and self.calibration_test.keyboard is keyboard

    def _clear_calibration_test_locked(self):
        test = self.calibration_test
        if test is None:
            return
        self.calibration_test = None
        test.stop.set()
        if test.owns_keyboard:
            try:
                test.keyboard.end_direct()
            except OSError:
                pass
            finally:
                test.keyboard.close()
        if test.keyboard is self.kb:
            self.last_sent_buf = None
        self.custom_wake.set()

    def _write_calibration_test_locked(self, test):
        keyboard = test.keyboard
        spectrum = ((139, 0, 255), (168, 85, 247), (0, 68, 255), (0, 229, 255),
                    (0, 255, 68), (255, 208, 0), (255, 85, 0), (255, 0, 153))
        if test.model == "lenovo_loq":
            colors = [test.color] * 4 if test.color is not None else [spectrum[i] for i in (0, 2, 3, 7)]
            keyboard.send_zones(self._scale_zones(colors, test.brightness))
            return

        colors = (test.color,) if test.color is not None else spectrum
        colors = [calibrate_zone_rgb(*rgb, self.external_calibration) for rgb in colors]
        colors = self._scale_zones(colors, test.brightness)
        if test.model == "trimode_75":
            keyboard.send_matrix_rgb({
                KEY_ID_TO_SWARM_MATRIX[kid]: colors[min(len(colors) - 1, col * len(colors) // 16)]
                for kid, (_, col) in SWARM_KEY_GRID.items()
            })
            return

        pixels = bytes(
            channel for led in range(EVISION_BUF_LEDS)
            for channel in colors[min(len(colors) - 1, LED_TO_COL_ROW.get(led, (0, 0))[0] * len(colors) // 21)]
        )
        for offset in range(0, len(pixels), 56):
            if not self._fast_hid_chunk(keyboard, 0x12, offset, pixels[offset:offset + 56]):
                raise OSError("EVision calibration test missed a HID acknowledgement.")
            time.sleep(0.002)

    def _maintain_calibration_test(self, test):
        while not test.stop.wait(0.18):
            with self.usb_lock:
                if self.calibration_test is not test:
                    return
                if time.monotonic() >= test.expires:
                    self._clear_calibration_test_locked()
                    return
                try:
                    self._write_calibration_test_locked(test)
                except OSError as error:
                    self.last_error = str(error)
                    self._clear_calibration_test_locked()
                    return

    def start_calibration_test(self, target, preferred, color, brightness):
        if target not in ("loq", "external"):
            raise ValueError("Unknown calibration target.")
        if color != "spectrum" and (not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color)):
            raise ValueError("Expected a six-digit RGB color or spectrum.")
        preferred = "lenovo_loq" if target == "loq" else preferred
        if target == "external" and preferred not in ("auto", "evision_98", "trimode_75"):
            raise ValueError("Choose an external keyboard for this test.")

        with self.lock, self.usb_lock:
            picked = pick_active_device(preferred, force=True)
            if picked is None or (target == "external" and picked[0] == "lenovo_loq"):
                raise OSError("The selected calibration keyboard is unavailable.")
            model = picked[0]
            if model == "lenovo_loq" and self._get_laptop_capability()["effectiveCapability"] != "rgb":
                raise OSError("Lenovo color calibration requires a four-zone RGB keyboard.")
            rgb = None if color == "spectrum" else hex_to_rgb(color)
            level = _clamp_int(brightness, 0, 100, 100)
            test = self.calibration_test
            if test is not None and test.model == model:
                test.color, test.brightness, test.expires = rgb, level, time.monotonic() + 8.0
            else:
                self._clear_calibration_test_locked()
                keyboard = self.kb if model == self.device_model else None
                if model == "lenovo_loq" and keyboard is None:
                    keyboard = self.loq_kb
                owns_keyboard = keyboard is None
                if owns_keyboard:
                    if model == "lenovo_loq":
                        keyboard = self._build_loq_kb(self._get_laptop_capability())
                    elif model == "trimode_75":
                        keyboard = TriMode75Keyboard()
                    else:
                        if is_vendor_rgb_driver_running(model):
                            raise OSError("Close the EVision vendor utility before testing.")
                        keyboard = Evision98Keyboard()
                    try:
                        keyboard.connect()
                    except (OSError, RuntimeError) as error:
                        keyboard.close()
                        raise OSError(str(error)) from error
                test = CalibrationTest(model, keyboard, owns_keyboard, rgb, level, time.monotonic() + 8.0)
                self.calibration_test = test
                threading.Thread(target=self._maintain_calibration_test, args=(test,), daemon=True).start()
            try:
                self._write_calibration_test_locked(test)
            except OSError:
                self._clear_calibration_test_locked()
                raise

    def _maybe_attach_loq_mirror(self):
        if self.preferred_device != "all" or self.loq_kb is not None or self._is_loq():
            return
        now = time.monotonic()
        if (now - self._last_loq_probe) < 3.0:
            return
        self._last_loq_probe = now
        cap_info = self._get_laptop_capability(force=True)
        if not (cap_info.get("hasRgb") or int(cap_info.get("whiteLevels") or 0) > 0):
            return
        with self.usb_lock:
            if self.preferred_device == "all" and self.loq_kb is None and not self._is_loq():
                if self.calibration_test and self.calibration_test.model == "lenovo_loq":
                    return
                try:
                    lkb = self._build_loq_kb(cap_info)
                    lkb.connect()
                    self.loq_kb = lkb
                    self.last_error = None
                except Exception:
                    self.loq_kb = None

    def _emit_solid(self, kb, rgb, bright, gen, stop_event):
        r, g, b = int(rgb[0]), int(rgb[1]), int(rgb[2])
        if self._is_loq(kb):
            self._send_loq_scaled(kb, [(r, g, b)] * 4, bright, gen, stop_event, update_preview=True)
            return
        self._maybe_attach_loq_mirror()
        if self.loq_kb is not None:
            self._send_loq_scaled(self.loq_kb, [(r, g, b)] * 4, bright, gen, stop_event, update_preview=False)
        if self._is_swarm(kb):
            key_colors = {kid: (r, g, b) for kid in SWARM_KEY_GRID}
            self._send_swarm_scaled(kb, key_colors, bright, gen, stop_event)
        else:
            buf = bytearray(3 * EVISION_BUF_LEDS)
            for led_idx in range(EVISION_BUF_LEDS):
                idx = led_idx * 3
                buf[idx], buf[idx + 1], buf[idx + 2] = r, g, b
            self._send_scaled(kb, buf, bright, gen, stop_event)

    def _emit_spatial(self, kb, color_at_rc, unmapped_fn, bright, gen, stop_event, laptop_pattern=None):
        def send_laptop(laptop, cols, update_preview):
            zones, per_key = laptop_pattern(laptop) if laptop_pattern else (
                self._zones_from_spatial(color_at_rc, cols), None
            )
            return self._send_loq_scaled(
                laptop, zones, bright, gen, stop_event, update_preview=update_preview, per_key=per_key,
            )

        if self._is_loq(kb):
            return send_laptop(kb, 16, True)
        is_swarm = self._is_swarm(kb)
        ncols = 16 if is_swarm else 21
        self._maybe_attach_loq_mirror()
        mirror = self.loq_kb
        mirror_confirmed = mirror is None or send_laptop(mirror, ncols, False)
        if is_swarm:
            key_colors = {
                kid: color_at_rc(r, c)
                for kid, (r, c) in SWARM_KEY_GRID.items()
            }
            primary_confirmed = self._send_swarm_scaled(kb, key_colors, bright, gen, stop_event)
        else:
            buf = bytearray(3 * EVISION_BUF_LEDS)
            for r in range(6):
                for c in range(21):
                    kid = EVISION_V2_MATRIX[r][c]
                    if kid != NA and kid in KEY_ID_TO_LED:
                        idx = KEY_ID_TO_LED[kid] * 3
                        if idx + 2 < len(buf):
                            rc, gc, bc = color_at_rc(r, c)
                            buf[idx], buf[idx + 1], buf[idx + 2] = rc, gc, bc
            if 32 in KEY_ID_TO_LED:
                idx = KEY_ID_TO_LED[32] * 3
                rc, gc, bc = color_at_rc(0, 17)
                buf[idx], buf[idx + 1], buf[idx + 2] = rc, gc, bc
            if unmapped_fn is not None:
                self._fill_unmapped(buf, unmapped_fn)
            primary_confirmed = self._send_scaled(kb, buf, bright, gen, stop_event)
        return bool(primary_confirmed and mirror_confirmed)

    def _stop_worker_locked(self):
        if self.keybloom_input:
            self.keybloom_input.set_enabled(False)
        # Stop active worker with its own dedicated Event (never clear it!)
        if self.worker_stop is not None:
            self.worker_stop.set()
        self.custom_wake.set()
        t = self.worker_thread
        if t is not None and t.is_alive():
            t.join(timeout=0.8)
        self.worker_thread = None
        self.worker_stop = None
        self.custom_wake.clear()

    def _accepts_keybloom_pulses(self):
        preset = KEYBLOOM_PRESETS[self.params.get("lightingPreset", "screen-sync")]
        return self.mode == "keybloom" and not self.paused and preset["pattern"] in (
            "reaction", "color-sparks", "spectrum-heart-ripple",
        )

    def _store_keybloom_pulse(self, point, stroke=None):
        color_index = self.next_keybloom_stroke if stroke is None else stroke
        self.next_keybloom_stroke = (color_index + 1) % STROKE_COLORS
        start = time.monotonic()
        preset = KEYBLOOM_PRESETS[self.params.get("lightingPreset", "screen-sync")]
        interval = preset.get("heartRepeatInterval")
        if interval:
            # Space taps at the same position so two flashes cannot land in one wireless frame.
            previous = next((when for x, y, when, _ in reversed(self.keybloom_pulses) if (x, y) == point), None)
            if previous is not None:
                start = max(start, previous + interval)
        elif len(self.keybloom_pulses) >= 12:
            self.keybloom_pulses.popleft()
        self.keybloom_pulses.append((*point, start, color_index))
        self.custom_wake.set()

    def keybloom_usage(self, usage):
        with self.lock:
            if self.kb is None or not self._accepts_keybloom_pulses():
                return
            layout = "evision_98" if self.device_model == "evision_98" else "trimode_75"
            point = KEY_INPUT_POINTS[layout].get(usage)
            if point is not None:
                self._store_keybloom_pulse(point)

    def keybloom_pulse(self, x, y, stroke=None, source=None):
        point = (_clamp_float(x, 0, 1, -1), _clamp_float(y, 0, 1, -1))
        if -1 in point:
            raise ValueError("A pulse needs two normalized coordinates")
        if stroke is not None and (type(stroke) is not int or not 0 <= stroke < STROKE_COLORS):
            raise ValueError("Invalid KeyBloom stroke color")
        with self.lock:
            if source == "keyboard" and self.keybloom_input and self.keybloom_input.active:
                return
            if self._accepts_keybloom_pulses():
                self._store_keybloom_pulse(point, stroke)

    def set_mode(self, mode, params=None, brightness=None, paused=None, preferred_device=None, started=None):
        if mode not in ALLOWED_MODES:
            raise ValueError("Unsupported mode")
        pref = None
        if preferred_device is not None:
            cand = str(preferred_device).strip().lower()
            if cand in ALLOWED_DEVICE_PREFS:
                pref = cand

        with self.lock:
            dev_changed = pref is not None and pref != self.preferred_device
            if pref is not None:
                self.preferred_device = pref
            if params is not None:
                old_preset = self.params.get("lightingPreset")
                self.params = _sanitize_params(mode, params)
                if old_preset != self.params.get("lightingPreset"):
                    self.keybloom_started = time.monotonic()
                    self.keybloom_pulses.clear()
                    self.next_keybloom_stroke = 0
            if brightness is not None:
                self.brightness = _clamp_int(brightness, 0, 100, self.brightness)
            if started is not None:
                self.keybloom_started = started
            elif self.mode != mode or self.paused:
                self.keybloom_started = time.monotonic()
            new_paused = self.paused if paused is None else bool(paused)
            active_preset = self.params.get("lightingPreset", "screen-sync")
            revision = None
            if mode == "keybloom" and active_preset != "screen-sync" and not new_paused:
                self.keybloom_revision += 1
                revision = self.keybloom_revision
            self.keybloom_applied_revision = None

            # Live-update params/brightness without killing & restarting worker thread
            if (
                not dev_changed
                and not new_paused
                and self.mode == mode
                and mode != "off"
                and self.worker_thread is not None
                and self.worker_thread.is_alive()
            ):
                self.paused = False
                self.custom_wake.set()
                return revision

            self.generation += 1
            self._stop_worker_locked()
            self.paused = new_paused
            self.mode = mode

            if self.paused or self.mode == "off":
                self._close_kb()
                return

            if dev_changed:
                self._close_kb()

            stop_ev = threading.Event()
            self.worker_stop = stop_ev
            self.worker_thread = threading.Thread(
                target=self._run_loop,
                args=(self.generation, self.mode, stop_ev),
                daemon=True,
            )
            self.worker_thread.start()
            return revision

    def set_custom_keys(self, keys_dict, brightness=None, preferred_device=None):
        if not isinstance(keys_dict, dict) or len(keys_dict) > 128:
            raise ValueError("Invalid custom keys payload")
        pref = None
        if preferred_device is not None:
            cand = str(preferred_device).strip().lower()
            if cand in ALLOWED_DEVICE_PREFS:
                pref = cand
        parsed = {}
        for k, v in keys_dict.items():
            try:
                kid = int(k)
            except (TypeError, ValueError):
                continue
            if kid in VALID_CUSTOM_KEY_IDS:
                parsed[kid] = hex_to_rgb(v)

        with self.lock:
            dev_changed = pref is not None and pref != self.preferred_device
            if pref is not None:
                self.preferred_device = pref
            self.custom_keys = parsed
            if brightness is not None:
                self.brightness = _clamp_int(brightness, 0, 100, self.brightness)
            if (
                not dev_changed
                and self.mode == "custom"
                and not self.paused
                and self.worker_thread
                and self.worker_thread.is_alive()
            ):
                self.custom_wake.set()
                return

            self.generation += 1
            self._stop_worker_locked()
            if dev_changed:
                self._close_kb()
            self.mode = "custom"
            self.paused = False
            stop_ev = threading.Event()
            self.worker_stop = stop_ev
            self.worker_thread = threading.Thread(
                target=self._run_loop,
                args=(self.generation, "custom", stop_ev),
                daemon=True,
            )
            self.worker_thread.start()

    def reset(self):
        with self.lock:
            self.generation += 1
            self._stop_worker_locked()
            self.mode = "off"
            self.paused = False
            self.custom_keys = {}
            self.last_preview = {}
            self._close_kb()

    def get_status(self):
        snap = detect_attached_devices(active_receiver_path=self._active_receiver_path())
        cap_info = self._get_laptop_capability(force=False)
        candidates = _attached_targets(snap)
        auto_target = candidates[0] if candidates else None
        external_target = next((item for item in candidates if item[0] != "lenovo_loq"), None)
        available = [model for model, _, _, _ in candidates]

        if self.kb is not None:
            connected = True
            model = self.device_model
            transport = self.transport
            battery = self.battery
            if isinstance(self.kb, (TriMode75Keyboard, LenovoLOQKeyboard, WhiteBacklitLaptopKeyboard)):
                vid, pid = hex(self.kb.vid), hex(self.kb.pid)
            else:
                vid, pid = hex(EVISION_VID), hex(EVISION_98_PID)
        else:
            picked = pick_active_device(self.preferred_device)
            if picked is not None:
                connected = True
                model, transport, raw_vid, raw_pid = picked
                vid, pid = hex(raw_vid), hex(raw_pid)
            else:
                connected = False
                model = None
                transport = None
                vid = hex(EVISION_VID)
                pid = hex(EVISION_98_PID)
            battery = None

        worker_alive = bool(self.worker_thread is not None and self.worker_thread.is_alive())
        swarm = snap["swarm"]
        stale_swarm = self.kb is not None and model == "trimode_75" and (
            swarm is None or swarm[0] != transport
        )
        return {
            "connected": connected,
            "vid": vid,
            "pid": pid,
            "deviceModel": model,
            "transport": transport,
            "battery": battery,
            "availableDevices": available,
            "activeDevices": ([self.device_model] if self.kb is not None and self.device_model else [])
                             + (["lenovo_loq"] if self.loq_kb is not None else []),
            "autoDeviceModel": auto_target[0] if auto_target else None,
            "externalDeviceModel": external_target[0] if external_target else None,
            "deviceTransports": {
                model: "internal-white" if model == "lenovo_loq" and cap_info.get("effectiveCapability") == "white-backlit" else transport
                for model, transport, _, _ in candidates
            },
            "preferredDevice": self.preferred_device,
            "activeMode": self.mode,
            "paused": self.paused,
            "workerAlive": worker_alive,
            "lastError": self.last_error,
            "hardwareConfirmed": self.hardware_confirmed and not stale_swarm and transport != "2.4g",
            "lastWriteTime": self.last_write_time,
            "writeSuccessCount": self.write_success_count,
            "writeErrorCount": self.write_error_count,
            "brightness": self.brightness,
            "customKeysCount": len(self.custom_keys),
            "conflict": "Vendor RGB Driver" if is_vendor_rgb_driver_running(model) else None,
            "laptopCapability": cap_info.get("effectiveCapability", "unknown"),
            "laptopLighting": (
                "white" if cap_info.get("effectiveCapability") == "white-backlit" else
                ("per-key" if cap_info.get("hasPerKey") else "zones")
                if cap_info.get("hasRgb") else None
            ),
            "keybloomProtocol": 1,
            "swarmBluetoothLighting": True,
            "keybloomPresets": list(KEYBLOOM_PRESETS),
            "keybloomBackgroundInput": bool(self.keybloom_input and self.keybloom_input.active),
            "keybloomPreset": self.params.get("lightingPreset", "screen-sync") if self.mode == "keybloom" else None,
            "keybloomRevision": self.keybloom_revision,
            "keybloomAppliedRevision": None if stale_swarm else self.keybloom_applied_revision,
            "autoLaptopCapability": cap_info.get("autoCapability", "unknown"),
            "laptopCapabilityOverride": cap_info.get("override", "auto"),
            "whiteBacklightLevels": int(cap_info.get("whiteLevels") or 0),
            "laptopBacklightReason": cap_info.get("reason", ""),
        }

    def _run_loop(self, gen, mode, stop_event):
        while not stop_event.is_set() and gen == self.generation:
            sampler = None
            audio_tracker = None
            beat_tracker = None
            try:
                self.last_error = None
                kb = self._ensure_kb()
                ncols = 16 if (self._is_swarm(kb) or self._is_loq(kb)) else 21

                if mode == "keybloom":
                    with self.lock:
                        preset = self.params.get("lightingPreset", "screen-sync")
                    if preset == "screen-sync":
                        sampler = SafeScreenSampler(cols=ncols, rows=6)
                        self._loop_keybloom(kb, sampler, ncols, gen, stop_event)
                    else:
                        self._loop_keybloom_lighting(kb, gen, stop_event)
                    continue
                elif mode == "ambilight":
                    sampler = SafeScreenSampler(cols=ncols, rows=6)
                    with self.lock:
                        audio_pump = bool(self.params.get("audioPump", True))
                    if audio_pump:
                        audio_tracker = AudioBeatTracker(compute_bands=False)
                        audio_tracker.start()
                    self._loop_ambilight(kb, sampler, audio_tracker, ncols, gen, stop_event)
                elif mode == "visualizer":
                    beat_tracker = BeatOnsetTracker()
                    beat_tracker.start()
                    self._loop_visualizer(kb, beat_tracker, ncols, gen, stop_event)
                elif mode == "banner":
                    self._loop_banner(kb, ncols, gen, stop_event)
                elif mode == "custom":
                    self._loop_custom(kb, gen, stop_event)

            except Exception as e:
                self.last_error = str(e)
                print(f"[Bridge Worker Recovering] mode={mode}: {e}")
                if gen == self.generation:
                    self._close_kb()
            finally:
                if mode == "keybloom" and gen == self.generation and self.keybloom_input:
                    self.keybloom_input.set_enabled(False)
                if sampler:
                    sampler.close()
                if audio_tracker:
                    audio_tracker.stop()
                if beat_tracker:
                    beat_tracker.stop()

            if not stop_event.is_set() and gen == self.generation:
                stop_event.wait(0.8)

    def _custom_zones_for_loq(self, keys_snapshot):
        zone_acc = [[0, 0, 0, 0] for _ in range(4)]
        for kid, (r, c) in SWARM_KEY_GRID.items():
            if kid in keys_snapshot:
                zi = min(3, c // 4)
                kr, kg, kb_c = keys_snapshot[kid]
                zone_acc[zi][0] += kr
                zone_acc[zi][1] += kg
                zone_acc[zi][2] += kb_c
                zone_acc[zi][3] += 1
        return [
            (acc[0] // acc[3], acc[1] // acc[3], acc[2] // acc[3]) if acc[3] else (0, 0, 0)
            for acc in zone_acc
        ]

    def _loop_custom(self, kb, gen, stop_event):
        is_swarm = self._is_swarm(kb)
        is_loq = self._is_loq(kb)
        while not stop_event.is_set() and gen == self.generation:
            started = time.monotonic()
            if self._lighting_target_changed(started):
                return
            with self.lock:
                keys_snapshot = dict(self.custom_keys)
                bright = self.brightness
            if not is_loq:
                self._maybe_attach_loq_mirror()
            if not is_loq and self.loq_kb is not None:
                zones = self._custom_zones_for_loq(keys_snapshot)
                self._send_loq_scaled(self.loq_kb, zones, bright, gen, stop_event, update_preview=False)
            if is_loq:
                zones = self._custom_zones_for_loq(keys_snapshot)
                self._send_loq_scaled(kb, zones, bright, gen, stop_event, update_preview=True)
                wait_s = 0.25
            elif is_swarm:
                swarm_map = {
                    kid: keys_snapshot.get(kid, (0, 0, 0))
                    for kid in SWARM_KEY_GRID
                }
                self._send_swarm_scaled(kb, swarm_map, bright, gen, stop_event)
                wait_s = max(0, 0.10 - (time.monotonic() - started)) if kb.transport in ("2.4g", "bluetooth") else 0.16
            else:
                buf = bytearray(3 * EVISION_BUF_LEDS)
                for kid, (r, g, b) in keys_snapshot.items():
                    led_idx = KEY_ID_TO_LED.get(kid)
                    if led_idx is not None:
                        buf_idx = led_idx * 3
                        if buf_idx + 2 < len(buf):
                            buf[buf_idx] = r
                            buf[buf_idx + 1] = g
                            buf[buf_idx + 2] = b
                self._send_scaled(kb, buf, bright, gen, stop_event)
                wait_s = 0.18
            self.custom_wake.wait(wait_s)
            self.custom_wake.clear()

    def _fill_unmapped(self, buf, col_color_fn):
        for led_idx in _UNMAPPED_LEDS:
            idx = led_idx * 3
            if idx + 2 < len(buf):
                r, g, b = col_color_fn(led_idx)
                buf[idx], buf[idx + 1], buf[idx + 2] = r, g, b

    def _active_receiver_path(self):
        kb = self.kb
        return kb.path if isinstance(kb, TriMode75Keyboard) and kb.transport == "2.4g" else None

    def _probe_lighting_target(self, route, receiver_path):
        _, preferred, _ = route
        picked = pick_active_device(preferred, force=True, active_receiver_path=receiver_path)
        self._target_probe_result = (route, picked)

    def _lighting_target_changed(self, now):
        route = (self.generation, self.preferred_device, self.kb)
        completed = self._target_probe_result
        if completed is not None:
            self._target_probe_result = None
            previous, picked = completed
            if previous == route:
                model, transport = picked[:2] if picked else (None, None)
                changed = model != self.device_model or (model != "lenovo_loq" and transport != self.transport)
                self._target_probe_misses = self._target_probe_misses + 1 if changed else 0
                if changed and (self.transport != "2.4g" or transport == "wired" or self._target_probe_misses >= 2):
                    self._target_probe_misses = 0
                    return True
        if now - self._last_target_probe < 3:
            return False
        if self._target_probe_result is not None or (
            self._target_probe_thread is not None and self._target_probe_thread.is_alive()
        ):
            return False
        self._last_target_probe = now
        self._target_probe_thread = threading.Thread(
            target=self._probe_lighting_target, args=(route, self._active_receiver_path()), daemon=True
        )
        self._target_probe_thread.start()
        return False

    def _loop_keybloom_lighting(self, kb, gen, stop_event):
        while not stop_event.is_set() and gen == self.generation:
            with self.lock:
                self.custom_wake.clear()
                now = time.monotonic()
                params = dict(self.params)
                bright = self.brightness
                if self.keybloom_input and gen == self.generation:
                    self.keybloom_input.set_enabled(self.kb is not None and self._accepts_keybloom_pulses())
                preset = params.get("lightingPreset", "screen-sync")
                definition = KEYBLOOM_PRESETS[preset]
                pulse_speed = params["lightingSpeed"] if definition.get("pulseSpeed") else 1
                pulse_lifetime = definition.get("heartDuration", 1) / pulse_speed
                wired_heart = "wiredHeart" in definition and (
                    isinstance(self.kb, Evision98Keyboard)
                    or (self._is_swarm(self.kb) and self.kb.transport == "wired")
                )
                if wired_heart:
                    pulse_lifetime = max(pulse_lifetime, definition["wiredHeart"]["durationSeconds"] / params["lightingSpeed"])
                self.keybloom_pulses = deque(
                    pulse for pulse in self.keybloom_pulses if now - pulse[2] < pulse_lifetime
                )
                pulses = tuple(
                    (x, y, now - when, stroke)
                    for x, y, when, stroke in self.keybloom_pulses
                    if when <= now
                )
                revision = self.keybloom_revision
                started = self.keybloom_started
            if preset == "screen-sync" or self._lighting_target_changed(now):
                return
            if self.kb is None:
                raise OSError("Lighting keyboard disconnected")
            kb = self.kb
            is_swarm = self._is_swarm(kb)
            is_laptop = self._is_loq(kb)
            cols = 16 if (is_swarm or is_laptop) else 21
            elapsed = max(0, now - started)
            heart = preset == "spectrum-heart-ripple"
            layout = "trimode_75" if is_swarm else None if is_laptop else "evision_98"
            wireless = is_swarm and kb.transport in ("2.4g", "bluetooth")
            # A dim background would force every key into each wireless reaction frame.
            reaction_floor = 0 if wireless and preset == "reaction" else 0.04
            full = make_keybloom_sampler(
                params, "per-key", elapsed, pulses, grid_steps=(cols - 1, 5),
                layout=layout, reaction_floor=reaction_floor, wired=wired_heart,
            )

            def laptop_pattern(laptop):
                if isinstance(laptop, LegionSpectrumKeyboard):
                    if not heart:
                        return [(0, 0, 0)] * 4, full
                    spectrum = make_keybloom_sampler(params, "per-key", elapsed, pulses, grid_steps=laptop.grid_steps)
                    return [(0, 0, 0)] * 4, spectrum
                if isinstance(laptop, WhiteBacklitLaptopKeyboard):
                    white = make_keybloom_sampler(params, "white", elapsed, pulses)
                    return [white(0.5, 0.5)] * 4, None
                zones = make_keybloom_sampler(params, "zones", elapsed, pulses)
                return [zones((z + 0.5) / 4, 0.5) for z in range(4)], None

            unmapped = None if heart else lambda led: full(min(20, led // 8) / 20, (led % 8) / 7)
            confirmed = self._emit_spatial(
                kb, lambda r, c: full(c / (cols - 1), r / 5), unmapped, bright, gen, stop_event, laptop_pattern=laptop_pattern,
            )
            with self.lock:
                if gen == self.generation and revision == self.keybloom_revision:
                    self.keybloom_applied_revision = revision if confirmed else None
            interval = 0.10 if wireless else 0.065
            if heart and wireless and kb.transport == "bluetooth" and pulses:
                # The Bluetooth driver falls back to its normal cadence after a write failure.
                interval = 0.05
            self.custom_wake.wait(max(0.0, interval - (time.monotonic() - now)))

    def _loop_keybloom(self, kb, sampler, ncols, gen, stop_event):
        current_colors = None
        last_mode = None
        last_transition_time = 0
        min_floor = 40
        scene = SceneBrightness()
        last_output = None
        last_write = 0.0
        previous_input = None
        goal = None
        transition_start = None
        transition_from = None
        wireless = getattr(kb, "transport", "") in ("2.4g", "bluetooth")
        white_only = isinstance(kb, WhiteBacklitLaptopKeyboard)

        while not stop_event.is_set() and gen == self.generation:
            t0 = time.monotonic()
            with self.lock:
                params = dict(self.params)
                bright = self.brightness

            if params.get("lightingPreset", "screen-sync") != "screen-sync" or self._lighting_target_changed(time.monotonic()):
                return
            zone_mode = params.get("zoneMode", "21_columns")
            bf = float(params.get("brightnessFactor", 5.0))
            sf = float(params.get("saturationFactor", 6.5))
            thresh = float(params.get("colorChangeThreshold", 0.04))
            debounce_ms = int(params.get("debounceDurationMs", 250))
            steps = max(1, int(params.get("transitionSteps", 8)))
            delay_s = max(0.0, int(params.get("transitionDelayMs", 12)) / 1000.0)
            thresh_sq = (thresh * 255.0) ** 2

            grid = sampler.capture_grid()

            level = scene.update(sampler.scene_luma, t0)
            intensity = params.get("brightnessIntensity", 75) / 100 if params.get("brightnessSync") else 0
            frame_interval = 0.10 if wireless else 0.065
            keepalive = 0.45 if wireless else 1.0
            if white_only and intensity:
                # Drive the physical brightness steps from the filtered scene level.
                white = round(255 * (level * intensity + (1 - intensity) * min(1, level * bf)))
                output = (white, bright)
                if output != last_output or self.custom_wake.is_set() or t0 - last_write >= keepalive:
                    self.custom_wake.clear()
                    if self._send_loq_scaled(kb, [(white,) * 3] * 4, bright, gen, stop_event):
                        last_output, last_write = output, t0
                stop_event.wait(max(0, frame_interval - (time.monotonic() - t0)))
                continue

            bright = round(bright * (1 - intensity * (1 - level)))
            inputs = (grid, zone_mode, bf, sf, intensity)
            if inputs != previous_input:
                previous_input = inputs

                # Separate exposure from hue so cuts to black use the filtered
                # scene level instead of instantly applying a second brightness drop.
                scene_peak = min(255, max(max(rgb) for row in grid for rgb in row) * bf)

                def enhance(rgb):
                    # A near-white pixel should not acquire a strong tint from the saturation boost.
                    if max(rgb) - min(rgb) <= 5:
                        value = min(255, round(sum(rgb) * bf / 3))
                        color = (value,) * 3
                    else:
                        color = adjust_saturation(*increase_brightness(*rgb, bf), sf)
                    peak = max(color)
                    if scene_peak <= min_floor and intensity:
                        return (round(min_floor + (255 - min_floor) * intensity),) * 3
                    if not peak:
                        return (min_floor,) * 3
                    gain = 1 + intensity * (255 / scene_peak - 1)
                    return tuple(min(255, round(channel * max(min_floor / peak, gain))) for channel in color)

                if zone_mode == "2d_grid":
                    target = [[enhance(row[c]) for row in grid] for c in range(ncols)]
                else:
                    count = {"5_zones": 5, "7_zones": 7}.get(zone_mode, ncols)
                    bounds = [round(z * ncols / count) for z in range(count + 1)]
                    target = []
                    for left, right in zip(bounds, bounds[1:]):
                        samples = [rgb for row in grid for rgb in row[left:right]]
                        mean = tuple(sum(channel) // len(samples) for channel in zip(*samples))
                        target.extend([enhance(mean)] * (right - left))

            def send_cols(cols):
                return self._emit_spatial(
                    kb,
                    lambda r, c: cols[c][r] if zone_mode == "2d_grid" else cols[c],
                    lambda led: cols[min(ncols - 1, led // 8)][min(5, led % 8)] if zone_mode == "2d_grid" else cols[min(ncols - 1, led // 8)],
                    bright,
                    gen,
                    stop_event,
                )

            # Advance at most one transition frame per capture. Slow HID writes
            # never queue a burst of stale colors behind the next scene.
            duration = steps * delay_s if steps > 1 else 0
            if current_colors is None or zone_mode != last_mode:
                current_colors = goal = target
                last_mode = zone_mode
                last_transition_time = t0
                transition_start = None
            elif target != goal and (t0 - last_transition_time) * 1000 >= debounce_ms:
                pairs = zip(target, goal)
                if zone_mode == "2d_grid":
                    pairs = ((a, b) for col, old in zip(target, goal) for a, b in zip(col, old))
                if any(sum((a - b) ** 2 for a, b in zip(rgb, old)) > thresh_sq for rgb, old in pairs):
                    transition_from, goal = current_colors, target
                    transition_start = last_transition_time = t0

            if transition_start is not None:
                t = min(1, (t0 - transition_start + 0.065) / duration) if duration else 1
                if t >= 1:
                    current_colors = goal
                    transition_start = None
                elif zone_mode == "2d_grid":
                    current_colors = [
                        [interpolate_color_hsv(a, b, t) for a, b in zip(col, dest)]
                        for col, dest in zip(transition_from, goal)
                    ]
                else:
                    current_colors = [interpolate_color_hsv(a, b, t) for a, b in zip(transition_from, goal)]

            output = (current_colors, bright)
            if output != last_output or t0 - last_write >= keepalive or self.custom_wake.is_set():
                self.custom_wake.clear()
                if send_cols(current_colors):
                    last_output, last_write = output, t0
            stop_event.wait(max(0, frame_interval - (time.monotonic() - t0)))

    def _loop_ambilight(self, kb, sampler, audio_tracker, ncols, gen, stop_event):
        current_grid = [[(0, 0, 0) for _ in range(ncols)] for _ in range(6)]
        current_solid = (0, 0, 0)
        while not stop_event.is_set() and gen == self.generation:
            if self._lighting_target_changed(time.monotonic()):
                return
            t0 = time.time()
            with self.lock:
                params = dict(self.params)
                bright = self.brightness

            sub_mode = params.get("subMode", "gamer-music")
            vibrance = float(params.get("vibrance", 3.0))
            gamma = float(params.get("gamma", 0.65))
            min_bright = int(params.get("minBright", 80))
            smooth = float(params.get("smoothFactor", 0.70))
            fps = max(10, min(16, int(params.get("fps", 15))))
            audio_pump = bool(params.get("audioPump", True))
            interval = max(0.065, 1.0 / fps)

            grid = sampler.capture_grid()

            bright_mul = 1.0
            if audio_pump and audio_tracker:
                _, bright_mul, _, _ = audio_tracker.get_state()

            if sub_mode == "ambient":
                tot_w = 0.0
                ar_acc = ag_acc = ab_acc = 0.0
                for row in grid:
                    for r, g, b in row:
                        rf, gf, bf = r / 255.0, g / 255.0, b / 255.0
                        cmax, cmin = max(rf, gf, bf), min(rf, gf, bf)
                        w = ((cmax - cmin) ** 1.4) * (cmax ** 0.5) + 0.02
                        ar_acc += rf * w
                        ag_acc += gf * w
                        ab_acc += bf * w
                        tot_w += w
                dr, dg, db = ar_acc / tot_w, ag_acc / tot_w, ab_acc / tot_w
                pk = max(dr, dg, db)
                if pk > 0.01:
                    ar, ag, ab = int(min(255, dr / pk * 255)), int(min(255, dg / pk * 255)), int(min(255, db / pk * 255))
                else:
                    ar, ag, ab = min_bright, min_bright, min_bright
                current_solid = (
                    int(current_solid[0] + smooth * (ar - current_solid[0])),
                    int(current_solid[1] + smooth * (ag - current_solid[1])),
                    int(current_solid[2] + smooth * (ab - current_solid[2])),
                )
                self._emit_solid(kb, current_solid, bright, gen, stop_event)
            else:
                eff_min_bright = min(min_bright, 14) if (self._is_loq(kb) or self.loq_kb is not None) else min_bright
                for r in range(6):
                    for c in range(ncols):
                        rv, gv, bv = grid[r][c]
                        pr, pg, pb = apply_color_modulation(
                            rv, gv, bv,
                            brightness_mul=bright_mul,
                            vibrance=vibrance,
                            gamma=gamma,
                            min_bright=eff_min_bright,
                        )
                        cr, cg, cb = current_grid[r][c]
                        current_grid[r][c] = (
                            int(cr + smooth * (pr - cr)),
                            int(cg + smooth * (pg - cg)),
                            int(cb + smooth * (pb - cb)),
                        )
                if self.loq_kb is not None and not (
                    isinstance(self.loq_kb, WhiteBacklitLaptopKeyboard) and self.loq_kb.rgb_fallback is None
                ):
                    # Dual-sync mode: align external keyboard & RGB laptop identically across 4 chroma-weighted quadrants
                    synced_zones = self._zones_from_spatial(lambda r, c: current_grid[r][c], ncols)
                    color_fn = lambda r, c: synced_zones[min(3, int(c * 4 / ncols))]
                    unmapped_fn = lambda led: synced_zones[min(3, int(min(ncols - 1, 16 + (led % 5)) * 4 / ncols))]
                else:
                    color_fn = lambda r, c: current_grid[r][c]
                    unmapped_fn = lambda led: current_grid[min(5, led % 8)][min(ncols - 1, 16 + (led % 5))]
                self._emit_spatial(
                    kb,
                    color_fn,
                    unmapped_fn,
                    bright,
                    gen,
                    stop_event,
                )

            rem = interval - (time.time() - t0)
            if rem > 0:
                stop_event.wait(rem)

    def _loop_visualizer(self, kb, beat_tracker, ncols, gen, stop_event):
        interval = 0.065  # ~15 FPS max so key scanning never misses a key release
        smoothed_peaks = [0.0] * ncols

        while not stop_event.is_set() and gen == self.generation:
            if self._lighting_target_changed(time.monotonic()):
                return
            t0 = time.time()
            with self.lock:
                params = dict(self.params)
                bright = self.brightness

            effect = params.get("effect", "beat-bars")
            theme = params.get("theme", "dj")
            sensitivity = float(params.get("sensitivity", 1.4))
            decay = float(params.get("decay", 0.85))
            peak_caps = bool(params.get("peakCaps", True))
            c1 = hex_to_rgb(params.get("customColor1", "#FF0080"))
            c2 = hex_to_rgb(params.get("customColor2", "#00E5FF"))

            is_playing, beat_pulse, heights, _ = beat_tracker.get_state()

            def theme_color(row, col, h, pk):
                if theme == "custom":
                    row_from_bottom = 5 - row
                    if row_from_bottom <= h:
                        t = col / max(1.0, float(ncols - 1))
                        return (
                            int(c1[0] + (c2[0] - c1[0]) * t),
                            int(c1[1] + (c2[1] - c1[1]) * t),
                            int(c1[2] + (c2[2] - c1[2]) * t),
                        )
                    elif peak_caps and row_from_bottom == int(pk):
                        return (255, 255, 255)
                    return (8, 10, 15)
                elif theme == "ice":
                    row_from_bottom = 5 - row
                    if row_from_bottom <= h:
                        ratio = row_from_bottom / 5.0
                        return (int(165 * ratio), int(80 + 160 * ratio), 255)
                    elif peak_caps and row_from_bottom == int(pk):
                        return (255, 255, 255)
                    return (5, 10, 22)
                mapped_col = min(20, int(round(col * 20.0 / max(1, ncols - 1))))
                return get_beat_bar_color(row, mapped_col, h, pk if peak_caps else -1, theme=theme)

            if effect == "pulse-all":
                scaled_pulse = min(1.0, beat_pulse * sensitivity * 0.75)
                val = int(20 + scaled_pulse * 235) if is_playing else 20
                if theme == "custom":
                    r = int(c1[0] * (val / 255.0))
                    g = int(c1[1] * (val / 255.0))
                    b = int(c1[2] * (val / 255.0))
                elif theme == "ice":
                    r, g, b = int(val * 0.35), int(val * 0.8), val
                else:
                    r = val
                    g = int(val * 0.25) if theme == "fire" else int(val * 0.6)
                    b = int(val * 0.9) if theme == "neon" else 0
                self._emit_solid(kb, (r, g, b), bright, gen, stop_event)
            elif effect == "v-beat":
                center = (ncols - 1) / 2.0
                avg_h = (sum(heights) / 21.0) if heights else 0.0
                sens_scale = sensitivity / 1.4
                base_v = min(6.0, (avg_h * 0.75 + beat_pulse * 3.2) * sens_scale) if is_playing else 0.5
                col_heights = []
                for col in range(ncols):
                    dist = abs(col - center) / max(1.0, center)
                    h = min(6.0, max(0.0, base_v * (1.0 - dist * 0.45)))
                    col_heights.append(h)
                    smoothed_peaks[col] = max(h, smoothed_peaks[col] * decay)
                self._emit_spatial(
                    kb,
                    lambda r, c: theme_color(r, c, col_heights[c], smoothed_peaks[c]),
                    lambda led: theme_color(min(5, led % 6), 17 + (led % 4), col_heights[min(ncols - 1, 17 + (led % 4))], smoothed_peaks[min(ncols - 1, 17 + (led % 4))]),
                    bright,
                    gen,
                    stop_event,
                )
            else:
                sens_scale = sensitivity / 1.4
                col_heights = []
                for col in range(ncols):
                    band_idx = min(20, int(round(col * 20.0 / max(1, ncols - 1))))
                    raw_h = heights[band_idx] * 0.78 + beat_pulse * 1.1
                    h = min(6.0, max(0.0, raw_h * sens_scale)) if is_playing else 0.0
                    col_heights.append(h)
                    smoothed_peaks[col] = max(h, smoothed_peaks[col] * decay)
                self._emit_spatial(
                    kb,
                    lambda r, c: theme_color(r, c, col_heights[c], smoothed_peaks[c]),
                    lambda led: theme_color(min(5, led % 6), 17 + (led % 4), col_heights[min(ncols - 1, 17 + (led % 4))], smoothed_peaks[min(ncols - 1, 17 + (led % 4))]),
                    bright,
                    gen,
                    stop_event,
                )

            rem = interval - (time.time() - t0)
            if rem > 0:
                stop_event.wait(rem)

    def _loop_banner(self, kb, ncols, gen, stop_event):
        pos = 0.0
        last_t = time.time()

        while not stop_event.is_set() and gen == self.generation:
            if self._lighting_target_changed(time.monotonic()):
                return
            now = time.time()
            dt = now - last_t
            last_t = now

            with self.lock:
                params = dict(self.params)
                bright = self.brightness

            text = str(params.get("text", "AURASYNC")).upper()[:32] or "AURASYNC"
            style = params.get("style", "scroll")
            color_mode = params.get("colorMode", "rainbow")
            c1 = hex_to_rgb(params.get("color1", "#FF0080"))
            c2 = hex_to_rgb(params.get("color2", "#00E5FF"))
            speed = float(params.get("speed", 10.0))
            spacing = max(1, int(params.get("spacing", 1)))

            def color_at(c):
                if color_mode == "solid":
                    return c1
                if color_mode == "gradient":
                    t = c / max(1.0, float(ncols - 1))
                    return (
                        int(c1[0] + (c2[0] - c1[0]) * t),
                        int(c1[1] + (c2[1] - c1[1]) * t),
                        int(c1[2] + (c2[2] - c1[2]) * t),
                    )
                hue = ((c / float(ncols)) + now * 0.35) % 1.0
                return (
                    int((math.sin(hue * 2 * math.pi) * 0.5 + 0.5) * 255),
                    int((math.sin((hue + 0.33) * 2 * math.pi) * 0.5 + 0.5) * 255),
                    int((math.sin((hue + 0.66) * 2 * math.pi) * 0.5 + 0.5) * 255),
                )

            if style == "giant":
                char_idx = int(now / max(0.3, 2.5 - speed * 0.08)) % len(text)
                ch = text[char_idx]
                giant_lines = GIANT_LETTERS.get(ch)
                bmp = FONT_6X5.get(ch, FONT_6X5[' '])

                def giant_rc(r, c):
                    if giant_lines is not None:
                        src_c = c if ncols == 21 else min(20, int(round(c * 20.0 / max(1, ncols - 1))))
                        active = giant_lines[r].ljust(21)[src_c] == '#'
                    else:
                        if ncols == 21:
                            active = 3 <= c <= 17 and bmp[r][(c - 3) // 3] == '1'
                        else:
                            active = 1 <= c <= 15 and bmp[r][(c - 1) // 3] == '1'
                    return color_at(c) if active else (6, 8, 12)

                self._emit_spatial(kb, giant_rc, None, bright, gen, stop_event)
            else:
                padded = f"  {text}   "
                cols_list = []
                for ch in padded:
                    bmp = FONT_6X5.get(ch, FONT_6X5[' '])
                    for c_idx in range(5):
                        cols_list.append([1 if bmp[r][c_idx] == '1' else 0 for r in range(6)])
                    for _ in range(spacing):
                        cols_list.append([0] * 6)
                total_w = max(1, len(cols_list))
                pos = (pos + dt * speed) % total_w
                start_col = int(pos)

                def scroll_rc(r, c):
                    active = cols_list[(start_col + c) % total_w][r] == 1
                    return color_at(c) if active else (6, 8, 12)

                self._emit_spatial(kb, scroll_rc, None, bright, gen, stop_event)

            stop_event.wait(0.065)


class SharedKeyboardInput:
    """Track each worker's subscription to the Windows keyboard listener."""

    def __init__(self, background, subscriptions, lock, target):
        self.background = background
        self.subscriptions = subscriptions
        self.lock = lock
        self.target = target

    @property
    def active(self):
        return self.background.active

    def set_enabled(self, enabled):
        with self.lock:
            self.subscriptions[self.target] = enabled
            self.background.set_enabled(any(self.subscriptions.values()))


class KeyboardOutputs:
    """Keep one hardware session and effect worker per keyboard target."""

    def __init__(self):
        self.laptop = AuraSyncBridgeController()
        self.external = AuraSyncBridgeController()
        self.laptop.preferred_device = "lenovo_loq"
        self.external.preferred_device = "external"
        self.selected = "auto"
        self.lock = threading.RLock()
        self.all_started = None

    def _target(self, preferred):
        if preferred in ("lenovo_loq", "external", "evision_98", "trimode_75"):
            return preferred
        if preferred == "all":
            return preferred
        picked = pick_active_device(active_receiver_path=self.external._active_receiver_path())
        return "lenovo_loq" if picked and picked[0] == "lenovo_loq" else "external"

    def _outputs(self, target):
        if target == "all":
            return (("external", self.external), ("lenovo_loq", self.laptop))
        if target == "lenovo_loq":
            return ((target, self.laptop),)
        return ((target, self.external),)

    def _primary(self, target):
        route = self._target(target)
        if route == "all":
            route = self._target("auto")
        return self._outputs(route)[0][1]

    def _select_for_write(self, preferred_device):
        preferred = str(preferred_device or "").strip().lower()
        if preferred in ALLOWED_DEVICE_PREFS:
            self.selected = preferred
        return self._target(self.selected)

    def set_mode(self, mode, params=None, brightness=None, paused=None, preferred_device=None):
        with self.lock:
            target = self._select_for_write(preferred_device)
            primary = self._primary(target)
            started = None
            if target == "all" and mode == "keybloom":
                preset = _sanitize_params(mode, params or {}).get("lightingPreset", "screen-sync")
                if self.all_started is None or any(
                    output.mode != mode or output.params.get("lightingPreset") != preset
                    for _, output in self._outputs(target)
                ):
                    self.all_started = time.monotonic()
                started = self.all_started
            revision = None
            for route, output in self._outputs(target):
                applied = output.set_mode(mode, params, brightness, paused, route, started)
                if output is primary:
                    revision = applied
            if target != "all":
                self.all_started = None
            return revision

    def set_custom_keys(self, keys, brightness=None, preferred_device=None):
        with self.lock:
            target = self._select_for_write(preferred_device)
            self.all_started = None
            for route, output in self._outputs(target):
                output.set_custom_keys(keys, brightness, route)

    def get_status(self, target=None):
        with self.lock:
            preferred = target if target in ALLOWED_DEVICE_PREFS else self.selected
            output = self._primary(preferred)
            status = output.get_status()
            status["preferredDevice"] = preferred
            status["activeDevices"] = [
                worker.device_model for worker in (self.external, self.laptop)
                if worker.kb is not None and worker.device_model
            ]
            return status

    def preview_output(self, target=None):
        with self.lock:
            return self._primary(target if target in ALLOWED_DEVICE_PREFS else self.selected)

    def get_loq_calibration(self):
        return self.laptop.get_loq_calibration()

    def set_loq_calibration(self, data):
        return self.laptop.set_loq_calibration(data)

    def get_external_calibration(self):
        return self.external.get_external_calibration()

    def set_external_calibration(self, data):
        return self.external.set_external_calibration(data)

    def set_laptop_capability(self, override):
        with self.lock:
            result = self.laptop.set_laptop_capability(override)
            with self.external.lock:
                self.external.laptop_cap_override = self.laptop.laptop_cap_override
                self.external._laptop_cap_cache = None
            return result

    def start_calibration_test(self, target, preferred, color, brightness):
        output = self.laptop if target == "loq" else self.external
        return output.start_calibration_test(target, preferred, color, brightness)

    def attach_keyboard_input(self, background):
        subscriptions = {}
        lock = threading.Lock()
        for target, output in self._outputs("all"):
            output.keybloom_input = SharedKeyboardInput(background, subscriptions, lock, target)

    def keybloom_usage(self, usage):
        self.external.keybloom_usage(usage)
        self.laptop.keybloom_usage(usage)

    def keybloom_pulse(self, x, y, stroke=None, source=None, target=None):
        with self.lock:
            route = self._target(target if target in ALLOWED_DEVICE_PREFS else self.selected)
            for _, output in self._outputs(route):
                output.keybloom_pulse(x, y, stroke, source)

    def reset(self):
        with self.lock:
            self.all_started = None
            self.external.reset()
            self.laptop.reset()


CONTROLLER = KeyboardOutputs()
atexit.register(CONTROLLER.reset)


class BridgeHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _is_trusted_request(self):
        # 1. Host validation (mitigates DNS rebinding)
        host = (self.headers.get("Host") or "").split(":")[0].lower()
        if host and host not in ("127.0.0.1", "localhost"):
            return False, None

        # 2. Fetch-metadata check (mitigates cross-site request triggers even without Origin)
        sec_site = (self.headers.get("Sec-Fetch-Site") or "").lower()
        if sec_site == "cross-site":
            return False, None

        # 3. Strict Origin allowlist (replaces wildcard CORS '*')
        origin = (self.headers.get("Origin") or "").rstrip("/")
        if origin:
            if origin not in _get_allowed_origins():
                return False, None
            return True, origin
        return True, None

    def _write_security_headers(self, allowed_origin):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Vary", "Origin")
        if allowed_origin:
            self.send_header("Access-Control-Allow-Origin", allowed_origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, code, payload, allowed_origin=None):
        body = json.dumps(payload).encode("utf-8")
        try:
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self._write_security_headers(allowed_origin)
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass

    def do_OPTIONS(self):
        ok, origin = self._is_trusted_request()
        if not ok:
            self._send_json(403, {"error": "Forbidden origin"})
            return
        self.send_response(204)
        self._write_security_headers(origin)
        self.end_headers()

    def do_GET(self):
        ok, origin = self._is_trusted_request()
        if not ok:
            self._send_json(403, {"error": "Forbidden origin"})
            return

        target = parse_qs(urlsplit(self.path).query).get("target", [None])[0]
        if self.path.startswith("/api/status"):
            self._send_json(200, CONTROLLER.get_status(target), origin)
        elif self.path.startswith("/api/loq-calibration"):
            self._send_json(200, {"ok": True, **CONTROLLER.get_loq_calibration()}, origin)
        elif self.path.startswith("/api/external-calibration"):
            self._send_json(200, {"ok": True, **CONTROLLER.get_external_calibration()}, origin)
        elif self.path.startswith("/api/preview"):
            output = CONTROLLER.preview_output(target)
            self._send_json(200, {
                "ok": True,
                "mode": output.mode,
                "deviceModel": output.device_model,
                "keybloomPreset": output.params.get("lightingPreset") if output.mode == "keybloom" else None,
                "keybloomConfirmed": (
                    output.keybloom_applied_revision == output.keybloom_revision
                    and output.keybloom_applied_revision is not None
                ),
                "keys": output.last_preview,
            }, origin)
        elif self.path.startswith("/api/layout"):
            output = CONTROLLER.preview_output(target)
            is_swarm = output.device_model in ("trimode_75", "lenovo_loq")
            led_map = (
                {str(k): int(v) for k, v in KEY_ID_TO_SWARM_MATRIX.items()}
                if is_swarm
                else {str(k): int(v) for k, v in KEY_ID_TO_LED.items()}
            )
            self._send_json(200, {
                "ok": True,
                "deviceModel": output.device_model,
                "ledCount": 122 if output.device_model == "trimode_75" else (4 if output.device_model == "lenovo_loq" else EVISION_BUF_LEDS),
                "keyIdToLed": led_map,
            }, origin)
        else:
            self._send_json(404, {"error": "Not found"}, origin)

    def do_POST(self):
        ok, origin = self._is_trusted_request()
        if not ok:
            self._send_json(403, {"error": "Forbidden origin"})
            return

        ctype = (self.headers.get("Content-Type") or "").lower()
        if not ctype.startswith("application/json"):
            self._send_json(415, {"error": "Content-Type must be application/json"}, origin)
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length"}, origin)
            return
        if length < 0:
            self._send_json(400, {"error": "Invalid Content-Length"}, origin)
            return
        if length > MAX_BODY_BYTES:
            self._send_json(413, {"error": "Payload too large"}, origin)
            return

        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Invalid JSON"}, origin)
            return
        if not isinstance(data, dict):
            self._send_json(400, {"error": "JSON body must be an object"}, origin)
            return

        try:
            if self.path == "/api/mode":
                mode = data.get("mode", "keybloom")
                params = data.get("params", {})
                brightness = data.get("brightness")
                paused = data.get("paused")
                preferred_device = data.get("deviceModel")
                revision = CONTROLLER.set_mode(
                    mode,
                    params=params,
                    brightness=brightness,
                    paused=paused,
                    preferred_device=preferred_device,
                )
                self._send_json(200, {"ok": True, "requestedKeybloomRevision": revision, **CONTROLLER.get_status()}, origin)
            elif self.path == "/api/custom-keys":
                keys = data.get("keys", {})
                brightness = data.get("brightness")
                preferred_device = data.get("deviceModel")
                CONTROLLER.set_custom_keys(keys, brightness=brightness, preferred_device=preferred_device)
                self._send_json(200, {"ok": True, **CONTROLLER.get_status()}, origin)
            elif self.path == "/api/keybloom-pulse":
                CONTROLLER.keybloom_pulse(data.get("x"), data.get("y"), data.get("stroke"), data.get("source"), data.get("deviceModel"))
                self._send_json(200, {"ok": True}, origin)
            elif self.path == "/api/calibration-test":
                CONTROLLER.start_calibration_test(
                    data.get("target"), data.get("deviceModel", "auto"),
                    data.get("color"), data.get("brightness"),
                )
                self._send_json(200, {"ok": True}, origin)
            elif self.path == "/api/loq-calibration":
                cal_res = CONTROLLER.set_loq_calibration(data)
                self._send_json(200, {"ok": True, **cal_res}, origin)
            elif self.path == "/api/external-calibration":
                cal_res = CONTROLLER.set_external_calibration(data)
                self._send_json(200, {"ok": True, **cal_res}, origin)
            elif self.path == "/api/laptop-capability":
                cap_res = CONTROLLER.set_laptop_capability(data.get("override", "auto"))
                self._send_json(200, {"ok": True, "capability": cap_res, **CONTROLLER.get_status()}, origin)
            elif self.path == "/api/reset":
                CONTROLLER.reset()
                self._send_json(200, {"ok": True, **CONTROLLER.get_status()}, origin)
            else:
                self._send_json(404, {"error": "Not found"}, origin)
        except ValueError as ve:
            self._send_json(400, {"error": str(ve)}, origin)
        except OSError as error:
            if self.path in ("/api/loq-calibration", "/api/external-calibration"):
                self._send_json(500, {"error": "Could not write the calibration profile."}, origin)
            else:
                self._send_json(503, {"error": str(error)}, origin)


def main():
    # Attach process once at startup to WinSta0 + DPI-aware mode so screen sync never captures black!
    # Also run at BELOW_NORMAL_PRIORITY_CLASS so foreground games (PUBG PC, etc.) never drop frames.
    try:
        hw = ctypes.windll.user32.OpenWindowStationW("WinSta0", False, 0x37F)
        if hw:
            ctypes.windll.user32.SetProcessWindowStation(hw)
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        k32.SetPriorityClass.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        k32.SetPriorityClass(k32.GetCurrentProcess(), 0x00004000)
    except Exception:
        pass

    port = int(os.environ.get("AURASYNC_BRIDGE_PORT", "8765"))
    server = ThreadingHTTPServer(("127.0.0.1", port), BridgeHandler)
    background_input = BackgroundKeyboardInput(CONTROLLER.keybloom_usage)
    CONTROLLER.attach_keyboard_input(background_input)
    background_input.start()

    def _sig_handler(sig, frame):
        CONTROLLER.reset()
        sys.exit(0)

    signal.signal(signal.SIGINT, _sig_handler)
    signal.signal(signal.SIGTERM, _sig_handler)

    detected = pick_active_device("auto", force=True)
    dev_desc = f"{detected[0]} via {detected[1].upper()} (VID 0x{detected[2]:04X} / PID 0x{detected[3]:04X})" if detected else "None (Offline Preview)"
    print("=" * 64)
    print("  AuraSync Hub - Multi-Keyboard USB HID Bridge Server")
    print(f"  Listening on: http://127.0.0.1:{port}")
    print(f"  Keyboard Detected: {dev_desc}")
    print("  Running in background. Control via AuraSync Hub Web Controller.")
    print("=" * 64)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        CONTROLLER.reset()
        background_input.close()
        server.server_close()
        print("\n[+] Bridge stopped and keyboard restored.")


if __name__ == "__main__":
    main()
