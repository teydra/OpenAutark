import sys

# Only for our simulator: "provisional" notifications are granted without a prompt nobody is there to tap.
path = sys.argv[1]
text = open(path, encoding="utf-8").read()
old = "center.requestAuthorization(options: [.alert, .sound, .badge])"
assert text.count(old) == 1, "permission request not found once"
open(path, "w", encoding="utf-8", newline="\n").write(text.replace(old, "center.requestAuthorization(options: [.alert, .sound, .badge, .provisional])"))
