package com.teydralab.autark.android.phonepc;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Leaves out of the phone's networks what one that ended left behind. Its address may stand on the interface a while longer, Android names
 * the network no more, and by the interface's name it would pass for a hotspot: the runtime would open a port on a Wi-Fi that is ending.
 * So an address one of Android's networks had counts only while Android names a network on that interface, until it was seen gone from it.
 * The address is remembered, not the interface alone: the phone's hotspot may come up on the same one hours later, and nothing reads the
 * networks in between.
 * Owns: which addresses Android's networks had. Never: reads the networks (AndroidPhone does) or takes two readings at once (PcRun sees to it).
 */
final class EndedNets {
    /** One reading. `up`: NetList.up(); `known`: Android's networks by interface, asked after it. */
    static final class Reading {
        final Map<String, List<String>> up;
        final Map<String, NetList.Known> known;
        Reading(Map<String, List<String>> up, Map<String, NetList.Known> known) { this.up = up; this.known = known; }
    }

    /** By interface, for each one a reading found: what Android's network there had and has not left since. Empty: nothing to leave out. */
    private final Map<String, Set<String>> had = new HashMap<>();

    /**
     * The runtime's list (NetList.json). `gone`: the interface of the network Android last said has ended, or null. It counts only where no
     * reading found that interface yet: the name still comes when a hotspot has long been there, and with a VPN on it is the VPN's.
     */
    String json(Reading now, String gone) {
        if (gone != null && !had.containsKey(gone)) had.put(gone, new HashSet<>(at(now, gone)));
        for (Map.Entry<String, Set<String>> one : had.entrySet()) one.getValue().retainAll(at(now, one.getKey()));
        Map<String, List<String>> left = new LinkedHashMap<>();
        for (String name : now.up.keySet()) {
            List<String> addresses = new ArrayList<>(at(now, name));
            if (now.known.containsKey(name)) had.put(name, new HashSet<>(addresses));
            else addresses.removeAll(had.computeIfAbsent(name, (none) -> new HashSet<>()));
            if (!addresses.isEmpty()) left.put(name, addresses);
        }
        return NetList.json(left, now.known, null);
    }

    private static List<String> at(Reading now, String name) {
        List<String> addresses = now.up.get(name);
        return addresses == null ? Collections.emptyList() : addresses;
    }
}
