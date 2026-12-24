// Owns: which companies of this phone let it go (2.1.199, host test RemovedMarkTest): a PC of the company said {t:'removed',
// gone:true}. The page then says so and offers adding the phone again, also after a restart, until a PC serves the phone once
// more or it is paired anew. Kept with the device id the phone had there, because the word of an ended link may come late:
// it must never count for a phone that was paired again meanwhile.
// Never: removes the company or anything it keeps here (that is the person's Forget), or decides that a phone was removed.
package com.teydralab.autark.android;

final class RemovedMark {
    private static final String KEY = "removed.";
    private final Companies.Store store;

    RemovedMark(Companies.Store store) { this.store = store; }

    /** `company` let the phone go that is `deviceId` there. */
    void set(String company, String deviceId) { if (company != null && deviceId != null && !deviceId.isEmpty()) store.put(KEY + company, deviceId); }

    /** True while that holds for the device this phone is in `company` now. */
    boolean on(String company, String deviceId) { return company != null && deviceId != null && deviceId.equals(store.get(KEY + company)); }

    /** A PC of `company` serves the phone, or it was paired anew or forgotten. */
    void clear(String company) { if (company != null && store.get(KEY + company) != null) store.put(KEY + company, null); }
}
