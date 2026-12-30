// Owns: what one device key of this phone has from the public relays (29.12.2026): a pipe to a device it knows, made without our
// server and not yet used; the addresses a PC says it has now; and when the meeting server may still be used beside them. A pair
// that has never heard each other there goes by the server as before, at the same time; one that has gets SERVER_MS first.
// Never: the handshake that says who is at the other end (its owner runs it on every pipe), a word's meaning, or the lines (Finding).
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Finder;
import com.teydralab.autark.android.relay.find.Pass;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Consumer;
import java.util.function.Function;

public final class Found {
    /** Whom the key belongs to: a company's connection or My ID. Each call may come from any thread and must not wait. */
    public interface Side {
        /** Something is ready for this device: take() or addresses(). */
        void ready(String fp);
        /** The other device made this connection and expects this side's answer. */
        void came(String fp, Pipe pipe);
        /** Any but `text` (Texts). `stored` once it is kept, or needs no keeping: then the other device stops saying it. */
        void word(String fp, Map<String, Object> word, Runnable stored);
        /** Someone unknown shows its rows; `stored` once the device is in the list. */
        default void row(String key, List<Object> rows, Runnable stored) {}
        default boolean knows(String key) { return false; }
    }

    /** A device to follow. `phone`: null when its kind is not known. `rows`: what shows it that this phone belongs to it, or null. `gone`: it was taken out, and hears this. */
    public static final class Peer {
        final String key;
        final Boolean phone;
        final List<Map<String, Object>> rows;
        final Map<String, Object> gone;

        public Peer(String key, Boolean phone, List<Map<String, Object>> rows, Map<String, Object> gone) {
            this.key = key;
            this.phone = phone;
            this.rows = rows;
            this.gone = gone;
        }
    }

    /** How long the relays have for a pair that knows them; with no line to any relay the server need not wait that long. */
    static final long SERVER_MS = 20_000, NO_LINE_MS = 5_000;
    /** A pipe nobody took ends: its other end waits for a handshake. An address is dialed while it is news. */
    private static final long PIPE_MS = 8_000, NEWS_MS = 60_000;

    /** Offers of one device answered at a time: the places for connections are few, and it may be one that was taken out and not told yet. */
    private static final int ANSWERS = 2;

    private static final class One {
        final String key, fp;
        final boolean texts;
        /** What is said to it of the texts that wait; the finder's thread only. */
        Set<String> saying = Collections.emptySet();
        /** `known`: heard over the relays at some time; `heard`: in this run. */
        boolean known, heard, linked;
        long since;
        Pipe pipe;
        List<String> addresses = Collections.emptyList();
        long addressesAt;
        /** Its offers that are being answered now. */
        int answers;

        One(String key, String fp, boolean texts) {
            this.key = key;
            this.fp = fp;
            this.texts = texts;
        }
    }

    private final Finding finding;
    private final Side side;
    private final String me;
    private final Finder finder;
    private final Map<String, One> byKey = new HashMap<>(), byFp = new HashMap<>();
    /** What follow() and writes() said last. */
    private Collection<Peer> peers = Collections.emptyList();
    private Collection<String> friends = Collections.emptyList();
    private final Runnable due = this::due;
    private volatile Texts texts;
    private boolean closed;

    Found(Finding finding, DeviceKey key, boolean door, Side side) {
        this.finding = finding;
        this.side = side;
        me = Crypto.b64url(key.pub());
        finder = finding.finder(this, key, door);
    }

    /** Null: this process has no relays. */
    public static Found of(DeviceKey key, boolean door, Side side) {
        Finding here = Finding.here();
        return here == null ? null : new Found(here, key, door, side);
    }

    // ------------------------------------------------------------------ what its owner says

    /** The texts that go this way, and who reads those that come; once, before the first follow(). */
    public void carries(Texts box) {
        texts = box;
        box.onChange(due);
        due();
    }

    /** Whether this device was heard over the relays in this run. */
    synchronized boolean hears(String key) {
        One one = byKey.get(key);
        return one != null && one.heard;
    }

    /** All devices to find, as the list is now. */
    public void follow(Collection<Peer> peers) { list(new ArrayList<>(peers), null); }

    /** The keys of all devices to write with that are not in that list: they get texts and never a link. */
    public void writes(Collection<String> keys) { list(null, new ArrayList<>(keys)); }

