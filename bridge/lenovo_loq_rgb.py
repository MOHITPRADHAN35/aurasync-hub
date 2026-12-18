#!/usr/bin/env python3
"""
Lenovo LOQ / Legion 4-Zone RGB Keyboard Driver (ITE 8295 HID Controller)

Communicates directly with ITE Tech Inc. 4-zone HID controllers
(VID 0x048D, PID 0xC9xx with FeatureReportByteLength == 33, e.g. 0x048D:0xC993
on Lenovo LOQ 15AHP9) over 33-byte HID Feature Reports (Report ID 0xCC).

Includes per-channel LED white-balance + PWM gamma calibration so Oranges,
Purples, Cyans, Yellows, and Whites match physical keycap diffuser diodes
accurately instead of washing out to lime/cyan-white.
"""

import ctypes
from ctypes import wintypes
import json
import math
import os
import tempfile
import hid

ITE_VID = 0x048D
ITE_PID_MASK = 0xFF00
ITE_PID_MATCH = 0xC900
LOQ_REPORT_ID = 0xCC
LOQ_CMD_SET = 0x16
LOQ_REPORT_LEN = 33

EFFECT_STATIC = 0x01
EFFECT_BREATH = 0x03
EFFECT_WAVE = 0x04
EFFECT_SMOOTH = 0x06

_CALIBRATION_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "loq_calibration.json")

CALIBRATION_PRESETS = {
    "balanced":         {"rGain": 0.92, "gGain": 0.88, "bGain": 1.00, "gamma": 1.40, "saturation": 1.20},
    "cool":             {"rGain": 0.86, "gGain": 0.86, "bGain": 1.00, "gamma": 1.35, "saturation": 1.25},
    "deep_purple_blue": {"rGain": 0.98, "gGain": 0.76, "bGain": 1.00, "gamma": 1.35, "saturation": 1.38},
    "warm":             {"rGain": 1.00, "gGain": 0.78, "bGain": 0.74, "gamma": 1.45, "saturation": 1.25},
    "vivid":            {"rGain": 0.96, "gGain": 0.84, "bGain": 1.00, "gamma": 1.55, "saturation": 1.40},
    "raw":              {"rGain": 1.00, "gGain": 1.00, "bGain": 1.00, "gamma": 1.00, "saturation": 1.00},
}
DEFAULT_CALIBRATION = dict(CALIBRATION_PRESETS["balanced"])


def _clamp_cal(val, lo, hi, default):
    try:
        f = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return round(max(lo, min(hi, f)), 3)


CALIBRATION_PRESET_ALIASES = {
    "neutral": "balanced",
    "cool_white": "cool",
    "ice_blue": "cool",
    "pure_cool": "cool",
    "warm_balanced": "warm",
}


def sanitize_calibration(raw_cfg, presets=None, default=None) -> dict:
    p_map = presets if presets is not None else CALIBRATION_PRESETS
    d_cfg = default if default is not None else DEFAULT_CALIBRATION
    if not isinstance(raw_cfg, dict):
        return dict(d_cfg)
    raw_preset = str(raw_cfg.get("preset", "")).strip().lower()
    preset_name = CALIBRATION_PRESET_ALIASES.get(raw_preset, raw_preset)
    if preset_name in p_map and len(raw_cfg) == 1:
        return dict(p_map[preset_name])
    base = p_map.get(preset_name, d_cfg)
    return {
        "rGain": _clamp_cal(raw_cfg.get("rGain", base["rGain"]), 0.25, 1.0, base["rGain"]),
        "gGain": _clamp_cal(raw_cfg.get("gGain", base["gGain"]), 0.25, 1.0, base["gGain"]),
        "bGain": _clamp_cal(raw_cfg.get("bGain", base["bGain"]), 0.25, 1.0, base["bGain"]),
        "gamma": _clamp_cal(raw_cfg.get("gamma", base["gamma"]), 0.6, 2.8, base["gamma"]),
        "saturation": _clamp_cal(raw_cfg.get("saturation", base["saturation"]), 0.5, 2.0, base["saturation"]),
    }


def load_calibration(path: str = _CALIBRATION_PATH, presets=None, default=None) -> dict:
    d_cfg = default if default is not None else DEFAULT_CALIBRATION
    try:
        with open(path, "r", encoding="utf-8") as f:
            return sanitize_calibration(json.load(f), presets=presets, default=d_cfg)
    except Exception:
        return dict(d_cfg)


