"""Forward Windows raw keyboard presses to local reactive lighting."""

import ctypes
from ctypes import wintypes
import sys
import threading


_KEYBOARD_USAGE_PAGE = 1
_KEYBOARD_USAGE = 6
_WM_INPUT = 0x00FF
_WM_INPUT_DEVICE_CHANGE = 0x00FE
_WM_CHANGE_CAPTURE = 0x8001
_WM_STOP_CAPTURE = 0x8002
_RID_INPUT = 0x10000003
_RIDEV_REMOVE = 0x0001
_RIDEV_INPUTSINK = 0x0100
_RIDEV_DEVNOTIFY = 0x2000
_KEY_BREAK = 0x01
_KEY_E0 = 0x02
_KEY_E1 = 0x04

# Windows set-1 make codes to the USB usages used by the Studio keyboard layouts.
_SCAN_USAGE = {
    0x01: 0x29, 0x0C: 0x2D, 0x0D: 0x2E, 0x0E: 0x2A, 0x0F: 0x2B,
    0x1A: 0x2F, 0x1B: 0x30, 0x1C: 0x28, 0x1D: 0xE0,
    0x27: 0x33, 0x28: 0x34, 0x29: 0x35, 0x2A: 0xE1, 0x2B: 0x31,
    0x33: 0x36, 0x34: 0x37, 0x35: 0x38, 0x36: 0xE5, 0x37: 0x55,
    0x38: 0xE2, 0x39: 0x2C, 0x3A: 0x39, 0x45: 0x53, 0x46: 0x47,
    0x47: 0x5F, 0x48: 0x60, 0x49: 0x61, 0x4A: 0x56, 0x4B: 0x5C,
    0x4C: 0x5D, 0x4D: 0x5E, 0x4E: 0x57, 0x4F: 0x59, 0x50: 0x5A,
    0x51: 0x5B, 0x52: 0x62, 0x53: 0x63, 0x56: 0x64, 0x57: 0x44, 0x58: 0x45,
}
_SCAN_USAGE.update({0x02 + i: 0x1E + i for i in range(10)})
_SCAN_USAGE.update({0x3B + i: 0x3A + i for i in range(10)})
for _first, _letters in ((0x10, "QWERTYUIOP"), (0x1E, "ASDFGHJKL"), (0x2C, "ZXCVBNM")):
    _SCAN_USAGE.update({_first + i: ord(letter) - ord("A") + 4 for i, letter in enumerate(_letters)})

_EXTENDED_SCAN_USAGE = {
    0x1C: 0x58, 0x1D: 0xE4, 0x35: 0x54, 0x37: 0x46, 0x38: 0xE6,
    0x47: 0x4A, 0x48: 0x52, 0x49: 0x4B, 0x4B: 0x50, 0x4D: 0x4F,
    0x4F: 0x4D, 0x50: 0x51, 0x51: 0x4E, 0x52: 0x49, 0x53: 0x4C,
    0x5B: 0xE3, 0x5C: 0xE7, 0x5D: 0x65,
}


class _RawInputDevice(ctypes.Structure):
    _fields_ = [
        ("usage_page", wintypes.USHORT), ("usage", wintypes.USHORT),
        ("flags", wintypes.DWORD), ("window", wintypes.HWND),
    ]


class _RawInputHeader(ctypes.Structure):
    _fields_ = [
        ("kind", wintypes.DWORD), ("size", wintypes.DWORD),
        ("device", wintypes.HANDLE), ("param", wintypes.WPARAM),
    ]


class _RawKeyboard(ctypes.Structure):
    _fields_ = [
        ("make_code", wintypes.USHORT), ("flags", wintypes.USHORT),
        ("reserved", wintypes.USHORT), ("virtual_key", wintypes.USHORT),
        ("message", wintypes.UINT), ("extra", wintypes.ULONG),
    ]


class _RawInput(ctypes.Structure):
    _fields_ = [("header", _RawInputHeader), ("keyboard", _RawKeyboard)]


def key_usage(make_code, flags, virtual_key):
    if flags & _KEY_E1:
        return 0x48 if virtual_key == 0x13 else None
    codes = _EXTENDED_SCAN_USAGE if flags & _KEY_E0 else _SCAN_USAGE
    return codes.get(make_code)


