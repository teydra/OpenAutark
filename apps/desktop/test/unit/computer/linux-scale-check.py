# Test fixture (test/unit/computer/linux-driver.test.ts): the Linux helper on a 2x-scaled X11 desktop,
# with rectangles measured on a real one. Three windows: an Electron-like one (frame and native
# panels in logical pixels, 'document web' and below already in screen pixels), a GTK header-bar
# window, and a GTK window under a window manager's titlebar (AT-SPI's frame includes it, the X11
# client does not). Runs windows, tree, find and element clicks and fails on the first wrong
# rectangle. Needs fake-gi on PYTHONPATH. Owns: fixtures only.

import importlib.util
import os
import sys

os.environ['XDG_SESSION_TYPE'] = 'x11'
HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'resources', 'computer')
sys.path.insert(0, HELPER)

import linux_atspi as a  # noqa: E402
import linux_guard as g  # noqa: E402
from gi.repository import Accessible  # noqa: E402 - the fake's element class


def load_helper():
    spec = importlib.util.spec_from_file_location('linux_helper', os.path.join(HELPER, 'linux-helper.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def button(name, rect):
    return Accessible('push button', name, rect=rect, actions=['click'])


electron = Accessible('frame', 'Electron', rect=(1384, 590, 452, 302), kids=[
    Accessible('panel', 'outer', rect=(1384, 590, 452, 302), kids=[
        Accessible('panel', 'inner', rect=(1400, 600, 420, 260), kids=[
            Accessible('document web', 'page', rect=(2800, 1200, 840, 520), kids=[
                Accessible('section', 'body', rect=(2800, 1200, 840, 520), kids=[button('web button', (2920, 1360, 240, 80))]),
            ]),
            button('native button', (1410, 610, 100, 20)),
        ]),
    ]),
])
headerbar = Accessible('frame', 'Header bar', rect=(777, 585, 466, 349), kids=[button('csd button', (860, 723, 120, 40))])
titlebar = Accessible('frame', 'Titlebar', rect=(2560, 912, 420, 289), kids=[
    Accessible('panel', 'content', rect=(2560, 940, 420, 260), kids=[button('ssd button', (2620, 1020, 120, 40))]),
])
WINDOWS = [(1, electron, 10), (2, headerbar, 20), (3, titlebar, 30), (4, Accessible('frame', 'Unmatched', rect=(10, 20, 300, 200)), 40)]


class Display(object):
    """X11: two plain clients, and one client (31) inside the window manager's frame window (30)."""
    RECTS = {10: [2768, 1180, 904, 604], 20: [1554, 1170, 932, 698], 30: [5100, 1809, 880, 612], 31: [5120, 1881, 840, 520]}
    PIDS = {10: 10, 20: 20, 30: 30, 31: 30}
    EDGES = {31: [0, 0, 56, 0]}

    def top_windows(self): return [10, 20, 30]
    def children(self, w): return [31] if w == 30 else []
    def rect(self, w): return self.RECTS[w]
    def pid(self, w): return self.PIDS[w]
    def frame_extents(self, w): return self.EDGES.get(w)


g._X11[:] = [Display()]
a.windows_raw = lambda: [(hwnd, win, Accessible('application', 'app', pid=pid), pid) for hwnd, win, pid in WINDOWS]
helper = load_helper()


def same(what, got, wanted):
    assert got == wanted, '%s: %r, wanted %r' % (what, got, wanted)


def rects(hwnd):
    return {n['name']: n['rect'] for n in a.tree({'hwnd': hwnd})['nodes']}


same('window list', [w['rect'] for w in a.windows_list()],
     [[2768, 1180, 904, 604], [1554, 1170, 932, 698], [5120, 1825, 840, 578], [10, 20, 300, 200]])

same('electron tree', rects(1), {
    'Electron': [2768, 1180, 904, 604], 'outer': [2768, 1180, 904, 604], 'inner': [2800, 1200, 840, 520],
    'page': [2800, 1200, 840, 520], 'body': [2800, 1200, 840, 520], 'web button': [2920, 1360, 240, 80],
    'native button': [2820, 1220, 200, 40],
})
same('header-bar button', rects(2)['csd button'], [1720, 1446, 240, 80])
same('titlebar content', rects(3)['content'], [5120, 1881, 840, 520])
same('titlebar button', rects(3)['ssd button'], [5240, 2041, 240, 80])

# A search starts below nodes it does not report: the web rule must still reach them.
same('find in the page', a.tree({'hwnd': 1, 'name': 'web button'}, True)['nodes'][0]['rect'], [2920, 1360, 240, 80])

# A ref click lands on the middle of the same rectangle, and the guard's refusal names that rectangle.
for hwnd, pid, rid, name, rect in (
        (1, 10, '0.0.0.0.0', 'web button', [2920, 1360, 240, 80]),
        (1, 10, '0.0.1', 'native button', [2820, 1220, 200, 40]),
        (2, 20, '0', 'csd button', [1720, 1446, 240, 80]),
        (3, 30, '0.0', 'ssd button', [5240, 2041, 240, 80])):
    for target in ({'rid': rid}, {'name': name}):
        request = dict(target, hwnd=hwnd, action='click', settleMs=1)
        done = helper.act(request)
        same(name + ' click', done['at'], [rect[0] + rect[2] // 2, rect[1] + rect[3] // 2])
        same(name + ' after the click', done['element']['rect'], rect)
        a.APP.add(pid)
        try:
            helper.act(request)
            raise AssertionError('guard failed open: ' + name)
        except a.Fail as failure:
            same(name + ' guard', (failure.code, failure.app), ('app_window', {'rect': rect}))
        finally:
            a.APP.clear()
# Two windows from the same process: a remote exact-size sibling is not our window.
class Siblings(Display):
    RECTS = {1: [2000, 200, 400, 300], 2: [200, 200, 401, 300], 3: [104, 100, 200, 150]}
    PIDS = {1: 50, 2: 50, 3: 50}
    EDGES = {}

    def top_windows(self): return [1, 2]


siblings = Siblings()
g._X11[:] = [siblings]
scaled = Accessible('frame', 'Same-process window', rect=(100, 100, 200, 150))
same('nearby 2x beats remote exact size', a.window_transform(scaled, 50)[1], [200, 200, 401, 300])
siblings.top_windows = lambda: [1]
same('remote 2x alone is not evidence', a.window_transform(scaled, 50), None)
siblings.top_windows = lambda: [3]
same('nearby 1x does not translate', a.mapped_rect(scaled, a.window_transform(scaled, 50)), [100, 100, 200, 150])
siblings.top_windows = lambda: [2, 3]
same('plausible 1x prevents uncertain scaling', a.window_transform(scaled, 50), None)
print('scale checks passed')
