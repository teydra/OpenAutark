"""Checks probe.py on made-up sound and a made-up word list before it reads a gigabyte (throwaway): check.py <probe.py> <new archive>"""
import importlib.util, sys, tarfile, io, numpy as np
s = importlib.util.spec_from_file_location("probe", sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
rate = 32000; t = np.arange(rate * 4) / rate
for f in (90, 120, 200, 260):
    x = sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, 9)) * (.5 + .5 * np.sin(2 * np.pi * 3 * t)); print(f, round(m.pitch(x.astype(np.float32), rate), 1))
b = b"link,word,valid,speaker,gender\na,hey,True,s1,F\nb,firefox,True,s1,F\nc,autark,True,s2,M\n"
with tarfile.open(sys.argv[2], "w:gz") as tar:
    i = tarfile.TarInfo("de/train.csv"); i.size = len(b); tar.addfile(i, io.BytesIO(b))
m.words(sys.argv[2], "de")
