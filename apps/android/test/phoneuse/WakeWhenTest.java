// Owns: host checks of when "Hey Autark" listens (WakeWhen): in every state of an open phone while the bubble is
// there, on the locked one with its switch and a PC, and otherwise with the reason its log line and its notice say. Never: Android or the microphone.
package com.teydralab.autark.android.phoneuse;

import java.util.HashSet;
import java.util.Set;

public final class WakeWhenTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void is(WakeWhen got, WakeWhen wanted, String what) { check(got == wanted, what + ": " + got); }

    public static void main(String[] args) {
        // on, allowed, linked | the bubble put away | dark, its switch, a PC reached | busy
        is(WakeWhen.now(true, true, true, false, false, false, true, false), WakeWhen.LISTENS, "an open phone – nothing here asks for another app in front, or whether the bubble is drawn just now");
        is(WakeWhen.now(true, true, true, false, false, false, false, false), WakeWhen.LISTENS, "open with its PC away: the words are kept as a draft");
        is(WakeWhen.now(true, true, true, false, true, true, true, false), WakeWhen.LISTENS, "locked or dark, with its switch and a PC");
        is(WakeWhen.now(true, true, true, false, true, false, true, false), WakeWhen.LOCKED, "locked without its switch");
        is(WakeWhen.now(true, true, true, false, true, true, false, false), WakeWhen.AWAY, "locked without a PC that could do anything");
        is(WakeWhen.now(false, true, true, false, false, true, true, false), WakeWhen.OFF, "switched off");
        is(WakeWhen.now(true, false, true, false, false, true, true, false), WakeWhen.RIGHT, "the microphone not allowed");
        is(WakeWhen.now(true, true, false, false, false, true, false, false), WakeWhen.UNLINKED, "no company open");
        is(WakeWhen.now(true, true, true, false, false, true, true, true), WakeWhen.BUSY, "a call or a dictation has the microphone");
        // Stanislaus, 23.12.2026: put away, it must not listen – open, locked or dark, and whoever has the microphone
        for (int i = 0; i < 16; i++) is(WakeWhen.now(true, true, true, true, (i & 1) != 0, (i & 2) != 0, (i & 4) != 0, (i & 8) != 0), WakeWhen.HIDDEN, "the bubble put away: " + i);
        is(WakeWhen.now(false, true, true, true, false, true, true, false), WakeWhen.OFF, "switched off, and the bubble put away: the switch is the reason");
        is(WakeWhen.now(true, false, true, true, false, true, true, false), WakeWhen.RIGHT, "what the person has to allow comes first");
        check(!WakeWhen.HIDDEN.may() && WakeWhen.HIDDEN.heard(false) == WakeWhen.HIDDEN && WakeWhen.HIDDEN.notice.contains("bubble"), "its microphone is closed, and the notice says why");
        is(WakeWhen.LISTENS.heard(false), WakeWhen.LOST, "it may, but no microphone runs: never said to listen");
        is(WakeWhen.LISTENS.heard(true), WakeWhen.LISTENS, "it runs");
        is(WakeWhen.BUSY.heard(false), WakeWhen.BUSY, "another reason stays the reason");

        Set<String> lines = new HashSet<>();
        for (WakeWhen one : WakeWhen.values()) {
            boolean listens = one == WakeWhen.LISTENS, soon = one == WakeWhen.BUSY;
            check(lines.add(one.line(true, false, false)), one + ": a reason of its own");
            check(one.line(false, true, true).startsWith("not listening: ") != listens, one + ": the log says whether it listens");
            check(one.notice.startsWith("Listening") == (listens || soon), one + ": the notice says so only while it does, or for a dictation's moment");
            check(one.may() == (listens || soon || one == WakeWhen.TAKEN || one == WakeWhen.LOST), one + ": whether the phone's state allows it");
        }
        check(WakeWhen.TAKEN.notice.contains("another app"), "another app has the sound: the notice says so, not \"Listening\" (Fable's review of 22.12.2026)");
        check("listening (Autark in front, no bubble)".equals(WakeWhen.LISTENS.line(false, true, false)), "the state beside it");
        System.out.println("WakeWhenTest: " + assertions + " assertions passed");
    }
}
