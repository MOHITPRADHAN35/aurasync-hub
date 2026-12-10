"""
AuraSync Hub - LED Banner & Full-Keyboard Giant Letter Display
Reverse engineered USB HID protocol (EVision V2 MCU) for 98% EVision keyboards.
VID: 0x320F, PID: 0x5055

Modes:
- 'giant'  : Takes the FULL KEYBOARD (6 rows x 21 cols) to map each letter A -> U -> R -> A!
- 'scroll' : Marquee LED ticker banner scrolling "AURASYNC" smoothly across the keyboard!
- 'combo'  : Giant full-keyboard letters morphing, followed by smooth banner scrolling!
"""

import time
import sys
import signal
import math
import hid

# Device Identifiers
EVISION_VID = 0x320F
EVISION_98_PID = 0x5055
EVISION_USAGE_PAGE = 0xFF1C

CMD_READ_CAPABILITIES = 0x03
CMD_SEND_DYNAMIC_COLORS = 0x12
CMD_END_DYNAMIC_COLORS = 0x13

NA = 0xFFFFFFFF
EVISION_V2_MATRIX = [
    # Row 0: ESC, F1-F12, PrtSc, Pause
    [  0,  NA,   1,   2,   3,   4,   5,   6,   7,   8,   9,  10,  11,  12,  13,  14,  15,  NA,  NA,  NA,  NA ],
    # Row 1: `~, 1..0, -, =, Backspace, Ins, Home, PgUp, NumLock, /, *, -
    [ 16,  17,  18,  19,  20,  21,  22,  23,  24,  25,  26,  27,  28,  29,  30,  31,  32,  33,  34,  35,  36 ],
    # Row 2: Tab, Q..P, [, ], \, Del, End, PgDn, Num7, Num8, Num9, +
    [ 37,  38,  39,  40,  41,  42,  43,  44,  45,  46,  47,  48,  49,  50,  51,  52,  53,  54,  55,  56,  57 ],
    # Row 3: CapsLock, A..L, ;, ', Enter, Num4, Num5, Num6
    [ 58,  59,  60,  61,  62,  63,  64,  65,  66,  67,  68,  69,  70,  71,  NA,  NA,  NA,  72,  73,  74,  NA ],
    # Row 4: LShift, Z..M, ,, ., /, RShift, Up, Num1, Num2, Num3, NumEnter
    [ 75,  76,  77,  78,  79,  80,  81,  82,  83,  84,  85,  86,  NA,  87,  NA,  88,  NA,  89,  90,  91,  92 ],
    # Row 5: LCtrl, Win, LAlt, Space, RAlt, Fn, Menu, RCtrl, Left, Down, Right, Num0, Num.
    [ 93,  94,  95,  NA,  NA,  NA,  96,  NA,  NA,  NA,  97,  98,  99, 100, 101, 102, 103,  NA, 104, 105,  NA ]
]

EVISION_MAP = [
    0, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72, 78, 84, 90, 96,
    1, 7, 13, 19, 25, 31, 37, 43, 49, 55, 61, 67, 73, 79, 85, 91, 97, 103, 109, 115, 121,
    2, 8, 14, 20, 26, 32, 38, 44, 50, 56, 62, 68, 74, 80, 86, 92, 98, 104, 110, 116, 122,
    3, 9, 15, 21, 27, 33, 39, 45, 51, 57, 63, 69, 75, 81, 105, 111, 117,
    4, 10, 16, 22, 28, 34, 40, 46, 52, 58, 64, 70, 82, 94, 106, 112, 118, 124,
    5, 11, 17, 41, 65, 71, 77, 83, 89, 95, 101, 113, 119
]

# -------------------------------------------------------------
# 1. 6x21 Giant Full-Keyboard Bitmaps for M, O, H, I, T
# -------------------------------------------------------------
GIANT_LETTERS = {
    'M': [
        "##                 ##",
        "####             ####",
        "##  ##         ##  ##",
        "##    ##     ##    ##",
        "##      #####      ##",
        "##                 ##"
    ],
    'O': [
        "   #############     ",
        "  ###         ###    ",
        "  ###         ###    ",
        "  ###         ###    ",
        "  ###         ###    ",
        "   #############     "
    ],
    'H': [
        "  ###         ###    ",
        "  ###         ###    ",
        "  ###############    ",
        "  ###############    ",
        "  ###         ###    ",
        "  ###         ###    "
    ],
    'I': [
        "  ###############    ",
        "       #####         ",
        "       #####         ",
        "       #####         ",
        "       #####         ",
        "  ###############    "
    ],
    'T': [
        "###################  ",
        "       #####         ",
        "       #####         ",
        "       #####         ",
        "       #####         ",
        "       #####         "
    ],
    ' ': [
        "                     ",
        "                     ",
        "                     ",
        "                     ",
        "                     ",
        "                     "
    ]
}

