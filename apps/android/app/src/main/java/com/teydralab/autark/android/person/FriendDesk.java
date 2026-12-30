// Owns: the friends as the page has them, while this phone speaks in a My ID (29.12.2026): each call of the People screen with its answer
// (`Friends`, `FriendChat` … of the desktop's shared/model/friends.ts), what the page hears by itself, and what a notice says while no page
// is seen. One of these for each time this phone begins to speak.
// Never: a rule about a friend's message (Friends), how two people find each other (FriendMeet), Android. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import java.io.UncheckedIOException;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class FriendDesk implements Friends.Around, FriendMeet.Host {
    /** What a notice is about. */
    static final String LINE = "line", CALL = "call", ASK = "ask";

    interface Host {
        /** What this person is called; null: nobody said. */
        String name();
        List<String> places();
        JoinFinds.Around near(String number);
        /** The page hears this as it is. */
        void says(Map<String, Object> event);
        /** `kind` LINE or CALL with the friend, or ASK. `text` null: take the notice away. */
        void notice(String kind, String friend, String name, String text);
    }

    /** What FriendDesk needs of this phone's place in the My ID. */
    static final class Me {
        final Supplier<DeviceList> own;
        final Speaker speaker;
        final String root, key, number;
        Me(Supplier<DeviceList> own, Speaker speaker, String root, String key) {
            this.own = own;
            this.speaker = speaker;
            this.root = root;
            this.key = key;
            this.number = PersonProof.numberOf(PersonProof.longOf(root));
        }
    }

    final Friends friends;
    final FriendMeet meet;
    private final Me me;
    private final Timers timers;
    private final Host host;
    private boolean news, closed;
    /** The call whose notice rings. */
    private Object ringing;

    /** It throws UncheckedIOException when the friends cannot be read now. */
    FriendDesk(Parts parts, Me me, Joining.Ways ways, LongSupplier clock, Host host) {
        this.me = me;
        this.timers = ways.timers;
        this.host = host;
        friends = new Friends(parts.friends, me.own, me.key, clock, this);
        meet = new FriendMeet(friends, me.own, me.speaker, me.root, me.key, me.number, ways.doors, parts.tries, clock, timers, this);
    }

    /** The own list is another one. */
    void listed() { if (!closed) friends.listed(); }

    void close() {
        if (closed) return;
        meet.stop();
        rang(null, null, null);
        closed = true;
        friends.close();
    }

    /** `Friends` of a phone that is in no My ID. */
    static Map<String, Object> nobody() { return Json.map("is", "no", "friends", Collections.emptyList()); }

    private Map<String, Object> state() {
        Map<String, Object> state = Json.map("is", "in", "number", me.number, "friends", friends.all());
        state.putAll(meet.state());
        return state;
    }

    /** One call of the screen; `params` have the kinds PersonPage lets through. */
    void call(String name, Map<String, Object> params, MyIdService.Answer answer) {
        try { run(name, params, Json.str(params, "id"), answer); }
        catch (PersonError no) { answer.no(no); }
        catch (UncheckedIOException full) { answer.no(new PersonError("unavailable", "This phone could not write to its storage. Try again.")); }
    }

    private void run(String name, Map<String, Object> params, String id, MyIdService.Answer answer) {
        switch (name) {
            case "friends": {
                answer.is(state());
                Map<String, Object> ring = friends.ringing();
                if (ring != null) says("myId.friendCall", ring); // a page that opened since then has not heard it
                return;
            }
            case "friendAdd": meet.add(Json.str(params, "number"), Json.str(params, "url")); break;
            case "friendStop": meet.end(); break;
            case "friendNo": meet.decline(); break;
            case "friendTap": meet.tap(id, Boolean.TRUE.equals(params.get("yes"))); break;
            case "friendRemove":
                friends.remove(id);
                host.notice(LINE, id, null, null);
                break;
            case "friendEnter": {
                String digits = params.get("digits").toString().trim();
                if (!digits.matches("[0-9]{4}")) throw new PersonError("bad_request", "Type the four digits your friend sees.");
                meet.enter(digits, answer::is);
                return;
            }
            case "friendCode": answer.is(meet.code()); return;
            case "friendCodeOff": meet.codeClosed(); answer.is(Json.map()); return;
            case "friendChat": answer.is(there(friends.chat(id, Json.str(params, "before")))); return;
            case "friendSend": answer.is(there(friends.send(id, Json.str(params, "line"), Json.str(params, "text")))); return;
            case "friendRead":
                friends.read(id);
                host.notice(LINE, id, null, null);
                answer.is(Json.map());
                return;
            case "friendCall":
                if (!friends.call(id, params, Json.str(params, "to"))) there(null);
                if (friends.ringing() == null) rang(null, null, null);
                answer.is(Json.map());
                return;
            default: throw new PersonError("bad_request", "There is no such call.");
        }
        answer.is(state());
    }

    private static Map<String, Object> there(Map<String, Object> found) {
        if (found == null) throw new PersonError("not_found", "This friend is not in your list any more.");
        return found;
    }

    private void says(String event, Map<String, Object> with) {
        Map<String, Object> said = Json.map("t", event);
        said.putAll(with);
        host.says(said);
    }

    // ------------------------------------------------------------------ what happens by itself

    /** Many changes at once are one for the page. */
    @Override public void changed() {
        if (news || closed) return;
        news = true;
        timers.set(() -> {
            news = false;
            if (!closed) host.says(Json.map("t", "myId.friends", "state", state()));
        }, 0);
    }

    @Override public void lines(String friend, FriendBook.Said came) {
        says("myId.friendLine", Json.map("id", friend));
        changed();
        if (came != null) host.notice(LINE, friend, friends.nameOf(friend), came.text);
    }

    @Override public void called(Map<String, Object> call) {
        says("myId.friendCall", call);
        Object step = call.get("do");
        if (step.equals("ring")) rang(call.get("call"), (String) call.get("id"), (String) call.get("name"));
        else if (step.equals("end") && call.get("call").equals(ringing)) rang(null, null, null);
    }

    /** `call` null: it rings no more. */
    private void rang(Object call, String friend, String name) {
        if (call == null && ringing == null) return;
        ringing = call;
        host.notice(CALL, friend, name, call == null ? null : "");
        if (call != null) timers.set(() -> { if (call.equals(ringing)) rang(null, null, null); }, Friends.RING_MS);
    }

    @Override public String name() { return host.name(); }
    @Override public List<String> places() { return host.places(); }
    @Override public JoinFinds.Around near(String number) { return host.near(number); }
    @Override public void ring(boolean on) { host.notice(ASK, null, null, on ? "" : null); }
}
