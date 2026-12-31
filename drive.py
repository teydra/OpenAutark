"""Drives the simulated iPhone through iCTRL and writes down what worked and how long it took."""
import base64, http.server, importlib.util, json, math, os, re, statistics, sys, threading, time

spec = importlib.util.spec_from_file_location("ictrl_rpc", sys.argv[1])
rpc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rpc)
OUT, HOST, rows, failed = sys.argv[2], "127.0.0.1:8200", [], []


def call(method, **params):
    t = time.perf_counter()
    r = rpc.call(HOST, method, params)
    ms = round((time.perf_counter() - t) * 1000)
    if "error" in r:
        raise RuntimeError(f"{method} {params}: {json.dumps(r['error'])[:400]}")
    return r["result"], ms


def step(name, fn):
    try:
        note, ok = fn(), True
    except (Exception, SystemExit) as e:
        note, ok = f"{type(e).__name__}: {e}"[:400], False
        failed.append(name)
    rows.append((name, ok, note))
    print(("OK   " if ok else "FAIL ") + name + " | " + str(note), flush=True)


def keep(name, value):
    with open(os.path.join(OUT, name + ".json"), "w") as f:
        json.dump(value, f, indent=1, ensure_ascii=False)


def shot(name):
    r, ms = call("screenshot", scale=1, format="jpeg", quality=0.6)
    data = next((v for v in r.values() if isinstance(v, str) and len(v) > 2000), None)
    if not data:
        raise RuntimeError(f"no picture in {list(r)}")
    raw = base64.b64decode(data.split(",")[-1])
    with open(os.path.join(OUT, name + ".jpg"), "wb") as f:
        f.write(raw)
    return f"{ms} ms, {len(raw) // 1024} KB"


def screen():
    return call("page_source", visible_only=True, max_children=50)


def start():
    t = time.time()
    while time.time() - t < 420:
        try:
            if rpc.whoami(HOST, 3):
                return f"answers after {time.time() - t:.0f} s"
        except Exception:
            pass
        time.sleep(2)
    raise RuntimeError("no answer on port 8200 in 7 minutes")


def pair():
    did = rpc.device_id_for(HOST, fresh=True)
    rpc.pair(HOST, "trial", False, store_key=rpc.device_store_key(did) if did else None)
    return "paired, encrypted"


def info():
    r, ms = call("device_info")
    keep("00-device-info", r)
    return f"{ms} ms"


def read(name, *wanted):
    r, ms = screen()
    keep(name, r)
    text = json.dumps(r, ensure_ascii=False)
    missing = [w for w in wanted if w not in text]
    if missing:
        raise RuntimeError(f"not on the screen: {missing}")
    return f"{ms} ms, {len(text)} characters, sees {list(wanted)}"


def tap(label, **more):
    r, find = call("find_element", element_id=label, **more)
    if r.get("ref"):
        r, ms = call("tap", ref=r["ref"])
    elif r.get("center_x") and r.get("center_y"):
        r, ms = call("tap", x=r["center_x"], y=r["center_y"])
    else:
        raise RuntimeError(f"no place for {label}: {json.dumps(r)[:300]}")
    return f"find {find} ms, tap with settling {ms} ms, {json.dumps(r.get('settle'))}"


def speed():
    reads = [screen()[1] for _ in range(5)]
    taps = [call("tap", x=200, y=70, settle=False)[1] for _ in range(5)]
    return f"read median {statistics.median(reads)} ms {reads}; bare tap median {statistics.median(taps)} ms {taps}"


def typing():
    call("launch_app", bundle_id="com.apple.MobileAddressBook")
    tap("Add")
    if "sliding your finger" in json.dumps(screen()[0]):
        tap("Continue")  # iOS shows this keyboard hint once on a new phone
    tap("First name", match="contains")
    r, ms = call("type", text="Moonwalk")
    if "Moonwalk" not in json.dumps(screen()[0]):
        raise RuntimeError("typed text is not on the screen: " + json.dumps(r)[:300])
    return f"typed in {ms} ms and read back"


