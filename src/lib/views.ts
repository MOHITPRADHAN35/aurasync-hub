import type { Mode } from "./effects";

/** Names used in shareable links (`/?view=<name>`). */
export type ViewName = "keybloom" | "ambilight" | "visualizer" | "banner" | "custom";

const VIEW_TO_MODE: Record<ViewName, Mode> = {
  keybloom: "keybloom",
  ambilight: "ambilight",
  visualizer: "audio",
  banner: "text",
  custom: "custom",
};

const ALIASES: Record<string, ViewName> = { audio: "visualizer", text: "banner" };

/** Reads a raw `view` value from the address bar; unknown names give undefined. */
export function parseView(raw: unknown): ViewName | undefined {
  if (typeof raw !== "string") return undefined;
  const name = raw.trim().toLowerCase();
  if (Object.hasOwn(VIEW_TO_MODE, name)) return name as ViewName;
  return Object.hasOwn(ALIASES, name) ? ALIASES[name] : undefined;
}

export function modeForView(view: ViewName): Mode {
  return VIEW_TO_MODE[view];
}

export function viewForMode(mode: Mode): ViewName {
  const match = (Object.keys(VIEW_TO_MODE) as ViewName[]).find((v) => VIEW_TO_MODE[v] === mode);
  return match ?? "keybloom";
}
