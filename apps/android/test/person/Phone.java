package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/** Test helper: one phone with a disk, a key store and a clock of its own. `start` is the app starting anew on it. */
final class Phone {
    static final long DAY = 24 * 60 * 60 * 1000L;

    /** The app ends here and now: no `catch` of the app runs on. */
    static final class Killed extends Error {
        private static final long serialVersionUID = 1L;
        Killed() { super("the app was killed", null, false, false); }
    }

    enum When { BEFORE, HALF, AFTER }

    /** A disk in memory that can stop the app at any step, be full, not answer, or fail with one file or one step alone. */
    static final class TestDisk implements Disk {
        final Map<String, byte[]> files = new TreeMap<>();
        /** The writing steps so far; `killAt` is the one to die at. */
        int steps;
        int killAt = -1;
        When when = When.BEFORE;
        boolean full;
        boolean silent;
        /** The one file that cannot be read for now. */
        String mute;
        /** Files nobody can read again, wherever they are moved. */
        final Set<String> bad = new TreeSet<>();
        /** Nothing can be written under a name that begins so. */
        String stuck;
        /** The one writing step that fails, counted as `steps`. */
        int failAt = -1;

        private boolean dies(When now) { return killAt == steps && when == now; }

        private void step(Runnable whole, Runnable half) throws IOException {
            if (full) throw new IOException("no space left");
            if (failAt == steps) { failAt = -1; throw new IOException("it failed once"); }
            if (dies(When.BEFORE)) throw new Killed();
            if (dies(When.HALF)) { half.run(); throw new Killed(); }
            whole.run();
            if (dies(When.AFTER)) throw new Killed();
            steps++;
        }

        @Override public byte[] read(String name) throws IOException {
            if (silent || name.equals(mute) || bad.contains(name)) throw new IOException("the disk does not answer");
            byte[] bytes = files.get(name);
            return bytes == null ? null : bytes.clone();
        }
        @Override public void write(String name, byte[] bytes) throws IOException {
            if (stuck != null && name.startsWith(stuck)) throw new IOException("no space left");
            step(() -> { files.put(name, bytes.clone()); bad.remove(name); }, () -> files.put(name, Arrays.copyOf(bytes, bytes.length / 2)));
        }
        @Override public void move(String from, String to) throws IOException {
            if (!files.containsKey(from)) throw new IOException("no such file");
            step(() -> { files.put(to, files.remove(from)); if (bad.remove(from)) bad.add(to); else bad.remove(to); }, () -> {});
        }
        @Override public void delete(String name) throws IOException { step(() -> { files.remove(name); bad.remove(name); }, () -> {}); }
        @Override public void append(String name, byte[] bytes) throws IOException {
            if (stuck != null && name.startsWith(stuck)) throw new IOException("no space left");
            byte[] before = files.getOrDefault(name, new byte[0]);
            step(() -> files.put(name, Crypto.concat(before, bytes)), () -> files.put(name, Crypto.concat(before, Arrays.copyOf(bytes, bytes.length / 2))));
        }
        /** The files of a folder stand here too, as `<folder>/<name>`. */
        @Override public Disk within(String folder) {
            TestDisk all = this;
            return new Disk() {
                private String of(String name) { return folder + "/" + name; }
                @Override public byte[] read(String name) throws IOException { return all.read(of(name)); }
                @Override public void write(String name, byte[] bytes) throws IOException { all.write(of(name), bytes); }
                @Override public void move(String from, String to) throws IOException { all.move(of(from), of(to)); }
                @Override public void delete(String name) throws IOException { all.delete(of(name)); }
                @Override public void append(String name, byte[] bytes) throws IOException { all.append(of(name), bytes); }
                @Override public Disk within(String name) { return all.within(of(name)); }
            };
        }
    }

    /** The phone's key store. */
    static final class TestSeal implements Seal {
        String id = "test";
        private byte[] secret = Crypto.random(32);
        /** It does not answer right now. */
        boolean busy;
        /** What it sealed it cannot open. */
        boolean broken;
        /** It says that it has no such key, and has it. */
        boolean missing;

