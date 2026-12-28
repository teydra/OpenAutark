// Owns: host checks of the phone's own switch "Agents may work on this phone" (AgentsRule): an update changes nothing for anybody,
// off refuses everything, what the page shows, what a company's PC is told and when its old "Agents off" is kept, the words an agent
// reads through an older PC – and that UseLink asks the switch before every kind of step. Never: a device test (tools/phonepc shows it).
package com.teydralab.autark.android;

import com.teydralab.autark.android.AgentsRule.Choice;
import com.teydralab.autark.android.AgentsRule.Screen;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

public final class AgentsRuleTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        update();
        off();
        shown();
        told();
        words();
        wired();
        System.out.println(assertions + " agents-on-this-phone assertions passed.");
    }

    /** From the state before: nobody chose, so nothing is switched on or off. */
    private static void update() {
        check(AgentsRule.allowed(true, Choice.NONE) && AgentsRule.screen(true, Choice.NONE, true), "untouched: every part decides as before");
        check(!AgentsRule.shown(Choice.NONE, false), "nothing was on: the switch shows off");
        check(AgentsRule.shown(Choice.NONE, true), "something was on: the switch shows on");
        check(AgentsRule.screenShown(Choice.NONE, true, true, true) == Screen.ON, "phone use was on: it shows on");
        check(AgentsRule.screenShown(Choice.NONE, true, true, false) == Screen.STEP, "agreed before, Android's switch missing: one step is left, and an agent's step says so");
        check(AgentsRule.screenShown(Choice.NONE, true, false, false) == Screen.OFF, "never agreed: off");
        check(AgentsRule.asks(Choice.NONE, false), "nothing was on and nobody chose: an agent may ask the person here");
        check(!AgentsRule.asks(Choice.NONE, true), "something was on: nothing is asked again");
        for (Choice choice : new Choice[] { Choice.ON, Choice.OFF }) for (boolean anything : new boolean[] { true, false })
            check(!AgentsRule.asks(choice, anything), "the person chose " + choice + ": that holds, no agent asks");
        check(AgentsRule.screenAsks(Choice.ON, true, false), "on, and never agreed to phone use: an agent may ask for the screen here");
        check(!AgentsRule.screenAsks(Choice.ON, false, false), "\"Don't ask\" at the screen: that holds");
        check(!AgentsRule.screenAsks(Choice.ON, true, true) && !AgentsRule.screenAsks(Choice.OFF, true, false), "agreed, or everything off: nothing to ask");
        check(!AgentsRule.news(0, 0), "nobody tapped: the PC is not told to change anything");
        check(AgentsRule.keepsOff(Choice.NONE, false, 0, 0, false), "\"Agents off\" from the PC before: the phone keeps it");
        check(!AgentsRule.keepsOff(Choice.NONE, false, 0, 0, true), "allowed on the PC before: nothing changes");
    }

    private static void off() {
        check(!AgentsRule.allowed(true, Choice.OFF), "off: nothing at all");
        check(!AgentsRule.screen(true, Choice.OFF, true), "off: not the screen either, though it stays remembered");
        check(AgentsRule.allowed(true, Choice.ON) && !AgentsRule.screen(true, Choice.ON, false), "only the screen off: the rest goes on");
        for (Choice choice : Choice.values()) check(AgentsRule.allowed(false, choice) && AgentsRule.screen(false, choice, false), "an app without the switch refuses nothing: " + choice);
    }

    private static void shown() {
        check(AgentsRule.shown(Choice.ON, false) && !AgentsRule.shown(Choice.OFF, true), "a choice shows as it is");
        check(AgentsRule.screenShown(Choice.ON, true, true, false) == Screen.STEP, "agreed, Android's switch missing: one step is left");
        check(AgentsRule.screenShown(Choice.ON, true, false, false) == Screen.OFF, "not agreed: off");
        check(AgentsRule.screenShown(Choice.ON, true, false, true) == Screen.OFF, "Android's switch alone is no agreement");
        check(AgentsRule.screenShown(Choice.ON, false, true, true) == Screen.OFF, "switched off here: off, whatever Android has");
        check(AgentsRule.screenShown(Choice.OFF, true, true, true) == Screen.OFF, "everything off");
    }

    private static void told() {
        check(AgentsRule.news(3, 2) && !AgentsRule.news(3, 3), "a tap is told once per company");
        check(!AgentsRule.keepsOff(Choice.ON, true, 3, 3, false), "a tap here counts over what the PC had");
        check(!AgentsRule.keepsOff(Choice.ON, false, 2, 3, false), "tapped while the PC answered: the tap counts");
        check(AgentsRule.keepsOff(Choice.ON, false, 3, 3, false), "an older PC's \"Agents off\" after that is a no as well");
        check(!AgentsRule.keepsOff(Choice.OFF, false, 3, 3, false), "off already");
    }

    /** What the PC before this switch does with them: runtime/phone/app-driver.ts and ask-use.ts. */
    private static void words() {
        for (String text : new String[] { AgentsRule.OFF, AgentsRule.SCREEN_OFF }) {
            check(text.length() <= 300, "cut by the PC: " + text.length());
            check(!text.matches("(?is).*(^Phone use is off|phone-use disclosure|Unknown step files|notification \"Let the AI use this phone\").*"), "the PC would put \"ask the person to turn it on\" in its place");
            check(text.contains("Settings › Devices"), "says where the person changes it");
        }
    }

    /** The order in UseLink.received: the switch comes before the first step an agent can ask for. */
    private static void wired() throws Exception {
        Path source = Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java");
        String link = new String(Files.readAllBytes(source), StandardCharsets.UTF_8);
        int start = link.indexOf("private void received("), end = link.indexOf("\n    }", start);
        check(start >= 0 && end > start, "the incoming step handler");
        String received = link.substring(start, end);
        int gate = received.indexOf("if (!AgentsHere.allowed(context))");
        check(gate > 0 && gate < received.indexOf("sharedFiles.request(") && gate < received.indexOf("RecordSession.busy()") && gate < received.indexOf("steps.post(() -> {"), "files, recordings and steps ask the switch first");
        int run = link.indexOf("private Object runStep(");
        check(run > 0 && link.indexOf("AgentsHere.screen(context)", run) < link.indexOf("service.beginStep(", run), "a step that waited asks again before it runs");
        check(link.contains("AgentsHere.link(onService)") && link.contains("AgentsHere.unlink(onService)"), "every company's PC hears of a change");
    }
}