def save_calibration(raw_cfg, path: str = _CALIBRATION_PATH, presets=None, default=None) -> dict:
    clean = sanitize_calibration(raw_cfg, presets=presets, default=default)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=os.path.dirname(os.path.abspath(path)),
            prefix=".calibration-", delete=False,
        ) as f:
            temporary = f.name
            json.dump(clean, f, indent=2)
            f.write("\n")
        os.replace(temporary, path)
        temporary = None
    finally:
        if temporary is not None:
            os.unlink(temporary)
    return clean


def calibrate_zone_rgb(r: int, g: int, b: int, cal: dict) -> tuple:
    """
    Apply saturation punch + hue-preserving PWM gamma + R/G/B diode gains.
    Using peak luminance gamma keeps Purples, Blues, Oranges, and Magentas
    true to hue instead of crushing secondary channels toward blue/red.
    Returns calibrated (r, g, b) integers in 0..255.
    """
    rf = max(0.0, min(1.0, r / 255.0))
    gf = max(0.0, min(1.0, g / 255.0))
    bf = max(0.0, min(1.0, b / 255.0))
    if rf == 0.0 and gf == 0.0 and bf == 0.0:
        return (0, 0, 0)

    sat = cal.get("saturation", 1.20)
    if abs(sat - 1.0) > 1e-3:
        lum = (rf + gf + bf) * (1.0 / 3.0)
        rf = max(0.0, min(1.0, lum + (rf - lum) * sat))
        gf = max(0.0, min(1.0, lum + (gf - lum) * sat))
        bf = max(0.0, min(1.0, lum + (bf - lum) * sat))

    gamma = cal.get("gamma", 1.40)
    peak = max(rf, gf, bf)
    if peak > 1e-6 and abs(gamma - 1.0) > 1e-3:
        gscale = math.pow(peak, gamma) / peak
        rf *= gscale
        gf *= gscale
        bf *= gscale

    ro = int(round(max(0.0, min(255.0, rf * cal.get("rGain", 0.92) * 255.0))))
    go = int(round(max(0.0, min(255.0, gf * cal.get("gGain", 0.88) * 255.0))))
    bo = int(round(max(0.0, min(255.0, bf * cal.get("bGain", 1.00) * 255.0))))
    return (ro, go, bo)


class _HIDP_CAPS(ctypes.Structure):
    _fields_ = [
        ("Usage", ctypes.c_ushort),
        ("UsagePage", ctypes.c_ushort),
        ("InputReportByteLength", ctypes.c_ushort),
        ("OutputReportByteLength", ctypes.c_ushort),
        ("FeatureReportByteLength", ctypes.c_ushort),
        ("Reserved", ctypes.c_ushort * 17),
        ("NumberLinkCollectionNodes", ctypes.c_ushort),
        ("NumberInputButtonCaps", ctypes.c_ushort),
        ("NumberInputValueCaps", ctypes.c_ushort),
        ("NumberInputDataIndices", ctypes.c_ushort),
        ("NumberOutputButtonCaps", ctypes.c_ushort),
        ("NumberOutputValueCaps", ctypes.c_ushort),
        ("NumberOutputDataIndices", ctypes.c_ushort),
        ("NumberFeatureButtonCaps", ctypes.c_ushort),
        ("NumberFeatureValueCaps", ctypes.c_ushort),
        ("NumberFeatureDataIndices", ctypes.c_ushort),
    ]


def _get_feature_len(path: bytes) -> int:
    k32 = ctypes.windll.kernel32
    hid_dll = ctypes.windll.hid
    h = k32.CreateFileA(path, 0, 3, None, 3, 0, None)
    if h in (-1, 0, wintypes.HANDLE(-1).value):
        return 0
    try:
        pp = ctypes.c_void_p()
        if not hid_dll.HidD_GetPreparsedData(h, ctypes.byref(pp)):
            return 0
        try:
            caps = _HIDP_CAPS()
            hid_dll.HidP_GetCaps(pp, ctypes.byref(caps))
            return int(caps.FeatureReportByteLength)
        finally:
            hid_dll.HidD_FreePreparsedData(pp)
    finally:
        k32.CloseHandle(h)


def find_loq_rgb_device():
    """
    Find Lenovo ITE 4-zone RGB HID endpoint (VID 0x048D, PID 0xC9xx, FeatureLen == 33).
    Returns (vid, pid, path) or None.
    """
    for d in hid.enumerate(ITE_VID, 0):
        pid = int(d.get("product_id", 0))
        if (pid & ITE_PID_MASK) != ITE_PID_MATCH:
            continue
        path = d["path"]
        if _get_feature_len(path) == LOQ_REPORT_LEN:
            return (ITE_VID, pid, path)
    return None


