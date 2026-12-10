# Security Model & Policy

## Local Bridge Isolation
- `bridge/aurasync_bridge_server.py` binds exclusively to loopback (`127.0.0.1:8765`), never `0.0.0.0`.
- Requests undergo strict `Host`, `Sec-Fetch-Site`, and `Origin` allowlist checks (`127.0.0.1` / `localhost` loopback origins only).
- Request bodies are size-capped (`64 KB`) and strictly typed/clamped before touching USB HID handles.
- Frontend bridge URL inputs validate `http://127.0.0.1:<1024-65535>` / `http://localhost:<1024-65535>` without embedded credentials (`isValidLocalBridgeUrl` in `src/lib/hardwareBridge.ts`).
- Hardware write status never reports `"confirmed"` unless either the HID driver confirms ACK (`hardwareConfirmed === true`) or WebHID `sendReport` resolves cleanly.

## Reporting Issues
If you discover a security or protocol safety issue, please open a private security advisory or minimal reproduction report on GitHub before publishing exploits.
