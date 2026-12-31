// An open Moonwalk session: the words come out while the person still speaks, the first start the job, later ones go into it, a
// question of the model is answered by the next words, and an answer leaves the session open for the next job.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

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
        final List<String> ends = new ArrayList<>(), finished = new ArrayList<>();
        MoonTalk.Reply end;
        @Override public void ends(String words, MoonTalk.Reply reply) { ends.add(words); end = reply; }
        @Override public void over(String words, long ms) { finished.add(words + " " + ms); }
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

    /** A voice of nine seconds without a pause, then quiet: words come while it speaks, and no sample is lost or heard twice. */
    private static void ear() throws Exception {
        List<String> live = Collections.synchronizedList(new ArrayList<>()), parts = Collections.synchronizedList(new ArrayList<>());
        List<String> hows = Collections.synchronizedList(new ArrayList<>());
        CountDownLatch end = new CountDownLatch(2);
        MoonEar ear = new MoonEar((block, count) -> block[0] != 0, (wav, before) -> String.valueOf((wav.length - 44) / 2), new MoonEar.Words() {
            @Override public void live(String words) { live.add(words); }
            @Override public void part(String words, MoonEar.How how) {
                hows.add(how.way + " " + how.read);
                parts.add(words);
                end.countDown();
            }
            @Override public void unheard() { parts.add("?"); }
        });
        ear.start();
        short[] voice = new short[SpokenAudio.samples(100)], quiet = new short[voice.length];
        Arrays.fill(voice, (short) 5000);
        for (int i = 0; i < 90; i++) {
            ear.sound(voice, voice.length);
            Thread.sleep(3);
            if (i == 30) check(until(() -> !live.isEmpty()) && parts.isEmpty(), "words are there before the first pause");
        }
        check(until(() -> parts.size() == 1) && ear.speaking(), "a long sentence is handed on in the middle");
        for (int i = 0; i < 10; i++) { ear.sound(quiet, quiet.length); Thread.sleep(3); }
        check(end.await(5, TimeUnit.SECONDS) && !ear.speaking(), "a pause ends the sentence");
        int heard = 0;
        for (String part : parts) heard += Integer.parseInt(part);
        check(parts.size() == 2 && heard >= 90 * voice.length && heard <= 100 * voice.length, "every sample once: " + parts);
        check(hows.equals(Arrays.asList("pieces whole", "pieces whole")), "without the line it says so: " + hows);
        ear.close();
    }

    /** The live line, by hand: the words come one by one, the whole sentence counts, and one that is never read is the line's. */
    private static void line() throws Exception {
        List<String> live = Collections.synchronizedList(new ArrayList<>()), parts = Collections.synchronizedList(new ArrayList<>());
        List<String> sent = Collections.synchronizedList(new ArrayList<>());
        List<MoonEar.How> hows = Collections.synchronizedList(new ArrayList<>());
        boolean[] stuck = { false };
        MoonEar.Line line = new MoonEar.Line() {
            @Override public void open(MoonEar ear) { sent.add("open"); }
            @Override public boolean up() { return true; }
            @Override public void sound(short[] samples) { sent.add("sound"); }
            @Override public void end() { sent.add("end"); }
            @Override public void dead() { sent.add("dead"); }
            @Override public void close() { sent.add("close"); }
        };
        MoonEar ear = new MoonEar((block, count) -> block[0] != 0, (wav, before) -> {
            if (stuck[0]) Thread.sleep(60_000);
            return "Send it tomorrow.";
        }, new MoonEar.Words() {
            @Override public void live(String words) { live.add(words); }
            @Override public void part(String words, MoonEar.How how) {
                hows.add(how);
                parts.add(words);
            }
            @Override public void unheard() { parts.add("?"); }
        }, line);
        ear.start();
        short[] voice = new short[SpokenAudio.samples(100)], quiet = new short[voice.length];
        Arrays.fill(voice, (short) 5000);
        for (int i = 0; i < 5; i++) ear.sound(voice, voice.length);
        ear.heard(0, "Send");
        for (int i = 0; i < 5; i++) ear.sound(voice, voice.length);
        ear.heard(0, "Send it");
        check(live.equals(Arrays.asList("Send", "Send it")) && parts.isEmpty(), "the words grow, and nothing counts yet: " + live);
        for (int i = 0; i < 6; i++) ear.sound(quiet, quiet.length);
        check(until(() -> parts.equals(Collections.singletonList("Send it tomorrow."))), "the whole sentence counts: " + parts);
        check(Collections.frequency(sent, "end") == 1, "one piece");

        stuck[0] = true;
        for (int i = 0; i < 10; i++) ear.sound(voice, voice.length);
        ear.heard(1, "No, the other one,");
        for (int i = 0; i < 8; i++) ear.sound(quiet, quiet.length);
        check(Collections.frequency(sent, "end") == 1, "after a comma the person goes on");
        for (int i = 0; i < 2; i++) ear.sound(quiet, quiet.length);
        check(until(() -> parts.size() == 2) && "No, the other one,".equals(parts.get(1)), "an answer that never comes holds nothing up: " + parts);
        MoonEar.How first = hows.get(0), late = hows.get(1);
        check("line".equals(first.way) && "whole".equals(first.read) && first.firm >= 600, "the pause belongs to the wait: " + first.firm);
        check("line".equals(late.way) && "line".equals(late.read) && late.firm >= 3000, "the line's own words stood in, and it took long: " + late.firm);
        ear.close();
        check(sent.contains("close"), "the line goes with the ear");
    }

    /** A finished command ends after a short pause, unless they speak on or the words are others (the PC's cases, main/moon-talk.test.ts). */
    private static void over() throws Exception {
        List<String> parts = Collections.synchronizedList(new ArrayList<>());
        int[] ends = { 0 };
        MoonEar.Line line = new MoonEar.Line() {
            @Override public void open(MoonEar ear) {}
            @Override public boolean up() { return true; }
            @Override public void sound(short[] samples) {}
            @Override public void end() { ends[0]++; }
            @Override public void dead() {}
            @Override public void close() {}
        };
        MoonEar ear = new MoonEar((block, count) -> block[0] != 0, (wav, before) -> "read", new MoonEar.Words() {
            @Override public void live(String words) {}
            @Override public void part(String words, MoonEar.How how) { parts.add(words); }
            @Override public void unheard() { parts.add("?"); }
        }, line);
        ear.start();
        short[] voice = new short[SpokenAudio.samples(100)], quiet = new short[voice.length];
        Arrays.fill(voice, (short) 5000);
        for (int i = 0; i < 7; i++) ear.sound(voice, voice.length);
        ear.heard(0, "Click save");
        ear.over("Click save", 200);
        ear.sound(quiet, quiet.length);
        check(ends[0] == 0, "not into the word");
        ear.sound(quiet, quiet.length);
        check(ends[0] == 1 && until(() -> parts.size() == 1), "at the word, not after the long pause");

        for (int i = 0; i < 7; i++) ear.sound(voice, voice.length);
        ear.heard(1, "Open the calendar");
        ear.over("Open the calendar", 200);
        for (int i = 0; i < 4; i++) ear.sound(voice, voice.length);
        for (int i = 0; i < 3; i++) ear.sound(quiet, quiet.length);
        check(ends[0] == 1, "they spoke after its last word");
        ear.heard(1, "Open the calendar tomorrow");
        ear.over("Open the calendar", 200);
        ear.sound(quiet, quiet.length);
        check(ends[0] == 1, "other words: what was said of the old ones is void");
        for (int i = 0; i < 2; i++) ear.sound(quiet, quiet.length);
        check(ends[0] == 2 && until(() -> parts.size() == 2), "then the pause as before");

        for (int i = 0; i < 7; i++) ear.sound(voice, voice.length);
        ear.heard(2, "Click save");
        for (int i = 0; i < 5; i++) ear.sound(quiet, quiet.length);
        check(ends[0] == 2, "nothing said of them: the pause as before");
        ear.sound(quiet, quiet.length);
        check(ends[0] == 3, "and then it ends");
        ear.close();
    }

    /** Each growth of the sentence is asked about, also while a job runs; an older PC is asked once. */
    private static void ends() {
        Object soon = Collections.singletonMap("over", 200), open = Collections.singletonMap("ready", true);
        Desk desk = new Desk();
        MoonTalk talk = new MoonTalk(desk, desk, "phone");
        talk.live(" click save");
        desk.end.done(soon, null, null);
        check(desk.ends.equals(Arrays.asList("click save")) && desk.finished.equals(Arrays.asList(" click save 200")), "the ear gets its own words back: " + desk.finished);
        talk.words("Click save.");
        desk.reply.done(jobs(job("1", "Working")), null, null);
        talk.live("and close it");
        check("Click save. and close it".equals(desk.ends.get(1)), "with what was said before: " + desk.ends);
        desk.end.done(open, null, null);
        check(desk.finished.size() == 1, "it may go on");
        desk.end.done(null, "unknown key", "bad_request");
        talk.live("and close it now");
        check(desk.ends.size() == 2, "an older PC is asked once");
    }

    /** Thirteen seconds without a breath: up to the cut the reading counts, and the line gets the rest again. */
    private static void lineCut() throws Exception {
        List<String> parts = Collections.synchronizedList(new ArrayList<>());
        int[] sent = new int[4], piece = { 0 };
        MoonEar.Line line = new MoonEar.Line() {
            @Override public void open(MoonEar ear) {}
            @Override public boolean up() { return true; }
            @Override public void sound(short[] samples) { sent[piece[0]] += samples.length; }
            @Override public void end() { piece[0]++; }
            @Override public void dead() {}
            @Override public void close() {}
        };
        MoonEar ear = new MoonEar((block, count) -> block[0] != 0, (wav, before) -> {
            if (wav.length < 2 * SpokenAudio.samples(9000)) Thread.sleep(60_000); // what follows the cut is never read
            return "up to the cut";
        }, new MoonEar.Words() {
            @Override public void live(String words) {}
            @Override public void part(String words, MoonEar.How how) { check("line".equals(how.way), "the log must not look as if the line had failed"); parts.add(words); }
            @Override public void unheard() { parts.add("?"); }
        }, line);
        ear.start();
        short[] voice = new short[SpokenAudio.samples(100)], quiet = new short[voice.length], whole = new short[120 * voice.length];
        Arrays.fill(voice, (short) 5000);
        Arrays.fill(whole, (short) 5000);
        for (int i = 0; i < 130; i++) {
            ear.sound(voice, voice.length);
            if (i == 110) ear.heard(0, "up to the cut and past it");
        }
        check(piece[0] == 1 && sent[1] == 130 * voice.length - SpokenAudio.quietCut(whole, whole.length, 2000), "from the cut on, nothing twice and nothing missing: " + sent[1]);
        ear.heard(1, "and the rest");
        for (int i = 0; i < 10; i++) ear.sound(quiet, quiet.length);
        check(until(() -> parts.size() == 2) && parts.equals(Arrays.asList("up to the cut", "and the rest")), "each word once: " + parts);
        ear.close();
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
        over();
        ends();
        System.out.println("MoonTalkTest: " + checks + " checks passed");
    }
}
