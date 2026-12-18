"""Renderer shared conceptually with the browser's keyBloomLighting.ts."""
import colorsys
import json
import math
from pathlib import Path

with Path(__file__).with_name("keybloom_presets.json").open(encoding="utf-8-sig") as source:
    PRESETS = {item["id"]: item for item in json.load(source)}

with Path(__file__).with_name("keybloom_key_centers.json").open(encoding="utf-8-sig") as source:
    _KEY_LAYOUTS = json.load(source)

# Each entry contains a physical x/y center and the USB usage for the key.
KEY_CENTERS = {
    model: {(row, int(col)): point[:2] for row, cells in enumerate(rows) for col, point in cells.items()}
    for model, rows in _KEY_LAYOUTS.items()
}
KEY_INPUT_POINTS = {}
for _model, _rows in _KEY_LAYOUTS.items():
    _max_col = max(int(col) for cells in _rows for col in cells)
    _max_row = len(_rows) - 1
    KEY_INPUT_POINTS[_model] = {
        usage: (int(col) / _max_col, row / _max_row)
        for row, cells in enumerate(_rows) for col, (_, _, usage) in cells.items()
        if usage is not None
    }

BLACK = (0, 0, 0)
STROKE_COLORS = 12


def clamp(value):
    return max(0.0, min(1.0, value))


def smoothstep(value):
    x = clamp(value)
    return x * x * (3 - 2 * x)


def fract(value):
    return value - math.floor(value)


def wave(value):
    return (1 + math.sin(value * math.tau)) / 2


def noise(x, y, salt):
    return fract(math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453)


def rgb(hex_color):
    return tuple(bytes.fromhex(hex_color[1:]))


def sample(pattern, args, t, x, y, pulses, output, reaction_floor=0.04):
    a, b, c, d, drift = (*args, 0, 0, 0, 0, 0)[:5]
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
    if pattern == "blades":
        tilt = (y - 0.5) * c
        left = clamp(1 - abs(x + tilt - wave(t * a)) * b)
        right = clamp(1 - abs(x - tilt - wave(t * a + 0.5)) * b)
        return (0 if left >= right else 0.5), 0.035 + 0.965 * max(left, right) ** 1.6
    if pattern == "plasma-x-scan":
        phase = t * a - 0.25
        span = 0.22 if output == "zones" else c
        offset = span / 2 if output == "zones" else (y - 0.5) * span
        width = 4.6 if output == "zones" else b
        center = span / 2 + (1 - span) * wave(phase)
        previous = span / 2 + (1 - span) * wave(phase - 0.065)

        def beam(position):
            return max(
                clamp(1 - abs(position - center) * width) ** 1.15,
                0.34 * clamp(1 - abs(position - previous) * width * 0.56) ** 2,
            )

        blue = beam(x - offset)
        amber = beam(x + offset)
        mix = amber / (blue + amber or 1) * 0.5
        return mix, 0.018 + 0.982 * max(blue, amber)
    if pattern == "orbit":
        angle = t * a * math.tau
        head = math.hypot(dx - 0.34 * math.cos(angle), (dy - 0.36 * math.sin(angle)) * 0.58)
        tail_angle = angle - 0.8
        tail = math.hypot(dx - 0.34 * math.cos(tail_angle), (dy - 0.36 * math.sin(tail_angle)) * 0.58)
        glow = clamp(1 - head * 6) ** 1.6
        trail = 0.55 * clamp(1 - tail * 5) ** 2
        return glow * 0.5, 0.035 + 0.965 * max(glow, trail)
    if pattern == "rain":
        column = math.floor((x + y * drift) * c)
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
        level = reaction_floor
        for px, py, age, *_ in pulses:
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
    if pattern == "color-sparks":
        tone = level = 0
        for index, (px, py, age, *stroke) in enumerate(pulses):
            if not 0 <= age < 1:
                continue
            color_index = stroke[0] if stroke else index
            strength = 0
            if output == "white" or (output == "zones" and min(3, int(x * 4)) == min(3, int(px * 4))):
                strength = clamp(1 - age * 1.9)
            elif output == "per-key":
                distance = math.hypot(x - px, (y - py) * 0.38)
                flash = clamp(1 - distance * 25) * clamp(1 - age * 2.1)
                nearby = clamp(1 - abs(distance - 0.078) * 29)
                twinkle = 0.45 + 0.55 * wave(age * 8 + noise(x, y, color_index))
                scatter = nearby * twinkle * clamp((age - 0.045) * 14) * clamp(1 - age * 1.55)
                strength = max(flash, scatter)
            if strength >= level:
                tone = (color_index * 5 + 11) / STROKE_COLORS
                level = strength
        return tone, level
    return 0, 0


