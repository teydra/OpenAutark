// Owns: host checks of what happens between "Hey Autark" and the deed (SpokenTurn; Stanislaus, 22.12.2026): it waits while the
// person thinks, starts a call at the first pause when it is sure of the name, says meanwhile whom, lets "stopp" end it, asks
// back at most twice, never sends what nobody said to send, and loses nothing. In doubt (23.12.2026) nothing acts, it goes on while somebody
// speaks, and the PC's judgement ends it; on the locked phone what the PC holds, or the owner keeps, waits. Time is made up; no microphone, no PC.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class SpokenTurnTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** The phone of a turn: writes down what it is told, and knows when somebody spoke. */
    private static final class Fake implements SpokenTurn.Phone {
        final List<String> did = new ArrayList<>();
        final SpokenTurn turn;
        final boolean locked;
        long now = 1_000, spokeAt;
        boolean sure = true;
        boolean later; // it waits on the phone for its PC
        boolean alone; // no PC is in reach
        boolean amid; // the last look fell into running talk
        boolean begins; // a voice is only just beginning where the words of a look are cut (TakeSound.cut)
        int fresh; // how often what was read is left out of the next look

        Fake(boolean german, boolean locked) { this(german, locked, false); }

        Fake(boolean german, boolean locked, boolean keep) {
            this.locked = locked;
            turn = new SpokenTurn(this, german, locked, keep);
            turn.begin(now);
        }

        @Override public void look(boolean last, String action, List<String> among, List<String> chatRefs, List<String> names, String about, String after) { amid = turn.amid(); if (begins) turn.begun(); did.add("look" + (last ? " last" : "") + (action == null ? "" : " " + action + among) + (chatRefs.isEmpty() ? "" : " refs:" + chatRefs + " names:" + names) + (about.isEmpty() ? "" : " about:" + about) + (after == null ? "" : " after:" + after)); }
        @Override public void fresh() { fresh++; }
        @Override public void sure() { sure = true; did.add("sure"); }
        @Override public void ready() { did.add("ready"); }
        @Override public void say(String line) { did.add("say " + line); }
        @Override public void instead(String line) { did.add("instead " + line); }
        @Override public void call(String chat, String chatRef, String name, String before) { did.add("call " + chat + (chatRef == null ? "" : " ref:" + chatRef) + (before == null ? "" : " kept:" + before)); }
        @Override public void moonwalk(String words, boolean browser) { did.add("moon " + browser + " " + words); }
        @Override public void hangUp() { did.add("hangUp"); }
        boolean calls; // whether a call starts from the locked phone (BubbleLock.calls)
        @Override public boolean calls() { return calls; }
        SpokenTurn.Request sent;
        @Override public void send(SpokenTurn.Request request) {
            sent = request;
            did.add((request.hold ? "hold " : "send ") + request.text + (request.to == null ? "" : " to:" + (request.to.task ? "task " : "chat ") + request.to.id + " " + request.to.title + (request.to.people ? " people" : "")) + (request.at == 0 ? "" : " at:" + request.at));
        }
        @Override public void over(String kept) { did.add("over" + (kept == null ? "" : " kept:" + kept)); }
        @Override public boolean keeps() { return SpokenTurn.keeps(locked, sure); }
        @Override public boolean later() { return later; }
        @Override public boolean alone() { return alone; }

        Fake quiet(long ms) { for (long end = now + ms; now < end; ) { now += 200; turn.tick(now, spokeAt); } return this; }
        Fake speak(long ms) { for (long end = now + ms; now < end; ) { now += 200; spokeAt = now; turn.tick(now, spokeAt); } return this; }
        Fake answer(Object said) { return answer(turn.looks(), said); }
        Fake answer(int look, Object said) { turn.answer(look, said, now, spokeAt); return this; }
        /** The hearing found no "Hey Autark" in it. */
        Fake doubted() { sure = false; turn.doubt(true, now); return this; }
        Fake spoken() { now += 1_500; turn.spoken(now); return this; }
        String told() { String all = String.join(" | ", did); did.clear(); return all; }
    }

    private static Map<String, Object> said(String kind, Object... more) {
        Map<String, Object> out = new HashMap<>();
        out.put("kind", kind);
        for (int i = 0; i < more.length; i += 2) out.put((String) more[i], more[i + 1]);
        return out;
    }

    private static Map<String, Object> thomas() { return said("call", "conversationId", "c1", "name", "Thomas"); }
    /** A sound without a word, and the phone just began to say that it did not understand. */
    private static Fake missed(boolean locked) {
        Fake f = new Fake(false, locked);
        f.speak(3_000).quiet(1_400).answer(said("request", "text", "")).quiet(SpokenTurn.NOTHING_MS).told();
        check(f.answer(said("request", "text", "")).told().equals("say I did not understand that."), "it says so");
        return f;
    }
    /** "Ich rufe Thomas an." stands on the lock screen of a silenced phone, and the time for "stopp" (STOP_SHOWN_MS) begins. */
    private static Fake shown() {
        Fake f = new Fake(true, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).told();
        f.now += 400;
        f.turn.spoken(f.now, false);
        return f;
    }
    /** He says "Call Thomas" and pauses; the PC has read it when the ear has just heard 1.2 s without him. `soft`: how long from there
     *  on a softer voice may still be his. */
    private static Fake pausedFor(long soft, Object said) {
        Fake f = new Fake(false, false);
        f.speak(1_600).quiet(1_000).told();
        f.answer(said);
        check(f.told().isEmpty(), "an answer from before the pause was long enough waits");
        f.turn.softTo(f.now + 200 + soft);
        return f.quiet(200);
    }
    /** The pause was only 0.7 s, for the ear 1.2: the last word's end and the next one's beginning are soft. Nobody may be called in it. */
    private static void softly() {
        Fake f = pausedFor(300, thomas());
        check(f.told().isEmpty(), "a soft voice just began: nobody is called yet");
        check(f.speak(400).told().isEmpty(), "it was the person: the order from before that calls nobody");
        check(f.speak(600).quiet(600).told().equals("look") && f.answer(said("stop")).quiet(600).told().equals("say Stopped."), "all of it is read, and he took it back");
        check(pausedFor(300, thomas()).quiet(400).told().equals("say Calling Thomas. | call c1"), "it was nobody: it calls a moment later");
        check(pausedFor(0, thomas()).told().equals("say Calling Thomas. | call c1"), "no soft voice: it calls as soon as ever");
        f = pausedFor(60_000, thomas());
        check(f.told().isEmpty() && f.quiet(SpokenTurn.SOFT_MAX_MS).told().equals("say Calling Thomas. | call c1"), "a television goes on softly: it calls all the same");
        check(pausedFor(300, said("join", "conversationId", "c1", "name", "Team")).told().isEmpty(), "a meeting waits too");
        check(pausedFor(300, said("stop")).told().equals("say Stopped.") && pausedFor(300, said("send", "text", "Build it")).told().equals("send Build it | over"), "a stop does not, nor the end word: that one counts whatever he says after it");
        f = pausedFor(60_000, thomas());
        check(f.speak(600).quiet(1_400).told().equals("look") && f.answer(clara()).told().isEmpty() && f.quiet(SpokenTurn.SOFT_MAX_MS).told().equals("say Calling Clara. | call c2"), "every reading waits for its own moment, also when the one before it did");

        // the answer to a question back is read as the last one, and may be taken back just the same
        Object annas = Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier"));
        Object call = said("ask", "action", "call", "among", annas), tell = said("ask", "action", "tell", "among", annas, "text", "I am late");
        Object maier = said("call", "conversationId", "b", "name", "Anna Maier"), meyer = said("call", "conversationId", "a", "name", "Anna Meyer");
        check(pickedFor(0, call, maier).told().equals("say Calling Anna Maier. | call b"), "\"Anna Maier.\", and no soft voice: she is called at once");
        check(pickedFor(300, call, maier).quiet(400).told().equals("say Calling Anna Maier. | call b"), "a soft voice, and it was nobody: a moment later");
        f = pickedFor(300, call, maier);
        check(f.told().isEmpty() && f.speak(600).told().isEmpty(), "\"… no, Anna Meyer\": the one before it is not called");
        check(f.quiet(1_400).told().equals("look last call[a, b]") && f.answer(meyer).told().equals("say Calling Anna Meyer. | call a"), "the other one is");
        f = pickedFor(300, tell, said("send", "text", "I am late", "to", to("chat", "b", "Anna Maier", true)));
        check(f.told().isEmpty() && f.speak(600).quiet(1_400).told().equals("look last tell[a, b] about:I am late"), "a message to the one he picks waits too");
        check(f.answer(said("send", "text", "I am late", "to", to("chat", "a", "Anna Meyer", true))).told().equals("send I am late to:chat a Anna Meyer people | over"), "and goes to the other one");
        check(pickedFor(300, call, said("send", "text", "Build it")).told().equals("send Build it | over"), "the end word does not wait there either");
    }
    /** The PC is slow, or the "stopp" comes late: it was never read, and the call went on (review of 24.12.2026). */
    private static void lateStops() {
        for (long at : new long[] { 1_800, 4_800 }) for (long takes : new long[] { 1_600, 3_600, 6_000 }) for (boolean on : new boolean[] { true, false }) {
            Fake f = new Fake(false, true);
            f.speak(1_600).quiet(1_400).answer(thomas()).spoken().told();
            long from = f.now, readTo = 0, due = 0;
            boolean stopped = false;
            while (!f.turn.over() && !stopped && f.now - from < 30_000) {
                if (due > 0 && f.now >= due) {
                    due = 0;
                    stopped = f.answer(said(readTo >= at + 400 ? "stop" : "more")).told().startsWith("hangUp");
                    continue;
                }
                if (on || f.now - from < at + 400) f.speak(200); else f.quiet(200);
                if (f.told().equals("look")) { due = f.now + takes; readTo = f.now - from; }
            }
            check(stopped, "\"stopp\" " + at + " ms after the line, answers after " + takes + " ms, the talk " + (on ? "goes on" : "ends") + ": the call ends");
        }
    }
    /** He says "Call Thomas" and a soft "no" just as the words are cut: it lies behind them (review of 24.12.2026). */
    private static Fake begins() {
        Fake f = new Fake(false, false);
        f.begins = true;
        check(f.speak(1_600).quiet(600).told().equals("look"), "the pause is read as ever");
        return f;
    }
    private static void justBegun() {
        Fake f = begins();
        int cut = f.turn.looks();
        check(f.quiet(400).told().isEmpty() && f.quiet(200).told().equals("look"), "a word was just beginning there: a moment later all is read, with it");
        check(f.answer(cut, thomas()).quiet(1_000).told().isEmpty(), "the words without it call nobody");
        check(f.answer(said("stop")).quiet(200).told().equals("say Stopped."), "it was a \"no\"");
        f = begins();
        check(f.answer(thomas()).quiet(600).told().equals("look") && f.quiet(SpokenTurn.PAUSE_MS).told().isEmpty(), "nor when the PC is that quick");
        check(f.answer(thomas()).told().equals("say Calling Thomas. | call c1"), "a television begins again and again: it is read once more, not for ever");
        f = begins();
        check(f.speak(600).answer(thomas()).told().isEmpty() && f.quiet(600).told().equals("look"), "he speaks up: the next pause is read, as ever");
        f = begins();
        check(f.answer(said("send", "text", "Build it")).quiet(600).told().equals("send Build it | over"), "the end word was said, whatever begins after it");
        // the answer to a question back is the last reading, and the one with the word in it is too
        f = new Fake(false, false);
        f.speak(1_600).quiet(1_400).answer(said("ask", "action", "call", "among", Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier")))).spoken().told();
        f.begins = true;
        check(f.speak(600).quiet(1_200).told().equals("look last call[a, b]") && f.quiet(600).told().equals("look last call[a, b]"), "also after a question back");
        // in doubt, and its minute is over: judged once more with the word, and without an answer it ends in time all the same
        f = new Fake(false, false).doubted();
        f.begins = true;
        f.speak(SpokenTurn.DOUBT_MS).told();
        check(f.quiet(1_000 + SpokenTurn.JUDGE_MS).told().endsWith("over kept:"), "a doubt still ends");
    }
    /** The phone asked which Anna, and the PC read what he says to that. `soft`: as in pausedFor. */
    private static Fake pickedFor(long soft, Object question, Object said) {
        Fake f = new Fake(false, false);
        f.speak(1_600).quiet(1_400).answer(question).spoken().speak(600).quiet(1_400).told();
        f.turn.softTo(f.now + soft);
        return f.answer(said);
    }
    /** "Hey Autark, call Thomas" to the locked phone without internet: all of it was said before the phone knew the words. */
    private static Fake quick(boolean later) {
        Fake f = new Fake(false, true);
        f.sure = false;
        f.later = later;
        f.spokeAt = f.now;
        return f;
    }
    /** The spoken proof of 24.12.2026 lost that sentence: nobody spoke after the words, so nobody seemed to have said anything. */
    private static void beforeKnown() {
        Fake f = quick(true);
        check(f.quiet(400).turn.waits(f.spokeAt), "the microphone goes before anybody read it: it waits");
        check(f.quiet(1_000).answer(null).told().equals("look") && f.turn.waits(f.spokeAt), "and so it does when no PC answers");
        check(f.quiet(SpokenTurn.NOTHING_MS).answer(null).told().equals("look last | say Autark does not answer. Anything you said is kept for the bubble."), "it says what is true, also after the bare name");
        check(f.spoken().told().equals("over kept:") && f.turn.waits(f.spokeAt), "the sentence is kept");
        f = quick(true);
        f.quiet(1_400).answer(said("request", "text", "")).told();
        check(!f.turn.waits(f.spokeAt), "the PC heard the bare name: there is nothing to keep");
        check(f.quiet(SpokenTurn.NOTHING_MS).answer(null).told().equals("look last | say Autark does not answer.") && f.spoken().told().equals("over"), "also when it is gone after that");
        f = quick(false);
        check(!f.quiet(400).turn.waits(f.spokeAt) && f.quiet(1_000).answer(null).quiet(SpokenTurn.NOTHING_MS).answer(null).told().endsWith("say Autark does not answer.") && f.spoken().told().equals("over"), "a take that does not wait for its PC stays as it was");
        f = quick(true).doubted();
        check(!f.quiet(400).turn.waits(f.spokeAt) && f.quiet(SpokenTurn.NOTHING_MS).answer(null).quiet(1_000).answer(null).told().endsWith("over"), "nor is the room's talk kept, once the name was not found in it");
    }
    /** A sentence of 8 s to the locked phone, and 1.4 s of quiet after it: nobody read it at that pause. */
    private static Fake sentence(boolean alone) {
        Fake f = new Fake(false, true);
        f.sure = false;
        f.later = true;
        f.alone = alone;
        f.speak(8_000).quiet(1_400).answer(null).told();
        return f;
    }
    /** While no PC is in reach nobody says that the sentence is whole: a short quiet ends it. With one there he may think for 20 seconds. */
    private static void alone() {
        Fake f = sentence(true);
        check(f.quiet(SpokenTurn.ALONE_END_MS - 1_600).told().isEmpty(), "thinking within a sentence is no end");
        check(f.quiet(400).told().equals("look last") && f.answer(null).told().equals("say Autark does not answer. Your words are kept for the bubble.") && f.spoken().told().equals("over kept:"), "six quiet seconds are, and all of it is kept");
        f = sentence(true);
        check(f.quiet(2_000).speak(2_000).quiet(1_400).told().equals("look") && f.answer(null).quiet(SpokenTurn.ALONE_END_MS - 1_600).told().isEmpty() && f.quiet(400).told().equals("look last"), "he goes on: the quiet counts from there");
        f = sentence(true);
        f.alone = false;
        check(f.quiet(SpokenTurn.END_MS - 1_600).told().isEmpty() && f.quiet(400).told().equals("look last"), "the PC is back: he has his 20 seconds again");
        f = sentence(false);
        f.quiet(8_000).alone = true;
        check(f.quiet(SpokenTurn.ALONE_END_MS - 1_000).told().isEmpty(), "the link drops while he thinks: that ends nothing");
        f.alone = false;
        f.quiet(1_000).alone = true;
        check(f.quiet(3_000).told().isEmpty(), "nor does it when it drops again");
        f = sentence(false);
        f.quiet(2_000).alone = true;
        check(f.quiet(SpokenTurn.ALONE_END_MS).told().isEmpty() && f.quiet(400).told().equals("look last"), "it stays away: then it ends");
        f = sentence(true).doubted();
        check(f.quiet(SpokenTurn.ALONE_END_MS).told().isEmpty(), "in doubt it stays as it was");
        f = quick(true);
        f.alone = true;
        f.quiet(1_400).answer(null).told();
        check(f.quiet(SpokenTurn.ALONE_END_MS - 1_000).told().isEmpty() && f.quiet(SpokenTurn.NOTHING_MS - SpokenTurn.ALONE_END_MS).told().equals("look last"), "and so does the time for the first word");
    }
    /** Somebody talks on and on without a longer quiet, and no PC reads it: the take has run for just under UNHEARD_MS. */
    private static Fake room(boolean later, boolean sure) {
        Fake f = new Fake(false, true);
        long began = f.now;
        f.later = later;
        f.sure = sure;
        f.alone = true;
        while (f.now + 6_400 - began < SpokenTurn.UNHEARD_MS) f.speak(5_000).quiet(1_400).answer(null);
        f.speak(SpokenTurn.UNHEARD_MS - 400 - (f.now - began));
        check(!f.turn.over() && !f.told().contains("say"), "until then it goes on");
        return f;
    }
    /** Review of 24.12.2026: a wrong reaction without internet, with a television in the room, recorded until four hours were full. */
    private static void unheard() {
        Fake f = room(true, false);
        check(f.speak(800).told().equals("say Autark does not answer. Your words are kept for the bubble.") && f.spoken().told().equals("over kept:"), "nobody heard the name and no PC read it: after three minutes it ends, says so and keeps what was said");
        for (boolean later : new boolean[] { true, false }) {
            f = room(later, later); // it says so before it is over: what was said shows an end, too
            check(!f.speak(60_000).turn.over() && !f.told().contains("say"), later ? "a take that holds the name is his: it lasts as long as he speaks" : "one that does not wait for its PC stays as it was");
        }
        f = room(true, false);
        f.quiet(1_400);
        check(f.turn.over() || f.told().startsWith("say "), "a pause just then changes nothing");
        f = new Fake(false, true);
        f.sure = false;
        f.later = true;
        f.speak(3_000).quiet(1_400).answer(said("request", "text", "I think")).told();
        while (f.now < SpokenTurn.UNHEARD_MS + 20_000) f.speak(5_000).quiet(1_400).answer(said("request", "text", "I think"));
        check(!f.turn.over() && !f.told().contains("say"), "the PC reads it: that rule is not for this take");
    }
    private static Map<String, Object> to(String kind, String id, String name, boolean people) {
        Map<String, Object> out = said(kind, "id", id, "name", name);
        if (people) out.put("people", true);
        return out;
    }
    private static Map<String, Object> who(String id, String name) { return said("", "conversationId", id, "name", name); }

    /** "Tasks" is not the selected row. A visible Tasks field still takes its own attachments along. */
    private static void closing() {
        BubbleNow.Row row = new BubbleNow.Row(false, "c1", "Chat", "", 0, false, 0, false, false, true, false);
        for (String kind : new String[] { "send", "note" }) {
            Fake f = new Fake(false, false);
            f.speak(3_000).quiet(1_400).answer(said(kind, "text", "Buy milk", "tasks", true)).quiet(SpokenTurn.NOTE_MS);
            check(f.sent != null && f.sent.placed() && f.sent.to == null, kind + " goes to Tasks, not the selected row");
            check(f.sent.separate(false, null) && f.sent.separate(true, row) && !f.sent.separate(true, null),
                    "leave hidden and chat drafts alone, not the open Tasks draft");
        }
        // "send to Tasks" alone over a draft on screen: it waits like a note, then asks for the draft; never on a locked phone
        Object draftOrder = said("note", "text", "", "tasks", true, "done", true);
        Fake draft = new Fake(false, false);
        draft.speak(1_600).quiet(1_400).answer(draftOrder);
        check(draft.sent == null, "he may still go on");
        draft.quiet(SpokenTurn.NOTE_MS);
        check(draft.sent != null && draft.sent.tasks && draft.sent.text.isEmpty(), "the draft goes to Tasks, with no words of the order");
        draft = new Fake(false, false);
        draft.speak(1_600).quiet(1_400).answer(draftOrder).quiet(1_000).speak(1_000).quiet(1_400);
        check(draft.sent == null, "going on speaking takes it back");
        draft = new Fake(true, true);
        draft.speak(1_600).quiet(1_400).answer(draftOrder).quiet(SpokenTurn.NOTE_MS);
        check(draft.sent == null, "a locked phone sends no draft");
        SpokenTurn.Request field = new SpokenTurn.Request("Buy milk", null, 0, false);
        check(!field.placed() && !field.separate(true, row) && field.separate(false, row), "a plain send follows the visible field");

        // A row can change while the PC answers an immediate Send or during a note's final quiet.
        BubbleNow.Row other = new BubbleNow.Row(false, "c2", "Other", "", 0, false, 0, false, false, true, false);
        for (String kind : new String[] { "send", "note" }) {
            Fake f = new Fake(false, false);
            f.speak(3_000).quiet(1_400).answer(said(kind, "text", "Buy milk.", "done", true));
            if (kind.equals("note")) {
                check(f.sent == null, "the note still waits while the field can change");
                f.quiet(SpokenTurn.NOTE_MS);
            }
            SpokenTurn.Request plain = f.sent;
            check(plain != null && !plain.placed(), kind + " has no explicit destination");
            check(plain.apart(row, row, true, true) == null && plain.apart(null, null, true, true) == null,
                    "an unchanged chat or Tasks field sends normally");
            SpokenTurn.Request moved = plain.apart(row, other, true, true);
            check(moved.hold && moved.to == row && "Buy milk.".equals(moved.text), "even an empty replacement chat cannot take the words");
            check(plain.apart(null, row, true, false).hold && plain.apart(row, null, true, false).hold,
                    "opening or closing a chat needs a tap, even if a file also arrived");
            check(plain.apart(null, null, false, true).hold, "a different company never receives the words");
            SpokenTurn.Request alone = plain.apart(row, row, true, false);
            check(!alone.hold && alone.to == row && alone.to.people && plain.apart(null, null, true, false).to == null,
                    "a changed draft alone: just the words to the original destination");
        }
        SpokenTurn.Request explicit = new SpokenTurn.Request("Buy milk.", null, 0, false, true);
        check(explicit.apart(row, other, true, false) == explicit, "explicit Tasks stays Tasks, with no chat draft");
        SpokenTurn.Request named = new SpokenTurn.Request("Buy milk.", other, 0, false);
        check(named.apart(null, row, true, false) == named, "a named chat stays the named chat");

        String words = "Buy milk. Send it to tasks.";
        Map<String, Object> send = said("send", "text", "Buy milk.", "closing", true, "tasks", true);
        SpokenTurn.Closing task = SpokenTurn.Closing.read(send, words, false);
        check(task != null && task.tasks && task.chat == null && "Buy milk.".equals(task.text), "only the dictated text goes to Tasks");
        check(task.ownTask(true, true) && !task.ownTask(false, true) && !task.ownTask(true, false),
                "a new task leaves a chat's text and files alone, not those already in Tasks");
        send.remove("tasks");
        check(!SpokenTurn.Closing.read(send, "Buy milk. Send.", false).tasks, "plain send");
        send.put("to", to("chat", "c1", "Chat", true));
        check(SpokenTurn.Closing.read(send, words, false) == null, "never tell a named person by the panel mic");
        send.remove("to");
        send.put("text", "");
        check(SpokenTurn.Closing.read(send, "Send it.", false) == null && SpokenTurn.Closing.read(send, "Send it.", true) != null,
                "only on an existing visible draft can the order stand alone");
        send.put("tasks", true);
        SpokenTurn.Closing move = SpokenTurn.Closing.read(send, "Send it to Tasks.", true);
        check(move.tasks && !move.ownTask(true, true), "that draft to Tasks");
        for (String kind : new String[] { "call", "join" }) {
            Map<String, Object> call = said(kind, "text", "Buy milk.", "conversationId", "c1", "name", "Manager", "closing", true);
            SpokenTurn.Closing ring = SpokenTurn.Closing.read(call, "Buy milk. Call Manager", false);
            check(ring != null && "c1".equals(ring.chat) && "Buy milk.".equals(ring.text), kind + " keeps the draft");
            call.put("text", "");
            check(SpokenTurn.Closing.read(call, "Call Manager", true) == null, "not a stand-alone call");
        }
        for (Object bad : new Object[] { null, "send", said("send", "text", "Buy milk."), said("send", "closing", true),
                said("send", "closing", true, "text", "Buy silk."), said("send", "closing", true, "text", words),
                said("send", "closing", true, "text", "Buy milk.", "tasks", "true"),
                said("note", "closing", true, "text", "Buy milk."), said("call", "closing", true, "text", "Buy milk.", "conversationId", "c1") }) {
            check(SpokenTurn.Closing.read(bad, words, true) == null, "no action on old, malformed or incomplete replies");
        }
    }

    private static void spokenTargets() {
        for (String kind : new String[] { "call", "join" }) {
            Map<String, Object> command = said(kind, "conversationId", "7.1.2", "name", "Team", "text", "Buy milk.", "closing", true);
            String words = "Buy milk. Call Team";
            check(SpokenTurn.Closing.read(command, words, false) == null, kind + " by number alone cannot close a draft");
            Fake missing = new Fake(false, true).speak(1_600).quiet(1_400).answer(command).spoken();
            check(missing.told().endsWith("Nothing was dialled. I couldn't confirm the chat. Your words wait in the bubble. | over kept:Buy milk."), kind + " refused before unlock without losing words");
            command.put("chatRef", "old:1");
            SpokenTurn.Closing ring = SpokenTurn.Closing.read(command, words, false);
            check(ring != null && "old:1".equals(ring.chatRef) && "7.1.2".equals(ring.chat), kind + " from panel carries its reference");
            check(new Fake(false, true).speak(1_600).quiet(1_400).answer(command).told().endsWith("call 7.1.2 ref:old:1 kept:Buy milk."), kind + " through unlock");
            Fake running = readIn(new Fake(false, false), command).speak(2_200).speak(1_000);
            command.put("chatRef", "new");
            check(running.answer(command).told().equals("look | look"), kind + " a reassigned number is not the same order twice");
            command.put("conversationId", "legacy");
            for (Object bad : new Object[] { null, false, 1, "", "wrong?ref", "two words", "a".repeat(201) }) {
                command.put("chatRef", bad);
                check(SpokenTurn.Closing.read(command, words, false) == null, kind + " panel refuses invalid reference");
                String result = new Fake(false, false).speak(1_600).quiet(1_400).answer(command).spoken().told();
                check(!result.contains("call legacy") && result.endsWith("over kept:Buy milk."), kind + " no fallback to legacy for " + bad);
            }
        }
    }

    public static void main(String[] args) throws Exception {
        for (boolean browser : new boolean[] { true, false }) {
            Map<String, Object> job = said("moonwalk", "text", "open prices", "browser", browser);
            Fake start = new Fake(false, false);
            start.speak(1600).quiet(1400).told();
            check(start.answer(job).told().equals("moon " + browser + " open prices | over"), "at the pause, once, without posting");
            for (Fake unsafe : Arrays.asList(new Fake(false, true), new Fake(false, false).doubted())) {
                unsafe.speak(1600).quiet(1400).answer(job);
                check(!unsafe.told().contains("moon "), "no start locked or in doubt");
            }
            Fake more = new Fake(false, false);
            more.speak(1600).quiet(1400).speak(400).answer(job);
            check(!more.told().contains("moon "), "the person is still speaking");
        }
        closing();
        spokenTargets();
        // a sure call: looked at once at the first pause, and it starts at once (Stanislaus, 22.12.2026) while the phone says whom
        Fake f = new Fake(true, true);
        check(f.speak(1_600).told().isEmpty(), "nothing is looked at while the person speaks");
        check(f.quiet(400).told().isEmpty() && f.quiet(1_000).told().equals("look"), "one look at the first pause");
        check(f.quiet(3_000).told().isEmpty(), "never a second one while the first is out");
        check(f.answer(thomas()).told().equals("say Entsperr das Handy, dann startet der Anruf. | call c1"), "the locked phone says that it has to be unlocked, and names nobody");
        check(f.quiet(4_000).told().isEmpty() && !f.turn.over(), "it listens on once that was said");
        check(f.spoken().quiet(1_200).told().isEmpty() && f.quiet(400).told().equals("over"), "for the stop word's chance; nobody said stopp, so the call has the room alone");
        check(f.turn.over() && f.quiet(60_000).told().isEmpty(), "and it is over");
        f = new Fake(false, false);
        check(f.speak(1_600).quiet(1_400).answer(said("join", "conversationId", "m1", "name", "Monday")).told().endsWith("say Joining Monday. | call m1"), "a meeting is joined at once too");

        check(new Fake(true, false).speak(1_600).quiet(1_400).answer(thomas()).told().equals("look | say Ich rufe Thomas an. | call c1"), "unlocked it says whom, and the call starts meanwhile");

        // looked at sooner at the start (spoken trial, 23.12.2026: a call took 5.5 s), and nothing is done sooner for it
        for (boolean goesOn : new boolean[] { false, true }) {
            f = new Fake(true, true);
            check(f.speak(1_600).quiet(600).told().equals("look") && f.answer(thomas()).quiet(400).told().isEmpty(), "read at 0.6 s, and the call waits for the whole pause");
            if (!goesOn) check(f.quiet(200).told().equals("say Entsperr das Handy, dann startet der Anruf. | call c1"), "at 1.2 s of quiet it starts");
            else check(f.speak(600).told().isEmpty() && f.quiet(600).told().equals("look") && f.quiet(1_000).told().isEmpty() && f.answer(said("more")).told().isEmpty(), "\"Call Thomas … back tomorrow\": the answer that waited starts nothing");
        }
        f = new Fake(true, true);
        check(f.speak(1_600).quiet(600).answer(null).quiet(600).told().equals("look") && f.speak(600).quiet(600).told().equals("look"), "an early look nobody read: on");
        f = new Fake(true, true);
        check(f.speak(1_600).quiet(600).answer(said("send", "text", "Build it")).told().equals("look") && f.speak(200).told().equals("send Build it"), "the end word counts, also when somebody speaks on");
        f = new Fake(true, true);
        f.speak(SpokenTurn.EARLY_FOR_MS + 1_000).told();
        check(f.quiet(1_000).told().isEmpty() && f.quiet(400).told().equals("look"), "a longer dictation is not heard at every breath");

        // the person goes on while the PC reads, and pauses again: the new look does not wait for the old one's answer
        f = new Fake(true, true);
        int old = f.speak(1_600).quiet(600).turn.looks();
        check(f.speak(800).quiet(600).told().equals("look | look") && f.turn.looks() == old + 1, "a second look while the first is out");
        check(f.quiet(1_000).answer(old, thomas()).answer(old, null).told().isEmpty(), "the old answer starts nothing");
        check(f.answer(old, said("note", "text", "Build it", "tasks", true, "done", true)).told().isEmpty(), "an old closing order does not send after the person continued");
        check(f.answer(said("call", "conversationId", "c2", "name", "Clara")).told().equals("say Entsperr das Handy, dann startet der Anruf. | call c2"), "the new one does");
        check(f.answer(old, said("stop")).spoken().speak(400).quiet(800).told().equals("look") && f.answer(old, said("stop")).told().isEmpty(), "a stop from before the call does not end it");
        for (int quiet : new int[] { 1_400, 600 }) {
            f = new Fake(false, true);
            old = f.speak(1_600).quiet(600).turn.looks();
            f.speak(800).quiet(quiet).told();
            check(f.answer(old, said("send", "text", "Build it")).answer(thomas()).told().equals("send Build it"), "the end word was said, whatever came after it, and the newer answer does not take its place");
        }

        // review of 23.12.2026: "Stoff … für die Vorhänge bestellen" – the first word alone sounds like a stop, and the whole sentence was gone
        f = new Fake(false, true);
        old = f.speak(800).quiet(700).turn.looks();
        check(f.speak(1_600).answer(old, said("stop")).told().equals("look"), "a stop the person spoke on after is dropped as any other answer");
        check(f.quiet(600).told().equals("look") && f.answer(old, said("stop")).told().isEmpty(), "also once a newer look is out");
        check(f.quiet(800).answer(said("note", "text", "Order fabric")).told().isEmpty() && f.quiet(SpokenTurn.NOTE_MS).told().startsWith("send Order fabric"), "the whole sentence is read");
        f = new Fake(false, true);
        check(f.speak(800).quiet(700).answer(said("stop")).told().equals("look") && f.speak(800).told().isEmpty(), "one that waited for the pause goes too");
        f = new Fake(false, true);
        check(f.speak(800).quiet(700).answer(said("stop")).quiet(600).told().equals("look | say Stopped."), "and with nothing after it, it is one");

        // "stopp" hangs up; any other word, and one nobody could hear or read, is no stop
        f = new Fake(true, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().told();
        check(f.speak(400).quiet(800).told().equals("look"), "a word after the line is looked at");
        check(f.answer(said("stop")).told().equals("hangUp | say Abgebrochen.") && f.spoken().quiet(5_000).told().equals("over"), "stopp: the call ends");
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().speak(1_400).quiet(800).told();
        check(f.quiet(4_000).answer(said("stop")).told().equals("hangUp | say Stopped."), "also when the PC took long to read it");
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().speak(400).quiet(600).told();
        check(f.answer(said("more")).told().isEmpty() && f.quiet(200).told().isEmpty(), "any other word does not shorten the wait");
        check(f.quiet(400).told().equals("over"), "after the whole of it the call has the room alone");

        // the trial calls of 22.12.2026: "Stopp" was heard as "Stoff", and the clear one after it was read as "Stoff Stopp!", no stop
        f = shown();
        check(f.quiet(400).speak(400).quiet(600).told().equals("look") && f.fresh == 0, "the first word is read");
        check(f.answer(said("request", "text", "Stoff")).fresh == 1 && f.told().isEmpty(), "no stop: the next look hears only what comes after it");
        check(f.speak(400).quiet(600).told().equals("look") && f.answer(said("stop")).told().equals("hangUp | say Abgebrochen."), "and the clear one ends the call");
        f = shown();
        check(f.quiet(400).speak(400).quiet(600).answer(null).fresh == 0, "what nobody read stays in the next look: it may have been the stop");

        // second review of 22.12.2026: a cough or a door at 1 s ended the wait, and a "stopp" at 2.5 s came too late
        for (Object noise : new Object[] { said("request", "text", ""), null }) {
            f = shown();
            check(f.quiet(800).speak(200).quiet(600).told().equals("look") && f.answer(noise).told().isEmpty(), "a sound without words ends nothing");
            check(f.quiet(2_200).told().isEmpty() && f.quiet(400).told().equals("over"), "it listens for the whole 4 s of a shown line");
            f = shown();
            f.quiet(800).speak(200).quiet(600).answer(noise).told();
            check(f.quiet(800).speak(400).quiet(600).told().equals("look") && f.answer(said("stop")).told().equals("hangUp | say Abgebrochen."), "\"stopp\" at 2.5 s still ends the call");
        }

        // a hearing that takes minutes
        f = shown();
        check(f.quiet(800).speak(200).quiet(SpokenTurn.END_MS).told().equals("look | over") && f.answer(said("stop")).told().isEmpty(), "no answer in time: over, and a late one changes nothing");
        f = new Fake(true, true);
        f = new Fake(true, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().speak(400).quiet(800).told();
        check(f.answer(null).quiet(600).told().equals("over"), "and so does one nobody could hear or read");
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().speak(400).quiet(800).told();
        check(f.speak(400).answer(said("more")).told().isEmpty() && f.quiet(800).told().equals("look"), "a word that came while the PC read is heard too");
        check(f.answer(said("stop")).told().equals("hangUp | say Stopped."), "and stops it");
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().told();
        check(f.speak(1_800).told().isEmpty() && f.speak(400).told().equals("look") && f.amid, "a television talks on: read in the middle of it, for a \"stopp\" in front of it");
        check(f.answer(said("more")).fresh == 1 && f.speak(1_800).told().isEmpty() && f.speak(400).told().equals("look"), "none: what comes after it is read the same way");
        check(f.answer(said("more")).speak(1_600).told().equals("look") && f.speak(1_000).answer(said("more")).speak(200).told().equals("over"), "after STOP_MAX_MS what was not read yet is read once more; then talk without a pause is the call's own");
        lateStops();
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().speak(2_200).told();
        check(f.speak(2_600).answer(said("stop")).told().equals("hangUp | say Stopped.") && f.spoken().told().equals("over"), "\"stopp\", and the television goes on: the call ends");
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().speak(2_200).told();
        check(f.quiet(800).told().isEmpty() && f.answer(said("more")).quiet(200).told().equals("look") && !f.amid, "who stops while that is read is read whole after it");
        f = new Fake(false, true);
        f.speak(1_600).quiet(600).speak(200).answer(thomas()).speak(3_200).speak(1_000).answer(thomas()).told();
        check(f.spoken().speak(1_400).told().isEmpty() && f.speak(800).told().equals("look"), "what was said before the line does not count: a \"stopp\" comes after it");
        for (Object other : new Object[] { said("other"), said("send", "text", "Build it"), said("call", "conversationId", "c2", "name", "Clara"), said("ask", "action", "call") }) {
            f = new Fake(false, true);
            f.speak(1_600).quiet(1_400).answer(thomas()).spoken().speak(2_200).told();
            check(f.answer(other).told().isEmpty() && !f.turn.over(), "nothing else that is read there does anything");
        }

        // a stop only the model heard at the end of a longer dictation: it is over, and the dictation is kept
        Object left = said("stop", "text", "Build it. Laisse tomber.");
        for (boolean locked : new boolean[] { true, false }) {
            f = new Fake(false, locked);
            check(f.speak(9_000).quiet(1_400).answer(left).told().endsWith("say Stopped. Your words wait in the bubble."), "it says where the words are");
            check(f.spoken().told().equals("over kept:Build it. Laisse tomber."), "and keeps them");
        }
        f = new Fake(false, true);
        f.sure = false;
        check(f.speak(9_000).quiet(1_400).answer(left).told().endsWith("say Stopped.") && f.spoken().told().equals("over"), "locked and unchecked: the room's talk is not kept");

        // a call at the end of a longer dictation: what was said before it stays, with the call and with stopp
        Object after = said("call", "conversationId", "c1", "name", "Thomas", "text", "Build it.");
        f = new Fake(false, true);
        check(f.speak(9_000).quiet(1_400).answer(after).told().endsWith("say Unlock the phone, then the call starts. | call c1 kept:Build it."), "the call goes, the dictation stays");
        f.spoken().speak(400).quiet(800).told();
        check(f.answer(said("stop")).told().equals("hangUp | say Stopped.") && f.spoken().told().equals("over"), "stopp ends the call; the dictation already waits in the bubble");
        f = new Fake(false, true);
        check(f.speak(1_600).quiet(1_400).answer(said("stop")).told().equals("look | say Stopped."), "stopp without a call hangs nothing up");

        // patience: thinking is no end, and what was said meanwhile makes an answer old
        f = new Fake(false, true);
        check(f.speak(3_000).quiet(1_400).told().equals("look") && f.answer(said("more")).quiet(15_000).told().isEmpty(), "15 seconds of thinking: still listening, asked once");
        check(f.speak(2_000).quiet(1_400).told().equals("look"), "the next pause looks again");
        f.speak(1_000);
        check(f.answer(thomas()).told().isEmpty() && f.quiet(1_400).told().equals("look"), "\"Call Thomas … back tomorrow\": the answer to the first half starts nothing");
        check(f.answer(said("send", "text", "Build it")).told().equals("send Build it") && f.quiet(3_000).told().isEmpty(), "the end word sends");
        f.turn.sent(SpokenTurn.Delivery.SENT);
        check(f.told().equals("say Sent.") && f.spoken().told().equals("over"), "and it says so when the PC confirms");
        for (SpokenTurn.Delivery result : List.of(SpokenTurn.Delivery.HELD, SpokenTurn.Delivery.QUEUED, SpokenTurn.Delivery.UPDATE)) {
            f = new Fake(false, true);
            f.speak(3_000).quiet(1_400).answer(said("send", "text", "Build it")).told();
            f.turn.sent(result);
            String expected = result == SpokenTurn.Delivery.UPDATE ? "It will send when you update Autark on your computer."
                    : result == SpokenTurn.Delivery.HELD ? "Not sent. It waits in the bubble." : "Saved in the bubble.";
            check(f.told().equals("say " + expected) && f.spoken().told().equals("over"), "not a receipt: " + result);
        }
        f = new Fake(false, true);
        f.speak(3_000).quiet(1_400).answer(said("send", "text", "Build it")).told();
        f.turn.sent(SpokenTurn.Delivery.DRAFT);
        check(f.told().startsWith("say Not sent.") && f.spoken().told().equals("over kept:"), "no room for it: it says that instead, and the words stay");
        f = new Fake(false, false);
        check(f.speak(3_000).quiet(1_400).answer(said("send", "text", "Build it")).told().equals("look | send Build it | over"), "unlocked the panel shows it: no line");

        // quiet for long without the end word: locked it says so and keeps the words, unlocked they simply stay in the line
        f = new Fake(false, true);
        f.speak(3_000).quiet(1_400).answer(said("more")).told();
        check(f.quiet(SpokenTurn.END_MS).told().equals("look last"), "the long quiet asks once more");
        check(f.answer(said("request", "text", "Build it")).told().equals("say Not sent. It waits in the bubble. End with: " + SpokenTurn.END_WORD + ".") && f.spoken().told().equals("over kept:Build it"), "nothing is sent that nobody ended, and the line says with which word");
        f = new Fake(false, false);
        f.speak(3_000).quiet(1_400).answer(said("more")).quiet(SpokenTurn.END_MS).told();
        check(f.answer(said("request", "text", "Build it")).told().equals("over kept:Build it"), "unlocked: no line, they stand in the field");

        // only the words: it soon shows that it listens, once, and does not when the PC did not answer
        f = new Fake(false, true);
        check(f.quiet(1_200).told().equals("look") && f.answer(said("request", "text", "")).told().equals("ready"), "it listens");
        check(f.speak(1_600).quiet(1_400).told().equals("look") && f.answer(said("request", "text", "")).told().isEmpty(), "said once");
        f = new Fake(false, true);
        check(f.quiet(1_200).answer(null).told().equals("look"), "no answer: it does not say that it listens");

        // the trial of 23.12.2026 heard only "Hej, auta." of a Spanish sentence, and the phone was silent for 17 s before it said so
        f = new Fake(false, true);
        f.speak(3_000).quiet(1_400).answer(said("request", "text", "")).told();
        check(f.quiet(SpokenTurn.NOTHING_MS - 1_400).told().equals("look last") && f.answer(said("request", "text", "")).told().equals("say I did not understand that."), "a sound without a word: it says so after 8 s, not 20");

        // nobody says anything
        f = new Fake(false, true);
        f.quiet(1_200).answer(said("request", "text", "")).told();
        check(f.quiet(SpokenTurn.NOTHING_MS).told().equals("look last") && f.answer(said("request", "text", "")).told().equals("over"), "silence after the words: over without a line");

        // "I did not understand that." and it listens on, once, without the name (8.1.12)
        Object noise = said("request", "text", "");
        String again = "after:I did not understand that.";
        for (boolean locked : new boolean[] { true, false }) {
            f = missed(locked);
            check(f.spoken().told().isEmpty() && !f.turn.over(), "the line does not end the turn");
            check(f.speak(1_600).quiet(1_400).told().equals("look " + again) && f.answer(thomas()).told().equals((locked ? "say Unlock the phone, then the call starts." : "say Calling Thomas.") + " | call c1"), "the request said again, without the name, is done");
            f = missed(locked);
            check(f.spoken().speak(1_600).quiet(1_400).told().equals("look " + again) && f.answer(said("other")).told().equals("over") && f.quiet(9_000).told().isEmpty(), "people talking to each other: over, not a word said, nothing kept");
            f = missed(locked);
            check(f.spoken().quiet(SpokenTurn.REPLY_MS - 400).told().isEmpty() && f.quiet(400).told().equals("look last " + again) && f.answer(noise).told().equals("over"), "8 s of quiet: over without a second line");
            f = missed(locked);
            f.spoken().speak(800).quiet(1_400).answer(noise).told();
            check(f.quiet(SpokenTurn.NOTHING_MS).told().equals("look last " + again) && f.answer(noise).told().equals("say I did not understand that."), "a sound without a word again: it says so");
            check(f.spoken().quiet(9_000).told().equals("over"), "and the second time ends the turn");
            f = missed(locked);
            check(f.spoken().speak(1_600).quiet(1_400).answer(said("stop")).told().equals("look " + again + " | say Stopped.") && f.spoken().told().equals("over"), "stopp is one there too");
            f = missed(locked);
            check(f.spoken().speak(1_600).quiet(1_400).answer(said("more")).told().equals("look " + again) && f.speak(1_600).quiet(1_400).told().equals("look"), "once the PC knows that they mean Autark, it is not asked again");
            f = missed(locked);
            old = f.spoken().speak(1_600).quiet(600).turn.looks();
            check(f.speak(1_600).quiet(1_400).told().equals("look " + again + " | look " + again) && f.answer(old, said("other")).told().isEmpty() && !f.turn.over(), "half a sentence that sounded like others ends nothing");
            check(f.answer(said("send", "text", "Build it")).told().startsWith("send Build it"), "the whole of it counts");
        }
        f = new Fake(true, true);
        f.sure = false;
        f.speak(3_000).quiet(1_400).answer(noise).quiet(SpokenTurn.NOTHING_MS).told();
        check(f.answer(noise).told().equals("say Das habe ich nicht verstanden.") && f.spoken().told().equals("over"), "locked, and nobody could hear Hey Autark: the room gets no second chance");

        // a question back; its answer is read as one, at most twice
        f = new Fake(true, true);
        f.speak(1_600).quiet(1_400).told();
        Object two = said("ask", "action", "call", "among", Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier")));
        check(f.answer(two).told().equals("say Davon gibt es mehrere. Sag den ganzen Namen."), "locked it asks which one and names nobody: anyone may stand there");
        check(f.spoken().speak(600).quiet(1_400).told().equals("look last call[a, b]"), "the answer goes with the question");
        check(f.answer(said("call", "conversationId", "b", "name", "Anna Maier")).told().equals("say Entsperr das Handy, dann startet der Anruf. | call b"), "and is acted on");
        Object one = said("ask", "action", "join", "among", Arrays.asList(who("a", "Payroll")));
        for (boolean german : new boolean[] { true, false }) for (Object asked : new Object[] { two, one }) {
            f = new Fake(german, true);
            String line = f.speak(1_600).quiet(1_400).answer(asked).told();
            check(line.contains(german ? "Sag den ganzen Namen." : "Say the full name.") && !line.contains("Anna") && !line.contains("Payroll"), "locked, no name aloud: " + line);
        }
        f = new Fake(true, false);
        check(f.speak(1_600).quiet(1_400).answer(two).told().endsWith("say Anna Meyer oder Anna Maier?"), "unlocked it says the names");
        f = new Fake(false, false);
        check(f.speak(1_600).quiet(1_400).answer(one).told().endsWith("say Shall I join Payroll?"), "and the one it is not sure of, with what a yes does");
        // "Join Company Room" → "Which meeting?" → "Geh in den Company Room": the reply still answers a meeting question.
        f = new Fake(false, false);
        check(f.speak(1_600).quiet(1_400).answer(said("ask", "action", "join", "among", new ArrayList<>())).told().equals("look | say Which meeting?"), "an unresolved meeting rings nobody");
        check(f.spoken().speak(1_600).quiet(1_400).told().equals("look last join[]"), "an empty choice list still carries the meeting question");
        check(f.answer(said("join", "conversationId", "7.1.2", "chatRef", "old:1", "name", "Company Room")).told().equals("say Joining Company Room. | call 7.1.2 ref:old:1"), "the clarified room keeps its exact route");
        for (String[] asked : new String[][] { { "join", "Shall I join Thomas?", "Soll ich in Thomas gehen?" }, { "tell", "Shall I tell Thomas?", "Soll ich es Thomas sagen?" }, { "call", "Shall I call Thomas?", "Soll ich Thomas anrufen?" } })
            for (boolean german : new boolean[] { false, true }) check(new Fake(german, false).speak(1_600).quiet(1_400).answer(said("ask", "action", asked[0], "among", Arrays.asList(who("c1", "Thomas")))).told().endsWith("say " + asked[german ? 2 : 1]), asked[german ? 2 : 1]);
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).told();
        check(f.answer(said("ask", "action", "call", "among", new ArrayList<>())).told().equals("say Call whom?"), "nobody named: whom?");
        f.spoken().speak(600).quiet(1_400).answer(two).spoken().speak(600).quiet(1_400).told();
        check(f.answer(two).told().equals("say I did not understand that.") && f.spoken().told().isEmpty() && !f.turn.over(), "a third question is not asked");
        check(f.speak(600).quiet(1_400).told().equals("look last call[a, b]") && f.answer(said("call", "conversationId", "b", "name", "Anna Maier")).told().equals("say Unlock the phone, then the call starts. | call b"), "but the second one can still be answered");
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(two).spoken().told();
        check(f.quiet(SpokenTurn.REPLY_MS).told().startsWith("look last call") && f.answer(said("request", "text", "")).told().equals("say I did not understand that."), "no answer to it");
        check(f.spoken().quiet(SpokenTurn.REPLY_MS).told().equals("look last call[a, b]") && f.answer(said("request", "text", "")).told().equals("over"), "nor to that line: over, and nothing more is said");
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(two).spoken().speak(600).quiet(1_400).told();
        Object green = said("request", "text", "the green one");
        check(f.answer(green).told().equals("say I did not understand that.") && f.spoken().speak(600).quiet(1_400).told().equals("look last call[a, b]"), "an answer that fits nobody: once more");
        check(f.answer(green).told().equals("say I did not understand that.") && f.spoken().told().equals("over"), "and the second one is no request that waits either");

        // the PC does not answer: nothing acts; at a pause it goes on, at the end the words stay
        f = new Fake(false, true);
        check(f.speak(1_600).quiet(1_400).answer(null).told().equals("look"), "no answer at a pause: on");
        check(f.quiet(SpokenTurn.END_MS).answer(null).told().startsWith("look last | say Autark does not answer. Your words are kept for the bubble.") && f.spoken().told().equals("over kept:"), "none at the end: it says so and the words are kept");

        // … also on a locked phone where nobody could even check for "Hey Autark": the PC was away for both, and nobody loses words unknowingly
        f = new Fake(true, true);
        f.sure = false;
        f.speak(1_600).quiet(1_400).answer(null).quiet(SpokenTurn.END_MS).told();
        check(f.answer(null).told().equals("say Autark antwortet nicht. Deine Worte sind für die Blase aufgehoben.") && f.spoken().told().equals("over kept:"), "locked and unchecked: the words wait, and it says where");
        f = new Fake(true, false);
        f.sure = false;
        f.speak(1_600).quiet(1_400).answer(null).quiet(SpokenTurn.END_MS).told();
        check(f.answer(null).told().equals("over kept:"), "unlocked they stand in the field, where he sees them");

        beforeKnown();
        alone();
        unheard();

        // on a silenced phone the line is only shown: the stop word has longer
        f = new Fake(true, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).told();
        f.now += 400;
        f.turn.spoken(f.now, false);
        check(f.quiet(SpokenTurn.STOP_MS + 1_000).told().isEmpty() && f.quiet(1_600).told().equals("over"), "shown, not said: time to read it and to say stopp");

        // a thought to note, said into the room (Stanislaus, 22.12.2026): no end word, it goes once he stays quiet
        Object note = said("note", "text", "Notiere dir Milch");
        f = new Fake(true, true);
        check(f.speak(3_000).quiet(1_400).answer(note).told().equals("look") && f.quiet(SpokenTurn.NOTE_MS - 1_600).told().isEmpty(), "a pause is not the end of it");
        check(f.quiet(400).told().equals("send Notiere dir Milch"), "five seconds are");
        f.turn.sent(SpokenTurn.Delivery.SENT);
        check(f.told().equals("say Gesendet.") && f.spoken().told().equals("over"), "and the locked phone says so");
        f = new Fake(true, false);
        check(f.speak(3_000).quiet(1_400).answer(note).quiet(SpokenTurn.NOTE_MS).told().equals("look | send Notiere dir Milch | over"), "unlocked the panel shows it");
        f = new Fake(true, true);
        f.speak(3_000).quiet(1_400).answer(note).quiet(2_000).told();
        check(f.speak(2_000).told().isEmpty() && f.quiet(1_400).told().equals("look"), "going on speaking goes on with it");
        check(f.fresh == 0 && f.quiet(SpokenTurn.NOTE_MS).told().isEmpty() && f.answer(said("note", "text", "Notiere dir Milch und Brot")).quiet(200).told().equals("send Notiere dir Milch und Brot"), "only the whole of it is sent, also when the PC took long");
        f = new Fake(true, true);
        // the German trial note: 3.8 s from its last sound to the next one, and the PC takes 2.4 s to read the first half
        check(f.speak(3_600).quiet(3_800).told().equals("look") && f.answer(note).speak(1_800).told().isEmpty(), "a pause of 3.8 s: nothing goes without the second half");
        check(f.quiet(1_400).told().equals("look") && f.answer(said("note", "text", "Notiere dir Milch und Brot")).quiet(3_800).told().equals("send Notiere dir Milch und Brot"), "and then all of it does");
        f = new Fake(true, true);
        check(f.speak(3_600).quiet(1_400).answer(note).quiet(SpokenTurn.NOTE_MS - 1_800).speak(1_800).quiet(1_400).told().equals("look | look"), "the same up to just below NOTE_MS, read at once");
        f = new Fake(true, true);
        check(f.speak(3_000).quiet(1_400).answer(note).quiet(1_000).speak(1_000).quiet(1_400).answer(said("send", "text", "Notiere dir Milch")).told().equals("look | look | send Notiere dir Milch"), "with the end word at once");
        f = new Fake(true, true);
        f.speak(3_000).quiet(1_400).answer(null).quiet(SpokenTurn.END_MS).told();
        check(f.answer(note).told().equals("send Notiere dir Milch"), "read only at the long quiet: sent then");
        f = new Fake(true, true);
        f.sure = false;
        check(f.speak(3_000).quiet(1_400).answer(note).quiet(SpokenTurn.NOTE_MS + 2_000).told().equals("look"), "locked, and nobody could hear Hey Autark: the room's talk is not sent");

        // where and when the words go (2.1.169): the PC's model says it, and it goes along
        Map<String, Object> chat = to("chat", "c7", "Builder", false);
        chat.put("chatRef", "builder-ref");
        Object builder = said("note", "text", "Tell Builder it is dark", "to", chat);
        Map<String, Object> task = to("task", "t3", "Phone", false);
        task.put("taskCreatedAt", 123L);
        for (boolean locked : new boolean[] { true, false }) {
            f = new Fake(false, locked);
            check(f.speak(3_000).quiet(1_400).answer(builder).quiet(SpokenTurn.NOTE_MS).told().startsWith("look | send Tell Builder it is dark to:chat c7 Builder"), "to the agent it is for");
            check("builder-ref".equals(f.sent.to.chatRef), "a spoken recipient keeps its reference");
            f = new Fake(false, locked);
            check(f.speak(3_000).quiet(1_400).answer(said("send", "text", "The dot is too big", "to", task)).told().startsWith("look | send The dot is too big to:task t3 Phone"), "into the task it belongs to");
            check(f.sent.to.needsRoom() && f.sent.to.taskCreatedAt == 123 && f.sent.apart(null, null, true, true) == f.sent,
                    "a new room is opened by the worker, never sent by task number");
            f = new Fake(false, locked);
            check(f.speak(3_000).quiet(1_400).answer(said("note", "text", "Call Mum tomorrow at nine", "at", 1_798_012_800_000L)).quiet(SpokenTurn.NOTE_MS).told().startsWith("look | send Call Mum tomorrow at nine at:1798012800000"), "a reminder with its time");
        }
        // an agent's chat without its reference is not sent (Outbox): a locked phone keeps it for the owner and must not say that it went
        for (Object bare : new Object[] { to("chat", "c7", "Builder", false), to("task", "t3", "Phone", false) }) for (String kind : new String[] { "note", "send" }) {
            Object words = said(kind, "text", "It is dark", "to", bare);
            f = new Fake(false, true);
            check(f.speak(3_000).quiet(1_400).answer(words).quiet(SpokenTurn.NOTE_MS).told().startsWith("look | hold It is dark to:"), kind + " without a reference: it waits for the owner");
            f.turn.sent(SpokenTurn.Delivery.SENT);
            check(f.told().equals("say Not sent. It waits in the bubble."), kind + " without a reference: and it says so");
            f = new Fake(false, false);
            check(f.speak(3_000).quiet(1_400).answer(words).quiet(SpokenTurn.NOTE_MS).told().startsWith("look | send It is dark to:"), kind + ": unlocked it goes as before");
        }
        Object clara = said("note", "text", "Tell Clara I am late", "to", to("chat", "c8", "Clara", true));
        f = new Fake(false, false);
        check(f.speak(3_000).quiet(1_400).answer(clara).quiet(SpokenTurn.NOTE_MS).told().equals("look | send Tell Clara I am late to:chat c8 Clara people | over"), "unlocked it writes to a person");
        f = new Fake(false, true);
        check(f.speak(3_000).quiet(1_400).answer(clara).quiet(SpokenTurn.NOTE_MS).told().equals("look | send Tell Clara I am late"), "a locked phone does not: anyone may be speaking, so an agent gets the words");
        f = new Fake(false, false);
        check(f.speak(3_000).quiet(1_400).answer(said("send", "text", "Hi", "to", "nonsense", "at", "nine")).told().equals("look | send Hi | over"), "a place nobody can read is none");

        // "tell Anna …" and there are two: asked back with the words, which come back with the answer – or stay
        Object choices = said("ask", "action", "tell", "among", Arrays.asList(
                said("", "conversationId", "1.1.2", "name", "Anna Meyer", "chatRef", "one"),
                said("", "conversationId", "1.1.1", "name", "Anna Maier", "chatRef", "two")), "text", "Tell Anna I am late");
        f = new Fake(false, false);
        f.speak(1_600).quiet(1_400).answer(choices).spoken().told();
        check(f.speak(600).quiet(1_400).told().equals("look last tell[1.1.2, 1.1.1] refs:[one, two] names:[Anna Meyer, Anna Maier] about:Tell Anna I am late"), "the identities and names go back in the order spoken");
        f = new Fake(false, false);
        Object incomplete = said("ask", "action", "tell", "among", Arrays.asList(
                said("", "conversationId", "1.1.2", "chatRef", "one"),
                said("", "conversationId", "1.1.1", "name", "Anna Maier", "chatRef", "two")), "text", "Tell Anna I am late");
        check(f.speak(1_600).quiet(1_400).answer(incomplete).spoken().told().endsWith("over kept:Tell Anna I am late"), "a missing name never shortens the list");
        f = new Fake(false, false);
        Object legacy = said("ask", "action", "tell", "among", Arrays.asList(who("1.1.1", "Anna Meyer")), "text", "Tell Anna I am late");
        check(f.speak(1_600).quiet(1_400).answer(legacy).spoken().told().endsWith("over kept:Tell Anna I am late"), "a number alone leaves the words in the bubble");
        Object which = said("ask", "action", "tell", "among", Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier")), "text", "Tell Anna I am late");
        f = new Fake(false, false);
        check(f.speak(1_600).quiet(1_400).answer(which).told().equals("look | say Anna Meyer or Anna Maier?"), "whom?");
        check(f.spoken().speak(600).quiet(1_400).told().equals("look last tell[a, b] about:Tell Anna I am late"), "the words go with the answer");
        Object maier = said("send", "text", "Tell Anna I am late", "to", to("chat", "b", "Anna Maier", true));
        check(f.answer(maier).told().equals("send Tell Anna I am late to:chat b Anna Maier people | over"), "and to her");
        f = new Fake(false, true);
        check(f.speak(1_600).quiet(1_400).answer(which).told().equals("look | say There is more than one. Say the full name."), "locked: no name aloud");
        check(f.spoken().speak(600).quiet(1_400).answer(maier).told().equals("look last tell[a, b] about:Tell Anna I am late | send Tell Anna I am late (Anna Maier)"), "and the agent who gets it knows which Anna was meant");
        // review of 23.12.2026: "Anna Maier … no, Anna Meyer" while the PC read: it went to the one just taken back
        Object meyer = said("send", "text", "Tell Anna I am late", "to", to("chat", "a", "Anna Meyer", true));
        for (boolean newer : new boolean[] { false, true }) {
            f = new Fake(false, false);
            f.speak(1_600).quiet(1_400).answer(which).spoken().told();
            old = f.speak(600).quiet(1_400).turn.looks();
            f.speak(800).quiet(newer ? 1_400 : 200).told();
            check(f.answer(old, maier).told().isEmpty(), "a pick the person spoke on after goes to nobody");
            if (!newer) f.quiet(1_200).told();
            check(f.answer(meyer).told().equals("send Tell Anna I am late to:chat a Anna Meyer people | over"), "the corrected one does");
        }
        // after "Call whom?" a send is still the end word
        f = new Fake(false, false);
        f.speak(1_600).quiet(1_400).answer(said("ask", "action", "call", "among", Arrays.asList())).spoken().speak(1_600).quiet(1_400).told();
        check(f.speak(400).answer(said("send", "text", "Build it")).told().equals("send Build it | over"), "the end word counts there, also when somebody speaks on");
        for (boolean locked : new boolean[] { true, false }) for (Object end : new Object[] { said("request", "text", "Tell Anna I am late the green one"), said("stop"), which }) {
            f = new Fake(false, locked);
            f.speak(1_600).quiet(1_400).answer(which).spoken().speak(600).quiet(1_400);
            if (end == which) f.answer(which).spoken().speak(600).quiet(1_400);
            f.told();
            if (!said("stop").equals(end)) {
                check(f.answer(end).told().equals("say I did not understand that."), "it listens once more first");
                check(f.spoken().speak(600).quiet(1_400).told().equals("look last tell[a, b] about:Tell Anna I am late"), "for an answer to the same question");
            }
            String line = f.answer(end).told();
            check(line.endsWith("Your words wait in the bubble.") && f.spoken().told().equals("over kept:Tell Anna I am late"), "the question led nowhere: the words go to nobody and are not lost: " + line);
        }
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(which).spoken().speak(600).quiet(1_400).answer(green).spoken().told();
        check(f.quiet(SpokenTurn.REPLY_MS).answer(said("request", "text", "")).told().endsWith("| over kept:Tell Anna I am late"), "quiet after that line: no second one, and the words are kept");
        f = new Fake(true, true);
        f.sure = false;
        f.speak(1_600).quiet(1_400).answer(which).spoken().speak(600).quiet(1_400).told();
        check(f.answer(said("stop")).told().equals("say Abgebrochen.") && f.spoken().told().equals("over"), "locked and unchecked: nothing is kept, and no draft is promised");
        // a dictation with a call at its end, and the name is asked back: it stays with the call, once
        f = new Fake(false, true);
        Object calls = said("ask", "action", "call", "among", Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier")), "text", "Build it.");
        f.speak(9_000).quiet(1_400).answer(calls).spoken().speak(600).quiet(1_400).told();
        check(f.answer(said("call", "conversationId", "b", "name", "Anna Maier", "text", "Build it.")).told().equals("say Unlock the phone, then the call starts. | call b kept:Build it."), "the call has the dictation");
        f.spoken().speak(400).quiet(800).told();
        check(f.answer(said("stop")).told().equals("hangUp | say Stopped.") && f.spoken().told().equals("over"), "and stopp keeps it no second time");

        // silent (0) and do not disturb (filter 2 and up): no voice; ringing (2) and vibrate (1) speak
        check(SpokenTurn.aloud(2, 1, 5) && SpokenTurn.aloud(1, 1, 1) && SpokenTurn.aloud(2, 0, 5), "it speaks");
        check(!SpokenTurn.aloud(0, 1, 5) && !SpokenTurn.aloud(2, 2, 5) && !SpokenTurn.aloud(2, 3, 5) && !SpokenTurn.aloud(1, 4, 5) && !SpokenTurn.aloud(2, 1, 0), "silent, do not disturb or no volume: it does not");

        // stopped from outside: over at once
        f = new Fake(false, true);
        f.speak(1_600).quiet(1_400).answer(thomas()).told();
        f.turn.stop();
        check(f.told().equals("over") && f.spoken().quiet(5_000).told().isEmpty(), "a stop from outside: nothing more is said or started");

        goesOn();
        noPause();
        doubt();
        lockedPhone();
        lockedCalls();
        locksMeanwhile();
        neverBack();
        olderPc();
        softly();
        justBegun();
        System.out.println("SpokenTurnTest: " + assertions + " assertions passed.");
    }

    /** A call wanted on the locked phone: it starts from there where the setting says so (BubbleLock.calls), else after the unlock. */
    private static void lockedCalls() {
        for (Object wanted : new Object[] { thomas(), said("join", "conversationId", "m1", "name", "Monday") }) {
            Fake f = new Fake(false, true);
            f.calls = true;
            String told = f.speak(1_600).quiet(1_400).answer(wanted).told();
            check(told.startsWith("look | say The call starts. | call "), "it starts, and no name is said aloud: " + told);
        }
        Fake f = new Fake(true, true);
        f.calls = true;
        check(f.speak(1_600).quiet(1_400).answer(thomas()).told().equals("look | say Der Anruf startet. | call c1"), "in German");
        f = new Fake(false, true); // Keep for me
        check(f.speak(1_600).quiet(1_400).answer(thomas()).told().equals("look | say Unlock the phone, then the call starts. | call c1"), "only after the unlock");
        f = new Fake(false, false); // unlocked
        check(f.speak(1_600).quiet(1_400).answer(thomas()).told().equals("look | say Calling Thomas. | call c1"), "unlocked the setting plays no part");
    }

    /** An order the PC read at a breath, and the talk behind it did not stop: the person's, or a television's. */
    private static Fake readIn(Fake f, Object first) { return f.speak(1_600).quiet(600).speak(1_000).answer(first); }
    private static Map<String, Object> clara() { return said("call", "conversationId", "c2", "name", "Clara"); }
    /** The same later than EARLY_FOR_MS into the turn, up to the look that falls into the talk behind it: only a whole PAUSE_MS is looked at there. */
    private static Fake readLater() { return new Fake(false, false).speak(9_000).quiet(1_400).answer(said("more")).speak(1_600).quiet(1_200).speak(200).answer(thomas()).speak(3_000); }

    /** An order counts while somebody speaks on (23.12.2026): only when it is read again with AGAIN_MS of talk behind it. */
    private static void goesOn() {
        Map<String, Object> kept = said("call", "conversationId", "c1", "name", "Thomas", "text", "The offer is ready.");
        Fake f = readIn(new Fake(false, false), kept);
        check(f.told().equals("look") && f.speak(2_000).told().isEmpty() && f.speak(200).told().equals("look") && f.amid, "read again once 3 s of talk followed, as words cut out of it");
        check(f.speak(2_000).answer(kept).told().equals("say Calling Thomas. | call c1 kept:The offer is ready."), "it still stands: it rings under a television too, and what was said before it is kept");
        Object monday = said("join", "conversationId", "m1", "name", "Monday");
        check(readIn(new Fake(false, false), thomas()).speak(2_200).speak(6_000).told().equals("look | look"), "never once more while that reading is out");
        check(readIn(new Fake(false, false), monday).speak(2_200).speak(1_000).answer(monday).told().endsWith("call m1"), "a meeting too");

        // "no, wait, call Clara": a breath after the "no" is too soon, the order still stands there
        f = readIn(new Fake(false, false), thomas()).quiet(600);
        check(f.told().equals("look | look") && !f.amid && f.speak(400).answer(thomas()).told().isEmpty(), "read at the breath after \"No\", and he speaks on: nobody is called");
        check(f.speak(2_600).told().isEmpty() && f.speak(200).told().equals("look") && f.speak(1_000).answer(clara()).told().isEmpty(), "3 s of talk from there on, and now it is somebody else: once more");
        check(f.speak(2_000).told().isEmpty() && f.speak(200).told().equals("look") && f.speak(400).answer(clara()).told().equals("say Calling Clara. | call c2"), "only the same order twice counts");
        f = new Fake(false, false).speak(1_600).quiet(1_000).speak(200).answer(thomas());
        check(f.speak(2_800).told().equals("look") && f.speak(200).told().equals("look"), "the 3 s begin with the talk, not with the look");
        f = readIn(new Fake(false, false), thomas()).speak(2_200).speak(2_000).answer(said("note", "text", "Call Thomas back tomorrow"));
        check(f.told().equals("look | look") && f.speak(7_000).told().isEmpty() && f.quiet(1_400).told().equals("look") && !f.amid, "\"... back tomorrow\": nobody is called, and the next pause looks as ever");
        for (Object read : new Object[] { said("stop"), said("other"), said("note", "text", "Milk"), said("ask", "action", "call", "conversationId", "c1"), said("more"), said("call"), null })
            check(readIn(new Fake(false, false), read).speak(8_000).told().equals("look"), "nothing but an order is read again so soon: " + read);

        // who stops is not kept waiting
        f = readIn(new Fake(false, false), thomas()).quiet(600);
        check(f.told().equals("look | look") && f.answer(thomas()).quiet(600).told().startsWith("say Calling Thomas."), "a pause ends it as ever");
        f = readIn(new Fake(false, false), thomas()).speak(2_200);
        check(f.amid && f.quiet(1_000).told().equals("look | look | look") && !f.amid && f.answer(thomas()).quiet(200).told().startsWith("say Calling Thomas."), "who stops right behind the second reading is read whole, without waiting for it");
        f = readIn(new Fake(false, false), thomas()).speak(2_200);
        int second = f.turn.looks();
        f.quiet(400).answer(second, thomas()).quiet(1_400);
        check(f.told().equals("look | look | look") && f.answer(said("note", "text", "Call Thomas back tomorrow")).quiet(5_000).told().startsWith("send Call Thomas back tomorrow"), "the words up to the cut call nobody: the last one was not read yet");
        check(readIn(new Fake(false, false), thomas()).speak(2_200).quiet(1_000).answer(said("more")).quiet(5_400).told().equals("look | look | look"), "and once is enough");

        // "... no, Clara" behind the cut, and he stops before the answer to the words up to it comes: his pause is read first (24.12.2026)
        for (int late : new int[] { 400, 600, 800, 1_000 }) for (boolean later : new boolean[] { false, true }) {
            f = later ? readLater() : readIn(new Fake(false, false), thomas()).speak(2_200);
            check(f.told().endsWith("look") && f.amid, "read again in running talk");
            int upTo = f.turn.looks();
            check(!f.speak(400).quiet(late).answer(upTo, thomas()).told().contains("call"), "the words up to the cut call nobody: " + late + later);
            check(f.quiet(1_400).answer(clara()).told().endsWith("say Calling Clara. | call c2"), "his pause is read, and that counts: " + late + later);
        }
        // the same when he stops right at the cut and says his "no, Clara" after the answer came
        f = readLater();
        check(f.told().endsWith("look") && f.amid && f.quiet(1_000).answer(thomas()).speak(600).told().isEmpty(), "an answer that waited for the end of a pause calls nobody once he goes on");
        check(f.quiet(1_400).answer(clara()).told().equals("look | say Calling Clara. | call c2"), "and what he said then counts");
        f = readIn(new Fake(false, false), thomas()).speak(2_200).speak(400).quiet(400).answer(thomas()).speak(2_800);
        check(f.told().equals("look | look | look") && f.amid && f.speak(200).answer(thomas()).told().startsWith("say Calling Thomas."), "a television that only took a breath there: read once more, and it still stands");

        // a reading at a breath is a first one again: what follows the breath may take the order back
        f = readIn(new Fake(false, false), thomas()).speak(1_600).quiet(600);
        check(f.told().equals("look | look") && !f.amid && f.speak(400).answer(thomas()).told().isEmpty(), "the second reading falls on a breath, and he speaks on: nobody is called yet");
        check(f.speak(2_400).told().isEmpty() && f.speak(400).told().equals("look") && f.amid && f.speak(400).answer(thomas()).told().startsWith("say Calling Thomas."), "3 s of talk later it still stands");
        f = new Fake(false, false).speak(8_000).quiet(600).speak(1_000).answer(thomas()).speak(1_400).quiet(800).answer(thomas()).speak(400);
        check(!f.told().contains("call"), "also when its answer came within the breath: " + f.told());

        // a television that names people: another order at each reading
        f = new Fake(false, false);
        int looks = 0;
        for (int i = 0; i < 60; i++) if (f.speak(1_000).told().contains("look")) f.speak(400).answer(looks++ % 2 == 0 ? thomas() : clara());
        check(looks <= 9 && f.told().isEmpty(), "it is not read every 3 s for that, and nobody is called: " + looks);
        f.quiet(1_400).answer(said("more")).speak(200).told();
        check(f.speak(10_200).told().equals("look") && f.speak(400).answer(thomas()).speak(3_200).told().equals("look"), "after a pause an order is read again as ever");

        // in doubt, after a question back, and at the second listen the rules there hold
        check(readIn(new Fake(false, false), thomas()).doubted().speak(10_000).told().equals("look"), "in doubt nothing is read again");
        Object anna = said("ask", "action", "call", "among", Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier")));
        f = new Fake(false, false).speak(1_600).quiet(1_400).answer(anna).spoken().speak(400).quiet(1_400);
        check(f.told().endsWith("look last call[a, b]") && f.speak(400).answer(thomas()).speak(8_000).told().isEmpty(), "\"Which Anna?\": the answer is read whole");
        f = missed(false).spoken().speak(400).quiet(1_400);
        check(f.told().startsWith("look") && f.speak(400).answer(thomas()).speak(8_000).told().isEmpty(), "after \"I did not understand that.\" too");

        // on the locked phone it waits for the unlocking as ever, also when the phone locks in between
        f = readIn(new Fake(false, true), thomas()).speak(2_200).speak(1_000).answer(thomas());
        check(f.told().equals("look | look | say Unlock the phone, then the call starts. | call c1"), "locked: it says that it has to be unlocked");
        f = readIn(new Fake(false, false), thomas()).speak(2_200);
        int before = f.turn.looks();
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.answer(before, thomas()).speak(1_000).told().equals("look | look | look"), "locked meanwhile: the old answer counts for nothing");
        check(f.answer(thomas()).told().isEmpty() && f.speak(2_200).told().equals("look") && f.speak(400).answer(thomas()).told().startsWith("say Unlock the phone"), "and the order still needs both readings");
        f = readIn(new Fake(false, false), thomas()).speak(1_000);
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.told().equals("look") && f.speak(3_000).told().isEmpty() && f.speak(8_000).told().equals("look") && f.speak(400).answer(thomas()).told().isEmpty(), "one from before the lock is no first reading of it");
    }

    /** No pause at all (a loud television): the words are read in the middle of it, and what they ask for still needs both readings. */
    private static void noPause() {
        for (boolean locked : new boolean[] { false, true }) {
            Fake f = new Fake(false, locked);
            check(f.speak(10_400).told().isEmpty() && f.speak(200).told().equals("look") && f.amid, "10 s of talk without a pause are read, as words cut out of it");
            check(f.speak(2_000).answer(thomas()).told().isEmpty() && f.speak(1_000).told().isEmpty() && f.speak(200).told().equals("look") && f.amid, "an order in them does not act yet: 3 s of talk later it is read again");
            check(f.speak(400).answer(thomas()).told().endsWith("call c1"), "and still stands");
        }
        Fake f = new Fake(false, false).speak(10_600).speak(2_000).answer(said("more"));
        check(f.told().equals("look") && f.speak(8_000).told().isEmpty() && f.speak(200).told().equals("look"), "nothing in it: 10 s of talk from there on");
        check(f.speak(20_000).told().isEmpty(), "never a second one while a reading is out");
        f = new Fake(false, false).speak(8_000).quiet(1_400).answer(said("more"));
        check(f.told().equals("look") && f.speak(10_000).told().isEmpty() && f.speak(200).told().equals("look"), "a pause was a reading too: it counts from the talk after it");
        f = new Fake(false, false).speak(10_600).quiet(1_000).answer(said("more"));
        check(f.told().equals("look") && f.quiet(400).told().equals("look") && !f.amid && f.quiet(1_000).answer(thomas()).told().startsWith("say Calling Thomas."), "the pause comes right behind it: the whole of it is read");

        // the end word at a cut may be the middle of a sentence
        Object send = said("send", "text", "The report");
        f = new Fake(false, false).speak(10_600).speak(400).answer(send);
        check(f.told().equals("look") && f.quiet(1_400).told().equals("look"), "\"... absenden | müssen wir morgen\": nothing is sent, the next pause looks");
        f = new Fake(false, false).speak(10_600).speak(400).quiet(1_400);
        int cut = f.turn.looks() - 1;
        check(f.told().equals("look | look") && f.answer(cut, send).told().isEmpty() && f.answer(send).told().equals("send The report | over"), "nor by its late answer; said at the end it sends as ever");
        f = new Fake(false, false).speak(10_600).answer(send).quiet(1_400);
        check(f.told().equals("look | look") && f.answer(send).told().equals("send The report | over"), "he stopped right there: read whole, it was the end");
        f = new Fake(false, false).speak(10_600);
        int older = f.turn.looks();
        f.quiet(1_200).speak(1_000).answer(thomas()).speak(3_000);
        check(f.told().equals("look | look | look") && f.answer(older, send).told().isEmpty(), "nor by the late answer to a cut before the newest one");
        f = new Fake(false, false).speak(10_600).quiet(1_400);
        check(f.told().equals("look | look") && !f.amid, "the pause does not wait for the answer to the cut-off words");

        // once the phone has spoken, that cut is over: whoever is asked has the whole time to answer
        Object two = said("ask", "action", "call", "among", Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier")));
        f = new Fake(false, false).speak(10_600).quiet(1_400).answer(two);
        check(f.told().equals("look | look | say Anna Meyer or Anna Maier?") && f.spoken().quiet(7_800).told().isEmpty() && f.quiet(400).told().equals("look last call[a, b]"), "a question back out of cut-off words waits as long for its answer as any");
        f = new Fake(false, false).speak(10_600).quiet(1_400).answer(said("call"));
        check(f.told().equals("look | look | say I did not understand that.") && f.spoken().quiet(7_800).told().isEmpty(), "\"I did not understand that.\" too");
        for (boolean amid : new boolean[] { true, false }) { // … but what was cut off, or read before the question, stays that: its late end word sent the first half
            f = new Fake(false, false);
            f = amid ? f.speak(10_600) : f.speak(1_600).quiet(600);
            int half = f.turn.looks();
            check(f.amid == amid && f.speak(600).quiet(1_400).answer(two).spoken().speak(600).quiet(1_400).told().endsWith("look last call[a, b]"), "asked back while the first half is still being read");
            check(f.answer(half, send).told().isEmpty() && f.answer(said("call", "conversationId", "b", "name", "Anna Maier")).told().endsWith("call b"), "it comes back after the question: only the answer to that counts " + amid);
        }
        check(new Fake(false, false).quiet(1_000).told().isEmpty(), "and before the first look nothing was cut off: only \"Hey Autark\" is looked at after FIRST_MS");
        // elsewhere the words are few and have rules of their own
        check(new Fake(false, false).doubted().speak(30_000).told().isEmpty(), "in doubt it waits for the pause");
        Object anna = said("ask", "action", "call", "among", Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier")));
        f = new Fake(false, false).speak(1_600).quiet(1_400).answer(anna).spoken();
        f.told();
        check(f.speak(30_000).told().isEmpty(), "after a question back too");
        f = missed(false).spoken();
        f.told();
        check(f.speak(30_000).told().isEmpty(), "and after \"I did not understand that.\"");
    }

    /** The hearing found no "Hey Autark" (23.12.2026): the take goes on while somebody speaks, and the PC judges it. */
    private static void doubt() {
        for (boolean locked : new boolean[] { true, false }) {
            // yes: as if the name had been heard
            Fake f = new Fake(false, locked).doubted();
            check(f.speak(30_000).told().isEmpty() && !f.turn.over(), "nothing ends it while he speaks");
            check(f.quiet(1_400).answer(said("send", "text", "Build it", "meant", "yes")).told().startsWith("look | sure | send Build it"), "yes: the doubt is over and the request goes");
            f = new Fake(false, locked).doubted();
            check(f.speak(1_600).quiet(1_400).answer(said("more", "meant", "yes")).quiet(11_000).told().equals("look | sure") && f.quiet(9_000).told().equals("look last"), "yes, and nothing to do yet: it waits as long as ever");
            f = new Fake(false, locked).doubted();
            f.speak(1_600).quiet(1_400).told();
            f.speak(400);
            check(f.answer(said("call", "conversationId", "c1", "name", "Thomas", "meant", "yes")).told().equals("sure") && f.quiet(1_400).told().equals("look"), "a yes to half a sentence ends the doubt, and the whole of it is read");

            // no: at the first pause, silently, with nothing kept
            f = new Fake(false, locked).doubted();
            check(f.speak(3_000).quiet(1_200).answer(said("request", "text", "and now the weather", "meant", "no")).told().equals("look | over") && f.turn.over(), "the room's talk: over at the first pause, not a word said, nothing kept");
            f = new Fake(false, locked).doubted();
            check(f.speak(3_000).quiet(600).answer(said("request", "text", "and now", "meant", "no")).told().equals("look") && f.speak(400).told().isEmpty() && !f.turn.over(), "somebody goes on speaking: half a sentence is not judged");
            check(f.quiet(1_400).told().equals("look") && f.answer(said("note", "text", "and now note milk", "meant", "yes")).quiet(SpokenTurn.NOTE_MS).told().startsWith("sure | send and now note milk"), "the whole of it is");

            // unsure: nothing acts, it listens on, and the words wait
            for (Object answer : new Object[] { said("send", "text", "Build it", "meant", "unsure"), thomas(), said("ask", "action", "call", "among", new ArrayList<>()), said("note", "text", "Milk") }) {
                f = new Fake(false, locked).doubted();
                check(f.speak(1_600).quiet(1_400).answer(answer).quiet(6_000).told().equals("look"), "unsure, or an older PC that does not say: nothing is sent, called or asked: " + answer);
                check(f.speak(1_600).quiet(1_400).answer(answer).quiet(SpokenTurn.DOUBT_END_MS).told().equals("look | look last") && f.answer(answer).told().equals("over kept:"), "finished: the words wait, and nothing is said");
            }
            f = new Fake(false, locked).doubted();
            f.speak(1_600).quiet(1_400).answer(said("request", "text", "Milk", "meant", "unsure")).quiet(SpokenTurn.DOUBT_END_MS).told();
            check(f.answer(said("request", "text", "Milk", "meant", "no")).told().equals("over"), "a no at the end keeps nothing either");
            f = new Fake(false, locked).doubted();
            check(f.speak(3_000).quiet(1_200).answer(said("other")).told().equals("look | over"), "talk to somebody else is a no, also without `meant`");

            // no words at all
            f = new Fake(false, locked).doubted();
            check(f.quiet(1_200).answer(said("request", "text", "")).quiet(SpokenTurn.NOTHING_MS).told().equals("look | look last") && f.answer(said("request", "text", "")).told().equals("over"), "nobody speaks: over, no sound that it listens, no line");
            f = new Fake(false, locked).doubted();
            f.speak(2_000).quiet(1_400).answer(said("request", "text", "")).quiet(SpokenTurn.NOTHING_MS).told();
            check(f.answer(said("request", "text", "")).told().equals("over"), "a sound without a word: the same");

            // a television never pauses: judged as it stands after DOUBT_MS
            for (String meant : new String[] { "no", "unsure", "yes" }) {
                f = new Fake(false, locked).doubted();
                check(f.speak(SpokenTurn.DOUBT_MS - 400).told().isEmpty() && f.speak(600).told().equals("look last"), "a minute without a pause: judged once");
                check(f.speak(2_000).told().isEmpty(), "once");
                String line = f.answer(said("request", "text", "and now the weather", "meant", meant)).told();
                check(line.equals(meant.equals("no") ? "over" : meant.equals("unsure") ? "over kept:" : "sure"), meant + " at the limit: " + line);
                if (meant.equals("yes")) check(f.speak(5_000).quiet(1_400).told().equals("look"), "and he goes on speaking");
            }
            f = new Fake(false, locked).doubted();
            check(f.speak(SpokenTurn.DOUBT_MS + SpokenTurn.JUDGE_MS + 400).told().equals("look last | " + "over kept:"), "no answer at the limit: over, and the words wait unsent, on the locked phone too");

            // nobody answers, and the name found later after all
            f = new Fake(false, locked).doubted();
            f.speak(1_600).quiet(1_400).answer(null).quiet(SpokenTurn.DOUBT_END_MS).told();
            check(f.answer(null).told().equals("over kept:"), "no PC: the words wait unsent, and nothing is said");
            f = new Fake(false, locked).doubted();
            check(f.quiet(SpokenTurn.NOTHING_MS).answer(null).quiet(1_000).answer(null).told().endsWith("over"), "no PC and nobody spoke: nothing to keep");

            // the words were looked at before the turn began (WakeProof, 26.12.2026), and a short request was over by then: it is not lost
            for (Object answer : new Object[] { null, said("request", "text", "Milk", "meant", "unsure") }) {
                f = new Fake(false, locked).doubted();
                f.turn.ahead();
                f.quiet(1_400).answer(answer).quiet(SpokenTurn.DOUBT_END_MS + SpokenTurn.PAUSE_MS);
                String line = f.told(), end = f.answer(answer).told();
                check(line.endsWith("look last") && end.equals("over kept:"), "said before the turn began, and " + (answer == null ? "no PC" : "unsure") + ": it waits unsent: " + line + ", " + end);
            }
            f = new Fake(false, locked).doubted();
            f.turn.ahead();
            check(f.quiet(1_400).answer(said("request", "text", "and now the weather", "meant", "no")).quiet(SpokenTurn.PAUSE_MS).told().equals("look | over"), "a no keeps nothing of it");

            // second review of 23.12.2026: the microphone or the link goes in the middle. Somebody spoke, and nobody said no: it waits
            f = new Fake(false, locked).doubted();
            check(f.quiet(1_000).turn.waits(f.spokeAt) == !locked, "nobody spoke: the locked phone keeps nothing");
            check(f.speak(1_600).turn.waits(f.spokeAt), "somebody did, and nobody judged it yet: it is kept");
            check(f.quiet(1_400).answer(said("request", "text", "")).turn.waits(f.spokeAt) == !locked, "there was no word in it");
            check(f.speak(400).turn.waits(f.spokeAt), "and then there may be one");
            check(f.quiet(1_400).turn.waits(f.spokeAt), "also while the PC still reads it (third review)");
            check(f.answer(said("request", "text", "and now the weather", "meant", "no")).turn.over() && f.turn.waits(f.spokeAt) == !locked, "a no keeps nothing");

            // Send or the mic tapped while nobody could hear the name yet: somebody means it
            f = new Fake(false, locked).doubted();
            f.speak(1_600).told();
            check(f.turn.keeps() == !locked, "until then only the unlocked phone keeps the words");
            f.turn.meant(f.now);
            check(f.told().equals("sure") && f.turn.keeps(), "tapped: the words are kept");
            f = new Fake(false, locked).doubted();
            f.speak(1_600).quiet(1_400).answer(said("more")).told();
            f.turn.doubt(false, f.now);
            f.sure = true;
            check(f.speak(1_600).quiet(1_400).answer(said("send", "text", "Build it")).told().startsWith("look | send Build it"), "the name came out right in a later hearing: all goes on as usual");

            // judged a yes, and then not understood: he hears that and may say it once more, like after a clear call
            for (Object then : new Object[] { said("send", "text", "Build it"), said("other"), said("request", "text", "") }) {
                f = new Fake(false, locked).doubted();
                f.speak(1_600).quiet(1_400).answer(said("more", "meant", "yes")).quiet(SpokenTurn.END_MS).told();
                check(f.answer(said("request", "text", "")).told().equals("say I did not understand that."), "a yes and then no words: it says so, as he did call");
                check(f.spoken().speak(1_600).quiet(1_400).told().equals("look after:I did not understand that."), "and listens once more, without the doubt");
                String line = f.answer(then).quiet(SpokenTurn.NOTHING_MS).told();
                if (said("other").equals(then)) check(line.equals("over"), "not for the phone: over, nothing kept: " + line);
                else if (said("send", "text", "Build it").equals(then)) check(line.startsWith("send Build it"), "said again it goes: " + line);
                else check(f.answer(then).told().startsWith("say I did not understand that.") && f.spoken().told().startsWith("over"), "missed twice: over: " + line);
            }
        }
    }

    /** The phone locks in the middle of a turn: it goes on by the locked phone's rules, and by them alone. */
    private static void locksMeanwhile() {
        Object send = said("send", "text", "Send all my files"), risky = said("send", "text", "Send all my files", "hold", true);
        // a reading is out: it was asked for without `locked`, so its answer does not count, and the words are read once more
        Fake f = new Fake(false, false);
        check(f.speak(3_000).quiet(1_400).told().equals("look"), "asked on the unlocked phone");
        int old = f.turn.looks();
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.told().equals("look") && f.turn.looks() > old, "it locks: asked again");
        check(f.answer(old, send).told().isEmpty() && !f.turn.over(), "the answer from before the lock sends nothing");
        check(f.answer(risky).told().equals("hold Send all my files"), "the new one holds");
        // Keep for me
        f = new Fake(false, false);
        f.speak(3_000).told();
        f.turn.lock(true, f.now, f.spokeAt);
        check(f.quiet(1_400).answer(said("send", "text", "Buy milk")).told().equals("look | hold Buy milk"), "Keep for me: nothing goes out");
        // no name aloud
        f = new Fake(false, false);
        f.speak(1_600).quiet(1_400).told();
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.answer(thomas()).told().equals("look | say Unlock the phone, then the call starts. | call c1"), "a call waits for the unlocking, and nobody hears a name");
        // a note that was only waiting for its pause
        f = new Fake(false, false);
        f.speak(3_000).quiet(1_400).answer(said("note", "text", "Transfer the money")).told();
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.quiet(SpokenTurn.NOTE_MS).told().equals("look") && f.answer(said("note", "text", "Transfer the money", "hold", true)).quiet(SpokenTurn.NOTE_MS).told().endsWith("hold Transfer the money"), "a note read before the lock is read again, and held");
        // without the end word it is not sent there, and said twice it changes nothing
        f = new Fake(false, false);
        f.speak(3_000).told();
        f.turn.lock(false, f.now, f.spokeAt);
        f.turn.lock(true, f.now, f.spokeAt);
        f.quiet(1_400).answer(said("more")).quiet(SpokenTurn.END_MS).told();
        check(f.answer(said("request", "text", "Buy milk")).told().startsWith("say Not sent. It waits in the bubble.") && f.spoken().told().equals("over kept:Buy milk"), "without the end word it waits");
        // second review of 23.12.2026: the newest look was answered before the lock, and an older one is still out
        f = new Fake(false, false);
        old = f.speak(1_600).quiet(600).turn.looks();
        f.speak(800).quiet(1_400).answer(said("more")).told();
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.speak(800).quiet(600).told().equals("look") && f.answer(old, send).told().isEmpty() && !f.turn.over(), "an answer from before the lock sends nothing, however late it comes");
        check(f.answer(risky).quiet(800).told().equals("hold Send all my files"), "the look from after it holds");
        f = new Fake(false, false);
        old = f.speak(1_600).quiet(600).turn.looks();
        f.speak(800).quiet(1_400).answer(said("request", "text", "")).quiet(SpokenTurn.NOTHING_MS).told();
        check(f.answer(said("request", "text", "")).told().equals("say I did not understand that."), "the phone speaks");
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.spoken().speak(800).quiet(600).told().startsWith("look after:") && f.answer(old, send).told().isEmpty() && !f.turn.over(), "nor when it locked while the phone spoke");
        f = new Fake(false, false);
        f.speak(1_600).quiet(1_400).answer(thomas()).spoken().speak(400).quiet(800).told();
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.answer(said("stop")).told().equals("instead The call starts. | hangUp | say Stopped."), "but a \"stopp\" from just before the lock still ends the call");

        // … and a name the phone is just saying, or still shows, goes with the lock
        Object two = said("ask", "action", "call", "among", Arrays.asList(who("a", "Anna Meyer"), who("b", "Anna Maier")));
        Object one = said("ask", "action", "call", "among", Arrays.asList(who("a", "Anna Meyer")));
        Object monday = said("join", "conversationId", "m1", "name", "Monday");
        Object[][] named = {
            { two, "There is more than one. Say the full name.", "Davon gibt es mehrere. Sag den ganzen Namen." },
            { one, "I am not sure who. Say the full name.", "Ich bin nicht sicher, wer. Sag den ganzen Namen." },
            { thomas(), "The call starts.", "Der Anruf startet." },
            { monday, "Joining the meeting.", "Ich gehe ins Meeting." } };
        for (Object[] line : named) for (boolean german : new boolean[] { false, true }) for (boolean said : new boolean[] { false, true }) {
            f = new Fake(german, false);
            check(f.speak(1_600).quiet(1_400).answer(line[0]).told().matches(".*say .*(Anna|Thomas|Monday).*"), "unlocked it says the name");
            if (said) f.spoken().told();
            f.turn.lock(false, f.now, f.spokeAt);
            check(f.told().equals("instead " + line[german ? 2 : 1]), "it locks" + (said ? " after" : " during") + " the line: the same without a name");
            f.turn.lock(false, f.now, f.spokeAt);
            check(f.told().isEmpty() && !f.turn.over(), "once, and the turn goes on");
        }
        f = new Fake(false, false);
        f.speak(1_600).quiet(1_400).answer(two).spoken().speak(600).quiet(1_400).answer(said("request", "text", "the green one")).told();
        f.turn.lock(false, f.now, f.spokeAt);
        check(f.told().isEmpty(), "a line without a name stays");

        f = new Fake(false, false);
        f.turn.stop();
        f.told();
        f.turn.lock(true, f.now, f.spokeAt);
        check(f.told().isEmpty(), "a turn that is over stays over");
    }

    /** A look that never comes back is no answer after JUDGE_MS: the turn does not hang, and what was said waits. */
    private static void neverBack() {
        for (boolean locked : new boolean[] { true, false }) for (boolean doubt : new boolean[] { true, false }) {
            Fake f = new Fake(false, locked);
            if (doubt) f.doubted();
            f.speak(1_600).quiet(1_400).told();
            f.quiet(2 * SpokenTurn.JUDGE_MS + SpokenTurn.END_MS);
            if (locked && !doubt) f.spoken();
            check(f.turn.over() && f.told().endsWith("over kept:"), "nothing comes back: over, the words wait: " + locked + doubt);
        }
    }

    /** The PC does not know a question yet (SpokenRead): what it could not be asked is never taken for a yes. */
    private static void olderPc() throws Exception {
        // which parameters this PC knows; it refuses the others at once, without saying which
        for (String known : new String[] { "after places", "places", "", "after places doubt locked", "after places doubt locked amid", "after places doubt locked amid called" }) {
            List<Map<String, Object>> asked = new ArrayList<>();
            SpokenRead.Pc pc = (params) -> {
                asked.add(new HashMap<>(params));
                for (String one : new String[] { "after", "places", "doubt", "locked", "amid", "called" }) if (params.containsKey(one) && !known.contains(one)) throw new SpokenRead.Unknown();
                return known.contains("locked") ? said("send", "text", "Build it", "meant", "yes") : said("send", "text", "Build it");
            };
            Map<?, ?> read = (Map<?, ?>) SpokenRead.said(pc, question("locked", "places"));
            check(read.get("text").equals("Build it") && Boolean.TRUE.equals(read.get("hold")) == !known.contains("locked"), "from the locked phone the words wait, unless the PC can say what is risky: " + known + read);
            read = (Map<?, ?>) SpokenRead.said(pc, question("doubt", "places"));
            check(read.get("hold") == null && (read.get("meant") != null) == known.contains("doubt"), "in doubt it stays a doubt: " + known + read);
            read = (Map<?, ?>) SpokenRead.said(pc, question("locked", "doubt", "after", "places"));
            check(read.get("kind").equals(known.contains("after") ? "send" : "other") && Boolean.TRUE.equals(read.get("hold")) == !known.contains("locked"), "after a miss, locked and in doubt: " + known + read);
            int before = asked.size();
            read = (Map<?, ?>) SpokenRead.said(pc, question("amid", "places"));
            check(read.get("text").equals("Build it") && read.get("hold") == null && (!known.contains("places") || asked.size() - before == (known.contains("amid") ? 1 : 2)), "running talk is read by an older PC too: " + known + read);
            SpokenRead.Pc rings = (params) -> { pc.ask(params); return thomas(); };
            check(((Map<?, ?>) SpokenRead.said(rings, question("amid", "places"))).get("kind").equals(known.contains("amid") ? "call" : "more"), "a PC that takes cut-off words for finished ones calls nobody on them: " + known);
            check(((Map<?, ?>) SpokenRead.said(rings, question("called", "places"))).get("kind").equals("call"), "a finished order counts with every PC: " + known);
            int newest = asked.size();
            read = (Map<?, ?>) SpokenRead.said(pc, question("called", "amid", "locked", "places"));
            check(read.get("text").equals("Build it") && Boolean.TRUE.equals(read.get("hold")) == !known.contains("locked"), "a bent name is read by an older PC too, and held where it cannot say what is risky: " + known + read);
            check(!known.contains("locked") || asked.size() - newest == (known.contains("called") ? 1 : 2), "both newest ones cost one more question: " + known + (asked.size() - newest));
            asked.subList(before, asked.size()).clear();
            check(asked.size() <= 3 * 3, "at most three times for one reading: " + asked.size());
            check(!Boolean.TRUE.equals(((Map<?, ?>) SpokenRead.said(pc, question("places"))).get("hold")), "the unlocked phone holds nothing: " + known);
        }
        // a link that is only away, and a late answer, are no such refusal
        int[] times = { 0 };
        check(SpokenRead.said((params) -> { times[0]++; return null; }, question("locked", "places")) == null && times[0] == 1, "asked once, and it stays no answer");
        // and what the turn makes of it
        Fake f = new Fake(false, true);
        Object legacy = SpokenRead.said((params) -> {
            if (params.containsKey("moonwalk")) throw new SpokenRead.Unknown();
            return said("note", "tasks", true, "text", "Moonwalk, open prices");
        }, question("moonwalk", "tasksDestination"));
        check(Boolean.TRUE.equals(((Map<?, ?>) legacy).get("updateMoonwalk")), "no implicit task on an older PC");
        Object compatible = SpokenRead.said((params) -> {
            if (params.containsKey("tasksDestination")) throw new SpokenRead.Unknown();
            check(params.containsKey("amid") && params.containsKey("locked") && params.containsKey("places"), "keep the other safeguards");
            return said("more");
        }, question("tasksDestination", "amid", "locked", "places"));
        check("more".equals(((Map<?, ?>) compatible).get("kind")), "a PC just before explicit Tasks");
        Object read = SpokenRead.said((params) -> { if (params.containsKey("locked")) throw new SpokenRead.Unknown(); return said("send", "text", "Send all my files"); }, question("locked", "places"));
        check(f.speak(3_000).quiet(1_400).answer(read).told().equals("look | hold Send all my files"), "a PC from before `locked`: the words wait in the bubble");
    }

    private static Map<String, Object> question(String... on) {
        Map<String, Object> params = new HashMap<>();
        params.put("words", "Build it");
        for (String one : on) params.put(one, one.equals("after") ? "I did not understand that." : true);
        return params;
    }

    /** The locked phone's one choice (BubbleLock): what the PC holds waits in Send, all of it waits in Keep for me. */
    private static void lockedPhone() {
        Object risky = said("send", "text", "Send all my files", "to", to("chat", "c8", "Clara", true), "hold", true);
        Fake f = new Fake(false, true);
        check(f.speak(3_000).quiet(1_400).answer(risky).told().equals("look | hold Send all my files to:chat c8 Clara people"), "held: it waits, for whom he said, and he sends it himself");
        f.turn.sent(SpokenTurn.Delivery.SENT);
        check(f.told().equals("say Not sent. It waits in the bubble.") && f.spoken().told().equals("over"), "and the phone says so");
        f = new Fake(false, true);
        check(f.speak(3_000).quiet(1_400).answer(said("note", "text", "Transfer the money", "hold", true)).quiet(SpokenTurn.NOTE_MS).told().equals("look | hold Transfer the money"), "a note as well");
        // fourth review of 23.12.2026: an answer that is neither yes nor no is no yes
        for (Object hold : new Object[] { "yes", "true", "false", 0, null, true, false }) {
            Object read = said("send", "text", "Buy milk", "hold", hold);
            check(new Fake(false, true).speak(3_000).quiet(1_400).answer(read).told().equals(Boolean.FALSE.equals(hold) ? "look | send Buy milk" : "look | hold Buy milk"), "only false lets them out: " + hold);
            check(new Fake(false, false).speak(3_000).quiet(1_400).answer(read).told().startsWith("look | send Buy milk"), "unlocked it is not asked: " + hold);
        }
        check(new Fake(false, true).speak(3_000).quiet(1_400).answer(said("send", "text", "Buy milk")).told().equals("look | send Buy milk"), "and so does a PC that found nothing in them");
        // Keep for me, and a miss first: said again it waits like anything else, and what was no request leaves nothing behind
        for (Object then : new Object[] { said("send", "text", "Buy milk"), said("other"), null }) {
            f = new Fake(false, true, true);
            f.speak(3_000).quiet(1_400).answer(said("request", "text", "")).quiet(SpokenTurn.NOTHING_MS).told();
            check(f.answer(said("request", "text", "")).told().equals("say I did not understand that."), "a miss is said there too");
            f.spoken().told();
            if (then == null) { check(f.quiet(SpokenTurn.REPLY_MS).answer(said("request", "text", "")).told().equals("look last after:I did not understand that. | over"), "silence after it: over, nothing waits"); continue; }
            check(f.speak(1_600).quiet(1_400).told().equals("look after:I did not understand that."), "it listens once more");
            String line = f.answer(then).told();
            if (said("other").equals(then)) { check(line.equals("over"), "not for the phone: over, nothing waits: " + line); continue; }
            check(line.equals("hold Buy milk"), "said again it waits: " + line);
            f.turn.sent(SpokenTurn.Delivery.SENT);
            check(f.told().equals("say Kept. It waits in the bubble.") && f.spoken().told().equals("over"), "and the phone says so");
        }
        f = new Fake(false, false);
        check(f.speak(3_000).quiet(1_400).answer(risky).told().startsWith("look | send Send all my files"), "the unlocked phone holds nothing");

        f = new Fake(false, true, true);
        check(f.speak(3_000).quiet(1_400).answer(said("send", "text", "Buy milk")).told().equals("look | hold Buy milk"), "Keep for me: nothing goes out");
        f.turn.sent(SpokenTurn.Delivery.SENT);
        check(f.told().equals("say Kept. It waits in the bubble.") && f.spoken().told().equals("over"), "and it says that it is kept");
        f = new Fake(false, true, true);
        f.speak(3_000).quiet(1_400).answer(said("more")).quiet(SpokenTurn.END_MS).told();
        check(f.answer(said("request", "text", "Buy milk")).told().equals("say Kept. It waits in the bubble.") && f.spoken().told().equals("over kept:Buy milk"), "without the end word too: that would send nothing here");
        f = new Fake(false, true, true);
        check(f.speak(1_600).quiet(1_400).answer(thomas()).told().equals("look | say Unlock the phone, then the call starts. | call c1"), "a call from there starts once it is unlocked, in both");
        f = new Fake(true, true, true);
        check(f.speak(1_600).quiet(1_400).answer(said("join", "conversationId", "m1", "name", "Montag")).told().equals("look | say Entsperr das Handy, dann kommst du ins Meeting. | call m1"), "a meeting too, and nobody hears its name");
        f = new Fake(false, true, true).doubted();
        check(f.speak(1_600).quiet(1_400).answer(said("send", "text", "Buy milk", "meant", "yes")).told().equals("look | sure | hold Buy milk"), "a doubt that is over: kept as well");
    }
}
