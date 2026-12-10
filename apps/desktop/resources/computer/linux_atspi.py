# AT-SPI side of the Linux computer-use helper (linux-helper.py): the windows of the desktop's
# applications, their accessible trees as the protocol's nodes (roles named like the Windows
# helper's control types), element lookup by index path, and the element actions' building blocks.
# Owns: reading AT-SPI and the window/element ids. Never: generates pointer or keyboard input
# (linux-helper.py does, X11 only), writes to stdout, or decides what reaches the Workforce app (linux_guard.py).

import os
import sys

try:
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
except Exception as error:  # noqa: BLE001 - any import problem means no AT-SPI here
    sys.stderr.write('AT-SPI is not available (install python3-gi and gir1.2-atspi-2.0): %s\n' % error)
    sys.exit(3)

MAX_DEPTH = 40
MAX_NODES = 2000


class Fail(Exception):
    def __init__(self, code, message, app=None):
        Exception.__init__(self, message)
        self.code = code
        self.message = message
        self.app = app  # with code 'app_window': what the input would hit (linux_guard.py)
        self.wheel = None  # with 'human_active' after wheel notches turned: {'turned', 'planned'} (linux_path.py)
        self.stale = False  # the helper ends after answering with it (linux-helper.py): a fresh one connects anew


def session_of(env):
    """'x11' or 'wayland' as the desktop really is. XDG_SESSION_TYPE names it when it says x11 or wayland; an app started
    from a login shell or a service keeps 'tty' (or nothing) there while it draws on DISPLAY, so the display decides then."""
    kind = (env.get('XDG_SESSION_TYPE') or '').lower()
    if kind in ('x11', 'wayland'):
        return kind
    if env.get('WAYLAND_DISPLAY'):
        return 'wayland'
    if env.get('DISPLAY'):
        return 'x11'
    return kind or 'x11'


SESSION = session_of(os.environ)
APP = set()  # the Workforce app's process ids (config appPids)
WINDOW_IDS = {}
WINDOW_KEYS = {}

ROLES = {
    'push button': 'button', 'toggle button': 'button', 'button': 'button', 'check box': 'checkbox', 'radio button': 'radiobutton',
    'text': 'edit', 'entry': 'edit', 'password text': 'edit', 'editbar': 'edit', 'label': 'text', 'static': 'text', 'heading': 'text',
    'paragraph': 'text', 'combo box': 'combobox', 'list': 'list', 'list box': 'list', 'list item': 'listitem', 'menu': 'menu',
    'menu item': 'menuitem', 'check menu item': 'menuitem', 'radio menu item': 'menuitem', 'menu bar': 'menubar', 'tree': 'tree',
    'tree table': 'tree', 'tree item': 'treeitem', 'table': 'table', 'table cell': 'dataitem', 'page tab': 'tabitem',
    'page tab list': 'tab', 'frame': 'window', 'window': 'window', 'dialog': 'window', 'alert': 'window', 'panel': 'pane',
    'filler': 'pane', 'scroll pane': 'pane', 'viewport': 'pane', 'split pane': 'pane', 'section': 'group', 'document frame': 'document',
    'document web': 'document', 'link': 'hyperlink', 'image': 'image', 'icon': 'image', 'scroll bar': 'scrollbar', 'slider': 'slider',
    'spin button': 'spinner', 'status bar': 'statusbar', 'tool bar': 'toolbar', 'tool tip': 'tooltip', 'separator': 'separator',
    'progress bar': 'progressbar',
}
WINDOW_ROLES = {'frame', 'window', 'dialog', 'alert', 'file chooser'}


def role_of(acc):
    name = (acc.get_role_name() or '').lower()
    return ROLES.get(name, name.replace(' ', '') or 'unknown')


def states(acc):
    try:
        return acc.get_state_set()
    except Exception:  # noqa: BLE001
        return None


def has(state_set, state):
    return bool(state_set) and state_set.contains(state)


