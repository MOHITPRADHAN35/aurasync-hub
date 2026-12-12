import struct
import threading
import unittest
from unittest.mock import Mock, patch

from test_bridge import aurasync_bridge_server as bridge
from keybloom_lighting import PRESETS, make_sampler
from lenovo_loq_rgb import CALIBRATION_PRESETS, LenovoLOQKeyboard, WhiteBacklitLaptopKeyboard
from lenovo_spectrum import LegionSpectrumKeyboard, REPORT_LENGTH


class TestKeyBloomLighting(unittest.TestCase):
    def test_catalog_validates_all_patterns_and_fallbacks(self):
        self.assertGreaterEqual(len(PRESETS) - 2, 20)
        for preset in PRESETS:
            params = bridge._sanitize_params("keybloom", {"lightingPreset": preset})
            for output in ("per-key", "zones", "white"):
                render = make_sampler(params, output, 1.75)
                result = render(0.15, 0.4)
                self.assertEqual(len(result), 3)
                self.assertTrue(all(0 <= channel <= 255 for channel in result), (preset, output))
        self.assertEqual(bridge._sanitize_params("keybloom", {"lightingPreset": "invalid"})["lightingPreset"], "screen-sync")

    def test_native_dual_sync_uses_each_devices_capabilities(self):
        for laptop in (
            LenovoLOQKeyboard(calibration=CALIBRATION_PRESETS["raw"]),
            WhiteBacklitLaptopKeyboard(2),
            LegionSpectrumKeyboard(calibration=CALIBRATION_PRESETS["raw"]),
        ):
            with self.subTest(adapter=type(laptop).__name__):
                ctrl = bridge.AuraSyncBridgeController()
                ctrl.preferred_device = "all"
                ctrl.params = bridge._sanitize_params("keybloom", {"lightingPreset": "raindrops"})
                stop = threading.Event()
                external = bridge.TriMode75Keyboard()
                external.send_matrix_rgb = Mock(side_effect=lambda _frame: stop.set())
                ctrl.kb = external
                ctrl.loq_kb = laptop
                if isinstance(laptop, LegionSpectrumKeyboard):
                    laptop.profile = 2
                    laptop.points = {key: (key / 12, key % 4 / 3) for key in range(1, 12)}
                laptop.dev = Mock()
                laptop.dev.send_feature_report.side_effect = len
                with patch("lenovo_loq_rgb._energy_drv_ioctl", return_value=0) as ioctl:
                    ctrl._loop_keybloom_lighting(external, 0, stop)
                external_frame = external.send_matrix_rgb.call_args.args[0]
                self.assertGreater(len(set(external_frame.values())), 10)
                if isinstance(laptop, WhiteBacklitLaptopKeyboard):
                    ioctl.assert_called_once()
                    laptop.dev.send_feature_report.assert_not_called()
                elif isinstance(laptop, LegionSpectrumKeyboard):
                    report = laptop.dev.send_feature_report.call_args.args[0]
                    colors = {report[i+2:i+5] for i in range(4, 4 + 5 * len(laptop.points), 5)}
                    self.assertEqual(report[:2], b"\x07\xa1")
                    self.assertGreater(len(colors), 4)
                else:
                    report = laptop.dev.send_feature_report.call_args.args[0]
                    self.assertEqual(report[:2], b"\xcc\x16")
                    self.assertEqual(len({report[i:i+3] for i in range(5, 17, 3)}), 4)

    def test_external_only_waits_for_a_real_external_keyboard(self):
        only_laptop = {"hive98": False, "swarm": None, "loq": (0x048D, 0xC993), "white_levels": 0}
        with patch.object(bridge, "detect_attached_devices", return_value=only_laptop):
            self.assertIsNone(bridge.pick_active_device("external"))
            self.assertEqual(bridge.pick_active_device("all")[0], "lenovo_loq")
        with patch.object(bridge, "detect_attached_devices", return_value={
            **only_laptop, "swarm": ("wired", 0x258A, 0x010C, b"swarm")
        }):
            self.assertEqual(bridge.pick_active_device("external")[:2], ("trimode_75", "wired"))
            self.assertEqual(bridge.pick_active_device("lenovo_loq")[0], "lenovo_loq")
            ctrl = bridge.AuraSyncBridgeController()
            ctrl.preferred_device = "all"
            ctrl.device_model = "lenovo_loq"
            now = ctrl._last_target_probe + 4
            self.assertFalse(ctrl._lighting_target_changed(now))
            ctrl._target_probe_thread.join(timeout=1)
            self.assertTrue(ctrl._lighting_target_changed(now))

    def test_kreo_closed_or_short_write_is_not_a_confirmation(self):
        kb = bridge.TriMode75Keyboard()
        with self.assertRaises(OSError):
            kb.send_matrix_rgb({0: (255, 0, 0)})
        kb.transport = "wired"
        kb.dev = Mock()
        kb.dev.send_feature_report.return_value = 519
        with self.assertRaisesRegex(OSError, "519 of 520"):
            kb.send_matrix_rgb({0: (255, 0, 0)})

    def test_static_and_reactive_can_switch_back_to_screen_sync(self):
        ctrl = bridge.AuraSyncBridgeController()
        ctrl.mode = "keybloom"
        ctrl.params = bridge._sanitize_params("keybloom", {"lightingPreset": "reaction"})
        ctrl.keybloom_pulse(0.4, 0.5)
        self.assertEqual(ctrl.keybloom_pulses[0][:2], (0.4, 0.5))
        ctrl.params = bridge._sanitize_params("keybloom", {"lightingPreset": "screen-sync"})
        ctrl.keybloom_pulse(0.2, 0.2)
        self.assertEqual(len(ctrl.keybloom_pulses), 1)
        ctrl._loop_keybloom_lighting(None, 0, threading.Event())