    /** Null: as before. */
    private void list(Collection<Peer> follows, Collection<String> writes) {
        List<Finder.Other> others = new ArrayList<>();
        List<Pipe> old = new ArrayList<>();
        synchronized (this) {
            if (closed) return;
            if (follows != null) peers = follows;
            if (writes != null) friends = writes;
            Map<String, One> now = new HashMap<>();
            Set<String> listed = new HashSet<>();
            for (Peer peer : peers) listed.add(peer.key);
            for (Peer peer : peers) {
                if (peer.key.equals(me)) continue;
                if (peer.gone != null) {
                    others.add(Finder.Other.removed(peer.key, peer.gone));
                    continue;
                }
                One one = byKey.get(peer.key);
                if (one == null || one.texts) one = one(peer.key, false);
                if (one == null) continue;
                now.put(one.key, one);
                others.add(Finder.Other.listed(one.key, peer.phone, one.known, peer.rows));
            }
            for (String key : friends) {
                if (key.equals(me) || listed.contains(key)) continue;
                One one = byKey.get(key);
                if (one == null || !one.texts) one = one(key, true);
                if (one == null) continue;
                now.put(key, one);
                others.add(Finder.Other.texts(key));
            }
            for (One one : byKey.values()) {
                if (now.get(one.key) == one || one.pipe == null) continue;
                old.add(one.pipe);
                one.pipe = null;
            }
            byKey.clear();
            byFp.clear();
            for (One one : now.values()) {
                byKey.put(one.key, one);
                byFp.put(one.fp, one);
            }
            finder.others(others);
        }
        for (Pipe pipe : old) pipe.close();
        due();
    }

    /** Null: no key. */
    private One one(String key, boolean texts) {
        byte[] pub;
        try { pub = Crypto.fromB64url(key); } catch (IllegalArgumentException bad) { return null; }
        One one = new One(key, Crypto.fingerprint(pub), texts);
        one.known = finding.memory.has(pair(one));
        one.since = finding.time.elapsed();
        return one;
    }

    /** Says what waits for these devices, and no longer what went from the box. */
    private void due() {
        Texts box = texts;
        if (box != null) finding.post(() -> {
            List<One> all;
            synchronized (this) { all = new ArrayList<>(byKey.values()); }
            for (One one : all) {
                Set<String> now = new HashSet<>();
                for (Texts.Out out : box.due(one.key, finding.wall() / 1000)) {
                    now.add(out.doc);
                    finder.say(one.key, out.doc, out.word, out.told); // once more is nothing new
                }
                for (String doc : one.saying) if (!now.contains(doc)) finder.drop(one.key, doc);
                one.saying = now;
            }
        });
    }

    private String pair(One one) { return Crypto.fingerprint(Crypto.utf8(me + "|" + one.key)).substring(0, 32); }

    /** The pipe made for this device, once: from now on it is the caller's. Null: none. */
    public synchronized Pipe take(String fp) {
        One one = byFp.get(fp);
        Pipe pipe = one == null ? null : one.pipe;
        if (pipe != null) one.pipe = null;
        return pipe == null || pipe.isClosed() ? null : pipe;
    }

    /** Where this PC says it can be reached now, once; empty: nothing new. */
    synchronized List<String> addresses(String fp) {
        One one = byFp.get(fp);
        if (one == null || one.addresses.isEmpty()) return Collections.emptyList();
        boolean news = finding.time.elapsed() - one.addressesAt < NEWS_MS;
        List<String> at = news ? one.addresses : Collections.<String>emptyList();
        one.addresses = Collections.emptyList();
        return at;
    }

    /** A link to it stands without our server, or the last one ended. */
    public void linked(String fp, boolean stands) {
        String key;
        synchronized (this) {
            One one = byFp.get(fp);
            if (one == null || one.linked == stands) return;
            one.linked = stands;
            one.since = finding.time.elapsed();
            key = one.key;
        }
        finder.linked(key, stands);
    }

    public void looking(boolean looks) { finder.looking(looks); }

    /** This device is needed now. */
    public void need(String fp) {
        String key;
        synchronized (this) {
            One one = byFp.get(fp);
            key = one == null || one.linked ? null : one.key;
        }
        if (key != null) finder.need(key);
    }

    /** Another network: Finding tells it after the lines themselves. */
    void moved() {
        synchronized (this) {
            for (One one : byKey.values()) one.since = finding.time.elapsed();
        }
        finder.moved();
    }

    public void say(String fp, String doc, Map<String, Object> word, Runnable got) {
        String key;
        synchronized (this) {
            One one = byFp.get(fp);
            key = one == null ? null : one.key;
        }
        if (key != null) finder.say(key, doc, word, got);
    }

    /** Milliseconds since 1970 as the relays have them; on the finder's thread, as in the `body` of wake. */
    long wall() { return finding.wall(); }
    /** The same in seconds, for the `until` of a text (Texts); on any thread but the finder's, which is asked. A phone's own clock when it does not answer. */
    public long seconds() {
        FutureTask<Long> now = new FutureTask<>(() -> finding.wall() / 1000);
        finding.post(now);
        try { return now.get(500, TimeUnit.MILLISECONDS); }
        catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
        catch (ExecutionException | TimeoutException none) { /* below */ }
        return finding.time.wall() / 1000;
    }

    /** Asks the helper of a closed app (its wake key) to start it: "got", "closed", or null when nothing answered. */
    void wake(byte[] wakeKey, Function<String, Map<String, Object>> body, Consumer<String> answer) { finder.wake(wakeKey, body, answer); }

