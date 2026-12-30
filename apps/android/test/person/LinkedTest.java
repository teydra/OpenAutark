// A phone that is linked to the person's PC comes into the My ID of that PC by itself – and only then: an older PC, a PC without one yet, a
// company the PC does not know, a line that breaks, and a phone that has a My ID already. The desktop's half is runtime/person/linked.ts.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.person.PersonServiceTest.Home;
import com.teydralab.autark.android.person.PersonServiceTest.World;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class LinkedTest {
    private static final String ONE = "company-one", TWO = "company-two";

    public static void main(String[] args) {
        joins();
        waits();
        older();
        stranger();
        otherCompany();
        broken();
        already();
        System.out.println("a phone linked to the person's PC: ok");
    }

    /** The PC at the other end of the company's line, as linked.ts answers. */
    private static final class Pc implements MyIdService.Pc {
        final Phone desk = new Phone();
        final World world;
        final List<String> asked = new ArrayList<>();
        final List<String> companies = new ArrayList<>(Arrays.asList(ONE, TWO));
        /** The code it refuses everything with; "": it says nothing. */
        String refuses;
        /** How many answers to the word to join get lost after the phone was let in. */
        int loses;
        boolean soon;

        Pc(World world) { this.world = world; desk.speak(); }
        void begins() { desk.speaker.begin(false); }

        @Override public String name() { return "Tower"; }
        @Override public void call(String method, Map<String, Object> params, PageLink.Answer answer) {
            equal("myId.linked", method, "the method");
            // The real one runs on the link's own thread; here it must at least not answer inside the call.
            world.time.post(() -> says(params, answer));
        }
        private void says(Map<String, Object> params, PageLink.Answer answer) {
            asked.add((String) params.get("what"));
            if (refuses != null) { if (!refuses.isEmpty()) answer.error("No.", refuses); return; }
            Look look = desk.store.look();
            if (params.get("what").equals("look")) {
                Map<String, Object> is = Json.map("is", look.root == null ? "none" : "in", "name", "Tower");
                if (soon) is.put("soon", true);
                if (look.root != null) is.putAll(Json.map("root", look.root, "by", look.me, "companies", new ArrayList<>(companies)));
                answer.result(is);
                return;
            }
            equal(look.root, params.get("root"), "the My ID it asks to join");
            Speaker.LetIn in = desk.speaker.letIn((String) params.get("key"), (String) params.get("join"), (String) params.get("sig"));
            check(in.entry != null || in.why == Taking.NoRoom.KNOWN, "let in: " + in.why); // the same word again: the same list
            if (loses > 0) { loses--; answer.error("The line broke.", "PageLink.LOST"); return; }
            answer.result(Json.map("list", Phone.values(desk.store.look().list.entries), "card", new Notes.Card("Tower", "pc").map()));
        }
        int devices() { return desk.store.look().list.standing().in.size(); }
    }

    private static final class Pair {
        final World world = new World();
        final Pc pc = new Pc(world);
        final Home phone = world.home("Phone", new Phone());
        Pair() { phone.pc = pc; phone.mine = Arrays.asList(ONE, TWO); }
        /** The app starts, and its line comes up. */
        Pair up() { phone.start(); phone.service.linked(); world.later(3_000); return this; }
        Object from() { return phone.view().get("from"); }
        void joined() {
            equal("in", phone.is(), "the phone is in");
            equal(pc.desk.root(), phone.root(), "one My ID");
            equal(2, pc.devices(), "its devices");
            equal(null, from(), "nothing is waited for");
        }
        void stays(String why) {
            equal("ask", phone.is(), why);
            check(!pc.asked.contains("join"), why + ": it gave no word");
        }
    }

    private static void joins() {
        Pair both = new Pair();
        both.pc.begins();
        both.up().joined();
        both.world.later(2 * PersonServiceTest.MINUTE); // the look that was due already
        int asked = both.pc.asked.size();
        both.world.later(PersonServiceTest.HOUR);
        equal(asked, both.pc.asked.size(), "in: it asks no more by itself");
        both.joined();
    }

    /** The phone was updated first: it begins none of its own, says where its My ID comes from, and is in once the PC began. */
    private static void waits() {
        Pair both = new Pair();
        both.pc.soon = true;
        both.up().stays("the PC has none yet");
        equal(Json.map("name", "Tower"), both.from(), "where it comes from");
        both.pc.soon = false;
        both.world.later(PersonServiceTest.MINUTE);
        equal(Json.map("name", "Tower", "asks", true), both.from(), "a PC that begins none by itself: the question stands there, not here");
        both.pc.begins();
        both.world.later(2 * PersonServiceTest.MINUTE);
        both.joined();
    }

    /** The PC does not know the question: the link stays, nothing is asked again on the same line, and the new version is found at the next one. */
    private static void older() {
        Pair both = new Pair();
        both.pc.refuses = "not_found";
        both.up().stays("an older PC");
        equal(Json.map("name", "Tower"), both.from(), "the page names the PC to update");
        both.world.later(PersonServiceTest.HOUR);
        equal(1, both.pc.asked.size(), "asked once on this line");
        both.pc.refuses = null;
        both.pc.begins();
        both.phone.service.linked();
        both.world.later(3_000);
        both.joined();
    }

    private static void stranger() {
        Pair both = new Pair();
        both.pc.begins();
        both.pc.refuses = "forbidden";
        both.up().stays("somebody else's PC");
        equal(null, both.from(), "nothing comes from there");
    }

    /** A My ID opens all companies of its person: a PC that does not know every company of this phone gets no word by itself. */
    private static void otherCompany() {
        Pair both = new Pair();
        both.pc.begins();
        both.pc.companies.remove(TWO);
        both.up().stays("a company the PC does not know");
        equal(Json.map("name", "Tower", "there", true), both.from(), "the page asks for the number");
        both.phone.mine = null; // a company whose key this phone was never told
        both.phone.service.linked();
        both.world.later(3_000);
        both.stays("a company nobody can name");
    }

    /** The PC let the phone in, and its answer was lost, twice: the same word again gets the list, and the phone counts once. */
    private static void broken() {
        Pair both = new Pair();
        both.pc.begins();
        both.pc.loses = 2;
        both.up();
        both.world.later(10_000);
        both.joined();
        equal(3, java.util.Collections.frequency(both.pc.asked, "join"), "the word went three times");
    }

    /** Both have a My ID: nothing is joined, and the page says which device has the other one. */
    private static void already() {
        Pair both = new Pair();
        both.pc.begins();
        both.phone.start();
        both.phone.first(false).good();
        String root = both.phone.root();
        both.phone.service.linked();
        both.world.later(PersonServiceTest.MINUTE);
        equal(root, both.phone.root(), "it keeps its own");
        check(!both.pc.asked.contains("join"), "and asks for no other");
        equal("Tower", both.phone.view().get("twin"), "the page says so");
    }
}