def build_loq_4zone_report(
    zones_rgb,
    effect: int = EFFECT_STATIC,
    speed: int = 0,
    hw_brightness: int = 2,
    wave_ltr: bool = False,
    wave_rtl: bool = False,
) -> bytes:
    """
    Build the exact 33-byte LENOVO_RGB_KEYBOARD_STATE Feature Report (0xCC 0x16).
    `zones_rgb` is a 4-element sequence of (r, g, b) tuples for Zone 1..Zone 4.
    """
    if len(zones_rgb) != 4:
        raise ValueError("Expected exactly 4 RGB zone tuples")
    pkt = bytearray(LOQ_REPORT_LEN)
    pkt[0] = LOQ_REPORT_ID
    pkt[1] = LOQ_CMD_SET
    pkt[2] = effect & 0xFF
    pkt[3] = (max(1, min(4, speed)) if effect != EFFECT_STATIC else 0) & 0xFF
    pkt[4] = max(0, min(2, int(hw_brightness))) & 0xFF
    for zi, (r, g, b) in enumerate(zones_rgb):
        off = 5 + zi * 3
        pkt[off] = max(0, min(255, int(r)))
        pkt[off + 1] = max(0, min(255, int(g)))
        pkt[off + 2] = max(0, min(255, int(b)))
    pkt[17] = 0
    pkt[18] = 1 if wave_ltr else 0
    pkt[19] = 1 if wave_rtl else 0
    return bytes(pkt)


class LenovoLOQKeyboard:
    """Low-overhead HID interface for Lenovo LOQ / Legion 4-Zone RGB keyboards."""

    def __init__(self, calibration: dict | None = None):
        self.dev = None
        self.vid = ITE_VID
        self.pid = 0
        self.path = None
        self.transport = "internal"
        self.calibration = sanitize_calibration(calibration) if calibration is not None else load_calibration()
        self._last_pkt = None

    def set_calibration(self, cfg: dict, persist: bool = True) -> dict:
        self.calibration = save_calibration(cfg) if persist else sanitize_calibration(cfg)
        self._last_pkt = None  # force re-send on next frame
        return dict(self.calibration)

    def connect(self):
        found = find_loq_rgb_device()
        if not found:
            raise RuntimeError("Lenovo 4-Zone RGB keyboard (ITE 8295, 33B feature report) not found.")
        vid, pid, path = found
        dev = hid.device()
        dev.open_path(path)
        self.dev = dev
        self.vid = vid
        self.pid = pid
        self.path = path
        print(f"[Lenovo LOQ] Connected 4-Zone RGB (VID=0x{vid:04X} PID=0x{pid:04X} cal={self.calibration})")

    def output_colors(self, zones_rgb):
        return [calibrate_zone_rgb(r, g, b, self.calibration) for r, g, b in zones_rgb]

    def send_zones(self, zones_rgb, force: bool = False, apply_calibration: bool = True) -> bool:
        """Send a static frame and return whether a report was written."""
        if not self.dev:
            raise OSError("Lenovo RGB device is not connected.")
        cal_zones = (
            self.output_colors(zones_rgb)
            if apply_calibration
            else [(int(r), int(g), int(b)) for r, g, b in zones_rgb]
        )
        all_off = all(r == 0 and g == 0 and b == 0 for r, g, b in cal_zones)
        hw_bright = 0 if all_off else 2
        pkt = build_loq_4zone_report(
            cal_zones,
            effect=EFFECT_STATIC,
            speed=0,
            hw_brightness=hw_bright,
        )
        if not force and pkt == self._last_pkt:
            return False
        if self.dev.send_feature_report(pkt) != len(pkt):
            raise OSError("Lenovo RGB feature report was not fully written.")
        self._last_pkt = pkt
        return True

    def set_hardware_effect(
        self,
        effect: str = "smooth",
        speed: int = 2,
        brightness: int = 2,
        zones_rgb=None,
    ):
        """Apply one of the controller's built-in hardware presets (used on clean reset/exit)."""
        if not self.dev:
            return
        zones = list(zones_rgb) if zones_rgb and len(zones_rgb) == 4 else [(0, 229, 255)] * 4
        eff_map = {
            "off": (0, False, False),
            "static": (EFFECT_STATIC, False, False),
            "breath": (EFFECT_BREATH, False, False),
            "wave-ltr": (EFFECT_WAVE, True, False),
            "wave-rtl": (EFFECT_WAVE, False, True),
            "smooth": (EFFECT_SMOOTH, False, False),
        }
        eff_code, wltr, wrtl = eff_map.get(effect, (EFFECT_SMOOTH, False, False))
        hb = 0 if effect == "off" else max(1, min(2, int(brightness)))
        pkt = build_loq_4zone_report(
            zones,
            effect=eff_code,
            speed=speed,
            hw_brightness=hb,
            wave_ltr=wltr,
            wave_rtl=wrtl,
        )
        self.dev.send_feature_report(pkt)
        self._last_pkt = pkt

    def end_direct(self):
        """Restore smooth rainbow hardware effect cleanly when stopping live sync."""
        try:
            self.set_hardware_effect("smooth", speed=2, brightness=2)
        except Exception:
            pass

    def close(self):
        if self.dev:
            try:
                self.dev.close()
            except Exception:
                pass
            self.dev = None


