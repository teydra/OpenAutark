// Owns: who hears the name of "Hey Autark" alone (WakeCheck.alone): the person's plan from this phone, with a login it already
// holds, else the PC (files.upload and voice.transcribe, as Dictation.hearer does it) with whatever hears there. Both together
// have WakeCheck.ALONE_WAIT_MS, because the words after the name wait on the same worker: a plan that took all of it leaves the
// PC nothing. Without the PC's way nobody without a ChatGPT plan had anything of the cuts, and it is there that most calls were
// lost (hotword/README.md, 23.12.2026).
// Never: takes a text from the PC's small model, which nobody chose (SpokenAudio.smallModelOnly): what it makes of a second of
// sound was never measured; keeps, shows or repeats a cut.
package com.teydralab.autark.android.phoneuse;

import java.util.Map;
import java.util.function.LongSupplier;

final class NameHearer implements HeldAudio.Hearer {
    /** With less than this left, the PC is not asked: a request on its way costs that much. */
    static final int PC_LEAST_MS = 300;

    /** The plan from this phone (PlanHearing.soon). */
    interface Plan { String soon(byte[] wav, String language, int ms) throws PlanHearing.Missed; }

    /** The link to the PC (UseLink.request). */
    interface Pc { Object request(String method, Map<String, Object> params, long ms) throws Exception; }

    private final Plan plan;
    private final Pc pc;
    private final String language;
    private final LongSupplier clock;
    private int pieces;

    /** `clock`: milliseconds that only go forward. */
    NameHearer(Plan plan, Pc pc, String language, LongSupplier clock) {
        this.plan = plan;
        this.pc = pc;
        this.language = language;
        this.clock = clock;
    }

    @Override public String hear(byte[] wav, String before) throws HeldAudio.Unheard, InterruptedException {
        long end = clock.getAsLong() + WakeCheck.ALONE_WAIT_MS;
        try { return plan.soon(wav, language, WakeCheck.ALONE_WAIT_MS); }
        catch (PlanHearing.Missed missed) { /* the PC, in what is left of the time */ }
        String fileId = TodoPost.fileId(ask("files.upload", SpokenAudio.upload(wav, ++pieces), end));
        if (fileId == null) throw new HeldAudio.Unheard("Autark did not take the name");
        Object answer = ask("voice.transcribe", SpokenAudio.transcribe(fileId, language, "", null), end);
        if (SpokenAudio.smallModelOnly(answer)) throw new HeldAudio.Unheard("only the small model heard the name");
        return SpokenAudio.text(answer);
    }

    private Object ask(String method, Map<String, Object> params, long end) throws HeldAudio.Unheard, InterruptedException {
        long left = end - clock.getAsLong();
        if (left < PC_LEAST_MS) throw new HeldAudio.Unheard("no time left for the PC");
        if (Thread.currentThread().isInterrupted()) throw new InterruptedException(); // the take was dropped
        try { return pc.request(method, params, left); }
        catch (InterruptedException stop) { throw stop; }
        catch (Exception refused) { throw new HeldAudio.Unheard("Autark did not hear the name in time"); }
    }
}
