#define MA_NO_ENCODING
#define MA_NO_GENERATION
#define MA_NO_ENGINE
#define MA_NO_NODE_GRAPH
#define MA_NO_RESOURCE_MANAGER
#define MA_ENABLE_ONLY_SPECIFIC_BACKENDS
#if defined(_WIN32)
#define MA_ENABLE_WASAPI
#elif defined(__APPLE__)
#define MA_ENABLE_COREAUDIO
#else
#define MA_ENABLE_ALSA
#endif
#define MINIAUDIO_IMPLEMENTATION
#include "vendor/miniaudio.h"

#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <errno.h>

#if defined(_WIN32)
#include <windows.h>
#include <io.h>
#include <fcntl.h>
typedef CRITICAL_SECTION Lock;
typedef HANDLE Thread;
#define THREAD_FN(name) static DWORD WINAPI name(LPVOID arg)
#define read_char(f) _getc_nolock(f)
static void lock_init(Lock *l) { InitializeCriticalSection(l); }
static void lock_enter(Lock *l) { EnterCriticalSection(l); }
static void lock_leave(Lock *l) { LeaveCriticalSection(l); }
static void sleep_ms(unsigned ms) { Sleep(ms); }
static int thread_start(Thread *t, LPTHREAD_START_ROUTINE fn) { return (*t = CreateThread(NULL, 0, fn, NULL, 0, NULL)) != NULL; }
static void thread_join(Thread t) { WaitForSingleObject(t, INFINITE); CloseHandle(t); }
#else
#include <pthread.h>
#include <sched.h>
#include <unistd.h>
typedef pthread_mutex_t Lock;
typedef pthread_t Thread;
#define THREAD_FN(name) static void *name(void *arg)
#define read_char(f) getc_unlocked(f)
static void lock_init(Lock *l) { pthread_mutex_init(l, NULL); }
static void lock_enter(Lock *l) { pthread_mutex_lock(l); }
static void lock_leave(Lock *l) { pthread_mutex_unlock(l); }
static void sleep_ms(unsigned ms) { if (ms) usleep(ms * 1000u); else sched_yield(); }
static int thread_start(Thread *t, void *(*fn)(void *)) { return pthread_create(t, NULL, fn, NULL) == 0; }
static void thread_join(Thread t) { pthread_join(t, NULL); }
#endif
#if defined(__x86_64__) || defined(__i386__) || defined(_M_X64) || defined(_M_IX86)
#include <xmmintrin.h>
#define HAVE_SSE_CSR 1
#endif

#define ENGINE_RATE 48000u
#define CHANNELS 2
#define MAX_VOICES 64
#define MAX_VOICES_PER_KEY 8
#define CLICK_VOICES 8
#define STEAL_FADE_MS 30.0f
#define MASTER_RAMP_MS 10.0f
#define MAX_SAMPLES 16384
#define MAX_SAMPLE_FRAMES (ENGINE_RATE * 300u)
#define RING_SIZE 4096
#define MAX_GAIN 16.0f
#define CLIP_KNEE 0.8f
// Play along: a compressor lifts the body of each hit, and the output stays under half scale so other apps have room.
#define ALONG_THRESHOLD 0.5f
#define ALONG_RATIO 4.0f
#define ALONG_RELEASE_MS 50.0f
#define ALONG_MAKEUP 2.5f
#define ALONG_CEILING 0.5f
#define ALONG_RAMP_MS 10.0f
#define LINE_MAX_BYTES 8192
#define HEADROOM_LIVE 56
#define MAX_TOTAL_BYTES ((uint64_t)2 << 30)

typedef struct {
  float *data;
  uint32_t frames;
  uint32_t channels;
} Sample;

typedef struct {
  _Atomic(float *) data;
  _Atomic uint32_t frames;
  _Atomic uint32_t channels;
} SampleSlot;

static SampleSlot g_slots[MAX_SAMPLES];

enum { CMD_PLAY = 1, CMD_CHOKE, CMD_MASTER, CMD_METRO, CMD_METRO_STOP };

typedef struct {
  int type;
  int32_t sample;
  int32_t sample2;
  int32_t group;
  int32_t key;
  int32_t beats;
  float gain;
  float gain2;
  float bpm;
  float fadeMs;
  uint32_t gen;
} Cmd;

typedef struct {
  Cmd buf[RING_SIZE];
  _Atomic uint32_t head;
  _Atomic uint32_t tail;
} Ring;

static int ring_push(Ring *r, const Cmd *c) {
  uint32_t head = atomic_load_explicit(&r->head, memory_order_relaxed);
  uint32_t tail = atomic_load_explicit(&r->tail, memory_order_acquire);
  if (head - tail >= RING_SIZE) return 0;
  r->buf[head & (RING_SIZE - 1)] = *c;
  atomic_store_explicit(&r->head, head + 1, memory_order_release);
  return 1;
}

static int ring_pop(Ring *r, Cmd *out) {
  uint32_t tail = atomic_load_explicit(&r->tail, memory_order_relaxed);
  uint32_t head = atomic_load_explicit(&r->head, memory_order_acquire);
  if (tail == head) return 0;
  *out = r->buf[tail & (RING_SIZE - 1)];
  atomic_store_explicit(&r->tail, tail + 1, memory_order_release);
  return 1;
}

static void ring_reset(Ring *r) {
  atomic_store(&r->head, 0);
  atomic_store(&r->tail, 0);
}

typedef struct {
  int active;
  const float *data;
  uint32_t frames;
  uint32_t channels;
  uint32_t pos;
  float gain;
  int32_t group;
  int32_t key;
  int fading;
  float fade;
  float fadeStep;
  uint32_t fadeLeft;
  uint32_t delay;
  uint64_t serial;
} Voice;

// Beat k plays at anchorFrame + llround((k - anchorIndex) * framesPerBeat): computed, never accumulated.
typedef struct {
  int on;
  double framesPerBeat;
  uint64_t anchorFrame;
  uint64_t anchorIndex;
  uint64_t nextIndex;
  uint64_t barStart;
  int32_t beats;
  int32_t accentId;
  int32_t beatId;
  float accentGain;
  float beatGain;
} Metro;

typedef struct {
  Voice voices[MAX_VOICES];
  Voice clicks[CLICK_VOICES];
  Metro metro;
  uint64_t frame;
  uint64_t serial;
  float master;
  float masterTarget;
  float masterStep;
  uint32_t masterRampLeft;
  float along;
  float alongEnv;
  uint32_t seenKillGen;
} Mixer;

static _Atomic int g_playAlong = 0;
static _Atomic int g_metroOn = 0;
static _Atomic uint64_t g_metroBeats = 0;
static _Atomic uint32_t g_metroBarBeat = 0;
static _Atomic uint64_t g_metroBeatFrame = 0;
static _Atomic uint64_t g_mixFrame = 0;

static void mixer_init(Mixer *m) {
  memset(m->voices, 0, sizeof m->voices);
  memset(m->clicks, 0, sizeof m->clicks);
  memset(&m->metro, 0, sizeof m->metro);
  m->frame = 0;
  m->serial = 0;
  m->master = m->masterTarget = 1.0f;
  m->masterStep = 0.0f;
  m->masterRampLeft = 0;
  m->along = 0.0f;
  m->alongEnv = 0.0f;
  m->seenKillGen = 0;
}

static void mixer_kill_all(Mixer *m) {
  for (int i = 0; i < MAX_VOICES; i++) m->voices[i].active = 0;
  for (int i = 0; i < CLICK_VOICES; i++) m->clicks[i].active = 0;
}

static uint64_t metro_frame_of(const Metro *t, uint64_t k) {
  return t->anchorFrame + (uint64_t)llround((double)(k - t->anchorIndex) * t->framesPerBeat);
}

static void mixer_metro(Mixer *m, const Cmd *c) {
  Metro *t = &m->metro;
  if (!t->on) {
    t->on = 1;
    t->anchorFrame = m->frame;
    t->anchorIndex = t->nextIndex = t->barStart = 0;
    atomic_store(&g_metroBeats, 0);
  } else {
    t->anchorFrame = metro_frame_of(t, t->nextIndex);
    t->anchorIndex = t->nextIndex;
    if (c->beats != t->beats) t->barStart = t->nextIndex;
  }
  t->framesPerBeat = (double)ENGINE_RATE * 60.0 / (double)c->bpm;
  t->beats = c->beats;
  t->accentId = c->sample;
  t->beatId = c->sample2;
  t->accentGain = c->gain;
  t->beatGain = c->gain2;
  atomic_store(&g_metroOn, 1);
}

static void mixer_metro_stop(Mixer *m) {
  m->metro.on = 0;
  atomic_store(&g_metroOn, 0);
}

static void voice_fade(Voice *v, float ms);

static void metro_click(Mixer *m, int32_t id, float gain, uint32_t delay) {
  if (id < 0 || id >= MAX_SAMPLES) return;
  float *data = atomic_load_explicit(&g_slots[id].data, memory_order_acquire);
  if (!data) return;
  // Keep one voice of headroom: when all but one are sounding, the oldest fades out, so a long click is never cut.
  int live = 0;
  Voice *oldest = NULL;
  for (int i = 0; i < CLICK_VOICES; i++) {
    Voice *v = &m->clicks[i];
    if (!v->active || v->fading) continue;
    live++;
    if (!oldest || v->serial < oldest->serial) oldest = v;
  }
  if (live >= CLICK_VOICES - 1) voice_fade(oldest, STEAL_FADE_MS);
  Voice *slot = NULL;
  for (int i = 0; i < CLICK_VOICES && !slot; i++)
    if (!m->clicks[i].active) slot = &m->clicks[i];
  if (!slot) {
    slot = &m->clicks[0];
    for (int i = 1; i < CLICK_VOICES; i++)
      if (m->clicks[i].fade < slot->fade) slot = &m->clicks[i];
  }
  *slot = (Voice){ .active = 1, .data = data, .gain = gain, .fade = 1.0f, .delay = delay, .serial = ++m->serial,
                   .frames = atomic_load_explicit(&g_slots[id].frames, memory_order_relaxed),
                   .channels = atomic_load_explicit(&g_slots[id].channels, memory_order_relaxed) };
}

