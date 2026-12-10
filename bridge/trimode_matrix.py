#!/usr/bin/env python3
"""
75% Tri-Mode (Wired USB-C / 2.4 GHz Dongle / Bluetooth) HID Driver

Supports real-time zero-flash-wear per-key RGB streaming:
  - Wired USB-C (VID 0x258A, PID 0x010C, usage_page 0xFF00, Feature Report 520B):
      CMD 0x08 over Feature Report 0x06, up to ~18 FPS.
  - 2.4 GHz Dongle (VID 0x3554, PID 0xFA09, usage_page 0xFF02, Report 0x13 20B) &
    Bluetooth (VID 0x3554, PID 0xFA07, usage_page 0xFF02, Report 0x13 20B):
      CMD 0x88 color-group frames (<= 126 bytes, 5 ms inter-packet gap).
      NEVER writes flash/EEPROM settings over wireless.
"""

import ctypes
from ctypes import wintypes
import time

import hid

SWARM_WIRED_VID = 0x258A
SWARM_WIRED_PID = 0x010C
SWARM_WIRED_USAGE_PAGE = 0xFF00

SWARM_WIRELESS_VID = 0x3554
SWARM_24G_PID = 0xFA09
SWARM_BT_PID = 0xFA07
SWARM_WIRELESS_USAGE_PAGE = 0xFF02

WIRED_REPORT_ID = 0x06
WIRED_REPORT_LEN = 520
WIRED_HEADER_LEN = 8
WIRED_LIVE_HEADER = bytes([WIRED_REPORT_ID, 0x08, 0x00, 0x00, 0x01, 0x00, 0x7A, 0x01])
WIRED_LIVE_KEYS = 122

WIRELESS_REPORT_ID = 0x13
WIRELESS_PACKET_LEN = 20
WIRELESS_CHUNK = 14
CMD_LIVE = 0x88
CMD_PROFILE = 0x0A
CMD_READ_BIT = 0x40
LIVE_SUB_KEYS = 1
LIVE_GAP = 0.006
BT_LIVE_GAP = 0.018
LIVE_MAX_BYTES = 200
LIVE_BUDGET_BYTES = 108
WIRED_MIN_INTERVAL = 1.0 / 18.0
WIRELESS_MIN_INTERVAL = 1.0 / 10.0
BT_MIN_INTERVAL = 0.25

SWARM_MATRIX_LEN = 126

# Canonical Studio key_id (0..105) -> 75% Tri-Mode physical matrix index (0..95)
# Hardware-verified via wired keymap readout (CMD 0x83 / 0x86 on VID 0x258A PID 0x010C)
KEY_ID_TO_SWARM_MATRIX = {
    # Row 0: Esc, F1..F12
    0: 0, 1: 12, 2: 18, 3: 24, 4: 30, 5: 36, 6: 42,
    7: 48, 8: 54, 9: 60, 10: 66, 11: 72, 12: 78,
    # Row 1: ~, 1..0, -, =, Backspace, Del
    16: 1, 17: 7, 18: 13, 19: 19, 20: 25, 21: 31, 22: 37,
    23: 43, 24: 49, 25: 55, 26: 61, 27: 67, 28: 73, 29: 79, 13: 91,
    # Row 2: Tab, Q..P, [, ], \, PgUp
    37: 2, 38: 8, 39: 14, 40: 20, 41: 26, 42: 32, 43: 38, 44: 44,
    45: 50, 46: 56, 47: 62, 48: 68, 49: 74, 50: 80, 15: 92,
    # Row 3: Caps, A..L, ;, ', Enter, PgDn
    58: 3, 59: 9, 60: 15, 61: 21, 62: 27, 63: 33, 64: 39, 65: 45,
    66: 51, 67: 57, 68: 63, 69: 69, 71: 81, 32: 93,
    # Row 4: LShift, Z..M, ,, ., /, RShift, Up, End
    75: 4, 76: 10, 77: 16, 78: 22, 79: 28, 80: 34, 81: 40, 82: 46,
    83: 52, 84: 58, 85: 64, 86: 82, 88: 88, 87: 94,
    # Row 5: LCtrl, LWin, LAlt, Space, RAlt, Fn, Left, Down, Right
    93: 5, 94: 11, 95: 17, 96: 35, 97: 53, 98: 59,
    100: 83, 101: 89, 102: 95,
    # Rotary knob / top-right slot
    103: 84,
}

