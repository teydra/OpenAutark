// Owns: one pairing's way over the meeting server – the connection of this request's key (a new one when it ended meanwhile:
// choosing an account and typing the four digits take their time), the devices found under the code, and every sealed step to
// the one that was asked. A step that got no answer makes the next one start afresh: a new connection, since a phone that
// changed its network may still hold a dead one, and that same device looked up again, since an Autark that restarted has a
// new box key. A person's cancel ends all of it; only the word that the request ends still goes out (Pairing.end).
// Never: asks another device than the one it was made for, asks a server that wants fewer requests for more (RelayLink.Busy),
// or decides how long to go on – that is RemotePair's.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Map;

final class PairWay {
    private final String relay;
    private final byte[] seed;
    private final PhoneConnection.Pairing pairing;

    /** Connects at once: `seed` is this request's own key, which the connection of an earlier one does not speak for. */
    PairWay(String relay, byte[] seed, PhoneConnection.Pairing pairing) throws IOException {
        this.relay = relay;
        this.seed = seed;
        this.pairing = pairing;
        connect();
    }

    List<RelayLink.Found> find(PairTarget target) throws IOException { return up().find(target); }

    /** The way to `found`, a device of these nine digits. */
    RemotePair.Transport to(RelayLink.Found found, String digits) {
        RelayLink.Found[] device = { found };
        boolean[] lost = { false }; // both the pairing's own thread's: the thread of a cancel only sends its last word
        return (body, timeoutMs) -> {
            Map<String, Object> message = Json.map("op", "pair", "body", body);
            if ("remoteCancel".equals(body.get("kind"))) return (pairing.cancelled ? pairing.link : up()).request(device[0], message, timeoutMs);
            if (pairing.cancelled) throw new IOException("Cancelled.");
            if (lost[0]) {
                pairing.link.close();
                device[0] = again(device[0], digits);
                lost[0] = false;
            }
            try { return up().request(device[0], message, timeoutMs); }
            catch (RelayLink.Busy busy) { throw busy; }
            catch (IOException failed) { lost[0] = true; throw failed; }
        };
    }

    /** The same device as it waits there now. Its company's key goes along, so no other company with these digits is in the way;
     *  not among the few the server names: as it was known, its next answer decides. */
    private RelayLink.Found again(RelayLink.Found device, String digits) throws IOException {
        for (RelayLink.Found now : find(PairTarget.of(device.cert.company + "#" + digits))) if (now.fingerprint.equals(device.fingerprint)) return now;
        return device;
    }

    private RelayLink up() throws IOException {
        RelayLink link = pairing.link;
        if (link.isUp()) return link;
        link.close();
        return connect();
    }

    private RelayLink connect() throws IOException {
        RelayLink link = new RelayLink(seed, Collections.emptyMap(), new RelayLink.Events() {
            @Override public void presence(boolean online) {}
            @Override public void down(String reason) {}
        });
        pairing.link = link;
        if (pairing.cancelled) throw new IOException("Cancelled.");
        link.connect(relay);
        return link;
    }
}
