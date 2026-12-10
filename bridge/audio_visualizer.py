"""
98% EVision RGB - True Beat-Onset Rising Bars Visualizer
Reverse engineered USB HID protocol (EVision V2 MCU) for 98% EVision keyboards.
VID: 0x320F, PID: 0x5055

Detects the physical Kick Drum / Bass Beat transients and punches the visualizer
bars vertically from the Spacebar up to the Function Keys on every beat!
"""

import time
import sys
import signal
import math
import threading
import warnings
from collections import deque
import hid
import numpy as np
import soundcard as sc

warnings.filterwarnings('ignore')
warnings.filterwarnings('ignore', category=sc.SoundcardRuntimeWarning)
warnings.filterwarnings('ignore', message='.*data discontinuity.*')

# Device Identifiers
EVISION_VID = 0x320F
EVISION_98_PID = 0x5055
EVISION_USAGE_PAGE = 0xFF1C

CMD_READ_CAPABILITIES = 0x03
CMD_SEND_DYNAMIC_COLORS = 0x12
CMD_END_DYNAMIC_COLORS = 0x13

NA = 0xFFFFFFFF
# 6 rows (0: Top F-Keys/Peak -> 5: Bottom Spacebar/Base) x 21 columns
EVISION_V2_MATRIX = [
    # Row 0 (Top / Peak): ESC, F1-F12, PrtSc, Pause
    [  0,  NA,   1,   2,   3,   4,   5,   6,   7,   8,   9,  10,  11,  12,  13,  14,  15,  NA,  NA,  NA,  NA ],
    # Row 1: `~, 1..0, -, =, Backspace, Ins, Home, PgUp, NumLock, /, *, -
    [ 16,  17,  18,  19,  20,  21,  22,  23,  24,  25,  26,  27,  28,  29,  30,  31,  32,  33,  34,  35,  36 ],
    # Row 2: Tab, Q..P, [, ], \, Del, End, PgDn, Num7, Num8, Num9, +
    [ 37,  38,  39,  40,  41,  42,  43,  44,  45,  46,  47,  48,  49,  50,  51,  52,  53,  54,  55,  56,  57 ],
    # Row 3: CapsLock, A..L, ;, ', Enter, Num4, Num5, Num6
    [ 58,  59,  60,  61,  62,  63,  64,  65,  66,  67,  68,  69,  70,  71,  NA,  NA,  NA,  72,  73,  74,  NA ],
    # Row 4: LShift, Z..M, ,, ., /, RShift, Up, Num1, Num2, Num3, NumEnter
    [ 75,  76,  77,  78,  79,  80,  81,  82,  83,  84,  85,  86,  NA,  87,  NA,  88,  NA,  89,  90,  91,  92 ],
    # Row 5 (Bottom / Base): LCtrl, Win, LAlt, Space, RAlt, Fn, Menu, RCtrl, Left, Down, Right, Num0, Num.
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
        self.keyvalue_map = EVISION_MAP

    def connect(self):
        target_path = None
        for d in hid.enumerate(self.vid, self.pid):
            if d['usage_page'] == EVISION_USAGE_PAGE:
                target_path = d['path']
                break

        if not target_path:
            raise RuntimeError("EVision 98 keyboard endpoint not found.")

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
        resp = self.dev.read(64, timeout_ms=300)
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


class BeatOnsetTracker(threading.Thread):
    """
    Sub-millisecond audio capture with true transient onset detection for kicks,
    bass drops, and rhythmic beats.
    """
    def __init__(self, sample_rate=44100, chunk_size=1024):
        super().__init__(daemon=True)
        self.sample_rate = sample_rate
        self.chunk_size = chunk_size
        self.running = True
        self.lock = threading.Lock()

        # Beat state
        self.beat_pulse = 0.0          # 0.0 (idle) to 1.0 (peak hit)
        self.bass_level = 0.0          # Continuous bass level
        self.band_heights = [0.0] * 21 # 21 frequency bars
        self.is_playing = False

        # Energy history for statistical onset detection (last 30 chunks ~ 0.7 sec)
        self.bass_history = deque(maxlen=28)
        self.last_beat_time = 0.0
        self.peak_caps = [0.0] * 21
        self.peak_hold = [0] * 21

        # 21 frequency bands
        edges = np.logspace(np.log10(30), np.log10(12000), 22)
        fft_freqs = np.fft.rfftfreq(chunk_size, 1.0 / sample_rate)
        self.bin_indices = []
        for i in range(21):
            idx_start = max(1, int(np.searchsorted(fft_freqs, edges[i])))
            idx_end = max(idx_start + 1, int(np.searchsorted(fft_freqs, edges[i + 1])))
            self.bin_indices.append((idx_start, idx_end))
        self.rolling_max = [0.02] * 21

    def run(self):
        try:
            import ctypes
            ctypes.windll.ole32.CoInitializeEx(0, 0)
        except Exception:
            pass

        prefer_idx = 0
        while self.running:
            try:
                loopbacks = [m for m in sc.all_microphones(include_loopback=True) if m.isloopback]
                if not loopbacks:
                    time.sleep(1.0)
                    continue
                def_name = str(sc.default_speaker().name)
                # Put default speaker first, then physical speakers (e.g. Realtek) as fallback
                ordered = sorted(loopbacks, key=lambda m: 0 if m.name == def_name else 1)
                mic = ordered[prefer_idx % len(ordered)]
                cur_spk_name = def_name
            except Exception:
                time.sleep(1.0)
                continue

            last_dev_check = time.time()
            silent_chunks = 0
            try:
                with mic.recorder(samplerate=self.sample_rate, blocksize=2048) as recorder:
                    while self.running:
                        try:
                            data = recorder.record(numframes=self.chunk_size)
                            rms = float(np.sqrt(np.mean(data.mean(axis=1) ** 2)))
                            self._process_chunk(data)
                            if rms < 0.0001:
                                silent_chunks += 1
                            else:
                                silent_chunks = 0
                        except Exception:
                            time.sleep(0.01)
                            break

                        # If default virtual device (like FxSound) outputs 0.0, try next loopback device
                        if silent_chunks >= 25 and len(ordered) > 1:
                            prefer_idx = (prefer_idx + 1) % len(ordered)
                            break

                        now = time.time()
                        if (now - last_dev_check) >= 3.0:
                            last_dev_check = now
                            try:
                                new_name = str(sc.default_speaker().name)
                                if new_name != cur_spk_name:
                                    prefer_idx = 0
                                    break
                            except Exception:
                                pass
            except Exception:
                prefer_idx = (prefer_idx + 1) % max(1, len(ordered))
                time.sleep(0.3)

    def _process_chunk(self, data):
        mono = data.mean(axis=1)
        rms = float(np.sqrt(np.mean(mono**2)))
        now = time.time()

        with self.lock:
            if rms < 0.00015:
                self.is_playing = False
                self.beat_pulse *= 0.75
                self.bass_level *= 0.75
                for c in range(21):
                    self.band_heights[c] *= 0.70
                    self.peak_caps[c] = max(0.0, self.peak_caps[c] - 0.4)
                return

            self.is_playing = True
            fft = np.abs(np.fft.rfft(mono))

            # Kick / Sub-bass energy (frequencies 35Hz to 130Hz)
            # In 1024-point FFT at 44.1kHz, bins 1 to 4 correspond to ~43Hz to 172Hz
            bass_energy = float(np.sum(fft[1:5]**2))
            self.bass_level = min(1.0, math.sqrt(bass_energy) * 12.0)

            # Statistical Transient Beat Detection
            if len(self.bass_history) >= 12:
                avg_energy = float(np.mean(self.bass_history))
                std_energy = float(np.std(self.bass_history))
                # Trigger beat when current energy surpasses rolling mean + variance threshold
                threshold = avg_energy + 1.25 * std_energy

                if bass_energy > threshold and (now - self.last_beat_time) > 0.16:
                    # KICK DRUM / BEAT HIT!
                    self.beat_pulse = 1.0
                    self.last_beat_time = now
                else:
                    # Snappy gravity decay (drops between kicks)
                    self.beat_pulse = max(0.0, self.beat_pulse * 0.72)
            else:
                self.beat_pulse = max(0.0, self.beat_pulse * 0.72)

            self.bass_history.append(bass_energy)

            # Calculate individual band heights scaled by rhythm
            for c in range(21):
                start, end = self.bin_indices[c]
                val = float(np.mean(fft[start:end])) if end > start else 0.0
                self.rolling_max[c] = max(self.rolling_max[c] * 0.97, val * 0.95, 0.005)

                raw_h = min(6.0, (val / (self.rolling_max[c] + 1e-5)) * 5.0)

                # For low bass bands (c < 7), heavily tie height to the beat pulse!
                if c < 7:
                    combined_h = max(raw_h * 0.4, self.beat_pulse * 6.0)
                else:
                    # For higher bands, punch with the rhythm
                    combined_h = raw_h * (0.5 + 0.5 * max(self.beat_pulse, self.bass_level))

                # Fast attack, smooth decay
                if combined_h > self.band_heights[c]:
                    self.band_heights[c] = combined_h
                else:
                    self.band_heights[c] = max(0.0, self.band_heights[c] * 0.78)

                # Peak cap tracking
                if self.band_heights[c] >= self.peak_caps[c]:
                    self.peak_caps[c] = self.band_heights[c]
                    self.peak_hold[c] = 4
                else:
                    if self.peak_hold[c] > 0:
                        self.peak_hold[c] -= 1
                    else:
                        self.peak_caps[c] = max(0.0, self.peak_caps[c] - 0.4)

    def get_state(self):
        with self.lock:
            return self.is_playing, self.beat_pulse, list(self.band_heights), list(self.peak_caps)

    def stop(self):
        self.running = False


def get_beat_bar_color(row, col, height, peak_height, theme="dj"):
    """
    row: 0 (top/peak) to 5 (bottom/base)
    height: 0.0 to 6.0
    """
    row_from_bottom = 5 - row  # 0 at bottom, 5 at top

    is_peak = (int(round(peak_height)) == row_from_bottom + 1) and (peak_height > 1.2)
    is_active = row_from_bottom < int(round(height))

    if is_peak:
        return (255, 255, 255)  # Bright white floating peak cap

    if not is_active:
        return (0, 0, 0)  # Off when bar hasn't risen to this row

    if theme == "dj":
        # Green (base) -> Yellow (mids) -> Red (peak row 0/1)
        if row_from_bottom <= 1:
            return (0, 255, 30)
        elif row_from_bottom <= 3:
            return (255, 190, 0)
        else:
            return (255, 0, 15)

    elif theme == "neon":
        # Cyberpunk Neon: Blue -> Violet -> Neon Pink
        frac = row_from_bottom / 5.0
        r = int(20 + frac * 235)
        g = int(220 * (1.0 - frac * 0.7))
        b = 255
        return (r, g, b)

    elif theme == "fire":
        # Rising Fire: Red -> Orange -> Yellow
        frac = row_from_bottom / 5.0
        r = 255
        g = int(10 + frac * 230)
        b = 10
        return (r, g, b)

    return (0, 255, 200)


def run_beat_visualizer(mode="beat-bars", theme="dj", fps=35):
    """
    Modes:
      'beat-bars' (Default) - 21 frequency bars that punch UP on every kick drum & beat!
      'v-beat'             - Powerful V-shape bass wave erupting from the Spacebar to F-keys on every kick!
      'pulse-all'          - Full keyboard rises like an equalizer piston on every beat!
    """
    print("=" * 68)
    print("  AuraSync Hub - BEAT-RISING AUDIO VISUALIZER")
    print(f"  Mode: {mode.upper()} | Theme: {theme.upper()} | Refresh: 35 FPS")
    print("  [+] Kick Drum & Bass Transients directly launch keys upward!")
    print("  - Bottom Row (Spacebar) : Base (Level 1)")
    print("  - Top Row (F-Keys)      : PEAK HIT on beat drops! (Level 6)")
    print("  Press Ctrl+C to stop.")
    print("=" * 68)

    kb = Evision98Keyboard()
    try:
        kb.connect()
        print("[+] Connected to 98% EVision RGB keyboard!")
    except Exception as e:
        print(f"[-] Connection failed: {e}")
        return

    tracker = BeatOnsetTracker()
    tracker.start()
    print("[+] Beat Onset Loopback active. Play any song with a beat!")

    interval = 1.0 / fps
    running = True

    def signal_handler(sig, frame):
        nonlocal running
        print("\nStopping Beat Visualizer and restoring keyboard...")
        running = False

    signal.signal(signal.SIGINT, signal_handler)

    try:
        while running:
            t0 = time.time()
            is_playing, beat_pulse, heights, peaks = tracker.get_state()
            buf = bytearray(3 * kb.map_size)

            for col in range(21):
                if mode == "beat-bars":
                    # Columns driven by frequency + beat transient spike
                    h = heights[col]
                    pk = peaks[col]
                elif mode == "v-beat":
                    # Center keys (G, H, Space) shoot to height 6 on kick, tapering outward
                    dist = abs(col - 10)
                    taper = math.exp(-0.5 * (dist / 3.8)**2)
                    h = beat_pulse * 6.0 * taper
                    pk = h
                elif mode == "pulse-all":
                    # Whole keyboard shoots up together with the kick
                    h = beat_pulse * 6.0
                    pk = h
                else:
                    h = heights[col]
                    pk = peaks[col]

                for row in range(6):
                    key_id = EVISION_V2_MATRIX[row][col]
                    if key_id != NA and key_id < len(EVISION_MAP):
                        buf_idx = EVISION_MAP[key_id] * 3
                        if buf_idx + 2 < len(buf):
                            r, g, b = get_beat_bar_color(row, col, h, pk, theme=theme)
                            buf[buf_idx] = r
                            buf[buf_idx + 1] = g
                            buf[buf_idx + 2] = b

            kb.send_direct_buffer(buf)

            elapsed = time.time() - t0
            sleep_time = interval - elapsed
            if sleep_time > 0:
                time.sleep(sleep_time)

    except KeyboardInterrupt:
        pass
    finally:
        tracker.stop()
        kb.end_direct()
        kb.close()
        print("[+] Beat Visualizer stopped. Keyboard restored.")


if __name__ == "__main__":
    mode_arg = sys.argv[1].lower() if len(sys.argv) > 1 else "beat-bars"
    theme_arg = sys.argv[2].lower() if len(sys.argv) > 2 else "dj"
    run_beat_visualizer(mode=mode_arg, theme=theme_arg, fps=35)