        private final Set<String> sealedHere = new HashSet<>(), shut = new HashSet<>();

        void forget() { secret = null; }
        /** What it sealed until now it does not open, until `opens`; what it seals from now on it does. */
        void shuts() { shut.addAll(sealedHere); }
        void opens() { shut.clear(); }
        @Override public String id() { return id; }
        @Override public byte[] seal(byte[] plain) throws Exception {
            if (busy) throw new Exception("busy");
            if (secret == null) secret = Crypto.random(32);
            byte[] sealed = Crypto.seal(secret, 1, plain);
            sealedHere.add(Crypto.b64url(sealed));
            return sealed;
        }
        @Override public byte[] open(byte[] sealed) throws Exception {
            if (busy || broken || shut.contains(Crypto.b64url(sealed))) throw new Exception("busy");
            if (secret == null || missing) throw new Elsewhere();
            return Crypto.open(secret, 1, sealed, 0, sealed.length);
        }
    }

    final TestDisk disk = new TestDisk();
    final TestSeal seal = new TestSeal();
    long clock = 1_800_000_000_000L;
    /** Every piece of chance the app got: the keys are among them. */
    final List<byte[]> chances = new ArrayList<>();
    PersonStore store;
    Speaker speaker;

    Phone() { start(); }

    /** A phone that already is the first device of a My ID. */
    static Phone begun() {
        Phone phone = new Phone();
        phone.speak().begin(false);
        return phone;
    }

    /** The app starts anew; who spoke before is gone. */
    void start() {
        disk.killAt = -1;
        speaker = null;
        store = new PersonStore(disk, seal, () -> clock, length -> { byte[] some = Crypto.random(length); chances.add(some); return some; });
    }

    /** The app is killed at the writing step `at` from now. */
    void killAt(int at, When when) { disk.killAt = disk.steps + at; disk.when = when; }

    Speaker speak() {
        PersonStore.Speaking speaking = store.speak(false);
        if (speaking.speaker == null) throw new AssertionError("nobody speaks: " + speaking.why);
        return speaker = speaking.speaker;
    }

    String me() { return store.look().me; }
    String root() { return store.look().root; }
    Look.Is is() { return store.look().is; }
    byte[] record() { return disk.files.get(PersonRecord.FILE); }

    /** `next` comes in through this one, as the joining does it. */
    Speaker.Joined lets(Phone next, List<?> told) {
        String key = next.speaker.newKey();
        String join = Crypto.b64url(Crypto.random(16));
        Speaker.JoinWord word = next.speaker.joinBy(root(), me(), join);
        if (word.sig == null) return word.why == Taking.NoJoin.REMOVED ? Speaker.Joined.REMOVED : Speaker.Joined.FINISHED;
        Speaker.LetIn in = speaker.letIn(key, join, word.sig);
        if (in.entry == null) throw new AssertionError("not let in: " + in.why);
        return next.speaker.joined(values(store.look().list.entries), told);
    }

    void lets(Phone next) { People.equal(Speaker.Joined.IN, lets(next, new ArrayList<>()), "a device joins"); }

    /** Tells `other` what this one gives it, as one message does; what it made of that. */
    Object tells(Phone other) {
        Taking.Given given = speaker.give(other.me());
        if (given == null) return null;
        return given.notice == null ? other.speaker.take(me(), values(given.list)) : other.speaker.hear(me(), notice(given.notice));
    }

    static List<Object> values(List<Entry> entries) {
        List<Object> values = new ArrayList<>();
        for (Entry entry : entries) values.add(entry.map());
        return values;
    }

    static Map<String, Object> notice(Taking.Notice notice) {
        return com.teydralab.autark.android.relay.Json.map("chain", values(notice.chain), "removal", notice.removal.map());
    }

    /** What the refusal says; "" when it is none. */
    static String refusal(Runnable step) {
        try { step.run(); return ""; } catch (PersonError refused) { return refused.code + ": " + refused.getMessage(); }
    }
}
