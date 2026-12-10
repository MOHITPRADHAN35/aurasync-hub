"""
98% EVision RGB - Gamer Screen & Music Beat RGB Sync
Reverse engineered USB HID protocol (EVision V2 MCU) for 98% EVision keyboards.
VID: 0x320F, PID: 0x5055

Features:
- Screen Spatial Ambilight (Up, Down, Left, Right)
- Music & Audio Beat Pulse (Brightness pumps up and down with the bass/beat)
- 21-Band Audio Spectrum Equalizer
"""

import ctypes
from ctypes import wintypes
import time
import sys
import signal
import math
import threading
import warnings
import hid
import numpy as np

# Suppress soundcard discontinuity warnings during start/stop
warnings.filterwarnings('ignore')

try:
    import soundcard as sc
    warnings.filterwarnings('ignore', category=sc.SoundcardRuntimeWarning)
    warnings.filterwarnings('ignore', message='.*data discontinuity.*')
    AUDIO_AVAILABLE = True
except Exception:
    AUDIO_AVAILABLE = False

# Device Identifiers
EVISION_VID = 0x320F
EVISION_98_PID = 0x5055
EVISION_USAGE_PAGE = 0xFF1C

# Protocol Commands
CMD_READ_CAPABILITIES = 0x03
CMD_SEND_DYNAMIC_COLORS = 0x12
CMD_END_DYNAMIC_COLORS = 0x13

# 6 rows (Up -> Down) x 21 columns (Left -> Right) hardware matrix
NA = 0xFFFFFFFF
EVISION_V2_MATRIX = [
    # Row 0 (Top / Up): ESC, F1-F12, PrtSc, Pause
    [  0,  NA,   1,   2,   3,   4,   5,   6,   7,   8,   9,  10,  11,  12,  13,  14,  15,  NA,  NA,  NA,  NA ],
    # Row 1: `~, 1..0, -, =, Backspace, Ins, Home, PgUp, NumLock, /, *, -
    [ 16,  17,  18,  19,  20,  21,  22,  23,  24,  25,  26,  27,  28,  29,  30,  31,  32,  33,  34,  35,  36 ],
    # Row 2: Tab, Q..P, [, ], \, Del, End, PgDn, Num7, Num8, Num9, +
    [ 37,  38,  39,  40,  41,  42,  43,  44,  45,  46,  47,  48,  49,  50,  51,  52,  53,  54,  55,  56,  57 ],
    # Row 3: CapsLock, A..L, ;, ', Enter, Num4, Num5, Num6
    [ 58,  59,  60,  61,  62,  63,  64,  65,  66,  67,  68,  69,  70,  71,  NA,  NA,  NA,  72,  73,  74,  NA ],
    # Row 4: LShift, Z..M, ,, ., /, RShift, Up, Num1, Num2, Num3, NumEnter
    [ 75,  76,  77,  78,  79,  80,  81,  82,  83,  84,  85,  86,  NA,  87,  NA,  88,  NA,  89,  90,  91,  92 ],
    # Row 5 (Bottom / Down): LCtrl, Win, LAlt, Space, RAlt, Fn, Menu, RCtrl, Left, Down, Right, Num0, Num.
    [ 93,  94,  95,  NA,  NA,  NA,  96,  NA,  NA,  NA,  97,  98,  99, 100, 101, 102, 103,  NA, 104, 105,  NA ]
]

# Key index to USB buffer mapping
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
        self.keyvalue_map = EVISION_MAP
        self.led_count = len(self.keyvalue_map)

    def connect(self):
        target_path = None
        for d in hid.enumerate(self.vid, self.pid):
            if d['usage_page'] == EVISION_USAGE_PAGE:
                target_path = d['path']
                break

        if not target_path:
            raise RuntimeError(f"EVision 98 HID keyboard endpoint (usage page {hex(EVISION_USAGE_PAGE)}) not found.")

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
        pkt[0] = 4  # Report ID 4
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
            self.query(cmd, offset + idx, idata=chunk)
            idx += len(chunk)
            time.sleep(0.001)

    def send_direct_buffer(self, buffer):
        self.write_chunked(CMD_SEND_DYNAMIC_COLORS, 0, buffer)

    def end_direct(self):
        if self.dev:
            try:
                self.query(CMD_END_DYNAMIC_COLORS, 0)
            except Exception:
                pass

    def close(self):
        if self.dev:
            self.end_direct()
            self.dev.close()
            self.dev = None


