<p align="center">
  <img src="public/aurasync-logo.png" alt="AuraSync Hub" width="280" />
</p>

# AuraSync Hub

> Universal per-key RGB & laptop backlight studio — real-time screen ambilight, KeyBloom HSV bloom, audio spectrum visualizer, LED text banner, per-key painter, dual-sync, and hue-preserving RGB color calibration.

![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011%20%7C%20WebHID-0ea5e9)
![Frontend](https://img.shields.io/badge/frontend-React%2019%20%2B%20TanStack%20Start-6366f1)
![Bridge](https://img.shields.io/badge/bridge-Python%203.10%2B%20HID-22c55e)
![License](https://img.shields.io/badge/license-MIT-slate)

---

## Features

- **5 Live Lighting Engines**
  - **KeyBloom Sync** adds 28 effects alongside HSV screen mirroring, including Raindrops, Retro Snake, Neon Stream, and Reaction. Choose a preset in **KeyBloom → Lighting effect**, then select **Apply to Hardware**. Choose **Sync all**, **Laptop only**, or **External only** under **Target keyboard**. AuraSync identifies supported keyboards and shows the detected layout and lighting capability. **External only** waits for an external keyboard and leaves the laptop alone. Each device gets per-key, four-zone, or brightness-only output according to its driver. Reactive presets respond to keys pressed while AuraSync has focus and to clicks on the keyboard preview.
  - **Screen Ambilight:** Low-overhead spatial monitor mirroring + system audio beat brightness pump.
  - **Audio Visualizer:** Real-time FFT beat bars, center V-beat, and pulse-all effects across custom palettes.
  - **Text Banner:** Giant per-letter & scrolling LED ticker across key matrices.
  - **Custom Per-Key Painter:** Interactive drag-to-paint, multi-key selection, copy/paste, gradient fill, 4-zone laptop quick-select (`Z1–Z4`), presets, and JSON import/export.
- **Built-in Web Controller (No CMD Window Required)**
  - Start/reconnect the local HID bridge silently via `pythonw.exe` directly from the browser (**Controller** button in header), view live `connected` / `workerAlive` / `writeSuccessCount` / `writeErrorCount` telemetry, inspect live logs, pause/resume sync, apply frames, or reset hardware (`POST /api/reset`).
- **Hue-Preserving Color & White-Balance Calibration**
  - Separate calibration profiles (`bridge/loq_calibration.json` & `bridge/external_calibration.json`), interactive color wheel + per-channel `R/G/B` diode gain sliders, **Deep Purple & Blue** preset, and live hardware test swatches (**White**, **Purple**, **Blue**, **Cyan**, **Green**, **Yellow**, **Orange**, **Red**, **Magenta**, and **All Colors Spectrum**).
- **Multi-Keyboard & Laptop Backlight Auto-Detection**
  - Supports **Dual Sync (`Sync All Connected Keyboards`)** between an external USB/2.4G mechanical keyboard and your laptop keyboard simultaneously.
  - Automatically detects whether a laptop has **4-Zone RGB** or **White Backlit Only** (with manual override in Bridge Settings).
- **Obsidian True Black & Classic Retro Beige Themes**
  - Instant day/night switching with 3D sculpted keycaps and live LED preview synchronization.

---

## Supported Hardware & Layouts

| Hardware / Profile | VID : PID | Transport | Support |
| --- | --- | --- | --- |
| 98% EVision RGB (`evision_98`) | `0x320F:0x5055` | USB HID (EVision V2) | Per-key 106ch RGB + WebHID + Bridge |
| 75% Kreo Swarm (`trimode_75`) | `258A:010C` / `3554:FA09` / `3554:FA07` | USB-C / 2.4 GHz / Bluetooth | Per-key lighting over USB-C or an active 2.4 GHz link. Bluetooth supports detection only in AuraSync. |
| Lenovo Legion Spectrum | 0x048D:0xC197 | Internal HID (ITE 8258) | Per-key KeyBloom effects using the firmware-reported matrix. [Spectrum protocol reference](https://github.com/BartoszCichecki/LenovoLegionToolkit/blob/master/LenovoLegionToolkit.Lib/Native.cs) |
| Lenovo LOQ / Legion 4-Zone (`lenovo_loq`) | `0x048D:0xC993` | Internal HID (ITE 8295) | 4-Zone RGB + White-Backlit fallback |
| White-Backlit Laptops | ACPI / EnergyDrv | Internal | Auto-detected luminance mapping |
| Universal Form Factors | WebHID / JSON | Configurable | `60%`, `65%`, `80% TKL`, `96%`, `100%`, `Split`, `Custom` |

---

## Quick Start (For Friends & New Installs)

### Prerequisites
- **Windows 10 / 11** (for native screen capture, audio loopback FFT, and ITE/USB HID bridge)
- **Python 3.10+** ([python.org](https://www.python.org/downloads/) — check *"Add Python to PATH"*)
- **Node.js 22+ LTS** ([nodejs.org](https://nodejs.org/))

### 1. Download / Clone
```bash
git clone https://github.com/MOHITPRADHAN35/aurasync-hub.git
cd aurasync-hub
```
*(Or click **Code → Download ZIP** on GitHub and extract anywhere.)*

### 2. One-Click Setup (First Time Only)
Double-click **`Setup_AuraSync_Hub.bat`** (or run manually):
```bash
pip install -r requirements.txt
npm ci
```

### 3. Launch Silently (No CMD Window)
Double-click **`Launch_AuraSync_Hub.vbs`** in the repository root.
- Starts `bridge/aurasync_bridge_server.py` invisibly (`pythonw.exe` on `http://127.0.0.1:8765`)
- Starts the AuraSync Hub UI (`http://127.0.0.1:5179`)
- Opens AuraSync Hub in your browser

To launch manually in a terminal instead:
```bash
npm run bridge   # terminal 1: starts http://127.0.0.1:8765
npm run dev      # terminal 2: starts http://127.0.0.1:5179
```

---

## Repository Structure

```text
aurasync-hub/
├── Launch_AuraSync_Hub.vbs        # Zero-CMD silent launcher (starts bridge + UI + browser)
├── Setup_AuraSync_Hub.bat         # First-time installer for Python & Node dependencies
├── requirements.txt               # Python dependencies (hidapi, numpy, SoundCard)
├── package.json                   # Frontend & test scripts
├── bridge/                        # Python HID bridge server & hardware drivers
│   ├── aurasync_bridge_server.py  # HTTP loopback server (127.0.0.1:8765) & dual-sync worker
│   ├── screen_sync.py             # EVision 98 driver, spatial screen capture & audio beat tracker
│   ├── trimode_matrix.py          # 75% per-key matrix USB/wireless driver
│   ├── lenovo_loq_rgb.py          # ITE 8295 4-Zone RGB, laptop capability detect & color calibration
│   ├── keybloom_engine.py         # KeyBloom HSV bloom helpers
│   ├── audio_visualizer.py        # FFT spectrum bar & pulse engine
│   └── text_banner.py             # Bitmap banner glyphs
├── scripts/                       # Portable silent launch & stop helpers
├── src/                           # React 19 + TanStack Start frontend UI & adapters
├── tests/                         # Python unittest suite for calibration & bridge safety
└── .github/workflows/ci.yml       # Automated TypeScript, Vitest, Vite build & Python CI
```

---

## Development & Verification

```bash
npx tsc --noEmit      # TypeScript strict check
npm test              # Vitest UI, security, layout & hardware tests
npm run test:python   # Python calibration & bridge unit tests
npm run build         # Production client + SSR build
```

---

## Troubleshooting

- **Bridge shows `OFFLINE` in the Web UI:** Open **Controller** in the top bar and click **Start / Reconnect Bridge**, or double-click `scripts/Start_AuraSync_Bridge_Silent.vbs`.
- **Keyboard stays in vendor software mode:** Close conflicting vendor RGB software running in the system tray so AuraSync Hub can claim the vendor HID interface exclusively.
- **Laptop shows White Backlit instead of 4-Zone RGB:** Open **Bridge → Laptop Backlight Capability** and click **Force RGB** if your laptop exposes an ITE RGB interface, or keep **Auto-Detect** for monochrome backlights.
- **Stop background services:** Run `powershell -ExecutionPolicy Bypass -File scripts/Stop_AuraSync_Hub.ps1`.
