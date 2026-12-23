// Owns: the live ear's proof in an emulator (this throwaway branch only): the app's own LiveEars, EarModels, VoskEar and LiveEar on a
// played sentence, block by block at the microphone's pace. `adb shell am start -n <package>/com.teydralab.autark.android.phoneuse.LiveEarProbe
// --es langs de,en --es sound normal`; each <lang>-<sound>.raw lies in files/. Writes files/<lang>-<sound>.tsv and lines in the log.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.app.ActivityManager;
import android.os.Bundle;
import android.os.Debug;
import android.os.Process;
import android.os.SystemClock;
import android.util.Log;
import android.view.WindowManager;
import java.io.File;
import java.io.PrintWriter;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.concurrent.atomic.AtomicInteger;

public final class LiveEarProbe extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        String[] langs = getIntent().getStringExtra("langs").split(",");
        String sound = getIntent().getStringExtra("sound");
        new Thread(() -> {
            try { all(langs, sound); say("DONE"); } catch (Throwable wrong) { Log.e("LiveEarProbe", "FAILED", wrong); }
        }).start();
    }

    private static void say(String line) { Log.i("LiveEarProbe", line); }

    private void all(String[] langs, String sound) throws Exception {
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        getSystemService(ActivityManager.class).getMemoryInfo(memory);
        say("memory free " + memory.availMem / 1048576 + " MB of " + memory.totalMem / 1048576);
        AtomicInteger none = new AtomicInteger();
        LiveEar without = ear(langs[0], none, null, 0); // no model on this phone yet: said once, and the take goes on
        without.start();
        for (int i = 0; i < 30; i++) { without.feed(new short[1024], 1024); Thread.sleep(64); }
        say("without a model: none() " + none.get() + " time, hears " + without.hears());
        without.stop();
        for (int i = 0; i < langs.length; i++) {
            here(langs[i]);
            if (i + 1 < langs.length) LiveEars.prepare(this, langs[i + 1]); // meanwhile; one at a time
            one(langs[i], sound);
        }
    }

    private void here(String lang) throws Exception {
        EarModels models = new EarModels(new File(getNoBackupFilesDir(), "live-ear"));
        long began = SystemClock.elapsedRealtime();
        while (models.ready(EarModels.of(lang)) == null) {
            LiveEars.prepare(this, lang);
            Thread.sleep(2_000);
            if (SystemClock.elapsedRealtime() - began > 15 * 60_000) throw new IllegalStateException("no model for " + lang);
        }
        say(lang + " model is here, waited " + (SystemClock.elapsedRealtime() - began) + " ms");
        VoskEar alone = new VoskEar(() -> models.ready(EarModels.of(lang)));
        began = SystemClock.elapsedRealtime();
        alone.begin(new LiveEar.Told() { public void line(String t) {} public void closed(String t) {} public void over(boolean a) {} });
        say(lang + " load " + (SystemClock.elapsedRealtime() - began) + " ms");
        alone.end();
    }

    private LiveEar ear(String lang, AtomicInteger none, PrintWriter out, long zero) {
        return LiveEars.of(this, lang, new LiveEar.Heard() {
            @Override public void order(CommandWords.Kind kind, String words) {
                long at = SystemClock.elapsedRealtime() - zero;
                if (out != null) synchronized (out) { out.println(at + "\t" + kind + "\t" + words); }
            }
            @Override public void none() { none.incrementAndGet(); }
        });
    }

    private void one(String lang, String sound) throws Exception {
        byte[] raw = Files.readAllBytes(new File(getFilesDir(), lang + "-" + sound + ".raw").toPath());
        short[] pcm = new short[raw.length / 2];
        ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm);
        long before = Debug.getPss();
        AtomicInteger none = new AtomicInteger();
        LiveEar short1 = ear(lang, none, null, 0); // a take that ends while its model still loads, and the next one at once
        short1.start();
        Thread.sleep(50);
        short1.stop();
        try (PrintWriter out = new PrintWriter(new File(getFilesDir(), lang + "-" + sound + ".tsv"), "UTF-8")) {
            long zero = SystemClock.elapsedRealtime(), cpu = Process.getElapsedCpuTime(), slowest = 0, most = 0, hearsAt = -1;
            LiveEar ear = ear(lang, none, out, zero);
            ear.start();
            short[] block = new short[1024];
            for (int at = 0, n = 0; at + 1024 <= pcm.length; at += 1024, n++) {
                System.arraycopy(pcm, at, block, 0, 1024);
                long wait = zero + (at + 1024) / 16 - SystemClock.elapsedRealtime(); // a block is there when its last sample is
                if (wait > 0) Thread.sleep(wait);
                long t = System.nanoTime();
                ear.feed(block, 1024);
                slowest = Math.max(slowest, System.nanoTime() - t);
                if (hearsAt < 0 && ear.hears()) hearsAt = SystemClock.elapsedRealtime() - zero;
                if (n % 150 == 100) most = Math.max(most, Debug.getPss());
            }
            Thread.sleep(1_500);
            cpu = Process.getElapsedCpuTime() - cpu;
            String all = ear.soFar();
            ear.stop();
            Thread.sleep(3_000);
            boolean gone = Thread.getAllStackTraces().keySet().stream().noneMatch(one -> one.getName().equals("autark-live-ear"));
            System.gc();
            Thread.sleep(500);
            say(lang + " " + sound + " " + pcm.length / 16 + " ms sound, first word after " + hearsAt + " ms, cpu " + cpu + " ms, slowest feed " + slowest / 1000 + " us, memory before " + before / 1024
                    + " most " + most / 1024 + " after " + Debug.getPss() / 1024 + " MB, thread gone " + gone + ", none " + none.get());
            say(lang + " heard: " + all);
        }
    }
}
