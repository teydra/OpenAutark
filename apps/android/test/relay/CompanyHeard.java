// Owns: every message the companies' servers of these tests got from the phone (FakeWs, FakeMeeting), opened where it came sealed – for the
// one test that looks for something in it which no company may hear (person/PersonBesideTest). Off, nothing is kept.
package com.teydralab.autark.android.relay;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;

public final class CompanyHeard {
    private static final ConcurrentLinkedQueue<String> ALL = new ConcurrentLinkedQueue<>();
    private static volatile boolean on;

    private CompanyHeard() {}

    public static void begin() { ALL.clear(); on = true; }

    /** One character for each byte, so that bare bytes are found too. */
    public static List<String> end() { on = false; return new ArrayList<>(ALL); }

    static byte[] took(byte[] message) { if (on) ALL.add(new String(message, StandardCharsets.ISO_8859_1)); return message; }
}