class TestSpectrumAurora(unittest.TestCase):
    def test_reads_key_matrix_and_streams_without_storing_a_profile(self):
        device = Mock()
        device.send_feature_report.side_effect = len

        def reply(_id, _length):
            request = device.send_feature_report.call_args.args[0]
            response = bytearray(REPORT_LENGTH)
            response[:4] = request[:4]
            command = request[1]
            if command == 0xC4:
                response[5:7] = b"\x06\x08"
            elif command == 0xC5:
                row = request[5]
                response[4:6] = bytes((7, row))
                for col in range(8):
                    struct.pack_into("<H", response, 7 + 3 * col, 1 + col + row * 8)
            elif command == 0xCA:
                response[4] = 2
            return response

        device.get_feature_report.side_effect = reply
        laptop = LegionSpectrumKeyboard(calibration=CALIBRATION_PRESETS["raw"])
        with (
            patch("lenovo_spectrum.find_legion_spectrum_device", return_value=(0x048D, 0xC197, b"device")),
            patch("lenovo_spectrum.hid.device", return_value=device),
        ):
            laptop.connect()
            laptop.send_pattern(lambda x, y: (round(x * 255), round(y * 255), 128))
            laptop.close()

        reports = [call.args[0] for call in device.send_feature_report.call_args_list]
        self.assertTrue(all(len(report) == REPORT_LENGTH for report in reports))
        self.assertEqual(reports[-3][:6], b"\x07\xd0\xc0\x03\x01\x02")
        self.assertEqual(reports[-2][:4], b"\x07\xa1\xc0\x03")
        self.assertEqual(struct.unpack_from("<HBBB", reports[-2], 4), (1, 0, 0, 128))
        self.assertEqual(struct.unpack_from("<HBBB", reports[-2], 4 + 47 * 5), (48, 255, 255, 128))
        self.assertEqual(reports[-1][:6], b"\x07\xd0\xc0\x03\x02\x02")