static void metro_schedule(Mixer *m, uint32_t frames) {
  Metro *t = &m->metro;
  if (!t->on) return;
  uint64_t end = m->frame + frames;
  for (;;) {
    uint64_t at = metro_frame_of(t, t->nextIndex);
    if (at >= end) break;
    uint32_t bar = (uint32_t)((t->nextIndex - t->barStart) % (uint64_t)t->beats);
    uint32_t delay = at > m->frame ? (uint32_t)(at - m->frame) : 0;
    if (bar == 0) metro_click(m, t->accentId, t->accentGain, delay);
    else metro_click(m, t->beatId, t->beatGain, delay);
    atomic_store(&g_metroBarBeat, bar);
    atomic_store(&g_metroBeatFrame, at);
    atomic_fetch_add(&g_metroBeats, 1);
    t->nextIndex++;
  }
}

static void render_clicks(Mixer *m, float *out, uint32_t frames) {
  for (int i = 0; i < CLICK_VOICES; i++) {
    Voice *v = &m->clicks[i];
    if (!v->active) continue;
    if (v->delay >= frames) { v->delay -= frames; continue; }
    uint32_t start = v->delay;
    v->delay = 0;
    uint32_t left = v->frames - v->pos;
    uint32_t n = frames - start < left ? frames - start : left;
    const uint32_t ch = v->channels;
    const float *src = v->data + (size_t)v->pos * ch;
    const uint32_t r = ch - 1;
    float *dst = out + 2 * (size_t)start;
    if (!v->fading) {
      for (uint32_t f = 0; f < n; f++) {
        dst[2 * f] += src[ch * f] * v->gain;
        dst[2 * f + 1] += src[ch * f + r] * v->gain;
      }
    } else {
      float fade = v->fade;
      uint32_t fl = v->fadeLeft;
      for (uint32_t f = 0; f < n && fl; f++) {
        fade = --fl ? fade - v->fadeStep : 0.0f;
        dst[2 * f] += src[ch * f] * v->gain * fade;
        dst[2 * f + 1] += src[ch * f + r] * v->gain * fade;
      }
      v->fade = fade;
      v->fadeLeft = fl;
      if (!fl) { v->active = 0; continue; }
    }
    v->pos += n;
    if (v->pos >= v->frames) v->active = 0;
  }
}

static void voice_fade(Voice *v, float ms) {
  float f = ms * (float)ENGINE_RATE / 1000.0f;
  uint32_t n = f < 1.0f ? 1u : (uint32_t)(f + 0.5f);
  if (v->fading && n >= v->fadeLeft) return;
  v->fadeLeft = n;
  v->fadeStep = v->fade / (float)n;
  v->fading = 1;
}

static void fade_oldest_over(Mixer *m, const int32_t *key, int max) {
  for (;;) {
    int live = 0;
    Voice *oldest = NULL;
    for (int i = 0; i < MAX_VOICES; i++) {
      Voice *v = &m->voices[i];
      if (!v->active || v->fading || (key && v->key != *key)) continue;
      live++;
      if (!oldest || v->serial < oldest->serial) oldest = v;
    }
    if (live < max) return;
    voice_fade(oldest, STEAL_FADE_MS);
  }
}

static void mixer_play(Mixer *m, int32_t sampleId, float gain, int32_t group, int32_t key) {
  if (sampleId < 0 || sampleId >= MAX_SAMPLES) return;
  float *data = atomic_load_explicit(&g_slots[sampleId].data, memory_order_acquire);
  if (!data) return;
  uint32_t frames = atomic_load_explicit(&g_slots[sampleId].frames, memory_order_relaxed);
  uint32_t channels = atomic_load_explicit(&g_slots[sampleId].channels, memory_order_relaxed);

  fade_oldest_over(m, &key, MAX_VOICES_PER_KEY);
  fade_oldest_over(m, NULL, HEADROOM_LIVE);

  Voice *slot = NULL;
  for (int i = 0; i < MAX_VOICES && !slot; i++)
    if (!m->voices[i].active) slot = &m->voices[i];
  if (!slot) {
    for (int i = 0; i < MAX_VOICES; i++) {
      Voice *v = &m->voices[i];
      if (v->fading && (!slot || v->gain * v->fade < slot->gain * slot->fade)) slot = v;
    }
  }
  if (!slot) {
    for (int i = 0; i < MAX_VOICES; i++) {
      Voice *v = &m->voices[i];
      if (!slot || v->serial < slot->serial) slot = v;
    }
  }
  slot->active = 1;
  slot->data = data;
  slot->frames = frames;
  slot->channels = channels;
  slot->pos = 0;
  slot->gain = gain;
  slot->group = group;
  slot->key = key;
  slot->fading = 0;
  slot->fade = 1.0f;
  slot->fadeStep = 0.0f;
  slot->fadeLeft = 0;
  slot->serial = ++m->serial;
}

static void mixer_choke(Mixer *m, int32_t group, float fadeMs) {
  if (group < 0) return;
  for (int i = 0; i < MAX_VOICES; i++) {
    Voice *v = &m->voices[i];
    if (v->active && v->group == group) voice_fade(v, fadeMs);
  }
}

static void mixer_master(Mixer *m, float gain) {
  uint32_t n = (uint32_t)(MASTER_RAMP_MS * (float)ENGINE_RATE / 1000.0f);
  if (n < 1) n = 1;
  m->masterTarget = gain;
  m->masterStep = (gain - m->master) / (float)n;
  m->masterRampLeft = n;
}

static void mixer_apply(Mixer *m, const Cmd *c) {
  switch (c->type) {
    case CMD_PLAY: mixer_play(m, c->sample, c->gain, c->group, c->key); break;
    case CMD_CHOKE: mixer_choke(m, c->group, c->fadeMs); break;
    case CMD_MASTER: mixer_master(m, c->gain); break;
    case CMD_METRO: mixer_metro(m, c); break;
    case CMD_METRO_STOP: mixer_metro_stop(m); break;
    default: break;
  }
}

static inline float soft_clip(float x) {
  if (x != x) return 0.0f;
  float a = fabsf(x);
  if (a <= CLIP_KNEE) return x;
  const float room = 1.0f - CLIP_KNEE;
  float y = CLIP_KNEE + room * tanhf((a - CLIP_KNEE) / room);
  if (y > 1.0f) y = 1.0f;
  return x < 0.0f ? -y : y;
}

static inline float along_step(float along, float target) {
  const float step = 1000.0f / (ALONG_RAMP_MS * (float)ENGINE_RATE);
  return along < target ? fminf(along + step, target) : fmaxf(along - step, target);
}

// Follows peaks at once (no look-ahead, so no added delay) and lets go slowly, so a hit's ring comes up after its spike.
static inline float along_gain(float *env, float release, float l, float r) {
  float peak = fminf(fmaxf(fabsf(l), fabsf(r)), 64.0f);
  *env = fmaxf(peak, *env * release);
  float gain = *env > ALONG_THRESHOLD ? powf(*env / ALONG_THRESHOLD, 1.0f / ALONG_RATIO - 1.0f) : 1.0f;
  return gain * ALONG_MAKEUP;
}

static void mixer_render(Mixer *m, float *out, uint32_t frames) {
  memset(out, 0, (size_t)frames * CHANNELS * sizeof(float));
  metro_schedule(m, frames);

  for (int i = 0; i < MAX_VOICES; i++) {
    Voice *v = &m->voices[i];
    if (!v->active) continue;
    uint32_t left = v->frames - v->pos;
    uint32_t n = frames < left ? frames : left;
    const uint32_t ch = v->channels;
    const float *src = v->data + (size_t)v->pos * ch;
    const uint32_t r = ch - 1;
    float g = v->gain;
    if (!v->fading) {
      for (uint32_t f = 0; f < n; f++) {
        out[2 * f] += src[ch * f] * g;
        out[2 * f + 1] += src[ch * f + r] * g;
      }
    } else {
      float fade = v->fade;
      uint32_t left = v->fadeLeft;
      for (uint32_t f = 0; f < n && left; f++) {
        fade = --left ? fade - v->fadeStep : 0.0f;
        float k = g * fade;
        out[2 * f] += src[ch * f] * k;
        out[2 * f + 1] += src[ch * f + r] * k;
      }
      v->fade = fade;
      v->fadeLeft = left;
      if (!left) { v->active = 0; continue; }
    }
    v->pos += n;
    if (v->pos >= v->frames) v->active = 0;
  }

  const float alongTarget = atomic_load_explicit(&g_playAlong, memory_order_relaxed) ? 1.0f : 0.0f;
  const float alongRelease = expf(-1000.0f / (ALONG_RELEASE_MS * (float)ENGINE_RATE));
  float along = m->along;
  for (uint32_t f = 0; f < frames; f++) {
    if (m->masterRampLeft) {
      if (--m->masterRampLeft == 0) m->master = m->masterTarget;
      else m->master += m->masterStep;
    }
    float mg = m->master;
    along = along_step(along, alongTarget);
    if (along > 0.0f) mg *= 1.0f + along * (along_gain(&m->alongEnv, alongRelease, out[2 * f], out[2 * f + 1]) - 1.0f);
    out[2 * f] *= mg;
    out[2 * f + 1] *= mg;
  }
  render_clicks(m, out, frames);
  for (uint32_t f = 0; f < frames; f++) {
    m->along = along_step(m->along, alongTarget);
    const float scale = 1.0f + m->along * (ALONG_CEILING - 1.0f);
    out[2 * f] = soft_clip(out[2 * f]) * scale;
    out[2 * f + 1] = soft_clip(out[2 * f + 1]) * scale;
  }
  m->frame += frames;
  atomic_store_explicit(&g_mixFrame, m->frame, memory_order_relaxed);
}