def set_below_normal_priority():
    """Yield CPU priority to foreground games (e.g. PUBG PC) so RGB sync never stutters gameplay."""
    try:
        BELOW_NORMAL_PRIORITY_CLASS = 0x00004000
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        k32.SetPriorityClass.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        k32.SetPriorityClass(k32.GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS)
    except Exception:
        pass


class AudioBeatTracker(threading.Thread):
    """Lightweight Windows WASAPI loopback tracker (native 48kHz, low wake rate)."""
    def __init__(self, sample_rate=48000, buffer_size=2048, compute_bands=True):
        super().__init__(daemon=True)
        self.sample_rate = sample_rate
        self.buffer_size = buffer_size
        self.compute_bands = compute_bands
        self.running = True
        self.lock = threading.Lock()

        self.is_playing = False
        self.beat_level = 0.0
        self.brightness_mul = 1.0
        self.bands = [0.0] * 21

        self.decay_factor = 0.80
        self.peak_energy = 0.05
        self._fft_len = (buffer_size // 2) + 1
        self._band_bins = [
            (
                min(self._fft_len - 1, int(1 + (col ** 2.1) / (21 ** 2.1) * (self._fft_len // 2))),
                min(self._fft_len, int(1 + ((col + 1) ** 2.1) / (21 ** 2.1) * (self._fft_len // 2)) + 1),
            )
            for col in range(21)
        ]

    def run(self):
        if not AUDIO_AVAILABLE:
            return
        try:
            ctypes.windll.ole32.CoInitializeEx(0, 0)
        except Exception:
            pass

        prefer_idx = 0
        ordered = []
        while self.running:
            try:
                loopbacks = [m for m in sc.all_microphones(include_loopback=True) if m.isloopback]
                if not loopbacks:
                    time.sleep(1.5)
                    continue
                def_name = str(sc.default_speaker().name)
                ordered = sorted(loopbacks, key=lambda m: 0 if m.name == def_name else 1)
                mic = ordered[prefer_idx % len(ordered)]
                cur_spk_name = def_name
            except Exception:
                time.sleep(1.5)
                continue

            last_dev_check = time.time()
            silent_chunks = 0
            rate = self.sample_rate
            try:
                with mic.recorder(samplerate=rate, blocksize=self.buffer_size * 2) as recorder:
                    while self.running:
                        try:
                            data = recorder.record(numframes=self.buffer_size)
                            rms = self._process_chunk(data)
                            if rms < 0.0001:
                                silent_chunks += 1
                            else:
                                silent_chunks = 0
                        except Exception:
                            time.sleep(0.02)
                            break

                        if silent_chunks >= 20 and len(ordered) > 1:
                            prefer_idx = (prefer_idx + 1) % len(ordered)
                            break

                        now = time.time()
                        if (now - last_dev_check) >= 15.0:
                            last_dev_check = now
                            try:
                                new_name = str(sc.default_speaker().name)
                                if new_name != cur_spk_name:
                                    prefer_idx = 0
                                    break
                            except Exception:
                                pass
            except Exception:
                # Fallback to 44100 Hz only if driver rejects native 48000 Hz
                if self.sample_rate == 48000:
                    self.sample_rate = 44100
                else:
                    prefer_idx = (prefer_idx + 1) % max(1, len(ordered))
                time.sleep(0.4)

    def _process_chunk(self, data):
        mono = data.mean(axis=1)
        rms = float(np.sqrt(np.mean(np.square(mono))))

        with self.lock:
            if rms < 0.00015:
                self.is_playing = False
                self.beat_level *= self.decay_factor
                self.brightness_mul = 1.0
                if self.compute_bands:
                    for i in range(21):
                        self.bands[i] *= 0.7
                return rms

            self.is_playing = True
            fft = np.abs(np.fft.rfft(mono))
            fft_len = len(fft)

            # Bass bins (approx 40Hz - 350Hz)
            bass = float(np.mean(fft[1:10])) if fft_len > 10 else rms
            self.peak_energy = max(self.peak_energy * 0.985, bass * 0.95, 0.01)
            raw_beat = min(1.0, bass / (self.peak_energy + 1e-5))

            if raw_beat > self.beat_level:
                self.beat_level = raw_beat
            else:
                self.beat_level = self.beat_level * self.decay_factor + raw_beat * (1.0 - self.decay_factor)

            self.brightness_mul = 1.0 + (self.beat_level ** 1.2) * 0.60

            if self.compute_bands:
                inv_peak = 1.5 / (self.peak_energy + 1e-5)
                for col, (f_start, f_end) in enumerate(self._band_bins):
                    val = float(np.mean(fft[f_start:f_end])) if f_end > f_start else 0.0
                    norm_val = min(1.0, val * inv_peak)
                    self.bands[col] = self.bands[col] * 0.65 + norm_val * 0.35

        return rms

    def get_state(self):
        with self.lock:
            return self.is_playing, self.brightness_mul, self.beat_level, list(self.bands)

    def stop(self):
        self.running = False


class ScreenSampler:
    """High-speed GDI screen downsampler directly into a 2D grid."""
    def __init__(self, cols=21, rows=6):
        self.cols = cols
        self.rows = rows
        self.user32 = ctypes.windll.user32
        self.gdi32 = ctypes.windll.gdi32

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
        y0 = int(self.sh * 0.06)
        cap_h = max(1, int(self.sh * 0.86))
        self.gdi32.StretchBlt(
            self.hdc_mem, 0, 0, self.cols, self.rows,
            self.hdc_screen, 0, y0, self.sw, cap_h,
            0x00CC0020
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
        self.gdi32.SelectObject(self.hdc_mem, self.old_bm)
        self.gdi32.DeleteObject(self.hbm)
        self.gdi32.DeleteDC(self.hdc_mem)
        self.user32.ReleaseDC(0, self.hdc_screen)


_GAMMA_LUTS = {}


def _get_gamma_lut(gamma):
    lut = _GAMMA_LUTS.get(gamma)
    if lut is None:
        lut = tuple(math.pow(i / 255.0, gamma) for i in range(256))
        _GAMMA_LUTS[gamma] = lut
    return lut


def apply_color_modulation(r, g, b, brightness_mul=1.0, vibrance=3.0, gamma=0.65, min_bright=80):
    """
    Max-lumen color modulation for Screen Ambilight using cached 256-entry Gamma LUT.
    """
    if max(r, g, b) < 10:
        base = int(min(255, min_bright * max(1.0, brightness_mul)))
        return base, base, base

    lut = _get_gamma_lut(gamma)
    rf = lut[r]
    gf = lut[g]
    bf = lut[b]

    # Ultra-vibrant saturation boost
    avg = (rf + gf + bf) * (1.0 / 3.0)
    rf = max(0.0, avg + (rf - avg) * vibrance)
    gf = max(0.0, avg + (gf - avg) * vibrance)
    bf = max(0.0, avg + (bf - avg) * vibrance)

    max_c = max(rf, gf, bf)
    if max_c > 0.005:
        inv_c = 1.0 / max_c
        rf *= inv_c
        gf *= inv_c
        bf *= inv_c

    active_mul = max(1.0, brightness_mul) * 255.0
    ro = int(min(255.0, max(float(min_bright), rf * active_mul)))
    go = int(min(255.0, max(float(min_bright), gf * active_mul)))
    bo = int(min(255.0, max(float(min_bright), bf * active_mul)))
    return ro, go, bo


def _grid_to_4zones(grid, ncols):
    """Chroma-weighted 4-zone reduction so vivid colors aren't washed out by white/grey pixels."""
    zones = []
    for z in range(4):
        c0 = int(round(z * ncols / 4.0))
        c1 = max(c0 + 1, int(round((z + 1) * ncols / 4.0)))
        wr = wg = wb = tw = 0.0
        for c in range(c0, c1):
            for row in grid:
                cr, cg, cb = row[c]
                cmax = max(cr, cg, cb) / 255.0
                cmin = min(cr, cg, cb) / 255.0
                w = ((cmax - cmin) ** 1.4) * (cmax ** 0.4 + 0.1) + 0.02
                wr += cr * w
                wg += cg * w
                wb += cb * w
                tw += w
        zones.append((int(round(wr / tw)), int(round(wg / tw)), int(round(wb / tw))) if tw > 0.0 else (0, 0, 0))
    return zones


def run_aurasync_loop(mode="gamer-music", fps=14, smooth_factor=0.68, device="auto"):
    """
    Lightweight gaming-safe Screen & Music Beat Sync supporting 75% Tri-Mode, 98% EVision,
    and built-in Lenovo LOQ 4-Zone RGB laptops (--device=auto|laptop|all|swarm|hive98).
    """
    set_below_normal_priority()

    use_audio = ("music" in mode) or (mode == "equalizer")
    kb = None
    loq_mirror = None
    is_swarm = False
    is_loq = False
    device = (device or "auto").lower()

    if device in ("auto", "all", "swarm"):
        try:
            from trimode_matrix import (
                KEY_ID_TO_SWARM_MATRIX,
                TriMode75Keyboard,
                SWARM_KEY_GRID,
                find_swarm_device,
            )
            if find_swarm_device() is not None:
                kb = TriMode75Keyboard()
                kb.connect()
                is_swarm = True
        except Exception:
            kb = None
            is_swarm = False

    if kb is None and device in ("auto", "all", "hive98"):
        try:
            hkb = Evision98Keyboard()
            hkb.connect()
            kb = hkb
        except Exception:
            kb = None

    if kb is None and device in ("auto", "all", "laptop", "loq", "lenovo_loq"):
        try:
            from lenovo_loq_rgb import LenovoLOQKeyboard
            lkb = LenovoLOQKeyboard()
            lkb.connect()
            kb = lkb
            is_loq = True
        except Exception as e:
            print(f"[-] Connection error: {e}")
            return

    if kb is None:
        print("[-] No supported RGB keyboard detected.")
        return

    if device == "all" and not is_loq:
        try:
            from lenovo_loq_rgb import LenovoLOQKeyboard, find_loq_rgb_device
            if find_loq_rgb_device() is not None:
                loq_mirror = LenovoLOQKeyboard()
                loq_mirror.connect()
        except Exception:
            loq_mirror = None

    if is_loq:
        kb_label = "Lenovo LOQ 4-Zone RGB (Internal)"
        ncols = 4
        srows = 3
    elif is_swarm:
        kb_label = f"75% Tri-Mode ({kb.transport.upper()})" + (" + LOQ 4-Zone" if loq_mirror else "")
        ncols = 16
        srows = 6
    else:
        kb_label = "98% EVision RGB" + (" + LOQ 4-Zone" if loq_mirror else "")
        ncols = 21
        srows = 6

    print("=" * 68)
    print(f"  {kb_label} - GAMER LIGHTWEIGHT SYNC")
    print(f"  Mode: {mode.upper()} | Target FPS: {fps} | CPU Priority: Below Normal")
    print("  Press Ctrl+C to stop.")
    print("=" * 68)

    audio_tracker = None
    if use_audio:
        audio_tracker = AudioBeatTracker(compute_bands=(mode == "equalizer"))
        audio_tracker.start()
        print("[+] Lightweight audio tracker active (48kHz native, bands=" + str(mode == "equalizer") + ").")

    sampler = ScreenSampler(cols=ncols, rows=srows) if mode != "equalizer" else None
    interval = 1.0 / max(4, fps)
    current_grid = [[(0, 0, 0) for _ in range(ncols)] for _ in range(srows)]
    current_solid = (0, 0, 0)
    last_sent_sig = None
    last_sent_time = 0.0
    running = True

    def signal_handler(sig, frame):
        nonlocal running
        print("\nStopping Sync and restoring keyboard profile...")
        running = False

    signal.signal(signal.SIGINT, signal_handler)

    try:
        while running:
            t0 = time.monotonic()
            if audio_tracker:
                _, bright_mul, _, bands = audio_tracker.get_state()
            else:
                bright_mul, bands = 1.0, [0.0] * 21

            def emit_swarm_matrix(matrix_colors):
                nonlocal last_sent_sig, last_sent_time
                sig = bytes(b for m in sorted(matrix_colors) for b in (m, *matrix_colors[m]))
                now = time.monotonic()
                keepalive_s = 0.75 if getattr(kb, "transport", "wired") == "wired" else 0.32
                if sig == last_sent_sig and (now - last_sent_time) < keepalive_s:
                    return
                try:
                    kb.send_matrix_rgb(matrix_colors)
                except OSError:
                    if loq_mirror is None:
                        raise
                last_sent_sig = sig
                last_sent_time = now

            def emit_hive_buf(buf):
                nonlocal last_sent_sig, last_sent_time
                raw = bytes(buf)
                now = time.monotonic()
                if raw == last_sent_sig and (now - last_sent_time) < 0.22:
                    return
                kb.send_direct_buffer(raw)
                last_sent_sig = raw
                last_sent_time = now

            if mode in ("gamer-music", "spatial"):
                grid = sampler.capture_grid()
                audio_mul = bright_mul if "music" in mode else 1.0

                for r in range(srows):
                    for c in range(ncols):
                        r_val, g_val, b_val = grid[r][c]
                        is_edge = (r == 0 or r == srows - 1 or c <= 1 or c >= ncols - 2)
                        vibrance = 3.2 if is_edge else 2.8
                        pr, pg, pb = apply_color_modulation(
                            r_val, g_val, b_val,
                            brightness_mul=audio_mul,
                            vibrance=vibrance,
                            gamma=0.65,
                            min_bright=14 if (is_loq or loq_mirror is not None) else 80,
                        )
                        cr, cg, cb = current_grid[r][c]
                        current_grid[r][c] = (
                            int(cr + smooth_factor * (pr - cr)),
                            int(cg + smooth_factor * (pg - cg)),
                            int(cb + smooth_factor * (pb - cb)),
                        )

                zones_sync = _grid_to_4zones(current_grid, ncols) if (is_loq or loq_mirror is not None) else None
                if is_loq:
                    kb.send_zones(zones_sync)
                elif is_swarm:
                    mat = {
                        KEY_ID_TO_SWARM_MATRIX[kid]: (
                            zones_sync[min(3, c // 4)] if zones_sync is not None else current_grid[r][c]
                        )
                        for kid, (r, c) in SWARM_KEY_GRID.items()
                        if kid in KEY_ID_TO_SWARM_MATRIX
                    }
                    emit_swarm_matrix(mat)
                else:
                    buf = bytearray(3 * kb.map_size)
                    for r in range(6):
                        for c in range(21):
                            key_id = EVISION_V2_MATRIX[r][c]
                            if key_id != NA and key_id < len(EVISION_MAP):
                                buf_idx = EVISION_MAP[key_id] * 3
                                if buf_idx + 2 < len(buf):
                                    rgb = zones_sync[min(3, int(c * 4 / 21))] if zones_sync is not None else current_grid[r][c]
                                    buf[buf_idx], buf[buf_idx + 1], buf[buf_idx + 2] = rgb
                    emit_hive_buf(buf)
                if loq_mirror is not None:
                    loq_mirror.send_zones(zones_sync)

            elif mode == "ambient":
                grid = sampler.capture_grid()
                tot_w = 0.0
                acc_r = acc_g = acc_b = 0.0
                for row in grid:
                    for r, g, b in row:
                        rf, gf, bf = r / 255.0, g / 255.0, b / 255.0
                        cmax, cmin = max(rf, gf, bf), min(rf, gf, bf)
                        w = ((cmax - cmin) ** 1.4) * (cmax ** 0.5) + 0.02
                        acc_r += rf * w
                        acc_g += gf * w
                        acc_b += bf * w
                        tot_w += w

                dom_r, dom_g, dom_b = acc_r / tot_w, acc_g / tot_w, acc_b / tot_w
                peak = max(dom_r, dom_g, dom_b)
                if peak > 0.01:
                    ar = int(min(255, (dom_r / peak) * 255))
                    ag = int(min(255, (dom_g / peak) * 255))
                    ab = int(min(255, (dom_b / peak) * 255))
                else:
                    ar, ag, ab = 30, 30, 30

                current_solid = (
                    int(current_solid[0] + smooth_factor * (ar - current_solid[0])),
                    int(current_solid[1] + smooth_factor * (ag - current_solid[1])),
                    int(current_solid[2] + smooth_factor * (ab - current_solid[2])),
                )
                if is_loq:
                    kb.send_zones([current_solid] * 4)
                elif is_swarm:
                    emit_swarm_matrix({m: current_solid for m in KEY_ID_TO_SWARM_MATRIX.values()})
                else:
                    buf = bytearray(3 * kb.map_size)
                    for key_idx in EVISION_MAP:
                        buf_idx = key_idx * 3
                        if buf_idx + 2 < len(buf):
                            buf[buf_idx], buf[buf_idx + 1], buf[buf_idx + 2] = current_solid
                    emit_hive_buf(buf)
                if loq_mirror is not None:
                    loq_mirror.send_zones([current_solid] * 4)

            elif mode == "equalizer":
                col_colors = []
                col_heights = []
                for c in range(ncols):
                    band_i = min(20, int(round(c * 20.0 / max(1, ncols - 1))))
                    h = int(bands[band_i] * 6.5)
                    col_heights.append(h)
                    hue = (c / float(ncols)) * 0.75
                    col_colors.append((
                        int((math.sin(hue * 2 * math.pi) * 0.5 + 0.5) * 255),
                        int((math.sin((hue + 0.33) * 2 * math.pi) * 0.5 + 0.5) * 255),
                        int((math.sin((hue + 0.66) * 2 * math.pi) * 0.5 + 0.5) * 255),
                    ))

                if is_loq:
                    zones = []
                    for c in range(4):
                        lvl = min(1.0, max(0.08, bands[min(20, c * 5 + 2)] * 1.4))
                        cr, cg, cb = col_colors[c]
                        zones.append((int(cr * lvl), int(cg * lvl), int(cb * lvl)))
                    kb.send_zones(zones)
                else:
                    for r in range(srows):
                        row_from_bottom = 5 - r
                        for c in range(ncols):
                            tr, tg, tb = col_colors[c] if row_from_bottom <= col_heights[c] else (10, 10, 10)
                            cr, cg, cb = current_grid[r][c]
                            current_grid[r][c] = (
                                int(cr + smooth_factor * (tr - cr)),
                                int(cg + smooth_factor * (tg - cg)),
                                int(cb + smooth_factor * (tb - cb)),
                            )

                    if is_swarm:
                        mat = {
                            KEY_ID_TO_SWARM_MATRIX[kid]: current_grid[r][c]
                            for kid, (r, c) in SWARM_KEY_GRID.items()
                            if kid in KEY_ID_TO_SWARM_MATRIX
                        }
                        emit_swarm_matrix(mat)
                    else:
                        buf = bytearray(3 * kb.map_size)
                        for r in range(6):
                            for c in range(21):
                                key_id = EVISION_V2_MATRIX[r][c]
                                if key_id != NA and key_id < len(EVISION_MAP):
                                    buf_idx = EVISION_MAP[key_id] * 3
                                    if buf_idx + 2 < len(buf):
                                        buf[buf_idx], buf[buf_idx + 1], buf[buf_idx + 2] = current_grid[r][c]
                        emit_hive_buf(buf)
                    if loq_mirror is not None:
                        loq_mirror.send_zones(_grid_to_4zones(current_grid, ncols))

            elapsed = time.monotonic() - t0
            sleep_time = interval - elapsed
            if sleep_time > 0:
                time.sleep(sleep_time)

    except KeyboardInterrupt:
        pass
    finally:
        if audio_tracker:
            audio_tracker.stop()
        if sampler:
            sampler.close()
        if kb:
            kb.end_direct()
            kb.close()
        if loq_mirror:
            loq_mirror.end_direct()
            loq_mirror.close()
        print("[+] Done. Keyboard restored.")


if __name__ == "__main__":
    mode_arg = sys.argv[1].lower() if len(sys.argv) > 1 else "gamer-music"
    fps_arg = 14
    dev_arg = "auto"
    for arg in sys.argv[2:]:
        if arg.startswith("--fps="):
            try:
                fps_arg = max(4, min(30, int(arg.split("=", 1)[1])))
            except ValueError:
                pass
        elif arg.startswith("--device="):
            dev_arg = arg.split("=", 1)[1].strip().lower()
    run_aurasync_loop(mode=mode_arg, fps=fps_arg, device=dev_arg)
