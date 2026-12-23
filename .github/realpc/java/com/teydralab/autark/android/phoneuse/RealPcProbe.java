// THROWAWAY (8.1.11): the phone's own code from the wake on, without Android: PhoneConnection pairs with a real headless PC, and
// WakeCheck with NameHearer hears takes over the encrypted link, no plan login. As Dictation: one worker; the hit's sound is there
// at once, what comes behind it arrives at its real pace. No take is a person's own: synthetic voices and public recordings.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.OpenLink;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.relay.PhoneConnection;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public final class RealPcProbe {
    private static final int BLOCK = 1_600;
    private static final String LANGUAGE = "de";
    private static final PrintStream SAY = new PrintStream(System.out, true, StandardCharsets.UTF_8);
    private static PhoneConnection link;

    public static void main(String[] args) throws Exception {
        String relay = args[0], code = args[1];
        List<String> rows = Files.readAllLines(Path.of(args[2]), StandardCharsets.UTF_8);
        Path wavs = Path.of(args[3]), out = Path.of(args[4]);
        int colds = Integer.parseInt(args[5]);
        BufferedReader told = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PhoneConnection.Paired paired = PhoneConnection.pair(relay, code, "Test phone", new PhoneConnection.Pairing(), (digits, pc, joining) -> SAY.println("PAIRING"));
        SAY.println("PAIRED");
        link = new PhoneConnection(paired, new PhoneConnection.Status() {
            @Override public void changed(String text, boolean connected) { SAY.println("LINK " + connected + " " + text); }
        });
        OpenLink.start(link);
        linked();
        int cold = 0;
        for (String row : rows) { // the PC starts anew before each of these: its model is not in memory
            String[] take = row.split("\t", -1);
            if (cold == colds) break;
            if (!"yes".equals(take[1]) || !"quiet".equals(take[3])) continue;
            cold++;
            SAY.println("COLD");
            for (String line = told.readLine(); !"GO".equals(line); line = told.readLine()) if (line == null) throw new IllegalStateException("the other side went");
            Thread.sleep(1_000);
            linked();
            take(take, wavs, out, "cold");
        }
        for (String row : rows) take(row.split("\t", -1), wavs, out, "warm");
        SAY.println("DONE");
        System.exit(0);
    }

    private static void linked() throws Exception {
        long end = now() + 120_000;
        while (true) {
            if (link.pageLink().linked()) try { request("voice.localModels", Json.map(), 5_000); return; } catch (Exception notYet) { /* the old channel */ }
            if (now() > end) throw new IllegalStateException("no link to the PC");
            Thread.sleep(200);
        }
    }

    private static long now() { return System.nanoTime() / 1_000_000; }

    /** UseLink.request. */
    private static Object request(String method, Map<String, Object> params, long ms) throws Exception {
        AtomicReference<Object> result = new AtomicReference<>();
        AtomicReference<String> error = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        link.pageLink().appCall(method, params, new PageLink.Answer() {
            @Override public void result(Object value) { result.set(value); done.countDown(); }
            @Override public void error(String message, String why) { error.set(why + ": " + message); done.countDown(); }
        });
        if (!done.await(ms, TimeUnit.MILLISECONDS)) throw new Exception("late");
        if (error.get() != null) throw new Exception(error.get());
        return result.get();
    }

    private static void take(String[] row, Path wavs, Path out, String mode) throws Exception {
        byte[] wav = Files.readAllBytes(wavs.resolve(row[0] + ".wav"));
        short[] all = new short[(wav.length - 44) / 2];
        ByteBuffer.wrap(wav, 44, all.length * 2).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(all);
        int hit = 48_000, words = Math.min(40_000, -Integer.parseInt(row[4])), from = hit - words; // begin, counted from the hit
        List<Object> heard = java.util.Collections.synchronizedList(new ArrayList<>());
        long[] at = { now(), -1, -1 }; // the hit; kept; the whole answer
        Boolean[] answer = { null };
        int[] pieces = { 0 };
        WakeCheck check = new WakeCheck();
        NameHearer name = new NameHearer((sound, asked, ms) -> { throw new PlanHearing.Missed("no login at hand"); }, RealPcProbe::request, LANGUAGE, RealPcProbe::now);
        // what NameHearer hides (an Unheard has no reason of the PC's): each request to the PC, as it was answered
        check.again((sound, before) -> timed(heard, "cut", at[0], () -> name.hear(sound, before)));
        check.near((text) -> WakeCheck.yes(request("calls.said", WakeCheck.question(text), WakeCheck.NAME_MS)));
        check.words(words);
        HeldAudio.Hearer first = (sound, before) -> timed(heard, "first", at[0], () -> whole(sound, before, ++pieces[0]));
        ExecutorService worker = Executors.newSingleThreadExecutor();
        boolean[] confirmed = { false };
        for (int i = from, n; i < all.length && i < from + SpokenAudio.samples(WakeCheck.CHECK_MS) + BLOCK; i += n) {
            n = Math.min(BLOCK, all.length - i);
            long due = at[0] + Math.max(0, i + n - hit) / 16;
            while (now() < due) Thread.sleep(Math.max(1, due - now()));
            short[] complete = check.heard(java.util.Arrays.copyOfRange(all, i, i + n), n);
            if (check.cuttable()) worker.execute(() -> quietly(() -> { if (!confirmed[0] && check.alone(true)) { confirmed[0] = true; at[1] = now(); } }));
            if (complete != null) worker.execute(() -> quietly(() -> check.answer(complete, first, (held) -> {
                at[2] = now();
                answer[0] = held;
                if (Boolean.TRUE.equals(held) && !confirmed[0]) { confirmed[0] = true; at[1] = at[2]; }
            })));
        }
        worker.shutdown();
        if (!worker.awaitTermination(180, TimeUnit.SECONDS)) throw new IllegalStateException("take " + row[0] + " did not end");
        Map<String, Object> line = Json.map("n", Integer.parseInt(row[0]), "mode", mode, "kind", row[1], "group", row[2], "how", row[3],
                "kept", confirmed[0], "keptMs", at[1] < 0 ? -1 : at[1] - at[0], "answer", String.valueOf(answer[0]), "answerMs", at[2] < 0 ? -1 : at[2] - at[0], "heard", new ArrayList<>(heard));
        Files.writeString(out, Json.write(line) + "\n", StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        SAY.println("TAKE " + mode + " " + row[0]);
    }

    /** Dictation.hearer, its PC's way. */
    private static String whole(byte[] sound, String before, int piece) throws HeldAudio.Unheard, InterruptedException {
        try {
            String file = TodoPost.fileId(request("files.upload", SpokenAudio.upload(sound, piece), 60_000));
            if (file == null) throw new HeldAudio.Unheard("not taken");
            Object said = request("voice.transcribe", SpokenAudio.transcribe(file, LANGUAGE, before, null), 120_000);
            if (SpokenAudio.smallModelOnly(said)) throw new HeldAudio.Unheard("the small model heard it");
            return SpokenAudio.text(said);
        } catch (HeldAudio.Unheard | InterruptedException as) { throw as; }
        catch (Exception refused) { throw new HeldAudio.Unheard(String.valueOf(refused.getMessage())); }
    }

    private interface Hears { String text() throws HeldAudio.Unheard, InterruptedException; }
    private interface Work { void run() throws Exception; }

    private static String timed(List<Object> heard, String what, long hit, Hears hears) throws HeldAudio.Unheard, InterruptedException {
        long began = now();
        try {
            String text = hears.text();
            heard.add(Json.map("what", what, "text", text, "holds", WakeWord.heard(text), "from", began - hit, "ms", now() - began));
            return text;
        } catch (HeldAudio.Unheard nobody) {
            heard.add(Json.map("what", what, "none", String.valueOf(nobody.getMessage()), "from", began - hit, "ms", now() - began));
            throw nobody;
        }
    }

    private static void quietly(Work work) {
        try { work.run(); } catch (Exception failed) { SAY.println("FAILED " + failed); }
    }
}
