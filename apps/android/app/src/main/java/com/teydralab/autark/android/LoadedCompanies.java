// Owns: what My ID may know of this phone's companies, in plain values: how many there are, the public keys of the held ones,
// and the way into the list for one that another of the person's devices gave (person/TheirCompanies). It is stored as a company a
// PC gave ("Add to this phone", CompanyOffers), also with no screen open; the company on screen stays there. Beside it the way to the person of
// this phone (HomePage) for the name and the picture that such a device tells, and to the notices of their friends (FriendNotice).
// Any thread; the list itself is changed on the main one.
// Never: asks a device, decides whether a company may come, or gives My ID a name, a PC or a seed.
package com.teydralab.autark.android;

import android.content.Context;
import com.teydralab.autark.android.person.MyIdService;
import com.teydralab.autark.android.person.Profile;
import com.teydralab.autark.android.person.Start;
import com.teydralab.autark.android.relay.Offers;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.Collection;
import java.util.function.Consumer;

final class LoadedCompanies implements Start.Shelf {
    @Override public int currentUser(Context app) {
        Companies rows = CompanyLink.companies(app);
        return rows.owner(rows.currentId());
    }

    @Override public int count(Context app, int slot) { return CompanyLink.companies(app).countFor(slot); }

    // Collision checks stay phone-wide: a second user cannot take over a held pairing.

    @Override public Collection<String> held(Context app) { return HeldCompanies.keys(CompanyLink.companies(app), CompanyLink.wishes(app)); }

    @Override public MyIdService.Pc pc(Context app, int slot) { return CompanyLink.pc(slot); }

    @Override public Collection<String> mine(Context app, int slot) { return CompanyLink.companies(app).keysFor(slot); }

    /** The grant must be for exactly the company and the key that were asked for, and for this phone's place there. */
    @Override public void store(Context app, int slot, Object grant, String company, byte[] seed, String ref, Consumer<String> stored) {
        PhoneConnection.Paired paired = Offers.paired(grant, company, seed);
        if (paired == null || !paired.deviceId.equals(ref)) { stored.accept(null); return; }
        CompanyOffers.loaded(app, slot, company, paired, stored);
    }

    @Override public boolean person(Context app, Profile said, String picture, int slot) { return HomeRule.on() && HomePage.adopt(app, said, picture, slot, slot == 0 && count(app, slot) > 0); }

    @Override public String name(Context app, int slot) { return HomePage.name(app, slot); }

    @Override public void friends(Context app, int slot, boolean some) { FriendNotice.has(app, slot, some); }

    @Override public void friendNotice(Context app, String kind, String friend, String name, String text) { FriendNotice.at(app, kind, friend, name, text); }
}
