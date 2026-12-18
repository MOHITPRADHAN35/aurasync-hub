"""Low-resolution screen analysis shared by the lighting workers."""
import math
import threading
import time

import numpy as np


class Picture:
    def __init__(self, pixels):
        self.pixels = pixels
        red, green, blue = pixels.mean(axis=(0, 1))
        self.luma = float((0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255)

    def grid(self, cols, rows):
        height, width = self.pixels.shape[:2]
        xs = np.arange(cols + 1) * width // cols
        ys = np.arange(rows + 1) * height // rows
        sums = np.add.reduceat(self.pixels, ys[:-1], axis=0, dtype=np.uint32)
        sums = np.add.reduceat(sums, xs[:-1], axis=1, dtype=np.uint32)
        counts = np.diff(ys)[:, None] * np.diff(xs)
        return (sums // counts[:, :, None]).tolist()


def bar_depth(mask):
    # Require a matching pair of bars and enough picture for the largest key grid.
    visible = np.flatnonzero(~mask)
    if not visible.size:
        return 0
    first, last = int(visible[0]), len(mask) - 1 - int(visible[-1])
    if abs(first - last) > 2 or max(first, last) > len(mask) // 3:
        return 0
    return min(first, last)


class MovieCapture:
    """Share the analysis, while keeping GDI handles on their owning threads."""

    def __init__(self):
        self.lock = threading.Lock()
        self.picture = None
        self.context = None
        self.last_capture = -math.inf
        self.bars = (0, 0)
        self.pending = None

    def sample(self, context, capture):
        with self.lock:
            now = time.monotonic()
            changed = context != self.context or now - self.last_capture > 0.5
            if not changed and now - self.last_capture < 0.045:
                return self.picture
            pixels = capture()
            if changed:
                self.bars = (0, 0)
                self.pending = None
            self.context = context
            self.last_capture = now
            self.picture = self.analyze(pixels, changed)
            return self.picture

    def analyze(self, pixels, changed=False):
        light = pixels.max(axis=2)
        # Keep the previous crop through fades and completely black cuts.
        if np.count_nonzero(light > 24) >= light.size * 0.02:
            dark = light <= 12
            vertical = bar_depth(dark.mean(axis=1) >= 0.96)
            horizontal = bar_depth(dark.mean(axis=0) >= 0.96)
            candidate = (vertical, horizontal)
            if changed or candidate == self.pending:
                self.bars = candidate
            self.pending = candidate
        top, left = self.bars
        height, width = pixels.shape[:2]
        return Picture(pixels[top:height - top, left:width - left])


class SceneBrightness:
    def __init__(self):
        self.level = None
        self.last = None

    def update(self, luma, now):
        target = math.sqrt(max(0, min(1, luma)))
        if self.level is None:
            self.level = target
        else:
            elapsed = min(0.2, max(0, now - self.last))
            tau = 0.21 if target > self.level else 0.32
            self.level += (target - self.level) * (1 - math.exp(-elapsed / tau))
        self.last = now
        return self.level


MOVIE_CAPTURE = MovieCapture()