# Spatial coordinates (row 0..5, col 0..15) for every Swarm key in 16-column mode
SWARM_KEY_GRID = {
    # Row 0
    0: (0, 0), 1: (0, 2), 2: (0, 3), 3: (0, 4), 4: (0, 5),
    5: (0, 6), 6: (0, 7), 7: (0, 8), 8: (0, 9),
    9: (0, 10), 10: (0, 11), 11: (0, 12), 12: (0, 13),
    # Row 1
    16: (1, 0), 17: (1, 1), 18: (1, 2), 19: (1, 3), 20: (1, 4),
    21: (1, 5), 22: (1, 6), 23: (1, 7), 24: (1, 8), 25: (1, 9),
    26: (1, 10), 27: (1, 11), 28: (1, 12), 29: (1, 13), 13: (1, 15),
    # Row 2
    37: (2, 0), 38: (2, 1), 39: (2, 2), 40: (2, 3), 41: (2, 4),
    42: (2, 5), 43: (2, 6), 44: (2, 7), 45: (2, 8), 46: (2, 9),
    47: (2, 10), 48: (2, 11), 49: (2, 12), 50: (2, 14), 15: (2, 15),
    # Row 3
    58: (3, 0), 59: (3, 1), 60: (3, 2), 61: (3, 3), 62: (3, 4),
    63: (3, 5), 64: (3, 6), 65: (3, 7), 66: (3, 8), 67: (3, 9),
    68: (3, 10), 69: (3, 11), 71: (3, 13), 32: (3, 15),
    # Row 4
    75: (4, 0), 76: (4, 1), 77: (4, 2), 78: (4, 3), 79: (4, 4),
    80: (4, 5), 81: (4, 6), 82: (4, 7), 83: (4, 8), 84: (4, 9),
    85: (4, 10), 86: (4, 11), 88: (4, 14), 87: (4, 15),
    # Row 5
    93: (5, 0), 94: (5, 1), 95: (5, 2), 96: (5, 6), 97: (5, 9),
    98: (5, 10), 100: (5, 13), 101: (5, 14), 102: (5, 15),
    103: (0, 15),
}

# Reverse lookup for fast 16-col spatial sampling and wireless grouping
SWARM_MATRIX_TO_POS = {
    KEY_ID_TO_SWARM_MATRIX[kid]: (col / 15.0, row / 5.0)
    for kid, (row, col) in SWARM_KEY_GRID.items()
    if kid in KEY_ID_TO_SWARM_MATRIX
}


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


def _get_feature_report_len(path: bytes) -> int:
    """Query HidP_GetCaps.FeatureReportByteLength without opening for exclusive I/O."""
    k32 = ctypes.windll.kernel32
    hid_dll = ctypes.windll.hid
    handle = k32.CreateFileA(path, 0, 3, None, 3, 0, None)
    if handle in (-1, 0, wintypes.HANDLE(-1).value):
        return 0
    try:
        pp = ctypes.c_void_p()
        if not hid_dll.HidD_GetPreparsedData(handle, ctypes.byref(pp)):
            return 0
        try:
            caps = _HIDP_CAPS()
            hid_dll.HidP_GetCaps(pp, ctypes.byref(caps))
            return int(caps.FeatureReportByteLength)
        finally:
            hid_dll.HidD_FreePreparsedData(pp)
    finally:
        k32.CloseHandle(handle)


def _probe_wireless_alive(path: bytes, timeout_s: float = 0.16) -> bool:
    """Non-destructive read-only 0x4A ping to distinguish active wireless link from idle dongle."""
    dev = None
    try:
        dev = hid.device()
        dev.open_path(path)
        dev.set_nonblocking(1)
        while dev.read(64):
            pass
        dev.write(_build_wireless_packet(CMD_PROFILE | CMD_READ_BIT, 1, 0, 0, b""))
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            raw = dev.read(64)
            if not raw:
                time.sleep(0.01)
                continue
            rep = _parse_wireless_packet(bytes(raw))
            if rep and rep["cmd"] == (CMD_PROFILE | CMD_READ_BIT) and not rep["error"]:
                return True
    except Exception:
        # If open_path fails due to already-held active handle or transient busy, allow caller fallback
        return False
    finally:
        if dev is not None:
            try:
                dev.close()
            except Exception:
                pass
    return False


