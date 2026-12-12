"""Renderer shared conceptually with the browser's keyBloomLighting.ts."""
import colorsys
import json
import math
from pathlib import Path

with Path(__file__).with_name("keybloom_presets.json").open(encoding="utf-8-sig") as source:
    PRESETS = {item["id"]: item for item in json.load(source)}

BLACK = (0, 0, 0)


def clamp(value):
    return max(0.0, min(1.0, value))


def fract(value):
    return value - math.floor(value)


def wave(value):
    return (1 + math.sin(value * math.tau)) / 2


def noise(x, y, salt):
    return fract(math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453)


def rgb(hex_color):
    return tuple(bytes.fromhex(hex_color[1:]))


def sample(pattern, args, t, x, y, pulses, output):
    a, b, c, d = (*args, 0, 0, 0, 0)[:4]
    dx, dy = x - 0.5, y - 0.5
    if pattern == "solid":
        return 0, 1
    if pattern == "breath":
        return 0, 0.04 + 0.96 * wave(t * a) ** b
    if pattern == "heartbeat":
        p = fract(t * a)
        return 0, 0.03 + 0.97 * max(0, 1 - abs(p - 0.19) * 11, 0.62 - abs(p - 0.40) * 7)
    if pattern == "flow":
        return x * a + y * b + t * c, 1
    if pattern == "wheel":
        return math.atan2(dy, dx) / math.tau + t * a, 1
    if pattern == "aurora":
        tone = 0.49 + 0.26 * wave(x * 0.9 + t * a) + 0.15 * wave(y - x - t * a * 0.7)
        return tone, 0.55 + 0.45 * wave(x - y + t * 0.3)
    if pattern == "beam":
        p = fract(a * x + b * y + c * t)
        return p + y * 0.25, 0.06 + 0.94 * clamp(1 - p / d) ** 1.65
    if pattern == "scan":
        return x, 0.05 + 0.95 * clamp(1 - abs(x - wave(t * a)) * b) ** 2
    if pattern == "rings":
        f = math.hypot(dx, dy * c) * a + t * b
        return f + y * 0.2, 0.08 + 0.92 * wave(f) ** 3
    if pattern == "shadow":
        return x + y * 0.35, 1 - 0.95 * wave(x * 1.2 + y * 0.2 - t * a) ** 5
    if pattern == "rain":
        column = math.floor(x * c)
        f = fract(t * (a + noise(column, 1, d) * 0.25) + noise(column, 0, d) - y * 0.72)
        drop = clamp(1 - f / b) ** 2
        return drop * 0.25, 0.04 + 0.96 * drop
    if pattern == "spark":
        offset = noise(math.floor(x * 24), math.floor(y * 8), c)
        sparkle = wave(offset + t * (a + offset * 0.25)) ** b
        return 0.15 + sparkle * 0.17, 0.045 + 0.955 * sparkle
    if pattern == "snake":
        row = min(5, int(y * 6))
        position = (row + (1 - x if row % 2 else x)) / 6
        trail = clamp(1 - fract(t * a - position) * 7)
        return trail * 0.27, 0.025 + trail * 0.975
    if pattern == "checker":
        square = (int(x * 12) + int(y * 7)) / 2
        return fract(square) + wave(t * a) * 0.12, 0.35 + 0.65 * wave(t * a + square)
    if pattern == "terrain":
        f = wave(x * 1.9 + b * y * 0.7 + t * a) * 0.55 + wave(x * 7.1 + y * 2.2 - t * a * 0.7) * 0.45
        return f * 0.5, 0.11 + 0.89 * f
    if pattern == "reaction":
        level = 0.04
        for px, py, age in pulses:
            if not 0 <= age < 1:
                continue
            distance = math.hypot(x - px, (y - py) * 0.55)
            if output == "white":
                spread = 1
            elif output == "zones":
                spread = clamp(1 - abs(x - px) * 3)
            elif a:
                spread = clamp(1 - abs(distance - age * 0.95) * 15)
            else:
                spread = clamp(1 - distance * 24)
            level = max(level, spread * (1 - age) ** 1.3)
        return 0, level
    return 0, 0


def make_sampler(params, output, time_seconds, pulses=()):
    preset = PRESETS[params["lightingPreset"]]
    if output != "per-key":
        preset = PRESETS[preset["zone" if output == "zones" else "white"]]
    pattern = preset["pattern"]
    if pattern in ("off", "screen"):
        return lambda _x, _y: BLACK
    primary = rgb(params["lightingColor1"])
    secondary = rgb(params["lightingColor2"])
    t = time_seconds * params["lightingSpeed"]
    args = preset.get("motion", ())
    palette = preset["palette"]

    def render(x, y):
        tone, level = sample(pattern, args, t, x, y, pulses, output)
        if output == "white":
            return (round(255 * level),) * 3
        if palette == "rainbow":
            return tuple(round(channel * 255 * level) for channel in colorsys.hsv_to_rgb(fract(tone), 1, 1))
        if palette == "blend":
            blend = wave(tone - 0.25)
            return tuple(round((lo + (hi - lo) * blend) * level) for lo, hi in zip(primary, secondary))
        return tuple(round(channel * level) for channel in primary)

    return render