    public void close() {
        List<Pipe> old = new ArrayList<>();
        synchronized (this) {
            closed = true;
            for (One one : byKey.values()) if (one.pipe != null) old.add(one.pipe);
            byKey.clear();
            byFp.clear();
        }
        if (texts != null) texts.offChange(due);
        finding.gone(this);
        finder.close();
        for (Pipe pipe : old) pipe.close();
    }

    // ------------------------------------------------------------------ beside our server, until that is switched off

    /** May the meeting server make this link now? A no may turn into a yes after serverWaitMs(). */
    public synchronized boolean server(String fp) { return serverIn(byFp.get(fp)) <= 0; }

    private long serverIn(One one) {
        if (one == null || !one.known || one.linked || one.texts) return 0;
        return one.since + (finder.standing() ? SERVER_MS : NO_LINE_MS) - finding.time.elapsed();
    }

    /** The time until server() may say yes for one it refuses now; Long.MAX_VALUE: it refuses none. */
    synchronized long serverWaitMs() {
        long least = Long.MAX_VALUE;
        for (One one : byKey.values()) {
            long in = serverIn(one);
            if (in > 0) least = Math.min(least, finder.standing() ? in : Math.min(in, 1_000));
        }
        return least;
    }

    /** Why the server made a link that the relays should have made; null: this pair does not know them yet. */
    public synchronized String without(String fp) {
        One one = byFp.get(fp);
        if (one == null || !one.known) return null;
        if (!finder.standing()) return "no relay answers";
        return one.heard ? "found, but no direct connection" : "nothing heard on the relays";
    }

    // ------------------------------------------------------------------ what the finder says

    private synchronized String fpOf(String key) {
        One one = byKey.get(key);
        return one == null ? null : one.fp;
    }

    /** This phone made the connection: it waits here until its owner takes it. */
    private void ready(String key, Pipe pipe) {
        Pipe old;
        String fp = null;
        synchronized (this) {
            One one = byKey.get(key);
            if (one == null) old = pipe;
            else {
                old = one.pipe;
                one.pipe = pipe;
                fp = one.fp;
            }
        }
        if (old != null) old.close();
        if (fp == null) return;
        RelayLink.LATER.schedule(() -> untaken(key, pipe), PIPE_MS, TimeUnit.MILLISECONDS);
        side.ready(fp);
    }

    private void untaken(String key, Pipe pipe) {
        synchronized (this) {
            One one = byKey.get(key);
            if (one == null || one.pipe != pipe) return;
            one.pipe = null;
        }
        pipe.close();
    }

    final Finder.App app = new Finder.App() {
        @Override public void offer(String key, Finder.Exchange exchange) { offer(key, null, exchange); }
        @Override public void answer(String key, String offer, Consumer<String> send) { answer(key, offer, null, send); }
        @Override public void passage(Consumer<Finder.Passage> then) { Finding.passage(then); }

        @Override public void offer(String key, Pass pass, Finder.Exchange exchange) {
            RtcMeet.offer(pass, exchange::with, pipe -> { if (pipe != null) ready(key, pipe); });
        }

        @Override public void answer(String key, String offer, Pass pass, Consumer<String> send) {
            One one;
            synchronized (Found.this) {
                one = byKey.get(key);
                if (one == null || one.answers >= ANSWERS) return;
                one.answers++;
            }
            RtcMeet.answer(pass, offer, send, pipe -> {
                synchronized (Found.this) { one.answers--; }
                if (pipe == null) return;
                String fp = fpOf(key);
                if (fp == null) pipe.close();
                else side.came(fp, pipe);
            });
        }

        @Override public void addresses(String key, List<String> at) {
            String fp;
            synchronized (Found.this) {
                One one = byKey.get(key);
                if (one == null || at.isEmpty()) return;
                List<String> urls = new ArrayList<>();
                for (String each : at) urls.add("http://" + each);
                one.addresses = urls;
                one.addressesAt = finding.time.elapsed();
                if (one.linked) return;
                fp = one.fp;
            }
            side.ready(fp);
        }

        @Override public void heard(String key) {
            One one;
            synchronized (Found.this) {
                one = byKey.get(key);
                if (one == null) return;
                one.heard = true;
                if (one.known) return;
                one.known = true;
                one.since = finding.time.elapsed();
            }
            finding.memory.add(pair(one));
        }

        /** While our server still runs, the two go on by it: which one needs the update is said once nothing else is left. */
        @Override public void old(String key, boolean thisOne) {}

        @Override public void word(String key, Map<String, Object> word, Runnable stored) {
            String fp = fpOf(key);
            if (fp == null) return;
            if (!"text".equals(word.get("w"))) side.word(fp, word, stored);
            else if (texts == null) stored.run(); // nobody here reads texts
            else texts.take(key, word, finding.wall() / 1000, stored);
        }

        @Override public boolean knows(String key) { return fpOf(key) != null || side.knows(key); }

        @Override public void row(String key, List<Object> rows, Runnable stored) { side.row(key, rows, stored); }
    };
}