PAGE = b"""<!doctype html><meta name=viewport content="width=device-width,initial-scale=1,user-scalable=no">
<style>body{margin:0;overflow:hidden;font:20px sans-serif}canvas{display:block;touch-action:none;background:#fff}</style>
<p id=n>strokes 0</p><canvas id=c width=440 height=600></canvas><script>
const c=document.getElementById("c"),g=c.getContext("2d"),n=document.getElementById("n");g.lineWidth=5;
let s=0,m=0,box;const at=e=>[e.offsetX,e.offsetY];
c.onpointerdown=e=>{s++;m=0;box=[1e9,1e9,-1e9,-1e9];g.beginPath();g.moveTo(...at(e))};
c.onpointermove=e=>{const[x,y]=at(e);m++;box=[Math.min(box[0],x),Math.min(box[1],y),Math.max(box[2],x),Math.max(box[3],y)];g.lineTo(x,y);g.stroke()};
c.onpointerup=()=>{n.textContent="strokes "+s+" moves "+m+" width "+Math.round(box[2]-box[0])+" height "+Math.round(box[3]-box[1])};
</script>"""


class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(PAGE)

    def log_message(self, *_):
        pass


def draw():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 8300), Page)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    call("open_url", url="http://127.0.0.1:8300/")
    for _ in range(20):
        if "strokes 0" in json.dumps(screen()[0]):
            break
        time.sleep(1)
    else:
        keep("04-drawing", screen()[0])
        raise RuntimeError("the drawing page did not open")
    # Safari's first-start tip slides in some seconds after the page, and its invisible layer takes every touch.
    quiet, closed = 0, 0
    for _ in range(40):
        if "PopoverDismissRegion" in json.dumps(screen()[0]):
            call("tap", x=402, y=702)
            quiet, closed = 0, closed + 1
        else:
            quiet += 1
        if quiet >= (4 if closed else 12):
            break
        time.sleep(1)
    else:
        keep("04-drawing", screen()[0])
        raise RuntimeError("Safari's tip did not close")
    points = [{"x": round(220 + 90 * math.cos(a * math.pi / 12)), "y": round(420 + 90 * math.sin(a * math.pi / 12))}
              for a in range(25)]
    _, ms = call("drag", points=points, duration=1)
    m = None
    for _ in range(8):  # the call can return before the stroke has ended
        m = re.search(r"strokes (\d+) moves (\d+) width (\d+) height (\d+)", json.dumps(screen()[0]))
        if m:
            break
        time.sleep(0.5)
    if not m:
        keep("04-drawing", screen()[0])
        raise RuntimeError("the page got no finished stroke")
    strokes, moves, width, height = map(int, m.groups())
    note = f"{strokes} stroke, {moves} moves, {width} x {height} points for a circle of 180, {ms} ms"
    if strokes != 1 or abs(width - 180) > 12 or abs(height - 180) > 12:
        raise RuntimeError(note)
    return note


step("runner answers", start)
if not failed:
    step("pairing", pair)
if not failed:
    step("device info", info)
    step("open Settings", lambda: f"{call('launch_app', bundle_id='com.apple.Preferences')[1]} ms")
    step("read Settings", lambda: read("01-settings", "General"))
    step("picture of Settings", lambda: shot("01-settings"))
    step("tap General", lambda: tap("General"))
    step("read General", lambda: read("02-general", "About"))
    step("speed", speed)
    step("picture after taps", lambda: shot("02-general"))
    step("type into Contacts", typing)
    step("picture of Contacts", lambda: shot("03-contacts"))
    step("draw one curve", draw)
    step("picture of the drawing", lambda: shot("04-drawing"))
    step("home", lambda: f"{call('home')[1]} ms")
    step("read the home screen", lambda: read("05-home", "Safari"))
with open(os.path.join(OUT, "result.md"), "w") as f:
    f.write("| step | ok | what |\n|---|---|---|\n")
    for a, b, c in rows:
        f.write(f"| {a} | {'yes' if b else 'NO'} | {str(c).replace('|', '/')} |\n")
sys.exit(1 if failed else 0)
