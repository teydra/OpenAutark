// Owns: what My ID needs of the phone's sockets on its own network, so that a test can stand in their place.
// Never: the words (NearWords), whom they are for (Near).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Pipe;
import java.util.List;
import java.util.function.Consumer;

interface Net {
    /** What comes in, all of it on My ID's thread. */
    interface Hears {
        /** Lines are taken on this port from now on. */
        void listens(int port);
        void message(byte[] data, String address, int port);
        /** Somebody at this address opened a line. `proven` hears once whether a known key was proved; until then the line takes one of LanNet.MAX_OPEN places. */
        void incoming(Pipe pipe, String address, Consumer<Boolean> proven);

        /** Whether whoever opens a line with this path may ask to join; if not, it gets no answer at all. */
        default boolean asks(String target) { return false; }
        /** One more of them from this address; false: too often. */
        default boolean takes(String address) { return false; }
        /** One of them was sent away because the places are taken. */
        default void full(String address) { }
        /** One of them is here. Its line keeps its place until it is closed. */
        default void asked(Pipe pipe, String address) { pipe.close(); }
    }

    void start(Hears hears);
    /** To every device here, from a port of this phone's own. */
    void ask(byte[] message);
    /** To one device, from the port of all (NearWords.PORT). */
    void answer(byte[] message, String address, int port);
    /** `then` hears once: a pipe, or null when nothing opens there. `over` hears when that way is closed again, or never opened. */
    void dial(String address, int port, Consumer<Pipe> then, Runnable over);
    /** Only asks (joining): a port of its own for its question and what answers it. No door, and nobody else's question is heard. */
    void search(Hears hears);
    /** The same way to one path there; no message that comes on it is longer than `most`. */
    void dial(String address, int port, String path, int most, Consumer<Pipe> then);
    void stop();
    /** This phone's own addresses in the networks here, as they were at the last start or `look`. */
    List<String> own();
    /** The network may be another one. */
    void look();

    /** Whether an address belongs to a network at home: private, link-local or this device, and no port of the system's own. */
    static boolean here(String address, int port) {
        if (address == null || port < 1024 || port > 65_535) return false;
        String[] parts = address.split("\\.", -1);
        if (parts.length != 4) return false;
        int[] at = new int[4];
        for (int i = 0; i < 4; i++) {
            if (!parts[i].matches("\\d{1,3}")) return false;
            at[i] = Integer.parseInt(parts[i]);
            if (at[i] > 255) return false;
        }
        return at[0] == 10 || at[0] == 127 || at[0] == 172 && at[1] >= 16 && at[1] <= 31 || at[0] == 192 && at[1] == 168 || at[0] == 169 && at[1] == 254;
    }
}
