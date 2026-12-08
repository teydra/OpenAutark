import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../../../resources/computer'))
import linux_atspi as a
import linux_guard as g

class Display:
    def top_windows(self): return [1, 3]
    def children(self, w): return {1: [2]}.get(w, [])
    def pid(self, w): return {1: 10, 2: 10, 3: 20}[w]
    def rect(self, w): return {1: [1990, 90, 820, 640], 2: [2000, 100, 800, 600], 3: [0, 0, 800, 600]}[w]

class Box:
    def __init__(self, rect): self.rect = rect
    def get_component_iface(self): return self
    def get_extents(self, _):
        class R: pass
        r = R(); r.x, r.y, r.width, r.height = self.rect
        return r

a.SESSION = 'x11'
g._X11[:] = [Display()]
w = Box([1000, 50, 400, 300])
t = a.window_transform(w, 10)
assert a.mapped_rect(w, t) == [2000, 100, 800, 600]
assert a.center(Box([1010, 60, 40, 20]), t) == (2060, 140)
assert a.window_transform(w, 999) is None
a.SESSION = 'wayland'
assert a.window_transform(w, 10) is None
print('scale checks passed')
