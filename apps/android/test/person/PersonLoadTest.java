package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/**
 * "Add to this device" on this phone, played with a clock over the devices that have the company: whom it asks and when, that no company
 * gets this phone twice, and what the page hears. The bytes of the ask: LoadVectorsTest. Against the desktop's own code: with-pc-load.mjs.
 */
public final class PersonLoadTest {
    private static final String STAR = People.pub("company star"), SHOP = People.pub("company shop"), ROOT = People.pub("root"), ME = People.pub("this phone");
    private static final long SECOND = 1000, MINUTE = 60 * SECOND;

    public static void main(String[] args) {
        oneTap();
        aSecondTapJoinsTheFirst();
        aLongLoadIsAskedForAgain();
        aSilentDeviceAndTheNext();
        aLineThatDied();
        aDeviceThatStaysSilent();
        aGrantAfterTheEnd();
        aLineThatBreaks();
        theAppWasKilled();
        sevenMinutesAtMost();
        aClearNo();
        notYetIsAskedAgain();
        whoIsOutAndMayComeAgain();
        busyIsAskedAgain();
        offline();
        nothingThatCouldNotBeKept();
        aNoAfterAnAskWithoutAnswer();
        aNewPressAfterSevenMinutes();
        aNoToEveryAsk();
        aTapFromAnOlderVersion();
        theFirstWordOfALineHolds();
        whoIsThere();
        whoThePersonIs();
        aNewCompanyOnThePc();
        aNewCompanyIsMadeOnce();
        aNewCompanyAndWhoCannot();
        aNewCompanyWithoutAPc();
        System.out.println("person load: " + People.assertions + " checks");
    }

    /** Another device of the person: its line, and what this phone said on it. */
    private static final class Other {
        final String key, name;
        Object line;
        String nonce;
        /** Its line takes nothing for now. */
        boolean full;
        final List<Map<?, ?>> heard = new ArrayList<>();
        Other(String name) { this.key = People.pub(name); this.name = name; }

        /** Everything of one kind that this phone said to it. */
        List<Map<?, ?>> heard(String kind) {
            List<Map<?, ?>> found = new ArrayList<>();
            for (Map<?, ?> one : heard) if (kind.equals(one.get("t"))) found.add((Map<?, ?>) one.get("b"));
            return found;
        }
        /** Its questions for pictures, whole. */
        List<Map<?, ?>> asked() {
            List<Map<?, ?>> found = new ArrayList<>();
            for (Map<?, ?> one : heard) if ("pictures".equals(one.get("t"))) found.add(one);
            return found;
        }
        Map<?, ?> ask() { List<Map<?, ?>> asks = heard("load"); return asks.get(asks.size() - 1); }
    }

    private static final class Play implements TheirCompanies.Lines, TheirCompanies.Here {
        final Time time;
        final Phone phone;
        final Map<String, Other> others = new LinkedHashMap<>();
        /** The companies on this phone, with the key each was added with. */
        final Map<String, String> held = new HashMap<>();
        boolean noRoom;
        /** Who the person is, as the others said it, each with the picture that came along. */
        final List<String> person = new ArrayList<>();
        TheirCompanies companies;

        Play(Other... others) { this(new Time(1_800_000_000_000L), new Phone(), others); }
        Play(Time time, Phone phone, Other... others) {
            this.time = time;
            this.phone = phone;
            for (Other one : others) this.others.put(one.key, one);
            companies = new TheirCompanies(new LoadBook(phone.disk, phone.seal), this, time, () -> time.at);
            companies.lines(this);
        }

        // the lines
        @Override public String root() { return ROOT; }
        @Override public String me() { return ME; }
        @Override public Collection<String> others() { return new ArrayList<>(others.keySet()); }
        @Override public Object line(String peer) { return others.get(peer) == null ? null : others.get(peer).line; }
        @Override public boolean say(Object line, Map<String, Object> message) {
            for (Other one : others.values()) if (one.line == line) return !one.full && one.heard.add(Json.object(Json.write(message)));
            return false;
        }
        @Override public void close(String peer) { others.get(peer).line = null; }
        @Override public String name(String peer) { return others.get(peer).name; }
        @Override public String sign(byte[] text) { return Crypto.b64url(Crypto.sha256(text)); }

        // this phone
        @Override public Collection<String> held() { return held.keySet(); }
        @Override public String name() { return "Pocket Phone"; }
        @Override public void store(Object grant, String company, byte[] seed, String ref, Consumer<String> stored) {
            time.post(() -> {
                if (noRoom) { stored.accept(null); return; }
                check(held.put(company, Crypto.b64url(Crypto.ed25519Public(seed))) == null, "a company is stored once");
                stored.accept("c-" + grant);
            });
        }
        @Override public void changed() {}
        @Override public boolean person(Profile said, String picture) {
            person.add(said.name + " " + said.at + " " + (picture == null ? "-" : picture));
            return said.digest != null && picture == null;
        }