static void mixer_process(Mixer *m, Ring *r, float *out, uint32_t frames) {
  Cmd c;
  while (ring_pop(r, &c)) {
    if (c.type == CMD_PLAY && c.gen != m->seenKillGen) continue;
    mixer_apply(m, &c);
  }
  mixer_render(m, out, frames);
}

static _Atomic uint64_t g_callbacks = 0;
static _Atomic uint64_t g_framesOut = 0;
static _Atomic uint32_t g_liveVoices = 0;

static Mixer g_mixer;
static Ring g_ring;
static ma_context g_ctx;
static int g_ctxOk = 0;
static ma_device g_dev;
static int g_devOpen = 0;
static _Atomic int g_closing = 0;
static _Atomic int g_lostReported = 0;
static _Atomic int g_inCallback = 0;
static _Atomic uint32_t g_killGen = 0;
static _Atomic uint32_t g_lastMasterBits = 0x3f800000u;
static _Atomic int g_masterResync = 0;
static void (*g_testAfterGenCheck)(void) = NULL;
static void sample_free_default(float *p, size_t n) { (void)n; free(p); }
static void (*g_sampleFree)(float *, size_t) = sample_free_default;
static Sample g_owned[MAX_SAMPLES];
static uint64_t g_totalBytes = 0;
static uint64_t g_hotErrors = 0;

static Lock g_outLock;

static void out_line(const char *s) {
  lock_enter(&g_outLock);
  fputs(s, stdout);
  fputc('\n', stdout);
  fflush(stdout);
  lock_leave(&g_outLock);
}

static void json_escape(char *buf, size_t cap, const char *s) {
  size_t n = strlen(buf);
  for (; *s && n + 7 < cap; s++) {
    unsigned char ch = (unsigned char)*s;
    if (ch == '"' || ch == '\\') { buf[n++] = '\\'; buf[n++] = (char)ch; }
    else if (ch < 0x20) n += (size_t)snprintf(buf + n, cap - n, "\\u%04x", ch);
    else buf[n++] = (char)ch;
  }
  buf[n] = 0;
}

static void reply_error(const char *msg) {
  char buf[1024] = "{\"error\":\"";
  json_escape(buf, sizeof buf - 3, msg);
  strcat(buf, "\"}");
  out_line(buf);
}

static void event_error(const char *cmd, const char *msg) {
  char buf[1024];
  snprintf(buf, sizeof buf, "{\"event\":\"error\",\"cmd\":\"%s\",\"error\":\"", cmd);
  json_escape(buf, sizeof buf - 3, msg);
  strcat(buf, "\"}");
  g_hotErrors++;
  out_line(buf);
}

static float bits_to_float(uint32_t b) { float f; memcpy(&f, &b, sizeof f); return f; }
static uint32_t float_to_bits(float f) { uint32_t b; memcpy(&b, &f, sizeof b); return b; }

static void callback_body(float *out, uint32_t frames) {
  atomic_store(&g_inCallback, 1);
  uint32_t gen = atomic_load(&g_killGen);
  if (gen != g_mixer.seenKillGen) {
    mixer_kill_all(&g_mixer);
    g_mixer.seenKillGen = gen;
  }
  if (g_testAfterGenCheck) g_testAfterGenCheck();
  if (atomic_exchange(&g_masterResync, 0))
    mixer_master(&g_mixer, bits_to_float(atomic_load(&g_lastMasterBits)));
  mixer_process(&g_mixer, &g_ring, out, frames);
  atomic_store_explicit(&g_inCallback, 0, memory_order_release);
}

static void audio_cb(ma_device *d, void *out, const void *in, ma_uint32 frames) {
  (void)d; (void)in;
#ifdef HAVE_SSE_CSR
  _mm_setcsr(_mm_getcsr() | 0x8040);
#elif defined(__aarch64__)
  uint64_t fpcr;
  __asm__ volatile("mrs %0, fpcr" : "=r"(fpcr));
  __asm__ volatile("msr fpcr, %0" : : "r"(fpcr | (1ull << 24)));
#endif
  callback_body((float *)out, frames);
  uint32_t live = 0;
  for (int i = 0; i < MAX_VOICES; i++) live += (uint32_t)g_mixer.voices[i].active;
  atomic_store_explicit(&g_liveVoices, live, memory_order_relaxed);
  atomic_fetch_add_explicit(&g_callbacks, 1, memory_order_relaxed);
  atomic_fetch_add_explicit(&g_framesOut, frames, memory_order_relaxed);
}

static void report_stopped(void) {
  if (!atomic_exchange(&g_lostReported, 1)) out_line("{\"event\":\"stopped\"}");
}
static void report_started(void) {
  if (atomic_exchange(&g_lostReported, 0)) {
    atomic_fetch_add(&g_killGen, 1);
    atomic_store(&g_masterResync, 1);
    out_line("{\"event\":\"started\"}");
  }
}

static void notify_cb(const ma_device_notification *n) {
  if (atomic_load(&g_closing)) return;
  if (n->type == ma_device_notification_type_stopped) report_stopped();
  else if (n->type == ma_device_notification_type_started) report_started();
  else if (n->type == ma_device_notification_type_rerouted) out_line("{\"event\":\"rerouted\"}");
}

static void metro_off(void) {
  g_mixer.metro.on = 0;
  atomic_store(&g_metroOn, 0);
}

static void device_close(void) {
  if (!g_devOpen) { metro_off(); return; }
  atomic_store(&g_closing, 1);
  ma_device_uninit(&g_dev);
  g_devOpen = 0;
  atomic_store(&g_closing, 0);
  atomic_store(&g_lostReported, 0);
  ring_reset(&g_ring);
  mixer_kill_all(&g_mixer);
  g_mixer.master = g_mixer.masterTarget;
  g_mixer.masterRampLeft = 0;
  atomic_store(&g_liveVoices, 0);
  metro_off();
}

typedef struct { ma_uint32 period, periods, rate; double ms; } BufferInfo;

static BufferInfo buffer_info(void) {
  BufferInfo b = {0};
  if (!g_devOpen) return b;
  b.period = g_dev.playback.internalPeriodSizeInFrames;
  b.periods = g_dev.playback.internalPeriods;
  b.rate = g_dev.playback.internalSampleRate;
  if (b.rate) b.ms = 1000.0 * b.period * b.periods / b.rate;
  return b;
}

static int audio_running(void) {
  return g_devOpen && ma_device_is_started(&g_dev);
}

static int device_live(void) {
  if (ma_device_is_started(&g_dev)) { report_started(); return 1; }
  report_stopped();
  return 0;
}

static char *next_tok(char **p) {
  char *s = *p;
  while (*s == ' ' || *s == '\t') s++;
  if (!*s) { *p = s; return NULL; }
  char *e = s;
  while (*e && *e != ' ' && *e != '\t') e++;
  if (*e) *e++ = 0;
  *p = e;
  return s;
}

static int parse_int(const char *s, int32_t *out) {
  if (!s) return 0;
  char *end;
  errno = 0;
  long long v = strtoll(s, &end, 10);
  if (end == s || *end || errno || v < INT32_MIN || v > INT32_MAX) return 0;
  *out = (int32_t)v;
  return 1;
}

static int parse_float(const char *s, float *out) {
  if (!s) return 0;
  char *end;
  float v = strtof(s, &end);
  if (end == s || *end || !isfinite(v)) return 0;
  *out = v;
  return 1;
}

static int no_more(char **p) { return next_tok(p) == NULL; }

static void cmd_play(char *args) {
  int32_t id, group, key; float gain;
  if (!parse_int(next_tok(&args), &id) || !parse_float(next_tok(&args), &gain) ||
      !parse_int(next_tok(&args), &group) || !parse_int(next_tok(&args), &key) || !no_more(&args)) {
    event_error("play", "usage: play <sampleId> <gain> <group> <voiceKey>");
    return;
  }
  if (id < 0 || id >= MAX_SAMPLES || !g_owned[id].data) { event_error("play", "sample not loaded"); return; }
  if (gain < 0.0f || gain > MAX_GAIN) { event_error("play", "gain out of range"); return; }
  if (!g_devOpen) { event_error("play", "device not open"); return; }
  if (!device_live()) return;
  Cmd c = { .type = CMD_PLAY, .sample = id, .gain = gain, .group = group, .key = key, .gen = atomic_load(&g_killGen) };
  if (!ring_push(&g_ring, &c)) event_error("play", "command queue full");
}

static void cmd_choke(char *args) {
  int32_t group; float ms;
  if (!parse_int(next_tok(&args), &group) || !parse_float(next_tok(&args), &ms) || !no_more(&args) || ms < 0.0f || ms > 60000.0f) {
    event_error("choke", "usage: choke <group> <fadeMs 0..60000>");
    return;
  }
  if (!g_devOpen) return;
  if (!device_live()) return;
  Cmd c = { .type = CMD_CHOKE, .group = group, .fadeMs = ms };
  if (!ring_push(&g_ring, &c)) event_error("choke", "command queue full");
}

static void cmd_metro(char *args) {
  float bpm, ga, gb;
  int32_t beats, a, b;
  if (!parse_float(next_tok(&args), &bpm) || !parse_int(next_tok(&args), &beats) || !parse_int(next_tok(&args), &a) ||
      !parse_int(next_tok(&args), &b) || !parse_float(next_tok(&args), &ga) || !parse_float(next_tok(&args), &gb) ||
      !no_more(&args) || bpm < 30.0f || bpm > 300.0f || beats < 1 || beats > 16 || a < 0 || a >= MAX_SAMPLES || b < 0 ||
      b >= MAX_SAMPLES || ga < 0.0f || ga > MAX_GAIN || gb < 0.0f || gb > MAX_GAIN) {
    event_error("metro", "usage: metro <bpm 30..300> <beatsPerBar 1..16> <accentSampleId> <beatSampleId> <accentGain 0..16> <beatGain 0..16>");
    return;
  }
  if (!g_devOpen) { event_error("metro", "device not open"); return; }
  if (!device_live()) return;
  Cmd c = { .type = CMD_METRO, .bpm = bpm, .beats = beats, .sample = a, .sample2 = b, .gain = ga, .gain2 = gb };
  if (!ring_push(&g_ring, &c)) event_error("metro", "command queue full");
}

