// Owns: which public relays the app uses (apps/desktop/src/shared/link/find/relays-v1.json, put into the app by its build) and how
// much of them (29.12.2026): at how many an inbox stands, to how many a message goes, how fast. All of these numbers stand only here.
// Never: a connection (Lines).
package com.teydralab.autark.android.relay.find;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

public final class Relays {
    /** The file in the app's assets. */
    public static final String ASSET = "find/relays-v1.json";
    /** The number of the list a `hello` names. */
    static final int LIST = 1;
    /** An inbox stands at the first 3 of its order that answer; whoever writes to it sends to the first 5 that answer. */
    static final int STAND = 3, SEND = 5;
    /** Other people's free servers: one event per second and server, 60 a minute. */
    static final long EVERY_MS = 1_000, MINUTE_MS = 60_000;
    static final int PER_MINUTE = 60;
    /** More than this on one topic in a minute is a flood: the rest of it is dropped unread. */
    static final int FLOOD = 60;
    /** Events a minute opened per topic at one relay. Far above FLOOD: who only watches a topic must not crowd out a real knock. */
    static final int OPENED = 600;
    static final int TOPICS_PER_FILTER = 100;

    private static final Pattern HOST = Pattern.compile("[a-z0-9][a-z0-9.-]{2,252}(:[0-9]{1,5})?");

    private Relays() {}

    /** The hosts of a list; throws when it is none, since the app ships it itself. */
    public static List<String> read(byte[] json) {
        List<Object> list = Strict.list(Strict.read(new String(json, java.nio.charset.StandardCharsets.UTF_8)));
        if (list == null || list.isEmpty()) throw new IllegalArgumentException("no list of relays");
        List<String> hosts = new ArrayList<>();
        for (Object host : list) {
            if (!(host instanceof String) || !HOST.matcher((String) host).matches()) throw new IllegalArgumentException("no relay: " + host);
            hosts.add((String) host);
        }
        return Collections.unmodifiableList(hosts);
    }
}
