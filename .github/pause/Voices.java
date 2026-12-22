// Throwaway (ci/hey-autark-pause-*): how likely each 32 ms of a raw 16 kHz file is a voice, by the app's own VoiceEar.
// Voices <silero_vad.bin> <files...>: writes <file>.p (one little-endian float per block); prints how long a block took.
package com.teydralab.autark.android.phoneuse;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class Voices {
    public static void main(String[] args) throws Exception {
        VoiceEar ear = new VoiceEar(Files.readAllBytes(Paths.get(args[0])));
        long took = 0, blocks = 0;
        for (int f = 1; f < args.length; f++) {
            ByteBuffer in = ByteBuffer.wrap(Files.readAllBytes(Paths.get(args[f]))).order(ByteOrder.LITTLE_ENDIAN);
            short[] pcm = new short[in.remaining() / 2];
            in.asShortBuffer().get(pcm);
            ear.clear();
            long from = System.nanoTime();
            float[] p = ear.all(pcm);
            took += System.nanoTime() - from;
            blocks += p.length;
            ByteBuffer out = ByteBuffer.allocate(4 * p.length).order(ByteOrder.LITTLE_ENDIAN);
            for (float x : p) out.putFloat(x);
            Files.write(Paths.get(args[f] + ".p"), out.array());
        }
        System.out.printf("%d blocks, %.3f ms each%n", blocks, took / 1e6 / Math.max(1, blocks));
    }
}
