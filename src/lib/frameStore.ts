import type { KeyColorMap } from "@/lib/keyboard";

export type FrameListener = (frame: KeyColorMap) => void;
export type FrameStore = {
  get: () => KeyColorMap;
  set: (frame: KeyColorMap) => void;
  /** Calls `listener` for every later frame; returns the unsubscribe function. */
  subscribe: (listener: FrameListener) => () => void;
};

/**
 * Holds the current lighting frame outside React state, so the animation loop
 * can publish 30–60 frames a second without re-rendering the studio.
 */
export function createFrameStore(initial: KeyColorMap): FrameStore {
  let current = initial;
  const listeners = new Set<FrameListener>();
  return {
    get: () => current,
    set(frame) {
      current = frame;
      for (const listener of listeners) listener(frame);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
