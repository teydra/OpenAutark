// The native binding lives in relay/rtc; a host test can provide the same data channel callbacks.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Pass;
import java.io.IOException;
import java.util.List;

public interface RtcEngine {
    /** Gather once. Null offer means we create the ordered "autark" channel and make the offer. */
    Peer start(String offer, List<String> localStun, Events events) throws IOException;

    /** The same, and also through the company PC of `pass` (null: straight only). */
    default Peer start(String offer, List<String> localStun, Pass pass, Events events) throws IOException { return start(offer, localStun, events); }

    interface Peer {
        String sdp();
        void accept(String answer) throws IOException;
        void close();
    }

    interface Events {
        void open(String label, RtcPipe.Wire wire);
        void message(byte[] data, boolean text);
        void closed();
    }
}
