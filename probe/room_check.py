# THROWAWAY: does the room tell the rig's own faults from a phone that did not hear? A stand-in for the emulator: python probe/room_check.py
import sys, threading, time
from concurrent.futures import Future
from room import RATE, Room

bad = 0


def same(name, got, want):
    global bad
    bad += got != want
    print(('ok   ' if got == want else 'BAD  ') + name + ('' if got == want else f': {got!r}, not {want!r}'))


class Call(Future):
    """Like a gRPC call: cancel() ends it at once on this side."""
    def __init__(self, over):
        super().__init__()
        self.over = over

    def cancel(self):
        self.over.set()
        return super().cancel()


class Emulator:
    """One stream only, as the real one. eats: takes the packets; ends: ends the call after them; breaks: after so many; lets_go: seconds after a cancel."""
    def __init__(self, eats=True, ends=True, breaks=None, lets_go=0.4):
        self.eats, self.ends, self.breaks, self.lets_go = eats, ends, breaks, lets_go
        self.taken, self.refused, self.got = False, 0, []

    def inject(self, packets):
        over = threading.Event()
        call = Call(over)
        if self.taken:
            self.refused += 1
            call.set_exception(RuntimeError('There can be only one microphone active'))
            return call
        self.taken = True

        def work():
            count = 0
            if self.eats:
                for one in packets:
                    count += 1
                    if over.is_set() or count == self.breaks:
                        break
                    self.got.append(one)
            if self.breaks and count == self.breaks:
                self.taken = False
                call.set_exception(RuntimeError('gone'))
                return
            if not (self.eats and self.ends):
                over.wait(20)
                time.sleep(self.lets_go)
            self.taken = False
            if not call.done():
                call.set_result(None)
        threading.Thread(target=work, daemon=True).start()
        return call


clip, said = b'\x84\x03' * int(0.6 * RATE), []
around = lambda sound, before, after: bytes(2 * int(before * RATE)) + sound + bytes(2 * int(after * RATE))
room = lambda emulator, **more: Room(emulator.inject, lambda sound: sound, around, said.append, **more)

good = Emulator(); one = room(good)
began = time.time(); end = one.play(clip)
same('a clip that got in has no fault', one.trouble(), '')
same('and all of it was handed over', sum(map(len, good.got)) // 2, int(1.5 * RATE))
same('its last word is over after the silence before it and the clip', 0.6 <= end - began <= 1.1, True)
same('the emulator had it a moment later', 0 <= one.late() <= 0.8, True)
one.play(clip)
same('a second one, too, and nothing was refused', (one.trouble(), good.refused), ('', 0))

stuck = Emulator(ends=False); one = room(stuck)
one.play(clip)
same('one that sticks is the rig\'s fault', one.trouble(0.3), 'the sound stuck in the emulator')
same('and has no time', one.late(), None)
stuck.ends = True
one.play(clip)
same('the next one waits until the emulator lets go of it', (one.trouble(), stuck.refused > 0), ('', True))

one = room(Emulator(ends=False)); one.play(clip); one.close()
same('closed at once, nothing is left', one.live, None)

busy = Emulator(); busy.taken = True; one = room(busy, patience=0.5)
one.play(clip)
same('a microphone somebody else holds', one.trouble(), 'the microphone was still taken')
one = room(Emulator(breaks=30)); one.play(clip)
same('a stream that breaks off', one.trouble(), 'the stream broke off')
one = room(Emulator(eats=False), slack=0.3); one.play(clip)
same('nobody takes it', one.trouble(), 'nobody took the sound')
print(f'{bad} BAD' if bad else 'the room stands')
sys.exit(1 if bad else 0)
