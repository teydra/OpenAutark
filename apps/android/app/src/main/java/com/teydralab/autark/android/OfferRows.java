// Owns: what the page's folded field "Companies" lists on this phone (CEO 23.12.2026) and how a company comes and goes with
// it: rows() – what the connected PCs offer (relay/Offers), then the companies "Delete from this phone" took away and that can
// take it in again (`again`), never one that is here or being left on all devices; add() – a tap's pairing joins the list and
// the company on screen stays; keep() – the signed goodbye of a delete, with the name and pictures the row had.
// Never: depends on Android, connects, or puts a key, a code or a goodbye into a row.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Offers;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class OfferRows {
    private OfferRows() {}

    /** [{key, name, icon?, on?, off?, ask?, again?}]; `key` is the company's public key. */
    static List<Object> rows(List<Offers.Offer> offers, Companies companies, LeaveWishes wishes) {
        List<Object> out = new ArrayList<>();
        Set<String> seen = new HashSet<>(HeldCompanies.keys(companies, wishes));
        for (Offers.Offer offer : offers) {
            if (!seen.add(offer.key)) continue;
            Map<String, Object> row = row(offer.key, offer.name, offer.icon);
            if (!offer.on.isEmpty()) row.put("on", offer.on);
            if (offer.off) row.put("off", true);
            if (offer.ask) row.put("ask", true);
            out.add(row);
        }
        for (LeaveWishes.Wish wish : wishes.again()) {
            if (!seen.add(wish.paired.company.companyPub)) continue; // a PC offers it: that way needs no meeting server
            Map<String, Object> row = row(wish.paired.company.companyPub, nameOf(wish), wish.icon);
            row.put("again", true);
            out.add(row);
        }
        return out;
    }

    private static Map<String, Object> row(String key, String name, String icon) {
        Map<String, Object> row = Json.map("key", key, "name", name);
        if (icon != null) row.put("icon", icon);
        return row;
    }

    /** What a deleted company is called when it is offered again. */
    static String nameOf(LeaveWishes.Wish wish) {
        if (wish.name != null && !wish.name.isEmpty()) return wish.name;
        String own = wish.paired.company == null ? null : wish.paired.company.companyName;
        return own == null || own.isEmpty() ? "Company" : own;
    }

    /** The company `key` joins the list behind the one on screen; returns its id. Null, and nothing changes: the pairing is
     *  another company's, or one of its PCs stands in the row of another company or of one whose key is not known. */
    static String add(Companies companies, String key, List<PhoneConnection.Paired> extras, PhoneConnection.Paired paired) {
        return add(companies, key, extras, paired, companies.owner(companies.currentId()));
    }

    static String add(Companies companies, String key, List<PhoneConnection.Paired> extras, PhoneConnection.Paired paired, int user) {
        if (paired.company == null || !paired.company.companyPub.equals(key) || !companies.accepts(paired, user)) return null;
        String shown = companies.chosen();
        List<PhoneConnection.Paired> here = new ArrayList<>(companies.behind().values());
        if (companies.current() != null) here.add(companies.current());
        for (PhoneConnection.Paired kept : here) if ((kept.company == null || !kept.company.companyPub.equals(key)) && shares(kept, paired)) return null;
        for (PhoneConnection.Paired extra : extras) companies.add(extra, true, user);
        String id = companies.add(paired, false, user);
        if (shown != null) companies.choose(shown);
        return id;
    }

    private static boolean shares(PhoneConnection.Paired a, PhoneConnection.Paired b) {
        for (PhoneConnection.Pc one : a.pcs) for (PhoneConnection.Pc other : b.pcs) if (one.fingerprint.equals(other.fingerprint)) return true;
        return false;
    }

    /** "Delete from this phone": its goodbye is on the disk (LeaveWishes.keepAlone); false: it could not be written, so nothing may go. */
    static boolean keep(Companies companies, LeaveWishes wishes, String id, long now) {
        PhoneConnection.Paired paired = id.equals(companies.currentId()) ? companies.current() : companies.behind().get(id);
        return wishes.keepAlone(id, paired, now, companies.nameOf(id), Json.str(card(companies, id), "logo"), person(companies, id));
    }

    /** The person's name in company `id`: as its page says it, else as the pairing does; null when neither knows. */
    static String person(Companies companies, String id) {
        String card = Json.str(card(companies, id), "person");
        if (card != null && !card.trim().isEmpty()) return card;
        PhoneConnection.Paired paired = id == null ? null : id.equals(companies.currentId()) ? companies.current() : companies.behind().get(id);
        Object user = paired == null || paired.company == null ? null : paired.company.row.get("user"), name = user instanceof Map ? ((Map<?, ?>) user).get("name") : null;
        return name instanceof String && !((String) name).trim().isEmpty() ? (String) name : null;
    }

    /** Who joins when the app asks by itself: `known`, else a name this phone has in any company – a PC accepts nobody without one. */
    static String joins(Companies companies, String known) {
        List<String> users = companies.users();
        return known != null && !known.isEmpty() ? known : users.isEmpty() ? null : users.get(0);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> card(Companies companies, String id) {
        for (Object row : (List<?>) Json.parse(companies.listJson(null))) if (((Map<?, ?>) row).get("id").equals(id)) return (Map<String, Object>) row;
        return Json.map();
    }
}