def extents(acc):
    try:
        comp = acc.get_component_iface()
        if comp is None:
            return None
        box = comp.get_extents(Atspi.CoordType.SCREEN)
        return [int(box.x), int(box.y), int(box.width), int(box.height)]
    except Exception:  # noqa: BLE001
        return None


def window_transform(win, pid):
    """(source, target, factor) from this AT-SPI top-level's logical pixels to X11's, or None.

    The target is the same-process X11 client, or that client with the window manager's titlebar
    and borders (_NET_FRAME_EXTENTS): AT-SPI counts those as part of a GTK frame.
    """
    if SESSION != 'x11':
        return None
    source = extents(win)
    if not source or source[2] <= 0 or source[3] <= 0:
        return None
    try:
        from linux_guard import x11
        display = x11()
        if display is None:
            return None
        candidates = []
        def visit(window, depth):
            rect = display.rect(window)
            if rect and display.pid(window) == pid:
                shapes = [rect]
                edges = display.frame_extents(window)  # left, right, top, bottom
                if edges and any(edges):
                    left, right, top, bottom = edges
                    shapes.append([rect[0] - left, rect[1] - top, rect[2] + left + right, rect[3] + top + bottom])
                for shape in shapes:
                    for factor in (1, 2):
                        error = abs(shape[2] - source[2] * factor) + abs(shape[3] - source[3] * factor)
                        distance = abs(shape[0] - source[0] * factor) + abs(shape[1] - source[1] * factor)
                        # Only allow small origin differences (rounding), not a jump to a
                        # different window of the same process with a similar size.
                        if distance <= 8 and error <= max(8, (shape[2] + shape[3]) * 0.02):
                            candidates.append((distance, error, factor, shape))
            if depth < 2:
                for child in display.children(window)[:100]:
                    visit(child, depth + 1)
        for window in display.top_windows():
            visit(window, 0)
        # A plausible 1x match is not evidence to move or scale any coordinates.
        if not candidates or any(c[2] == 1 for c in candidates):
            return None
        candidates.sort()
        best = candidates[0]
        # Equal geometric scores cannot identify which same-size client is ours.
        # Duplicate X11 entries for the same rectangle are harmless.
        if any(c[:2] == best[:2] and c[2:] != best[2:] for c in candidates[1:]):
            return None
        _, _, factor, target = best
        return source, target, factor
    except Exception:  # noqa: BLE001 - retain AT-SPI coordinates if X11 cannot be read
        return None


def below(acc, transform):
    """The transform for acc and its subtree: Chromium's web content ('document web') is in screen pixels already."""
    return None if (acc.get_role_name() or '').lower() == 'document web' else transform


def mapped_rect(acc, transform):
    rect = extents(acc)
    if rect is None or transform is None:
        return rect
    source, target, factor = transform
    return [target[0] + (rect[0] - source[0]) * factor, target[1] + (rect[1] - source[1]) * factor,
            rect[2] * factor, rect[3] * factor]


def children(acc):
    try:
        count = acc.get_child_count()
    except Exception:  # noqa: BLE001
        return []
    out = []
    for i in range(min(count, 5000)):
        try:
            child = acc.get_child_at_index(i)
        except Exception:  # noqa: BLE001
            child = None
        if child is not None:
            out.append(child)
    return out


def pid_of(acc):
    try:
        return int(acc.get_process_id())
    except Exception:  # noqa: BLE001
        return 0


def windows_raw():
    desktop = Atspi.get_desktop(0)
    found = []
    for app in children(desktop):
        pid = pid_of(app)
        index = 0
        for win in children(app):
            if (win.get_role_name() or '').lower() not in WINDOW_ROLES:
                continue
            key = '%s:%s' % (pid, index)
            index += 1
            if key not in WINDOW_IDS:
                WINDOW_IDS[key] = len(WINDOW_IDS) + 1
            hwnd = WINDOW_IDS[key]
            WINDOW_KEYS[hwnd] = key
            found.append((hwnd, win, app, pid))
    return found