static void cmd_metro_stop(char *args) {
  if (!no_more(&args)) { event_error("metro-stop", "usage: metro-stop"); return; }
  if (!g_devOpen) return;
  Cmd c = { .type = CMD_METRO_STOP };
  if (!ring_push(&g_ring, &c)) event_error("metro-stop", "command queue full");
}

static void cmd_play_along(char *args) {
  int32_t on;
  if (!parse_int(next_tok(&args), &on) || !no_more(&args) || (on != 0 && on != 1)) {
    event_error("play-along", "usage: play-along <0|1>");
    return;
  }
  atomic_store(&g_playAlong, on);
}

static void cmd_master(char *args) {
  float gain;
  if (!parse_float(next_tok(&args), &gain) || !no_more(&args) || gain < 0.0f || gain > MAX_GAIN) {
    event_error("master", "usage: master <gain 0..16>");
    return;
  }
  atomic_store(&g_lastMasterBits, float_to_bits(gain));
  if (!g_devOpen) { g_mixer.master = g_mixer.masterTarget = gain; g_mixer.masterRampLeft = 0; return; }
  if (!device_live()) return;
  Cmd c = { .type = CMD_MASTER, .gain = gain };
  if (!ring_push(&g_ring, &c)) event_error("master", "command queue full");
}

static void cmd_devices(char *args) {
  if (!no_more(&args)) { reply_error("usage: devices"); return; }
  if (!g_ctxOk) { reply_error("audio backend unavailable"); return; }
  ma_device_info *infos; ma_uint32 count;
  if (ma_context_get_devices(&g_ctx, &infos, &count, NULL, NULL) != MA_SUCCESS) {
    reply_error("could not list devices");
    return;
  }
  size_t cap = 256 + (size_t)count * (MA_MAX_DEVICE_NAME_LENGTH * 6 + 64);
  char *buf = malloc(cap);
  if (!buf) { reply_error("out of memory"); return; }
  strcpy(buf, "{\"devices\":[");
  for (ma_uint32 i = 0; i < count; i++) {
    size_t n = strlen(buf);
    snprintf(buf + n, cap - n, "%s{\"index\":%u,\"name\":\"", i ? "," : "", i);
    json_escape(buf, cap - 64, infos[i].name);
    n = strlen(buf);
    snprintf(buf + n, cap - n, "\",\"isDefault\":%s}", infos[i].isDefault ? "true" : "false");
  }
  strcat(buf, "]}");
  out_line(buf);
  free(buf);
}

static void cmd_open(char *args) {
  char *modeS = next_tok(&args);
  int32_t idx;
  if (!modeS || !parse_int(next_tok(&args), &idx) || !no_more(&args) ||
      (strcmp(modeS, "shared") != 0 && strcmp(modeS, "exclusive") != 0)) {
    reply_error("usage: open <shared|exclusive> <deviceIndex|-1>");
    return;
  }
  if (!g_ctxOk) { reply_error("audio backend unavailable"); return; }
  int exclusive = strcmp(modeS, "exclusive") == 0;

  ma_device_info *infos; ma_uint32 count;
  if (ma_context_get_devices(&g_ctx, &infos, &count, NULL, NULL) != MA_SUCCESS) {
    reply_error("could not list devices");
    return;
  }
  if (idx < -1 || (idx >= 0 && (ma_uint32)idx >= count)) { reply_error("open: no such device index"); return; }
  ma_device_id id = idx >= 0 ? infos[idx].id : (ma_device_id){0};

  device_close();

  ma_device_config c = ma_device_config_init(ma_device_type_playback);
  c.playback.pDeviceID = idx >= 0 ? &id : NULL;
  c.playback.format = ma_format_f32;
  c.playback.channels = CHANNELS;
  c.playback.shareMode = exclusive ? ma_share_mode_exclusive : ma_share_mode_shared;
  c.sampleRate = ENGINE_RATE;
  c.periodSizeInFrames = 128;
  c.periods = 2;
  c.performanceProfile = ma_performance_profile_low_latency;
  c.wasapi.noAutoConvertSRC = MA_TRUE;
  c.noFixedSizedCallback = MA_TRUE;
  c.dataCallback = audio_cb;
  c.notificationCallback = notify_cb;

  ma_result r = ma_device_init(&g_ctx, &c, &g_dev);
  if (r != MA_SUCCESS) {
    char msg[256];
    snprintf(msg, sizeof msg, "open %s failed: %s", modeS, ma_result_description(r));
    reply_error(msg);
    return;
  }
  g_devOpen = 1;
  r = ma_device_start(&g_dev);
  if (r != MA_SUCCESS) {
    char msg[256];
    snprintf(msg, sizeof msg, "start %s failed: %s", modeS, ma_result_description(r));
    device_close();
    reply_error(msg);
    return;
  }
  BufferInfo b = buffer_info();
  char buf[1024] = "{\"opened\":{\"mode\":\"";
  strcat(buf, exclusive ? "exclusive" : "shared");
  strcat(buf, "\",\"device\":\"");
  json_escape(buf, sizeof buf - 200, g_dev.playback.name);
  size_t n = strlen(buf);
  snprintf(buf + n, sizeof buf - n, "\",\"periodFrames\":%u,\"periods\":%u,\"sampleRate\":%u,\"bufferMs\":%.2f}}",
           b.period, b.periods, b.rate, b.ms);
  out_line(buf);
}

static void cmd_close(char *args) {
  if (!no_more(&args)) { reply_error("usage: close"); return; }
  device_close();
  out_line("{\"closed\":true}");
}

static ma_result decoder_open(const char *utf8Path, ma_uint32 channels, ma_decoder *dec, char *err, size_t errCap) {
  ma_decoder_config dc = ma_decoder_config_init(ma_format_f32, channels, ENGINE_RATE);
  ma_result r;
#if defined(_WIN32)
  int wlen = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8Path, -1, NULL, 0);
  if (wlen <= 0) { snprintf(err, errCap, "load: path is not valid UTF-8"); return MA_INVALID_ARGS; }
  wchar_t *wpath = malloc((size_t)wlen * sizeof(wchar_t));
  if (!wpath) { snprintf(err, errCap, "out of memory"); return MA_OUT_OF_MEMORY; }
  MultiByteToWideChar(CP_UTF8, 0, utf8Path, -1, wpath, wlen);
  r = ma_decoder_init_file_w(wpath, &dc, dec);
  free(wpath);
#else
  r = ma_decoder_init_file(utf8Path, &dc, dec);
#endif
  if (r != MA_SUCCESS) snprintf(err, errCap, "load: cannot decode: %s", ma_result_description(r));
  return r;
}

static float *decode_file(const char *utf8Path, uint64_t maxBytes, uint32_t *outFrames, uint32_t *outChannels,
                          char *err, size_t errCap) {
  ma_decoder dec;
  if (decoder_open(utf8Path, 0, &dec, err, errCap) != MA_SUCCESS) return NULL;
  if (dec.outputChannels != 1 && dec.outputChannels != 2) {
    ma_decoder_uninit(&dec);
    if (decoder_open(utf8Path, 2, &dec, err, errCap) != MA_SUCCESS) return NULL;
  }
  const size_t ch = dec.outputChannels;
  size_t maxFrames = (size_t)(maxBytes / (ch * sizeof(float)));
  if (maxFrames > MAX_SAMPLE_FRAMES) maxFrames = MAX_SAMPLE_FRAMES;
  const char *tooBig = maxFrames == MAX_SAMPLE_FRAMES ? "load: sample longer than 5 minutes"
                                                      : "load: over the 2 GB cap for decoded audio; unload-all first";

  ma_uint64 expect = 0;
  ma_decoder_get_length_in_pcm_frames(&dec, &expect);
  size_t cap = expect > 0 && expect < maxFrames ? (size_t)expect + 1024 : ENGINE_RATE;
  if (cap > maxFrames) cap = maxFrames;
  if (cap == 0) { ma_decoder_uninit(&dec); snprintf(err, errCap, "%s", tooBig); return NULL; }
  float *buf = malloc(cap * ch * sizeof(float));
  size_t have = 0;
  ma_result r = MA_SUCCESS;
  while (buf) {
    if (have == cap) {
      if (cap >= maxFrames) {
        float probe[2];
        ma_uint64 more = 0;
        ma_decoder_read_pcm_frames(&dec, probe, 1, &more);
        if (more == 0) { r = MA_AT_END; break; }
        free(buf); ma_decoder_uninit(&dec); snprintf(err, errCap, "%s", tooBig); return NULL;
      }
      size_t ncap = cap * 2 > maxFrames ? maxFrames : cap * 2;
      float *nb = realloc(buf, ncap * ch * sizeof(float));
      if (!nb) { free(buf); buf = NULL; break; }
      buf = nb; cap = ncap;
    }
    ma_uint64 got = 0;
    r = ma_decoder_read_pcm_frames(&dec, buf + have * ch, cap - have, &got);
    have += (size_t)got;
    if (r != MA_SUCCESS || got == 0) break;
  }
  ma_decoder_uninit(&dec);
  if (!buf) { snprintf(err, errCap, "out of memory"); return NULL; }
  if (r != MA_SUCCESS && r != MA_AT_END) { free(buf); snprintf(err, errCap, "load: decode error: %s", ma_result_description(r)); return NULL; }
  if (have == 0) { free(buf); snprintf(err, errCap, "load: file has no audio"); return NULL; }
  float *shrunk = realloc(buf, have * ch * sizeof(float));
  if (shrunk) buf = shrunk;
  for (size_t i = 0; i < have * ch; i++)
    if (!isfinite(buf[i]) || fabsf(buf[i]) < 1e-15f) buf[i] = 0.0f;
  *outFrames = (uint32_t)have;
  *outChannels = (uint32_t)ch;
  return buf;
}