class BackgroundKeyboardInput:
    """A message-only input sink. Only held mapped keys are kept, to suppress repeats."""

    def __init__(self, on_press):
        self.on_press = on_press
        self._window = None
        self._user32 = None
        self._thread = None
        self._ready = threading.Event()
        self._wanted = False
        self._registered = False

    @property
    def active(self):
        return self._wanted and self._registered

    def start(self):
        if sys.platform != "win32":
            return
        self._thread = threading.Thread(target=self._run, name="AuraSync raw keyboard", daemon=True)
        self._thread.start()
        self._ready.wait(1)

    def set_enabled(self, enabled):
        if self._wanted == enabled:
            return
        self._wanted = enabled
        if self._window:
            self._user32.PostMessageW(self._window, _WM_CHANGE_CAPTURE, int(enabled), 0)

    def close(self):
        self._wanted = False
        if self._window:
            self._user32.PostMessageW(self._window, _WM_STOP_CAPTURE, 0, 0)
        if self._thread:
            self._thread.join(timeout=1)

    def _run(self):
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        user32.CreateWindowExW.argtypes = [
            wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
            ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND,
            wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
        ]
        user32.CreateWindowExW.restype = wintypes.HWND
        user32.DestroyWindow.argtypes = [wintypes.HWND]
        user32.RegisterRawInputDevices.argtypes = [ctypes.POINTER(_RawInputDevice), wintypes.UINT, wintypes.UINT]
        user32.RegisterRawInputDevices.restype = wintypes.BOOL
        user32.GetRawInputData.argtypes = [
            wintypes.HANDLE, wintypes.UINT, wintypes.LPVOID,
            ctypes.POINTER(wintypes.UINT), wintypes.UINT,
        ]
        user32.GetRawInputData.restype = wintypes.UINT
        user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
        user32.GetMessageW.restype = ctypes.c_int
        user32.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
        user32.DispatchMessageW.restype = wintypes.LPARAM
        user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        user32.PostMessageW.restype = wintypes.BOOL

        self._user32 = user32
        window = user32.CreateWindowExW(
            0, "STATIC", "AuraSync lighting input", 0, 0, 0, 0, 0, wintypes.HWND(-3), None, None, None,
        )
        self._window = window
        self._ready.set()
        if not window:
            return

        held = set()
        buffer = ctypes.create_string_buffer(64)
        raw = _RawInput.from_buffer(buffer)
        message = wintypes.MSG()

        def register(enable):
            flags = _RIDEV_INPUTSINK | _RIDEV_DEVNOTIFY if enable else _RIDEV_REMOVE
            registration = _RawInputDevice(_KEYBOARD_USAGE_PAGE, _KEYBOARD_USAGE, flags, window if enable else None)
            return bool(user32.RegisterRawInputDevices(ctypes.byref(registration), 1, ctypes.sizeof(registration)))

        try:
            if self._wanted:
                self._registered = register(True)
            while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
                if message.message == _WM_STOP_CAPTURE:
                    break
                if message.message == _WM_CHANGE_CAPTURE:
                    enabled = bool(message.wParam)
                    if enabled != self._registered:
                        result = register(enabled)
                        self._registered = enabled if result else self._registered
                    if not enabled:
                        held.clear()
                    continue
                if message.message == _WM_INPUT_DEVICE_CHANGE and message.wParam == 2:
                    held = {entry for entry in held if entry[0] != message.lParam}
                if message.message == _WM_INPUT and self.active:
                    size = wintypes.UINT(ctypes.sizeof(buffer))
                    read = user32.GetRawInputData(
                        message.lParam, _RID_INPUT, buffer, ctypes.byref(size), ctypes.sizeof(raw.header),
                    )
                    if ctypes.sizeof(raw) <= read <= ctypes.sizeof(buffer) and raw.header.kind == 1:
                        key = raw.keyboard
                        usage = key_usage(key.make_code, key.flags, key.virtual_key)
                        if usage is not None:
                            physical = (raw.header.device, usage)
                            if key.flags & _KEY_BREAK:
                                held.discard(physical)
                            elif physical not in held:
                                held.add(physical)
                                self.on_press(usage)
                # Let Windows clean up WM_INPUT handles too.
                user32.DispatchMessageW(ctypes.byref(message))
        finally:
            if self._registered:
                register(False)
            self._registered = False
            self._window = None
            user32.DestroyWindow(window)