# =============================================================================
# Laptop Backlight Capability Auto-Detection (Full RGB vs. White Backlit Only)
# =============================================================================
IOCTL_ENERGY_SETTINGS = 0x831020E8
IOCTL_ENERGY_KEYBOARD = 0x83102144
_CAPABILITY_OVERRIDE_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "laptop_capability.json"
)
ALLOWED_CAPABILITY_OVERRIDES = ("auto", "rgb", "white-backlit")


def load_laptop_capability_override(path: str = _CAPABILITY_OVERRIDE_PATH) -> str:
    try:
        with open(path, "r", encoding="utf-8") as f:
            val = str(json.load(f).get("override", "auto")).strip().lower()
            return val if val in ALLOWED_CAPABILITY_OVERRIDES else "auto"
    except Exception:
        return "auto"


def save_laptop_capability_override(override: str, path: str = _CAPABILITY_OVERRIDE_PATH) -> str:
    clean = str(override).strip().lower()
    if clean not in ALLOWED_CAPABILITY_OVERRIDES:
        raise ValueError("Override must be 'auto', 'rgb', or 'white-backlit'")
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"override": clean}, f, indent=2)
    except Exception:
        pass
    return clean


def _energy_drv_ioctl(ioctl_code: int, in_val: int):
    """Issue a single DWORD IOCTL to Lenovo \\\\.\\EnergyDrv if available on this host."""
    k32 = ctypes.windll.kernel32
    h = k32.CreateFileW(r"\\.\EnergyDrv", 0xC0000000, 3, None, 3, 0x80, None)
    if h in (-1, 0, wintypes.HANDLE(-1).value):
        return None
    try:
        in_buf = ctypes.c_uint32(in_val)
        out_buf = ctypes.c_uint32(0)
        returned = wintypes.DWORD(0)
        ok = k32.DeviceIoControl(
            h,
            ioctl_code,
            ctypes.byref(in_buf),
            ctypes.sizeof(in_buf),
            ctypes.byref(out_buf),
            ctypes.sizeof(out_buf),
            ctypes.byref(returned),
            None,
        )
        return int(out_buf.value) if ok else None
    finally:
        k32.CloseHandle(h)


def _probe_energy_white_backlight():
    """Return 2 (Off/Low/High), 1 (Off/On), or 0 if EnergyDrv white backlight is not supported."""
    try:
        v2 = _energy_drv_ioctl(IOCTL_ENERGY_KEYBOARD, 0x1)
        if v2 is not None and (v2 >> 1) == 0x2:
            return 2
        v1 = _energy_drv_ioctl(IOCTL_ENERGY_SETTINGS, 0x2)
        if v1 is not None and (v1 & 16) == 16:
            return 1
    except Exception:
        pass
    return 0


def find_legion_spectrum_device():
    for descriptor in hid.enumerate(ITE_VID, 0xC197):
        path = descriptor["path"]
        if descriptor.get("usage_page") == 0xFF89 and _get_feature_len(path) == 960:
            return (ITE_VID, 0xC197, path)
    return None


