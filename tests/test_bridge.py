import os
import sys
import tempfile
import threading
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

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
    LenovoLOQKeyboard,
    save_calibration,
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
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "calibration.json"
            with patch.object(aurasync_bridge_server, "save_calibration", lambda cfg: save_calibration(cfg, path=path)):
                ctrl.set_loq_calibration({"preset": "cool"})
                after_gamma = ctrl.set_loq_calibration({"gamma": 0.8})["calibration"]
                self.assertEqual(after_gamma["gamma"], 0.8)
                self.assertEqual(after_gamma["rGain"], CALIBRATION_PRESETS["cool"]["rGain"])
                after_wheel = ctrl.set_loq_calibration({"rGain": 0.65, "gGain": 0.8})["calibration"]
                self.assertEqual(after_wheel["gamma"], 0.8)

    def test_failed_replace_preserves_the_last_saved_profile(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "calibration.json"
            save_calibration({"preset": "raw"}, path=path)
            original = path.read_bytes()
            with patch("lenovo_loq_rgb.os.replace", side_effect=PermissionError("read only")):
                with self.assertRaises(PermissionError):
                    save_calibration({"preset": "warm"}, path=path)
            self.assertEqual(path.read_bytes(), original)
            self.assertEqual(list(Path(temporary).iterdir()), [path])

    def test_live_preview_and_counters_match_the_hid_report(self):
        ctrl = aurasync_bridge_server.AuraSyncBridgeController()
        keyboard = LenovoLOQKeyboard(calibration=CALIBRATION_PRESETS["balanced"])
        keyboard.dev = Mock()
        keyboard.dev.send_feature_report.side_effect = len
        ctrl.kb = keyboard
        stop = threading.Event()
        white = [(255, 255, 255)] * 4
        ctrl._send_loq_scaled(keyboard, white, 100, 0, stop)
        ctrl._send_loq_scaled(keyboard, white, 100, 0, stop)
        packet = keyboard.dev.send_feature_report.call_args.args[0]
        self.assertEqual(packet[5:17], bytes((235, 224, 255)) * 4)
        self.assertEqual(set(ctrl.last_preview.values()), {"#EBE0FF"})
        self.assertEqual(ctrl.write_success_count, 1)
        keyboard.dev.send_feature_report.side_effect = None
        keyboard.dev.send_feature_report.return_value = -1
        with self.assertRaises(OSError):
            ctrl._send_loq_scaled(keyboard, [(255, 0, 0)] * 4, 100, 0, stop)
        self.assertEqual(ctrl.write_success_count, 1)
        self.assertEqual(ctrl.write_error_count, 1)
        self.assertFalse(ctrl.hardware_confirmed)

    def test_calibration_test_overlays_only_the_laptop_in_dual_sync(self):
        b = aurasync_bridge_server
        ctrl = b.AuraSyncBridgeController()
        external = Mock()
        ctrl.kb = external
        ctrl.device_model = "trimode_75"
        ctrl.preferred_device = "all"
        ctrl.mode = "custom"
        ctrl.custom_keys = {0: (0, 255, 0)}
        laptop = LenovoLOQKeyboard(calibration=CALIBRATION_PRESETS["raw"])
        laptop.dev = Mock()
        laptop.dev.send_feature_report.side_effect = len
        ctrl.loq_kb = laptop
        attached = {"hive98": False, "swarm": ("wired", 0x258A, 0x010C), "loq": (0x048D, 0xC993, b"path")}
        with (
            patch.object(b, "detect_attached_devices", return_value=attached),
            patch.object(ctrl, "_get_laptop_capability", return_value={"effectiveCapability": "rgb"}),
            patch.object(b.threading, "Thread"),
        ):
            ctrl.start_calibration_test("loq", "all", "spectrum", 100)
        try:
            packet = laptop.dev.send_feature_report.call_args.args[0]
            self.assertEqual(len({packet[i:i+3] for i in range(5, 17, 3)}), 4)
            external.send_matrix_rgb.assert_not_called()
            self.assertEqual(ctrl.custom_keys, {0: (0, 255, 0)})
            self.assertEqual((ctrl.mode, ctrl.preferred_device), ("custom", "all"))
            ctrl._send_loq_scaled(laptop, [(0, 255, 0)] * 4, 100, 0, threading.Event(), update_preview=False)
            laptop.dev.send_feature_report.assert_called_once()
        finally:
            with ctrl.usb_lock:
                ctrl._clear_calibration_test_locked()
        ctrl._send_loq_scaled(laptop, [(0, 255, 0)] * 4, 100, 0, threading.Event(), update_preview=False)
        self.assertEqual(laptop.dev.send_feature_report.call_count, 2)

    def test_explicit_unavailable_target_does_not_fall_back(self):
        b = aurasync_bridge_server
        attached = {"hive98": False, "swarm": ("wired", 0x258A, 0x010C), "loq": None}
        with patch.object(b, "detect_attached_devices", return_value=attached):
            self.assertIsNone(b.pick_active_device("lenovo_loq"))
            self.assertEqual(b.pick_active_device("all")[0], "trimode_75")


class TestSwarmTransport(unittest.TestCase):
    def test_receiver_quantization_keeps_bright_and_dim_keys_in_the_same_column_distinct(self):
        import trimode_matrix as m

        frame = m.encode_wireless_live_frame(
            {0: (0, 250, 0), 1: (0, 8, 0), 2: (0, 230, 0), 3: (0, 4, 0)}, budget=12
        )
        observed = {}
        offset = 0
        while offset < len(frame):
            _, green, _, count = frame[offset:offset + 4]
            for index in frame[offset + 4:offset + 4 + count]:
                observed[index] = green
            offset += 4 + count
        self.assertEqual(set(observed), {0, 1, 2, 3})
        self.assertGreater(min(observed[0], observed[2]), 200)
        self.assertLess(max(observed[1], observed[3]), 20)

    def test_receiver_uses_solid_reports_for_full_uniform_and_black_frames(self):
        import trimode_matrix as m

        green = (0, 255, 0)
        complete = dict.fromkeys(m.KEY_ID_TO_SWARM_MATRIX.values(), green)
        solid = m.build_receiver_lighting_reports(complete)
        self.assertEqual(len(solid), 1)
        self.assertEqual(solid[0][4:8], bytes([0x23, *green]))
        black = m.build_receiver_lighting_reports({0: (0, 0, 0)})
        self.assertEqual(black[0][4:8], bytes([0x23, 0, 0, 0]))
        sparse = m.build_receiver_lighting_reports({0: green})
        self.assertEqual(sparse[0][4:10], bytes([0x15, *green, 1, 0]))

    def test_bluetooth_reads_battery_and_sends_live_lighting(self):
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
        colors = {0: (140, 0, 255)}
        kb.send_matrix_rgb(colors)
        self.assertEqual(writes, trimode_matrix.build_receiver_lighting_reports(colors))

        kb.transport = "2.4g"
        with mock.patch("trimode_matrix.time.sleep"):
            kb.send_matrix_rgb({0: (140, 0, 255), 12: (0, 120, 255)})
        self.assertGreaterEqual(len(writes), 1)
        for pkt in writes:
            self.assertEqual(len(pkt), 20)
            self.assertEqual(pkt[0], 0x13)
            self.assertEqual(pkt[1], trimode_matrix.CMD_LIVE)
            self.assertEqual(pkt[19], sum(pkt[:19]) & 0xFF)

        # An input-drain error after the packet writes doesn't interrupt the output.
        with mock.patch.object(kb.dev, "read", side_effect=OSError("read error")), mock.patch(
            "trimode_matrix.time.sleep"
        ):
            kb._last_live = 0.0
            kb.send_matrix_rgb({0: (255, 0, 128), 12: (0, 220, 255)})

    def test_bluetooth_retries_a_partial_frame_from_packet_zero(self):
        import trimode_matrix as m

        colors = {index: (255, 0, 128) for index in range(25)}
        reports = m.build_receiver_lighting_reports(colors)
        kb = m.TriMode75Keyboard()
        kb.transport = "bluetooth"
        kb.dev = Mock()
        kb.dev.read.return_value = []
        for error in (-1, OSError("Bluetooth write failed")):
            with self.subTest(error=error), patch.object(m.time, "sleep"):
                kb.dev.write.reset_mock()
                kb.dev.write.side_effect = [len(reports[0]), error, *map(len, reports)]
                kb.send_matrix_rgb(colors)
                self.assertEqual(
                    [call.args[0] for call in kb.dev.write.call_args_list],
                    [*reports[:2], *reports],
                )

        with patch.object(m.time, "sleep"):
            kb.dev.write.reset_mock()
            kb.dev.write.side_effect = None
            kb.dev.write.return_value = -1
            with self.assertRaisesRegex(OSError, "bluetooth lighting write returned -1"):
                kb.send_matrix_rgb(colors)
            self.assertEqual(kb.dev.write.call_count, 2)

    def test_fast_bluetooth_heart_falls_back_to_normal_packet_spacing_after_error(self):
        import trimode_matrix as m

        kb = m.TriMode75Keyboard()
        kb.transport = "bluetooth"
        kb.dev = Mock()
        kb.dev.read.return_value = []
        colors = {index: (255, 0, 128) for index in range(25)}
        reports = m.build_receiver_lighting_reports(colors)
        kb.dev.write.side_effect = [-1, *map(len, reports)]
        with patch.object(m.time, "monotonic", return_value=10), patch.object(m.time, "sleep") as sleep:
            kb.send_matrix_rgb(colors, fast_heart=True)
            self.assertEqual(kb._heart_backoff_until, 10 + m.BLUETOOTH_HEART_BACKOFF)
            sleep.assert_any_call(m.LIVE_GAP)
            sleep.reset_mock()
            kb.dev.write.side_effect = None
            kb.dev.write.return_value = len(reports[0])
            kb.send_matrix_rgb(colors, fast_heart=True)
            sleep.assert_any_call(m.LIVE_GAP)
            self.assertNotIn(m.BLUETOOTH_HEART_PACKET_GAP, [call.args[0] for call in sleep.call_args_list])

    def test_idle_receiver_never_takes_priority_over_an_active_transport(self):
        import trimode_matrix as m

        wired = {"usage_page": m.SWARM_WIRED_USAGE_PAGE, "path": b"usb"}
        receiver = {"usage_page": m.SWARM_WIRELESS_USAGE_PAGE, "path": b"receiver"}
        bluetooth = {"usage_page": m.SWARM_WIRELESS_USAGE_PAGE, "path": b"bluetooth"}
        available = {m.SWARM_WIRED_PID: [wired], m.SWARM_24G_PID: [receiver], m.SWARM_BT_PID: [bluetooth]}
        with (
            patch.object(m.hid, "enumerate", side_effect=lambda _vid, pid: available.get(pid, [])),
            patch.object(m, "_get_feature_report_len", return_value=m.WIRED_REPORT_LEN),
            patch.object(m, "_probe_wireless_alive") as probe,
        ):
            self.assertEqual(m.find_swarm_device()[0], "wired")
            probe.assert_not_called()
            del available[m.SWARM_WIRED_PID]
            probe.return_value = False
            self.assertEqual(m.find_swarm_device()[0], "bluetooth")
            del available[m.SWARM_BT_PID]
            self.assertIsNone(m.find_swarm_device())
            probe.reset_mock()
            self.assertEqual(m.find_swarm_device(active_receiver_path=b"receiver")[0], "2.4g")
            probe.assert_not_called()
            probe.return_value = True
            self.assertEqual(m.find_swarm_device()[0], "2.4g")

    def test_active_receiver_tolerates_a_single_missed_scan_and_refreshes_static_frames(self):
        b = aurasync_bridge_server
        ctrl = b.AuraSyncBridgeController()
        kb = b.TriMode75Keyboard()
        kb.transport = "2.4g"
        kb.path = b"receiver"
        kb.send_matrix_rgb = Mock()
        ctrl.kb, ctrl.device_model, ctrl.transport = kb, "trimode_75", kb.transport
        ctrl.preferred_device = "external"
        now = ctrl._last_target_probe
        tag = (ctrl.generation, ctrl.preferred_device, kb)
        ctrl._target_probe_result = (tag, None)
        self.assertFalse(ctrl._lighting_target_changed(now))
        ctrl._target_probe_result = (tag, ("trimode_75", "2.4g", 0x3554, 0xFA09))
        self.assertFalse(ctrl._lighting_target_changed(now))
        ctrl._target_probe_result = (tag, None)
        self.assertFalse(ctrl._lighting_target_changed(now))
        stop = threading.Event()
        ctrl._send_swarm_scaled(kb, {0: (255, 0, 0)}, 100, 0, stop)
        ctrl._send_swarm_scaled(kb, {0: (255, 0, 0)}, 100, 0, stop)
        self.assertEqual(kb.send_matrix_rgb.call_count, 2)
        ctrl._target_probe_result = (tag, None)
        self.assertTrue(ctrl._lighting_target_changed(now))

    def test_bluetooth_is_selected_for_lighting_and_invalidates_stale_usb_confirmation(self):
        bridge = aurasync_bridge_server
        controller = bridge.AuraSyncBridgeController()
        snapshot = {"hive98": False, "swarm": ("bluetooth", 0x3554, 0xFA07, b"bluetooth"), "loq": (0x048D, 0xC993)}
        with (
            patch.object(bridge, "detect_attached_devices", return_value=snapshot),
            patch.object(controller, "_get_laptop_capability", return_value={}),
        ):
            controller.preferred_device = "external"
            status = controller.get_status()
            self.assertEqual(status["externalDeviceModel"], "trimode_75")
            self.assertEqual(status["deviceTransports"]["trimode_75"], "bluetooth")
            self.assertEqual(bridge.pick_active_device("all")[:2], ("trimode_75", "bluetooth"))
            self.assertTrue(status["connected"])
            self.assertTrue(status["swarmBluetoothLighting"])
            controller.kb = bridge.TriMode75Keyboard()
            controller.kb.vid, controller.kb.pid = 0x258A, 0x010C
            controller.device_model, controller.transport = "trimode_75", "wired"
            controller.hardware_confirmed = True
            controller.keybloom_applied_revision = 7
            stale = controller.get_status()
            self.assertFalse(stale["hardwareConfirmed"])
            self.assertIsNone(stale["keybloomAppliedRevision"])


if __name__ == "__main__":
    unittest.main()