# -------------------------------------------------------------
# 2. 6x5 Font for Continuous Scrolling Ticker Banner
# -------------------------------------------------------------
FONT_6x5 = {
    'M': [
        [1,0,0,0,1],
        [1,1,0,1,1],
        [1,0,1,0,1],
        [1,0,0,0,1],
        [1,0,0,0,1],
        [1,0,0,0,1],
    ],
    'O': [
        [0,1,1,1,0],
        [1,0,0,0,1],
        [1,0,0,0,1],
        [1,0,0,0,1],
        [1,0,0,0,1],
        [0,1,1,1,0],
    ],
    'H': [
        [1,0,0,0,1],
        [1,0,0,0,1],
        [1,1,1,1,1],
        [1,0,0,0,1],
        [1,0,0,0,1],
        [1,0,0,0,1],
    ],
    'I': [
        [1,1,1],
        [0,1,0],
        [0,1,0],
        [0,1,0],
        [0,1,0],
        [1,1,1],
    ],
    'T': [
        [1,1,1,1,1],
        [0,0,1,0,0],
        [0,0,1,0,0],
        [0,0,1,0,0],
        [0,0,1,0,0],
        [0,0,1,0,0],
    ],
    ' ': [
        [0,0,0],
        [0,0,0],
        [0,0,0],
        [0,0,0],
        [0,0,0],
        [0,0,0],
    ]
}


class Evision98Keyboard:
    def __init__(self, vid=EVISION_VID, pid=EVISION_98_PID):
        self.vid = vid
        self.pid = pid
        self.dev = None
        self.map_size = 128
        self.keyvalue_map = EVISION_MAP

    def connect(self):
        target_path = None
        for d in hid.enumerate(self.vid, self.pid):
            if d['usage_page'] == EVISION_USAGE_PAGE:
                target_path = d['path']
                break

        if not target_path:
            raise RuntimeError("EVision 98 HID keyboard endpoint not found.")

        self.dev = hid.device()
        self.dev.open_path(target_path)

        caps = self.query(CMD_READ_CAPABILITIES, 0, size=7)
        if caps and len(caps) >= 7 and caps[0] == 0xAA and caps[1] == 0x55:
            self.map_size = caps[5]

    def query(self, cmd, offset, idata=None, size=None):
        if not self.dev:
            return None
        if size is None:
            size = len(idata) if idata else 0

        pkt = bytearray(64)
        pkt[0] = 4
        pkt[3] = cmd
        pkt[4] = size
        pkt[5] = offset & 0xFF
        pkt[6] = (offset >> 8) & 0xFF

        if idata:
            pkt[8:8 + len(idata)] = idata

        chksum = sum(pkt[3:]) & 0xFFFF
        pkt[1] = chksum & 0xFF
        pkt[2] = (chksum >> 8) & 0xFF

        self.dev.write(pkt)
        resp = self.dev.read(64, timeout_ms=300)
        if not resp or len(resp) < 8 or resp[7] != 0:
            return None
        out_size = resp[4]
        return bytes(resp[8:8 + out_size])

    def write_chunked(self, cmd, offset, data):
        data_bytes = bytes(data)
        idx = 0
        total = len(data_bytes)
        while idx < total:
            chunk = data_bytes[idx:idx + 56]
            self.query(cmd, offset + idx, idata=chunk)
            idx += len(chunk)
            time.sleep(0.001)  # 1ms breathing room so the MCU scans physical keys cleanly

    def send_direct_buffer(self, buffer):
        self.write_chunked(CMD_SEND_DYNAMIC_COLORS, 0, buffer)

    def end_direct(self):
        if self.dev:
            try:
                self.query(CMD_END_DYNAMIC_COLORS, 0)
            except Exception:
                pass

    def close(self):
        if self.dev:
            self.end_direct()
            self.dev.close()
            self.dev = None


