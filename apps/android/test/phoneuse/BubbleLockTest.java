// Owns: host checks of the bubble's gear strip (R27, #83: the settings open in the bubble, no dialog): the lock-screen row
// moves through Off, On and On with a note and back, and the strip's rows are wired in place. Never: a device test.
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

    public static void main(String[] args) throws Exception {
        // what an app before 23.12.2026 stored, and nothing chosen yet, is Send; only an explicit Off stays Off
        for (String stored : new String[] { null, "", "on", "note", "send", "garbage" }) check(BubbleLock.mode(stored).equals(BubbleLock.SEND), stored + " is Send");
        check(BubbleLock.mode("off").equals(BubbleLock.OFF) && BubbleLock.mode("keep").equals(BubbleLock.KEEP), "Off and Keep for me stay");
        // "Hey Autark" had a switch of its own for the locked phone: turned off there, all of it is off until he chooses in the bubble
        for (String stored : new String[] { null, "on", "note", "send", "keep", "off" }) {
            check(BubbleLock.mode(BubbleLock.choice(stored, false)).equals(BubbleLock.OFF), "the old Off stays off: " + stored);
            check(BubbleLock.mode(BubbleLock.choice(stored, true)).equals(BubbleLock.mode(stored)), "the old On, and nothing stored, say nothing: " + stored);
        }
        String chooser = source("BubbleSettings");
        check(chooser.contains("place.getBoolean(BubbleLock.OLD_EAR, true)") && chooser.contains("putString(BubbleLock.KEY, value).remove(BubbleLock.OLD_EAR).apply()") && !chooser.contains("ORDER[which]).apply()"), "never touched it is on, and choosing ends it");
        check(BubbleLock.next(null).equals(BubbleLock.KEEP) && BubbleLock.next("note").equals(BubbleLock.KEEP), "Send goes to Keep for me");
        check(BubbleLock.next(BubbleLock.KEEP).equals(BubbleLock.OFF) && BubbleLock.next(BubbleLock.OFF).equals(BubbleLock.SEND), "then Off, then Send again");
        check(BubbleLock.row(null).equals("Lock screen: Send") && BubbleLock.row("keep").equals("Lock screen: Keep for me") && BubbleLock.row("off").equals("Lock screen: Off"), "the row names the choice");

        // what becomes of what is sent there
        check(Outbox.marks(null, true).equals(java.util.Arrays.asList(Outbox.NOTE, Outbox.ASK)), "Send: with the note, and the PC reads it first");
        check(Outbox.marks("keep", true).equals(java.util.Collections.singletonList(Outbox.WAIT)), "Keep for me: it waits, and is his own once he sends it");
        check(Outbox.marks("off", true) == null, "Off: nothing goes");
        // second review of 23.12.2026: Send tapped in a take on the locked phone, and unlocked before its words were there
        java.util.List<String> unlocked = Outbox.marks(null, false), noted = Outbox.marks(null, true), held = Outbox.marks("keep", true);
        check(Outbox.stricter(noted, unlocked).equals(noted) && Outbox.stricter(held, unlocked).equals(held), "what held at the tap holds");
        check(Outbox.stricter(unlocked, noted).equals(noted) && Outbox.stricter(unlocked, held).equals(held) && Outbox.stricter(unlocked, unlocked).isEmpty(), "so does what came since");
        check(Outbox.stricter(noted, held).containsAll(noted) && Outbox.stricter(noted, held).containsAll(held) && Outbox.stricter(noted, noted).equals(noted), "and both, once each");
        check(Outbox.stricter(null, unlocked) == null && Outbox.stricter(unlocked, null) == null, "nothing may go stays that");
        for (String stored : new String[] { null, "keep", "off" }) check(Outbox.marks(stored, false).isEmpty() && BubbleLock.shows(stored, false), "unlocked the choice changes nothing");
        check(BubbleLock.shows(null, true) && BubbleLock.shows("keep", true) && !BubbleLock.shows("off", true), "the bubble stays but in Off");

        // the note stands in front, and each line that becomes a to-do of its own has it
        String note = BubbleLock.NOTE_TEXT;
        check(BubbleLock.body("Buy milk", true, true).equals(note + ": Buy milk") && BubbleLock.body("Buy milk", false, true).equals("Buy milk"), "in front, with a colon");
        check(BubbleLock.body("Buy milk\n\nCall Anna", true, true).equals(note + ": Buy milk\n\n" + note + ": Call Anna"), "two to-dos: both say it");
        check(BubbleLock.body("Buy milk\nCall Anna", true, false).equals(note + ": Buy milk\nCall Anna"), "one message: once");
        check(BubbleLock.body(" ", true, true).equals(note + ".") && BubbleLock.body(null, true, false).equals(note + "."), "a photo alone: the note alone");
        check(note.contains("locked phone") && note.contains("probably") && note.contains("not certain") && note.contains("without this message") && !note.contains("\n") && !note.contains(":"), "what it says");
        check(BubbleLock.reply(null, true, "yes").equals(note + ": yes") && BubbleLock.reply("keep", true, "yes") == null && BubbleLock.reply("off", true, "yes") == null, "the line for a run goes with it, or stays in its field");

        String hotword = source("Hotword");
        check(!hotword.contains("LOCKED =") && hotword.contains("return on(context) && BubbleLock.shows(BubbleSettings.choice(place(context)), true);"), "the same choice decides whether the locked phone listens");
        String button = source("TodoButton");
        check(button.contains("private String lockChoiceNow() { return BubbleSettings.choice(place); }") && button.contains("BubbleLock.KEY.equals(key) || BubbleLock.OLD_EAR.equals(key)") && !button.contains("getString(BubbleLock.KEY"), "and the bubble reads the same, and follows when either changes");
        int strip = button.indexOf("private void renderSettings()");
        check(strip > 0, "renderSettings exists");
        String settings = button.substring(strip, button.indexOf("\n    }\n", strip));
        check(!settings.contains("BubbleSettings.open"), "the gear strip opens no dialog");
        check(settings.contains("this::cycleLock"), "the lock row changes in place");
        String cycle = button.substring(button.indexOf("private void cycleLock()"));
        check(settings.contains("this::toggleHotword") && settings.contains("this::togglePhoneAudio"), "the switches of Hey Autark and of phone audio stand beside it");
        // the owner, 24.12.2026: these two switch on the locked phone as well; the choice for the lock screen itself does not
        check(cycle.startsWith("private void cycleLock() {\n        if (locked()) { say(UNLOCK); return; }"), "the lock screen's own choice: only on the unlocked phone");
        check(button.contains("private void toggleHotword() {\n        if (locked() && !Mic.allowed(service)) { say(UNLOCK); return; }\n        boolean ask = Hotword.toggle(service);"), "Hey Autark switches there too, unless Android has to ask for the microphone first");
        check(button.contains("private void togglePhoneAudio() {\n        boolean on = !PhoneAudio.on(service);"), "phone audio switches there too");
        String done = button.substring(button.indexOf("private void switched() {"));
        check(done.substring(0, done.indexOf("\n    }\n")).contains("UNLOCK.contentEquals(line.getText())) say(null);") && button.split(" switched\\(\\);", -1).length == 5, "a row that did switch leaves no \"Unlock the phone\" of the tap before it");
        String take = button.substring(button.indexOf("private void dictate(MicSource said) {"));
        int alone = take.indexOf("if (locked() && !ProjectionKeep.parked()) { startDictation(link, null, PhoneAudioText.LOCKED, null); return; }");
        check(alone > 0 && alone < take.indexOf("PhoneAudioAsk.ask("), "and a take there does not wait for a question behind the lock screen");
        // a locked phone shows nothing of an agent, and no picture of its owner's
        check(button.contains("if (!readable) return;\n        UseLink link") && button.contains("private void renderNow() {\n        if (!quickReadable) return;"), "no message, name or count is even asked for");
        check(button.contains("if (on && !BubbleLock.readable(locked()))") && button.contains("locked() ? \"✓ Sent.\" : BubbleChat.sentLine("), "no list of chats, and no name in what it says");
        check(button.contains("paste.setVisibility(readable ?") && button.contains("private void pasteHere() {\n        if (!BubbleLock.readable(locked())) return;"), "nor what he copied");
        check(button.contains("!BubbleLock.readable(locked()) ? new ArrayList<>() : stuck ? outbox.unsent(company()) : outbox.waiting(company())") && button.contains("if (aiTap() || guarded()) return;\n            try { outbox.release(entry); }") && button.contains("if (aiTap() || guarded()) return;\n            if (!outbox.drop(entry.id))"), "what waits shows, and goes or is deleted, only on the phone its owner unlocked");
        // a call from the locked phone
        int open = button.indexOf("private void opened()");
        String opened = button.substring(open, button.indexOf("\n    }\n", open));
        check(opened.indexOf("> openedUntil") < opened.indexOf("if (guarded()) return;") && opened.indexOf("if (guarded()) return;") < opened.indexOf("then.run();"), "it starts once its owner unlocked it, and not hours later");
        check(button.contains("main.post(() -> { sync(); opened(); });") && button.contains("UnlockThen.GIVE_UP_MS"), "the unlock starts it");
        check(cycle.indexOf("locked()") < cycle.indexOf("BubbleSettings.choose("), "a locked phone changes nothing");

        // calls from the locked phone: never dialled before the owner chose, and only as he chose
        check(BubbleLock.calls(null) == BubbleLock.Calls.ASK, "never chosen: ask, dial nothing");
        check(BubbleLock.calls("unlock") == BubbleLock.Calls.UNLOCK && BubbleLock.calls("") == BubbleLock.Calls.UNLOCK && BubbleLock.calls("garbage") == BubbleLock.Calls.UNLOCK, "a no, and anything unknown, waits for the unlock");
        check(BubbleLock.calls("allow") == BubbleLock.Calls.ALLOW, "only an explicit yes calls from the locked phone");
        check(BubbleLock.callsRow(null).equals("Locked calls: Not set") && BubbleLock.callsRow("unlock").equals("Locked calls: Unlock first") && BubbleLock.callsRow("allow").equals("Locked calls: Allowed"), "the row names the choice");
        check(BubbleLock.title(true, false).equals("Calls while the phone is locked?") && BubbleLock.title(true, true).equals("Anrufe bei gesperrtem Handy?") && BubbleLock.title(false, false).equals("When the phone is locked"), "the question in both languages");
        check(BubbleLock.warning(false).contains("stranger") && BubbleLock.warning(true).contains("Fremdes"), "it warns of a stranger");
        check(BubbleLock.sendLabel("keep", false).contains("draft") && BubbleLock.sendLabel("keep", true).contains("Entwurf") && BubbleLock.sendLabel("send", false).startsWith("Send at once") && BubbleLock.sendLabel("send", true).startsWith("Sofort"), "draft or at once");

        // who may choose: the owner, past the phone's own lock, by his own tap
        check(chooser.contains("return keyguard == null || keyguard.isKeyguardLocked() || (service != null && service.agentHolds());"), "no lock screen, no agent's hold");
        check(chooser.contains("if (held()) { refuse(german); finish(); return; }") && chooser.contains("if (held() || BubbleTyping.aiTouched(AGENT_TOUCH_MS)) { refuse(german); return; }"), "checked when it opens and again on Save");
        check(chooser.contains("if (now != BubbleLock.Calls.ASK) calls.check("), "no answer is preselected");
        check(chooser.split("putString\\(BubbleLock.CALLS_KEY", -1).length == 3 && chooser.indexOf("putString(BubbleLock.CALLS_KEY") > chooser.indexOf("setPositiveButton("), "stored only by Save");
        check(!button.contains("putString(BubbleLock.CALLS_KEY") && !source("WakeTalk").contains("CALLS_KEY") && !source("SpokenTurn").contains("CALLS_KEY"), "neither the bubble nor the voice stores it");

        // the call itself
        int voice = button.indexOf("private void callByVoice(");
        String call = button.substring(voice, button.indexOf("\n    }\n", voice));
        int ask = call.indexOf("if (calls == BubbleLock.Calls.ASK) { endStopWord(); askLockedCalls(); return; }");
        int allowed = call.indexOf("if (calls == BubbleLock.Calls.ALLOW) { startCall(");
        check(ask > 0 && ask < allowed && allowed < call.indexOf("whenOpen("), "not chosen: asked; allowed: called; else the unlock first");
        check(call.indexOf("if (!locked()) {") < ask, "a phone an agent holds open calls nobody");
        check(button.contains("if (locked()) whenOpen(() -> { collapse(); BubbleSettings.askCalls(service); });"), "he is asked only once the phone is unlocked");
        check(button.contains("@Override public BubbleLock.Calls calls() { return lockedCalls(); }") && button.contains("@Override public void askCalls() { askLockedCalls(); }"), "the voice asks the bubble for the choice");
        check(button.contains("private void openLockSettings() {\n        if (locked()) { say(UNLOCK); return; }"), "the row opens the dialog on the unlocked phone only");
        check(button.contains("callInitial = DotCall.initial(locked() ? null : title);") && button.contains("if (!locked()) agentInitial(link, chat);"), "a locked phone shows no name of who is called");
        check(button.contains("String says = BubbleTarget.callSays(state, guarded() ? null : callName);"), "nor in the call's line");
        System.out.println("BubbleLockTest: " + assertions + " assertions passed");
    }
}
