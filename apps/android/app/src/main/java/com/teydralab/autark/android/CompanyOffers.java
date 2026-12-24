// Owns: "Add to this phone" (CEO 23.12.2026) between the page and the link: the page's 'offers' is answered with OfferRows.rows,
// which also goes out by itself when it changed, and 'offerAdd' {key} adds one company with one tap: a company a PC offers
// through that PC (relay/Offers), one deleted from this phone ("again") or one whose PC wants an Accept (`ask`) as an ordinary
// pairing request the app starts itself (PairRun.run) – nothing is typed. 'offerAdded' says how it ended; what was added is
// stored also with no screen open (unseen). Main thread; the link reports through MainActivity.offers.
// 23.12.2026: on a screen an agent works on (AgentScreen) nothing is offered or added: other companies do not show there.
// Never: adds without a tap, switches the company on screen, or gives the page a key's seed, a code or a goodbye.
package com.teydralab.autark.android;

import android.content.Context;
import com.teydralab.autark.android.pair.DeviceMark;
import com.teydralab.autark.android.pair.PairRun;
import com.teydralab.autark.android.pair.PairScreens;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Offers;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class CompanyOffers {
    static final String NOT_ADDED = "This company could not be added now. Try again in a moment.";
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

    /** What a link's PCs offer and how a tap on it ended (any thread). */
    static Offers.Listener listener(Context app) {
        return new Offers.Listener() {
            @Override public void offered() { MainActivity.offers(app, CompanyOffers::changed); }
            @Override public void added(String key, PhoneConnection.Paired paired) { MainActivity.offers(app, (shown) -> shown.store(key, Collections.emptyList(), paired, null)); }
            @Override public void ask(String key, String code) { MainActivity.offers(app, (shown) -> shown.ask(key, code)); }
            @Override public void off(String key, String on) { MainActivity.offers(app, (shown) -> shown.say(key, "off", true, "on", on)); }
            @Override public void failed(String key) { MainActivity.offers(app, (shown) -> shown.say(key, "error", NOT_ADDED)); }
        };
    }

    /** The company deleted last that can take this phone in again, for the first pairing level; null when there is none. */
    static PairScreens.Again last(Context context) {
        List<LeaveWishes.Wish> again = CompanyLink.wishes(context).again();
        if (again.isEmpty()) return null;
        LeaveWishes.Wish wish = again.get(0);
        return new PairScreens.Again(wish.paired, wish.at, OfferRows.nameOf(wish), wish.icon, wish.person);
    }

    /** The page asked for the list: one built anew (a rotation) also gets the digits of what still runs, after the rows they belong to. */
    void send() { sent = null; changed(); ASKING.again(this::asking); }

    /** The list goes to the page when it is not what the page has. */
    void changed() {
        String now = Json.write(rows());
        if (port == null || now.equals(sent)) return;
        try { if (port.send(new JSONObject().put("t", "offers").put("list", new JSONArray(now)))) sent = now; } catch (JSONException never) { /* our own JSON */ }
    }

    private List<Object> rows() {
        if (companies.screen() != null) return Collections.emptyList();
        PhoneConnection now = link.get();
        return OfferRows.rows(now == null ? Collections.emptyList() : now.offers(), companies, CompanyLink.wishes(app));
    }

    /** The person's tap on "Add to this phone". */
    void add(String key) {
        for (Object item : rows()) {
            Map<?, ?> row = (Map<?, ?>) item;
            if (!key.equals(row.get("key"))) continue;
            if (row.get("again") == null) { link.get().addOffered(key); return; }
            for (LeaveWishes.Wish wish : CompanyLink.wishes(app).again()) if (key.equals(wish.paired.company.companyPub)) {
                request(key, wish.paired.relay, Crypto.companyId(key), OfferRows.nameOf(wish), wish.person, wish);
                return;
            }
        }
        say(key, "error", NOT_ADDED); // the page's list was older than this phone's
        send();
    }

    /** A device of the company has to accept first: the ordinary request, in the name of the person on screen. */
    private void ask(String key, String code) {
        String name = null;
        for (Object item : rows()) if (key.equals(((Map<?, ?>) item).get("key"))) name = (String) ((Map<?, ?>) item).get("name");
        request(key, ConnectionAddress.DEFAULT_RELAY, code, name, OfferRows.person(companies, companies.currentId()), null);
    }

    private void request(String key, String relay, String code, String name, String known, LeaveWishes.Wish deleted) {
        if (!ASKING.begin(key)) return;
        String person = OfferRows.joins(companies, known);
        PhoneConnection.Pairing running = new PhoneConnection.Pairing();
        running.have = HeldCompanies.keys(companies, CompanyLink.wishes(app));
        running.mark = DeviceMark.of(app);
        if (person != null) running.whoJoins = () -> running.choose(person, false);
        if (deleted != null) running.comesBack(deleted.paired, deleted.at);
        PairRun.run(relay, code, name, running, (digits, pcName, joining) -> MainActivity.offers(app, (shown) -> { if (ASKING.digits(key, digits)) shown.asking(key, digits); }),
                (paired, why) -> MainActivity.offers(app, (shown) -> { ASKING.end(key); shown.store(key, running.companies, paired, why); }));
    }

    private void asking(String key, String digits) { say(key, "asking", true, "digits", digits); }

    private void store(String key, List<PhoneConnection.Paired> extras, PhoneConnection.Paired paired, String why) {
        String id = paired == null ? null : OfferRows.add(companies, key, extras, paired);
        if (id == null) { say(key, "error", why == null ? NOT_ADDED : why); return; }
        CompanyLink.removedMark(app).clear(id);
        LeaveJob.tell(app); // a wish this withdrew leaves no job behind
        say(key, "ok", true, "id", id);
        listed.run();
    }

    private void say(String key, Object... rest) {
        if (port == null) return;
        Map<String, Object> message = Json.map(rest);
        message.put("t", "offerAdded");
        message.put("key", key);
        port.send(new JSONObject(message));
    }
}
