# THROWAWAY: the lit phone's sound. A room that is never silent, sent in real time to whoever listens (CableMic in the app), and the clips in it.
# Nothing in here needs an emulator: cable_check.py plugs itself in.
import socket, threading, time
import numpy as np

RATE, STEP = 16000, 320  # samples a second; samples a packet, 20 ms
AHEAD = 0.3  # seconds of quiet before a clip


class Cable:
    def __init__(self, port=8126, noise=12, seed=3):
        self.noise, self.dice, self.lock = noise, np.random.default_rng(seed), threading.Lock()
        self.plugs, self.clip, self.at, self.over = [], None, 0, threading.Event()
        self.plugged, self.unheard = 0, 0  # phones that ever came; packets of the clip with nobody there
        self.door = socket.create_server(('127.0.0.1', port))
        threading.Thread(target=self.let_in, daemon=True).start()
        threading.Thread(target=self.stream, daemon=True).start()

    def let_in(self):
        while True:
            plug, _ = self.door.accept()
            plug.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            plug.settimeout(.5)
            with self.lock:
                self.plugs.append(plug)
                self.plugged += 1

    def stream(self):
        began, sent = time.time(), 0
        while True:
            sound = self.dice.normal(0, self.noise, STEP)
            with self.lock:
                plugs = list(self.plugs)
                if self.clip is not None:
                    part = self.clip[self.at:self.at + STEP]
                    sound[:len(part)] += part
                    self.at += STEP
                    self.unheard += not plugs
                    if self.at >= len(self.clip):
                        self.clip = None
                        self.over.set()
            packet = np.clip(sound, -32768, 32767).astype('<i2').tobytes()
            for plug in plugs:
                try:
                    plug.sendall(packet)
                except OSError:
                    plug.close()
                    with self.lock:
                        self.plugs.remove(plug)
            sent += 1
            time.sleep(max(0, began + sent * STEP / RATE - time.time()))

    def there(self, seconds=20):
        """A phone listens on the cable, for a second at least."""
        until = time.time() + seconds
        while time.time() < until:
            with self.lock:
                had = list(self.plugs)
            time.sleep(1)
            with self.lock:
                if any(one in self.plugs for one in had):
                    return True
        return False

    def play(self, sound):
        """Plays now, returns when its last sound was over: that moment, and what the rig did wrong ('' for nothing)."""
        whole = np.concatenate([np.zeros(int(AHEAD * RATE)), np.asarray(sound, float)])
        with self.lock:
            self.clip, self.at, self.unheard = whole, 0, 0
            self.over.clear()
        done = self.over.wait(len(whole) / RATE + 15)
        fault = '' if done else 'the cable stood still'
        # the app itself opens its microphone anew between two turns, a moment only
        return time.time(), fault or ('nobody was on the cable for %.1f s of the sound' % (self.unheard * STEP / RATE) if self.unheard * STEP / RATE > .3 else '')
