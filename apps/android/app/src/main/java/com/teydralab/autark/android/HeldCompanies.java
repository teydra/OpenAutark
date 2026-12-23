// Owns: which companies a pairing says this phone holds (task 2.1.163, shared/company/about.ts `have`): those whose extra
// grant Companies.add would drop – the ones on the list and the ones the person is leaving (LeaveWishes). A company only
// forgotten here is not among them: pairing again is how it comes back. (Companies.known answers another question: which
// companies must not come in later by themselves.)
// Never: depends on Android, writes, or names a company whose key this phone does not know (a pairing from before P5).
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.ArrayList;
import java.util.List;

final class HeldCompanies {
    private HeldCompanies() {}

    /** The held companies' public keys, each once; empty when this phone knows none. */
    static List<String> keys(Companies companies, LeaveWishes wishes) {
        List<String> out = new ArrayList<>();
        name(out, companies.current());
        for (PhoneConnection.Paired kept : companies.behind().values()) name(out, kept);
        for (LeaveWishes.Wish wish : wishes.all()) name(out, wish.paired);
        return out;
    }

    private static void name(List<String> out, PhoneConnection.Paired kept) {
        if (kept != null && kept.company != null && !out.contains(kept.company.companyPub)) out.add(kept.company.companyPub);
    }
}
