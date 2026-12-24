# THROWAWAY: what the emulator's microphone hears, and whether a clip really got in (task 2.1.169). Nothing in here needs an emulator:
# base.py hands in the way into it and the sound as 16 bit samples, room_check.py a stand-in.
import subprocess, threading, time

RATE, STEP = 16000, 640  # samples a second; bytes a packet, 20 ms
SECOND = 2 * RATE  # bytes
QUIET = 0.3  # seconds before a clip, twice as long after it


class Room:
    """What the microphone hears: silence, and each clip through a stream of its own. One stream for the whole run queued what nobody
    recorded, so a sentence came a minute late; the emulator's real-time mode brought no sound at all (run 51005775898).
    The emulator has one stream only, lets go of a cancelled one a moment later, and ends one when it has taken everything in."""
    def __init__(self, inject, packet, samples, note=print, patience=10, slack=15):
        self.inject, self.packet, self.samples, self.note, self.patience, self.slack = inject, packet, samples, note, patience, slack
        self.live, self.host = None, False
        self.fault, self.ended, self.due = '', None, 0.0
        self.cable, self.wired = None, False  # cable.py: the lit phone's sound, past the emulator's own microphone

    def close(self):
        """The clip before is over, also where the emulator never took it in."""
        if self.live and not self.live.done():
            self.live.cancel()
            self.note('room: the clip before was still in there, cancelled')
        self.live = None

    def play(self, sound):
        """Plays now, returns when its last sound was over. fault says what the rig did wrong so far, trouble() what came of it."""
        self.close()
        self.fault, self.ended = '', None
        if self.wired:
            self.due, self.fault = self.cable.play(sound)
            self.ended = self.due
            return self.due
        whole = self.samples(sound, QUIET, 2 * QUIET)
        if self.host:  # the null sink 'room', whose monitor is the emulator's microphone
            try:
                subprocess.run(['paplay', '--raw', '--device=room', f'--rate={RATE}', '--channels=1', '--format=s16le', '--latency-msec=60'], input=whole, timeout=len(whole) / SECOND + 20, check=True)
            except (subprocess.SubprocessError, OSError) as error:
                self.fault = f'the sound did not play: {type(error).__name__}'
            self.ended = time.time()
            self.due = self.ended - 2 * QUIET
            return self.due

        def packets(began, handed):
            for at in range(0, len(whole), STEP):
                yield self.packet(whole[at:at + STEP])
                ahead = (at + STEP) / SECOND - (time.time() - began) - 0.1
                if ahead > 0:
                    time.sleep(ahead)
            handed.set()

        until = time.time() + self.patience
        while True:
            handed = threading.Event()
            live = self.inject(packets(time.time(), handed))
            time.sleep(0.2)
            if not live.done() or handed.is_set():
                break
            why = str(live.exception()).replace('\n', ' ')[:200]
            self.note('room: not taken: ' + why)
            if time.time() > until:
                self.fault = 'the microphone was still taken'
                self.due = time.time()
                return self.due
        self.live = live
        live.add_done_callback(lambda _: setattr(self, 'ended', time.time()))
        over = time.time() + len(whole) / SECOND + self.slack
        while not handed.is_set() and not live.done() and time.time() < over:
            time.sleep(0.02)
        if not handed.is_set():
            self.fault = 'the stream broke off' if live.done() else 'nobody took the sound'
            self.note('room: ' + self.fault)
        self.due = time.time() - 2 * QUIET
        return self.due

    def trouble(self, seconds=3):
        """The rig's own fault with the last clip, '' when the emulator took all of it in; waits this long for that."""
        until = time.time() + seconds
        while not self.fault and self.live and not self.live.done() and time.time() < until:
            time.sleep(0.05)
        if not self.fault and self.live:
            if not self.live.done():
                self.fault = 'the sound stuck in the emulator'
            elif self.live.cancelled() or self.live.exception():
                self.fault = 'the stream broke off'
        return self.fault

    def late(self):
        """Seconds from the clip's last sound until the emulator had it all (0.6 of them are the silence after it); None where it never had."""
        return None if self.fault or self.ended is None else round(self.ended - self.due, 1)
