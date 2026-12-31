import json, re, sys

best = None
for runtime, devices in json.load(sys.stdin)["devices"].items():
    m = re.search(r"iOS-(\d+)-(\d+)", runtime)
    for d in devices if m else []:
        if d["name"].startswith("iPhone"):
            key = (int(m[1]), int(m[2]), "Pro" in d["name"], d["name"])
            if best is None or key > best[0]:
                best = (key, d["udid"])
print(best[0], file=sys.stderr)
print(best[1])