        // what happens
        void later(long ms) { time.until(time.at + ms); }
        /** A new line to it, and what it has. */
        void comes(Other other, String... keys) {
            other.line = new Object();
            companies.look();
            has(other, keys);
        }
        void has(Other other, String... keys) { rows(other, Crypto.b64url(Crypto.random(16)), keys); }
        /** What it has changed; its line is the same. */
        void hasNow(Other other, String... keys) { rows(other, other.nonce, keys); }
        private void rows(Other other, String nonce, String... keys) {
            other.nonce = nonce;
            List<Object> rows = new ArrayList<>();
            for (String key : keys) rows.add(Json.map("key", key, "name", key.equals(STAR) ? "North Star" : "Side Shop", "state", "here"));
            says(other, "companies", Json.map("n", nonce, "rows", rows, "loads", new ArrayList<>()));
        }
        void goes(Other other) { other.line = null; companies.look(); }
        void says(Other other, String kind, Map<String, Object> body) {
            companies.hears(other.key, other.line, Json.object(Json.write(Json.map("t", kind, "v", 1, "b", body))));
            time.settle();
        }
        void waits(Other other) { says(other, "wait", Json.map("id", other.ask().get("id"))); }
        void gives(Other other) { says(other, "loaded", Json.map("id", other.ask().get("id"), "grant", "star", "holder", other.key)); }
        void refuses(Other other, String reason, Object... more) {
            Map<String, Object> body = Json.map(more);
            body.put("id", other.ask().get("id"));
            body.put("reason", reason);
            says(other, "no", body);
        }
        /** It says at once that it works at the ask, and goes on saying so. */
        void works(Other other, long ms) {
            waits(other);
            for (long gone = 0; gone < ms; gone += 15 * SECOND) { later(15 * SECOND); waits(other); }
        }
        Said tap(String company) { Said said = new Said(); companies.load(company, said); time.settle(); return said; }
        Said make(String name) { Said said = new Said(); companies.made.make(name, said); time.settle(); return said; }
        Said making() { Said said = new Said(); companies.made.making(said); time.settle(); return said; }
        /** Its answer to the newest wish for a company: its body, or a no of the line itself. */
        void answers(Other other, Object body, String no) {
            Map<?, ?> ask = null;
            for (Map<?, ?> one : other.heard) if ("create".equals(one.get("t"))) ask = one;
            Map<String, Object> said = Json.map("t", "answer", "v", 1, "id", ask.get("id"));
            if (no != null) said.put("no", no); else said.put("b", body);
            companies.hears(other.key, other.line, Json.object(Json.write(said)));
            time.settle();
        }
        Said follow(String company) { Said said = new Said(); companies.loading(company, said); time.settle(); return said; }
        List<?> rows() { return (List<?>) companies.companies().get("rows"); }
        Map<?, ?> row() { return (Map<?, ?>) rows().get(0); }
    }

    /** What the page hears, once. */
    private static final class Said implements MyIdService.Answer {
        Object got;
        @Override public void is(Map<String, Object> answer) { equal(null, got, "one answer"); got = answer; }
        @Override public void no(PersonError why) { equal(null, got, "one answer"); got = why.getMessage(); }
        void failed(String what) { check(got instanceof String && ((String) got).contains("This company could not be added now. Try again in a moment."), what + ": " + got); }
    }

    private static Map<String, Object> ok() { return Json.map("ok", true, "id", "c-star"); }

    private static void oneTap() {
        Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
        Play play = new Play(office, kitchen);
        play.comes(office, STAR, SHOP);
        play.comes(kitchen, STAR);
        equal(2, play.rows().size(), "a company on two devices is one row");
        equal(Json.map("key", STAR, "name", "North Star", "on", "Office PC", "also", Collections.singletonList("Kitchen PC")), play.row(), "and says where it is");
        Said said = play.tap(STAR);
        equal(1, office.heard("load").size(), "it asks the first");
        equal(0, kitchen.heard("load").size(), "and nobody else");
        equal("phone", office.ask().get("kind"), "as a phone");
        equal(null, said.got, "no answer yet");
        play.gives(office);
        equal(ok(), said.got, "it is here");
        equal(office.ask().get("device"), play.held.get(STAR), "under the key that was asked for");
        equal(office.ask().get("id"), office.heard("load.taken").get(0).get("id"), "the device that gave it hears so");
        equal(1, play.rows().size(), "what is on this phone is offered no more");
        Said again = play.tap(STAR);
        again.failed("a company that is here is not asked for");
        equal(1, office.heard("load").size(), "not at all");
    }

