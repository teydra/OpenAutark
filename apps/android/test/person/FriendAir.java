// Test helper: what carries the friends' messages (FriendPost) between devices that run here (29.12.2026), without a relay and on the test's one
// clock. As relay/Texts it keeps the order for each device, reads nothing from a device it does not listen to, confirms what was refused and
// brings again what could not be kept; messages that count only for a while go beside the others. What waits is in memory alone, so a device
// that starts anew has only what Friends says again.
// Owns: who can be reached, what gets lost, what each device was told. Never: who may say what.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class FriendAir {
    private static final long AGAIN_MS = 10_000;

    private final Time time;
    private final Map<String, Post> posts = new HashMap<>();
    /** Devices whose app is closed or that have no network, by key. */
    private final Set<String> off = new HashSet<>();
    /** What these confirm does not come back. */
    final Set<String> unheard = new HashSet<>();
    /** Everything that was read, as `<word> <KEPT|LATER|REFUSED>`, by `from|to`. */
    private final Map<String, List<String>> read = new HashMap<>();

    FriendAir(Time time) { this.time = time; }

    FriendPost post(String me, FriendPost.To to) {
        Post post = new Post(me, to);
        posts.put(me, post);
        stirs();
        return post;
    }

    void off(String... keys) { Collections.addAll(off, keys); }
    void on(String... keys) { for (String key : keys) off.remove(key); stirs(); }

    /** What `to` read from `from` since the last question. */
    List<String> words(String from, String to) {
        List<String> words = read.remove(from + "|" + to);
        return words == null ? new ArrayList<>() : words;
    }

    /** The words that wait at `from` for `to`. */
    List<String> waiting(String from, String to) {
        List<String> words = new ArrayList<>();
        for (Waits one : posts.get(from).of(to)) words.add(one.word());
        return words;
    }

    private void stirs() { for (Post post : new ArrayList<>(posts.values())) time.post(post::goes); }

    private static final class Waits {
        final String id, msg;
        final long until;
        Waits(String id, String msg, long until) { this.id = id; this.msg = msg; this.until = until; }
        String word() { return String.valueOf(((Map<?, ?>) Json.object(msg).get("body")).get("w")); }
    }

    private final class Post implements FriendPost {
        private final String me;
        private final To to;
        private final Map<String, List<Waits>> waits = new LinkedHashMap<>();
        private Set<String> listens = Collections.emptySet();
        private boolean closed, again;

        Post(String me, To to) { this.me = me; this.to = to; }

        List<Waits> of(String key) { return waits.computeIfAbsent(key, none -> new ArrayList<>()); }

        @Override public void listen(Set<String> keys) { listens = new HashSet<>(keys); stirs(); }
        @Override public boolean send(String key, String id, Map<String, Object> msg, long until) {
            for (Waits one : of(key)) if (one.id.equals(id)) return true;
            of(key).add(new Waits(id, Json.write(msg), until));
            time.post(this::goes);
            return true;
        }
        @Override public void forget(String key) { waits.remove(key); }
        @Override public long seconds() { return time.at / 1000; }
        @Override public void close() { closed = true; }

        private boolean reaches(String key) {
            Post other = posts.get(key);
            return !closed && other != null && !other.closed && !off.contains(me) && !off.contains(key) && listens.contains(key) && other.listens.contains(me);
        }

        private void goes() {
            for (String key : new ArrayList<>(waits.keySet())) {
                of(key).removeIf(one -> one.until != 0 && one.until <= seconds());
                boolean stands = false;
                for (Waits one : new ArrayList<>(of(key))) {
                    if (stands && one.until == 0 || !reaches(key) || !of(key).contains(one)) continue;
                    if (!arrives(key, one) && one.until == 0) stands = true;
                }
            }
        }

        /** False: it is still here. */
        private boolean arrives(String key, Waits one) {
            Read how;
            try { how = posts.get(key).to.reads(me, Json.object(one.msg)); } catch (RuntimeException broken) { how = Read.LATER; }
            read.computeIfAbsent(me + "|" + key, none -> new ArrayList<>()).add(one.word() + " " + how);
            if (how == Read.LATER || unheard.contains(key)) {
                if (!again) time.set(() -> { again = false; goes(); }, AGAIN_MS);
                again = true;
                return false;
            }
            of(key).remove(one);
            time.post(() -> { if (!closed) to.sent(key, one.id); });
            return true;
        }
    }
}
