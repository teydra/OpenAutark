// An open Moonwalk session: the words come out while the person still speaks, the first start the job, later ones go into it, a
// question of the model is answered by the next words, and an answer leaves the session open for the next job.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class MoonTalkTest {
    private static int checks;

    private static void check(boolean ok, String what) { checks++; if (!ok) throw new AssertionError(what); }

    /** The PC and the bubble, by hand. */
    private static final class Desk implements MoonTalk.Calls, MoonTalk.Bubble {
        final List<String> did = new ArrayList<>(), told = new ArrayList<>();
        final List<Runnable> later = new ArrayList<>();
        MoonTalk.Reply reply;
        long now = 1000;
        boolean over;

        @Override public void start(String job, List<String> earlier, MoonTalk.Reply reply) { did.add("start " + job + " " + earlier); this.reply = reply; }
        @Override public void say(String id, String words, MoonTalk.Reply reply) { did.add("say " + id + " " + words); this.reply = reply; }
        @Override public void stop(String id) { did.add("stop " + id); }
        @Override public void heard(String id, MoonEar.How how, long ago) { told.add(id + " " + how.way + " " + ago); }
        final List<String> asked = new ArrayList<>(), opened = new ArrayList<>();
        MoonTalk.Reply app;
        @Override public void ahead(String words, MoonTalk.Reply reply) { asked.add(words); app = reply; }
        @Override public void open(String app) { opened.add(app); }
        final List<String> ends = new ArrayList<>();
        MoonTalk.Reply end;
        @Override public void ends(String words, MoonTalk.Reply reply) { ends.add(words); end = reply; }
        @Override public void changed() {}
        @Override public void over() { over = true; }
        @Override public void later(Runnable then, long ms) { later.add(then); }
        @Override public long now() { return now; }
        String last() { return did.get(did.size() - 1); }
    }

    private static Object jobs(Object... jobs) { return Collections.singletonMap("jobs", Arrays.asList(jobs)); }

    private static Map<String, Object> job(String id, String step) {
        Map<String, Object> job = new HashMap<>();
        job.put("id", id);
        job.put("device", "phone");
        job.put("step", step);
        return job;
    }

    private static Map<String, Object> with(Map<String, Object> job, String key, String text) {
        Map<String, Object> value = new HashMap<>();
        value.put("text", text);
        if ("end".equals(key)) value.put("kind", "answer");
        job.put(key, value);
        return job;
    }

    private static void session() {
        Desk desk = new Desk();
        MoonTalk talk = new MoonTalk(desk, desk, "phone");
        check(MoonTalk.LISTENING.equals(talk.line()) && talk.heard().isEmpty(), "it listens with an empty field");
        talk.live("open the");
        check("open the".equals(talk.heard()) && desk.did.isEmpty(), "the words stand there while they are spoken");
        talk.words("Open the shop");
        check("start Open the shop []".equals(desk.last()) && talk.running(), "the first part starts the job");
        talk.live("and look for");
        talk.words("and look for a lamp.");
        check(desk.did.size() == 1 && "Open the shop and look for a lamp.".equals(talk.heard()), "one call at a time, and nothing of it is lost");
        MoonTalk.Reply first = desk.reply;
        first.done(jobs(job("1", "Opening the shop")), null, null);
        check("say 1 and look for a lamp.".equals(desk.last()) && "Opening the shop".equals(talk.line()), "what was said meanwhile goes into the job");
        desk.reply.done(jobs(job("1", "Searching")), null, null);

        talk.state(jobs(with(job("1", "Waiting"), "ask", "The white one or the black one?")));
        check("The white one or the black one?".equals(talk.line()) && talk.running(), "the question stands in the bubble, and the job stays");
        talk.words("The white one.");
        check("say 1 The white one.".equals(desk.last()), "the answer goes into the same job");
        desk.reply.done(jobs(job("1", "Searching")), null, null);
        check("Searching".equals(talk.line()), "answered, the question goes");

        talk.state(jobs(with(job("1", ""), "end", "The white lamp costs 20 euros.")));
        check("The white lamp costs 20 euros.".equals(talk.line()) && !talk.running() && !desk.over, "the answer stands there and the session stays open");
        talk.live("put");
        check("put".equals(talk.heard()), "the next job's words make room for themselves");
        talk.words("Put it in the basket.");
        check("start Put it in the basket. [Open the shop and look for a lamp. The white one.]".equals(desk.last()), "the next job knows what was asked before");
        desk.reply.done(jobs(job("1", ""), job("2", "Opening the lamp")), null, null);
        talk.words("Stop!");
        check("stop 2".equals(desk.last()) && !desk.over, "Stop ends the job, not the session");
        talk.state(jobs(with(job("2", ""), "end", "You stopped it.")));
        talk.close();
        check(desk.over && "stop 2".equals(desk.last()), "closed without a job, nothing is stopped again");
    }

    private static void refused() {
        Desk desk = new Desk();
        MoonTalk talk = new MoonTalk(desk, desk, "phone");
        talk.words("Open the shop");
        desk.reply.done(null, "A job still runs.", "conflict");
        check(desk.later.size() == 1 && talk.running(), "a job that is just ending is waited for");
        desk.later.remove(0).run();
        check("start Open the shop []".equals(desk.last()) && desk.did.size() == 2, "and the words go again");
        desk.reply.done(null, "Update Autark on your PC to use Moonwalk.", "not_found");
        check("Update Autark on your PC to use Moonwalk.".equals(talk.line()) && !talk.running(), "what is wrong stands there");

        talk.words("Open the shop");
        desk.reply.done(null, "A job still runs.", "conflict");
        talk.words("Stop");
        int before = desk.did.size();
        desk.later.remove(0).run();
        check(desk.did.size() == before && !talk.running() && !desk.over, "words stopped while they waited are not sent");

        talk.words("Open the shop");
        talk.close();
        check(desk.over && !desk.last().startsWith("stop"), "closed before the job has an id");
        desk.reply.done(jobs(job("3", "Opening")), null, null);
        check("stop 3".equals(desk.last()), "it is stopped as soon as it has one");

        Desk quiet = new Desk();
        MoonTalk alone = new MoonTalk(quiet, quiet, "phone");
        quiet.now += MoonTalk.QUIET_MS - 1;
        alone.look(false);
        check(!quiet.over, "a pause is no end");
        quiet.now += 1;
        alone.look(false);
        check(quiet.over, "a microphone nobody talks to closes");
    }

    /** The job's log hears how its words came, once the job has them, never the words. */
    private static void told() {
        Desk desk = new Desk();
        MoonTalk talk = new MoonTalk(desk, desk, "phone");
        talk.words("Open the shop", MoonEar.How.TYPED);
        desk.now += 40;
        desk.reply.done(null, "A job still runs.", "conflict");
        desk.now += 400;
        desk.later.remove(0).run();
        check(desk.told.isEmpty(), "no job yet");
        desk.reply.done(jobs(job("1", "Opening")), null, null);
        check(desk.told.equals(Collections.singletonList("1 typed 440")), "since they were said, the wait included: " + desk.told);
        talk.words("and look for a lamp");
        desk.reply.done(jobs(job("1", "Opening")), null, null);
        check(desk.told.size() == 1, "nothing known, nothing told");
        talk.words("the white one", MoonEar.How.TYPED);
        desk.reply.done(jobs(with(job("1", ""), "end", "Done.")), null, null);
        check("1 typed 0".equals(desk.told.get(desk.told.size() - 1)), "also into a job that ends with them");
    }

    private static boolean until(java.util.function.BooleanSupplier so) throws InterruptedException {
        for (int i = 0; i < 500 && !so.getAsBoolean(); i++) Thread.sleep(10);
        return so.getAsBoolean();
    }

    /** The ear with a line and a hearing by hand, told in tenths of a second. */
    private static final class Room implements MoonEar.Line, MoonEar.Words {
        final short[] voice = new short[SpokenAudio.samples(100)], quiet = new short[voice.length];
        final List<String> live = Collections.synchronizedList(new ArrayList<>()), parts = Collections.synchronizedList(new ArrayList<>()), hows = Collections.synchronizedList(new ArrayList<>());
        /** Tenths of a second in each reading, what it is told of before, and what it hears. */
        final List<Integer> read = Collections.synchronizedList(new ArrayList<>());
        volatile String hears = "read";
        volatile boolean up, stuck;
        volatile int sent, ends, dead, firm;
        final List<Integer> lates = Collections.synchronizedList(new ArrayList<>());
        final MoonEar.Lags lags = new MoonEar.Lags();
        /** The line's words so far, in order(). */
        String line = "";
        int told;
        final MoonEar ear;

        Room(boolean up) {
            this.up = up;
            Arrays.fill(voice, (short) 5000);
            ear = new MoonEar((block, count) -> block[0] != 0, (wav, before) -> {
                read.add((wav.length - 44) / 2 / voice.length);
                if (stuck) Thread.sleep(60_000);
                return hears;
            }, this, this, lags);
            ear.start();
        }

        Room speak(int tenths) { for (int i = 0; i < tenths; i++) tell(voice); return this; }
        Room hush(int tenths) { for (int i = 0; i < tenths; i++) tell(quiet); return this; }
        private void tell(short[] block) { ear.sound(block, block.length); told += block.length; }
        /** Three words, the last of them reaching the ear so many tenths after their voice, and two seconds of silence. */
        Room order(String words, int late) {
            String all = SpokenAudio.join(line, words);
            speak(7).ear.heard(0, all.substring(0, all.lastIndexOf(' ')));
            speak(5).hush(late).ear.heard(0, line = all);
            return hush(20 - late);
        }
        boolean parts(String... all) throws InterruptedException { return until(() -> parts.equals(Arrays.asList(all))); }

        @Override public void open(MoonEar ear) {}
        @Override public boolean up() { return up; }
        @Override public void sound(short[] samples) { sent += samples.length; }
        @Override public void end() { ends++; }
        @Override public void dead() { dead++; }
        @Override public void close() { up = false; }
        @Override public void live(String words) { live.add(words); }
        @Override public void part(String words, MoonEar.How how) { hows.add(how.way + " " + how.read); firm = how.firm; lates.add(how.late); parts.add(words); }
        @Override public void unheard() { parts.add("?"); }
    }

    /** Without the line: words come while they speak, and a part is read with the sound before it in front, yet each word counts once. */
    private static void ear() throws Exception {
        Room room = new Room(false);
        room.hears = "Open the shop";
        room.speak(20);
        check(until(() -> room.live.contains("Open the shop")) && room.parts.isEmpty(), "words are there before the first pause");
        room.hush(8);
        check(room.parts("Open the shop"), "a pause ends the sentence: " + room.parts);
        room.read.clear();
        room.hears = "open the shop and look for a lamp.";
        room.speak(20).hush(8);
        check(room.parts("Open the shop", "and look for a lamp."), "only the words that are new: " + room.parts);
        check(Collections.max(room.read) > 40, "the sound before is in front: " + room.read);
        room.hush(40);
        room.read.clear();
        room.hears = "Open the shop";
        room.speak(20).hush(8);
        check(until(() -> room.parts.size() == 3) && "Open the shop".equals(room.parts.get(2)), "the same said again later counts again: " + room.parts);
        check(Collections.max(room.read) < 35, "after a while nothing is in front: " + room.read);
        check(room.hows.equals(Arrays.asList("pieces whole", "pieces whole", "pieces whole")), "without the line it says so: " + room.hows);
        check(until(() -> !room.ear.speaking()) && room.sent == 0, "and it is over");
        room.speak(90);
        check(until(() -> room.parts.size() == 4) && room.ear.speaking(), "a long sentence is handed on in the middle");
        room.ear.close();
    }

    /** The line hears without a break: a pause cuts its text, never its sound, and nothing is read a second time. */
    private static void line() throws Exception {
        Room room = new Room(true);
        room.speak(5).ear.heard(0, "Send");
        room.speak(5).ear.heard(0, "Send it");
        check(room.live.equals(Arrays.asList("Send", "Send it")) && room.parts.isEmpty(), "the words grow, and nothing counts yet: " + room.live);
        room.hush(5);
        check(room.parts.isEmpty(), "a breath is no end");
        room.hush(3);
        check(room.parts("Send it"), "a pause is one: " + room.parts);
        check(room.firm >= 600, "the pause belongs to the wait: " + room.firm);
        room.hush(3).speak(10).ear.heard(0, "Send it to Anna,");
        room.hush(8);
        check(room.parts.size() == 1, "after a comma the person goes on");
        room.hush(2);
        check(room.parts("Send it", "to Anna,"), "only what is new: " + room.parts);
        room.speak(10).hush(3).ear.heard(0, "Send it to Anna, tomorrow");
        room.hush(3);
        check(room.parts.size() == 2, "a word that comes late has to stand first");
        room.hush(2);
        check(room.parts("Send it", "to Anna,", "tomorrow"), "then it counts: " + room.parts);
        check(room.ends == 0 && room.sent == room.told && room.read.isEmpty(), "one unbroken piece, each sample once: " + room.ends + " " + room.sent + " " + room.read);
        check(room.hows.equals(Arrays.asList("line line", "line line", "line line")), "the log says so: " + room.hows);
        room.hush(80);
        check(room.ends == 1, "a long silence ends the piece");
        int before = room.sent;
        room.hush(20);
        check(room.sent == before, "and nobody listens to an empty room");
        room.speak(10).ear.heard(1, "Click save");
        room.hush(8);
        check(until(() -> room.parts.size() == 4) && "Click save".equals(room.parts.get(3)), "the next one begins with the next voice: " + room.parts);
        room.ear.close();
        check(!room.up, "the line goes with the ear");
    }

    /** Thirteen seconds without a breath: the text is cut before its newest word, the sound is not. */
    private static void lineCut() throws Exception {
        Room room = new Room(true);
        String sentence = "Now take the big white lamp from the shelf and", said = "";
        for (String word : (sentence + " bl").split(" ")) room.speak(10).ear.heard(0, said = (said + " " + word).trim());
        check(room.parts.isEmpty(), "nobody paused: " + room.parts);
        room.speak(10);
        check(room.parts(sentence), "half a word waits: " + room.parts);
        room.ear.heard(0, sentence + " black");
        room.speak(10).ear.heard(0, sentence + " black one");
        room.hush(8);
        check(room.parts(sentence, "black one"), "each word once: " + room.parts);
        check(room.ends == 0 && room.sent == room.told && room.read.isEmpty(), "each sample once: " + room.sent);
        room.ear.close();
    }

    /** A line that stops, or goes away, takes no word with it. */
    private static void lineLost() throws Exception {
        Room room = new Room(true);
        room.hears = "Open the shop";
        room.speak(10).hush(16);
        check(room.parts("Open the shop") && room.dead == 0 && room.ends == 1, "no word from the line: the sound is read: " + room.parts);
        room.hears = "Open the shop, look for a lamp";
        room.speak(10).hush(16);
        check(room.parts("Open the shop", "look for a lamp") && until(() -> room.dead == 1), "a second time: a new line is asked for: " + room.parts);
        check(room.hows.equals(Arrays.asList("line whole", "line whole")), "the log says who read it: " + room.hows);

        room.hush(40).speak(10).ear.heard(2, "Take the");
        room.up = false;
        room.ear.lost();
        room.hears = "Take the white one";
        room.speak(5).hush(8);
        check(until(() -> room.parts.size() == 3) && "Take the white one".equals(room.parts.get(2)), "gone in the middle: all of it is read: " + room.parts);

        room.up = true;
        room.hush(40).speak(10).ear.heard(0, "And");
        room.stuck = true;
        room.speak(20).hush(16);
        check(until(() -> room.parts.size() == 4) && "And".equals(room.parts.get(3)) && room.firm >= 3000, "a reading that never comes holds nothing up: " + room.parts + " " + room.firm);
        room.ear.close();
    }

    /** The ear waits as long as the line's last words lately took, and a spare (the PC's cases, main/moon-talk.test.ts). */
    private static void lags() throws Exception {
        Room later = new Room(true);
        check(later.lags.waitMs() == 750, "nothing known yet: " + later.lags.waitMs());
        int[] lates = { 5, 6, 7, 8, 9, 9, 9, 9 };
        String[] all = new String[lates.length];
        for (int i = 0; i < lates.length; i++) later.order(all[i] = "a" + i + " b" + i + " c" + i + ".", lates[i]);
        check(later.parts(all), "later and later, and no order splits: " + later.parts);
        check(later.lags.waitMs() == 1150, "the wait follows: " + later.lags.waitMs());
        check(later.lates.equals(Arrays.asList(500, 600, 700, 800, 900, 900, 900, 900)), "the log gets the ms of each: " + later.lates);
        later.ear.close();

        Room jump = new Room(true);
        for (int i = 0; i < 6; i++) jump.order(all[i], 9);
        check(until(() -> jump.parts.contains(all[5])) && jump.parts.size() <= 8, "a line that jumps splits two orders at most: " + jump.parts);
        check(jump.parts.containsAll(Arrays.asList(all).subList(2, 6)), "then none: " + jump.parts);
        jump.ear.close();

        Room quick = new Room(true);
        for (int i = 0; i < 8; i++) quick.order(all[i], 2);
        check(quick.parts(all) && quick.lags.waitMs() == 600, "a quick line, a short wait: " + quick.lags.waitMs());
        quick.order("x y z.", 15);
        check(quick.lags.waitMs() == 600, "one outlier changes nothing: " + quick.lags.waitMs());
        quick.ear.close();

        Room bad = new Room(true);
        for (int i = 0; i < 3; i++) bad.order(all[i], 17);
        check(bad.lags.waitMs() == 1250, "a bad line holds nobody up for long: " + bad.lags.waitMs());
        bad.ear.close();

        Room stop = new Room(true);
        stop.speak(7).ear.heard(0, "Click save");
        stop.hush(5).ear.heard(0, "Click save.");
        stop.hush(5);
        check(stop.parts("Click save.") && stop.lates.equals(Arrays.asList(0)), "a full stop set later makes no word late: " + stop.lates);
        stop.ear.close();
    }

    /** A last word that comes 500 ms late stays in its order (Deepgram ~200 ms, OpenAI 400-500 ms; the PC's case in main/moon-talk.test.ts). */
    private static void lateWord() throws Exception {
        Room room = new Room(true);
        room.speak(7).ear.heard(0, "Delete the first two");
        room.hush(5);
        Thread.sleep(200);
        check(room.parts.isEmpty(), "its last word is still on its way: " + room.parts);
        room.ear.heard(0, "Delete the first two files");
        room.hush(3);
        check(room.parts("Delete the first two files"), "one order, whole: " + room.parts);
        room.ear.close();
    }

    /** Each growth of the sentence is told, also while a job runs; an older PC once. */
    private static void ends() {
        Object known = Collections.singletonMap("ready", true);
        Desk desk = new Desk();
        MoonTalk talk = new MoonTalk(desk, desk, "phone");
        talk.live(" click save");
        desk.end.done(known, null, null);
        check(desk.ends.equals(Arrays.asList("click save")), "the words so far: " + desk.ends);
        talk.words("Click save.");
        desk.reply.done(jobs(job("1", "Working")), null, null);
        talk.live("and close it");
        check("Click save. and close it".equals(desk.ends.get(1)), "with what was said before: " + desk.ends);
        desk.end.done(null, "unknown key", "bad_request");
        talk.live("and close it now");
        check(desk.ends.size() == 2, "an older PC is told once");
    }

    /** An app asked for opens while the sentence goes on, once, and never into a job that runs. */
    private static void ahead() {
        Object mail = Collections.singletonMap("app", "Gmail"), calendar = Collections.singletonMap("app", "Calendar"), none = Collections.singletonMap("ready", true);
        Desk desk = new Desk();
        MoonTalk talk = new MoonTalk(desk, desk, "phone");
        talk.live("open");
        talk.live("open Gmail");
        talk.live("open Gmail and");
        check(desk.asked.equals(Arrays.asList("open")), "one question at a time");
        desk.app.done(none, null, null);
        check(desk.asked.equals(Arrays.asList("open", "open Gmail and")) && desk.opened.isEmpty(), "then the newest words, not those between: " + desk.asked);
        desk.app.done(mail, null, null);
        check(desk.opened.equals(Arrays.asList("Gmail")) && desk.did.isEmpty(), "it opens before the job begins");
        talk.live("open Gmail and answer");
        desk.app.done(mail, null, null);
        check(desk.opened.size() == 1, "not a second time");
        talk.live("open Gmail and answer no the calendar");
        desk.app.done(calendar, null, null);
        check(desk.opened.equals(Arrays.asList("Gmail", "Calendar")), "a change of mind opens the other one");
        talk.live("open Gmail and answer no the calendar please");
        MoonTalk.Reply late = desk.app;
        talk.words("Open Gmail and answer, no, the calendar please.");
        late.done(mail, null, null);
        check(desk.opened.size() == 2 && desk.did.size() == 1, "an answer that comes after the job began opens nothing");
        int asked = desk.asked.size();
        talk.live("and then");
        desk.reply.done(jobs(job("1", "Working")), null, null);
        talk.live("and then open Gmail");
        check(desk.asked.size() == asked, "a job that runs opens what it needs itself");
        talk.state(jobs(with(job("1", ""), "end", "Done.")));
        talk.live("open the calendar");
        check(desk.asked.size() == asked + 1, "after the job it asks again");
        desk.app.done(calendar, null, null);
        check(desk.opened.size() == 3, "and the same app may open again");

        Desk older = new Desk();
        MoonTalk old = new MoonTalk(older, older, "phone");
        old.live("open Gmail");
        older.app.done(null, "unknown key", "bad_request");
        old.live("open Gmail and");
        check(older.asked.size() == 1 && older.opened.isEmpty(), "an older PC is asked once");
        Desk away = new Desk();
        MoonTalk cut = new MoonTalk(away, away, "phone");
        cut.live("open Gmail");
        away.app.done(null, "not linked", null);
        cut.live("open Gmail and");
        check(away.asked.size() == 2, "a call that got lost is tried again with the next words");
        cut.close();
        away.app.done(mail, null, null);
        check(away.opened.isEmpty(), "a closed bubble opens nothing");
    }

    public static void main(String[] args) throws Exception {
        session();
        ahead();
        refused();
        told();
        ear();
        line();
        lineCut();
        lineLost();
        lags();
        lateWord();
        ends();
        System.out.println("MoonTalkTest: " + checks + " checks passed");
    }
}