static void sample_publish(int id, float *data, uint32_t frames, uint32_t channels) {
  g_owned[id].data = data;
  g_owned[id].frames = frames;
  g_owned[id].channels = channels;
  g_totalBytes += (uint64_t)frames * channels * sizeof(float);
  atomic_store_explicit(&g_slots[id].frames, frames, memory_order_relaxed);
  atomic_store_explicit(&g_slots[id].channels, channels, memory_order_relaxed);
  atomic_store_explicit(&g_slots[id].data, data, memory_order_release);
}

static void cmd_load(char *args) {
  int32_t id;
  char *idS = next_tok(&args);
  while (*args == ' ' || *args == '\t') args++;
  char *path = args;
  if (!parse_int(idS, &id) || !*path) { reply_error("usage: load <sampleId> <absolute path>"); return; }
  if (id < 0 || id >= MAX_SAMPLES) { reply_error("load: sampleId out of range (0..16383)"); return; }
  if (g_owned[id].data) { reply_error("load: sampleId already loaded; unload-all first"); return; }
  char err[512];
  uint32_t frames = 0, channels = 0;
  float *data = decode_file(path, MAX_TOTAL_BYTES - g_totalBytes, &frames, &channels, err, sizeof err);
  if (!data) { reply_error(err); return; }
  sample_publish(id, data, frames, channels);
  char buf[96];
  snprintf(buf, sizeof buf, "{\"loaded\":%d,\"frames\":%u}", id, frames);
  out_line(buf);
}

static int unload_all(void) {
  int count = 0;
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (g_owned[i].data) count++;
    atomic_store(&g_slots[i].data, NULL);
  }
  if (count == 0) return 0;

  atomic_fetch_add(&g_killGen, 1);
  while (atomic_load(&g_inCallback)) sleep_ms(0);
  if (!g_devOpen) mixer_kill_all(&g_mixer);

  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (g_owned[i].data) g_sampleFree(g_owned[i].data, (size_t)g_owned[i].frames * g_owned[i].channels);
    g_owned[i].data = NULL;
    g_owned[i].frames = 0;
    g_owned[i].channels = 0;
    atomic_store(&g_slots[i].frames, 0);
  }
  g_totalBytes = 0;
  return count;
}

static void cmd_unload_all(char *args) {
  if (!no_more(&args)) { reply_error("usage: unload-all"); return; }
  char buf[64];
  snprintf(buf, sizeof buf, "{\"unloaded\":%d}", unload_all());
  out_line(buf);
}

static void cmd_stats(char *args) {
  if (!no_more(&args)) { reply_error("usage: stats"); return; }
  uint32_t queued = atomic_load(&g_ring.head) - atomic_load(&g_ring.tail);
  BufferInfo b = buffer_info();
  int metroOn = atomic_load(&g_metroOn);
  uint64_t beatFrame = atomic_load(&g_metroBeatFrame), mixFrame = atomic_load(&g_mixFrame);
  char buf[768];
  snprintf(buf, sizeof buf,
           "{\"stats\":{\"metroOn\":%s,\"metroBeats\":%llu,\"metroBarBeat\":%u,\"metroFramesSinceBeat\":%llu,\"open\":%s,\"running\":%s,\"callbacks\":%llu,\"frames\":%llu,\"queued\":%u,\"voices\":%u,"
           "\"hotErrors\":%llu,\"periodFrames\":%u,\"periods\":%u,\"sampleRate\":%u,\"bufferMs\":%.2f,\"loadedMB\":%.1f}}",
           metroOn ? "true" : "false", (unsigned long long)atomic_load(&g_metroBeats), atomic_load(&g_metroBarBeat),
           (unsigned long long)(metroOn && mixFrame > beatFrame ? mixFrame - beatFrame : 0),
           g_devOpen ? "true" : "false", audio_running() ? "true" : "false",
           (unsigned long long)atomic_load(&g_callbacks), (unsigned long long)atomic_load(&g_framesOut),
           queued, atomic_load(&g_liveVoices), (unsigned long long)g_hotErrors,
           b.period, b.periods, b.rate, b.ms, (double)g_totalBytes / (1024.0 * 1024.0));
  out_line(buf);
}

static int dispatch(char *line) {
  char *p = line;
  char *cmd = next_tok(&p);
  if (!cmd) return 0;
  if (strcmp(cmd, "play") == 0) cmd_play(p);
  else if (strcmp(cmd, "choke") == 0) cmd_choke(p);
  else if (strcmp(cmd, "master") == 0) cmd_master(p);
  else if (strcmp(cmd, "play-along") == 0) cmd_play_along(p);
  else if (strcmp(cmd, "metro") == 0) cmd_metro(p);
  else if (strcmp(cmd, "metro-stop") == 0) cmd_metro_stop(p);
  else if (strcmp(cmd, "ping") == 0) out_line("{\"pong\":true}");
  else if (strcmp(cmd, "stats") == 0) cmd_stats(p);
  else if (strcmp(cmd, "load") == 0) cmd_load(p);
  else if (strcmp(cmd, "devices") == 0) cmd_devices(p);
  else if (strcmp(cmd, "open") == 0) cmd_open(p);
  else if (strcmp(cmd, "close") == 0) cmd_close(p);
  else if (strcmp(cmd, "unload-all") == 0) cmd_unload_all(p);
  else if (strcmp(cmd, "quit") == 0) { out_line("{\"bye\":true}"); return 1; }
  else {
    char msg[128];
    snprintf(msg, sizeof msg, "unknown command: %.60s", cmd);
    reply_error(msg);
  }
  return 0;
}

static int g_failures = 0;
static int g_checks = 0;

static void check(int ok, const char *what) {
  g_checks++;
  if (ok) printf("  ok   %s\n", what);
  else { printf("  FAIL %s\n", what); g_failures++; }
}

static int st_publish(int id, uint32_t frames, uint32_t channels, float (*gen)(uint32_t f, int ch)) {
  float *d = malloc((size_t)frames * channels * sizeof(float));
  if (!d) return 0;
  for (uint32_t f = 0; f < frames; f++)
    for (uint32_t c = 0; c < channels; c++) d[channels * f + c] = gen(f, (int)c);
  sample_publish(id, d, frames, channels);
  return 1;
}

static float gen_ramp(uint32_t f, int ch) { return (float)(f % 100) / 200.0f * (ch ? -1.0f : 1.0f); }
static float gen_dc(uint32_t f, int ch) { (void)f; (void)ch; return 0.5f; }
static float gen_tiny(uint32_t f, int ch) { (void)f; (void)ch; return 0.001f; }
static float gen_square(uint32_t f, int ch) { return ((f / 24 + (uint32_t)ch) & 1) ? 1.0f : -1.0f; }

static void st_push(Cmd c) {
  c.gen = atomic_load(&g_killGen);
  ring_push(&g_ring, &c);
}
static void st_play(int id, float gain, int group, int key) {
  st_push((Cmd){ .type = CMD_PLAY, .sample = id, .gain = gain, .group = group, .key = key });
}
static void st_choke(int group, float ms) { st_push((Cmd){ .type = CMD_CHOKE, .group = group, .fadeMs = ms }); }
static int st_active(int key) {
  int n = 0;
  for (int i = 0; i < MAX_VOICES; i++) if (g_mixer.voices[i].active && (key < 0 || g_mixer.voices[i].key == key)) n++;
  return n;
}
static int st_live(int key) {
  int n = 0;
  for (int i = 0; i < MAX_VOICES; i++)
    if (g_mixer.voices[i].active && !g_mixer.voices[i].fading && (key < 0 || g_mixer.voices[i].key == key)) n++;
  return n;
}
static Voice *st_voice(int key) {
  for (int i = 0; i < MAX_VOICES; i++) if (g_mixer.voices[i].active && g_mixer.voices[i].key == key) return &g_mixer.voices[i];
  return NULL;
}
static void st_reset(void) {
  ring_reset(&g_ring);
  mixer_init(&g_mixer);
  g_mixer.seenKillGen = atomic_load(&g_killGen);
}
static int approx(float a, float b, float tol) { return fabsf(a - b) <= tol; }

#define POISON 1.0e30f
static _Atomic int g_fakeStop = 0;
static _Atomic int g_fakeCallbacks = 0;
static _Atomic int g_violations = 0;
static float *g_quarantine[4096];
static int g_quarantined = 0;
static void quarantine_free(float *p, size_t n) {
  for (size_t i = 0; i < n; i++) p[i] = POISON;
  if (g_quarantined < 4096) g_quarantine[g_quarantined++] = p; else free(p);
}
static void after_gen_check(void) {
  for (int i = 0; i < MAX_VOICES; i++)
    if (g_mixer.voices[i].active && g_mixer.voices[i].data[0] == POISON) atomic_fetch_add(&g_violations, 1);
}
THREAD_FN(fake_audio_thread) {
  (void)arg;
  static float buf[128 * CHANNELS];
  uint32_t rng = 12345;
  while (!atomic_load(&g_fakeStop)) {
    callback_body(buf, 128);
    for (int s = 0; s < 128 * CHANNELS; s++) if (fabsf(buf[s]) > 0.5f) { atomic_fetch_add(&g_violations, 1); break; }
    atomic_fetch_add(&g_fakeCallbacks, 1);
    rng = rng * 1664525u + 1013904223u;
    uint32_t r = rng >> 24;
    if (r < 1) sleep_ms(1);
    else if (r < 64) sleep_ms(0);
  }
  return 0;
}

