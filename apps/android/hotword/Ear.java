// Owns: the wake word measurement on a computer (README.md, "Making it again") – sound through the app's own WordEar, a hit's
// first seconds cut by the app's own WakeCheck/SpokenAudio, a recognizer's text judged by the app's own WakeWord.heard. In the
// app's package because those classes are package-private. Never: part of the app; no build compiles this folder.
package com.teydralab.autark.android.phoneuse;

import java.io.BufferedReader;
import java.io.DataInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.io.RandomAccessFile;
import java.lang.management.ManagementFactory;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;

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

    /** The first CHECK_MS of the take that begins at `begin`, cut as the app cuts them, into `wav`; "voice" or "novoice". */
    private static String cut(Sound sound, long begin, Path wav) throws Exception {
        short[] first = new short[SpokenAudio.samples(WakeCheck.CHECK_MS)]; // what the sound no longer has stays silent
        sound.read(begin, first, first.length);
        boolean[] asked = new boolean[1];
        new WakeCheck().words(first, (bytes, before) -> {
            asked[0] = true;
            try { Files.write(wav, bytes); } catch (IOException e) { throw new IllegalStateException(e); }
            return "";
        });
        return asked[0] ? "voice" : "novoice";
    }

    /** One long sound. Lines: raw <sample> for every hit of an ear that never pauses; app <sample> <begin> voice|novoice <wav>
     *  for the hits of the app's cycle: a hit, the take's first seconds, `pause` ms for the answer and the next look, a new ear. */
    private static void stream(byte[] net, int back, int pause, Path pcm, Path wavs, PrintStream out) throws Exception {
        Files.createDirectories(wavs);
        try (Sound sound = new Sound(pcm)) {
            WordEar always = new WordEar(net), app = new WordEar(net);
            short[] block = new short[BLOCK];
            long last = -SAME - 1, listens = 0;
            int n = 0;
            for (long at = 0; at < sound.length; at += BLOCK) {
                int count = sound.read(at, block, BLOCK);
                long now = at + count;
                if (always.heard(block, count)) {
                    if (now - last > SAME) out.println("raw\t" + now);
                    last = now;
                }
                if (at < listens) continue;
                if (!app.heard(block, count)) continue;
                long begin = Math.max(listens, now - SpokenAudio.samples(back)); // WakeEar keeps `back`, never from before it listened
                Path wav = wavs.resolve(String.format("%05d.wav", n++));
                out.println("app\t" + now + "\t" + begin + "\t" + cut(sound, begin, wav) + "\t" + wav);
                listens = begin + SpokenAudio.samples(WakeCheck.CHECK_MS) + SpokenAudio.samples(pause);
                listens = (listens + BLOCK - 1) / BLOCK * BLOCK;
                app = new WordEar(net);
            }
            out.println("length\t" + sound.length);
        }
    }

    /** Many short sounds, each with an ear of its own. Line: name, all hits (samples, comma between), begin of the first one's
     *  take, voice|novoice|-, wav. */
    private static void clips(byte[] net, int back, Path folder, Path wavs, PrintStream out) throws Exception {
        Files.createDirectories(wavs);
        File[] files = folder.toFile().listFiles((dir, name) -> name.endsWith(".raw"));
        java.util.Arrays.sort(files);
        short[] block = new short[BLOCK];
        for (File file : files) {
            String name = file.getName().substring(0, file.getName().length() - 4);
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
                long begin = first < 0 ? -1 : Math.max(0, first - SpokenAudio.samples(back));
                Path wav = wavs.resolve(name + ".wav");
                out.println(name + "\t" + String.join(",", hits) + "\t" + begin + "\t" + (first < 0 ? "-" : cut(sound, begin, wav)) + "\t" + wav);
            }
        }
    }

    /** Every score of at least `least`, so that all limits above it can be counted from one pass: name, the sample at the end of
     *  the microphone's block it fell in (what heard() would report), score; then name, length, samples. `from`: a sound or a
     *  folder of them, each with an ear of its own. */
    private static void scores(byte[] net, Path from, float least, PrintStream out) throws IOException {
        File[] files = Files.isDirectory(from) ? from.toFile().listFiles((dir, name) -> name.endsWith(".raw")) : new File[] { from.toFile() };
        java.util.Arrays.sort(files);
        short[] block = new short[BLOCK];
        for (File file : files) {
            String name = file.getName().substring(0, file.getName().length() - 4);
            try (Sound sound = new Sound(file.toPath())) {
                WordEar ear = new WordEar(net);
                for (long at = 0; at < sound.length; at += BLOCK) {
                    int count = sound.read(at, block, BLOCK);
                    float best = 0;
                    for (int i = 0; i < count; i++) {
                        float[] row = ear.add(block[i]);
                        if (row != null) best = Math.max(best, ear.next(row));
                    }
                    if (best >= least) out.println(name + "\t" + (at + count) + "\t" + best);
                }
                out.println(name + "\tlength\t" + sound.length);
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
        byte[] net = Files.readAllBytes(Paths.get(a[1]));
        switch (a[0]) {
            case "stream": stream(net, Integer.parseInt(a[2]), Integer.parseInt(a[3]), Paths.get(a[4]), Paths.get(a[5]), out); break;
            case "clips": clips(net, Integer.parseInt(a[2]), Paths.get(a[3]), Paths.get(a[4]), out); break;
            case "scores": scores(net, Paths.get(a[2]), Float.parseFloat(a[3]), out); break;
            case "cpu": cpu(net, Paths.get(a[2]), out); break;
            default: throw new IllegalArgumentException(a[0]);
        }
    }
}