def find_swarm_device():
    """
    Detect 75% Tri-Mode RGB keyboard across wired USB-C, 2.4 GHz dongle, and Bluetooth.
    Returns (transport, vid, pid, path) or None.
    """
    # 1. Wired USB-C (0x258A:0x010C, Col06 FeatureReportByteLength == 520)
    for d in hid.enumerate(SWARM_WIRED_VID, SWARM_WIRED_PID):
        if d.get("usage_page") == SWARM_WIRED_USAGE_PAGE:
            path = d["path"]
            if _get_feature_report_len(path) == WIRED_REPORT_LEN:
                return ("wired", SWARM_WIRED_VID, SWARM_WIRED_PID, path)

    # 2. Check 2.4 GHz dongle (0x3554:0xFA09) & Bluetooth (0x3554:0xFA07)
    cand_24g = None
    cand_bt = None
    for d in hid.enumerate(SWARM_WIRELESS_VID, SWARM_24G_PID):
        if d.get("usage_page") == SWARM_WIRELESS_USAGE_PAGE:
            cand_24g = ("2.4g", SWARM_WIRELESS_VID, SWARM_24G_PID, d["path"])
            break
    for d in hid.enumerate(SWARM_WIRELESS_VID, SWARM_BT_PID):
        if d.get("usage_page") == SWARM_WIRELESS_USAGE_PAGE:
            cand_bt = ("bluetooth", SWARM_WIRELESS_VID, SWARM_BT_PID, d["path"])
            break

    if cand_24g and cand_bt:
        # If both enumerate (e.g. 2.4G receiver left plugged in while keyboard switched to BT),
        # prefer whichever transport responds to read-only status ping 0x4A.
        if _probe_wireless_alive(cand_24g[3]):
            return cand_24g
        return cand_bt

    return cand_24g or cand_bt


def _build_wireless_packet(cmd: int, total: int, index: int, sub: int, chunk: bytes) -> bytes:
    if len(chunk) > WIRELESS_CHUNK:
        raise ValueError("wireless chunk exceeds 14 bytes")
    pkt = bytearray(WIRELESS_PACKET_LEN)
    pkt[0] = WIRELESS_REPORT_ID
    pkt[1] = cmd & 0xFF
    pkt[2] = total & 0xFF
    pkt[3] = index & 0xFF
    pkt[4] = ((sub << 4) | len(chunk)) & 0xFF
    pkt[5:5 + len(chunk)] = chunk
    pkt[19] = sum(pkt[:19]) & 0xFF
    return bytes(pkt)


def _split_wireless_packets(cmd: int, sub: int, data: bytes) -> list:
    chunks = [data[i:i + WIRELESS_CHUNK] for i in range(0, len(data), WIRELESS_CHUNK)] or [b""]
    return [_build_wireless_packet(cmd, len(chunks), i, sub, c) for i, c in enumerate(chunks)]


def _parse_wireless_packet(raw: bytes):
    if len(raw) < WIRELESS_PACKET_LEN or raw[0] != WIRELESS_REPORT_ID:
        return None
    if (sum(raw[:19]) & 0xFF) != raw[19]:
        return None
    return {
        "cmd": raw[1],
        "total": raw[2] & 0x7F,
        "index": raw[3],
        "error": bool(raw[2] & 0x80),
        "data": bytes(raw[5:5 + (raw[4] & 0x0F)]),
    }


def _color_dist(a: tuple, b: tuple) -> int:
    return abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2])


