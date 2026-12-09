# Test fixture (test/unit/computer/linux-driver.test.ts): which desktop the Linux helper believes it is on.
# An Autark started from a login shell or a service keeps XDG_SESSION_TYPE=tty while it draws on an X11 DISPLAY;
# the helper must still call that X11, or the 2x scale fix never runs. Needs fake-gi on PYTHONPATH. Owns: fixtures only.

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'resources', 'computer'))

import linux_atspi as a  # noqa: E402

CASES = [
    ({'XDG_SESSION_TYPE': 'tty', 'DISPLAY': ':0'}, 'x11'),
    ({'XDG_SESSION_TYPE': 'unspecified', 'DISPLAY': ':0'}, 'x11'),
    ({'DISPLAY': ':0'}, 'x11'),
    ({'XDG_SESSION_TYPE': 'tty', 'WAYLAND_DISPLAY': 'wayland-0', 'DISPLAY': ':0'}, 'wayland'),
    ({'XDG_SESSION_TYPE': 'x11', 'DISPLAY': ':0'}, 'x11'),
    ({'XDG_SESSION_TYPE': 'wayland', 'WAYLAND_DISPLAY': 'wayland-0', 'DISPLAY': ':0'}, 'wayland'),
    ({'XDG_SESSION_TYPE': 'x11', 'WAYLAND_DISPLAY': 'wayland-0'}, 'x11'),
    ({'XDG_SESSION_TYPE': 'tty'}, 'tty'),
]
for env, want in CASES:
    got = a.session_of(env)
    if got != want:
        sys.stderr.write('session_of(%r) = %r, want %r\n' % (env, got, want))
        sys.exit(1)
print('ok')
