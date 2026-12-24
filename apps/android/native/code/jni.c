// Owns: the one way from Java (code/CodeGate) to gate.c. Never: a decision of its own, or a second function.
#include <jni.h>
#include <stddef.h>
#include "gate.h"

JNIEXPORT jstring JNICALL Java_com_teydralab_autark_android_code_CodeGate_close(JNIEnv *env, jclass type, jstring own, jstring settings,
        jstring prefix, jobjectArray app) {
    (void) type;
    const char *folders[GATE_ROOTS] = {NULL};
    jsize count = (*env)->GetArrayLength(env, app);
    if (count > GATE_ROOTS) return (*env)->NewStringUTF(env, "too many folders");
    // The process ends after one code, and these few strings with it.
    for (jsize i = 0; i < count; i++) {
        folders[i] = (*env)->GetStringUTFChars(env, (jstring) (*env)->GetObjectArrayElement(env, app, i), NULL);
        if (!folders[i]) return NULL; // Java throws what went wrong
    }
    const char *mine = (*env)->GetStringUTFChars(env, own, NULL), *kept = mine ? (*env)->GetStringUTFChars(env, settings, NULL) : NULL;
    const char *begins = kept ? (*env)->GetStringUTFChars(env, prefix, NULL) : NULL;
    if (!begins) return NULL;
    const char *wrong = gate_close(mine, kept, begins, folders, count);
    return (*env)->NewStringUTF(env, wrong ? wrong : "");
}
