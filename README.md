<p align="center">
  <img src="public/aurasync-logo.png" alt="AuraSync Hub" width="260" />
</p>

# AuraSync Hub

**Your screen changes. Your keys change with it.**

AuraSync Hub is an open-source RGB keyboard studio for Windows. Mirror your screen across the keys, turn audio into lighting, or choose from 34 KeyBloom effects. Control a laptop and an external keyboard together or independently from one web interface.

[Get started](#quick-start) · [Check hardware support](#supported-hardware) · [Troubleshoot](#troubleshooting)

## Why AuraSync?

AuraSync talks directly to supported keyboard controllers through its own local HID bridge. It runs independently of OpenRGB, so if your keyboard is missing from OpenRGB’s device list, check the table below for AuraSync support. Hardware control depends on the keyboard’s controller and connection mode.

- **Real-time screen sync** maps colors from your display across the keyboard. Screen Ambilight also supports an audio-driven brightness response.
- **34 KeyBloom effects** include Plasma Blades, Plasma X Scan, Solar Orbit, Meteor Shower, Color Sparks, and Heart Ripple. On per-key RGB keyboards, Heart Ripple starts as an expanding ring and opens into a hollow heart. With the Windows bridge connected, reactive effects follow physical keypresses across apps. You can also click keys in the preview.
- **Automatic detection** identifies supported hardware and adapts output to per-key RGB, four-zone RGB, or brightness-only backlighting. Choose **Sync all**, **Laptop only**, or **External only**.
- **Lighting tools** include an audio visualizer, scrolling LED text, a per-key painter with JSON import and export, and separate color calibration for supported laptop and external RGB hardware.

## Supported hardware

| Device | Connection | AuraSync control |
| --- | --- | --- |
| **Kreo Swarm 75%** | USB-C or its paired 2.4 GHz receiver | Per-key RGB using the 80-key layout. Bluetooth is detected for device identification. Use USB-C or 2.4 GHz for lighting. |
| **98% EVision RGB** | USB HID (`320F:5055`) | Per-key RGB with 106 mapped channels. |
| **Lenovo LOQ / Legion with ITE 8295** | Internal HID (`048D:C993`) | Four-zone RGB on models with that controller. |
| **Lenovo Legion Spectrum with ITE 8258** | Internal HID (`048D:C197`) | Per-key KeyBloom effects using the firmware-reported matrix. See the [Spectrum protocol reference](https://github.com/BartoszCichecki/LenovoLegionToolkit/blob/master/LenovoLegionToolkit.Lib/Native.cs). |
| **Supported Lenovo white-backlit laptops** | Internal ACPI / EnergyDrv | Brightness-only output. |

Match the controller as well as the model name. Keyboard layouts such as 60%, 65%, TKL, full-size, and custom JSON are available in the studio. Hardware output requires a supported HID protocol.

## Quick start

You’ll need **Windows 10 or 11**, [Python 3.10+](https://www.python.org/downloads/) with Python on your PATH, and [Node.js 22.12+](https://nodejs.org/).

1. Clone the repository or choose **Code → Download ZIP** on GitHub and extract it.
2. Run [`Setup_AuraSync_Hub.bat`](Setup_AuraSync_Hub.bat) once to install the Python and Node.js dependencies.
3. Double-click [`Launch_AuraSync_Hub.vbs`](Launch_AuraSync_Hub.vbs). It opens AuraSync at `http://127.0.0.1:5179` once the bridge and web app are ready. If Windows blocks the launcher script, use the terminal steps below.
4. Choose a **Target keyboard**. KeyBloom starts with **Rainbow** and live sync enabled. Pick another entry under **Lighting effect**, or select **Screen Sync** to mirror your display. Use **Apply to Hardware** to send the selected effect immediately.

### Run from a terminal

Open PowerShell in the extracted or cloned AuraSync folder.

```powershell
python -m pip install -r requirements.txt
npm.cmd ci
npm.cmd run bridge
```

In a second terminal opened in the same folder, run `npm.cmd run dev -- --strictPort`, then open [AuraSync](http://127.0.0.1:5179/). The web app uses port `5179` and the HID bridge listens on `127.0.0.1:8765`. Use `npm.cmd` in Windows PowerShell so the commands also work where `npm.ps1` is blocked.

## Troubleshooting

| What you see | What to check |
| --- | --- |
| **Bridge offline** | Open **Controller → Start / Reconnect Bridge**, or run [`Start_AuraSync_Bridge_Silent.vbs`](scripts/Start_AuraSync_Bridge_Silent.vbs). |
| **The launcher reports an occupied port** | Close the other program using port `5179` or `8765`, then try again. |
| **The launcher reports a startup error** | Check the log path in the message under `%LOCALAPPDATA%\AuraSync\Logs`, or use the terminal steps above to see the error directly. |
| **Kreo light controls unavailable over Bluetooth** | Use the paired **2.4 GHz receiver** or connect over **USB-C** and select the matching mode on the keyboard. |
| **A detected keyboard keeps its onboard effect** | Close other RGB utilities that may be using the same controller. Check **Target keyboard**, then click **Apply to Hardware**. |
| **The laptop shows white backlight only** | Check **Bridge → Laptop Backlight Capability**. Leave **Auto-Detect** enabled unless your laptop has a supported RGB controller. |

To stop the local services, run [`scripts/Stop_AuraSync_Hub.ps1`](scripts/Stop_AuraSync_Hub.ps1).

## Development

The React and TanStack Start frontend lives in [`src/`](src/). See the [bridge documentation](bridge/README.md) for the Python HID drivers.

```powershell
npx.cmd tsc --noEmit
npm.cmd test
npm.cmd run test:python
npm.cmd run build
```

AuraSync Hub is available under the [MIT License](LICENSE). See [Contributing](CONTRIBUTING.md) to get involved.