    private static void aSecondTapJoinsTheFirst() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR, SHOP);
        Said first = play.tap(STAR), second = play.tap(STAR);
        equal(1, office.heard("load").size(), "one ask");
        play.gives(office);
        equal(ok(), first.got, "both hear it");
        equal(ok(), second.got, "both hear it");
    }

    private static void aLongLoadIsAskedForAgain() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        Said said = play.tap(STAR);
        play.works(office, 30 * SECOND);
        equal(Json.map("going", true), said.got, "the page never waits longer than it can");
        equal(30 * SECOND, play.row().get("adding"), "the row says since when, also to a page that was loaded again");
        Said next = play.follow(STAR);
        for (int i = 0; i < 12; i++) { play.later(15 * SECOND); play.waits(office); }
        equal(Json.map("going", true), next.got, "and so on");
        equal(1, office.heard("load").size(), "a device that still works at it is not asked twice");
        play.gives(office);
        equal(ok(), play.follow(STAR).got, "an end that nobody waited for is kept for the next look");
        play.follow(STAR).failed("once");
    }

    private static void aSilentDeviceAndTheNext() {
        Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
        Play play = new Play(office, kitchen);
        play.comes(office, STAR);
        play.comes(kitchen, STAR);
        play.tap(STAR);
        Map<?, ?> first = office.ask();
        play.waits(office);
        play.later(44 * SECOND);
        equal(0, kitchen.heard("load").size(), "a silence of 44 seconds is still work");
        play.later(2 * SECOND);
        equal(1, kitchen.heard("load").size(), "then the next one");
        check(!first.get("device").equals(kitchen.ask().get("device")) && !tie(first).get("ref").equals(tie(kitchen.ask()).get("ref")), "with another key: otherwise the company had this phone twice");
        equal(null, office.line, "and the line to the first is closed, so it can give nothing any more");
        play.comes(office, STAR);
        play.says(office, "loaded", Json.map("id", first.get("id"), "grant", "star", "holder", office.key));
        check(play.held.isEmpty(), "a late one from it is not taken");
        Said said = play.follow(STAR);
        play.gives(kitchen);
        equal(ok(), said.got, "the second gave it");
        equal(kitchen.ask().get("device"), play.held.get(STAR), "with its own key");
    }

    private static Map<?, ?> tie(Map<?, ?> ask) { return (Map<?, ?>) ask.get("tie"); }

    /** The phone slept and its line died without a word: what it says goes nowhere, and nothing tells it so. */
    private static void aLineThatDied() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        Said said = play.tap(STAR);
        Map<?, ?> first = office.ask();
        play.later(9 * SECOND);
        check(office.line != null, "a moment for the first word");
        play.later(2 * SECOND);
        equal(null, office.line, "a device says at once that it heard the ask: a line without that word is closed");
        equal(11 * SECOND, play.row().get("adding"), "and the tap goes on");
        play.later(2 * SECOND);
        play.comes(office, STAR);
        equal(2, office.heard("load").size(), "asked again on the new line, by itself");
        equal(first.get("device"), office.ask().get("device"), "with the same key, so that it is one device there");
        equal(null, said.got, "the person hears nothing of it");
        play.waits(office);
        play.gives(office);
        equal(ok(), said.got, "one tap, and it is here");
    }

    private static void aDeviceThatStaysSilent() {
        Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        play.tap(STAR);
        play.later(11 * SECOND);
        play.comes(office, STAR);
        play.later(44 * SECOND);
        check(office.line != null, "only the first word is due so soon, and only once in a tap");
        play.later(2 * SECOND);
        equal(null, office.line, "then its line is closed once more");
        play.comes(office, STAR);
        equal(3, office.heard("load").size(), "and it is asked on the next");
        for (int i = 0; i < 8; i++) { play.later(46 * SECOND); play.comes(office, STAR); }
        play.follow(STAR).failed("not for good: the tap ends");
        equal(null, play.row().get("adding"), "and the button is back");

        office = new Other("Office PC");
        play = new Play(office, kitchen);
        play.comes(office, STAR);
        play.comes(kitchen, STAR);
        play.tap(STAR);
        play.later(11 * SECOND);
        play.comes(office, STAR);
        equal(2, office.heard("load").size(), "also with another device: the first is asked again on its new line");
        equal(0, kitchen.heard("load").size(), "and nobody else yet");
        play.later(46 * SECOND);
        equal(1, kitchen.heard("load").size(), "then the next one is asked");
        play.comes(office, STAR);
        play.waits(kitchen);
        play.later(51 * SECOND);
        equal(3, office.heard("load").size(), "both were silent: it begins with the first again");
    }
    private static void aGrantAfterTheEnd() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        play.tap(STAR);
        play.works(office, 6 * MINUTE);
        play.later(19 * SECOND);
        Said said = play.follow(STAR);
        play.later(27 * SECOND);
        equal(Json.map("going", true), said.got, "still on its way for the page");
        play.follow(STAR).failed("a silence with no time left for another ask ends the tap");
        equal(null, play.row().get("adding"), "the button is back");
        play.gives(office);
        equal(office.ask().get("device"), play.held.get(STAR), "what comes after all is taken");
        equal(0, play.rows().size(), "and is offered no more");
        equal(1, office.heard("load.taken").size(), "the device hears it");
    }

    private static void aLineThatBreaks() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        Said said = play.tap(STAR);
        Map<?, ?> first = office.ask();
        play.goes(office);
        play.later(10 * SECOND);
        equal(null, said.got, "a broken line is not the end");
        equal(true, play.row().get("off"), "the row says that it is offline");
        play.comes(office, STAR);
        equal(2, office.heard("load").size(), "asked again on the new line");
        equal(first.get("device"), office.ask().get("device"), "with the same key, so that it is one device there");
        check(!first.get("n").equals(office.ask().get("n")) && !first.get("id").equals(office.ask().get("id")), "and as an ask of this line");
        play.says(office, "loaded", Json.map("id", first.get("id"), "grant", "star", "holder", office.key));
        equal(null, said.got, "an answer to the old line counts for nothing");
        play.gives(office);
        equal(ok(), said.got, "it is here");
    }

    private static void theAppWasKilled() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        play.tap(STAR);
        Map<?, ?> first = office.ask();

        office.line = null;
        Play next = new Play(new Time(play.time.at + MINUTE), play.phone, office);
        equal(MINUTE, next.row().get("adding"), "the row is there before any device is, and says that it is on its way");
        next.comes(office, STAR);
        equal(first.get("device"), office.ask().get("device"), "it goes on by itself, with the same key");
        equal(2, office.heard("load").size(), "one more ask");
        Said said = next.follow(STAR);
        next.gives(office);
        equal(ok(), said.got, "the page that came later hears it");

        play = new Play(office);
        play.comes(office, STAR);
        play.tap(STAR);
        office.line = null;
        office.heard.clear();
        next = new Play(new Time(play.time.at + LoadTap.TAP_MS), play.phone, office);
        next.comes(office, STAR);
        equal(null, next.row().get("adding"), "after seven minutes nobody waits for it any more");
        equal(0, office.heard("load").size(), "and nothing is asked without a new press");

        // Killed right after the first device was told, and another one that has it too is back first.
        office = new Other("Office PC");
        Other kitchen = new Other("Kitchen PC");
        play = new Play(office, kitchen);
        play.comes(office, STAR);
        play.comes(kitchen, STAR);
        play.tap(STAR);
        first = office.ask();
        office.line = kitchen.line = null;
        next = new Play(new Time(play.time.at + SECOND), play.phone, office, kitchen);
        next.comes(kitchen, STAR);
        next.later(MINUTE);
        equal(1, kitchen.heard("load").size(), "the second is asked once the first stays away");
        check(!first.get("device").equals(kitchen.ask().get("device")), "with another key: the first may have let this phone in already");
    }

    private static void sevenMinutesAtMost() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        play.tap(STAR);
        play.waits(office);
        for (long gone = 0; gone < LoadTap.TAP_MS; gone += 15 * SECOND) { equal(gone, play.row().get("adding"), "it is on its way"); play.later(15 * SECOND); play.waits(office); }
        equal(null, play.row().get("adding"), "a device that only ever says wait does not hold the button for good");
        play.follow(STAR).failed("and the page hears the end");

        play = new Play(office);
        play.comes(office, STAR);
        play.tap(STAR);
        office.line = null;
        office.heard.clear();
        Play next = new Play(new Time(play.time.at - MINUTE), play.phone, office);
        next.comes(office, STAR);
        equal(0, office.heard("load").size(), "a tap from a time that has not come yet is none: the clock of the phone was set back");
    }

    private static void aClearNo() {
        for (String reason : Arrays.asList("gone", "rights")) {
            Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
            Play play = new Play(office, kitchen);
            play.comes(office, STAR);
            play.comes(kitchen, STAR);
            Said said = play.tap(STAR);
            play.refuses(office, reason);
            equal(1, kitchen.heard("load").size(), reason + ": the next one at once");
            check(office.line != null, "and the line stays");
            play.refuses(kitchen, reason, "code", "other company");
            equal(Json.map("reason", reason, "on", "Kitchen PC"), said.got, reason + ": the last one's word, and no code of another company");
            play.tap(STAR);
            equal(2, office.heard("load").size(), "a new press begins anew");
        }
    }

    /** A company that was made a minute ago, or a PC that just started: it cannot give yet, and can in a moment. */
    private static void notYetIsAskedAgain() {
        for (String reason : Arrays.asList("late", "loading")) {
            Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
            Play play = new Play(office);
            play.comes(office, STAR);
            Said said = play.tap(STAR);
            Object key = office.ask().get("device");
            for (int i = 1; i < 4; i++) {
                play.refuses(office, reason);
                equal(null, said.got, reason + ": the person hears nothing of it");
                play.later(6 * SECOND);
                equal(i + 1, office.heard("load").size(), reason + ": it is asked again by itself");
                equal(key, office.ask().get("device"), reason + ": with the same key");
                check(office.line != null, reason + ": on the same line");
            }
            play.gives(office);
            equal(ok(), said.got, reason + ": one tap, and it is here");

            office = new Other("Office PC");
            play = new Play(office, kitchen);
            play.comes(office, STAR);
            play.comes(kitchen, STAR);
            play.tap(STAR);
            play.refuses(office, reason);
            equal(1, kitchen.heard("load").size(), reason + ": another one that has it is asked at once");
            play.refuses(kitchen, "gone"); if (office.line == null) play.comes(office, STAR);
            play.later(6 * SECOND);
            equal(2, office.heard("load").size(), reason + ": and the first again when that one has it no more");
            play.refuses(office, reason);
            play.later(6 * SECOND);
            equal(3, office.heard("load").size(), reason + ": and again");
            equal(1, kitchen.heard("load").size(), reason + ": but not the one that said it cannot");

            office = new Other("Office PC");
            play = new Play(office);
            play.comes(office, STAR);
            play.tap(STAR);
            for (int i = 0; i < 90 && play.row().get("adding") != null; i++) { play.refuses(office, reason); play.later(5 * SECOND); }
            equal(Json.map("reason", reason, "on", "Office PC"), play.follow(STAR).got, reason + ": not for good, and then its last word counts");
        }
    }
    private static void whoIsOutAndMayComeAgain() {
        for (String reason : Arrays.asList("removed", "below", "accept", "claim")) {
            Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
            Play play = new Play(office, kitchen);
            play.comes(office, STAR);
            play.comes(kitchen, STAR);
            Said said = play.tap(STAR);
            play.refuses(office, reason, "code", STAR, "at", 5, "above", "Laptop");
            equal(Json.map("reason", reason, "on", "Office PC", "code", STAR, "at", 5L, "above", "Laptop"), said.got, reason + ": the page has what it needs to ask");
            equal(0, kitchen.heard("load").size(), reason + ": no other device is asked behind its back");
            Object key = office.ask().get("device");
            play.tap(STAR);
            equal("removed".equals(reason), !key.equals(office.ask().get("device")), reason + ": only a key that was put out is given up");
        }
    }

    private static void busyIsAskedAgain() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        Said said = play.tap(STAR);
        play.refuses(office, "busy");
        equal(null, said.got, "it does something else for this phone just now");
        play.later(6 * SECOND);
        equal(2, office.heard("load").size(), "so it is asked again");
        play.gives(office);
        equal(ok(), said.got, "and gives");
    }

    private static void offline() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        play.goes(office);
        equal(true, play.row().get("off"), "the row stays while its device is offline");
        Said said = play.tap(STAR);
        play.later(15 * SECOND);
        equal(null, said.got, "a phone that just woke gives its lines a moment");
        play.comes(office, STAR);
        play.gives(office);
        equal(ok(), said.got, "it came back in time");

        office = new Other("Office PC");
        play = new Play(office);
        play.comes(office, STAR);
        play.goes(office);
        play.tap(STAR);
        play.later(60 * SECOND);
        play.comes(office, STAR);
        equal(1, office.heard("load").size(), "a minute without a line is not the end either");
        play.gives(office);
        equal(1, play.held.size(), "it is here");

        play = new Play(office);
        play.comes(office, STAR);
        play.goes(office);
        play.tap(STAR);
        play.later(100 * SECOND);
        play.follow(STAR).failed("nobody came");
        equal(null, play.row().get("adding"), "and the button is back");
    }

    private static void nothingThatCouldNotBeKept() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.noRoom = true;
        play.comes(office, STAR);
        Said said = play.tap(STAR);
        play.gives(office);
        said.failed("a company that could not be kept is not here");
        equal(0, office.heard("load.taken").size(), "and nobody is told that it is");
        equal(1, play.rows().size(), "it is offered again");
    }

    /** The app was killed, and every line with it. */
    private static Play killed(Play play) {
        for (Other one : play.others.values()) one.line = null;
        return new Play(new Time(play.time.at + SECOND), play.phone, play.others.values().toArray(new Other[0]));
    }

    /** The second is asked with a key the first never had, and the first can give nothing any more. */
    private static void anotherKey(Map<?, ?> first, Other office, Other kitchen, String when) {
        equal(1, kitchen.heard("load").size(), when + ": the next one is asked");
        check(!first.get("device").equals(kitchen.ask().get("device")) && !tie(first).get("ref").equals(tie(kitchen.ask()).get("ref")), when + ": with another key, the first may have let this phone in already");
        equal(null, office.line, when + ": and the line to the first is closed");
    }

    /** A no answers its own ask. One before it that no answer came to may have given this phone a place there. */
    private static void aNoAfterAnAskWithoutAnswer() {
        for (boolean killed : new boolean[] {false, true}) for (String reason : Arrays.asList("busy", "gone", "rights", "loading")) {
            String when = reason + (killed ? " after a kill" : " after a broken line");
            Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
            Play play = new Play(office, kitchen);
            play.comes(office, STAR);
            play.comes(kitchen, STAR);
            play.tap(STAR);
            Map<?, ?> first = office.ask();
            if (killed) play = killed(play); else play.goes(office);
            play.comes(office, STAR);
            if (killed) play.comes(kitchen, STAR);
            play.later(6 * SECOND);
            equal(2, office.heard("load").size(), when + ": the first is asked again");
            equal(first.get("device"), office.ask().get("device"), when + ": with the same key");
            play.refuses(office, reason);
            play.later(6 * SECOND);
            anotherKey(first, office, kitchen, when);
            Said said = play.follow(STAR);
            play.gives(kitchen);
            equal(ok(), said.got, when + ": and gives");
        }
    }

    private static void aNewPressAfterSevenMinutes() {
        for (boolean killed : new boolean[] {false, true}) {
            String when = "busy on a new press" + (killed ? " after a kill" : "");
            Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
            Play play = new Play(office, kitchen);
            play.comes(office, STAR);
            play.comes(kitchen, STAR);
            play.tap(STAR);
            Map<?, ?> first = office.ask();
            play.works(office, LoadTap.TAP_MS);
            if (killed) {
                play = killed(play);
                play.comes(office, STAR);
                play.comes(kitchen, STAR);
            }
            play.tap(STAR);
            equal(2, office.heard("load").size(), when + ": the first is asked again");
            play.refuses(office, "busy");
            play.later(6 * SECOND);
            anotherKey(first, office, kitchen, when);
            play.comes(office, STAR);
            play.says(office, "loaded", Json.map("id", first.get("id"), "grant", "star", "holder", office.key));
            check(play.held.isEmpty(), when + ": its late grant is not taken");
            play.gives(kitchen);
            equal(kitchen.ask().get("device"), play.held.get(STAR), when + ": the company is here with the second's key");
        }
    }

    /** Busy often only means that the device adds another company to this phone: closing its line would cut that off. */
    private static void aNoToEveryAsk() {
        for (boolean killed : new boolean[] {false, true}) {
            String when = "busy to every ask" + (killed ? ", also before a kill" : "");
            Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
            Play play = new Play(office, kitchen);
            play.comes(office, STAR);
            play.tap(STAR);
            Map<?, ?> first = office.ask();
            play.refuses(office, "busy");
            if (killed) { play = killed(play); play.comes(office, STAR); } else play.later(6 * SECOND);
            equal(2, office.heard("load").size(), when + ": asked again");
            play.comes(kitchen, STAR);
            play.refuses(office, "busy");
            equal(1, kitchen.heard("load").size(), when + ": the next one at once");
            check(office.line != null, when + ": and the line stays");
            equal(first.get("device"), kitchen.ask().get("device"), when + ": nobody has anything of this key");
        }

        Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
        Play play = new Play(office, kitchen);
        play.comes(office, STAR);
        play.tap(STAR);
        Map<?, ?> first = office.ask();
        play.refuses(office, "busy");
        play.later(6 * SECOND);
        play = killed(play);
        play.comes(office, STAR);
        play.comes(kitchen, STAR);
        equal(3, office.heard("load").size(), "one no, then an ask that the kill cut off, then a third");
        play.refuses(office, "busy");
        play.later(6 * SECOND);
        anotherKey(first, office, kitchen, "one of three asks without an answer");
        Other attic = new Other("Attic PC");
        play.others.put(attic.key, attic);
        play.comes(attic, STAR);
        play.refuses(kitchen, "busy");
        equal(kitchen.ask().get("device"), attic.ask().get("device"), "the second was asked once with its key and said no: the third gets that one");
        check(kitchen.line != null, "and the line to the second stays");

        office = new Other("Office PC");
        kitchen = new Other("Kitchen PC");
        play = new Play(office, kitchen);
        play.comes(office, STAR);
        play.comes(kitchen, STAR);
        office.full = true;
        play.tap(STAR);
        equal(0, office.heard("load").size(), "a line that takes nothing just now");
        office.full = false;
        play.later(6 * SECOND);
        equal(1, office.heard("load").size(), "is tried again");
        play.refuses(office, "gone");
        equal(office.ask().get("device"), kitchen.ask().get("device"), "an ask that never left needs no answer");
        check(office.line != null, "and the line stays");
    }

    private static void aTapFromAnOlderVersion() {
        Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
        Play play = new Play(office, kitchen);
        play.comes(office, STAR);
        play.tap(STAR);
        Map<?, ?> first = office.ask();
        Map<String, Object> book = Json.object(new String(play.phone.disk.files.get(LoadBook.FILE), StandardCharsets.UTF_8));
        ((Map<?, ?>) ((List<?>) book.get("taps")).get(0)).remove("unanswered");
        play.phone.disk.files.put(LoadBook.FILE, Crypto.utf8(Json.write(book)));
        play = killed(play);
        play.comes(office, STAR);
        play.comes(kitchen, STAR);
        equal(first.get("device"), office.ask().get("device"), "a tap kept without that word goes on, with its key");
        play.refuses(office, "gone");
        play.later(6 * SECOND);
        anotherKey(first, office, kitchen, "a tap kept without that word");
    }

    private static void theFirstWordOfALineHolds() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        Said said = play.tap(STAR);
        play.has(office, STAR, SHOP);
        equal(1, play.rows().size(), "another nonce on the same line counts for nothing");
        play.says(office, "companies", Json.map("n", office.ask().get("n"), "rows", Arrays.asList(Json.map("key", STAR, "name", "North Star", "state", "here"), Json.map("key", SHOP, "name", "Side Shop", "state", "here")), "loads", new ArrayList<>()));
        equal(2, play.rows().size(), "what comes with the first one does");
        equal(1, office.heard("load").size(), "one ask");
        play.gives(office);
        equal(ok(), said.got, "and the grant is taken");
    }

    private static void whoThePersonIs() {
        String face = "data:image/jpeg;base64,RkFDRQ==", digest = Crypto.hex(Crypto.sha256(Crypto.utf8(face)));
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office, STAR);
        equal(Collections.emptyList(), play.person, "an older Autark says nothing of the person");
        String n = Crypto.b64url(Crypto.random(16));
        office.line = new Object();
        play.companies.look();
        play.says(office, "companies", Json.map("n", n, "rows", new ArrayList<>(), "loads", new ArrayList<>(), "profile", Json.map("name", " Mia", "at", 5)));
        equal(Collections.emptyList(), play.person, "not in form");
        equal(0, play.rows().size(), "and the companies count all the same");
        play.says(office, "companies", Json.map("n", n, "rows", new ArrayList<>(), "loads", new ArrayList<>(), "profile", Json.map("name", "Mia", "at", 5, "digest", digest)));
        equal(Collections.singletonList("Mia 5 -"), play.person, "the name at once");
        equal(1, office.asked().size(), "one question");
        equal(Json.map("digests", Collections.singletonList(digest)), office.asked().get(0).get("b"), "for the person's picture");
        play.companies.hears(office.key, office.line, Json.map("t", "answer", "v", 1, "id", office.asked().get(0).get("id"), "b", Json.map(digest, face + "x")));
        equal(1, play.person.size(), "another picture than the one named is none");
        play.says(office, "companies", Json.map("n", n, "rows", new ArrayList<>(), "loads", new ArrayList<>(), "profile", Json.map("name", "Mia", "at", 5, "digest", digest)));
        play.companies.hears(office.key, office.line, Json.map("t", "answer", "v", 1, "id", office.asked().get(1).get("id"), "b", Json.map(digest, face)));
        equal("Mia 5 " + face, play.person.get(play.person.size() - 1), "and then the picture");
        play.says(office, "companies", Json.map("n", n, "rows", new ArrayList<>(), "loads", new ArrayList<>(), "profile", Json.map("name", "Mia B", "at", 6, "digest", digest)));
        equal("Mia B 6 " + face, play.person.get(play.person.size() - 1), "one that is here comes along");
        equal(2, office.asked().size(), "and is not asked for again");
    }

    private static void whoIsThere() {
        Other office = new Other("Office PC"), old = new Other("Attic PC");
        Play play = new Play(office, old);
        play.comes(office, STAR);
        old.line = new Object();
        play.companies.look();
        equal(Collections.emptyList(), play.companies.companies().get("older"), "nobody is old at once");
        play.later(9 * SECOND);
        equal(Collections.singletonList("Attic PC"), play.companies.companies().get("older"), "a device that says nothing of companies has an older Autark");
        equal(Collections.emptyList(), office.heard("companies").get(0).get("rows"), "this phone hands nothing over yet, and says so");
        equal(1, office.heard("companies").size(), "once per line");
        play.says(office, "companies", Json.map("n", "short", "rows", new ArrayList<>(), "loads", new ArrayList<>()));
        equal(1, play.rows().size(), "what is not in form changes nothing");
        play.others.remove(office.key);
        play.companies.look();
        equal(0, play.rows().size(), "a device that was removed takes its rows along");
        office.line = null;
        play.others.put(office.key, office);
        play.companies.look();
        equal(0, play.rows().size(), "and when it joins again it says anew what it has");
        play.others.remove(office.key);

        play.comes(old, SHOP);
        Said said = play.tap(SHOP);
        play.companies.end();
        said.failed("this phone left its My ID");
        check(!play.phone.disk.files.containsKey(LoadBook.FILE), "and keeps nothing of the others");
        equal(0, play.rows().size(), "nothing is offered");
    }

    private static void aNewCompanyOnThePc() {
        Other office = new Other("Office PC");
        Play play = new Play(office);
        play.comes(office);
        equal(Json.map("idle", true), play.making().got, "nothing is on its way");
        Said said = play.make(" North Star "), twice = play.make("North Star");
        equal(1, office.heard("create").size(), "pressed twice it is one ask");
        equal("North Star", office.heard("create").get(0).get("name"), "with the name");
        check(play.make("Side Shop").got instanceof String, "another one waits its turn");
        play.answers(office, Json.map("making", true), null);
        play.later(2 * SECOND);
        equal(2, office.heard("create").size(), "it asks how far it is");
        equal(Json.map("going", true, "name", "North Star"), play.making().got, "a page that was opened anew hears what is on its way");
        equal(office.heard("create").get(0), office.heard("create").get(1), "for the same one");
        play.answers(office, Json.map("key", STAR, "name", "North Star"), null);
        equal(0, office.heard("load").size(), "it is not offered yet");
        play.hasNow(office, STAR);
        equal(1, office.heard("load").size(), "then it is added to this phone");
        play.gives(office);
        equal(ok(), said.got, "it is here");
        equal(ok(), twice.got, "for both presses");
        Object first = office.heard("create").get(0).get("id");
        play.make("North Star");
        check(!first.equals(office.heard("create").get(2).get("id")), "a later press with the same name is a new company");
    }

    private static void aNewCompanyIsMadeOnce() {
        Other office = new Other("Office PC"), kitchen = new Other("Kitchen PC");
        Play play = new Play(office, kitchen);
        play.comes(office);
        play.make("North Star");
        Object id = office.heard("create").get(0).get("id");
        play.goes(office);
        play.comes(kitchen);
        play.later(20 * SECOND);
        equal(0, kitchen.heard("create").size(), "whoever was asked may have made it: nobody else is asked");

        office.line = null;
        kitchen.line = null;
        Play next = new Play(new Time(play.time.at + SECOND), play.phone, office, kitchen);
        next.comes(kitchen);
        next.comes(office);
        equal(0, kitchen.heard("create").size(), "nor after the app was killed");
        equal(id, office.heard("create").get(1).get("id"), "it goes on by itself, with the same wish");

        next.goes(office);
        next.later(8 * MINUTE);
        Said ended = next.making();
        check(ended.got instanceof String && ((String) ended.got).contains("Office PC"), "the end names the PC: " + ended.got);
        next.comes(office);
        next.make("North Star");
        equal(id, office.heard("create").get(2).get("id"), "a new press finds what was made");
        next.answers(office, Json.map("no", "gone"), null);
        check(!id.equals(office.heard("create").get(3).get("id")), "what was removed since is made anew");
    }

    private static void aNewCompanyAndWhoCannot() {
        Other tablet = new Other("Tablet"), old = new Other("Old PC"), office = new Other("Office PC"), stranger = new Other("Stranger");
        Play play = new Play(tablet, old, office);
        play.comes(tablet);
        play.comes(old);
        play.comes(office);
        stranger.line = new Object();
        Said said = play.make("North Star");
        play.answers(tablet, null, "unknown");
        play.answers(old, Json.map("no", "refused"), null);
        equal(1, office.heard("create").size(), "the next one is asked");
        Object ask = null;
        for (Map<?, ?> one : office.heard) if ("create".equals(one.get("t"))) ask = one.get("id");
        play.companies.hears(old.key, old.line, Json.map("t", "answer", "v", 1, "id", ask, "b", Json.map("key", SHOP, "name", "North Star")));
        play.companies.hears(stranger.key, stranger.line, Json.map("t", "answer", "v", 1, "id", ask, "b", Json.map("key", SHOP, "name", "North Star")));
        play.hasNow(office, SHOP);
        equal(0, office.heard("load").size(), "only who was asked can say which company it is");
        equal(0, stranger.heard.size(), "a device that is not in the list is asked nothing");
        play.answers(office, Json.map("no", "failed"), null);
        check(said.got instanceof String && ((String) said.got).contains("Office PC"), "a clear no ends it: " + said.got);

        play = new Play(tablet);
        play.comes(tablet);
        said = play.make("North Star");
        play.answers(tablet, null, "unknown");
        play.later(19 * SECOND);
        equal(null, said.got, "a PC may still come");
        play.later(5 * SECOND);
        equal(NewCompany.OLDER, play.making().got, "nobody can");
    }

    private static void aNewCompanyWithoutAPc() {
        Play play = new Play(new Other("Office PC"));
        play.companies.look();
        Said said = play.make("North Star");
        play.later(19 * SECOND);
        equal(null, said.got, "it may be about to come");
        play.later(5 * SECOND);
        equal(NewCompany.NOBODY, play.making().got, "then it says what to do");
        equal(Json.map("idle", true), play.making().got, "and that was the end");
    }
}
