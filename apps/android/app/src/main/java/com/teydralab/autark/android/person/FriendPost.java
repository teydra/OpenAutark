// Owns: what the friends (Friends) need of whatever carries single messages to a device without a link (29.12.2026): they hand a message
// over under an id, hear when that device has it, and read what comes. A stand-in for tests is test/person/FriendAir.
// It may keep what waits in memory only: Friends says again at each start what nobody confirmed.
// Never: who may say what (Friends), relays, sealing.
package com.teydralab.autark.android.person;

import java.util.Map;
import java.util.Set;

public interface FriendPost {
    /** `LATER`: it could not be kept now, it is to come again, and those after it wait. `REFUSED`: it never counts here. */
    enum Read { KEPT, LATER, REFUSED }

    /** Both on the thread of My ID. */
    interface To {
        /** The same message may come twice. A throw is LATER. */
        Read reads(String from, Map<String, Object> msg);
        /** The device `key` has the message `id`. */
        void sent(String key, String id);
    }

    interface Maker {
        /** `speaker` signs and makes the keys of each pair, until `close`. */
        FriendPost open(Speaker speaker, To to);
    }

    /** The devices a way is held to: every live one of every friend, and the person's own others. Each call replaces the set. */
    void listen(Set<String> keys);
    /** False: it is too long for this way. The same id for the same device again, while it waits, changes nothing. `until`: seconds since
        1970 by `seconds()`, past which it is dropped on both sides; such messages have a lane of their own. 0: it waits as long as it takes. */
    boolean send(String key, String id, Map<String, Object> msg, long until);
    /** Nothing that still waits for this device goes out. */
    void forget(String key);
    /** The time that `until` counts by. */
    long seconds();
    void close();

    /** Nothing goes out and nothing comes. */
    FriendPost NONE = new FriendPost() {
        @Override public void listen(Set<String> keys) {}
        @Override public boolean send(String key, String id, Map<String, Object> msg, long until) { return true; }
        @Override public void forget(String key) {}
        @Override public long seconds() { return System.currentTimeMillis() / 1000; }
        @Override public void close() {}
    };
}