def _median_cut(groups: dict, max_groups: int) -> dict:
    """Merge {rgb: [matrix_indices]} down to at most max_groups preserving dominant hues."""
    if max_groups <= 1:
        keys = [i for ks in groups.values() for i in ks]
        if not keys:
            return {}
        avg = tuple(
            round(sum(c[ch] * len(ks) for c, ks in groups.items()) / len(keys))
            for ch in range(3)
        )
        return {avg: keys}
    if len(groups) <= max_groups:
        return dict(groups)

    boxes = [list(groups.items())]

    def _spread(box):
        return max(
            (max(c[ch] for c, _ in box) - min(c[ch] for c, _ in box), ch)
            for ch in range(3)
        )

    while len(boxes) < max_groups:
        splittable = [b for b in boxes if len(b) >= 2]
        if not splittable:
            break
        box = max(splittable, key=lambda b: _spread(b)[0])
        width, ch = _spread(box)
        if width == 0:
            break
        box.sort(key=lambda item: item[0][ch])
        half = max(1, len(box) // 2)
        boxes.remove(box)
        boxes += [box[:half], box[half:]]

    merged = {}
    for box in boxes:
        keys = [i for _, ks in box for i in ks]
        if not keys:
            continue
        avg = tuple(
            round(sum(c[ch] * len(ks) for c, ks in box) / len(keys))
            for ch in range(3)
        )
        merged.setdefault(avg, []).extend(keys)
    return merged


def encode_wireless_live_frame(colors_by_matrix: dict, budget: int = LIVE_BUDGET_BYTES) -> bytes:
    """
    Pack {matrix_idx: (r, g, b)} into <= budget bytes of [R, G, B, count, *indices] groups
    using strict left-to-right spatial bands with chroma-weighted averaging so colors
    never bleed across opposite sides of the keyboard over 2.4G/BT.
    """
    lit = {
        idx: rgb
        for idx, rgb in colors_by_matrix.items()
        if 0 <= idx < WIRED_LIVE_KEYS and (rgb[0] or rgb[1] or rgb[2])
    }
    if not lit:
        return bytes([0, 0, 0, 1, 0])

    # Group identical colors first (zero loss when colors <= max_groups)
    exact = {}
    for idx, rgb in lit.items():
        exact.setdefault(rgb, []).append(idx)

    max_groups = max(1, (budget - len(lit)) // 4)
    if len(exact) <= max_groups:
        groups = exact
    else:
        # Pure spatial quantization across horizontal bands (plus 2D split if budget allows >= 6)
        cols_bands = min(max_groups, 6)
        row_bands = 2 if max_groups >= cols_bands * 2 else 1
        cells = {}
        for idx in lit:
            x, y = SWARM_MATRIX_TO_POS.get(idx, (0.5, 0.5))
            xb = min(cols_bands - 1, max(0, int(x * cols_bands)))
            yb = min(row_bands - 1, max(0, int(y * row_bands)))
            cells.setdefault((xb, yb), []).append(idx)

        groups = {}
        for ks in cells.values():
            wr = wg = wb = tw = 0.0
            for i in ks:
                cr, cg, cb = lit[i]
                cmax = max(cr, cg, cb) / 255.0
                cmin = min(cr, cg, cb) / 255.0
                w = ((cmax - cmin) ** 1.3) * (cmax ** 0.3 + 0.1) + 0.03
                wr += cr * w
                wg += cg * w
                wb += cb * w
                tw += w
            avg = (
                int(round(wr / tw)),
                int(round(wg / tw)),
                int(round(wb / tw)),
            ) if tw > 0.0 else lit[ks[0]]
            groups.setdefault(avg, []).extend(ks)

        if len(lit) + 4 * len(groups) > budget:
            groups = _median_cut(groups, max(1, (budget - len(lit)) // 4))

    out = bytearray()
    for (r, g, b), ks in groups.items():
        if ks and (r or g or b):
            out += bytes([r & 0xFF, g & 0xFF, b & 0xFF, len(ks), *sorted(ks)])
    if not out:
        return bytes([0, 0, 0, 1, 0])
    return bytes(out[:LIVE_MAX_BYTES])


def build_wired_live_report(colors_by_matrix: dict) -> bytes:
    """Build 520-byte Feature Report 0x06 (CMD 0x08 real-time frame, zero flash writes)."""
    report = bytearray(WIRED_REPORT_LEN)
    report[:WIRED_HEADER_LEN] = WIRED_LIVE_HEADER
    for idx, (r, g, b) in colors_by_matrix.items():
        if 0 <= idx < WIRED_LIVE_KEYS:
            off = WIRED_HEADER_LEN + idx * 3
            report[off] = r & 0xFF
            report[off + 1] = g & 0xFF
            report[off + 2] = b & 0xFF
    return bytes(report)


class TriMode75Keyboard:
    """Unified wired + wireless live-streaming interface for 75% Tri-Mode RGB keyboards."""

    def __init__(self):
        self.dev = None
        self.transport = None
        self.vid = None
        self.pid = None
        self.path = None
        self.battery = None
        self._last_live = 0.0

    def connect(self):
        found = find_swarm_device()
        if not found:
            raise RuntimeError(
                "75% Tri-Mode RGB keyboard not found (checked Wired 0x258A:0x010C, 2.4G 0x3554:0xFA09, BT 0x3554:0xFA07)."
            )
        transport, vid, pid, path = found
        dev = hid.device()
        dev.open_path(path)
        dev.set_nonblocking(1)
        self.dev = dev
        self.transport = transport
        self.vid = vid
        self.pid = pid
        self.path = path
        self.battery = self._read_battery_safe()
        print(
            f"[75% Matrix] Connected via {transport.upper()} "
            f"(VID=0x{vid:04X} PID=0x{pid:04X} battery={self.battery})"
        )

    def _read_battery_safe(self):
        """Read battery level over 2.4G / Bluetooth wireless using read-only CMD 0x4A; None if unavailable."""
        if not self.dev or self.transport not in ("2.4g", "bluetooth"):
            return None
        try:
            self._drain_input()
            pkt = _build_wireless_packet(CMD_PROFILE | CMD_READ_BIT, 1, 0, 0, b"")
            self.dev.write(pkt)
            deadline = time.monotonic() + 0.25
            while time.monotonic() < deadline:
                raw = self.dev.read(64)
                if not raw:
                    time.sleep(0.01)
                    continue
                rep = _parse_wireless_packet(bytes(raw))
                if rep and rep["cmd"] == (CMD_PROFILE | CMD_READ_BIT) and not rep["error"]:
                    data = rep["data"]
                    if data and data[0] <= 100:
                        return int(data[0])
                    break
        except Exception:
            pass
        return None

    def _drain_input(self):
        if not self.dev:
            return
        try:
            while self.dev.read(64):
                pass
        except OSError:
            # Windows BLE HOGP nonblocking read() can raise transient 'read error' after writes;
            # never drop an active output stream because the input drain raised.
            pass

    def send_matrix_rgb(self, colors_by_matrix: dict):
        """Stream per-key RGB to hardware in real time (zero flash writes)."""
        if not self.dev:
            return
        if self.transport == "wired":
            min_interval = WIRED_MIN_INTERVAL
        elif self.transport == "bluetooth":
            min_interval = BT_MIN_INTERVAL
        else:
            min_interval = WIRELESS_MIN_INTERVAL
        wait = self._last_live + min_interval - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last_live = time.monotonic()

        if self.transport == "wired":
            report = build_wired_live_report(colors_by_matrix)
            if report[:WIRED_HEADER_LEN] != WIRED_LIVE_HEADER:
                raise RuntimeError("Refused invalid wired live header")
            rc = self.dev.send_feature_report(report)
            if rc < 0:
                raise OSError("Swarm wired HID feature write failed")
            return

        # Wireless (2.4G / Bluetooth): BLE HOGP needs wider inter-packet pacing (18 ms) than 2.4G (6 ms)
        is_bt = self.transport == "bluetooth"
        budget = 88 if is_bt else LIVE_BUDGET_BYTES
        pkt_gap = BT_LIVE_GAP if is_bt else LIVE_GAP
        frame = encode_wireless_live_frame(colors_by_matrix, budget=budget)
        for pkt in _split_wireless_packets(CMD_LIVE, LIVE_SUB_KEYS, frame):
            rc = self.dev.write(pkt)
            if rc < 0:
                raise OSError(f"Swarm {self.transport} HID write failed")
            time.sleep(pkt_gap)
        self._drain_input()

    def end_direct(self):
        """Stop live frame stream cleanly (firmware automatically resumes onboard lighting in ~1.5s)."""
        pass

    def close(self):
        if self.dev:
            try:
                self.dev.close()
            except Exception:
                pass
            self.dev = None
