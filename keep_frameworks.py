import re, sys

path = sys.argv[1]
text = open(path, encoding="utf-8").read()
kept = re.sub(r"\n    postBuildScripts:\n.*?(?=\nschemes:)", "\n", text, flags=re.S)
assert kept != text, "strip step not found"
open(path, "w", encoding="utf-8").write(kept)