def window_by_id(hwnd):
    for item in windows_raw():
        if item[0] == hwnd:
            return item
    raise Fail('not_found', 'The window is gone. List the windows again.')


def foreground():
    for hwnd, win, app, pid in windows_raw():
        if has(states(win), Atspi.StateType.ACTIVE):
            return hwnd, win, app, pid
    return None


def node(acc, depth, parent, rid, transform=None):
    st = states(acc)
    out = {'d': depth, 'p': parent, 'rid': rid, 'role': role_of(acc)}
    name = acc.get_name() or ''
    if name:
        out['name'] = name[:200]
    try:
        aid = acc.get_accessible_id() or ''
    except Exception:  # noqa: BLE001
        aid = ''
    if aid:
        out['aid'] = aid[:200]
    rect = mapped_rect(acc, transform)
    if rect:
        out['rect'] = rect
    if st is not None:
        if not has(st, Atspi.StateType.SENSITIVE) and not has(st, Atspi.StateType.ENABLED):
            out['disabled'] = True
        if not has(st, Atspi.StateType.SHOWING):
            out['offscreen'] = True
        if has(st, Atspi.StateType.FOCUSED):
            out['focused'] = True
        if has(st, Atspi.StateType.CHECKABLE) or out['role'] in ('checkbox', 'radiobutton'):
            out['toggle'] = 'on' if has(st, Atspi.StateType.CHECKED) else 'off'
        if has(st, Atspi.StateType.EXPANDABLE):
            out['expand'] = 'expanded' if has(st, Atspi.StateType.EXPANDED) else 'collapsed'
        if has(st, Atspi.StateType.SELECTED):
            out['selected'] = True
    patterns = []
    action = acc.get_action_iface()
    if action is not None and action.get_n_actions() > 0:
        patterns.append('invoke')
    text = acc.get_editable_text_iface()
    value = acc.get_value_iface()
    if text is not None or value is not None:
        patterns.append('value')
    if 'toggle' in out:
        patterns.append('toggle')
    if 'expand' in out:
        patterns.append('expand')
    if patterns:
        out['patterns'] = patterns
    if value is not None:
        try:
            out['value'] = value.get_current_value()
        except Exception:  # noqa: BLE001
            pass
    elif text is not None and 'password' not in (acc.get_role_name() or ''):
        try:
            content = acc.get_text_iface().get_text(0, -1)
            if content:
                out['value'] = content[:400]
        except Exception:  # noqa: BLE001
            pass
    return out


def walk(win, max_depth, max_nodes, match=None, transform=None):
    nodes = []
    truncated = [False]

    def visit(acc, depth, parent, path, transform):
        if len(nodes) >= max_nodes:
            truncated[0] = True
            return
        transform = below(acc, transform)
        index = parent
        if match is None or match(acc):
            nodes.append(node(acc, depth, parent, path, transform))
            index = len(nodes) - 1
        if depth >= max_depth:
            return
        for i, child in enumerate(children(acc)):
            visit(child, depth + 1, index, '%s.%d' % (path, i) if path else str(i), transform)
    visit(win, 0, -1, '', transform)
    return nodes, truncated[0]


def resolve(win, rid, transform=None):
    """(element, its transform) at the index path rid: the same rule down the path as walk()."""
    acc = win
    for part in (rid.split('.') if rid else []):
        kids = children(acc)
        index = int(part)
        if index >= len(kids):
            raise Fail('not_found', 'The element is gone (the UI changed). Observe again with computer.ui_tree.')  # before acting: recipes/replay.ts MOVED
        acc = kids[index]
        transform = below(acc, transform)
    return acc, transform


def do_action(acc, names):
    action = acc.get_action_iface()
    if action is None:
        return False
    count = action.get_n_actions()
    wanted = [n.lower() for n in names]
    for i in range(count):
        if (action.get_action_name(i) or '').lower() in wanted:
            return bool(action.do_action(i))
    if count and not names[0].startswith('expand'):
        return bool(action.do_action(0))
    return False