static float gen_accent(uint32_t f, int ch) { (void)f; (void)ch; return 0.75f; }
static float gen_beat(uint32_t f, int ch) { (void)f; (void)ch; return 0.5f; }
static float gen_long(uint32_t f, int ch) { (void)f; (void)ch; return 0.1f; }
static void st_metro(float bpm, int beats, int accent, int beat, float ga, float gb) {
  st_push((Cmd){ .type = CMD_METRO, .bpm = bpm, .beats = beats, .sample = accent, .sample2 = beat, .gain = ga, .gain2 = gb });
}
static void st_metro_stop(void) { st_push((Cmd){ .type = CMD_METRO_STOP }); }

typedef struct { uint64_t frame; float value; } Hit;

// Renders `total` frames in 128-frame blocks; records the frame and left value of every non-zero output frame.
static int st_hits(uint64_t total, Hit *hits, int cap) {
  static float buf[128 * CHANNELS];
  int n = 0;
  for (uint64_t done = 0; done < total; done += 128) {
    uint32_t len = total - done < 128 ? (uint32_t)(total - done) : 128;
    uint64_t base = g_mixer.frame;
    mixer_process(&g_mixer, &g_ring, buf, len);
    for (uint32_t f = 0; f < len; f++)
      if (buf[2 * f] != 0.0f) { if (n < cap) hits[n] = (Hit){ base + f, buf[2 * f] }; n++; }
  }
  return n;
}

static void selftest_metro(void) {
  static Hit hits[4096];
  st_publish(10, 1, 1, gen_accent);
  st_publish(11, 1, 1, gen_beat);
  st_publish(12, 12000, 1, gen_long);

  st_reset();
  st_metro(97.0f, 4, 10, 11, 1.0f, 1.0f);
  const uint64_t tenMin = (uint64_t)ENGINE_RATE * 600;
  int n = st_hits(tenMin, hits, 4096);
  const double fpb97 = ENGINE_RATE * 60.0 / 97.0;
  int expected = 0;
  while ((uint64_t)llround(expected * fpb97) < tenMin) expected++;
  int exact = n == expected, accents = 1;
  for (int k = 0; k < n && k < 4096; k++) {
    if (hits[k].frame != (uint64_t)llround(k * fpb97)) exact = 0;
    if (hits[k].value != (k % 4 == 0 ? 0.75f : 0.5f)) accents = 0;
  }
  printf("    97 BPM for 10 minutes: %d clicks (expected %d)\n", n, expected);
  check(exact, "metronome: 10 minutes at 97 BPM, every click on its exact frame, no drift");
  check(accents, "metronome: beat 1 of each 4/4 bar plays the accent sample, the others the beat sample");
  check(atomic_load(&g_metroOn) && atomic_load(&g_metroBeats) == (uint64_t)expected, "metronome: stats count every beat while on");

  st_reset();
  st_metro(120.0f, 4, 10, 11, 1.0f, 1.0f);
  n = st_hits(60000, hits, 4096);
  st_metro(180.0f, 4, 10, 11, 1.0f, 1.0f);
  n += st_hits(60000, hits + n, 4096 - n);
  check(n == 6 && hits[3].frame == 72000 && hits[4].frame == 88000 && hits[5].frame == 104000 && hits[4].value == 0.75f,
        "metronome: a tempo change keeps the beat that is due (72000) and applies from the next (88000)");

  st_reset();
  st_metro(120.0f, 4, 10, 11, 1.0f, 1.0f);
  n = st_hits(60000, hits, 4096);
  st_metro(120.0f, 3, 11, 10, 1.0f, 1.0f);
  n += st_hits(100000, hits + n, 4096 - n);
  check(n == 7 && hits[3].value == 0.5f && hits[4].value == 0.75f && hits[6].value == 0.5f,
        "metronome: changing beats per bar restarts the bar at the next beat, with the new samples");

  st_reset();
  st_publish(13, ENGINE_RATE * 2, 2, gen_dc);
  g_mixer.master = g_mixer.masterTarget = 0.0f;
  st_play(13, 1.0f, -1, 1);
  st_metro(120.0f, 4, 11, 11, 1.0f, 1.0f);
  n = st_hits(60000, hits, 4096);
  check(n == 3 && hits[1].frame == 24000 && hits[1].value == 0.5f, "metronome: master volume 0 silences the drums but not the click");

  st_reset();
  st_play(13, 1.0f, -1, 1);
  st_metro(300.0f, 4, 12, 12, 1.0f, 1.0f);
  static float buf[ENGINE_RATE * CHANNELS];
  mixer_process(&g_mixer, &g_ring, buf, 11000);
  check(approx(buf[2 * 10000], 0.5f + 0.1f + 0.1f, 1e-6f) && approx(buf[2 * 9000], 0.6f, 1e-6f),
        "metronome: at 300 BPM a click still sounding overlaps the next in full");
  check(st_active(1) == 1, "metronome: clicks do not steal the drum voice");

  st_reset();
  st_publish(14, ENGINE_RATE * 2, 1, gen_long);
  st_metro(300.0f, 4, 14, 14, 1.0f, 1.0f);
  static float longBuf[ENGINE_RATE * 3 * CHANNELS];
  float worstDrop = 0.0f;
  // Blocks of 512 frames do not line up with the 9600-frame beats, so a cut at a block start shows as a drop.
  for (uint32_t done = 0; done < ENGINE_RATE * 3; done += 512) {
    uint32_t n = ENGINE_RATE * 3 - done < 512 ? ENGINE_RATE * 3 - done : 512;
    mixer_process(&g_mixer, &g_ring, longBuf + 2 * done, n);
  }
  for (uint32_t f = 1; f < ENGINE_RATE * 3; f++) {
    float drop = longBuf[2 * (f - 1)] - longBuf[2 * f];
    if (drop > worstDrop) worstDrop = drop;
  }
  check(approx(longBuf[2 * (6 * 9600 + 100)], 0.7f, 1e-5f), "metronome: at 300 BPM seven 2 s clicks all sound in full");
  check(worstDrop < 0.01f, "metronome: a click that runs out of voices fades out instead of cutting off");

  st_reset();
  st_metro(120.0f, 4, 10, 11, 1.0f, 1.0f);
  st_hits(30000, hits, 4096);
  st_metro_stop();
  n = st_hits(ENGINE_RATE * 2, hits, 4096);
  check(n == 0 && !atomic_load(&g_metroOn), "metronome: no click after metro-stop");

  st_reset();
  uint32_t head = atomic_load(&g_ring.head);
  printf("    (the next 4 lines are the engine's own error events)\n");
  char bad1[] = "20 4 10 11 1 1", bad2[] = "120 0 10 11 1 1", bad3[] = "120 4 10 11 17 1", ok[] = "120 4 10 11 1 1";
  g_devOpen = 1;
  cmd_metro(bad1);
  cmd_metro(bad2);
  cmd_metro(bad3);
  g_devOpen = 0;
  cmd_metro(ok);
  check(atomic_load(&g_ring.head) == head, "metronome: bad tempo, beats or gain, or no open device, queue nothing");

  st_reset();
  st_metro(120.0f, 4, 10, 11, 1.0f, 1.0f);
  st_hits(128, hits, 4096);
  device_close();
  n = st_hits(ENGINE_RATE, hits, 4096);
  check(n == 0 && !atomic_load(&g_metroOn), "metronome: closing the device turns it off");
}

static void metro_after_gen_check(void) {
  after_gen_check();
  for (int i = 0; i < CLICK_VOICES; i++)
    if (g_mixer.clicks[i].active && g_mixer.clicks[i].data[0] == POISON) atomic_fetch_add(&g_violations, 1);
}

static void selftest_metro_race(void) {
  st_reset();
  g_sampleFree = quarantine_free;
  g_testAfterGenCheck = metro_after_gen_check;
  g_devOpen = 1;
  atomic_store(&g_fakeStop, 0);
  atomic_store(&g_violations, 0);
  st_publish(20, 4800, 1, gen_tiny);
  st_publish(21, 4800, 1, gen_tiny);
  st_metro(300.0f, 4, 20, 21, 1.0f, 1.0f);
  Thread th;
  if (!thread_start(&th, fake_audio_thread)) { check(0, "metronome race: start a thread"); return; }
  int ok = 1;
  for (int it = 0; it < 500 && ok; it++) {
    int cb = atomic_load(&g_fakeCallbacks);
    while (atomic_load(&g_fakeCallbacks) < cb + 3) sleep_ms(0);
    if (unload_all() != 2) ok = 0;
    if (!st_publish(20, 4800, 1, gen_tiny) || !st_publish(21, 4800, 1, gen_tiny)) ok = 0;
  }
  uint64_t beats = atomic_load(&g_metroBeats);
  atomic_store(&g_fakeStop, 1);
  thread_join(th);
  g_devOpen = 0;
  g_testAfterGenCheck = NULL;
  g_sampleFree = sample_free_default;
  unload_all();
  for (int i = 0; i < g_quarantined; i++) free(g_quarantine[i]);
  g_quarantined = 0;
  printf("    metronome race: %llu beats, %d violations\n", (unsigned long long)beats, atomic_load(&g_violations));
  check(ok && atomic_load(&g_violations) == 0, "metronome: unload-all while clicking never reads a freed buffer");
  check(beats > 2 && atomic_load(&g_metroOn), "metronome: beats keep counting through unload-all");
  st_reset();
}

static float gen_hit(uint32_t f, int ch) {
  (void)ch;
  return expf(-(float)f / 4000.0f) * sinf((float)f * 0.05f);
}
static float st_peak(const float *b, uint32_t frames) {
  float p = 0.0f;
  for (uint32_t i = 0; i < frames * CHANNELS; i++) if (fabsf(b[i]) > p) p = fabsf(b[i]);
  return p;
}
static float st_rms(const float *b, uint32_t frames) {
  double e = 0.0;
  for (uint32_t i = 0; i < frames * CHANNELS; i++) e += (double)b[i] * b[i];
  return (float)sqrt(e / (frames * CHANNELS));
}