def detect_laptop_backlight_capability(override: str = "auto") -> dict:
    """
    Detect whether the internal laptop keyboard supports full RGB (4-zone/Spectrum)
    or White Backlit Only (brightness/on-off).
    """
    ov = str(override).strip().lower()
    if ov not in ALLOWED_CAPABILITY_OVERRIDES:
        ov = "auto"

    loq = find_loq_rgb_device()
    spec = None if loq else find_legion_spectrum_device()
    white_levels = 0 if (loq or spec) else _probe_energy_white_backlight()

    if loq is not None:
        auto_cap = "rgb"
        reason = f"ITE 4-Zone RGB HID controller detected (VID=0x{loq[0]:04X} PID=0x{loq[1]:04X})"
        vid, pid = loq[0], loq[1]
    elif spec is not None:
        auto_cap = "rgb"
        reason = f"Legion Spectrum Per-Key RGB controller detected (VID=0x{spec[0]:04X} PID=0x{spec[1]:04X})"
        vid, pid = spec[0], spec[1]
    elif white_levels > 0:
        auto_cap = "white-backlit"
        reason = f"White-backlit only laptop keyboard detected ({white_levels}-level EnergyDrv controller)"
        vid, pid = 0x17EF, 0x0001
    else:
        auto_cap = "unknown"
        reason = "No internal RGB or EnergyDrv white-backlight controller detected on this host"
        vid, pid = 0, 0

    effective = auto_cap if ov == "auto" else ov
    return {
        "autoCapability": auto_cap,
        "effectiveCapability": effective,
        "override": ov,
        "whiteLevels": white_levels,
        "hasRgb": loq is not None or spec is not None,
        "hasPerKey": spec is not None,
        "reason": reason,
        "vid": vid,
        "pid": pid,
    }


class WhiteBacklitLaptopKeyboard:
    """
    Adapter for White-Backlit-only laptops (or RGB laptops forced into monochrome white mode):
    maps screen luminance / beat intensity / brightness to white backlight levels or monochrome output.
    """

    def __init__(self, white_levels: int = 2, rgb_fallback: LenovoLOQKeyboard | None = None):
        self.white_levels = white_levels
        self.rgb_fallback = rgb_fallback
        self.vid = rgb_fallback.vid if rgb_fallback else 0x17EF
        self.pid = rgb_fallback.pid if rgb_fallback else 0x0001
        self.transport = "internal-white"
        self.dev = rgb_fallback.dev if rgb_fallback else True
        self._last_level = None

    def connect(self):
        if self.rgb_fallback is not None:
            self.rgb_fallback.connect()
            self.vid = self.rgb_fallback.vid
            self.pid = self.rgb_fallback.pid
            self.dev = self.rgb_fallback.dev
            return
        if _probe_energy_white_backlight() <= 0:
            raise OSError("White-backlight hardware controller unavailable on this device.")
        self.dev = True

    def output_colors(self, zones_rgb):
        lums = [int(max(0, min(255, round(0.299 * r + 0.587 * g + 0.114 * b)))) for r, g, b in zones_rgb]
        return [(level, level, level) for level in lums]

    def send_zones(self, zones_rgb, force: bool = False, apply_calibration: bool = False) -> bool:
        if not self.dev:
            raise OSError("White-backlight controller is not connected.")
        if self.rgb_fallback is not None:
            return self.rgb_fallback.send_zones(
                self.output_colors(zones_rgb), force=force, apply_calibration=apply_calibration
            )
        if not zones_rgb:
            return False
        peak_lum = max(0.299 * r + 0.587 * g + 0.114 * b for r, g, b in zones_rgb)
        if self.white_levels >= 2:
            # Hysteresis keeps small scene changes from toggling physical steps.
            off_threshold = 28 if self._last_level == 0 else 18
            high_threshold = 136 if self._last_level == 2 else 154
            level = 0 if peak_lum < off_threshold else (1 if peak_lum < high_threshold else 2)
            cmd = (0x00023, 0x10023, 0x20023)[level]
            ioctl = IOCTL_ENERGY_KEYBOARD
        else:
            level = 0 if peak_lum < (34 if self._last_level == 0 else 22) else 1
            cmd = 0x9 if level == 0 else 0x8
            ioctl = IOCTL_ENERGY_SETTINGS

        if not force and level == self._last_level:
            return False
        if _energy_drv_ioctl(ioctl, cmd) is None:
            raise OSError("EnergyDrv white-backlight IOCTL rejected.")
        self._last_level = level
        return True

    def end_direct(self):
        if self.rgb_fallback is not None:
            self.rgb_fallback.end_direct()

    def close(self):
        if self.rgb_fallback is not None:
            self.rgb_fallback.close()
        self.dev = None
