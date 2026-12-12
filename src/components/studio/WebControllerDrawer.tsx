import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Send,
  Terminal,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { resetKeyboardBridge } from "@/lib/hardwareBridge";
import type { KeyboardController } from "./KeyboardPreview";

export function WebControllerDrawer({
  controller: c,
  open,
  onOpenChange,
}: {
  controller: KeyboardController;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [actionStatus, setActionStatus] = useState("");
  const bs = c.bridgeStatus;

  async function handleStartReconnect() {
    const res = await c.startOrReconnectBridge();
    setActionStatus(res.message);
  }

  async function handleRefresh() {
    const st = await c.refreshBridgeStatus();
    setActionStatus(
      st.reachable
        ? `Status refreshed (${st.deviceModel ?? "No device"}, writes: ${st.writeSuccessCount ?? 0})`
        : st.error ?? "Bridge offline"
    );
  }

  async function handleResetHardware() {
    if (c.live) {
      await c.reset();
    } else {
      await c.reset();
      if (bs.reachable) {
        const res = await resetKeyboardBridge(c.bridgeUrl);
        c.pushLog(
          res.ok ? "ack" : "error",
          "Controller",
          res.ok ? "Hardware reset sent via POST /api/reset" : `Reset failed: ${res.error}`
        );
        await c.refreshBridgeStatus();
      }
    }
    setActionStatus(bs.reachable ? "Hardware reset requested (POST /api/reset)" : "Local state reset");
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <img
              src="/aurasync-icon.png"
              alt=""
              className="size-6 rounded-md border border-border object-contain"
            />
            AuraSync Hub Web Controller
          </SheetTitle>
          <SheetDescription>
            Monitor and control the background HID bridge ({c.bridgeUrl}) without opening a CMD
            window.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 text-xs">
          {/* Reachability & Worker Telemetry */}
          <div className="rounded-xl border border-border bg-card p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono text-[11px]">
                {bs.reachable ? (
                  <CheckCircle2 className="size-4 text-primary" />
                ) : (
                  <WifiOff className="size-4 text-muted-foreground" />
                )}
                <span>{c.bridgeUrl}</span>
              </div>
              <span
                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                  bs.reachable
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                {bs.reachable ? "ONLINE" : "OFFLINE"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 font-mono text-[11px] sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                <div className="text-[9px] text-muted-foreground">CONNECTED</div>
                <div className="font-semibold text-foreground">
                  {bs.connected ? "YES" : "NO"}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                <div className="text-[9px] text-muted-foreground">WORKER</div>
                <div className="font-semibold text-foreground">
                  {bs.reachable ? (bs.workerAlive === false ? "STOPPED" : "ALIVE") : "OFFLINE"}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                <div className="text-[9px] text-muted-foreground">WRITE OK</div>
                <div className="font-semibold text-primary">{bs.writeSuccessCount ?? 0}</div>
              </div>
              <div className="rounded-lg border border-border bg-background px-2.5 py-1.5">
                <div className="text-[9px] text-muted-foreground">WRITE ERR</div>
                <div className="font-semibold text-foreground">{bs.writeErrorCount ?? 0}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
              <span>
                Device: {bs.deviceModel ?? "none"} · Mode: {bs.activeMode ?? "off"}
              </span>
              <span>Transport: {bs.transport ?? "offline"}</span>
            </div>

            {bs.lastError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span className="break-all">{bs.lastError}</span>
              </div>
            )}
          </div>

          {/* One-Click Bridge & Hardware Actions */}
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              className="gap-1.5 text-xs"
              disabled={c.startingBridge}
              onClick={() => void handleStartReconnect()}
            >
              <Power className="size-3.5" />
              {c.startingBridge ? "Starting..." : "Start / Reconnect Bridge"}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              onClick={() => void handleRefresh()}
            >
              <RefreshCw className="size-3.5" />
              Refresh Status
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              onClick={() => c.setPaused(!c.paused)}
            >
              {c.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
              {c.paused ? "Resume Sync" : "Pause Sync"}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              aria-busy={c.sending}
              onClick={() => void c.apply()}
            >
              <Send className="size-3.5" />
              Apply to Hardware
            </Button>

            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="col-span-2 gap-1.5 text-xs"
              onClick={() => void handleResetHardware()}
            >
              <RotateCcw className="size-3.5" />
              Reset Hardware
            </Button>
          </div>

          {actionStatus && (
            <p role="status" className="font-mono text-[11px] text-primary">
              {actionStatus}
            </p>
          )}

          {/* Silent Runner Hint */}
          <div className="rounded-xl border border-border bg-card p-3 text-[11px] text-muted-foreground space-y-1">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Terminal className="size-3.5 text-primary" />
              Silent Background Runner (No CMD Window)
            </div>
            <p>
              To start the bridge manually without a console popup, double-click{" "}
              <code className="rounded bg-background px-1 py-0.5 font-mono text-[10px] text-foreground">
                Start_AuraSync_Bridge_Silent.vbs
              </code>{" "}
              or{" "}
              <code className="rounded bg-background px-1 py-0.5 font-mono text-[10px] text-foreground">
                Launch_AuraSync_Hub.vbs
              </code>{" "}
              (runs hidden via <code className="font-mono text-[10px]">pythonw.exe</code>).
            </p>
          </div>

          {/* Live Log Feed */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-foreground">Live Controller Log</span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {c.logs.length} event(s)
              </span>
            </div>
            <div className="max-h-56 overflow-y-auto rounded-xl border border-border bg-background p-2.5 font-mono text-[10px] space-y-1">
              {c.logs.length === 0 ? (
                <div className="py-4 text-center text-muted-foreground">
                  No bridge telemetry events yet.
                </div>
              ) : (
                c.logs.map((entry) => (
                  <div key={entry.id} className="flex items-start gap-2 leading-relaxed">
                    <span className="shrink-0 text-muted-foreground">{entry.time}</span>
                    <span
                      className={`shrink-0 uppercase ${
                        entry.level === "ack"
                          ? "text-primary"
                          : entry.level === "error"
                            ? "text-destructive"
                            : entry.level === "warn"
                              ? "text-warning"
                              : "text-muted-foreground"
                      }`}
                    >
                      [{entry.source}]
                    </span>
                    <span className="break-all text-foreground">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