static void selftest_play_along(void) {
  enum { LEN = 24000 };
  static float out[LEN * CHANNELS];
  st_publish(20, LEN, 2, gen_hit);
  st_publish(21, LEN, 2, gen_tiny);
  st_publish(22, LEN, 2, gen_square);

  st_reset();
  st_play(20, 1.0f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, LEN);
  float plainPeak = st_peak(out, LEN), plainRms = st_rms(out, LEN);

  atomic_store(&g_playAlong, 1);
  st_reset();
  mixer_process(&g_mixer, &g_ring, out, 1000);
  st_play(20, 1.0f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, LEN);
  float peak = st_peak(out, LEN), rms = st_rms(out, LEN);
  float gainDb = 20.0f * log10f((rms / peak) / (plainRms / plainPeak));
  printf("    one hard hit: peak %.3f -> %.3f, %.1f dB louder at the same peak\n", plainPeak, peak, gainDb);
  check(peak <= ALONG_CEILING, "play along: a hard hit stays under the ceiling");
  check(gainDb > 3.0f, "play along: the hit is over 3 dB louder than a plain one of the same peak");

  st_reset();
  mixer_process(&g_mixer, &g_ring, out, 1000);
  st_play(20, 0.25f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, LEN);
  float soft = st_peak(out, LEN);
  printf("    soft hit (-12 dB in): peak %.3f, %.1f dB under the hard one\n", soft, 20.0f * log10f(peak / soft));
  check(soft < peak * 0.7f, "play along: a soft hit is still clearly softer");

  st_reset();
  mixer_process(&g_mixer, &g_ring, out, 1000);
  for (int i = 0; i < 8; i++) st_play(22, 1.0f, -1, i);
  mixer_process(&g_mixer, &g_ring, out, LEN);
  check(st_peak(out, LEN) <= ALONG_CEILING, "play along: eight full-scale sounds at once stay under the ceiling");

  st_reset();
  mixer_process(&g_mixer, &g_ring, out, 1000);
  st_play(21, 1.0f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 4000);
  check(approx(out[2 * 3000], 0.001f * ALONG_MAKEUP * ALONG_CEILING, 1e-6f), "play along: quiet sound only gets the fixed lift");

  atomic_store(&g_playAlong, 0);
  float last = out[2 * 3999], jump = 0.0f;
  mixer_process(&g_mixer, &g_ring, out, 4000);
  for (uint32_t f = 0; f < 4000; f++) { jump = fmaxf(jump, fabsf(out[2 * f] - last)); last = out[2 * f]; }
  check(jump < 1e-5f && approx(last, 0.001f, 1e-7f), "play along: switching off glides back to the plain sound");
  st_reset();
  for (int id = 20; id <= 22; id++) { g_sampleFree(g_owned[id].data, 0); g_owned[id].data = NULL; atomic_store(&g_slots[id].data, NULL); }
}

