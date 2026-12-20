# A monitor in software for an X11 session whose screens are unplugged (gap b5 G2, CEO 06.12.2026: "wenn die
# Monitore komplett abgesteckt sind … kannst du auch nicht mehr Computer-Use arbeiten"). With no real monitor
# left, the X server keeps running, but RandR lists no monitor – screen capture finds no screen and windows have
# nowhere to go. ensure() then starts one small holder process (`python3 linux_monitor.py hold`, its own
# session, so it outlives the helper's idle stop) that declares one RandR 1.5 monitor without an output over the
# whole X screen – what `xrandr --setmonitor AUTARK-VIRTUAL … none` does – after growing a screen smaller than
# 1024x768 to 1920x1080; the X server draws into it as before. The X server frees a monitor when the client that
# made it disconnects (checked on Xvfb 21.1, 20.12.2026), so the holder keeps its connection open, wakes on RandR
# changes (an output plugged in or switched on) and every RECHECK_S, and as soon as a real monitor is active it
# removes ours and ends – the person's own screens are never covered. No package, no root, no reboot: libX11 and libXrandr through ctypes (Electron needs
# both). Wayland and other systems answer {'virtual': False, 'reason': ...}.
# Owns: the virtual monitor's name, size and lifetime. Never: changes a real output, its mode or position, keeps a
# monitor of ours while a real one is active, or runs a second holder while ours is listed.

import ctypes
import ctypes.util
import os
import select
import subprocess
import sys
import time

NAME = b'AUTARK-VIRTUAL'
SIZE = (1920, 1080)
SMALL = (1024, 768)  # a screen below this was shrunk by the unplug; grow it to SIZE
DPI_MM = 25.4 / 96
CHANGES = 1 | 2 | 4  # RRScreenChangeNotifyMask | RRCrtcChangeNotifyMask | RROutputChangeNotifyMask
START_WAIT_S = 3.0
RECHECK_S = 5.0  # a monitor another client declares sends no RandR event (Xvfb 21.1, 20.12.2026): look again this often


class MonitorInfo(ctypes.Structure):
    _fields_ = [('name', ctypes.c_ulong), ('primary', ctypes.c_int), ('automatic', ctypes.c_int), ('noutput', ctypes.c_int),
                ('x', ctypes.c_int), ('y', ctypes.c_int), ('width', ctypes.c_int), ('height', ctypes.c_int),
                ('mwidth', ctypes.c_int), ('mheight', ctypes.c_int), ('outputs', ctypes.POINTER(ctypes.c_ulong))]


_ERROR_HANDLER = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)
_IGNORE = _ERROR_HANDLER(lambda display, event: 0)  # a refused request must not end the process


def plan(monitors, ours, screen):
    """What to do: 'keep', 'remove' (a real monitor is back) or 'add' (none at all); and the size for 'add'.
    monitors: the names of the active RandR monitors; ours: our name; screen: (width, height) of the X screen."""
    real = [name for name in monitors if name != ours]
    if real:
        return ('remove' if ours in monitors else 'keep'), None
    if ours in monitors:
        return 'keep', None
    width, height = screen
    return 'add', (SIZE if width < SMALL[0] or height < SMALL[1] else (width, height))


def _libs():
    x11, xrandr = ctypes.util.find_library('X11'), ctypes.util.find_library('Xrandr')
    if not x11 or not xrandr:
        return None
    lib, rr = ctypes.CDLL(x11), ctypes.CDLL(xrandr)
    vp, ulong, cint, ptr = ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.POINTER
    lib.XOpenDisplay.restype, lib.XOpenDisplay.argtypes = vp, [ctypes.c_char_p]
    lib.XCloseDisplay.argtypes = [vp]
    lib.XSetErrorHandler.restype, lib.XSetErrorHandler.argtypes = vp, [_ERROR_HANDLER]
    lib.XDefaultRootWindow.restype, lib.XDefaultRootWindow.argtypes = ulong, [vp]
    lib.XDefaultScreen.restype, lib.XDefaultScreen.argtypes = cint, [vp]
    lib.XDisplayWidth.restype, lib.XDisplayWidth.argtypes = cint, [vp, cint]
    lib.XDisplayHeight.restype, lib.XDisplayHeight.argtypes = cint, [vp, cint]
    lib.XInternAtom.restype, lib.XInternAtom.argtypes = ulong, [vp, ctypes.c_char_p, cint]
    lib.XSync.argtypes = [vp, cint]
    lib.XFree.argtypes = [vp]
    lib.XNextEvent.argtypes = [vp, vp]
    lib.XPending.restype, lib.XPending.argtypes = cint, [vp]
    lib.XConnectionNumber.restype, lib.XConnectionNumber.argtypes = cint, [vp]
    rr.XRRGetMonitors.restype, rr.XRRGetMonitors.argtypes = ptr(MonitorInfo), [vp, ulong, cint, ptr(cint)]
    rr.XRRFreeMonitors.argtypes = [ptr(MonitorInfo)]
    rr.XRRAllocateMonitor.restype, rr.XRRAllocateMonitor.argtypes = ptr(MonitorInfo), [vp, cint]
    rr.XRRSetMonitor.argtypes = [vp, ulong, ptr(MonitorInfo)]
    rr.XRRDeleteMonitor.argtypes = [vp, ulong, ulong]
    rr.XRRGetScreenSizeRange.restype = cint
    rr.XRRGetScreenSizeRange.argtypes = [vp, ulong, ptr(cint), ptr(cint), ptr(cint), ptr(cint)]
    rr.XRRSetScreenSize.argtypes = [vp, ulong, cint, cint, cint, cint]
    rr.XRRSelectInput.argtypes = [vp, ulong, cint]
    return lib, rr