def get_rgb_color(t, col, row, style="rainbow"):
    """Generates MAXIMUM lumen brightness vibrant colors for letters (100% PWM duty cycle)."""
    if style == "rainbow":
        # Pure 100% saturation and 100% value HSV (maximum lumen output)
        hue = ((t * 0.45) + (col * 0.045) + (row * 0.025)) % 1.0
        h6 = hue * 6.0
        i = int(h6)
        f = h6 - i
        q = int((1.0 - f) * 255)
        t_val = int(f * 255)
        if i == 0:   return 255, t_val, 0
        elif i == 1: return q, 255, 0
        elif i == 2: return 0, 255, t_val
        elif i == 3: return 0, q, 255
        elif i == 4: return t_val, 0, 255
        else:        return 255, 0, q

    elif style == "ultra":
        # Maximum possible lumen output: Pure 100% White (all 3 LED dies R, G, B at 255)
        return 255, 255, 255

    elif style == "neon":
        # Saturated Cyan & Magenta at 100% peak
        pulse = (math.sin(t * 3.5 + col * 0.2) * 0.5 + 0.5)
        r = int(255 * pulse)
        g = int(255 * (1.0 - pulse))
        b = 255  # Blue always at full 255
        return r, g, b

    elif style == "gold":
        return 255, 215, 0

    elif style == "red":
        return 255, 0, 0

    return 0, 255, 255


def render_grid_to_buffer(grid, kb, t, style="rainbow", bg_dim=False):
    """
    grid: 6 rows x 21 cols with 1 for active letter pixel, 0 for off.
    bg_dim: False for pure black background (maximum contrast and brightness perception).
    """
    buf = bytearray(3 * kb.map_size)
    for r in range(6):
        for c in range(21):
            key_id = EVISION_V2_MATRIX[r][c]
            if key_id != NA and key_id < len(EVISION_MAP):
                buf_idx = EVISION_MAP[key_id] * 3
                if buf_idx + 2 < len(buf):
                    if grid[r][c]:
                        cr, cg, cb = get_rgb_color(t, c, r, style=style)
                        buf[buf_idx] = cr
                        buf[buf_idx + 1] = cg
                        buf[buf_idx + 2] = cb
                    else:
                        if bg_dim:
                            buf[buf_idx] = 2
                            buf[buf_idx + 1] = 2
                            buf[buf_idx + 2] = 8
                        else:
                            # 100% off for max dynamic contrast
                            buf[buf_idx] = 0
                            buf[buf_idx + 1] = 0
                            buf[buf_idx + 2] = 0
    return buf


def run_giant_letters(kb, text="AURASYNC", style="rainbow", hold_sec=1.4):
    """Takes the FULL KEYBOARD (6 rows x 21 cols) to display each giant letter!"""
    print(f"[*] Displaying GIANT FULL-KEYBOARD letters for: '{text}'")
    running = True

    def signal_handler(sig, frame):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, signal_handler)

    try:
        while running:
            for ch in text:
                if not running:
                    break
                lines = GIANT_LETTERS.get(ch.upper(), GIANT_LETTERS[' '])
                # Convert string lines to 6x21 bool grid
                grid = []
                for line in lines:
                    padded = line.ljust(21)[:21]
                    grid.append([1 if char == '#' else 0 for char in padded])

                start_time = time.time()
                while time.time() - start_time < hold_sec and running:
                    t = time.time()
                    buf = render_grid_to_buffer(grid, kb, t, style=style)
                    kb.send_direct_buffer(buf)
                    time.sleep(0.03)

                # Fade transition pause between giant letters
                for fade in range(4):
                    if not running:
                        break
                    time.sleep(0.04)

    except KeyboardInterrupt:
        pass


