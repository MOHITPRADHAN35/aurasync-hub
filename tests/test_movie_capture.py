import threading
import unittest
from unittest.mock import Mock, patch

import numpy as np
from test_bridge import aurasync_bridge_server as bridge
from movie_capture import MovieCapture, SceneBrightness


class MovieTests(unittest.TestCase):
    def test_black_bars_and_resolution_changes(self):
        capture = MovieCapture()
        for top, left in [(7, 0), (0, 14), (5, 9), (0, 0)]:
            frame = np.zeros((54, 96, 3), dtype=np.uint8)
            frame[top:54-top, left:96-left] = (200, 100, 50)
            picture = capture.analyze(frame, changed=True)
            self.assertEqual(capture.bars, (top, left))
            for cols in (16, 21):
                self.assertTrue(np.all(np.array(picture.grid(cols, 6)) == [200, 100, 50]))
            self.assertAlmostEqual(picture.luma, (200*.2126 + 100*.7152 + 50*.0722) / 255)
            capture.analyze(np.zeros_like(frame))
            self.assertEqual(capture.bars, (top, left))

    def test_reuse_and_fullscreen_transitions(self):
        capture = MovieCapture()
        full = np.full((54, 96, 3), 240, dtype=np.uint8)
        movie = full.copy()
        movie[:6] = movie[-6:] = 0
        grab = Mock(side_effect=[full, movie, full])
        with patch("movie_capture.time.monotonic", return_value=1):
            for fullscreen, bars in [(False, 0), (True, 6), (False, 0)]:
                context = (1920, 1080, 5, fullscreen)
                frame = capture.sample(context, grab)
                self.assertIs(frame, capture.sample(context, grab))
                self.assertEqual(capture.bars, (bars, 0))
        self.assertEqual(grab.call_count, 3)

    def test_dark_bright_and_rapid_cuts(self):
        scene = SceneBrightness()
        sequence = [0] * 20 + [1] * 20 + [0, 1] * 20 + [0] * 25
        values = [scene.update(luma, i * 0.065) for i, luma in enumerate(sequence)]
        self.assertGreater(values[39], 0.99)
        self.assertLess(values[-1], 0.01)
        self.assertLess(max(abs(a-b) for a, b in zip(values, values[1:])), 0.28)
        self.assertLess(max(values[60:80]) - min(values[60:80]), 0.15)

    def test_static_movie_skips_duplicate_outputs_and_preserves_master(self):
        for mode in ("21_columns", "2d_grid", "5_zones", "7_zones"):
            ctrl = bridge.AuraSyncBridgeController()
            ctrl.brightness = 80
            ctrl.params = bridge._sanitize_params("keybloom", {
                "zoneMode": mode, "brightnessSync": True, "brightnessIntensity": 100,
            })
            ctrl._lighting_target_changed = Mock(return_value=False)
            ctrl._emit_spatial = Mock(return_value=True)
            sampler = Mock(scene_luma=0.25)
            sampler.capture_grid.return_value = [[(128, 128, 128)] * 16 for _ in range(6)]
            stop = threading.Event()
            def tick(_):
                if sampler.capture_grid.call_count == 6:
                    stop.set()
            stop.wait = tick
            ctrl._loop_keybloom(Mock(transport="wired"), sampler, 16, 0, stop)
            ctrl._emit_spatial.assert_called_once()
            self.assertEqual(ctrl._emit_spatial.call_args.args[3], 40)
            self.assertEqual(ctrl.brightness, 80)
