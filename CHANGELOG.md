# Changelog

## v1.0.0 — AuraSync Hub Public Release

### Highlights
- **Unified AuraSync Hub Package**: Single repository containing the React/TanStack Start web studio, local Python USB HID bridge (`bridge/`), portable setup scripts, GitHub Actions CI, and unit test suites.
- **Hidden Background Bridge + Web Controller**: Silent Windows launchers (`Launch_AuraSync_Hub.vbs`, `scripts/Start_AuraSync_Bridge_Silent.vbs`) plus an in-app **Web Controller** drawer to start/reconnect, monitor telemetry (`connected`, `workerAlive`, `writeSuccessCount`, `writeErrorCount`, `lastError`), view live logs, pause/resume sync, apply frames, or reset hardware (`POST /api/reset`).
- **Hue-Preserving Color Calibration**: Interactive RGB white-balance wheel, per-channel `R/G/B` gain sliders (`0.25–1.00`), Contrast Gamma, Saturation, presets including **Deep Purple & Blue**, and live single-color / all-colors spectrum test swatches across both external keyboards and Lenovo LOQ.
- **Universal Multi-Keyboard & Laptop Backlight Support**: Data-driven profiles for 60%, 65%, 75% Tri-Mode (`0x258A:0x010C`), TKL 80%, 96%, 98% EVision (`0x320F:0x5055`), 100%, Split Ergonomic, Custom JSON layouts, Lenovo LOQ 4-Zone RGB (`0x048D:0xC993`), and White-Backlit laptop auto-detection + manual override.
