// Owns: FriendPost over the public relays (29.12.2026): the messages wait in relay/Texts, in a folder beside the friends, and go out under
// this phone's key of My ID (FoundOthers). A message that comes is read on My ID's thread while the thread of the texts waits for the answer,
// so that it is confirmed only once it is kept, and Friends stays with one thread.
// Never: who may say what (Friends), a link to a friend's device (relay/Found makes none for these keys).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Found;
import com.teydralab.autark.android.relay.Texts;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

final class FriendTexts implements FriendPost {
    static final String FOLDER = "texts";
    /** So long a message waits for My ID's thread; after that it comes again. */
    private static final long READS_SECONDS = 20;

    private final Texts texts;
    private final Found found;
    private final Timers timers;
    private final To to;
    private volatile boolean closed;

    /** Before the first follow() of `found`. */
    FriendTexts(Texts texts, Found found, Timers timers, To to) {
        this.texts = texts;
        this.found = found;
        this.timers = timers;
        this.to = to;
        texts.reads("friend", this::read);
        texts.onSent((key, id) -> timers.set(() -> { if (!closed) to.sent(key, id); }, 0));
        found.carries(texts);
    }

    private Texts.Read read(String from, Map<String, Object> msg) throws Exception {
        FutureTask<Read> reading = new FutureTask<>(() -> closed ? Read.LATER : to.reads(from, msg));
        if (closed || timers.set(reading, 0) == null) return Texts.Read.LATER;
        switch (reading.get(READS_SECONDS, TimeUnit.SECONDS)) { // too late, or it threw: that is LATER for Texts
            case KEPT: return Texts.Read.KEPT;
            case REFUSED: return Texts.Read.REFUSED;
            default: return Texts.Read.LATER;
        }
    }

    @Override public void listen(Set<String> keys) { found.writes(keys); }
    @Override public boolean send(String key, String id, Map<String, Object> msg, long until) { return texts.send(key, id, msg, until == 0 ? null : until); }
    @Override public void forget(String key) { texts.forget(key); }
    @Override public long seconds() { return found.seconds(); }
    /** The relays end with their owner (FoundOthers). */
    @Override public void close() { closed = true; }
}
