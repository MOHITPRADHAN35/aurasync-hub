# AuraSync Hub — Local USB HID Bridge Engine

Background USB HID & ITE 4-Zone laptop backlight bridge for **AuraSync Hub** (`http://127.0.0.1:8765`).

## Active Modules
- `aurasync_bridge_server.py` — HTTP bridge server, device manager, dual-sync scheduler, calibration API
- `screen_sync.py` — EVision 98 HID driver, spatial screen sampler, audio beat tracker
- `trimode_matrix.py` — Kreo Swarm detection and USB-C / 2.4 GHz per-key lighting
- `lenovo_loq_rgb.py` — Lenovo LOQ / Legion 4-Zone RGB (`0x048D:0xC993`) & white backlight capability detector
- `keybloom_engine.py` — KeyBloom HSV ambient interpolation helpers
- `audio_visualizer.py` — Audio FFT beat onset & bar color engine
- `text_banner.py` — Bitmap marquee font glyphs

## Silent Background Start
Run `start_aurasync_bridge_silent.vbs` (or click **Start / Reconnect Bridge** inside AuraSync Hub's Web Controller) to run `aurasync_bridge_server.py` invisibly with zero CMD console popups.
