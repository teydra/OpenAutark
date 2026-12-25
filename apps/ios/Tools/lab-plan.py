"""plan.py <file.xctestrun> <steps>: puts the steps of the next run into a built test, without building it again."""
import plistlib
import sys

path, steps = sys.argv[1], sys.argv[2]
with open(path, "rb") as f:
    run = plistlib.load(f)
targets = [t for c in run.get("TestConfigurations", []) for t in c["TestTargets"]] or [v for k, v in run.items() if not k.startswith("__")]
for target in targets:
    for key in ("EnvironmentVariables", "TestingEnvironmentVariables"):
        target.setdefault(key, {})["LAB_PLAN"] = steps
with open(path, "wb") as f:
    plistlib.dump(run, f)
print(f"{len(targets)} test target(s) take: {steps}")
