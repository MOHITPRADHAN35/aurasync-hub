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

    def test_wireless_reaction_can_render_a_single_packet_for_one_keypress(self):
        from trimode_matrix import KEY_ID_TO_SWARM_MATRIX, build_receiver_lighting_reports

        ctrl = bridge.AuraSyncBridgeController()
        ctrl.mode = "keybloom"
        ctrl.params = bridge._sanitize_params("keybloom", {"lightingPreset": "reaction"})
        row, col = bridge.SWARM_KEY_GRID[59]
        x, y = col / 15, row / 5
        ctrl.keybloom_pulse(x, y)
        self.assertTrue(ctrl.custom_wake.is_set())

        render = make_sampler(ctrl.params, "per-key", 0, ((x, y, 0.01, 0),), reaction_floor=0)
        colors = {
            KEY_ID_TO_SWARM_MATRIX[key]: render(c / 15, r / 5)
            for key, (r, c) in bridge.SWARM_KEY_GRID.items()
        }
        self.assertNotEqual(colors[KEY_ID_TO_SWARM_MATRIX[59]], (0, 0, 0))
        self.assertEqual(len(build_receiver_lighting_reports(colors)), 1)

    def test_ripple_speed_changes_spread_and_lifetime(self):
        for preset, age in (("spectrum-heart-ripple", 0.62), ("reactive-ripple", 0.30)):
            with self.subTest(preset=preset):
                params = bridge._sanitize_params("keybloom", {"lightingPreset": preset})
                def render(speed, seconds):
                    sampler = make_sampler(
                        {**params, "lightingSpeed": speed}, "per-key", 0,
                        [(0.4, 0.6, seconds, 0)], layout="trimode_75",
                    )
                    return [sampler(c / 15, r / 5) for r, c in bridge.SWARM_KEY_GRID.values()]

                self.assertEqual(render(1, age), render(2, age / 2))
                self.assertNotEqual(render(0.25, 1.8), render(3, 1.8))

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

    def test_new_animated_effects_and_legacy_preset_migration(self):
        self.assertNotIn("heart-ripple", PRESETS)
        migrated = bridge._sanitize_params("keybloom", {"lightingPreset": "heart-ripple"})
        self.assertEqual(migrated["lightingPreset"], "color-sparks")

        for preset in ("plasma-blades", "solar-orbit", "meteor-shower"):
            with self.subTest(preset=preset):
                params = bridge._sanitize_params("keybloom", {"lightingPreset": preset})
                initial = make_sampler(params, "per-key", 0)
                later = make_sampler(params, "per-key", 0.57)
                points = [(col / 15, row / 5) for col in range(16) for row in range(6)]
                start = [initial(*point) for point in points]
                self.assertGreater(len(set(start)), 3)
                self.assertNotEqual(start, [later(*point) for point in points])

        params = bridge._sanitize_params("keybloom", {"lightingPreset": "solar-orbit"})
        from_right = make_sampler(params, "per-key", 0)
        from_left = make_sampler(params, "per-key", 0.5 / 0.31)
        self.assertEqual(from_right(0.84, 0.5), from_left(0.16, 0.5))
        self.assertEqual(from_right(0.16, 0.5), from_left(0.84, 0.5))
        self.assertNotEqual(from_right(0.84, 0.5), from_right(0.16, 0.5))

    def test_removed_double_blades_migrates_to_plasma_blades(self):
        self.assertNotIn("double-plasma-blades", PRESETS)
        migrated = bridge._sanitize_params("keybloom", {
            "lightingPreset": "double-plasma-blades",
            "lightingColor1": "#00FFFF",
            "lightingColor2": "#FF9900",
        })
        self.assertEqual(migrated["lightingPreset"], "plasma-blades")
        self.assertEqual((migrated["lightingColor1"], migrated["lightingColor2"]), ("#211EFF", "#FF19B8"))

    def test_plasma_x_scan_has_moving_crossed_complementary_beams(self):
        params = bridge._sanitize_params("keybloom", {"lightingPreset": "plasma-x-scan"})
        legacy = bridge._sanitize_params("keybloom", {
            "lightingPreset": "plasma-scan", "lightingColor1": "#22e7ff", "lightingColor2": "#F519BA",
        })
        self.assertEqual(legacy, params)
        custom = bridge._sanitize_params("keybloom", {"lightingPreset": "plasma-scan", "lightingColor1": "#FCFCFC"})
        self.assertEqual(custom["lightingColor1"], "#FCFCFC")

        def sample(phase, output="per-key"):
            return make_sampler(params, output, phase / 0.48)

        blue, amber = (40, 120, 255), (255, 175, 40)
        center = sample(0.25)
        self.assertEqual(center(0.29, 0), blue)
        self.assertEqual(center(0.71, 0), amber)
        self.assertEqual(center(0.29, 1), amber)
        self.assertEqual(center(0.71, 1), blue)
        self.assertEqual(center(0.5, 0.5), (148, 148, 148))
        self.assertEqual(sample(0)(0, 0), blue)
        self.assertEqual(sample(0.5)(1, 1), blue)
        self.assertEqual(sample(1)(0, 0), blue)

        zones = sample(0.25, "zones")
        left, right = zones(0.375, 0.5), zones(0.625, 0.5)
        self.assertGreater(left[0] - left[2], 30)
        self.assertGreater(right[2] - right[0], 30)

    def test_heart_ripple_grows_a_boundary_then_opens_into_a_taller_heart(self):
        ctrl = bridge.AuraSyncBridgeController()
        ctrl.mode = "keybloom"
        ctrl.params = bridge._sanitize_params("keybloom", {"lightingPreset": "spectrum-heart-ripple"})
        ctrl.keybloom_pulse(0.5, 0.5, 1)
        self.assertEqual(ctrl.keybloom_pulses[-1][3], 1)

        def sampler(age, stroke=0, x=0.5, output="per-key"):
            return make_sampler(ctrl.params, output, 0, [(x, 0.5, age * 1.55, stroke)], grid_steps=(20, 12))

        def level(age, dx, dy):
            return max(sampler(age)(0.5 + dx / 20, 0.5 + dy / 12))

        self.assertEqual(level(0, 0, 0), 255)
        self.assertGreater(level(0.1, 1, 0), 100)
        self.assertEqual(level(0.1, 1, 0), level(0.1, 0, -1))
        self.assertEqual(level(0.1, 2, 0), 0)
        self.assertGreater(level(0.23, 2, 0), level(0.23, 1, 0))
        self.assertEqual(level(0.23, 2, 0), level(0.23, 0, 2))

        self.assertGreater(level(0.42, 2, -2), 150)
        self.assertEqual(level(0.42, -2, -2), level(0.42, 2, -2))
        self.assertLess(level(0.42, 0, -2), 40)
        self.assertGreater(level(0.42, 0, 2), 100)
        self.assertEqual(level(0.72, 0, 0), 0)
        self.assertGreater(level(0.72, 3, -4), 100)
        self.assertEqual(level(0.72, -3, -4), level(0.72, 3, -4))
        self.assertEqual(level(0.72, 0, -4), 0)
        self.assertGreater(level(0.72, 0, -2), 100)
        self.assertGreater(level(0.72, 0, 4), 100)
        self.assertGreater(level(0.72, 0, 4), 2 * level(0.72, 1, 4))
        self.assertGreater(level(0.72, 5, -1), 100)
        self.assertEqual(level(1, 0, 4), 0)
        self.assertNotEqual(sampler(0.72, 0)(0.5, 0.5 + 4 / 12), sampler(0.72, 1)(0.5, 0.5 + 4 / 12))

        edge = sampler(0.72, x=0)
        self.assertEqual(max(edge(5 / 20, 0.5 - 1 / 12)), level(0.72, 5, -1))
        self.assertEqual(edge(0, 0.5), (0, 0, 0))

        self.assertNotEqual(sampler(0, x=0.4, output="zones")(0.375, 0.5), (0, 0, 0))
        self.assertEqual(sampler(0, x=0.4, output="zones")(0.125, 0.5), (0, 0, 0))
        self.assertEqual(sampler(0, output="white")(0.5, 0.5), (255, 255, 255))

    def test_background_input_triggers_native_pulses_without_duplicate_browser_events(self):
        from background_keyboard import key_usage

        ctrl = bridge.AuraSyncBridgeController()
        ctrl.mode = "keybloom"
        ctrl.device_model = "trimode_75"
        ctrl.kb = Mock()
        ctrl.keybloom_input = Mock(active=True)
        ctrl.params = bridge._sanitize_params("keybloom", {"lightingPreset": "spectrum-heart-ripple"})

        # H: set-1 make code 0x23. The layout maps it to the third row at column six.
        ctrl.keybloom_usage(key_usage(0x23, 0, 0x48))
        self.assertEqual(ctrl.keybloom_pulses[-1][:2], (6 / 15, 3 / 5))
        ctrl.keybloom_pulse(6 / 15, 3 / 5, source="keyboard")
        self.assertEqual(len(ctrl.keybloom_pulses), 1)
        ctrl.keybloom_pulse(0.2, 0.4, source="preview")
        self.assertEqual([pulse[3] for pulse in ctrl.keybloom_pulses], [0, 1])

        ctrl.paused = True
        ctrl.keybloom_usage(key_usage(0x23, 0, 0x48))
        self.assertEqual(len(ctrl.keybloom_pulses), 2)
        ctrl.reset()
        ctrl.keybloom_input.set_enabled.assert_called_with(False)

        self.assertEqual(key_usage(0x4B, 0, 0x64), 0x5C)  # Keypad 4
        self.assertEqual(key_usage(0x4B, 2, 0x25), 0x50)  # Left arrow

    def test_rapid_taps_on_the_same_key_each_schedule_a_heart(self):
        ctrl = bridge.AuraSyncBridgeController()
        ctrl.mode = "keybloom"
        ctrl.params = bridge._sanitize_params("keybloom", {"lightingPreset": "spectrum-heart-ripple"})
        with patch.object(bridge.time, "monotonic", return_value=10):
            for _ in range(20):
                ctrl.keybloom_pulse(0.4, 0.6)
            ctrl.keybloom_pulse(0.5, 0.6)
        pulses = list(ctrl.keybloom_pulses)
        self.assertEqual(len(pulses), 21)
        for index, pulse in enumerate(pulses[:-1]):
            self.assertAlmostEqual(pulse[2], 10 + 0.14 * index)
        self.assertEqual(pulses[-1][2], 10)

    def test_wired_heart_tip_speed_and_overlap(self):
        from keybloom_lighting import KEY_INPUT_POINTS
        points = KEY_INPUT_POINTS["trimode_75"]
        h, v, m, space = (points[usage] for usage in (11, 25, 16, 44))

        def frame(age, speed=1, strokes=(0,), key=h):
            params = bridge._sanitize_params("keybloom", {
                "lightingPreset": "spectrum-heart-ripple", "lightingSpeed": speed,
            })
            return make_sampler(params, "per-key", 0, [(*key, age, i) for i in strokes],
                                layout="trimode_75", wired=True)

        self.assertEqual(max(frame(0)(*h)), 255)
        hold = frame(0.39)
        self.assertGreater(min(max(hold(*v)), max(hold(*m))), 210)
        self.assertGreater(max(hold(*space)), 100)
        self.assertLess(max(hold(*h)), 10)
        self.assertEqual(hold(*v), frame(1.56, speed=0.25)(*v))
        self.assertEqual(hold(*v), frame(0.13, speed=3)(*v))
        self.assertTrue(all(frame(0.845)(*point) == (0, 0, 0) for point in points.values()))
        blend = frame(0.39, strokes=(0, 1))(*v)
        self.assertEqual(blend, frame(0.39, strokes=(1, 0))(*v))
        self.assertNotIn(blend, (hold(*v), frame(0.39, strokes=(1,))(*v)))
        self.assertEqual(len({frame(0, strokes=(i,))(*h) for i in range(12)}), 12)
        for usage in (41, 79):  # Esc and right arrow
            edge = points[usage]
            self.assertEqual(max(frame(0, key=edge)(*edge)), 255)
            shifted = frame(0.39, key=edge)
            self.assertGreater(sum(max(shifted(*p)) > 100 for p in points.values()), 12)

    def test_heart_transport_selection_and_slow_pulse_lifetime(self):
        for transport in ("wired", "2.4g", "bluetooth", None):
            for age in (0.39, 1.56):
                with self.subTest(transport=transport, age=age):
                    ctrl = bridge.AuraSyncBridgeController()
                    ctrl.kb = bridge.TriMode75Keyboard()
                    ctrl.kb.transport = transport
                    ctrl.params = bridge._sanitize_params("keybloom", {
                        "lightingPreset": "spectrum-heart-ripple", "lightingSpeed": 0.25,
                    })
                    ctrl.keybloom_pulses.append((0.4, 0.6, 10 - age, 0))
                    stop = threading.Event()
                    ctrl._lighting_target_changed = Mock(return_value=False)
                    ctrl._emit_spatial = Mock(side_effect=lambda *args, **kwargs: stop.set())
                    ctrl.custom_wake.wait = Mock()
                    with patch.object(bridge.time, "monotonic", return_value=10):
                        ctrl._loop_keybloom_lighting(ctrl.kb, 0, stop)
                    actual = ctrl._emit_spatial.call_args.args[1]
                    pulses = [(0.4, 0.6, age, 0)] if age < PRESETS["spectrum-heart-ripple"]["heartDuration"] / 0.25 or transport == "wired" else []
                    expected = make_sampler(ctrl.params, "per-key", 0, pulses,
                                            layout="trimode_75", wired=transport == "wired")
                    for r, c in bridge.SWARM_KEY_GRID.values():
                        self.assertEqual(actual(r, c), expected(c / 15, r / 5))

    def test_kreo_heart_uses_staggered_physical_centers(self):
        from keybloom_lighting import KEY_CENTERS

        params = bridge._sanitize_params("keybloom", {"lightingPreset": "spectrum-heart-ripple"})
        render = make_sampler(params, "per-key", 0, [(5 / 15, 2 / 5, 0.42 * 1.55, 0)], layout="trimode_75")
        centers = KEY_CENTERS["trimode_75"]
        center_x = centers[(2, 5)][0]
        for row in range(5):
            weights = [(x, render(c / 15, row / 5)[2]) for (r, c), (x, _) in centers.items() if r == row]
            centroid = sum(x * power for x, power in weights) / sum(power for _, power in weights)
            self.assertLess(abs(centroid - center_x), 0.2, (row, centroid))
        self.assertEqual(render(5 / 15, 2 / 5), (0, 0, 0))

    def test_color_sparks_preserves_stroke_colors_and_stays_local(self):
        ctrl = bridge.AuraSyncBridgeController()
        ctrl.mode = "keybloom"
        ctrl.params = bridge._sanitize_params("keybloom", {"lightingPreset": "color-sparks"})
        ctrl.keybloom_pulse(0.4, 0.6)
        ctrl.keybloom_pulse(0.4, 0.6)
        ctrl.keybloom_pulse(0.4, 0.6, 6)
        self.assertEqual([pulse[3] for pulse in ctrl.keybloom_pulses], [0, 1, 6])
        with self.assertRaisesRegex(ValueError, "stroke color"):
            ctrl.keybloom_pulse(0.4, 0.6, 12)

        def render(age, stroke=0, output="per-key"):
            return make_sampler(ctrl.params, output, 0, [(0.4, 0.6, age, stroke)])

        self.assertEqual(len({render(0, stroke)(0.4, 0.6) for stroke in range(12)}), 12)
        self.assertNotEqual(render(0)(0.4, 0.6), (0, 0, 0))
        self.assertEqual(render(0)(0.4, 0.4), (0, 0, 0))
        self.assertNotEqual(render(0.2)(0.4, 0.4), (0, 0, 0))
        self.assertEqual(render(0.2)(0.8, 0.4), (0, 0, 0))
        self.assertEqual(render(1)(0.4, 0.6), (0, 0, 0))
        self.assertEqual(render(0, 6, "zones")(0.375, 0.5), render(0, 6)(0.4, 0.6))
        self.assertEqual(render(0, 6, "zones")(0.125, 0.5), (0, 0, 0))
        self.assertEqual(render(0, output="white")(0.5, 0.5), (255, 255, 255))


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
