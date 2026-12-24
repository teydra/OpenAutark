package com.teydralab.autark.android.phoneuse;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Locale;

/** Through <wake net> <voice net> <limit> <full|sum> <wav or raw, 16 kHz mono>...: each file through the app's own listener (WakeEar with
 *  SoundGate and VoiceGate) and into the take, once as before and once with the lift: when it starts, by how much it is lifted, whether the
 *  word check's four seconds and its cuts hold a voice, and when a turn would end (no near voice for 1.2 s). */
public final class Through {
    static final int R = 16_000, B = LiveMic.BLOCK;

    static short[] sound(String file) throws Exception {
        ByteBuffer b = ByteBuffer.wrap(Files.readAllBytes(Paths.get(file))).order(ByteOrder.LITTLE_ENDIAN);
        int from = 0, bytes = b.limit();
        if (bytes > 44 && b.getInt(0) == 0x46464952) {
            if (b.getInt(24) != R || b.getShort(22) != 1 || b.getShort(34) != 16) throw new IllegalArgumentException("not 16 kHz mono 16 bit: " + file);
            int pos = 12;
            while (b.getInt(pos) != 0x61746164) pos += 8 + b.getInt(pos + 4) + (b.getInt(pos + 4) & 1);
            from = pos + 8;
            bytes = Math.min(b.getInt(pos + 4), b.limit() - from);
        }
        b.position(from);
        short[] s = new short[bytes / 2];
        b.asShortBuffer().get(s);
        return s;
    }

    static double db(short[] s, int from, int to) {
        double sum = 0;
        for (int i = Math.max(0, from); i < Math.min(to, s.length); i++) sum += (double) s[i] * s[i];
        return 10 * Math.log10(sum / Math.max(1, to - from) / 1073741824.0 + 1e-12);
    }

    /** starts, starts whose four seconds hold a voice, starts of which a cut holds one, seconds the takes ran */
    static final class Sum { int starts, voiced, cut; double open; }

    static void through(byte[] net, byte[] vn, float limit, short[] s, boolean lifts, String name, boolean full, Sum all) {
        int pos = 0;
        VoiceEar shared = new VoiceEar(vn);
        while (pos + B <= s.length) {
            MicSource.Sink[] in = new MicSource.Sink[1];
            MicSource mic = new MicSource() {
                @Override public boolean start(Sink sink, Runnable lost) { in[0] = sink; return true; }
                @Override public void stop() { }
            };
            boolean[] heard = new boolean[1];
            shared.clear();
            WakeEar ear = new WakeEar(mic, new VoiceGate(new SoundGate(new WordEar(net, limit)), () -> shared, (x) -> { }), SpokenAudio.samples(WakeCheck.HIT_MS), lifts);
            ear.start(() -> heard[0] = true, () -> { }, () -> { });
            short[] block = new short[B];
            while (pos + B <= s.length && !heard[0]) {
                System.arraycopy(s, pos, block, 0, B);
                in[0].heard(block, B);
                pos += B;
            }
            if (!heard[0]) return;
            int hitAt = pos;
            String tally = ear.tally();
            MicSource take = ear.take();
            short[] got = new short[R * 60];
            int[] count = new int[1];
            VoiceEar turn = new VoiceEar(vn);
            int hit = take.words();
            turn.humming(hit, hit + take.late() + SpokenAudio.samples(VoiceEar.HUM_MS));
            boolean[] near = new boolean[1];
            take.start((b, n) -> {
                System.arraycopy(b, 0, got, count[0], n);
                count[0] += n;
                near[0] = turn.heard(b, n);
            }, () -> { });
            int end = -1;
            while (pos + B <= s.length && count[0] < R * 55) {
                System.arraycopy(s, pos, block, 0, B);
                in[0].heard(block, B);
                pos += B;
                if (count[0] < hit + SpokenAudio.samples(WakeCheck.CHECK_MS - WakeCheck.HIT_MS)) continue;
                if (count[0] - Math.max(hit, turn.voiceTo()) >= SpokenAudio.samples(1_200)) { end = count[0]; break; }
            }
            boolean four = SpokenAudio.voicedSpan(got, 0, Math.min(count[0], SpokenAudio.samples(WakeCheck.CHECK_MS))) != null;
            StringBuilder cuts = new StringBuilder();
            boolean one = false;
            for (int[] c : WakeCheck.CUTS) {
                boolean v = SpokenAudio.voicedSpan(got, Math.max(0, hit - SpokenAudio.samples(c[0])), Math.min(count[0], hit + SpokenAudio.samples(c[1]))) != null;
                one |= v;
                cuts.append(v ? 'v' : '-');
            }
            all.starts++;
            if (four) all.voiced++;
            if (one) all.cut++;
            all.open += count[0] / (double) R;
            if (full) System.out.printf(Locale.ROOT, "%s %s start %6.2f s, call %4.0f dBFS, in the take %4.0f; 4 s %s, cuts %s; voice till %.2f s after the hit, turn ends %s%s%n",
                lifts ? "lift " : "as is", name, hitAt / (double) R, db(s, hitAt - 16_000, hitAt), db(got, hit - 16_000, hit), four ? "voice" : "NONE", cuts,
                (turn.voiceTo() - hit) / (double) R, end < 0 ? "not (sound over)" : String.format(Locale.ROOT, "%.2f s after it", (end - hit) / (double) R),
                tally.contains("lifted") ? tally.substring(tally.indexOf(", a soft")) : "");
        }
    }

    public static void main(String[] a) throws Exception {
        byte[] net = Files.readAllBytes(Paths.get(a[0])), vn = Files.readAllBytes(Paths.get(a[1]));
        float limit = Float.parseFloat(a[2]);
        boolean full = a[3].equals("full");
        Sum was = new Sum(), now = new Sum();
        double seconds = 0;
        for (String file : Arrays.copyOfRange(a, 4, a.length)) {
            short[] s = sound(file);
            seconds += s.length / (double) R;
            String name = Paths.get(file).getFileName().toString();
            through(net, vn, limit, s, false, name, full, was);
            through(net, vn, limit, s, true, name, full, now);
        }
        for (Sum x : new Sum[] { was, now }) System.out.printf(Locale.ROOT, "%s: %d files, %.0f s; starts %d, a voice in the first 4 s %d, in a cut %d, takes open %.1f s%n",
            x == was ? "as is" : "lift ", a.length - 4, seconds, x.starts, x.voiced, x.cut, x.open);
    }
}
