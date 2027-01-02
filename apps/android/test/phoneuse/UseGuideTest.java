// Owns: host checks of the guided way to phone control (UseGuide): the order of its steps, that the unlocking comes only after Android
// refused the switch, and that every step says what to tap. Never: a device test (Android's own screens are walked on the emulator).
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.phoneuse.UseGuide.Step;

public final class UseGuideTest {
    private static int assertions;

    public static void main(String[] args) {
        check(UseGuide.step(false, true, true, true, false, true, true) == Step.AGREE, "nothing before the yes, also with everything on");
        check(UseGuide.step(true, false, false, false, false, false, false) == Step.ALLOW, "Android's install switch first");
        check(UseGuide.step(true, false, true, false, true, false, false) == Step.GET, "then the add-on, whatever was tried before");
        check(UseGuide.step(true, true, true, false, false, false, false) == Step.SWITCH, "then its switch");
        check(UseGuide.step(true, true, true, false, true, false, false) == Step.UNLOCK, "back without it: the unlocking");
        check(UseGuide.step(true, true, true, true, true, false, false) == Step.NOTICE, "on: its second switch, without another install");
        check(UseGuide.step(true, true, true, true, false, false, true) == Step.NOTICE, "also for who needs no microphone");
        check(UseGuide.step(true, true, true, true, true, true, false) == Step.HEAR, "on or skipped: the microphone");
        check(UseGuide.step(true, true, true, true, false, true, true) == Step.DONE, "all there");
        for (Step step : Step.values()) {
            check(!UseGuide.title(step).isEmpty() && !UseGuide.button(step, false).isEmpty(), "a heading and a button: " + step);
            if (step != Step.AGREE && step != Step.DONE) check(UseGuide.words(step, "").contains("Autark Control"), "names the add-on: " + step);
        }
        check(UseGuide.words(Step.SWITCH, "").contains("Tap \"Autark Control\" and turn it on"), "the row in the list");
        check(UseGuide.words(Step.SWITCH, "Installed services").contains("Tap \"Installed services\", then \"Autark Control\""), "through the entry that holds it");
        check(UseGuide.words(Step.NOTICE, "").contains("nothing new to install") && UseGuide.words(Step.NOTICE, "").contains("calls only") && "Skip".equals(UseGuide.skip()), "what the second switch is for");
        check("Install".equals(UseGuide.button(Step.GET, false)) && "Try again".equals(UseGuide.button(Step.GET, true)), "after a try it says so");
        check(UseGuide.fetching(true, 42, false, null).equals("Loading… 42 %") && UseGuide.fetching(true, 100, false, null).equals("Checking…"), "how far it is");
        check(UseGuide.fetching(true, -1, false, null).contains("goes on by itself"), "a lost connection is no error");
        check(UseGuide.fetching(true, 100, true, null).contains("Tap \"Install\""), "Android asks");
        check(UseGuide.fetching(false, 0, false, "No room.").equals("No room.") && UseGuide.fetching(false, 0, false, null).isEmpty(), "what went wrong, or nothing");
        System.out.println(assertions + " guided phone-control assertions passed.");
    }

    private static void check(boolean ok, String what) { assertions++; if (!ok) throw new AssertionError(what); }
}
