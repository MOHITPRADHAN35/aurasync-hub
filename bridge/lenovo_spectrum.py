"""Volatile Aurora bitmap output for the validated Spectrum HID protocol family.

Protocol reference: LenovoLegionToolkit.Lib/Native.cs and the Spectrum controller.
Only keyboard matrix IDs returned by the firmware are used, with no profile edits.
"""
import struct
import time

import hid

from lenovo_loq_rgb import LenovoLOQKeyboard, find_legion_spectrum_device

REPORT_LENGTH = 960
MAX_KEY_COUNT = (REPORT_LENGTH - 4) // 5


def build_spectrum_report(command, payload=b""):
    header = bytes((0x07, command, 0xC0, 0x03))
    if len(payload) > REPORT_LENGTH - len(header):
        raise ValueError("Spectrum report payload is too large")
    return (header + payload).ljust(REPORT_LENGTH, b"\0")


class LegionSpectrumKeyboard(LenovoLOQKeyboard):
    """Uses the firmware's keyboard coordinates so each physical key can be addressed."""

    def __init__(self, calibration=None):
        super().__init__(calibration=calibration)
        self.points = {}
        self.grid_steps = (15, 5)
        self.profile = None
        self.streaming = False
        self.last_write = 0.0

    def _send(self, command, payload=b""):
        data = build_spectrum_report(command, payload)
        if self.dev.send_feature_report(data) != len(data):
            raise OSError("Spectrum HID feature report was not fully written")

    def _query(self, command, payload=b"", minimum=5):
        self._send(command, payload)
        response = bytes(self.dev.get_feature_report(0x07, REPORT_LENGTH))
        if len(response) < minimum or response[:2] != bytes((0x07, command)):
            raise OSError("Spectrum keyboard returned an invalid feature response")
        return response

    def connect(self):
        device = find_legion_spectrum_device()
        if device is None:
            raise OSError("Supported Lenovo Spectrum keyboard is unavailable")
        self.vid, self.pid, self.path = device
        self.dev = hid.device()
        try:
            self.dev.open_path(self.path)
            if self._query(0xD1)[4] != 0:
                raise OSError("Spectrum keyboard declined compatibility check")
            rows, cols = self._query(0xC4, b"\x07", 7)[5:7]
            if not 1 <= rows <= 12 or not 1 <= cols <= 32:
                raise OSError("Invalid Spectrum keyboard dimensions")
            self.points.clear()
            for row in range(rows):
                page = self._query(0xC5, bytes((7, row)), 6 + 3 * cols)
                if page[4:6] != bytes((7, row)):
                    raise OSError("Spectrum keyboard page did not match the request")
                for col in range(cols):
                    key = struct.unpack_from("<H", page, 7 + col * 3)[0]
                    if 0 < key < 500 and key != 0x65:
                        self.points.setdefault(key, (col, row))
            if not 35 <= len(self.points) <= MAX_KEY_COUNT:
                raise OSError("Spectrum keyboard did not expose individually addressable keys")
            left = min(col for col, _ in self.points.values())
            top = min(row for _, row in self.points.values())
            width = max(col for col, _ in self.points.values()) - left
            height = max(row for _, row in self.points.values()) - top
            self.grid_steps = (max(1, width), max(1, height))
            self.points = {
                key: ((col - left) / self.grid_steps[0], (row - top) / self.grid_steps[1])
                for key, (col, row) in self.points.items()
            }
            self.profile = self._query(0xCA)[4]
            if self.profile > 6:
                raise OSError("Spectrum keyboard reported an unknown lighting profile")
        except (OSError, RuntimeError):
            self.close()
            raise

    def send_pattern(self, color_at, force=False, apply_calibration=True):
        if self.dev is None or self.profile is None:
            raise OSError("Spectrum keyboard is not connected")
        payload = bytearray()
        for key, point in self.points.items():
            rgb = color_at(*point)
            emitted = self.output_colors([rgb])[0] if apply_calibration else rgb
            payload.extend(struct.pack("<HBBB", key, *emitted))
        now = time.monotonic()
        if not force and payload == self._last_pkt and now - self.last_write < 0.5:
            return False
        if not self.streaming:
            self._send(0xD0, bytes((1, self.profile)))
            self.streaming = True
        self._send(0xA1, payload)
        self._last_pkt = payload
        self.last_write = now
        return True

    def send_zones(self, zones_rgb, force=False, apply_calibration=True):
        return self.send_pattern(
            lambda x, _y: zones_rgb[min(3, int(x * 4))],
            force=force,
            apply_calibration=apply_calibration,
        )

    def end_direct(self):
        if self.streaming:
            try:
                self._send(0xD0, bytes((2, self.profile)))
            except OSError:
                pass
            self.streaming = False
            self._last_pkt = None

    def close(self):
        self.end_direct()
        super().close()
        self.profile = None