def center(acc, transform=None):
    rect = mapped_rect(acc, transform)
    if not rect or rect[2] <= 0 or rect[3] <= 0:
        raise Fail('unavailable', 'This element has no position on the screen. Scroll it into view first.')
    return rect[0] + rect[2] // 2, rect[1] + rect[3] // 2


_BUS = []  # [the id of the accessibility bus as the helper started, None when none answered]: libatspi keeps that connection


def bus_id():
    """The guid of the accessibility bus that takes a connection now. A restarted bus keeps its socket path but has a new
    guid; only dbus-daemon also writes it into the address (dbus-broker does not), so it is read from the connection."""
    from gi.repository import Gio
    address = Gio.bus_get_sync(Gio.BusType.SESSION, None).call_sync(
        'org.a11y.Bus', '/org/a11y/bus', 'org.a11y.Bus', 'GetAddress', None, None, Gio.DBusCallFlags.NONE, 2000, None).unpack()[0]
    flags = Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION
    connection = Gio.DBusConnection.new_for_address_sync(address, flags, None, None)
    guid = connection.get_guid()
    connection.close_sync(None)
    return guid


def remember_bus():
    try:
        _BUS[:] = [bus_id()]
    except Exception:  # noqa: BLE001 - require_bus() says what is wrong once something is read
        _BUS[:] = [None]


def require_bus():
    """Raises when the window list cannot be trusted: the bus restarted under this process, or none answers and the
    desktop is empty (a headless desktop without applications is empty too, and that is a real answer)."""
    try:
        current = bus_id()
    except ImportError:
        return
    except Exception as error:  # noqa: BLE001 - whatever fails here, nothing can be read
        if children(Atspi.get_desktop(0)):
            return
        raise Fail('unavailable', "The desktop's accessibility bus cannot be reached, so no window can be listed or read (screenshots still work). "
                   'Run "systemctl --user restart at-spi-dbus-bus.service", or ask the person to log out and in: never close their apps '
                   'or session yourself. Apps already open stay invisible until they are reopened. (%s)' % str(error)[:160])
    if _BUS and current != _BUS[0]:
        failure = Fail('unavailable', "The desktop's accessibility bus restarted. List the windows again. Apps that were already open "
                       'stay invisible until they are reopened.')
        failure.stale = True
        raise failure


def windows_list():
    require_bus()
    out = []
    for hwnd, win, app, pid in windows_raw():
        st = states(win)
        item = {'hwnd': hwnd, 'title': win.get_name() or '', 'process': app.get_name() or '', 'pid': pid,
                'minimized': has(st, Atspi.StateType.ICONIFIED), 'foreground': has(st, Atspi.StateType.ACTIVE), 'app': pid in APP}
        rect = mapped_rect(win, window_transform(win, pid))
        if rect:
            item['rect'] = rect
        out.append(item)
    return out


def tree(a, search=False):
    hwnd = a.get('hwnd')
    item = window_by_id(int(hwnd)) if hwnd else foreground()
    if item is None:
        require_bus()
        raise Fail('not_found', 'No window is in front. Name one (window).')
    hwnd, win, app, pid = item
    transform = window_transform(win, pid)
    if search:
        name, aid, role = (a.get('name') or '').lower(), a.get('aid'), a.get('role')
        nodes, truncated = walk(win, MAX_DEPTH, 4000, lambda e: (not name or name in (e.get_name() or '').lower()) and (not role or role_of(e) == role)
                                and (not aid or (getattr(e, 'get_accessible_id', lambda: '')() or '') == aid), transform)
        limit = max(1, min(100, int(a.get('max') or 20)))
        return {'hwnd': hwnd, 'nodes': nodes[:limit], 'truncated': truncated or len(nodes) > limit}
    nodes, truncated = walk(win, max(1, min(MAX_DEPTH, int(a.get('depth') or 12))), max(20, min(MAX_NODES, int(a.get('maxNodes') or 400))), transform=transform)
    return {'hwnd': hwnd, 'title': win.get_name() or '', 'nodes': nodes, 'truncated': truncated}
