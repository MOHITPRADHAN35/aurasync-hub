import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";

function aurasyncBridgeControllerPlugin(): Plugin {
  const attachMiddleware = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use(
      "/__aurasync/start-bridge",
      async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (req.method !== "POST") {
          next();
          return;
        }
        const remote = req.socket?.remoteAddress ?? "";
        const isLoopback =
          remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1" || remote === "";
        const secSite = String(req.headers["sec-fetch-site"] ?? "").toLowerCase();
        if (!isLoopback || secSite === "cross-site") {
          res.statusCode = 403;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ ok: false, error: "Forbidden origin" }));
          return;
        }

        const sendJson = (code: number, body: Record<string, unknown>) => {
          res.statusCode = code;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        };

        const checkBridgeUp = async (): Promise<boolean> => {
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 500);
            try {
              const r = await fetch("http://127.0.0.1:8765/api/status", { signal: ctrl.signal });
              if (!r.ok) return false;
              const status = await r.json();
              return status?.keybloomProtocol === 1 && Array.isArray(status.availableDevices);
            } finally {
              clearTimeout(timer);
            }
          } catch {
            return false;
          }
        };

        if (await checkBridgeUp()) {
          sendJson(200, { ok: true, alreadyRunning: true });
          return;
        }

        const inRepoBridgeDir = path.resolve(process.cwd(), "bridge");
        const siblingBridgeDir = path.resolve(process.cwd(), "../screen_sync");
        const bridgeDir = fs.existsSync(path.join(inRepoBridgeDir, "aurasync_bridge_server.py"))
          ? inRepoBridgeDir
          : siblingBridgeDir;
        const scriptPath = path.join(bridgeDir, "aurasync_bridge_server.py");
        if (!fs.existsSync(scriptPath)) {
          sendJson(404, {
            ok: false,
            error: "Bridge script not found at bridge/aurasync_bridge_server.py",
          });
          return;
        }

        const spawnDetached = (cmd: string, args: string[]) =>
          new Promise<ReturnType<typeof spawn>>((resolve, reject) => {
            try {
              const child = spawn(cmd, args, {
                cwd: bridgeDir,
                detached: true,
                stdio: "ignore",
                windowsHide: true,
                shell: false,
              });
              child.once("error", reject);
              child.once("spawn", () => {
                child.unref();
                resolve(child);
              });
            } catch (err) {
              reject(err);
            }
          });

        let bridgeProcess: ReturnType<typeof spawn>;
        try {
          if (process.platform === "win32") {
            try {
              bridgeProcess = await spawnDetached("pythonw.exe", [scriptPath]);
            } catch {
              bridgeProcess = await spawnDetached("python.exe", [scriptPath]);
            }
          } else {
            bridgeProcess = await spawnDetached("python3", [scriptPath]);
          }
        } catch (err) {
          sendJson(500, {
            ok: false,
            error: err instanceof Error ? err.message : "Failed to spawn bridge process",
          });
          return;
        }

        for (let i = 0; i < 12; i++) {
          await new Promise((r) => setTimeout(r, 180));
          if (await checkBridgeUp()) {
            sendJson(200, { ok: true, started: true, hidden: true });
            return;
          }
          if (bridgeProcess.exitCode !== null || bridgeProcess.signalCode !== null) {
            sendJson(503, {
              ok: false,
              error: "The AuraSync bridge exited during startup. Run npm.cmd run bridge to see the error.",
            });
            return;
          }
        }

        sendJson(503, {
          ok: false,
          error: "The AuraSync bridge did not respond. Check port 8765 or run npm.cmd run bridge for details.",
        });
      },
    );
  };

  return {
    name: "aurasync-bridge-controller",
    configureServer: attachMiddleware,
    configurePreviewServer: attachMiddleware,
  };
}

export default defineConfig({
  css: { transformer: "lightningcss" },
  resolve: {
    tsconfigPaths: true,
    alias: { "@": path.resolve(process.cwd(), "src") },
    dedupe: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "@tanstack/react-query",
      "@tanstack/query-core",
    ],
  },
  plugins: [
    tailwindcss(),
    tanstackStart({
      router: { quoteStyle: "double" },
      server: { entry: "server" },
    }),
    nitro({ defaultPreset: "cloudflare-module" }),
    viteReact(),
    aurasyncBridgeControllerPlugin(),
  ],
});
