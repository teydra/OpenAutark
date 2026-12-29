// Owns: when My ID runs on this phone (24.12.2026), as the desktop's runtime/person/start.ts: while the app is open or its background
// service runs (KeepAlive), from the first of them to the last. Off, nothing happens here: `made` is never asked, so there is no key, no
// file, no connection, no thread and no timer, and with() says that there is none.
// - One service at a time. Each start has a thread of its own, and a new one begins only after the one before it gave its key back.
// - What the app says comes from any thread and returns at once; the work is done on My ID's own thread.
// Never: what the service does (MyIdService), Android itself (Start).
package com.teydralab.autark.android.person;

import java.util.HashSet;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Supplier;

final class Running {
    /** What one start of My ID is made of. `end` comes last, after the service stopped. */
    static final class Made {
        final Timers thread;
        final Supplier<MyIdService> service;
        final Runnable end;
        Made(Timers thread, Supplier<MyIdService> service, Runnable end) { this.thread = thread; this.service = service; this.end = end; }
    }

    private static final class One {
        final Made made;
        /** On My ID's thread alone. Null: it could not be made, or it is over. */
        MyIdService service;
        One(Made made) { this.made = made; }
    }

    private final boolean on;
    private final Supplier<Made> made;
    private final Set<String> holders = new HashSet<>();
    private One one;
    /** One that ends right now. The next waits for it. */
    private One ending;

    Running(boolean on, Supplier<Made> made) { this.on = on; this.made = made; }

    /** A slot may be forgotten only once even the service giving back its key has ended. */
    synchronized boolean idle() { return one == null && ending == null && holders.isEmpty(); }

    /** `who` needs My ID from now on. True: it ran already. */
    synchronized boolean hold(String who) {
        if (!on) return false;
        holders.add(who);
        if (one != null) return true;
        if (ending == null) begin();
        return false;
    }

    /** `who` needs it no longer; with the last one it ends. */
    synchronized void let(String who) {
        if (!holders.remove(who) || !holders.isEmpty() || one == null) return;
        One last = one;
        one = null;
        ending = last;
        last.made.thread.set(() -> {
            try { if (last.service != null) last.service.stop(); }
            finally { last.service = null; last.made.end.run(); over(); }
        }, 0);
    }

    /** Gives the running service to `work`, on My ID's thread. False: there is none, and `work` never runs. */
    synchronized boolean with(Consumer<MyIdService> work) {
        One here = one;
        if (here == null) return false;
        here.made.thread.set(() -> { if (here.service != null) work.accept(here.service); }, 0);
        return true;
    }

    private void begin() {
        One next = new One(made.get());
        one = next;
        next.made.thread.set(() -> { next.service = next.made.service.get(); next.service.start(); }, 0);
    }

    private synchronized void over() {
        ending = null;
        if (!holders.isEmpty()) begin();
    }
}
