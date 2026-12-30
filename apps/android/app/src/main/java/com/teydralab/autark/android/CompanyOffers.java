// Owns: "Add to this phone" (CEO 23.12.2026) between the page and the link: the page's 'offers' is answered with OfferRows.rows,
// which also goes out by itself when it changed, and 'offerAdd' {key} adds one company with one tap: a company a PC offers
// through that PC (relay/Offers), one deleted from this phone ("again") or one whose PC wants an Accept (`ask`) as an ordinary
// pairing request the app starts itself (PairRun.run) – nothing is typed here, and OfferCode shows the code a person types on a
// device of that company. 'offerAdded' says how it ended; what was added is
// stored also with no screen open (unseen). Main thread; the link reports through MainActivity.offers.
// 23.12.2026: on a screen an agent works on (AgentScreen) nothing is offered or added: other companies do not show there.
// Never: adds without a tap, switches the company on screen, or gives the page a key's seed, a code or a goodbye.
package com.teydralab.autark.android;

import android.content.Context;
import android.util.Log;
import com.teydralab.autark.android.pair.DeviceMark;
import com.teydralab.autark.android.pair.PairRun;
import com.teydralab.autark.android.pair.PairScreens;
import com.teydralab.autark.android.relay.CodeCheck;
import com.teydralab.autark.android.relay.CodeWords;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Offers;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class CompanyOffers {
    static final String NOT_ADDED = "This company could not be added now. Try again in a moment.";
    /** A company deleted from this phone mostly takes it in again within this time, without a person. */
    private static final long QUIET_MS = 3_000;
    /** The requests of this app that run, whatever screen is open. */
    private static final OfferAsks ASKING = new OfferAsks();

    private final Context app;
    private final Companies companies;
    private final NativePort port;
    private final Supplier<PhoneConnection> link;
    /** The company list changed: the page hears it (and then changed()). */
    private final Runnable listed;
    private String sent;

    CompanyOffers(Context context, Companies companies, NativePort port, Supplier<PhoneConnection> link, Runnable listed) {
        this.app = context.getApplicationContext(); this.companies = companies; this.port = port; this.link = link; this.listed = listed;
    }

    /** With no screen open: what a tap still brings is stored, nobody hears it. */
    static CompanyOffers unseen(Context app) { return new CompanyOffers(app, CompanyLink.companies(app), null, () -> null, () -> {}); }

    /** A grant belongs to the link's owner even after a switch. Only the original link can still ask its person. */
    static Offers.Listener listener(Context app, PhoneConnection source, int slot) {
        return new Offers.Listener() {
            private void here(Consumer<CompanyOffers> step) {
                MainActivity.offers(app, shown -> {
                    if (shown.link.get() == source && shown.showing(slot)) step.accept(shown);
                });
            }

            @Override public void offered() { here(CompanyOffers::changed); }
            @Override public void added(String key, PhoneConnection.Paired paired) { MainActivity.offers(app, shown -> shown.store(key, Collections.emptyList(), paired, null, slot)); }
            @Override public void ask(String key, String code) { here(shown -> shown.ask(key, code)); }
            @Override public void off(String key, String on) { here(shown -> shown.say(key, "off", true, "on", on)); }
            @Override public void failed(String key) { Log.w("Autark", "the linked PC did not add a company"); here(shown -> shown.say(key, "error", NOT_ADDED)); }
        };
    }

    /** The company deleted last that can take this phone in again, for the first pairing level; null when there is none. */
    static PairScreens.Again last(Context context) {
        List<LeaveWishes.Wish> again = CompanyLink.wishes(context).again(MainActivity.selectedUser());
        if (again.isEmpty()) return null;
        LeaveWishes.Wish wish = again.get(0);
        return new PairScreens.Again(wish.paired, wish.at, OfferRows.nameOf(wish), wish.icon, wish.person);
    }

    /** The page asked for the list, at once and every 20 s while it shows: it gets what is known, and the PCs are asked again. One built
     *  anew (a rotation) also hears which requests still wait, after the rows they belong to. */
    void send() {
        sent = null;
        changed();
        int slot = MainActivity.selectedUser();
        if (!showing(slot)) return;
        ASKING.again(slot, this::asking);
        PhoneConnection now = link.get();
        if (now != null) now.lookForOffers();
    }

    /** The list goes to the page when it is not what the page has. */
    void changed() {
        String now = Json.write(rows());
        if (port == null || now.equals(sent)) return;
        try { if (port.send(new JSONObject().put("t", "offers").put("list", new JSONArray(now)))) sent = now; } catch (JSONException never) { /* our own JSON */ }
    }

    private boolean showing(int slot) {
        return companies.screen() == null && slot == MainActivity.selectedUser() && slot == companies.owner(companies.currentId());
    }

    private List<Object> rows() {
        int slot = MainActivity.selectedUser();
        if (!showing(slot)) return Collections.emptyList();
        PhoneConnection now = link.get();
        return OfferRows.rows(now == null ? Collections.emptyList() : now.offers(), companies, CompanyLink.wishes(app), slot);
    }

    /** The person's tap on "Add to this phone". */
    void add(String key) {
        for (Object item : rows()) {
            Map<?, ?> row = (Map<?, ?>) item;
            if (!key.equals(row.get("key"))) continue;
            if (row.get("again") == null) { link.get().addOffered(key); return; }
            for (LeaveWishes.Wish wish : CompanyLink.wishes(app).again(MainActivity.selectedUser())) if (key.equals(wish.paired.company.companyPub)) {
                request(key, wish.paired.relay, wish.paired.company.companyId, OfferRows.nameOf(wish), wish.person, wish);
                return;
            }
        }
        // The page's list was older than this phone's: the PC that offers it may be out of reach for a moment, and the tap waits for it.
        PhoneConnection now = link.get();
        if (now != null && showing(MainActivity.selectedUser()) && !HeldCompanies.keys(companies, CompanyLink.wishes(app)).contains(key)) now.addOffered(key);
        else say(key, "error", NOT_ADDED);
        send();
    }

    /** "Ask to join": a company of the person's other devices (My ID) that does not let this phone in by one tap. The ordinary request; `name`: as the page shows it. */
    void join(String key, String name, boolean shifted) {
        if (companies.screen() != null || !key.matches("[A-Za-z0-9_-]{43}")) { say(key, "error", NOT_ADDED); return; }
        request(key, ConnectionAddress.DEFAULT_RELAY, Crypto.companyId(key, shifted), name, HomePage.name(app, MainActivity.selectedUser()), null);
    }

    /** A device of the company has to accept first: the ordinary request, in the name of the person on screen. */
    private void ask(String key, String code) {
        String name = null;
        for (Object item : rows()) if (key.equals(((Map<?, ?>) item).get("key"))) name = (String) ((Map<?, ?>) item).get("name");
        request(key, ConnectionAddress.DEFAULT_RELAY, code, name, OfferRows.person(companies, companies.currentId()), null);
    }

    private void request(String key, String relay, String code, String name, String known, LeaveWishes.Wish deleted) {
        int slot = MainActivity.selectedUser();
        if (!ASKING.begin(key, slot)) return;
        code = key + "#" + code; // PairTarget: only a device of this very company is asked
        String person = OfferRows.joins(companies, slot, known);
        PhoneConnection.Pairing running = new PhoneConnection.Pairing();
        running.have = HeldCompanies.keys(companies, CompanyLink.wishes(app));
        running.mark = DeviceMark.of(app);
        if (person != null) running.whoJoins = () -> running.choose(person, false);
        if (deleted != null) running.comesBack(deleted.paired, deleted.at);
        PairRun.run(relay, code, name, running, new PhoneConnection.Codes() {
            @Override public void code(String digits, String pcName, String joining) { stands(CodeWords.same(joining), digits); }
            @Override public void type(String digits, String pcName, String joining) { stands(deleted != null ? CodeWords.again(name) : CodeWords.offer(name, pcName), digits); }

            // No device was reached by the company's key, so any device of it is asked, as after a typed ID.
            private volatile String four;
            @Override public void digits(String digits) { four = digits; stands(CodeWords.TYPE_THESE + ". " + CodeWords.WHERE, digits, 0); }
            @Override public void older(String eight) { if (four != null) stands(CodeWords.TYPE_THESE + ". " + (eight == null ? CodeWords.WHERE : CodeWords.older(eight)), four, 0); }
            @Override public void right(boolean scanned) { four = null; stands(CodeWords.RIGHT + ". " + CodeWords.ACCEPT, "", 0); }
            @Override public void check(CodeCheck check) { /* one of the oldest devices shows a code, and this dialog has no field for it: the digits serve the others */ }

            private void stands(String text, String digits) { stands(text, digits, deleted != null ? QUIET_MS : 0); }

            private void stands(String text, String digits, long quietMs) {
                MainActivity.offers(app, (shown) -> {
                    if (!ASKING.waits(key, slot)) return; // it ended meanwhile
                    if (shown.showing(slot)) shown.asking(key);
                    OfferCode.show(key, slot, text, digits, quietMs, running::cancel);
                });
            }
        }, (paired, why) -> MainActivity.offers(app, (shown) -> {
            ASKING.end(key);
            OfferCode.ended(key);
            running.stored(shown.store(key, running.companies, paired, running.cancelled() ? "Cancelled." : why, slot));
        }));
    }

    private void asking(String key) { say(key, "asking", true); }

    /** Whether it is kept here now. */
    private boolean store(String key, List<PhoneConnection.Paired> extras, PhoneConnection.Paired paired, String why, int slot) {
        String id = paired == null ? null : keep(key, extras, paired, slot);
        if (!showing(slot)) return id != null;
        if (id == null) { say(key, "error", why == null ? NOT_ADDED : why); return false; }
        say(key, "ok", true, "id", id);
        listed.run();
        return true;
    }

    private String keep(String key, List<PhoneConnection.Paired> extras, PhoneConnection.Paired paired, int slot) {
        String id = OfferRows.add(companies, key, extras, paired, slot);
        if (id == null) { Log.w("Autark", "an added company was not kept: its pairing does not fit"); return null; }
        CompanyLink.removedMark(app).clear(id);
        LeaveJob.tell(app); // a wish this withdrew leaves no job behind
        return id;
    }

    /** One that another of the person's devices gave (LoadedCompanies). Any thread; My ID's own answer tells the page. */
    static void loaded(Context app, int slot, String key, PhoneConnection.Paired paired, Consumer<String> stored) {
        MainActivity.offers(app, (shown) -> {
            String id = null;
            try { id = shown.keep(key, Collections.emptyList(), paired, slot); }
            catch (RuntimeException refused) { Log.w("Autark", "a loaded company was not stored: " + refused.getClass().getName()); }
            stored.accept(id);
            if (id != null && shown.showing(slot)) shown.listed.run();
        });
    }

    private void say(String key, Object... rest) {
        if (port == null) return;
        Map<String, Object> message = Json.map(rest);
        message.put("t", "offerAdded");
        message.put("key", key);
        port.send(new JSONObject(message));
    }
}
