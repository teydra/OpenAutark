// The native ring lifetime is independent of where the call is shown (card, expanded screen or shade).
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class IncomingCalls<T> {
    private static final class Entry<T> {
        final T call;
        final long ends;
        Entry(T call, long ends) { this.call = call; this.ends = ends; }
    }

    private final Map<String, Entry<T>> rings = new LinkedHashMap<>();

    boolean add(String id, T call, long now, long left) {
        if (left <= 0 || rings.containsKey(id)) return false;
        rings.put(id, new Entry<>(call, now + left));
        return true;
    }

    long left(String id, long now) {
        Entry<T> entry = rings.get(id);
        return entry == null ? 0 : Math.max(0, entry.ends - now);
    }

    T get(String id, long now) {
        Entry<T> entry = rings.get(id);
        return entry != null && now < entry.ends ? entry.call : null;
    }

    T latest(long now) {
        T shown = null;
        for (Entry<T> entry : rings.values()) if (now < entry.ends) shown = entry.call;
        return shown;
    }

    T remove(String id) {
        Entry<T> entry = rings.remove(id);
        return entry == null ? null : entry.call;
    }
    List<String> ids() { return new ArrayList<>(rings.keySet()); }
}
