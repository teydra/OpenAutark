// Throwaway: records (and plays) through AAudio the way a page does, and says how much of it was loud.
#include <aaudio/AAudio.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
static double phase; static int outRate;
static aaudio_data_callback_result_t play(AAudioStream *s, void *u, void *data, int32_t frames) {
  int16_t *to = data; (void)s; (void)u;
  for (int i = 0; i < frames; i++) { int16_t v = (int16_t)(6000 * sin(phase)); phase += 2 * M_PI * 1000 / outRate; to[2 * i] = v; to[2 * i + 1] = v; }
  return AAUDIO_CALLBACK_RESULT_CONTINUE;
}
static long now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000L + t.tv_nsec / 1000000; }
int main(int n, char **a) { // inRate preset outRate usage seconds
  if (n < 6) return 2;
  int inRate = atoi(a[1]), preset = atoi(a[2]), usage = atoi(a[4]), seconds = atoi(a[5]); outRate = atoi(a[3]);
  AAudioStreamBuilder *b; AAudioStream *in = NULL, *out = NULL; aaudio_result_t r;
  if (outRate) {
    AAudio_createStreamBuilder(&b); AAudioStreamBuilder_setSampleRate(b, outRate); AAudioStreamBuilder_setChannelCount(b, 2); AAudioStreamBuilder_setFormat(b, AAUDIO_FORMAT_PCM_I16);
    AAudioStreamBuilder_setUsage(b, usage); AAudioStreamBuilder_setDataCallback(b, play, NULL);
    r = AAudioStreamBuilder_openStream(b, &out); if (r) { printf("out open %s\n", AAudio_convertResultToText(r)); return 1; }
    AAudioStream_requestStart(out);
  }
  if (inRate) {
    AAudio_createStreamBuilder(&b); AAudioStreamBuilder_setDirection(b, AAUDIO_DIRECTION_INPUT); AAudioStreamBuilder_setSampleRate(b, inRate); AAudioStreamBuilder_setChannelCount(b, 1);
    AAudioStreamBuilder_setFormat(b, AAUDIO_FORMAT_PCM_I16); AAudioStreamBuilder_setInputPreset(b, preset);
    r = AAudioStreamBuilder_openStream(b, &in); if (r) { printf("in open %s\n", AAudio_convertResultToText(r)); return 1; }
    AAudioStream_requestStart(in);
  }
  long began = now(), loud = 0, first = -1, got = 0; int step = inRate / 50; int16_t *buf = calloc(step ? step : 1, 2);
  while (now() - began < seconds * 1000L) {
    if (!in) { struct timespec t = { 0, 20000000 }; nanosleep(&t, NULL); continue; }
    r = AAudioStream_read(in, buf, step, 500000000L); if (r < 0) { printf("read %s\n", AAudio_convertResultToText(r)); break; }
    got += r; int most = 0; for (int i = 0; i < r; i++) if (abs(buf[i]) > most) most = abs(buf[i]);
    if (most > 1500) { loud += 20; if (first < 0) first = now() - began; }
  }
  printf("recorded %ld ms, loud %ld ms, first at %ld ms%s\n", inRate ? got * 1000 / inRate : 0, loud, first, out ? ", out played" : "");
  return 0;
}
