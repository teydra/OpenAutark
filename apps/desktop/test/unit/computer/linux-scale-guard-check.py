import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../../../resources/computer'))
import linux_atspi as a
import linux_guard as g

class Box:
    def __init__(self, rect): self.rect = rect
    def get_component_iface(self): return self
    def get_extents(self, _):
        class R: pass
        r = R(); r.x, r.y, r.width, r.height = self.rect
        return r

class Display:
    def top_windows(self): return [1, 2]
    def children(self, _): return []
    def pid(self, _): return 42
    def frame_extents(self, _): return None
    def rect(self, w): return {1: [190, 100, 800, 600], 2: [210, 100, 800, 600]}[w]

a.SESSION = 'x11'
g._X11[:] = [Display()]
w = Box([100, 50, 400, 300])
assert a.window_transform(w, 42) is None  # equal distance and size: raw fallback
transform = ([100, 50, 400, 300], [200, 100, 800, 600], 2)
old = g.APP
g.APP = {42}
try:
    try:
        g.guard_element(42, Box([110, 60, 40, 20]), False, transform)
        raise AssertionError('guard failed open')
    except a.Fail as e:
        assert e.app['rect'] == [220, 120, 80, 40], e.app
finally:
    g.APP = old
print('scale guard checks passed')
