// Owns: host checks of the locked phone's one setting (Autark works there, or it doesn't), of the question that switches it,
// and that the bubble's gear strip changes it only on an unlocked phone. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class BubbleLockTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String name) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/" + name + ".java")), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String method(String source, String start) {
        int from = source.indexOf(start);
        check(from >= 0, "there is " + start);
        return source.substring(from, source.indexOf("\n    }\n", from));
    }

    public static void main(String[] args) throws Exception {
        // everybody starts where nothing goes from the locked phone, also who had Send or Keep for me before; only his own yes is "works"
        for (String stored : new String[] { null, "", "on", "note", "send", "keep", "unlock", "garbage" }) check(BubbleLock.choice(stored, true).equals(BubbleLock.UNLOCK), stored + " is Unlock first");
        check(BubbleLock.choice("works", true).equals(BubbleLock.WORKS) && BubbleLock.works("works") && !BubbleLock.works("unlock") && !BubbleLock.works("off"), "works");
        // an explicit no of an earlier app holds, to this setting or to the old switch of "Hey Autark"
        check(BubbleLock.choice("off", true).equals(BubbleLock.OFF), "the old Off stays off");
        for (String stored : new String[] { null, "send", "keep", "works", "off" }) check(BubbleLock.choice(stored, false).equals(BubbleLock.OFF), "the old Hey Autark switch: " + stored);
        check(BubbleLock.shows("unlock", true) && BubbleLock.shows("works", true) && !BubbleLock.shows("off", true) && BubbleLock.shows("off", false), "the bubble stays on the locked phone but in Off");
        check(BubbleLock.access("off", true) == BubbleLock.Access.CLOSE && BubbleLock.access("off", false) == BubbleLock.Access.UNLOCKED_ONLY && BubbleLock.access("unlock", true) == BubbleLock.Access.OVER_LOCK, "over the lock");
        check(BubbleLock.reply("works", true, "yes").equals("yes") && BubbleLock.reply("unlock", true, "yes") == null && BubbleLock.reply("off", true, "yes") == null && BubbleLock.reply("unlock", false, "yes").equals("yes"), "a line for a run");
        check(!BubbleLock.readable(true) && BubbleLock.readable(false), "nothing of an agent on a locked phone, in every choice");
        check(BubbleLock.next("unlock").equals(BubbleLock.WORKS) && BubbleLock.next("works").equals(BubbleLock.UNLOCK) && BubbleLock.next("off").equals(BubbleLock.UNLOCK), "two values to tap through");
        check(BubbleLock.row("works").equals("Lock screen: Works") && BubbleLock.row("unlock").equals("Lock screen: Unlock first") && BubbleLock.row("off").equals("Lock screen: Off"), "the row names the choice");
        check((BubbleLock.QUESTION + " " + BubbleLock.WARNING).equals("Let Autark work on the lock screen too? Then anybody who holds your phone can give it orders."), "what he is asked");

        String chooser = source("BubbleSettings"), button = source("TodoButton"), hotword = source("Hotword");
        check(chooser.contains("place.getBoolean(BubbleLock.OLD_EAR, true)") && chooser.contains("putString(BubbleLock.KEY, value).remove(BubbleLock.OLD_EAR)"), "choosing ends an old no");
        check(hotword.contains("return on(context) && BubbleLock.shows(BubbleSettings.choice(place(context)), true);"), "the same choice decides whether the locked phone listens");
        check(button.contains("private String lockChoiceNow() { return BubbleSettings.choice(place); }") && button.contains("BubbleLock.KEY.equals(key) || BubbleLock.OLD_EAR.equals(key)"), "and the bubble follows it");

        // the setting changes on the unlocked phone only, by his own tap: the gear strip's row, or Yes to the question
        String cycle = method(button, "private void cycleLock()");
        check(cycle.startsWith("private void cycleLock() {\n        if (locked()) { say(UNLOCK); return; }"), "only on the unlocked phone");
        int guard = cycle.indexOf("keyguard == null || service.agentHolds() || BubbleTyping.aiTouched(");
        check(guard >= 0 && guard < cycle.indexOf("BubbleSettings.choose(place, BubbleLock.next(lockChoiceNow()));"), "not an agent's tap");
        String answer = method(button, "private void answer(boolean yes)");
        check(answer.contains("if (then == null || aiTap() || service.agentHolds()) return;") && answer.indexOf("if (!yes)") < answer.indexOf("BubbleSettings.choose(place, BubbleLock.WORKS)"), "No changes nothing, and no agent answers");
        check(answer.contains("if (!locked()) allow.run();\n        else whenOpen(allow);"), "Yes unlocks first, then switches");
        check(button.split("BubbleSettings.choose\\(", -1).length == 3, "no third way changes it, no voice");
        String settings = method(button, "private void renderSettings()");
        check(settings.contains("this::cycleLock") && settings.contains("lockRow.setFilterTouchesWhenObscured(true)") && settings.contains("quick.addView(lockRow)"), "the row changes in place on an unobscured tap");
        check(settings.contains("this::toggleHotword") && settings.contains("this::togglePhoneAudio"), "the switches of Hey Autark and of phone audio stand beside it");

        // nothing of his goes from a locked phone that may not act: Send and Call ask instead
        check(button.contains("private boolean mayActNow() { return !locked() || BubbleLock.works(lockChoiceNow()); }"), "one rule");
        String submit = method(button, "private void submit(boolean omitPage, SpokenTurn.Request said)");
        check(submit.indexOf("if (!mayActNow())") > 0 && submit.indexOf("askLockScreen(null, () -> UnlockThen.ask(service))") > submit.indexOf("if (!mayActNow())"), "Send asks");
        check(button.contains("if (!mayActNow()) { askThenCall(() -> { autoOnce = skipAuto; if (root != null) call(); }); return; }")
                && button.contains("if (!mayActNow()) { askThenCall(() -> { if (root != null) callPicked(link, chat); }); return; }"), "Call asks");

        // a locked phone shows nothing of an agent, and no picture of its owner's
        check(button.contains("if (!readable) return;\n        UseLink link") && button.contains("private void renderNow() {\n        if (!quickReadable) return;"), "no message, name or count is even asked for");
        check(button.contains("if (on && !BubbleLock.readable(locked()))") && button.contains("locked() ? \"✓ Sent.\" : BubbleChat.sentLine("), "no list of chats, and no name in what it says");
        check(button.contains("paste.setVisibility(readable ?") && button.contains("private void pasteHere() {\n        if (!BubbleLock.readable(locked())) return;"), "nor what he copied");
        check(button.contains("callInitial = DotCall.initial(locked() ? null : title);") && button.contains("if (!locked()) agentInitial(link, chat);"), "a locked phone shows no name of who is called");
        check(button.contains("String says = BubbleTarget.callSays(state, guarded() ? null : callName);"), "nor in the call's line");

        // what waits for the unlock starts with it, and not hours later
        String opened = method(button, "private void opened()");
        check(opened.indexOf("> openedUntil") < opened.indexOf("if (guarded()) return;") && opened.indexOf("if (guarded()) return;") < opened.indexOf("then.run();"), "once unlocked, and in time");
        check(button.contains("main.post(() -> { sync(); opened(); });") && button.contains("UnlockThen.GIVE_UP_MS"), "the unlock starts it");
        System.out.println("BubbleLockTest: " + assertions + " assertions passed");
    }
}
