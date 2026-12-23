// Owns: host checks of who hears the name of "Hey Autark" alone (NameHearer): the plan first, and then nobody else; without it
// the PC, with the cut itself and the person's language; both within WakeCheck.ALONE_WAIT_MS; the PC's small model, a refusal
// and a missing file are nobody; and in WakeCheck a call the first seconds lost comes back over the PC.
// Never: a real link, a login or a device.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;

public final class NameHearerTest {
    private static int assertions;
    private static long now;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** A PC that takes the file and answers with `heard`, each request after `took` ms. */
    private static final class Pc implements NameHearer.Pc {
        final List<String> asked = new ArrayList<>();
        final List<Map<String, Object>> params = new ArrayList<>();
        final List<Long> limits = new ArrayList<>();
        Object file = Json.map("id", "file_1"), heard = Json.map("text", "Hey Autark");
        Exception refuses;
        long took;

        @Override public Object request(String method, Map<String, Object> with, long ms) throws Exception {
            asked.add(method);
            params.add(with);
            limits.add(ms);
            now += took;
            if (refuses != null) throw refuses;
            return "files.upload".equals(method) ? file : heard;
        }
    }

    private static NameHearer.Plan none(long took) {
        return (wav, language, ms) -> { now += took; throw new PlanHearing.Missed("no login at hand"); };
    }

    private static String hear(NameHearer.Plan plan, Pc pc) throws InterruptedException {
        try { return new NameHearer(plan, pc, "de-AT", () -> now).hear(new byte[] { 1, 2, 3 }, ""); }
        catch (HeldAudio.Unheard nobody) { return null; }
    }

    private static short[] voice(int ms) {
        short[] pcm = new short[SpokenAudio.samples(ms)];
        for (int i = 0; i < pcm.length; i++) pcm[i] = (short) (6_000 * Math.sin(2 * Math.PI * 180 * i / SpokenAudio.RATE));
        return pcm;
    }

    public static void main(String[] args) throws Exception {
        Pc pc = new Pc();
        int[] limit = new int[1];
        check("Hey Autark.".equals(hear((wav, language, ms) -> { limit[0] = ms; return "Hey Autark."; }, pc)), "the plan's text is the text");
        check(limit[0] == WakeCheck.ALONE_WAIT_MS && pc.asked.isEmpty(), "it has all of the time, and the PC is not asked");
        check("".equals(hear((wav, language, ms) -> "", pc)) && pc.asked.isEmpty(), "nor when the plan heard no words");

        pc.took = 200;
        check("Hey Autark".equals(hear(none(0), pc)), "without a login the PC hears it");
        check(pc.asked.equals(List.of("files.upload", "voice.transcribe")), "the file first, then its text: " + pc.asked);
        check(java.util.Arrays.equals(new byte[] { 1, 2, 3 }, Base64.getDecoder().decode((String) pc.params.get(0).get("dataBase64"))), "it is the cut itself");
        check("file_1".equals(pc.params.get(1).get("fileId")) && "de-AT".equals(pc.params.get(1).get("language")), "that file, in the person's language");
        check(!pc.params.get(1).containsKey("before") && !pc.params.get(1).containsKey("chatId"), "and nothing else of the person's");
        check(pc.limits.equals(List.of(2_000L, 1_800L)), "both requests share the time: " + pc.limits);

        Pc rest = new Pc();
        check("Hey Autark".equals(hear(none(1_500), rest)) && rest.limits.get(0) == 500, "a plan that failed late leaves the PC the rest");
        Pc late = new Pc();
        check(hear(none(1_800), late) == null && late.asked.isEmpty(), "and with less than PC_LEAST_MS left nobody hears it");
        Pc slow = new Pc();
        slow.took = 1_900;
        check(hear(none(0), slow) == null && slow.asked.size() == 1, "nor when the upload took the time");

        Pc small = new Pc();
        small.heard = Json.map("text", "Hey Autark", "fallback", true);
        check(hear(none(0), small) == null, "the small model nobody chose does not count");
        Pc lost = new Pc();
        lost.file = Json.map("ok", true);
        check(hear(none(0), lost) == null && lost.asked.size() == 1, "no file, no text");
        Pc refused = new Pc();
        refused.refuses = new Exception("not allowed");
        check(hear(none(0), refused) == null, "a refusal is nobody");
        Pc stopped = new Pc();
        stopped.refuses = new InterruptedException();
        try { hear(none(0), stopped); check(false, "a dropped take ends the wait"); }
        catch (InterruptedException stop) { check(true, "a dropped take ends the wait"); }
        Pc dropped = new Pc();
        Thread.currentThread().interrupt();
        try { hear(none(0), dropped); check(false, "and sends nothing more"); }
        catch (InterruptedException stop) { check(dropped.asked.isEmpty(), "and sends nothing more"); }
        Thread.interrupted();

        // The whole way: the first seconds lost the name, the second cut holds it, heard by the PC.
        Pc whole = new Pc() ;
        String[] texts = { "Hell oder", "Hey Autark" };
        WakeCheck lostCall = new WakeCheck();
        NameHearer over = new NameHearer(none(0), (method, with, ms) -> {
            if ("voice.transcribe".equals(method)) whole.heard = Json.map("text", texts[whole.asked.size() / 2]);
            return whole.request(method, with, ms);
        }, "de", () -> now);
        lostCall.again(over);
        short[] spoken = voice(WakeCheck.CHECK_MS);
        for (int at = 0; at < spoken.length; at += 320) lostCall.heard(java.util.Arrays.copyOfRange(spoken, at, Math.min(spoken.length, at + 320)), 320);
        check(lostCall.cuttable(), "the cuts are there");
        check(lostCall.holds("Hey, would you fancy a coffee?"), "a call the first seconds lost comes back over the PC");
        check(whole.asked.size() == 4, "with the second cut: " + whole.asked);

        System.out.println("NameHearerTest: " + assertions + " assertions passed");
    }
}
