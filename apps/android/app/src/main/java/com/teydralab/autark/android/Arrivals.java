// Owns: what the app was opened with (an Intent) until the screen can take it: after a crash report, and after page storage that is
// wiped first. Each goes to `take` once, in the order it came, with the time it came. Pure, so a host test pins it.
// Never: looks into one (MainActivity.arrive does).
package com.teydralab.autark.android;

import java.util.ArrayDeque;
import java.util.function.ObjLongConsumer;

final class Arrivals<T> {
    private final ObjLongConsumer<T> take;
    private final ArrayDeque<Runnable> waiting = new ArrayDeque<>();
    private boolean ready;

    Arrivals(ObjLongConsumer<T> take) { this.take = take; }

    /** One came in: taken at once when the screen is ready, else as soon as it is. */
    void came(T one, long now) {
        if (one == null) return;
        if (ready) take.accept(one, now); else waiting.add(() -> take.accept(one, now));
    }

    /** The screen can take them now. */
    void ready() {
        ready = true;
        while (!waiting.isEmpty()) waiting.poll().run();
    }
}
