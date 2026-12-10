import os
import sys
import types
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRIDGE_DIR = os.path.join(REPO_ROOT, "bridge")
if BRIDGE_DIR not in sys.path:
    sys.path.insert(0, BRIDGE_DIR)

# Allow pure-logic unit tests to run cleanly in headless CI containers without USB HID drivers
if "hid" not in sys.modules:
    try:
        import hid  # noqa: F401
    except Exception:
        mock_hid = types.ModuleType("hid")
        mock_hid.enumerate = lambda *a, **kw: []
        mock_hid.device = object
        sys.modules["hid"] = mock_hid

if "numpy" not in sys.modules:
    try:
        import numpy  # noqa: F401
    except Exception:
        sys.modules["numpy"] = types.ModuleType("numpy")

if "soundcard" not in sys.modules:
    try:
        import soundcard  # noqa: F401
    except Exception:
        mock_sc = types.ModuleType("soundcard")
        mock_sc.SoundcardRuntimeWarning = Warning
        sys.modules["soundcard"] = mock_sc

from lenovo_loq_rgb import (  # noqa: E402
    CALIBRATION_PRESETS,
    calibrate_zone_rgb,
    sanitize_calibration,
)
import aurasync_bridge_server  # noqa: E402


class TestColorCalibration(unittest.TestCase):
    def test_hue_preserving_purple_and_blue(self):
        cal = CALIBRATION_PRESETS["deep_purple_blue"]
        pr, pg, pb = calibrate_zone_rgb(139, 0, 255, cal)
        self.assertEqual(pg, 0)
        self.assertGreater(pr, 125)
        self.assertEqual(pb, 255)
        self.assertAlmostEqual(pr / pb, 139 / 255, delta=0.03)

        br, bg, bb = calibrate_zone_rgb(0, 110, 255, cal)
        self.assertEqual(br, 0)
        self.assertEqual(bb, 255)
        self.assertGreater(bg, 65)

    def test_presets_aliases_and_slider_bounds(self):
        cool = sanitize_calibration({"preset": "cool_white"})
        self.assertEqual(cool, CALIBRATION_PRESETS["cool"])

        deep = sanitize_calibration({"preset": "deep_purple_blue"})
        self.assertEqual(deep, CALIBRATION_PRESETS["deep_purple_blue"])

        low_gamma = sanitize_calibration({"gamma": 0.75, "saturation": 1.9})
        self.assertEqual(low_gamma["gamma"], 0.75)
        self.assertEqual(low_gamma["saturation"], 1.9)


class TestBridgeCalibrationMerge(unittest.TestCase):
    def test_partial_loq_updates_preserve_existing_fields(self):
        ctrl = aurasync_bridge_server.AuraSyncBridgeController()
        orig_cal = dict(ctrl.loq_calibration)
        try:
            ctrl.set_loq_calibration({"preset": "cool"})
            after_gamma = ctrl.set_loq_calibration({"gamma": 0.8})["calibration"]
            self.assertEqual(after_gamma["gamma"], 0.8)
            self.assertEqual(after_gamma["rGain"], CALIBRATION_PRESETS["cool"]["rGain"])

            after_wheel = ctrl.set_loq_calibration({"rGain": 0.65, "gGain": 0.8, "bGain": 1.0})["calibration"]
            self.assertEqual(after_wheel["gamma"], 0.8)
            self.assertEqual(after_wheel["rGain"], 0.65)
        finally:
            ctrl.set_loq_calibration(orig_cal)


class TestBluetoothSwarmSupport(unittest.TestCase):
    def test_bluetooth_battery_and_live_packet_checksum(self):
        import trimode_matrix
        from unittest import mock

        writes = []

        class FakeDev:
            def open_path(self, path):
                pass

            def set_nonblocking(self, nb):
                pass

            def write(self, pkt):
                writes.append(bytes(pkt))
                return len(pkt)

            def read(self, n):
                if writes and writes[-1][1] == (trimode_matrix.CMD_PROFILE | trimode_matrix.CMD_READ_BIT):
                    return [0x13, 0x4A, 1, 0, 2, 85, 1] + [0] * 12 + [0]
                return []

        kb = trimode_matrix.TriMode75Keyboard()
        kb.dev = FakeDev()
        kb.transport = "bluetooth"
        # Verify battery query allowed on bluetooth
        with mock.patch.object(
            kb.dev,
            "read",
            side_effect=[
                [],
                [0x13, 0x4A, 1, 0, 2, 85, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, (0x13 + 0x4A + 1 + 2 + 85 + 1) & 0xFF],
                [],
            ],
        ):
            self.assertEqual(kb._read_battery_safe(), 85)

        writes.clear()
        with mock.patch("trimode_matrix.time.sleep"):
            kb.send_matrix_rgb({0: (140, 0, 255), 12: (0, 120, 255)})
        self.assertGreaterEqual(len(writes), 1)
        for pkt in writes:
            self.assertEqual(len(pkt), 20)
            self.assertEqual(pkt[0], 0x13)
            self.assertEqual(pkt[1], trimode_matrix.CMD_LIVE)
            self.assertEqual(pkt[19], sum(pkt[:19]) & 0xFF)

        # Simulate Windows BLE HOGP raising OSError('read error') on _drain_input after writes succeed
        with mock.patch.object(kb.dev, "read", side_effect=OSError("read error")), mock.patch(
            "trimode_matrix.time.sleep"
        ):
            kb._last_live = 0.0
            kb.send_matrix_rgb({0: (255, 0, 128), 12: (0, 220, 255)})


if __name__ == "__main__":
    unittest.main()
