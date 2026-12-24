import socket, sys, time
import numpy as np
sys.path.insert(0, 'probe')
from cable import Cable, RATE, STEP
import inspect, re
# the cable has a door of its own: run 8 lost every lit case because server.mjs had taken 8125 for the phone's own hearing
own = inspect.signature(Cable.__init__).parameters['port'].default
taken = {int(one) for one in re.findall(r'\.listen\((\d+)', open('probe/server.mjs', encoding='utf8').read())}
phone = open('apps/android/app/src/main/java/com/teydralab/autark/android/phoneuse/CableMic.java', encoding='utf8').read()
assert taken and own not in taken and f'"10.0.2.2", {own})' in phone, (own, taken)
c = Cable(port=8199)
assert c.play(np.full(RATE * 2, 5000.))[1], 'nobody there must be a fault'
s = socket.create_connection(('127.0.0.1', 8199)); s.settimeout(.2)
got, stop = bytearray(), [False]
import threading
def read():
    while not stop[0]:
        try: got.extend(s.recv(4096))
        except OSError: pass
threading.Thread(target=read, daemon=True).start()
assert c.there(5)
n0 = time.time(); before = len(got)
end, fault = c.play(np.full(RATE, 5000.))
took = time.time() - n0
time.sleep(.3)
a = np.frombuffer(bytes(got[:len(got) // 2 * 2]), '<i2')
loud = np.abs(a) > 2000
print('fault', repr(fault), 'took', round(took, 2), 'loud samples', loud.sum(), 'std of the room', a[~loud].std().round(1), 'zeros in a row fine', (a == 0).mean().round(3))
assert not fault and abs(loud.sum() - RATE) < 5 and 1.2 < took < 1.7
s.close(); stop[0] = True; time.sleep(1); assert not c.there(2)
s = socket.create_connection(('127.0.0.1', 8199)); assert c.there(4); print('plugged in again: ok')