def make_heart_ripple_sampler(contour, pulses, grid_steps, duration):
    ring_radius = contour[-1][1]
    extent_x = max(ring_radius, max(x for x, _ in contour))
    extent_y = max(ring_radius, max(abs(y) for _, y in contour))

    hearts = []
    for index, (x, y, seconds, *stroke) in enumerate(pulses):
        if not 0 <= seconds < duration:
            continue
        age = seconds / duration
        opening = smoothstep((age - 0.05) / 0.35)
        expansion = smoothstep((age - 0.375) / 0.355)
        scale = 0.23 + 0.32 * opening + 0.45 * expansion
        morph = smoothstep((age - 0.24) / 0.18)
        segments = []
        if morph > 0:
            # Interpolate the ring into the heart's right half, anchored at the pressed key.
            points = []
            for i, (hx, hy) in enumerate(contour):
                angle = math.pi * i / (len(contour) - 1)
                points.append((
                    ring_radius * math.sin(angle) * (1 - morph) + hx * morph,
                    -ring_radius * math.cos(angle) * (1 - morph) + hy * morph,
                ))
            for (sx, sy), (end_x, end_y) in zip(points, points[1:]):
                dx, dy = end_x - sx, end_y - sy
                segments.append((sx, sy, dx, dy, dx * dx + dy * dy))
        flash = 1 - smoothstep(seconds / 0.12)
        outline = smoothstep((age - 0.025) / 0.12) * smoothstep((1 - age) / 0.35)
        variant = (stroke[0] if stroke else index) % 3
        hearts.append((x, y, age, variant, scale, flash, outline, segments))
    if not hearts:
        return lambda _x, _y: (0, 0)

    max_col, max_row = grid_steps

    def render(x, y):
        tone = level = 0
        for px, py, age, variant, scale, flash, outline, segments in hearts:
            local_x = abs(x - px) * max_col
            local_y = (y - py) * max_row
            if local_x > extent_x * scale + 0.98 or abs(local_y) > extent_y * scale + 0.98:
                continue

            distance = math.hypot(local_x, local_y)
            flash_level = flash * clamp(1 - distance / 1.35) ** 1.3
            outline_level = 0
            if distance >= 0.55 and outline > 0:
                edge = abs(distance - ring_radius * scale)
                if segments:
                    scaled_x, scaled_y = local_x / scale, local_y / scale
                    nearest = math.inf
                    for start_x, start_y, dx, dy, length_squared in segments:
                        u, v = scaled_x - start_x, scaled_y - start_y
                        projection = clamp((u * dx + v * dy) / length_squared)
                        nearest = min(nearest, (u - projection * dx) ** 2 + (v - projection * dy) ** 2)
                    edge = math.sqrt(nearest) * scale
                outline_level = outline * max(smoothstep(1 - edge / 0.68), 0.32 * smoothstep(1 - edge / 0.98))
            strength = max(flash_level, outline_level)
            if strength > 0 and strength >= level:
                tone = (
                    0.57 + 0.075 * clamp(distance / 4) if variant == 0
                    else 0.37 + 0.45 * wave((age - distance * 0.07) * 1.35 + 0.1 * variant)
                )
                level = strength
        return tone, level

    return render