static int selftest(void) {
  enum { BLOCK = 128, BIG = ENGINE_RATE * 2 };
  static float out[BIG * CHANNELS];
  const uint32_t stealFrames = (uint32_t)(ENGINE_RATE * STEAL_FADE_MS / 1000.0f);
  printf("drum-engine selftest\n");

  if (!st_publish(0, 1000, 2, gen_ramp) || !st_publish(1, ENGINE_RATE * 2, 2, gen_dc) ||
      !st_publish(2, ENGINE_RATE, 2, gen_square) || !st_publish(3, 1000, 1, gen_ramp)) {
    printf("FAIL: out of memory\n");
    return 1;
  }

  st_reset();
  st_play(0, 0.5f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 1200);
  int exact = 1;
  for (uint32_t f = 0; f < 1000; f++) {
    float wl = (float)(f % 100) / 200.0f * 0.5f, wr = -(float)(f % 100) / 200.0f * 0.5f;
    if (out[2 * f] != wl || out[2 * f + 1] != wr) { exact = 0; printf("    frame %u: got %.9g,%.9g want %.9g,%.9g\n", f, out[2 * f], out[2 * f + 1], wl, wr); break; }
  }
  check(exact, "single play at gain 0.5 reproduces sample * 0.5 exactly (1000 frames, L and R)");
  int silent = 1;
  for (uint32_t f = 1000; f < 1200; f++) if (out[2 * f] != 0.0f || out[2 * f + 1] != 0.0f) silent = 0;
  check(silent, "output is exactly 0 after the sample ends");
  check(st_active(-1) == 0, "voice is freed after the sample ends");

  st_reset();
  st_play(0, 0.5f, -1, 7);
  atomic_fetch_add(&g_killGen, 1);
  callback_body(out, BLOCK);
  check(st_active(7) == 0, "a play queued before an unload is dropped (stale kill generation)");
  st_play(0, 0.5f, -1, 8);
  callback_body(out, BLOCK);
  check(st_active(8) == 1, "a play queued after the unload still plays");
  st_reset();

  st_reset();
  st_play(0, 0.25f, -1, 1);
  exact = 1;
  for (uint32_t base = 0; base < 1024; base += BLOCK) {
    mixer_process(&g_mixer, &g_ring, out, BLOCK);
    for (uint32_t f = 0; f < BLOCK; f++) {
      uint32_t g = base + f;
      float wl = g < 1000 ? (float)(g % 100) / 200.0f * 0.25f : 0.0f;
      float wr = g < 1000 ? -(float)(g % 100) / 200.0f * 0.25f : 0.0f;
      if (out[2 * f] != wl || out[2 * f + 1] != wr) exact = 0;
    }
  }
  check(exact, "same play rendered in 128-frame blocks is sample-exact on L and R");

  st_reset();
  st_play(3, 0.5f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 1000);
  exact = 1;
  for (uint32_t f = 0; f < 1000; f++) {
    float w = (float)(f % 100) / 200.0f * 0.5f;
    if (out[2 * f] != w || out[2 * f + 1] != w) exact = 0;
  }
  check(exact, "mono sample plays sample * gain exactly on both L and R");

  selftest_play_along();

  st_reset();
  for (int i = 0; i < 9; i++) st_play(1, 0.01f, -1, 7);
  st_play(1, 0.01f, -1, 8);
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_live(7) == 8 && st_active(7) == 9, "9th play on a key leaves 8 live voices + 1 fading");
  int oldestFading = 0;
  for (int i = 0; i < MAX_VOICES; i++) {
    Voice *v = &g_mixer.voices[i];
    if (v->active && v->key == 7 && v->fading) oldestFading = v->serial == 1;
  }
  check(oldestFading, "the stolen voice is the oldest one");
  check(st_live(8) == 1, "other keys are not affected by the cap");
  mixer_process(&g_mixer, &g_ring, out, stealFrames - 2);
  check(st_active(7) == 9, "stolen voice is still sounding 1 frame before 30 ms");
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_active(7) == 8, "stolen voice is gone at exactly 30 ms");
  for (int i = 0; i < 20; i++) st_play(1, 0.01f, -1, 7);
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_live(7) == 8, "20 more plays on the key still leave exactly 8 live voices");

  st_reset();
  st_play(1, 1.0f, -1, 3);
  mixer_process(&g_mixer, &g_ring, out, 10);
  for (int i = 0; i < 8; i++) st_play(0, 0.0f, -1, 3);
  mixer_process(&g_mixer, &g_ring, out, stealFrames);
  int mono = 1;
  for (uint32_t f = 1; f < stealFrames; f++) if (out[2 * f] > out[2 * (f - 1)]) mono = 0;
  printf("    steal fade: out[0]=%.6f out[719]=%.6f out[1438]=%.8f out[1439]=%.8f\n", out[0], out[2 * 719], out[2 * 1438], out[2 * 1439]);
  check(mono, "steal fade never steps up");
  check(approx(out[0], 0.5f * (1.0f - 1.0f / 1440.0f), 1e-6f), "steal fade starts one step below 0.5 (no jump)");
  check(approx(out[2 * 719], 0.25f, 1e-4f), "steal fade is at 0.25 halfway (frame 719 of 1440)");
  check(out[2 * 1438] > 0.0f && approx(out[2 * 1438], 0.5f / 1440.0f, 1e-5f), "steal fade is still audible on frame 1438");
  check(out[2 * 1439] == 0.0f && st_active(3) == 0, "steal fade is exactly 0 on frame 1439 and the voice is freed");

  st_reset();
  st_play(1, 0.5f, 4, 12);
  st_play(1, 0.5f, 5, 11);
  st_choke(4, 1000.0f);
  mixer_process(&g_mixer, &g_ring, out, 64);
  float bFade = st_voice(12) ? st_voice(12)->fade : -1.0f;
  st_play(1, 0.5f, 4, 10);
  mixer_process(&g_mixer, &g_ring, out, 64);
  check(st_voice(12) && st_voice(12)->fading && bFade < 1.0f && bFade > 0.99f, "voice B is already fading slowly before the choke");
  float bBefore = st_voice(12) ? st_voice(12)->fade : 0.0f;
  st_choke(4, 20.0f);
  uint32_t fadeFrames = ENGINE_RATE * 20 / 1000;
  mixer_process(&g_mixer, &g_ring, out, fadeFrames + 100);
  int dec = 1, reached = 1;
  for (uint32_t f = 1; f < fadeFrames; f++) if (out[2 * f] > out[2 * (f - 1)]) dec = 0;
  for (uint32_t f = fadeFrames - 1; f < fadeFrames + 100; f++) if (fabsf(out[2 * f] - 0.25f) > 1e-6f) reached = 0;
  float midWant = 0.25f + (0.25f + 0.25f * bBefore) * 0.5f;
  printf("    choke: out[0]=%.6f out[479]=%.6f (want ~%.6f) out[959]=%.6f\n", out[0], out[2 * 479], midWant, out[2 * 959]);
  check(dec, "choke fade decreases monotonically");
  check(approx(out[2 * 479], midWant, 2e-3f) && out[2 * 479] > 0.25f + 0.2f, "choke is a fade, not a cut: halfway both voices are at about half level");
  check(reached, "both choked voices reach 0 within the 20 ms fade (only group 5 remains)");
  check(st_active(10) == 0 && st_active(12) == 0 && st_active(11) == 1, "both choked voices are freed; the other group's voice is not");
  st_choke(-1, 0.0f);
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_active(11) == 1, "choke -1 (no group) chokes nothing");
  st_choke(5, 0.0f);
  mixer_process(&g_mixer, &g_ring, out, 2);
  check(st_active(11) == 0 && out[0] == 0.0f, "choke with 0 ms silences on the next frame");

  st_reset();
  st_play(1, 1.0f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 16);
  st_push((Cmd){ .type = CMD_MASTER, .gain = 0.2f });
  uint32_t ramp = (uint32_t)(MASTER_RAMP_MS * ENGINE_RATE / 1000.0f);
  mixer_process(&g_mixer, &g_ring, out, ramp + 50);
  float maxStep = 0.0f; int rampMono = 1;
  for (uint32_t f = 1; f < ramp + 50; f++) {
    float d = out[2 * (f - 1)] - out[2 * f];
    if (d < -1e-7f) rampMono = 0;
    if (d > maxStep) maxStep = d;
  }
  check(out[0] < 0.5f && out[0] > 0.499f, "master ramp starts from the old gain (no jump)");
  check(approx(out[2 * 239], 0.5f * 0.6f, 1e-4f), "master ramp is halfway (0.6) after 5 ms");
  check(rampMono, "master ramp is monotonic");
  check(maxStep < 0.5f * 0.8f / ramp * 1.01f, "master ramp has no step bigger than one ramp increment");
  check(out[2 * (ramp - 1)] == 0.5f * 0.2f && out[2 * (ramp + 49)] == 0.5f * 0.2f, "master reaches exactly 0.2 after 10 ms and holds");

  st_reset();
  for (int i = 0; i < 64; i++) st_play(1, i == 3 ? 0.001f : 0.01f, -1, i);
  mixer_process(&g_mixer, &g_ring, out, 1);
  int oldestFade = 1;
  for (int i = 0; i < 8; i++) if (!st_voice(i) || !st_voice(i)->fading) oldestFade = 0;
  check(st_active(-1) == 64 && st_live(-1) == 56 && oldestFade, "64 plays: 56 live voices, the oldest 8 fading");
  st_play(1, 0.01f, -1, 100);
  mixer_process(&g_mixer, &g_ring, out, 1);
  int othersKept = 1;
  for (int i = 0; i < 8; i++) if (i != 3 && !st_voice(i)) othersKept = 0;
  check(st_voice(100) && !st_voice(3) && othersKept, "full pool: the new voice replaces the quietest fading voice (key 3), not the first one");
  check(st_live(-1) == 56 && st_voice(8) && st_voice(8)->fading, "full pool: headroom faded the next-oldest live voice");
  for (int i = 0; i < 200; i++) st_play(1, 0.01f, -1, 1000 + i);
  mixer_process(&g_mixer, &g_ring, out, 1);
  check(st_live(-1) == 56 && st_active(-1) == 64, "after 200 more plays: still 56 live voices, pool full of fading ones");

  st_reset();
  for (int i = 0; i < 100; i++) st_play(2, 4.0f, i % 3, i);
  float peak = 0.0f; int nan = 0;
  for (uint32_t base = 0; base < ENGINE_RATE; base += BLOCK) {
    mixer_process(&g_mixer, &g_ring, out, BLOCK);
    for (uint32_t s = 0; s < BLOCK * CHANNELS; s++) {
      if (out[s] != out[s]) nan = 1;
      if (fabsf(out[s]) > peak) peak = fabsf(out[s]);
    }
  }
  printf("    100 plays: peak |x| = %.6f, active voices after = %d\n", peak, st_active(-1));
  check(!nan, "100 simultaneous plays: no NaN");
  check(peak <= 1.0f, "100 simultaneous plays: no sample above 1.0");
  check(peak > 0.9f, "100 simultaneous plays: soft clip still reaches near full scale");

  check(soft_clip(0.8f) == 0.8f && soft_clip(-0.3f) == -0.3f, "soft clip is the identity below 0.8");
  check(soft_clip(1000.0f) <= 1.0f && soft_clip(-1000.0f) >= -1.0f && soft_clip(0.0f / 0.0f) == 0.0f, "soft clip bounds +-1 and maps NaN to 0");

  st_reset();
  st_play(1, 1.0f, -1, 1);
  callback_body(out, 16);
  check(st_active(1) == 1, "voice playing before the device loss");
  atomic_store(&g_lastMasterBits, float_to_bits(0.5f));
  atomic_store(&g_lostReported, 1);
  printf("    (the next line is the engine's own started event)\n");
  report_started();
  st_play(1, 1.0f, -1, 2);
  callback_body(out, 600);
  check(st_active(1) == 0 && st_active(2) == 1, "restart kills the stale voice; a play queued after it sounds");
  check(out[2 * 599] == 0.5f * 0.5f && approx(out[0], 0.5f * (1.0f - 0.5f / 480.0f), 1e-6f),
        "restart re-applies the last master (0.5) with a ramp, not a jump");
  atomic_store(&g_lastMasterBits, float_to_bits(1.0f));

  for (int i = 0; i < 4; i++) { g_sampleFree(g_owned[i].data, 0); g_owned[i].data = NULL; atomic_store(&g_slots[i].data, NULL); }
  g_totalBytes = 0;
  st_reset();
  g_sampleFree = quarantine_free;
  g_testAfterGenCheck = after_gen_check;
  g_devOpen = 1;
  atomic_store(&g_fakeStop, 0);
  Thread th;
  if (!thread_start(&th, fake_audio_thread)) { printf("FAIL: could not start a thread\n"); return 1; }
  int freedOk = 1;
  uint32_t rng = 777;
  for (int it = 0; it < 2000; it++) {
    if (!st_publish(0, 4800, 1, gen_tiny) || !st_publish(1, 4800, 2, gen_tiny)) { freedOk = 0; break; }
    for (int k = 0; k < 8; k++) st_play(k & 1, 1.0f, -1, it * 8 + k);
    rng = rng * 1664525u + 1013904223u;
    for (volatile uint32_t spin = 0; spin < (rng >> 20); spin++) {}
    if (unload_all() != 2) freedOk = 0;
  }
  int cbBefore = atomic_load(&g_fakeCallbacks);
  while (atomic_load(&g_fakeCallbacks) < cbBefore + 2) sleep_ms(1);
  atomic_store(&g_fakeStop, 1);
  thread_join(th);
  g_devOpen = 0;
  g_testAfterGenCheck = NULL;
  g_sampleFree = sample_free_default;
  printf("    race: %d fake callbacks, %d buffers poisoned, %d violations\n", atomic_load(&g_fakeCallbacks), g_quarantined, atomic_load(&g_violations));
  check(freedOk && g_quarantined == 4000 && g_totalBytes == 0, "2000 load/play/unload cycles against a running fake callback: every buffer freed");
  check(atomic_load(&g_violations) == 0, "no callback ever read a freed (poisoned) buffer");
  check(st_active(-1) == 0, "no voice is left pointing at a freed buffer");
  for (int i = 0; i < g_quarantined; i++) free(g_quarantine[i]);
  g_quarantined = 0;
  st_publish(0, 1000, 2, gen_ramp);
  atomic_store(&g_slots[0].data, NULL);

  st_reset();
  st_play(0, 1.0f, -1, 1);
  mixer_process(&g_mixer, &g_ring, out, 4);
  check(st_active(-1) == 0, "play of an unpublished sample is ignored");

  unload_all();
  selftest_metro();
  unload_all();
  selftest_metro_race();

  if (g_failures) {
    printf("selftest FAILED: %d of %d checks failed\n", g_failures, g_checks);
    return 1;
  }
  printf("selftest passed: %d checks\n", g_checks);
  return 0;
}

static void shutdown_engine(void) {
  device_close();
  unload_all();
  if (g_ctxOk) ma_context_uninit(&g_ctx);
  g_ctxOk = 0;
}

static long read_line(char *line, size_t cap) {
  size_t n = 0;
  int ch;
  int overflow = 0;
  while ((ch = read_char(stdin)) != EOF && ch != '\n') {
    if (n + 1 < cap) line[n++] = (char)ch;
    else overflow = 1;
  }
  if (ch == EOF && n == 0 && !overflow) return -1;
  if (overflow) return -2;
  line[n] = 0;
  return (long)n;
}

int main(int argc, char **argv) {
  mixer_init(&g_mixer);
  lock_init(&g_outLock);
  if (argc > 1 && strcmp(argv[1], "--selftest") == 0) return selftest();

#if defined(_WIN32)
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  static char inbuf[1 << 16];
  setvbuf(stdin, inbuf, _IOFBF, sizeof inbuf);

#if defined(_WIN32)
  ma_backend backends[] = { ma_backend_wasapi };
#elif defined(__APPLE__)
  ma_backend backends[] = { ma_backend_coreaudio };
#else
  ma_backend backends[] = { ma_backend_alsa };
#endif
  g_ctxOk = ma_context_init(backends, 1, NULL, &g_ctx) == MA_SUCCESS;

  static char line[LINE_MAX_BYTES];
  int quit = 0;
  while (!quit) {
    long got = read_line(line, sizeof line);
    if (got == -1) break;
    if (got == -2) { event_error("line", "line too long"); continue; }
    size_t len = (size_t)got;
    if (len && line[len - 1] == '\r') line[--len] = 0;
    if (strlen(line) != len) { event_error("line", "line contains a NUL byte"); continue; }
    quit = dispatch(line);
  }
  shutdown_engine();
  return 0;
}