def run_banner_scroll(kb, text="AURASYNC", style="rainbow", speed=11.0, direction="left"):
    """
    Continuous LED ticker banner scrolling 'AURASYNC' across the 6x21 keyboard.
    direction: 'left' (marquee travels right-to-left) or 'right'
    """
    print(f"[*] Scrolling banner ticker for: '{text}' (direction: {direction})")

    padded_text = f"  {text}   "
    banner_width = 0
    char_bitmaps = []
    for ch in padded_text:
        bmp = FONT_6x5.get(ch.upper(), FONT_6x5[' '])
        char_bitmaps.append(bmp)
        banner_width += len(bmp[0]) + 1  # 1 column spacing

    full_banner = [[0] * banner_width for _ in range(6)]
    col_ptr = 0
    for bmp in char_bitmaps:
        w = len(bmp[0])
        for r in range(6):
            for c in range(w):
                full_banner[r][col_ptr + c] = bmp[r][c]
        col_ptr += w + 1

    total_cols = banner_width
    pos = 0.0
    running = True

    def signal_handler(sig, frame):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, signal_handler)

    try:
        last_t = time.time()
        while running:
            now = time.time()
            dt = now - last_t
            last_t = now

            if direction == "left":
                pos = (pos + speed * dt) % total_cols
            else:
                pos = (pos - speed * dt) % total_cols

            curr_offset = int(pos)

            grid = []
            for r in range(6):
                row_pixels = []
                for c in range(21):
                    sample_idx = (curr_offset + c) % total_cols
                    row_pixels.append(full_banner[r][sample_idx])
                grid.append(row_pixels)

            buf = render_grid_to_buffer(grid, kb, now, style=style)
            kb.send_direct_buffer(buf)
            time.sleep(0.03)

    except KeyboardInterrupt:
        pass


def run_combo(kb, text="AURASYNC", style="rainbow"):
    """Shows giant letters first, then scrolls the banner, repeating in a dynamic loop!"""
    print("[*] Running COMBO: Giant Letters + Scrolling Banner Loop!")
    running = True

    def signal_handler(sig, frame):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, signal_handler)

    try:
        while running:
            # 1. Giant Letters cycle
            for ch in text:
                if not running:
                    break
                lines = GIANT_LETTERS.get(ch.upper(), GIANT_LETTERS[' '])
                grid = []
                for line in lines:
                    grid.append([1 if char == '#' else 0 for char in line.ljust(21)[:21]])

                start_time = time.time()
                while time.time() - start_time < 1.3 and running:
                    t = time.time()
                    buf = render_grid_to_buffer(grid, kb, t, style=style)
                    kb.send_direct_buffer(buf)
                    time.sleep(0.03)

            # 2. Banner Scroll for 8 seconds
            padded_text = f"  {text}   "
            banner_width = sum(len(FONT_6x5.get(c.upper(), FONT_6x5[' '])[0]) + 1 for c in padded_text)
            full_banner = [[0] * banner_width for _ in range(6)]
            col_ptr = 0
            for ch in padded_text:
                bmp = FONT_6x5.get(ch.upper(), FONT_6x5[' '])
                w = len(bmp[0])
                for r in range(6):
                    for c in range(w):
                        full_banner[r][col_ptr + c] = bmp[r][c]
                col_ptr += w + 1

            scroll_start = time.time()
            pos = 0.0
            last_t = time.time()
            while time.time() - scroll_start < 8.0 and running:
                now = time.time()
                dt = now - last_t
                last_t = now
                pos = (pos + 11.0 * dt) % banner_width

                curr_offset = int(pos)
                grid = []
                for r in range(6):
                    grid.append([full_banner[r][(curr_offset + c) % banner_width] for c in range(21)])

                buf = render_grid_to_buffer(grid, kb, now, style=style)
                kb.send_direct_buffer(buf)
                time.sleep(0.03)

    except KeyboardInterrupt:
        pass


def main():
    mode = sys.argv[1].lower() if len(sys.argv) > 1 else "combo"
    style = sys.argv[2].lower() if len(sys.argv) > 2 else "rainbow"
    word = sys.argv[3].upper() if len(sys.argv) > 3 else "AURASYNC"

    print("=" * 65)
    print("  AuraSync Hub - Banner & Giant Keyboard Display")
    print(f"  Mode: {mode.upper()} | Style: {style.upper()} | Text: '{word}'")
    print("  - GIANT  : Each letter takes the FULL 6x21 KEYBOARD!")
    print("  - SCROLL : Continuous LED ticker banner scrolling across keys!")
    print("  - COMBO  : Giant letters + scrolling banner in an epic cycle!")
    print("  Press Ctrl+C to stop.")
    print("=" * 65)

    kb = Evision98Keyboard()
    try:
        kb.connect()
        print("[+] Connected to 98% EVision RGB successfully!")
    except Exception as e:
        print(f"[-] Connection failed: {e}")
        return

    try:
        if mode == "giant":
            run_giant_letters(kb, text=word, style=style)
        elif mode == "scroll":
            run_banner_scroll(kb, text=word, style=style)
        else:
            run_combo(kb, text=word, style=style)
    finally:
        kb.end_direct()
        kb.close()
        print("[+] Keyboard restored to default hardware mode.")


if __name__ == "__main__":
    main()