def make_wired_heart_sampler(config, pulses, grid_steps, centers, speed):
    """Render the heart in physical key units, including the lower tip."""
    max_col, max_row = grid_steps
    xs = [x for x, _ in centers.values()]
    left = min(xs) + config["halfWidth"]
    right = max(xs) - config["halfWidth"]
    sweeps = config["hueSweeps"]
    hearts = []
    for index, (x, y, elapsed, *stroke) in enumerate(pulses):
        age = elapsed * speed
        if not 0 <= age < config["durationSeconds"]:
            continue
        px, py = x * max_col, y * max_row
        opening = smoothstep(age / config["openSeconds"])
        release = smoothstep((age - config["holdUntilSeconds"]) /
                             (config["durationSeconds"] - config["holdUntilSeconds"]))
        # Flash at the actual key, then move the contour inward as it opens.
        cx = px + (max(left, min(right, px)) - px) * opening
        cy = py + (config["centerY"] - py) * opening
        size = 0.12 + 0.88 * opening
        sx, sy = size * (1 + 0.43 * release), size * (1 + 0.16 * release)
        points = [(u * sx, v * sy) for u, v in config["outline"]]
        segments = []
        for (u, v), (ex, ey) in zip(points, points[1:]):
            dx, dy = ex - u, ey - v
            segments.append((u, v, dx, dy, 1 / (dx * dx + dy * dy)))
        base, drift = sweeps[(stroke[0] if stroke else index) % len(sweeps)]
        radius = 0.45 + 1.1 * smoothstep(age / 0.2)
        flash = 1 - smoothstep((age - 0.058) / 0.21)
        hearts.append((px, py, cx, cy, radius, flash, smoothstep(age / 0.16),
                       1 - release, base + drift * age, segments, config["halfWidth"] * sx))

    def render(x, y):
        x, y = x * max_col, y * max_row
        total = peak = red = green = blue = 0.0
        for px, py, cx, cy, radius, flash, gain, fade, hue, segments, width in hearts:
            local_x, local_y = abs(x - cx), y - cy
            glow = flash * math.exp(-0.5 * ((x - px)**2 + (y - py)**2) / radius**2) if flash else 0
            edge = 0.0
            if gain and local_x < width + 1.5:
                nearest = math.inf
                for u, v, dx, dy, inverse in segments:
                    a, b = local_x - u, local_y - v
                    t = clamp((a * dx + b * dy) * inverse)
                    nearest = min(nearest, (a - t * dx)**2 + (b - t * dy)**2)
                edge = gain * math.exp(-0.5 * nearest / 0.365**2)
            strength = max(glow, edge) * fade
            if strength < 0.5 / 255:
                continue
            # Blend overlapping hues without adding their brightness.
            weight = strength**3
            r, g, b = colorsys.hsv_to_rgb(fract(hue + 0.007 * (x - cx)), 0.92, 1)
            red += r * weight
            green += g * weight
            blue += b * weight
            peak = max(peak, strength)
            total += weight
        if not total:
            return BLACK
        return tuple(round(c * 255 * peak / total) for c in (red, green, blue))

    return render


def make_sampler(params, output, time_seconds, pulses=(), grid_steps=(15, 5), layout=None, *, reaction_floor=0.04, wired=False):
    preset = PRESETS[params["lightingPreset"]]
    pulse_speed = params["lightingSpeed"] if preset.get("pulseSpeed") else 1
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
    centers = KEY_CENTERS.get(layout) if "heartOutline" in preset else None
    max_col, max_row = grid_steps

    def physical_point(x, y):
        col, row = int(x * max_col + 0.5), int(y * max_row + 0.5)
        center_x, center_y = centers.get((row, col), (col + 0.5, row + 0.5))
        return x + (center_x - col) / max_col, y + (center_y - row) / max_row

    aligned_pulses = tuple((*physical_point(x, y), *event) for x, y, *event in pulses) if centers else pulses
    if wired and centers and output == "per-key" and "wiredHeart" in preset:
        wired_render = make_wired_heart_sampler(
            preset["wiredHeart"], aligned_pulses, grid_steps, centers, params["lightingSpeed"],
        )
        return lambda x, y: wired_render(*physical_point(x, y))

    heart = (
        make_heart_ripple_sampler(
            preset["heartOutline"], aligned_pulses, grid_steps, preset["heartDuration"] / pulse_speed,
        )
        if "heartOutline" in preset else None
    )

    if heart is None and pulse_speed != 1:
        pulses = tuple((x, y, age * pulse_speed, *stroke) for x, y, age, *stroke in pulses)

    def render(x, y):
        if centers:
            x, y = physical_point(x, y)
        tone, level = heart(x, y) if heart else sample(pattern, args, t, x, y, pulses, output, reaction_floor)
        if output == "white":
            return (round(255 * level),) * 3
        if palette == "rainbow":
            return tuple(round(channel * 255 * level) for channel in colorsys.hsv_to_rgb(fract(tone), 1, 1))
        if palette == "blend":
            blend = wave(tone - 0.25)
            return tuple(round((lo + (hi - lo) * blend) * level) for lo, hi in zip(primary, secondary))
        return tuple(round(channel * level) for channel in primary)

    return render
