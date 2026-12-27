// Owns: where My ID gets its chance from, so that a test can choose it. In the app it is Crypto::random.
package com.teydralab.autark.android.person;

public interface Chance {
    byte[] bytes(int length);
}
