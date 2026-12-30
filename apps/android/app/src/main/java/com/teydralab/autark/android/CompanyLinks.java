// Owns: which links run in this app process, one per company on this phone (30.12.2026: as on a PC, every company is reachable
// at any time, whichever one is open), and which of them is the one on screen. Until then the app kept one link, and a company
// that was not open found this phone offline. Showing another company moves the pointer only; a link goes when its company goes
// (take). The order is the order they came in: of several with one device key the first one registers at the meeting server, and
// the others use its link (first).
// Pure Java, any thread. Never: opens or stops a link (CompanyLink), or decides which company may have one (LinkRule).
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

final class CompanyLinks<L> {
    private final Map<String, L> links = new LinkedHashMap<>();
    private String shown;

    /** The link of `company`, or null. */
    synchronized L of(String company) { return company == null ? null : links.get(company); }

    /** `link` is the company's from now on; the one it had (paired again) comes back and is the caller's to stop. */
    synchronized L put(String company, L link) { return links.put(company, link); }

    /** The company's page is on screen, or nobody's (null, or a company without a link). The link shown before stays. */
    synchronized void show(String company) { shown = links.containsKey(company) ? company : null; }

    /** The link of the company on screen, or null. */
    synchronized L shown() { return shown == null ? null : links.get(shown); }

    /** Exactly this company's link goes, and it is the caller's to stop; null when it had none. */
    synchronized L take(String company) {
        if (company != null && company.equals(shown)) shown = null;
        return company == null ? null : links.remove(company);
    }

    /** All of them, the oldest first (a copy). */
    synchronized List<L> all() { return new ArrayList<>(links.values()); }

    /** The oldest link that `fits`, or null. */
    L first(Predicate<L> fits) {
        for (L link : all()) if (fits.test(link)) return link;
        return null;
    }
}
