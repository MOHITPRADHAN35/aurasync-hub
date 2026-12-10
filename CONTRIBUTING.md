# Contributing to AuraSync Hub

Thanks for helping make AuraSync Hub better across more mechanical keyboards and laptops!

## Local Development Setup

```bash
pip install -r requirements.txt
npm ci
```

Run tests before opening a pull request:

```bash
npx tsc --noEmit
npm test
npm run test:python
npm run build
```

## Adding a Keyboard Profile or Driver

1. Define physical geometry (`x`, `y`, `width`, `height`, `row`, `col`, `ledIndex`, `hidUsage`, `zoneIndex`) in `src/lib/keyboardLayout.ts`.
2. Add the VID/PID matcher and report encoder in `src/lib/hardwareAdapters.ts` (for WebHID) and/or a backend driver inside `bridge/` wired into `bridge/aurasync_bridge_server.py`.
3. Add a layout verification case in `src/test/keyboard-layout.test.ts` and driver/calibration test coverage in `tests/` so CI checks every key and bounds constraint.