class Session(object):
    """One connection to the X server with the RandR reads and writes this file needs."""

    def __init__(self, lib, rr, display):
        self.lib, self.rr, self.display = lib, rr, display
        self.root, self.screen = lib.XDefaultRootWindow(display), lib.XDefaultScreen(display)
        self.ours = lib.XInternAtom(display, NAME, 0)

    def monitors(self):
        count = ctypes.c_int()
        found = self.rr.XRRGetMonitors(self.display, self.root, 1, ctypes.byref(count))
        if not found:
            return []
        try:
            return [int(found[i].name) for i in range(count.value)]
        finally:
            self.rr.XRRFreeMonitors(found)

    def size(self):
        return self.lib.XDisplayWidth(self.display, self.screen), self.lib.XDisplayHeight(self.display, self.screen)

    def step(self):
        """plan() for this moment, carried out; answers (action, size of the added monitor or None)."""
        action, want = plan(self.monitors(), self.ours, self.size())
        if action == 'remove':
            self.rr.XRRDeleteMonitor(self.display, self.root, self.ours)
        elif action == 'add':
            want = self._add(want)
        self.lib.XSync(self.display, 0)
        return action, want

    def _add(self, want):
        lib, rr, display, root = self.lib, self.rr, self.display, self.root
        if want != self.size():
            low_w, low_h, high_w, high_h = ctypes.c_int(), ctypes.c_int(), ctypes.c_int(), ctypes.c_int()
            if rr.XRRGetScreenSizeRange(display, root, ctypes.byref(low_w), ctypes.byref(low_h), ctypes.byref(high_w), ctypes.byref(high_h)):
                width, height = max(low_w.value, min(high_w.value, want[0])), max(low_h.value, min(high_h.value, want[1]))
                rr.XRRSetScreenSize(display, root, width, height, int(width * DPI_MM), int(height * DPI_MM))
                lib.XSync(display, 0)
            want = self.size()
        monitor = rr.XRRAllocateMonitor(display, 0)
        if not monitor:
            return None
        info = monitor.contents
        info.name, info.primary, info.automatic, info.noutput = self.ours, 1, 0, 0
        info.x, info.y, info.width, info.height = 0, 0, want[0], want[1]
        info.mwidth, info.mheight = int(want[0] * DPI_MM), int(want[1] * DPI_MM)
        rr.XRRSetMonitor(display, root, monitor)
        lib.XFree(monitor)
        return want


def _open():
    """(Session, None) or (None, reason)."""
    if os.environ.get('XDG_SESSION_TYPE') == 'wayland' and os.environ.get('WAYLAND_DISPLAY'):
        return None, 'wayland'
    if not os.environ.get('DISPLAY'):
        return None, 'no_display'
    libs = _libs()
    if libs is None:
        return None, 'no_xrandr'
    lib, rr = libs
    lib.XSetErrorHandler(_IGNORE)
    display = lib.XOpenDisplay(None)
    if not display:
        return None, 'no_display'
    return Session(lib, rr, display), None


def ensure(start=None, wait=START_WAIT_S):
    """Starts the holder when no monitor is active, asks it to step aside when a real one is back; answers what it found.
    start: how the holder process is started (tests); wait: seconds to wait for its monitor."""
    session, reason = _open()
    if session is None:
        return {'virtual': False, 'reason': reason}
    try:
        names = session.monitors()
        action, _want = plan(names, session.ours, session.size())
        if action == 'remove':  # the holder sees the same change and ends; this only makes it sure
            session.rr.XRRDeleteMonitor(session.display, session.root, session.ours)
            session.lib.XSync(session.display, 0)
            return {'virtual': False, 'action': 'remove', 'monitors': len(names)}
        if action == 'keep':
            return {'virtual': session.ours in names, 'action': 'keep', 'monitors': len(names)}
        (start or _start_holder)()
        deadline = time.monotonic() + wait
        while time.monotonic() < deadline:
            if session.ours in session.monitors():
                return {'virtual': True, 'action': 'add', 'monitors': 0, 'size': list(session.size())}
            time.sleep(0.1)
        return {'virtual': False, 'action': 'add', 'reason': 'refused', 'monitors': 0}
    finally:
        session.lib.XCloseDisplay(session.display)


def _start_holder():
    subprocess.Popen([sys.executable, '-E', '-s', '-B', os.path.abspath(__file__), 'hold'], stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)


def hold():
    """The holder: adds the monitor, then follows RandR changes until a real monitor is active (or the X server ends)."""
    session, _reason = _open()
    if session is None:
        return 1
    action, _want = session.step()
    if action != 'add':
        return 0  # another holder's monitor or a real one is there
    lib = session.lib
    session.rr.XRRSelectInput(session.display, session.root, CHANGES)
    event = ctypes.create_string_buffer(192)  # sizeof(XEvent)
    connection = lib.XConnectionNumber(session.display)
    while True:
        select.select([connection], [], [], RECHECK_S)
        while lib.XPending(session.display):  # Xlib ends the process when the server goes away
            lib.XNextEvent(session.display, event)
        if session.step()[0] == 'remove':  # an 'add' here put ours back after someone else removed it
            return 0


if __name__ == '__main__' and sys.argv[1:] == ['hold']:
    sys.exit(hold())
