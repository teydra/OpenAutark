#!/usr/bin/env python3
"""The whole way in the Simulator: this script stands where the PC's link stands and gives the Autark app phone use steps
(App/HandProof.swift); Autark does them through its control part in other apps. Two apps: Settings (read, tap, back, scroll) and Safari
with a page of our own that counts what really arrived (tap, type, one drawn star, a swipe). Then Autark stays behind for a while and has
to answer still. Safari and the Home Screen are also used with the iPhone turned on its side. Red when a step did not do what it says.
usage: hand-proof.py --udid U --port P --token T --out DIR [--behind SECONDS]   (macOS; the control part and the app are installed)
Writes DIR/summary.md, DIR/times.json and the pictures Autark took. Never prints the token.
"""
import argparse, base64, functools, http.server, json, math, os, subprocess, sys, tempfile, threading, time

PAGE = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Hand proof</title>
<style>body{margin:0;font:18px -apple-system}#s{position:fixed;top:0;left:0;right:0;margin:0;padding:8px;background:#ff0;font-size:14px}
main{padding:50px 16px}input,button{font-size:20px;display:block;margin:12px 0;padding:8px}canvas{border:2px solid #000;touch-action:none;display:block}</style>
<p id=s role=status></p><main><button id=b>Count up</button><input id=i placeholder="Your name" aria-label="Your name" autocomplete=off autocorrect=off autocapitalize=off spellcheck=false>
<canvas id=c width=340 height=300 role=img aria-label="Drawing area"></canvas><div id=l></div></main><script>
let n=0,strokes=0,pts=[],down=false;const $=id=>document.getElementById(id),x=$('c').getContext('2d');
for(let k=1;k<=60;k++){const p=document.createElement('p');p.textContent='Line '+k;$('l').append(p)}
function say(){const X=pts.map(p=>p[0]),Y=pts.map(p=>p[1]);const box=pts.length?[Math.min(...X),Math.min(...Y),Math.max(...X),Math.max(...Y)].map(Math.round).join(' '):'none';
$('s').textContent='count='+n+';name='+$('i').value+';strokes='+strokes+';points='+pts.length+';box='+box+';scrolled='+Math.round(scrollY)}
$('b').onclick=()=>{n++;say()};$('i').oninput=say;$('i').onkeydown=e=>{if(e.key==='Enter')$('i').blur()};addEventListener('scroll',say);
const at=e=>{const r=$('c').getBoundingClientRect();return[e.clientX-r.left-2,e.clientY-r.top-2]};x.lineWidth=4;x.strokeStyle='#c00';
$('c').onpointerdown=e=>{down=true;strokes++;const p=at(e);pts.push(p);x.beginPath();x.moveTo(...p);say()};
$('c').onpointermove=e=>{if(!down)return;for(const q of(e.getCoalescedEvents?.()??[e])){const p=at(q);pts.push(p);x.lineTo(...p)}x.stroke();say()};
$('c').onpointerup=$('c').onpointercancel=()=>{down=false;say()};say()</script>"""


class Quiet(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = PAGE.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


class Refused(Exception):
    pass


class Autark:
    """The app, as its PC sees it: one step in, one answer out."""

    def __init__(self, folder, out):
        self.folder, self.out, self.n, self.times, self.shots = folder, out, 0, [], 0

    def ask(self, op, args=None, wait=30, job="proof", note=""):
        self.n += 1
        name = "s%d" % self.n
        step = os.path.join(self.folder, "step.json")
        with open(step + ".new", "w") as f:
            json.dump({"id": name, "op": op, "args": args or {}, "job": job, "by": "Proof"}, f)
        began = time.monotonic()
        os.replace(step + ".new", step)
        answer = os.path.join(self.folder, name + ".answer")
        while not os.path.exists(answer):
            if time.monotonic() - began > wait:
                raise Refused("%s: no answer in %d s" % (op, wait))
            time.sleep(0.01)
        ms = round((time.monotonic() - began) * 1000)
        with open(answer) as f:
            reply = json.load(f)
        os.remove(answer)
        error = reply.get("error")
        self.times.append({"op": op, "note": note, "ms": ms, "autark": reply.get("autark"), "error": error})
        print("%-10s %5d ms  Autark %s  %s%s" % (op, ms, {0: "in front", 1: "between", 2: "behind"}.get(reply.get("autark")), note, "  " + json.dumps(error) if error else ""), flush=True)
        if error:
            raise Refused("%s: %s" % (op, error))
        return reply["result"]

    def picture(self, name):
        got = self.ask("screenshot", note=name)
        self.shots += 1
        with open(os.path.join(self.out, "%d-%s.jpg" % (self.shots, name)), "wb") as f:
            f.write(base64.b64decode(got["data"]))
        assert min(got["width"], got["height"]) > 300 and max(got["width"], got["height"]) > 600, "picture size"
        assert (got["width"] > got["height"]) == (got["screen"]["width"] > got["screen"]["height"]), "the picture lies otherwise than the screen: %s" % {k: v for k, v in got.items() if k != "data"}

    def nodes(self, note=""):
        return self.ask("ui_tree", note=note)["nodes"]


def words(node):
    return " ".join(str(node.get(k, "")) for k in ("text", "desc", "hint"))


def middle(node):
    left, top, right, bottom = node["bounds"]
    return {"x": (left + right) / 2, "y": (top + bottom) / 2}


def find(nodes, *names, exact=True, cls=None):
    for node in nodes:
        if node.get("bounds") and (cls is None or node.get("cls") == cls):
            for name in names:
                if (name in (node.get("text"), node.get("desc"), node.get("hint"))) if exact else name in words(node):
                    return node
    return None


def until(look, what, tries=30):
    for _ in range(tries):
        got = look()
        if got:
            return got
        time.sleep(0.5)
    raise AssertionError("never seen: " + what)


def page(app, note=""):
    """What the page itself counted."""
    node = find(app.nodes(note), "count=", exact=False)
    return dict(part.split("=", 1) for part in words(node).strip().split(";")) if node else None


def star(box, points=10):
    left, top, right, bottom = box
    x, y, r = (left + right) / 2, (top + bottom) / 2, min(right - left, bottom - top) * 0.4
    corners = [(x + (r if k % 2 == 0 else r * 0.42) * math.sin(k * math.pi / 5), y - (r if k % 2 == 0 else r * 0.42) * math.cos(k * math.pi / 5)) for k in range(11)]
    flat = []
    for (ax, ay), (bx, by) in zip(corners, corners[1:]):
        for k in range(points):
            flat += [round(ax + (bx - ax) * k / points, 1), round(ay + (by - ay) * k / points, 1)]
    return flat + [round(corners[0][0], 1), round(corners[0][1], 1)]


def missing(app):
    """An app that is not there: said at once, and the control part goes on (a launch would block it for a minute)."""
    try:
        app.ask("open", {"package": "com.example.none"}, note="an app that is not there")
    except Refused as told:
        assert "not_found" in str(told), told
    else:
        raise AssertionError("an app that is not there was opened")
    assert app.times[-1]["ms"] < 5000, app.times[-1]
    app.ask("state", note="right after it")


def settings(app):
    app.ask("open", {"app": "Settings"}, note="Settings")
    general = until(lambda: find(app.nodes("Settings"), "General"), "General in Settings")
    assert app.ask("state")["pkg"] == "com.apple.Preferences"
    app.ask("tap", middle(general), note="General")
    until(lambda: find(app.nodes("General"), "About"), "About")
    app.picture("settings-general")
    app.ask("key", {"key": "back"}, note="back")
    until(lambda: find(app.nodes("Settings again"), "General"), "General after back")
    # the same page the way Moonwalk works: look, touch what was seen, the new screen comes back in the same answer
    seen = app.ask("moon", {"still": True}, note="look")["screen"]
    row = next(k for k, node in enumerate(seen["nodes"]) if node.get("text") == "General" and node.get("bounds"))
    at = middle(seen["nodes"][row])
    done = app.ask("moon", {"act": "tap", "seen": seen["id"], "row": row, "x": round(at["x"]), "y": round(at["y"])}, note="tap and new screen")
    assert done["done"] and done["changed"] and any("About" in words(node) for node in done["screen"]["nodes"]), "moon: %s" % {k: v for k, v in done.items() if k != "screen"}


def safari(app, port):
    app.ask("open", {"url": "http://127.0.0.1:%d/" % port}, note="page in Safari")
    until(lambda: page(app, "Safari"), "the page", tries=120)  # a fresh Simulator took over 9 s to start Safari's web part (run 52972378365)
    app.ask("tap", middle(find(app.nodes(), "Count up")), note="button")
    until(lambda: (page(app) or {}).get("count") == "1", "count 1")
    nodes = app.nodes()
    assert not any(node.get("focused") for node in nodes), "a focus before a field was touched"
    app.ask("tap", middle(find(nodes, "Your name")), note="field")
    typed = "Anna 42 äöü"
    until(lambda: [words(node).strip() for node in app.nodes("focus") if node.get("focused")] == ["Your name"], "the focus on this field alone")
    app.ask("type", {"text": typed}, note="11 characters")
    until(lambda: (page(app) or {}).get("name") == typed, "the typed name")
    app.picture("safari-typed")
    app.ask("key", {"key": "enter"}, note="enter")
    time.sleep(1)
    area = until(lambda: find(app.nodes(), "Drawing area"), "the drawing area")
    state, flat = app.ask("state"), star(area["bounds"])
    app.ask("gesture", {"strokes": [{"t": 0, "d": 1500, "points": flat}], "expect": {"pkg": state["pkg"], "locked": False}}, note="a star of %d points" % (len(flat) // 2))
    drawn = until(lambda: (lambda p: p if p and p["strokes"] == "1" else None)(page(app)), "the stroke")
    app.picture("safari-star")
    scale = (area["bounds"][2] - area["bounds"][0]) / 344
    want = [round((min(flat[a::2]) if low else max(flat[a::2])) / scale - area["bounds"][a] / scale - 2) for low, a in ((1, 0), (1, 1), (0, 0), (0, 1))]
    got = [int(v) for v in drawn["box"].split()]
    print("star: %s points arrived, box %s, meant %s" % (drawn["points"], got, want), flush=True)
    assert int(drawn["points"]) >= 25 and all(abs(a - b) <= 6 for a, b in zip(got, want)), "the star is another one"
    screen = app.ask("ui_tree")["screen"]
    w, h = screen["width"], screen["height"]
    one = h / scale  # the page counts its scrolling in points, the hand its screen in pixels
    for _ in range(5):  # further than one screen: the box around the whole page is then above the screen, what is in it is not
        was = int(until(lambda: page(app), "the page while it scrolls", tries=10)["scrolled"])
        if was > one:
            break
        app.ask("swipe", {"x1": w / 2, "y1": h * 0.8, "x2": w / 2, "y2": h * 0.3, "durationMs": 300}, note="scroll")
        until(lambda: int((page(app) or {}).get("scrolled", "0")) > was + 100, "a scrolled page")
    assert int(until(lambda: page(app), "the page, one screen further", tries=10)["scrolled"]) > one, "never one screen further"
    app.picture("safari-scrolled")


def turn(key):
    """Turns the Simulator (its menu Device > Rotate Left is Cmd and the left arrow, 123; right is 124)."""
    subprocess.run(["osascript", "-e", 'tell application "Simulator" to activate', "-e", "delay 1",
                    "-e", 'tell application "System Events" to key code %d using {command down}' % key], check=True, timeout=30)
    time.sleep(2)


def lies_wide(app, note):
    screen = app.ask("ui_tree", note=note)["screen"]
    return screen["width"] > screen["height"]


def sideways(app):
    """Safari turns with the iPhone: the same page is dragged back to its top and its button tapped."""
    turn(123)
    until(lambda: lies_wide(app, "Safari on its side"), "a wide screen", tries=10)
    app.picture("safari-sideways")
    before = int(until(lambda: page(app), "the page after the turn")["scrolled"])
    screen = app.ask("ui_tree")["screen"]
    w, h = screen["width"], screen["height"]
    for _ in range(15):
        if int(until(lambda: page(app), "the page while it is dragged")["scrolled"]) <= 0:
            break
        app.ask("swipe", {"x1": w * 0.7, "y1": h * 0.4, "x2": w * 0.7, "y2": h * 0.85, "durationMs": 400}, note="back to the top, on its side")
        time.sleep(0.7)
    after = until(lambda: page(app), "the page at its top")
    assert int(after["scrolled"]) <= 0 < before, "dragged from %d to %s" % (before, after["scrolled"])
    app.ask("tap", middle(find(app.nodes(), "Count up")), note="button, on its side")
    until(lambda: int((page(app) or {}).get("count", "0")) == int(after["count"]) + 1, "one more count")
    turn(124)
    until(lambda: not lies_wide(app, "Safari upright between the sides"), "an upright screen", tries=10)
    turn(124)
    until(lambda: lies_wide(app, "Safari on its other side"), "a wide screen", tries=10)
    was = int(until(lambda: page(app), "the page on its other side")["scrolled"])
    app.ask("swipe", {"x1": w * 0.7, "y1": h * 0.85, "x2": w * 0.7, "y2": h * 0.4, "durationMs": 400}, note="down the page, on its other side")
    until(lambda: int((page(app) or {}).get("scrolled", "0")) > was + 50, "a page scrolled on its other side")
    app.picture("safari-other-side")


def main():
    p = argparse.ArgumentParser()
    for name in ("udid", "token", "out"):
        p.add_argument("--" + name, required=True)
    p.add_argument("--port", type=int, required=True)
    p.add_argument("--behind", type=int, default=60)
    a = p.parse_args()
    os.makedirs(a.out, exist_ok=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Quiet)
    threading.Thread(target=functools.partial(server.serve_forever), daemon=True).start()
    folder = tempfile.mkdtemp(prefix="hand-")
    app, failed = Autark(folder, a.out), ""
    for used in ("com.apple.Preferences", "com.apple.mobilesafari"):  # an earlier walk may have left them on another page
        subprocess.run(["xcrun", "simctl", "terminate", a.udid, used], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["xcrun", "simctl", "launch", a.udid, "com.teydralab.autark", "-AutarkHandProof", folder], check=True, stdout=subprocess.DEVNULL)
    try:
        wrong = app.ask("runner", {"port": a.port, "token": "0" * 64}, wait=60, note="a wrong secret")
        assert wrong["ready"] is False, "a wrong secret was accepted"
        until(lambda: app.ask("runner", {"port": a.port, "token": a.token}, note="set up")["ready"], "the control part", tries=120)
        settings(app)
        missing(app)
        safari(app, server.server_address[1])
        sideways(app)
        time.sleep(a.behind)
        still = app.ask("state", note="after %d s without a step, behind Safari" % a.behind)
        assert still["pkg"] == "com.apple.mobilesafari" and app.times[-1]["autark"] == 2, "Autark did not stay behind: %s" % still
        app.ask("key", {"key": "home"}, note="home")
        until(lambda: app.ask("state").get("home"), "the Home Screen")
        assert not lies_wide(app, "Home Screen, iPhone on its side"), "the Home Screen stays upright on an iPhone"
        app.picture("home-sideways")
        app.ask("tap", middle(find(app.nodes("Home Screen"), "Safari", cls="Icon")), note="an icon on the Home Screen")
        until(lambda: page(app, "Safari again"), "the page behind the tapped icon")
        turn(123)
        until(lambda: not lies_wide(app, "Safari upright again"), "an upright screen", tries=10)
        app.picture("icon-tapped")
        app.ask("done", note="the run is over")
    except (Refused, AssertionError, KeyError, TypeError, StopIteration) as error:
        failed = "%s: %s" % (type(error).__name__, error)
        try:
            app.picture("failed")
            with open(os.path.join(a.out, "failed-tree.json"), "w") as f:
                json.dump(app.nodes("failed"), f, indent=1)
        except (Refused, AssertionError, KeyError):
            subprocess.run(["xcrun", "simctl", "io", a.udid, "screenshot", os.path.join(a.out, "failed-simctl.png")], check=False)
    with open(os.path.join(a.out, "times.json"), "w") as f:
        json.dump(app.times, f, indent=1)
    lines = ["### Autark works in other apps through its control part: " + ("FAILED – " + failed if failed else "ok"), "", "| step | times | middle ms | longest ms |", "|---|---|---|---|"]
    for op in dict.fromkeys(t["op"] for t in app.times):
        ms = sorted(t["ms"] for t in app.times if t["op"] == op and not t["error"])
        if ms:
            lines.append("| %s | %d | %d | %d |" % (op, len(ms), ms[len(ms) // 2], ms[-1]))
    with open(os.path.join(a.out, "summary.md"), "w") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines), flush=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
