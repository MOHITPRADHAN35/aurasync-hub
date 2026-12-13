import sys
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bridge"))
from aurasync_bridge_server import KeyboardOutputs


class KeyboardOutputTests(unittest.TestCase):
    def start_patch(self, patcher):
        self.addCleanup(patcher.stop)
        return patcher.start()

    def setUp(self):
        self.outputs = KeyboardOutputs()
        for output in (self.outputs.external, self.outputs.laptop):
            # Keep the real effect state and routing while avoiding physical HID writes.
            self.start_patch(patch.object(output, "_run_loop"))
            self.start_patch(patch.object(output, "_close_kb"))
        self.start_patch(patch(
            "aurasync_bridge_server.pick_active_device",
            return_value=("trimode_75", "usb", 1, 2),
        ))
        self.addCleanup(self.outputs.reset)

    def test_each_target_keeps_its_own_effect(self):
        external, laptop = self.outputs.external, self.outputs.laptop
        self.outputs.set_mode("keybloom", {"lightingPreset": "rainbow-wave"}, preferred_device="external")
        external_worker = external.worker_thread
        self.outputs.set_mode("banner", {}, preferred_device="lenovo_loq")
        self.assertEqual(external.params["lightingPreset"], "rainbow-wave")
        self.assertEqual(laptop.mode, "banner")
        self.assertIs(external.worker_thread, external_worker)
        external._close_kb.assert_not_called()
        self.outputs.set_mode("off", preferred_device="lenovo_loq")
        self.assertEqual(external.mode, "keybloom")
        self.assertEqual(laptop.mode, "off")

    def test_sync_all_updates_both_with_shared_animation_start(self):
        self.outputs.set_mode("keybloom", {"lightingPreset": "rainbow-wave"}, 67, False, "all")
        external, laptop = self.outputs.external, self.outputs.laptop
        self.assertEqual(external.mode, "keybloom")
        self.assertEqual(external.mode, laptop.mode)
        self.assertEqual(external.params, laptop.params)
        self.assertEqual(external.brightness, laptop.brightness)
        self.assertEqual(external.keybloom_started, laptop.keybloom_started)
        self.assertIs(self.outputs.preview_output("lenovo_loq"), laptop)
        self.assertIs(self.outputs.preview_output("external"), external)
        self.assertIs(self.outputs.preview_output("all"), external)

    def test_shared_listener_stays_enabled_until_both_workers_unsubscribe(self):
        background = Mock()
        self.outputs.attach_keyboard_input(background)
        laptop = self.outputs.laptop.keybloom_input
        external = self.outputs.external.keybloom_input
        laptop.set_enabled(True)
        external.set_enabled(True)
        laptop.set_enabled(False)
        background.set_enabled.assert_called_with(True)
        external.set_enabled(False)
        background.set_enabled.assert_called_with(False)
