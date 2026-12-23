// Owns: the wake word measurement on a computer (README.md, "Making it again") – sound through the app's own WordEar, a hit's
// first seconds judged by the app's own WakeCheck, the name heard alone among it, from texts a recognizer read (measure.py read).
// In the app's package because those classes are package-private. Never: part of the app; no build compiles this folder.
package com.teydralab.autark.android.phoneuse;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.lang.management.ManagementFactory;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class Ear {
    private static final int RATE = SpokenAudio.RATE;
    /** The microphone's block (LiveMic.BLOCK). */
    private static final int BLOCK = 1_024;
    /** Hits closer than this are one (without the app's pause). */
    private static final int SAME = RATE;

    /** Raw 16 kHz mono PCM16, read as it is needed. */
    private static final class Sound implements AutoCloseable {
        final FileChannel file;
        final long length;

        Sound(Path path) throws IOException {
            file = FileChannel.open(path, StandardOpenOption.READ);
            length = file.size() / 2;
        }

        int read(long at, short[] out, int count) throws IOException {
            int n = (int) Math.max(0, Math.min(count, length - at));
            ByteBuffer bytes = ByteBuffer.allocate(n * 2).order(ByteOrder.LITTLE_ENDIAN);
            while (bytes.hasRemaining() && file.read(bytes, at * 2 + bytes.position()) > 0) { /* until all of it is there */ }
            bytes.flip();
            bytes.asShortBuffer().get(out, 0, bytes.remaining() / 2);
            return n;
        }

        @Override public void close() throws IOException { file.close(); }
    }

    /** One long sound. Lines: app <sample> <begin> for the hits of the app's cycle: a hit, the take's first seconds, `pause` ms
     *  for the answer and the next look, a new ear; with `raw` also raw <sample> for every hit of an ear that never pauses. */
    private static void stream(byte[] net, int back, int pause, Path pcm, boolean raw, PrintStream out) throws Exception {
        try (Sound sound = new Sound(pcm)) {
            WordEar always = raw ? new WordEar(net) : null, app = new WordEar(net);
            short[] block = new short[BLOCK];
            long last = -SAME - 1, listens = 0;
            for (long at = 0; at < sound.length; at += BLOCK) {
                int count = sound.read(at, block, BLOCK);
                long now = at + count;
                if (raw && always.heard(block, count)) {
                    if (now - last > SAME) out.println("raw\t" + now);
                    last = now;
                }
                if (at < listens) continue;
                if (!app.heard(block, count)) continue;
                long begin = Math.max(listens, now - SpokenAudio.samples(back)); // WakeEar keeps `back`, never from before it listened
                out.println("app\t" + now + "\t" + begin);
                listens = begin + SpokenAudio.samples(WakeCheck.CHECK_MS) + SpokenAudio.samples(pause);
                listens = (listens + BLOCK - 1) / BLOCK * BLOCK;
                app = new WordEar(net);
            }
            out.println("length\t" + sound.length);
        }
    }

    private static File[] sounds(Path folder) {
        File[] files = folder.toFile().listFiles((dir, name) -> name.endsWith(".raw"));
        Arrays.sort(files);
        return files;
    }

    private static String name(File file) { return file.getName().substring(0, file.getName().length() - 4); }

    /** Many short sounds, each with an ear of its own. Line: name, all hits (samples, comma between), begin of the first one's take. */
    private static void clips(byte[] net, int back, Path folder, PrintStream out) throws Exception {
        short[] block = new short[BLOCK];
        for (File file : sounds(folder)) {
            try (Sound sound = new Sound(file.toPath())) {
                WordEar ear = new WordEar(net);
                List<String> hits = new ArrayList<>();
                long last = -SAME - 1, first = -1;
                for (long at = 0; at < sound.length; at += BLOCK) {
                    int count = sound.read(at, block, BLOCK);
                    if (!ear.heard(block, count)) continue;
                    long now = at + count;
                    if (now - last > SAME) hits.add(Long.toString(now));
                    if (first < 0) first = now;
                    last = now;
                }
                out.println(name(file) + "\t" + String.join(",", hits) + "\t" + (first < 0 ? -1 : Math.max(0, first - SpokenAudio.samples(back))));
            }
        }
    }

    /** What the app does with each take of <hits>/<net>/<file>.tsv (clips.tsv, set-<name of the long sound>.tsv): the same lines
     *  in `to`, three columns more behind a hit:
     *  1. text: the take's text held the words | alone: the name heard alone did | near: neither, but the PC's model would be
     *     asked | no | novoice: nobody speaks in it | unread
     *  2. the take's text  3. the texts of the name alone, " | " between.
     *  A piece nobody has read yet goes to `todo` as <key>.wav: read those and run it again until none comes. Without `todo`
     *  nothing is read. */
    private static void check(Path clips, Path hours, Path hits, Path to, Path texts, Path todo) throws Exception {
        Map<String, String> read = new HashMap<>();
        for (String line : Files.readAllLines(texts, StandardCharsets.UTF_8)) {
            int tab = line.indexOf('\t');
            if (tab > 0) read.put(line.substring(0, tab), line.substring(tab + 1));
        }
        for (File net : hits.toFile().listFiles(File::isDirectory)) for (File file : net.listFiles((dir, name) -> name.endsWith(".tsv"))) {
            boolean own = file.getName().equals("clips.tsv");
            Path done = to.resolve(net.getName()).resolve(file.getName());
            Files.createDirectories(done.getParent());
            Sound one = own ? null : new Sound(hours.resolve(name(file).replaceFirst("^set-", "") + ".raw"));
            try (PrintStream out = new PrintStream(done.toFile(), "UTF-8")) {
                for (String line : Files.readAllLines(file.toPath(), StandardCharsets.UTF_8)) {
                    String[] row = line.split("\t", -1);
                    if (own ? row[1].isEmpty() : !row[0].equals("app")) {
                        out.println(own ? line + "\t-\t\t" : line);
                        continue;
                    }
                    long now = Long.parseLong(row[1].split(",")[0]), begin = Long.parseLong(row[2]);
                    Sound sound = own ? new Sound(clips.resolve(row[0] + ".raw")) : one;
                    try { out.println(line + "\t" + judged(sound, begin, (int) (now - begin), read, todo)); }
                    finally { if (own) sound.close(); }
                }
            } finally { if (one != null) one.close(); }
        }
    }

    /** One take through the app's WakeCheck as Dictation leads it: its first seconds, where in them the net heard the name. */
    private static String judged(Sound sound, long begin, int hit, Map<String, String> read, Path todo) throws Exception {
        short[] take = new short[SpokenAudio.samples(WakeCheck.CHECK_MS)]; // what the sound no longer has stays silent
        sound.read(begin, take, take.length);
        WakeCheck check = new WakeCheck();
        check.words(hit);
        boolean[] asked = new boolean[1], near = new boolean[1];
        String[] text = new String[1];
        List<String> alone = new ArrayList<>();
        check.near((said) -> { near[0] = true; return false; });
        check.again((wav, before) -> {
            String said = text(wav, read, todo);
            alone.add(said == null ? "?" : said);
            return said == null ? "" : said; // not read yet: so that the next cut is asked for in the same pass
        });
        short[] first = check.heard(take, take.length);
        check.cuttable();
        Boolean held = check.words(first, (wav, before) -> {
            asked[0] = true;
            text[0] = text(wav, read, todo);
            if (text[0] == null) throw new HeldAudio.Unheard("not read yet");
            return text[0];
        });
        String how = !asked[0] ? "novoice" : held == null || alone.contains("?") ? "unread" : !held ? near[0] ? "near" : "no"
                : WakeWord.heard(text[0]) ? "text" : "alone";
        return how + "\t" + (text[0] == null ? "" : text[0]) + "\t" + String.join(" | ", alone);
    }

    /** What the recognizer read in this piece; null when it has not heard it yet. */
    private static String text(byte[] wav, Map<String, String> read, Path todo) {
        try {
            StringBuilder key = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(wav)) key.append(String.format("%02x", b));
            key.setLength(32);
            String said = read.get(key.toString());
            if (said == null && todo != null) Files.write(todo.resolve(key + ".wav"), wav);
            return said;
        } catch (IOException | java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    /** Every score of at least `least`, so that all limits above it can be counted from one pass: name, the sample at the end of
     *  the microphone's block it fell in (what heard() would report), score; then name, length, samples. `from`: a sound or a
     *  folder of them, each with an ear of its own. */
    private static void scores(byte[] net, Path from, float least, PrintStream out) throws IOException {
        short[] block = new short[BLOCK];
        for (File file : Files.isDirectory(from) ? sounds(from) : new File[] { from.toFile() }) {
            try (Sound sound = new Sound(file.toPath())) {
                WordEar ear = new WordEar(net);
                for (long at = 0; at < sound.length; at += BLOCK) {
                    int count = sound.read(at, block, BLOCK);
                    float best = 0;
                    for (int i = 0; i < count; i++) {
                        float[] row = ear.add(block[i]);
                        if (row != null) best = Math.max(best, ear.next(row));
                    }
                    if (best >= least) out.println(name(file) + "\t" + (at + count) + "\t" + best);
                }
                out.println(name(file) + "\tlength\t" + sound.length);
            }
        }
    }

    /** id TAB text per line in, id TAB true|false out. */
    private static void words(PrintStream out) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null; ) {
            int tab = line.indexOf('\t');
            if (tab >= 0) out.println(line.substring(0, tab) + "\t" + WakeWord.heard(line.substring(tab + 1)));
        }
    }

    /** CPU seconds of this thread for one hour of sound in the microphone's blocks, after a warm-up; the sound is in memory. */
    private static void cpu(byte[] net, Path pcm, PrintStream out) throws Exception {
        short[] ten = new short[RATE * 600];
        int have;
        try (Sound sound = new Sound(pcm)) { have = sound.read(0, ten, ten.length) / BLOCK * BLOCK; }
        WordEar ear = new WordEar(net);
        short[] block = new short[BLOCK];
        java.lang.management.ThreadMXBean clock = ManagementFactory.getThreadMXBean();
        long began = 0, done = 0;
        for (long want = 2L * have + 3_600L * RATE; done < want; ) {
            if (began == 0 && done >= 2L * have) began = clock.getCurrentThreadCpuTime();
            System.arraycopy(ten, (int) (done % have), block, 0, BLOCK);
            ear.heard(block, BLOCK);
            done += BLOCK;
        }
        out.println((clock.getCurrentThreadCpuTime() - began) / 1e9);
    }

    public static void main(String[] a) throws Exception {
        PrintStream out = new PrintStream(System.out, true, "UTF-8");
        if (a[0].equals("words")) { words(out); return; }
        if (a[0].equals("check")) {
            check(Paths.get(a[1]), Paths.get(a[2]), Paths.get(a[3]), Paths.get(a[4]), Paths.get(a[5]), a.length > 6 ? Paths.get(a[6]) : null);
            return;
        }
        byte[] net = Files.readAllBytes(Paths.get(a[1]));
        switch (a[0]) {
            case "stream": stream(net, Integer.parseInt(a[2]), Integer.parseInt(a[3]), Paths.get(a[4]), a.length > 5, out); break;
            case "clips": clips(net, Integer.parseInt(a[2]), Paths.get(a[3]), out); break;
            case "scores": scores(net, Paths.get(a[2]), Float.parseFloat(a[3]), out); break;
            case "cpu": cpu(net, Paths.get(a[2]), out); break;
            default: throw new IllegalArgumentException(a[0]);
        }
    }
}
